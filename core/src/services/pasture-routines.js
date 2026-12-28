/**
 * 牧场例程：把「除日常养殖之外」的能力接进自动化。
 *
 * 每一类都走 pasture-actions 的 planAction/operate，因此统一获得：
 *   - 报价与费用校验（余额不足不会发请求）
 *   - 结果未知写盘（断线后不重发）
 *   - 回包逐项核对（op_results 目标集合、奖励结构）
 *
 * 这里只负责「什么时候做、一次做多少、多久重试」，不做协议细节。
 */

const { toNum, log } = require('../utils/utils');
const { types } = require('../utils/proto');
const { getAutomation, isAutomationOn, getPasturePreferredAnimal } = require('../models/store');
const { getPastureAnimalName, getItemById, listPastureAnimals } = require('../config/gameConfig');
const actions = require('./pasture-actions');
const api = require('./pasture-api');
const { inRanchScene } = require('./pasture-scene');
const { recordEvent } = require('./daily-events');
const { getUserState } = require('../utils/network');

/**
 * 解析本轮快照：调度器传 loader（真正需要时才读背包），
 * 面板/单项调用不传，各自读一份；也允许直接传对象，方便测试。
 */
async function resolveRaw(sharedRaw) {
    if (typeof sharedRaw === 'function') return await sharedRaw();
    if (sharedRaw) return sharedRaw;
    return await actions.loadRaw();
}

// ─── 集市兑换配置 ───

/** 货币 → 目标奖励优先级 */
const MARKET_EXCHANGES = [
    { key: 'pasture_market_poop', currencyId: 7002, rewards: [80012, 80011], minBalance: 3n },
    { key: 'pasture_market_pinecone', currencyId: 1008, rewards: [80013, 80012, 80011], minBalance: 1n },
];

/** 设施模块类型：6 牧场窝 / 7 牧场棚 / 8 牧草机 */
const MODULE_UPGRADABLE = 6;
const MODULE_SHED = 7;
const MODULE_FEED_MACHINE = 8;

/** 重试间隔 */
const RETRY_MS = 10 * 60_000;
/** 集市兑换查询冷却（无余额或刚查过时 5 分钟内不再重复打 RotationShopInfo） */
const MARKET_CHECK_COOLDOWN_MS = 5 * 60_000;
let lastMarketCheckAtMs = 0;
/** 设施升级扫描冷却（5 分钟一次 AllCells，避免每轮消耗预算） */
const FACILITY_CHECK_COOLDOWN_MS = 5 * 60_000;
let lastFacilityCheckAtMs = 0;
/** 设施升级等级不足冷却表：key=instanceId, value={ level, untilMs } */
const facilityUpgradeBlockedUntil = new Map();
const FACILITY_LEVEL_BLOCK_COOLDOWN_MS = 60 * 60_000;
/** 好友互动轮询游标 */
let friendInteractCursor = 0;

/** 2026-11-20 起按北京时间的日切 */
function gameDateKey(now = Date.now()) {
    const d = new Date(now + 8 * 3600_000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function logPasture(message, extra) {
    log('牧场', message, { module: 'pasture', ...(extra || {}) });
}

function noteEvent(level, message) {
    try {
        recordEvent(getUserState().accountId, level, 'pasture', message);
    } catch { /* 事件流水失败不影响业务 */ }
}

/** 服务端返回的预期业务拒绝码（跳过当前项即可，不得中断后续牧场例程） */
const EXPECTED_SERVER_CODES = new Set([1045134, 1000019, 1053002, 1053003]);

function extractServerErrorCode(err) {
    const direct = Number(err && (err.serverErrorCode ?? err.code));
    if (Number.isFinite(direct) && direct > 0) return direct;
    const match = String((err && err.message) || '').match(/code=\s*(\d+)/);
    return match ? Number(match[1]) : 0;
}

/** 预期失败不当作故障，直接跳过本步 */
function isExpectedError(err) {
    if (!err) return false;
    if (actions.EXPECTED_CODES.has(err.code)) return true;
    const serverCode = extractServerErrorCode(err);
    if (EXPECTED_SERVER_CODES.has(serverCode)) return true;
    const msg = String(err.message || '');
    return /牧场等级不足|松果不足|金券不足|暂未开放培育|请先解锁并摆放【动物培育所】/.test(msg);
}

function isUnknownOutcome(err) {
    return !!(err && (err.outcomeUnknown === true
        || err.code === 'RANCH_RESULT_UNKNOWN' || err.code === 'PENDING_CONFIRMATION'));
}

// ─── 每日例程状态（内存，跨日作废） ───

const daily = {
    dateKey: '',
    share: { done: false, nextAt: 0, result: '' },
    benefit: { done: false, nextAt: 0, result: '' },
};

/**
 * 「今天已经领过了」这类业务码。
 *
 * 服务端会明确拒绝重复领取（分享：1009001，商城限购：1031003），
 * 把它们当普通失败重试，等于每轮都白发一次注定失败的请求，
 * 还会把「已经领过」写成红色失败日志。识别出来后按完成处理。
 */
const ALREADY_DONE_CODES = new Set([1009001, 1009002, 1031003]);

function isAlreadyDoneError(err) {
    const code = extractServerErrorCode(err);
    return ALREADY_DONE_CODES.has(code);
}

function today() {
    const key = gameDateKey();
    if (daily.dateKey !== key) {
        daily.dateKey = key;
        daily.share = { done: false, nextAt: 0, result: '' };
        daily.benefit = { done: false, nextAt: 0, result: '' };
    }
    return daily;
}

/** 供调度器判断「还有没有到点的每日例程」 */
function hasPendingDailyWork() {
    const state = today();
    const now = Date.now();
    const auto = getAutomation();
    if (auto.pasture_share && !state.share.done && now >= state.share.nextAt) return true;
    if (auto.pasture_daily_benefit && !state.benefit.done && now >= state.benefit.nextAt) return true;
    return false;
}

// ─── 集市兑换 ───

/**
 * 集市兑换。按「货币余额有增量」判断是否到账，避免每轮都空跑一次市场接口。
 */
async function runMarketExchange(sharedRaw = null) {
    const auto = getAutomation();
    const enabled = MARKET_EXCHANGES.filter(e => auto[e.key]);
    if (!enabled.length) return 0;

    const now = Date.now();
    if (now - lastMarketCheckAtMs < MARKET_CHECK_COOLDOWN_MS) return 0;

    // 先检查本地背包余额是否达到任一兑换门槛，余额不够则不发 RotationShopInfo
    const raw = await resolveRaw(sharedRaw);
    const affordableExchanges = enabled.filter(e => actions.availableOf(raw, e.currencyId) >= e.minBalance);
    lastMarketCheckAtMs = now;
    if (!affordableExchanges.length) return 0;

    let rotation;
    try {
        rotation = await api.getRotationShopInfo();
    } catch {
        return 0;
    }
    if (!rotation.opened || !rotation.present) return 0;

    let done = 0;
    for (const exchange of affordableExchanges) {
        const left = actions.availableOf(raw, exchange.currencyId);
        if (left < exchange.minBalance) continue;
        const goods = (rotation.goods || [])
            .filter(g => toNum(g.cost_item_id) === exchange.currencyId
                && toNum(g.cost_count) > 0
                && exchange.rewards.includes(toNum(g.item_id)))
            .sort((a, b) => exchange.rewards.indexOf(toNum(a.item_id)) - exchange.rewards.indexOf(toNum(b.item_id)));
        for (const good of goods) {
            const limitLeft = toNum(good.limit_count) > 0
                ? toNum(good.limit_count) - toNum(good.limit_used) : 1;
            if (limitLeft <= 0) continue;
            const unit = BigInt(toNum(good.cost_count));
            const affordable = left / unit;
            const count = Number(affordable < BigInt(limitLeft) ? affordable : BigInt(limitLeft));
            if (count <= 0) break;
            try {
                const quote = await actions.planAction('exchange', {
                    goodsId: toNum(good.goods_id), count,
                }, raw);
                if (quote.skipped) break;
                await actions.operate('exchange', { goodsId: toNum(good.goods_id), count, expected: quote.expected, raw });
                done += count;
                logPasture(`集市兑换 ${count} 份`, { event: '牧场集市', goodsId: toNum(good.goods_id), count });
            } catch (err) {
                if (isExpectedError(err) || isUnknownOutcome(err)) {
                    logPasture(`集市兑换跳过：${err.message}`, { event: '牧场集市跳过' });
                    break;
                }
                throw err;
            }
        }
    }
    if (done) noteEvent('info', `牧场集市兑换 ${done} 份`);
    return done;
}

// ─── 设施：棚激活 / 升级 / 完成升级 ───

/**
 * 设施维护。三件事共用 `pasture_upgrade` 开关：
 *   1. state=3 的棚 → ActivateFacility
 *   2. 有升级目标且条件满足 → UpgradeBuilding（费用来自 GetFacilityDetail 实时报价）
 *   3. upgrade_state != 0 且已到期 → CompleteBuildingUpgrade
 */
async function runFacilityUpgrade(sharedRaw = null) {
    if (!isAutomationOn('pasture_upgrade')) return 0;
    const nowMs = Date.now();
    if (nowMs - lastFacilityCheckAtMs < FACILITY_CHECK_COOLDOWN_MS) return 0;
    lastFacilityCheckAtMs = nowMs;

    const raw = await resolveRaw(sharedRaw);
    let facilities = (raw && Array.isArray(raw.facilities) && raw.facilities.length)
        ? raw.facilities
        : ((raw && raw.detail && Array.isArray(raw.detail.facilities) && raw.detail.facilities.length)
            ? raw.detail.facilities
            : []);

    // GetRanchDetailReply 不含 facilities；从 HomesteadService.AllCells 拉取真实设施列表
    if (!facilities.length && typeof api.getAllCells === 'function') {
        try {
            const cellsReply = await api.getAllCells();
            facilities = (cellsReply && Array.isArray(cellsReply.facilities)) ? cellsReply.facilities : [];
            if (raw && typeof raw === 'object') raw.facilities = facilities;
        } catch {
            return 0;
        }
    }
    if (!facilities.length) return 0;
    let done = 0;

    for (const facility of facilities) {
        const instanceId = toNum(facility.instance_id);
        const moduleType = toNum(facility.module_type);
        const upgradeState = toNum(facility.upgrade_state);
        const endRaw = toNum(facility.upgrade_end_time);
        const endMs = endRaw > 0 && endRaw < 100_000_000_000 ? endRaw * 1000 : endRaw;

        try {
            // 1) 棚待激活
            if (moduleType === MODULE_SHED && toNum(facility.state) === 3) {
                const quote = await actions.planAction('activateShed', { facilityId: instanceId }, raw);
                if (!quote.skipped) {
                    await actions.operate('activateShed', { facilityId: instanceId, expected: quote.expected, raw });
                    done += 1;
                    logPasture(`激活牧场棚 ${instanceId}`, { event: '牧场设施', action: 'activateShed' });
                }
                continue;
            }

            // 2) 升级中且已到期 → 完成
            if (upgradeState === 2 || (upgradeState !== 0 && endMs > 0 && endMs <= nowMs)) {
                const quote = await actions.planAction('completeUpgrade', { facilityId: instanceId }, raw);
                if (!quote.skipped) {
                    await actions.operate('completeUpgrade', { facilityId: instanceId, expected: quote.expected, raw });
                    done += 1;
                    logPasture(`完成设施升级 ${instanceId}`, { event: '牧场设施', action: 'completeUpgrade' });
                }
                continue;
            }

            // 3) 可升级（窝 6 / 棚 7 / 牧草机 8）→ 升级
            if (moduleType !== MODULE_UPGRADABLE && moduleType !== MODULE_SHED && moduleType !== MODULE_FEED_MACHINE) continue;
            if (toNum(facility.state) !== 1 || upgradeState !== 0) continue;
            const facilityKey = String(instanceId);
            const curLevel = toNum(facility.level);
            const blocked = facilityUpgradeBlockedUntil.get(facilityKey);
            if (blocked && blocked.level === curLevel && nowMs < blocked.untilMs) continue;
            const quote = await actions.planAction('upgrade', { facilityId: instanceId }, raw);
            if (quote.skipped) continue;
            await actions.operate('upgrade', { facilityId: instanceId, expected: quote.expected, raw });
            facilityUpgradeBlockedUntil.delete(facilityKey);
            done += 1;
            logPasture(`升级设施 ${instanceId}`, { event: '牧场设施', action: 'upgrade' });
        } catch (err) {
            const serverCode = extractServerErrorCode(err);
            const msg = String((err && err.message) || '');
            if (serverCode === 1045134 || /牧场等级不足/.test(msg)) {
                facilityUpgradeBlockedUntil.set(String(instanceId), {
                    level: toNum(facility.level),
                    untilMs: Date.now() + FACILITY_LEVEL_BLOCK_COOLDOWN_MS,
                });
                logPasture(`设施维护跳过（等级未满足，1 小时内不重试）：${err.message}`, {
                    event: '牧场设施跳过', instanceId,
                });
                continue;
            }
            if (isExpectedError(err) || isUnknownOutcome(err)) {
                logPasture(`设施维护跳过：${err.message}`, { event: '牧场设施跳过', instanceId });
                continue;
            }
            throw err;
        }
    }
    return done;
}

// ─── 罐头：填桶 + 分桶喂养 ───

function isCanBagItemId(id) {
    return id === api.BUCKET_NORMAL
        || id === api.BUCKET_ORGANIC
        || (id >= 80021 && id <= 80024)
        || (id >= 80031 && id <= 80034);
}

/**
 * 把背包里的罐头搬进桶里。Use 不消耗物品，只是转移，所以默认也安全。
 */
async function runFillCans(sharedRaw = null) {
    if (!isAutomationOn('pasture_fill_cans')) return 0;
    const raw = await resolveRaw(sharedRaw);
    const cans = ((raw.bag && raw.bag.physical_items) || []).filter(item => {
        const id = toNum(item.id);
        return isCanBagItemId(id) && !item.is_locked;
    });
    let done = 0;
    for (const item of cans) {
        try {
            const quote = await actions.planAction('useCan', { uid: toNum(item.uid), count: toNum(item.count) }, raw);
            if (quote.skipped) continue;
            await actions.operate('useCan', { uid: toNum(item.uid), count: toNum(item.count), expected: quote.expected, raw });
            done += 1;
        } catch (err) {
            if (isExpectedError(err) || isUnknownOutcome(err)) continue;
            throw err;
        }
    }
    if (done) logPasture(`罐头入桶 ${done} 次`, { event: '牧场罐头' });
    return done;
}

/**
 * 分桶喂养。普通桶优先（更便宜），有机桶只在显式开启时用。
 */
async function runFeedBuckets(sharedRaw = null) {
    const auto = getAutomation();
    let done = 0;
    const buckets = [];
    if (auto.pasture_feed_normal) buckets.push(2);
    if (auto.pasture_feed_organic) buckets.push(1);
    if (!buckets.length) return 0;

    for (const bucketType of buckets) {
        const raw = await resolveRaw(sharedRaw);
        const bucketId = bucketType === 1 ? api.BUCKET_ORGANIC : api.BUCKET_NORMAL;
        if (actions.balanceOf(raw.bag, bucketId).total <= 0n) continue;
        try {
            const quote = await actions.planAction('feed', { all: true, bucketType }, raw);
            if (quote.skipped) continue;
            await actions.operate('feed', { all: true, bucketType, expected: quote.expected, raw });
            done += quote.count;
            logPasture(`罐头喂养 ${quote.count} 只（${bucketType === 1 ? '有机' : '普通'}桶）`, {
                event: '牧场喂养', bucketType,
            });
        } catch (err) {
            if (isExpectedError(err) || isUnknownOutcome(err)) continue;
            throw err;
        }
    }
    if (done) noteEvent('info', `牧场罐头喂养 ${done} 只动物`);
    return done;
}

// ─── 图鉴 ───

async function runClaimIllustrated(sharedRaw = null) {
    if (!isAutomationOn('pasture_illustrated')) return 0;
    // 两种图鉴共用同一份快照，避免领取前各读一次详情
    const raw = await resolveRaw(sharedRaw);
    let done = 0;
    for (const kind of ['normal', 'giant']) {
        try {
            const quote = await actions.planAction('claimIllustrated', { kind }, raw);
            if (quote.skipped) continue;
            await actions.operate('claimIllustrated', { kind, expected: quote.expected, raw });
            done += 1;
            logPasture(`领取图鉴奖励（${kind === 'giant' ? '巨大' : '普通'}）`, { event: '牧场图鉴', kind });
        } catch (err) {
            if (isExpectedError(err) || isUnknownOutcome(err)) continue;
            throw err;
        }
    }
    return done;
}

// ─── 每日分享 / 每日福利 ───

async function runDailyShare(sharedRaw = null) {
    if (!isAutomationOn('pasture_share')) return 0;
    const state = today();
    if (state.share.done || Date.now() < state.share.nextAt) return 0;
    try {
        const raw = await resolveRaw(sharedRaw);
        const quote = await actions.planAction('claimDailyShare', {}, raw);
        if (quote.skipped) {
            state.share.done = true;
            state.share.result = 'already_claimed';
            return 0;
        }
        await actions.operate('claimDailyShare', { expected: quote.expected, raw });
        state.share.done = true;
        state.share.result = 'ok';
        logPasture('每日首次分享礼包已领取', { event: '牧场每日分享' });
        return 1;
    } catch (err) {
        if (isAlreadyDoneError(err)) {
            state.share.done = true;
            state.share.result = 'already_claimed';
            return 0;
        }
        if (isUnknownOutcome(err)) {
            state.share.done = true;
            state.share.result = 'error';
            logPasture(`每日分享结果待核对：${err.message}`, { event: '牧场每日分享' });
            return 0;
        }
        state.share.nextAt = Date.now() + RETRY_MS;
        state.share.result = 'error';
        logPasture(`每日分享失败：${err.message}`, { event: '牧场每日分享' });
        return 0;
    }
}

/** 解码 MallGoods.limit（序列化 bytes 或测试夹具对象） */
function decodeMallLimit(rawLimit) {
    if (!rawLimit) return { limitType: 0, boughtCount: 0, limitCount: 0 };
    if (typeof rawLimit === 'object' && !Buffer.isBuffer(rawLimit) && !(rawLimit instanceof Uint8Array)) {
        return {
            limitType: toNum(rawLimit.limit_type ?? rawLimit.type),
            boughtCount: toNum(rawLimit.bought_count ?? rawLimit.current_count),
            limitCount: toNum(rawLimit.limit_count ?? rawLimit.max_count),
        };
    }
    try {
        if (types && types.PurchaseLimit) {
            const decoded = types.PurchaseLimit.decode(rawLimit);
            return {
                limitType: toNum(decoded.limit_type),
                boughtCount: toNum(decoded.bought_count),
                limitCount: toNum(decoded.limit_count),
            };
        }
    } catch { /* ignore */ }
    return { limitType: 0, boughtCount: 0, limitCount: 0 };
}

/** 解析 MallGoods.price 数量，避免误买任何存在标价回退的商品 */
function decodeMallPriceCount(rawPrice) {
    if (!rawPrice) return 0;
    if (typeof rawPrice === 'number') return Math.max(0, Math.floor(rawPrice));
    const buf = Buffer.isBuffer(rawPrice)
        ? rawPrice
        : (rawPrice instanceof Uint8Array ? Buffer.from(rawPrice) : null);
    if (!buf || !buf.length) return 0;
    let pos = 0;
    let count = 0;
    while (pos < buf.length) {
        const key = buf[pos++];
        const field = key >> 3;
        const wire = key & 0x7;
        if (wire !== 0) break;
        let value = 0;
        let shift = 0;
        while (pos < buf.length) {
            const b = buf[pos++];
            value += (b & 0x7F) * (2 ** shift);
            if ((b & 0x80) === 0) break;
            shift += 7;
        }
        if (field === 2) count = Math.max(0, Math.floor(value));
    }
    return count;
}

/**
 * 判定牧场商城商品是否为可直接调用 Purchase 免费领取的商品（对齐官方 RechargeProductModel.isTrueFree）。
 * - 排除看广告商品（ad_id > 0 / ad_only = true）
 * - 排除未完成分享的分享商品（share_id > 0 且 share_status !== 2）
 * - 排除已过期的限时商品
 * - 确保无货币扣费回退（price === 0 或 share_only === true 且 share_status === 2）
 */
function isClaimableFreeCanMallGood(good, nowSec = Math.floor(Date.now() / 1000)) {
    if (!good || toNum(good.goods_id) <= 0) return false;
    const endTime = toNum(good.end_time);
    if (endTime > 0 && endTime <= nowSec) return false;
    if (good.ad_only === true || toNum(good.ad_id) > 0) return false;

    const priceCount = decodeMallPriceCount(good.price);
    const shareId = toNum(good.share && good.share.share_id);
    if (shareId > 0) {
        const shareStatus = toNum(good.share && good.share.share_status);
        const safeShareFree = good.share.share_only === true || (good.is_free === true && priceCount === 0);
        return shareStatus === 2 && safeShareFree;
    }

    return good.is_free === true && priceCount === 0;
}

/**
 * 罐头商城的每日免费商品（扫描 slotType=6 常驻与 slotType=7 限时；
 * 仅领取真正免广告、免未完成分享的 0 元商品，并对每个候选隔离容错）。
 */
async function runDailyBenefit(sharedRaw = null) {
    if (!isAutomationOn('pasture_daily_benefit')) return 0;
    const state = today();
    if (state.benefit.done || Date.now() < state.benefit.nextAt) return 0;
    try {
        const nowSec = Math.floor(Date.now() / 1000);
        const candidates = [];
        const seenGoodsIds = new Set();
        const mallLists = new Map();
        let fetchedSlots = 0;
        let lastFetchErr = null;

        for (const slotType of [6, 7]) {
            let list;
            try {
                list = await api.getCanMallList(slotType);
                fetchedSlots += 1;
                mallLists.set(slotType, list);
            } catch (err) {
                lastFetchErr = err;
                continue;
            }
            const freeGoods = (list && Array.isArray(list.goods) ? list.goods : [])
                .filter(g => isClaimableFreeCanMallGood(g, nowSec));
            for (const good of freeGoods) {
                const gid = toNum(good.goods_id);
                if (seenGoodsIds.has(gid)) continue;
                seenGoodsIds.add(gid);
                candidates.push({ slotType, good });
            }
        }

        if (fetchedSlots === 0) {
            state.benefit.nextAt = Date.now() + RETRY_MS;
            state.benefit.result = 'error';
            logPasture(`每日福利查询商城失败（稍后重试）：${(lastFetchErr && lastFetchErr.message) || '接口异常'}`, {
                event: '牧场每日福利', result: 'error',
            });
            return 0;
        }

        if (!candidates.length) {
            state.benefit.done = true;
            state.benefit.result = 'unavailable';
            logPasture('罐头商城今日暂无免费福利商品', { event: '牧场每日福利', result: 'unavailable' });
            return 0;
        }

        let claimed = 0;
        let alreadyClaimedCount = 0;
        let unknownCount = 0;
        let retryableError = null;
        let unknownError = null;
        const raw = await resolveRaw(sharedRaw);
        const rawWithMallCache = raw && typeof raw === 'object'
            ? { ...raw, _canMallLists: mallLists }
            : { _canMallLists: mallLists };

        for (const { slotType, good } of candidates) {
            const goodsId = toNum(good.goods_id);
            const limit = decodeMallLimit(good.limit);
            if (limit.limitCount > 0 && limit.boughtCount >= limit.limitCount) {
                alreadyClaimedCount += 1;
                continue;
            }
            try {
                const quote = await actions.planAction('buyCan', { goodsId, count: 1, slotType }, rawWithMallCache);
                if (quote.skipped) continue;
                await actions.operate('buyCan', {
                    goodsId, count: 1, slotType, expected: quote.expected, raw: rawWithMallCache,
                });
                claimed += 1;
            } catch (err) {
                if (isAlreadyDoneError(err) || err.code === 'PURCHASE_LIMIT_EXCEEDED') {
                    alreadyClaimedCount += 1;
                    continue;
                }
                if (isUnknownOutcome(err)) {
                    unknownCount += 1;
                    unknownError = err;
                    logPasture(`每日福利（goodsId=${goodsId}）结果待核对：${err.message}`, {
                        event: '牧场每日福利', goodsId, slotType,
                    });
                    continue;
                }
                retryableError = err;
                logPasture(`每日福利（goodsId=${goodsId}）领取失败：${err.message}`, {
                    event: '牧场每日福利', goodsId, slotType,
                });
            }
        }

        if (claimed > 0) {
            if (!retryableError) {
                state.benefit.done = true;
                state.benefit.result = 'ok';
            } else {
                state.benefit.nextAt = Date.now() + RETRY_MS;
                state.benefit.result = 'partial';
            }
            logPasture(`罐头商城每日福利已领取（${claimed} 项）`, { event: '牧场每日福利', count: claimed });
            noteEvent('info', `牧场罐头商城每日福利已领取（${claimed} 项）`);
            return claimed;
        }
        if (alreadyClaimedCount >= candidates.length) {
            state.benefit.done = true;
            state.benefit.result = 'already_claimed';
            return 0;
        }
        if (!retryableError && unknownCount > 0 && alreadyClaimedCount + unknownCount >= candidates.length) {
            state.benefit.done = true;
            state.benefit.result = 'error';
            if (unknownError) {
                logPasture(`每日福利结果待核对：${unknownError.message}`, { event: '牧场每日福利' });
            }
            return 0;
        }
        state.benefit.nextAt = Date.now() + RETRY_MS;
        state.benefit.result = 'error';
        return 0;
    } catch (err) {
        if (isAlreadyDoneError(err) || err.code === 'PURCHASE_LIMIT_EXCEEDED') {
            state.benefit.done = true;
            state.benefit.result = 'already_claimed';
            return 0;
        }
        if (isUnknownOutcome(err)) {
            state.benefit.done = true;
            state.benefit.result = 'error';
            logPasture(`每日福利结果待核对：${err.message}`, { event: '牧场每日福利' });
            return 0;
        }
        state.benefit.nextAt = Date.now() + RETRY_MS;
        state.benefit.result = 'error';
        logPasture(`每日福利失败：${err.message}`, { event: '牧场每日福利' });
        return 0;
    }
}

// ─── 好友互动（放蚊 / 帮清理） ───

/** 单个好友牧场互动配额上限（与农场共用每日 11003 配额） */
const MAX_FRIENDS_PER_ROUND = 3;

/**
 * 好友牧场互动：抚摸 + 放蚊子 + 帮忙清理。
 * 只做「对好友有好处 / 自己拿配额奖励」的动作，不在这里偷产物（偷在 pasture-visit）。
 *
 * 抚摸只能对好友的动物做：`mutation.strokable` 表示「别人可以来摸」，
 * 拿自家 gid 调 StrokeAnimal 会被判参数错误（code=1000020），
 * 上游实现里也是同一个约束。
 */
async function runFriendInteraction(friends, sharedRaw = null) {
    const auto = getAutomation();
    const wantStroke = !!auto.pasture_stroke;
    const wantMosquito = !!auto.pasture_friend_mosquito;
    const wantClean = !!auto.pasture_friend_clean;
    if (!wantStroke && !wantMosquito && !wantClean) return 0;
    if (!Array.isArray(friends) || !friends.length) return 0;

    const selfGid = String(api.selfGid());
    // 成本按自家背包算，栏舍快照按好友算：两者分开带，别混用
    const selfBag = sharedRaw && typeof sharedRaw !== 'function' ? sharedRaw.bag : null;
    // 整轮好友互动共用一份 opTimes 缓存，并把写操作合并进单次 inRanchScene，
    // 避免 3 个好友 × 多次动作触发十余次 GetRanchOpTimes 和 PlayerSceneLogin。
    let sharedOpTimes = null;
    let done = 0;
    let visited = 0;
    // 按游标轮询全好友列表，避免每轮永远只互动前 3 位好友
    const startIdx = friendInteractCursor % friends.length;
    const roundFriends = [];
    const pickCount = Math.min(friends.length, MAX_FRIENDS_PER_ROUND);
    for (let i = 0; i < pickCount; i += 1) {
        roundFriends.push(friends[(startIdx + i) % friends.length]);
    }
    friendInteractCursor = (startIdx + pickCount) % friends.length;

    await inRanchScene(async () => {
        for (const friend of roundFriends) {
            if (visited >= MAX_FRIENDS_PER_ROUND) break;
            if (done >= MAX_FRIENDS_PER_ROUND * 2) break;
            visited += 1;
            let detail;
            try {
                detail = await api.getRanchDetail([], friend.gid);
            } catch {
                continue;
            }
            // 本好友的快照直接给 planAction / operate 复用，省掉同一目标上的重复读取
            const friendRaw = {
                detail,
                ranches: detail.ranches || [],
                bag: selfBag,
                hostGid: toNum(friend.gid),
                _opTimes: sharedOpTimes,
            };
            for (const ranch of detail.ranches || []) {
                const ranchId = toNum(ranch.ranch_inst_id);

                // 抚摸放在最前面：下面的清理成功后是 break，会跳过同好友其余栏舍
                if (wantStroke && (!sharedOpTimes || sharedOpTimes.stroke > 0)) {
                    const animal = (ranch.animals || []).find(a => a.mutation && a.mutation.strokable
                        && !(a.mutation.stroked_gids || []).some(g => String(g) === selfGid));
                    if (animal) {
                        const animalId = toNum(animal.animal_inst_id);
                        try {
                            const quote = await actions.planAction('stroke', {
                                hostGid: friend.gid, ranchId, animalId,
                            }, friendRaw);
                            sharedOpTimes = friendRaw._opTimes || sharedOpTimes;
                            if (!quote.skipped) {
                                await actions.operate('stroke', {
                                    hostGid: friend.gid, ranchId, animalId, expected: quote.expected,
                                }, { raw: friendRaw });
                                if (sharedOpTimes && sharedOpTimes.stroke > 0) sharedOpTimes.stroke -= 1;
                                done += 1;
                            }
                        } catch (err) {
                            sharedOpTimes = friendRaw._opTimes || sharedOpTimes;
                            if (!isExpectedError(err) && !isUnknownOutcome(err)) throw err;
                        }
                    }
                }

                if (wantClean) {
                    try {
                        const quote = await actions.planAction('cleanFriend', { hostGid: friend.gid }, friendRaw);
                        if (!quote.skipped) {
                            await actions.operate('cleanFriend', {
                                hostGid: friend.gid, expected: quote.expected,
                            }, { raw: friendRaw });
                            done += 1;
                            break;
                        }
                    } catch (err) {
                        if (!isExpectedError(err) && !isUnknownOutcome(err)) throw err;
                    }
                }
                if (wantMosquito && (!sharedOpTimes || sharedOpTimes.putMosquito > 0)) {
                    try {
                        const quote = await actions.planAction('putMosquito', { hostGid: friend.gid, ranchId }, friendRaw);
                        sharedOpTimes = friendRaw._opTimes || sharedOpTimes;
                        if (!quote.skipped) {
                            await actions.operate('putMosquito', {
                                hostGid: friend.gid, ranchId, expected: quote.expected,
                            }, { raw: friendRaw });
                            if (sharedOpTimes && sharedOpTimes.putMosquito > 0) sharedOpTimes.putMosquito -= 1;
                            done += 1;
                        }
                    } catch (err) {
                        sharedOpTimes = friendRaw._opTimes || sharedOpTimes;
                        if (!isExpectedError(err) && !isUnknownOutcome(err)) throw err;
                    }
                }
            }
        }
    });
    if (done) noteEvent('info', `牧场好友互动 ${done} 次`);
    return done;
}

// ─── 育种室（动物研究所 RanchLabService）───

const LAB_CHECK_COOLDOWN_MS = 10 * 60_000;
const LAB_NOT_BUILT_COOLDOWN_MS = 6 * 60 * 60_000;
const LAB_MAX_FREE_PER_TICK = 5;
const ITEM_PINECONE_ID = 1008; // 松果
const ITEM_COUPON_ID = 1007;   // 金券

/**
 * 官方 MCAnimalLabResearch 表当前开放培育的 4 种动物白名单（按收益优先级从高到低）。
 * 即使使用周期免费次数，服务端仍会扣除 extra_cost（松果 + 金券），仅免去买次数费。
 */
const LAB_RESEARCH_CANDIDATES = [
    { animalId: 60005, minRanchLevel: 14, pineconeCost: 1000n, couponCost: 5640n },
    { animalId: 60004, minRanchLevel: 11, pineconeCost: 1000n, couponCost: 4068n },
    { animalId: 60003, minRanchLevel: 9, pineconeCost: 1000n, couponCost: 2712n },
    { animalId: 60002, minRanchLevel: 3, pineconeCost: 1000n, couponCost: 1080n },
];
const LAB_RESEARCH_MAP = new Map(LAB_RESEARCH_CANDIDATES.map(c => [c.animalId, c]));

let labNextCheckAtMs = 0;

function hasLabFacility(raw) {
    const facilities = raw && Array.isArray(raw.facilities) ? raw.facilities : null;
    if (!facilities || !facilities.length) return null; // 未知（未加载设施列表）
    return facilities.some(f => {
        if (!f) return false;
        const fid = toNum(f.facility_id);
        return f.ranch_lab != null
            || toNum(f.module_type) === 12
            || (fid >= 8001001 && fid <= 8001009);
    });
}

function formatLabState(state, now = Date.now()) {
    const s = state || {};
    const freeUsed = toNum(s.period_free_used);
    const freeLimit = toNum(s.period_free_limit);
    const buyUsed = toNum(s.period_buy_used);
    const buyLimit = toNum(s.period_buy_limit);
    const nextResetAtMs = toNum(s.next_reset_at_ms);
    return {
        available: true,
        freeUsed,
        freeLimit,
        freeRemain: Math.max(0, freeLimit - freeUsed),
        buyUsed,
        buyLimit,
        buyRemain: Math.max(0, buyLimit - buyUsed),
        nextBuyPrice: toNum(s.next_buy_price),
        useDiamond: !!s.use_diamond,
        currencyLabel: s.use_diamond ? '钻石' : '金券',
        hasNew: !!s.has_new,
        nextResetAtMs,
        nextResetInSec: nextResetAtMs > now ? Math.ceil((nextResetAtMs - now) / 1000) : 0,
    };
}

/** 返回按优先级排序且满足官方白名单与当前余额的可培育动物 ID 列表 */
function pickLabTargetAnimalIds(raw) {
    const preferred = Number(typeof getPasturePreferredAnimal === 'function' ? getPasturePreferredAnimal() : 0) || 0;
    const ordered = [];
    if (preferred > 0 && LAB_RESEARCH_MAP.has(preferred)) {
        ordered.push(LAB_RESEARCH_MAP.get(preferred));
    }
    for (const entry of LAB_RESEARCH_CANDIDATES) {
        if (!ordered.some(x => x.animalId === entry.animalId)) {
            ordered.push(entry);
        }
    }
    if (raw && raw.bag) {
        const pinecone = actions.availableOf(raw, ITEM_PINECONE_ID);
        const coupon = actions.availableOf(raw, ITEM_COUPON_ID);
        return ordered
            .filter(entry => pinecone >= entry.pineconeCost && coupon >= entry.couponCost)
            .map(entry => entry.animalId);
    }
    return ordered.map(entry => entry.animalId);
}

/** 选择育种室自动免费培育的首选目标动物 ID */
function pickLabTargetAnimalId(raw) {
    const ids = pickLabTargetAnimalIds(raw);
    return ids.length ? ids[0] : 0;
}

/** 面板读取育种室状态 */
async function getLabPanelView() {
    if (typeof api.getLabInfo !== 'function') {
        return {
            available: false,
            error: '育种室接口未就绪',
            animals: listPastureAnimals(),
        };
    }
    try {
        const reply = await api.getLabInfo();
        return {
            ...formatLabState(reply && reply.state),
            animals: listPastureAnimals(),
        };
    } catch (err) {
        return {
            available: false,
            error: (err && err.message) || '育种室暂未解锁或读取失败',
            animals: listPastureAnimals(),
        };
    }
}

/** 面板手动培育（免费或付费，均由用户显式点击触发） */
async function manualResearchAnimal(animalId) {
    const targetId = Number(animalId) || 0;
    if (targetId <= 0) {
        throw Object.assign(new Error('请选择要培育的动物'), { code: 'INVALID_ARGUMENT' });
    }
    if (typeof api.researchAnimal !== 'function') {
        throw new Error('育种室接口未就绪');
    }
    const reply = await api.researchAnimal(targetId);
    const cub = reply && reply.reward_cub;
    const rewardId = toNum(cub && cub.id);
    const rewardCount = toNum(cub && cub.count) || (rewardId > 0 ? 1 : 0);
    const itemMeta = rewardId > 0 ? getItemById(rewardId) : null;
    const rewardName = (itemMeta && itemMeta.name) || (rewardId > 0 ? getPastureAnimalName(rewardId) : '');
    const state = formatLabState(reply && reply.state);
    if (rewardId > 0) {
        logPasture(`育种室培育「${getPastureAnimalName(targetId)}」获得 ${rewardName} ×${rewardCount}`, {
            event: '牧场育种室',
            animalId: targetId,
            rewardId,
            rewardCount,
        });
        noteEvent('info', `牧场育种室获得 ${rewardName} ×${rewardCount}`);
    }
    return {
        animalId: targetId,
        animalName: getPastureAnimalName(targetId),
        reward: rewardId > 0 ? { id: rewardId, name: rewardName, count: rewardCount } : null,
        state,
    };
}

/**
 * 育种室自动免费培育。
 * 严格约束：只消耗免费次数（period_free_used < period_free_limit），绝不自动花点券/钻石买次数；
 * 仅从官方 MCAnimalLabResearch 开放培育的 4 种动物（60002~60005）中选择，并预先校验松果/金券与培育所摆放状态。
 */
async function runLabFreeResearch(sharedRaw = null) {
    if (!isAutomationOn('pasture_lab_free')) return 0;
    if (typeof api.getLabInfo !== 'function' || typeof api.researchAnimal !== 'function') return 0;
    const now = Date.now();
    if (now < labNextCheckAtMs) return 0;

    const raw = sharedRaw ? await resolveRaw(sharedRaw) : null;
    if (hasLabFacility(raw) === false) {
        labNextCheckAtMs = now + LAB_NOT_BUILT_COOLDOWN_MS;
        return 0;
    }

    let infoReply;
    try {
        infoReply = await api.getLabInfo();
    } catch (err) {
        const code = extractServerErrorCode(err);
        const msg = String((err && err.message) || '');
        const isNotBuilt = code === 1053002 || /动物培育所/.test(msg);
        // 未建造/未开启/网络波动：按原因进入冷却，避免刷屏
        labNextCheckAtMs = now + (isNotBuilt ? LAB_NOT_BUILT_COOLDOWN_MS : LAB_CHECK_COOLDOWN_MS);
        return 0;
    }

    const state = formatLabState(infoReply && infoReply.state, now);
    if (state.freeRemain <= 0) {
        labNextCheckAtMs = state.nextResetAtMs > now
            ? Math.min(state.nextResetAtMs + 5000, now + 60 * 60_000)
            : now + LAB_CHECK_COOLDOWN_MS;
        return 0;
    }

    const candidates = pickLabTargetAnimalIds(raw);
    if (!candidates.length) {
        logPasture('育种室免费培育跳过：松果或金券不足以培育任何开放动物', { event: '牧场育种室跳过' });
        labNextCheckAtMs = now + LAB_CHECK_COOLDOWN_MS;
        return 0;
    }

    const times = Math.min(state.freeRemain, LAB_MAX_FREE_PER_TICK);
    let done = 0;
    let candidateIdx = 0;
    let latestState = state;

    for (let i = 0; i < times && candidateIdx < candidates.length; i += 1) {
        const targetAnimalId = candidates[candidateIdx];
        try {
            const reply = await api.researchAnimal(targetAnimalId);
            done += 1;
            const cub = reply && reply.reward_cub;
            const rewardId = toNum(cub && cub.id);
            const rewardCount = toNum(cub && cub.count) || 1;
            const itemMeta = rewardId > 0 ? getItemById(rewardId) : null;
            const rewardName = (itemMeta && itemMeta.name) || (rewardId > 0 ? getPastureAnimalName(rewardId) : '幼崽');
            logPasture(`育种室免费培育「${getPastureAnimalName(targetAnimalId)}」→ ${rewardName} ×${rewardCount}`, {
                event: '牧场育种室',
                animalId: targetAnimalId,
                rewardId,
                rewardCount,
            });
            noteEvent('info', `牧场育种室免费培育获得 ${rewardName} ×${rewardCount}`);
            if (reply && reply.state) {
                latestState = formatLabState(reply.state, Date.now());
                if (latestState.freeRemain <= 0) break;
            }
        } catch (err) {
            const code = extractServerErrorCode(err);
            const msg = String((err && err.message) || '');
            if (code === 1053002 || /动物培育所/.test(msg)) {
                logPasture(`育种室免费培育跳过（培育所尚未解锁或摆放，6 小时内不重试）：${msg}`, { event: '牧场育种室跳过' });
                labNextCheckAtMs = Date.now() + LAB_NOT_BUILT_COOLDOWN_MS;
                break;
            }
            if (code === 1053003 || /暂未开放培育/.test(msg)) {
                logPasture(`育种室动物「${getPastureAnimalName(targetAnimalId)}」暂不可培育，尝试下一候选`, { event: '牧场育种室跳过' });
                candidateIdx += 1;
                i -= 1; // 不消耗本轮免费次数配额
                if (candidateIdx >= candidates.length) {
                    labNextCheckAtMs = Date.now() + LAB_CHECK_COOLDOWN_MS;
                }
                continue;
            }
            logPasture(`育种室免费培育跳过：${msg}`, { event: '牧场育种室跳过' });
            labNextCheckAtMs = Date.now() + LAB_CHECK_COOLDOWN_MS;
            break;
        }
    }

    if (latestState.freeRemain <= 0) {
        const ts = Date.now();
        labNextCheckAtMs = latestState.nextResetAtMs > ts
            ? Math.min(latestState.nextResetAtMs + 5000, ts + 60 * 60_000)
            : ts + LAB_CHECK_COOLDOWN_MS;
    }
    return done;
}

/** 测试用：清掉每日例程状态 */
function resetRoutineForTests() {
    daily.dateKey = '';
    daily.share = { done: false, nextAt: 0, result: '' };
    daily.benefit = { done: false, nextAt: 0, result: '' };
    labNextCheckAtMs = 0;
    lastMarketCheckAtMs = 0;
    lastFacilityCheckAtMs = 0;
    facilityUpgradeBlockedUntil.clear();
}

module.exports = {
    MARKET_EXCHANGES,
    LAB_RESEARCH_CANDIDATES,
    MAX_FRIENDS_PER_ROUND,
    gameDateKey,
    hasPendingDailyWork,
    runMarketExchange,
    runFacilityUpgrade,
    runFillCans,
    runFeedBuckets,
    runClaimIllustrated,
    runDailyShare,
    runDailyBenefit,
    isClaimableFreeCanMallGood,
    runFriendInteraction,
    runLabFreeResearch,
    pickLabTargetAnimalIds,
    pickLabTargetAnimalId,
    getLabPanelView,
    manualResearchAnimal,
    formatLabState,
    resetRoutineForTests,
};