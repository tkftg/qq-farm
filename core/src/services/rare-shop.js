/**
 * 稀有商店服务（shop_id = 8，每周一、周五刷新）
 *
 * - 对应官方 `ShopService.RefreshShopInfo` / `RefreshShopBuy` / `RefreshShopRefresh`
 * - 支持面板只读缓存（60s + 在途合并 + 冷却）与手动购买 / 钻石刷新
 * - 自动购买（任务自动领取联动 + 定时调度）：
 *   - 默认开启总开关与金币（1001）自动购买
 *   - 钻石（1004）自动购买开关默认关闭，仅开启后才会自动消耗钻石
 *   - 绝不自动触发钻石刷新货架，刷新仅限手动确认后执行
 */

const { getItemById, getItemImageById } = require('../config/gameConfig');
const { getAutomation } = require('../models/store');
const { sendMsgAsync, getUserState } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum, log, logWarn, randomDelay } = require('../utils/utils');
const { getBag, getBagItems } = require('./warehouse');

const SHOP_SERVICE = 'gamepb.shoppb.ShopService';
const IAA_SERVICE = 'gamepb.iaapb.IaaService';
const RARE_SHOP_ID = 8;
const GOLD_ITEM_ID = 1001;
const DIAMOND_ITEM_ID = 1004;
const IAAS_REWARDED = 2;
const IAAS_LIMIT_REACHED = 4;

const CURRENCY_NAMES = {
    [GOLD_ITEM_ID]: '金币',
    1002: '点券',
    [DIAMOND_ITEM_ID]: '钻石',
    1005: '金豆豆',
};

const RARE_PANEL_CACHE_MS = 60 * 1000;
const AUTO_BUY_CHECK_INTERVAL_MS = 30 * 60 * 1000;
const AUTO_BUY_SKIP_THROTTLE_MS = 25 * 60 * 1000;

let panelRareCache = null;
let panelRareCacheAt = 0;
let panelRareInFlight = null;
let panelRareRetryAfter = 0;

let autoBuyRunning = false;
let lastAutoCheckAt = 0;
let lastCheckedNextRefreshTime = 0;
let lastKnownHasActionable = true;

function getCurrencyName(currencyId) {
    const id = toNum(currencyId);
    if (CURRENCY_NAMES[id]) return CURRENCY_NAMES[id];
    const item = getItemById(id);
    return (item && item.name) ? String(item.name) : `货币#${id}`;
}

function normalizeRefreshState(raw) {
    if (!raw || typeof raw !== 'object') {
        return {
            periodNew: false,
            remindUnsold: false,
            remindAd: false,
            nextRefreshTime: 0,
            remindBefore: false,
        };
    }
    return {
        periodNew: !!raw.period_new,
        remindUnsold: !!raw.remind_unsold,
        remindAd: !!raw.remind_ad,
        nextRefreshTime: toNum(raw.next_refresh_time),
        remindBefore: !!raw.remind_before,
    };
}

function normalizeSlotCard(card) {
    const slot = toNum(card?.slot);
    const itemId = toNum(card?.item_id);
    const leftCount = Math.max(0, toNum(card?.item_count));
    const maxCount = Math.max(leftCount, toNum(card?.max_item_count));
    const boughtCount = Math.max(0, maxCount - leftCount);
    const currencyId = toNum(card?.cost_item_id);
    const unitPrice = Math.max(0, toNum(card?.unit_price));
    const itemInfo = getItemById(itemId);

    return {
        slot,
        itemId,
        name: (itemInfo && itemInfo.name) ? String(itemInfo.name) : `物品#${itemId}`,
        image: getItemImageById(itemId),
        leftCount,
        maxCount,
        boughtCount,
        currencyId,
        currencyName: getCurrencyName(currencyId),
        unitPrice,
        discount: String(card?.discount || '').trim(),
        need: !!card?.need,
        soldOut: leftCount <= 0,
        isGold: currencyId === GOLD_ITEM_ID,
        isDiamond: currencyId === DIAMOND_ITEM_ID,
    };
}

function normalizeChannels(rawChannels = []) {
    const ad = { channel: 1, used: 0, limit: 0, left: 0 };
    const diamond = { channel: 2, used: 0, limit: 0, left: 0, costItemId: DIAMOND_ITEM_ID, costCount: 0 };

    for (const ch of rawChannels || []) {
        const channel = toNum(ch?.channel);
        const used = Math.max(0, toNum(ch?.used));
        const limit = Math.max(0, toNum(ch?.limit));
        const left = Math.max(0, limit - used);
        if (channel === 1) {
            ad.used = used;
            ad.limit = limit;
            ad.left = left;
        } else if (channel === 2) {
            const firstCost = Array.isArray(ch?.costs) && ch.costs[0] ? ch.costs[0] : null;
            diamond.used = used;
            diamond.limit = limit;
            diamond.left = left;
            diamond.costItemId = toNum(firstCost?.item_id) || DIAMOND_ITEM_ID;
            diamond.costCount = Math.max(0, toNum(firstCost?.count));
        }
    }
    return { ad, diamond };
}

function normalizeRareShopInfo(reply) {
    const slots = (reply?.slots || []).map(normalizeSlotCard);
    return {
        shopId: RARE_SHOP_ID,
        version: toNum(reply?.version),
        slots,
        channels: normalizeChannels(reply?.channels || []),
        refreshState: normalizeRefreshState(reply?.refresh_state),
        showIntro: !!reply?.show_intro,
        adId: toNum(reply?.ad_id),
        fetchedAt: Date.now(),
    };
}

async function getRareShopInfo() {
    const request = types.RefreshShopInfoRequest.encode(
        types.RefreshShopInfoRequest.create({ shop_id: RARE_SHOP_ID })
    ).finish();
    const { body } = await sendMsgAsync(SHOP_SERVICE, 'RefreshShopInfo', request);
    const decoded = types.RefreshShopInfoReply.decode(body);
    return normalizeRareShopInfo(decoded);
}

async function getRareShopForPanel(force = false) {
    const now = Date.now();
    if (!force && panelRareCache && now - panelRareCacheAt < RARE_PANEL_CACHE_MS) {
        return panelRareCache;
    }
    if (!force && panelRareInFlight) return panelRareInFlight;
    if (!force && now < panelRareRetryAfter) {
        throw new Error('稀有商店读取冷却中，请稍后再试');
    }

    const pending = (async () => {
        try {
            const info = await getRareShopInfo();
            if (panelRareInFlight === pending) {
                panelRareCache = info;
                panelRareCacheAt = Date.now();
                panelRareRetryAfter = 0;
            }
            return info;
        } catch (err) {
            if (panelRareInFlight === pending) {
                panelRareRetryAfter = Date.now() + RARE_PANEL_CACHE_MS;
            }
            throw err;
        }
    })();

    panelRareInFlight = pending;
    try {
        return await pending;
    } finally {
        if (panelRareInFlight === pending) panelRareInFlight = null;
    }
}

function invalidatePanelRareShopCache() {
    panelRareCache = null;
    panelRareCacheAt = 0;
    panelRareRetryAfter = 0;
    panelRareInFlight = null;
}

async function readBalances() {
    const userState = getUserState() || {};
    const gold = Math.max(0, toNum(userState.gold));
    let diamond = Math.max(0, toNum(userState.bagDiamond));
    try {
        const bag = await getBag();
        const items = getBagItems(bag);
        for (const item of items || []) {
            if (toNum(item?.id) === DIAMOND_ITEM_ID) {
                diamond = Math.max(0, toNum(item?.count));
                break;
            }
        }
    } catch {
        // 保持原有自动购买限制，仅使用背包数据，不因面板余额修正而扩大消费范围。
    }
    return { gold, diamond };
}

function getBalanceForCurrency(balances, currencyId) {
    const id = toNum(currencyId);
    if (id === GOLD_ITEM_ID) return balances.gold;
    if (id === DIAMOND_ITEM_ID) return balances.diamond;
    return 0;
}

async function buyRareShopGoods({ slot, count = 1, version = 0, confirmDiamond = false } = {}) {
    const slotNum = toNum(slot);
    if (slotNum < 0) throw new Error('无效的稀有商店槽位');

    const buyCount = Math.max(1, toNum(count) || 1);
    const shopInfo = await getRareShopInfo();
    const target = shopInfo.slots.find(s => s.slot === slotNum);
    if (!target) throw new Error(`未找到槽位 ${slotNum} 的稀有商品`);
    if (target.leftCount <= 0) throw new Error(`${target.name} 已售罄`);
    if (target.currencyId === DIAMOND_ITEM_ID && confirmDiamond !== true) {
        const err = new Error(`购买「${target.name}」需要消耗钻石，请先二次确认`);
        err.code = 'DIAMOND_CONFIRM_REQUIRED';
        throw err;
    }

    const requestVersion = toNum(version) || shopInfo.version;
    const actualCount = Math.min(buyCount, target.leftCount);

    const request = types.RefreshShopBuyRequest.encode(
        types.RefreshShopBuyRequest.create({
            shop_id: RARE_SHOP_ID,
            version: requestVersion,
            slot: slotNum,
            item_count: actualCount,
        })
    ).finish();
    const { body } = await sendMsgAsync(SHOP_SERVICE, 'RefreshShopBuy', request);
    invalidatePanelRareShopCache();
    const reply = types.RefreshShopBuyReply.decode(body);

    const getItems = (reply?.get_items || []).map(item => ({
        id: toNum(item?.id),
        count: toNum(item?.count),
    }));
    const costItems = (reply?.cost_items || []).map(item => ({
        id: toNum(item?.id),
        count: toNum(item?.count),
    }));

    return {
        card: reply?.card ? normalizeSlotCard(reply.card) : null,
        getItems,
        costItems,
        refreshState: normalizeRefreshState(reply?.refresh_state),
    };
}

async function refreshRareShopByDiamond({ version = 0, confirmDiamond = false } = {}) {
    if (confirmDiamond !== true) {
        const err = new Error('钻石刷新稀有商店需要二次确认');
        err.code = 'DIAMOND_CONFIRM_REQUIRED';
        throw err;
    }

    let targetVersion = toNum(version);
    if (!targetVersion) {
        const info = await getRareShopInfo();
        targetVersion = info.version;
    }

    const request = types.RefreshShopRefreshRequest.encode(
        types.RefreshShopRefreshRequest.create({
            shop_id: RARE_SHOP_ID,
            version: targetVersion,
        })
    ).finish();
    const { body } = await sendMsgAsync(SHOP_SERVICE, 'RefreshShopRefresh', request);
    invalidatePanelRareShopCache();
    const reply = types.RefreshShopRefreshReply.decode(body);
    return normalizeRareShopInfo(reply);
}

/**
 * 尝试通过 IaaService.RequestAd 触发稀有商店广告刷新：
 * - 若账号享有免看特权且服务端返回 IAAS_REWARDED，可立即刷新货架；
 * - 普通账号返回待观看状态时直接中止并返回提示，严禁调用 ReportAd 伪造完播。
 */
async function tryRefreshRareShopByAd() {
    const info = await getRareShopInfo();
    const adChannel = info.channels && info.channels.ad ? info.channels.ad : { left: 0 };
    if (toNum(adChannel.left) <= 0) {
        const err = new Error('本周期广告刷新次数已用完');
        err.code = 'RARE_AD_LIMIT_REACHED';
        err.business = true;
        throw err;
    }
    if (toNum(info.adId) <= 0) {
        const err = new Error('当前稀有商店未返回有效的广告位 ID');
        err.code = 'RARE_AD_UNAVAILABLE';
        err.business = true;
        throw err;
    }

    const request = types.IaaRequestAdRequest.encode(
        types.IaaRequestAdRequest.create({
            ad_id: info.adId,
            ssv: false,
        })
    ).finish();
    const { body } = await sendMsgAsync(IAA_SERVICE, 'RequestAd', request);
    const reply = types.IaaRequestAdReply.decode(body);
    const status = toNum(reply && reply.status);

    if (status === IAAS_REWARDED) {
        invalidatePanelRareShopCache();
        const latestInfo = await getRareShopInfo();
        log('商城', '稀有商店免广告刷新成功', {
            module: 'shop',
            event: '稀有商店广告刷新',
            result: 'rewarded',
            adId: info.adId,
        });
        return {
            refreshed: true,
            adWatchRequired: false,
            status,
            shop: latestInfo,
            message: '免广告特权生效，稀有商店货架已刷新',
        };
    }

    if (status === IAAS_LIMIT_REACHED) {
        return {
            refreshed: false,
            adWatchRequired: false,
            status,
            shop: info,
            message: '本周期广告刷新次数已达上限',
        };
    }

    return {
        refreshed: false,
        adWatchRequired: true,
        status,
        shop: info,
        message: '当前账号无免广告特权，需在手机端微信/QQ小程序内观看广告刷新',
    };
}

function isSlotAllowedByAutomation(slotCard, automation) {
    if (!slotCard || slotCard.leftCount <= 0) return { allowed: false, reason: 'sold_out' };
    if (slotCard.currencyId === GOLD_ITEM_ID) {
        return automation.rare_shop_allow_gold !== false
            ? { allowed: true }
            : { allowed: false, reason: 'gold_disabled' };
    }
    if (slotCard.currencyId === DIAMOND_ITEM_ID) {
        return automation.rare_shop_allow_diamond === true
            ? { allowed: true }
            : { allowed: false, reason: 'diamond_disabled' };
    }
    return { allowed: false, reason: 'unsupported_currency' };
}

function shouldSkipThrottledCheck(force, now) {
    if (force) return false;
    if (lastKnownHasActionable) return false;
    if (lastAutoCheckAt <= 0 || now - lastAutoCheckAt >= AUTO_BUY_SKIP_THROTTLE_MS) return false;
    const nowSec = Math.floor(now / 1000);
    if (lastCheckedNextRefreshTime > 0 && nowSec >= lastCheckedNextRefreshTime) return false;
    return true;
}

async function checkAndAutoBuyRareShop({ force = false, source = 'schedule' } = {}) {
    const automation = getAutomation() || {};
    if (automation.rare_shop_auto_buy !== true) {
        return { skipped: true, reason: 'disabled', bought: [] };
    }
    if (autoBuyRunning) {
        return { skipped: true, reason: 'in_flight', bought: [] };
    }

    const now = Date.now();
    if (shouldSkipThrottledCheck(force, now)) {
        return { skipped: true, reason: 'throttled', bought: [] };
    }

    autoBuyRunning = true;
    try {
        let info = await getRareShopInfo();
        let balances = await readBalances();
        const bought = [];
        const skippedSlots = [];
        let versionRetried = false;

        for (let idx = 0; idx < info.slots.length; idx += 1) {
            const card = info.slots[idx];
            if (card.leftCount <= 0) continue;

            const verdict = isSlotAllowedByAutomation(card, automation);
            if (!verdict.allowed) {
                skippedSlots.push({ slot: card.slot, name: card.name, reason: verdict.reason });
                continue;
            }

            const balance = getBalanceForCurrency(balances, card.currencyId);
            const affordableCount = card.unitPrice > 0
                ? Math.min(card.leftCount, Math.floor(balance / card.unitPrice))
                : card.leftCount;

            if (affordableCount <= 0) {
                skippedSlots.push({ slot: card.slot, name: card.name, reason: 'insufficient_balance' });
                continue;
            }

            try {
                const request = types.RefreshShopBuyRequest.encode(
                    types.RefreshShopBuyRequest.create({
                        shop_id: RARE_SHOP_ID,
                        version: info.version,
                        slot: card.slot,
                        item_count: affordableCount,
                    })
                ).finish();
                const { body } = await sendMsgAsync(SHOP_SERVICE, 'RefreshShopBuy', request);
                invalidatePanelRareShopCache();
                types.RefreshShopBuyReply.decode(body);

                const totalCost = card.unitPrice * affordableCount;
                if (card.currencyId === GOLD_ITEM_ID) balances.gold = Math.max(0, balances.gold - totalCost);
                if (card.currencyId === DIAMOND_ITEM_ID) balances.diamond = Math.max(0, balances.diamond - totalCost);

                bought.push({
                    slot: card.slot,
                    itemId: card.itemId,
                    name: card.name,
                    count: affordableCount,
                    currencyId: card.currencyId,
                    currencyName: card.currencyName,
                    cost: totalCost,
                });

                log('商城', `稀有商店自动购买：${card.name}×${affordableCount}，消耗 ${totalCost} ${card.currencyName}`, {
                    module: 'shop',
                    event: '稀有商店自动购买',
                    result: 'success',
                    source,
                    itemId: card.itemId,
                    count: affordableCount,
                    currencyId: card.currencyId,
                    cost: totalCost,
                });

                await randomDelay(500, 1000);
            } catch (err) {
                // 仅在版本变化类冲突时重拉一次货架后重试同一槽位
                if (!versionRetried && err.isServerBusinessError) {
                    versionRetried = true;
                    info = await getRareShopInfo();
                    balances = await readBalances();
                    idx = -1;
                    continue;
                }
                logWarn('商城', `稀有商店购买「${card.name}」失败: ${err.message}`, {
                    module: 'shop',
                    event: '稀有商店自动购买',
                    result: 'error',
                    source,
                    slot: card.slot,
                    error: err.message,
                });
            }
        }

        // 记录是否还有未处理的允许槽位，避免在未刷新窗口内高频重复拉取
        const latestInfo = bought.length > 0 ? await getRareShopInfo().catch(() => info) : info;
        lastAutoCheckAt = Date.now();
        lastCheckedNextRefreshTime = latestInfo.refreshState?.nextRefreshTime || 0;
        lastKnownHasActionable = latestInfo.slots.some(card => {
            if (card.leftCount <= 0) return false;
            return isSlotAllowedByAutomation(card, automation).allowed;
        });

        return {
            skipped: false,
            source,
            bought,
            skippedSlots,
            nextRefreshTime: lastCheckedNextRefreshTime,
        };
    } catch (err) {
        logWarn('商城', `稀有商店自动购买检查失败: ${err.message}`, {
            module: 'shop',
            event: '稀有商店自动购买',
            result: 'error',
            source,
            error: err.message,
        });
        return { skipped: true, reason: 'error', error: err.message, bought: [] };
    } finally {
        autoBuyRunning = false;
    }
}

function nextRareShopCheckDelayMs() {
    const spread = Math.floor(AUTO_BUY_CHECK_INTERVAL_MS * 0.2);
    const jittered = AUTO_BUY_CHECK_INTERVAL_MS - spread + Math.floor(Math.random() * (spread * 2 + 1));
    if (lastCheckedNextRefreshTime > 0) {
        const untilRefreshMs = lastCheckedNextRefreshTime * 1000 - Date.now();
        if (untilRefreshMs > 5_000 && untilRefreshMs < jittered) {
            return untilRefreshMs + 3_000;
        }
    }
    return jittered;
}

function cleanupRareShop() {
    invalidatePanelRareShopCache();
    autoBuyRunning = false;
    lastAutoCheckAt = 0;
    lastCheckedNextRefreshTime = 0;
    lastKnownHasActionable = true;
}

module.exports = {
    RARE_SHOP_ID,
    GOLD_ITEM_ID,
    DIAMOND_ITEM_ID,
    getRareShopInfo,
    getRareShopForPanel,
    invalidatePanelRareShopCache,
    buyRareShopGoods,
    refreshRareShopByDiamond,
    tryRefreshRareShopByAd,
    isSlotAllowedByAutomation,
    checkAndAutoBuyRareShop,
    nextRareShopCheckDelayMs,
    cleanupRareShop,
};
