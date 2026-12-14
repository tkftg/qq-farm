/**
 * 宠物旅行纪念 - 文创藏品（CollectionService）业务封装与视图构建
 *
 * 协议：gamepb.collectionpb.CollectionService
 * 说明：
 * - 旅行文创藏品属于藏品分类 BLUE_LAND(1)，对应四川图册 collection_series_ids=3002；
 * - 激活（0★->1★）消耗 1 个本体、0 金币；1★ 起升星需消耗本体与大量金币（500万~3750万），
 *   严格只提供手动操作，绝不自动升星消耗金币。
 */

const CONFIG = require('../gameConfig/PetTravelConfig.json');
const network = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, toNum, log, logWarn } = require('../utils/utils');
const analyzer = require('./pet-travel-analyzer');

const COLLECTION_SERVICE = 'gamepb.collectionpb.CollectionService';
const PANEL_CACHE_MS = 15 * 1000;

const CATEGORY_BLUE_LAND = 1;
const VIEWED_TYPE_COLLECTION = 1;
const DISPLAY_SLOT_ORNAMENT = 1;

const relicsCfg = CONFIG.relics || {};
const defaultCategory = toNum(relicsCfg.category) || CATEGORY_BLUE_LAND;
const maxStarLevel = Math.max(1, toNum(relicsCfg.maxStarLevel) || 5);
const scoreRewardThresholds = Array.isArray(relicsCfg.scoreRewardThresholds)
    ? relicsCfg.scoreRewardThresholds.map(toNum).filter(n => n > 0).sort((a, b) => a - b)
    : [];

let collectionsCache = null;
let collectionsCacheAt = 0;
let collectionsInFlight = null;

function businessError(code, message) {
    const err = new Error(message);
    err.code = code;
    err.business = true;
    return err;
}

function normalizeRewards(rawRewards = []) {
    const out = [];
    for (const it of (Array.isArray(rawRewards) ? rawRewards : [])) {
        const id = toNum(it && it.id);
        const count = toNum(it && it.count);
        if (id <= 0 || count <= 0) continue;
        out.push({
            id,
            count,
            name: analyzer.resolveItemName(id),
        });
    }
    return out;
}

function summarizeRewardsText(rewards = []) {
    return (Array.isArray(rewards) ? rewards : [])
        .filter(r => toNum(r && r.count) > 0)
        .map(r => `${r.name || analyzer.resolveItemName(r.id)}×${r.count}`)
        .join('、');
}

function getStarScore(rarity, starLevel) {
    const star = toNum(starLevel);
    if (star <= 0) return 0;
    const map = relicsCfg.starScoresByRarity || {};
    const list = Array.isArray(map[String(rarity)]) ? map[String(rarity)] : [];
    return toNum(list[star - 1]) || 0;
}

function getUpgradeNeed(rarity, nextStar) {
    const star = toNum(nextStar);
    if (star <= 0 || star > maxStarLevel) return { needCount: 0, goldCost: 0 };
    const map = relicsCfg.starNeedsByRarity || {};
    const list = Array.isArray(map[String(rarity)]) ? map[String(rarity)] : [];
    const entry = list.find(x => toNum(x && x.starLevel) === star);
    return {
        needCount: toNum(entry && entry.needCount),
        goldCost: toNum(entry && entry.goldCost),
    };
}

function resolveRelicName(collectionId) {
    const cId = toNum(collectionId);
    for (const s of (Array.isArray(relicsCfg.series) ? relicsCfg.series : [])) {
        const hit = (Array.isArray(s.items) ? s.items : []).find(it => toNum(it && it.id) === cId);
        if (hit && hit.name) return hit.name;
    }
    return analyzer.resolveItemName(cId, '文创藏品');
}

async function callCollectionRpc(method, reqTypeName, rspTypeName, payloadObj = {}) {
    const ReqType = types[reqTypeName];
    const RspType = types[rspTypeName];
    const body = ReqType.encode(ReqType.create(payloadObj)).finish();
    const { body: raw } = await network.sendMsgAsync(COLLECTION_SERVICE, method, body);
    return RspType.decode(raw);
}

/** 面板缓存失效（写操作或收到展台变化推送时调用） */
function invalidateRelicsCache() {
    collectionsCache = null;
    collectionsCacheAt = 0;
    collectionsInFlight = null;
}

async function getCollections(categories = [defaultCategory]) {
    const cats = Array.isArray(categories) && categories.length > 0
        ? categories.map(toNum).filter(n => n > 0)
        : [defaultCategory];
    const reply = await callCollectionRpc(
        'GetCollections',
        'CollectionGetCollectionsRequest',
        'CollectionGetCollectionsReply',
        { categories: cats },
    );
    collectionsCache = reply;
    collectionsCacheAt = Date.now();
    return reply;
}

async function getCollectionsForPanel(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && collectionsCache && now - collectionsCacheAt < PANEL_CACHE_MS) {
        return collectionsCache;
    }
    if (collectionsInFlight && !forceRefresh) return collectionsInFlight;
    const pending = (async () => {
        const reply = await getCollections([defaultCategory]);
        return reply;
    })();
    collectionsInFlight = pending;
    try {
        return await pending;
    } finally {
        if (collectionsInFlight === pending) collectionsInFlight = null;
    }
}

async function upgradeCollectionItem(collectionId) {
    const reply = await callCollectionRpc(
        'UpgradeCollection',
        'CollectionUpgradeCollectionRequest',
        'CollectionUpgradeCollectionReply',
        {
            category: defaultCategory,
            collection_id: toLong(toNum(collectionId)),
        },
    );
    invalidateRelicsCache();
    return reply;
}

async function markCollectionViewed(collectionId) {
    const reply = await callCollectionRpc(
        'MarkCollectionViewed',
        'CollectionMarkCollectionViewedRequest',
        'CollectionMarkCollectionViewedReply',
        {
            viewed_type: VIEWED_TYPE_COLLECTION,
            item_id: toLong(toNum(collectionId)),
        },
    );
    invalidateRelicsCache();
    return reply;
}

async function switchSceneDisplay(itemId, pedestalId = 0) {
    const reply = await callCollectionRpc(
        'SwitchSceneDisplay',
        'CollectionSwitchSceneDisplayRequest',
        'CollectionSwitchSceneDisplayReply',
        {
            display_slot: {
                slot_type: DISPLAY_SLOT_ORNAMENT,
                display: {
                    category: defaultCategory,
                    item_id: toLong(toNum(itemId)),
                    pedestal_id: toLong(toNum(pedestalId)),
                },
            },
        },
    );
    invalidateRelicsCache();
    return reply;
}

async function claimCollectionReward() {
    const reply = await callCollectionRpc(
        'ClaimCollectionReward',
        'CollectionClaimCollectionRewardRequest',
        'CollectionClaimCollectionRewardReply',
        {
            category: defaultCategory,
        },
    );
    invalidateRelicsCache();
    return reply;
}

/** 纯函数：构建「文创藏品」前端视图 */
function buildRelicsView({ collectionsReply = null, userGold = -1 } = {}) {
    const details = Array.isArray(collectionsReply && collectionsReply.details) ? collectionsReply.details : [];
    const catDetail = details.find(d => toNum(d && d.category) === defaultCategory) || details[0] || null;
    const rawCollections = Array.isArray(catDetail && catDetail.collections) ? catDetail.collections : [];
    const infoMap = new Map();
    for (const c of rawCollections) {
        const id = toNum(c && c.collection_id);
        if (id > 0) infoMap.set(id, c);
    }

    const displaySlots = Array.isArray(collectionsReply && collectionsReply.display_slots) ? collectionsReply.display_slots : [];
    const ornamentSlot = displaySlots.find(s => toNum(s && s.slot_type) === DISPLAY_SLOT_ORNAMENT);
    const displayedItemId = toNum(ornamentSlot && ornamentSlot.display && ornamentSlot.display.item_id);
    const displayedPedestalId = toNum(ornamentSlot && ornamentSlot.display && ornamentSlot.display.pedestal_id);

    const globalCurrentScore = toNum(catDetail && catDetail.current_score);
    const globalClaimedRewardScore = toNum(catDetail && catDetail.claimed_reward_score);
    const canClaimScoreReward = scoreRewardThresholds.some(
        t => globalClaimedRewardScore < t && globalCurrentScore >= t,
    );
    const nextScoreRewardTarget = scoreRewardThresholds.find(t => globalClaimedRewardScore < t) || 0;

    let relicScore = 0;
    let totalCount = 0;
    let activatedCount = 0;
    let totalOwnedCopies = 0;
    let newCount = 0;
    let upgradableCount = 0;
    let activatableCount = 0;

    const cfgSeries = Array.isArray(relicsCfg.series) ? relicsCfg.series : [];
    const series = cfgSeries.map((s) => {
        const rarity = toNum(s && s.rarity) || 3;
        const rawItems = Array.isArray(s && s.items) ? s.items : [];
        let seriesActivatedCount = 0;
        let seriesScore = 0;

        const items = rawItems.map((meta) => {
            const id = toNum(meta && meta.id);
            const srv = infoMap.get(id);
            const starLevel = Math.max(0, toNum(srv && srv.star_level));
            const ownCount = Math.max(0, toNum(srv && srv.own_count));
            const isNew = Boolean(srv && srv.is_new);
            const firstObtainedTime = Math.max(0, toNum(srv && srv.first_obtained_time));
            const activated = starLevel > 0;
            const isMaxStar = starLevel >= maxStarLevel;
            const currentScore = getStarScore(rarity, starLevel);
            const nextStarLevel = isMaxStar ? 0 : starLevel + 1;
            const nextStarScore = nextStarLevel > 0 ? getStarScore(rarity, nextStarLevel) : currentScore;
            const { needCount: nextNeedCount, goldCost: nextGoldCost } = nextStarLevel > 0
                ? getUpgradeNeed(rarity, nextStarLevel)
                : { needCount: 0, goldCost: 0 };

            const goldEnough = toNum(userGold) < 0 || toNum(userGold) >= nextGoldCost;
            const canActivate = starLevel === 0 && ownCount >= nextNeedCount && nextNeedCount > 0;
            const canUpgrade = starLevel > 0 && !isMaxStar && ownCount >= nextNeedCount && nextNeedCount > 0 && goldEnough;
            const hasRedDot = isNew || canActivate || canUpgrade;
            const isDisplayed = displayedItemId > 0 && displayedItemId === id;

            totalCount += 1;
            totalOwnedCopies += ownCount;
            if (activated) {
                activatedCount += 1;
                seriesActivatedCount += 1;
                seriesScore += currentScore;
                relicScore += currentScore;
            }
            if (isNew) newCount += 1;
            if (canActivate) activatableCount += 1;
            if (canUpgrade) upgradableCount += 1;

            return {
                collectionId: id,
                seriesId: toNum(s && s.seriesId),
                name: String((meta && meta.name) || resolveRelicName(id)),
                desc: String((meta && meta.desc) || ''),
                rarity,
                rarityName: String((s && s.rarityName) || '珍品'),
                starLevel,
                maxStarLevel,
                ownCount,
                isNew,
                firstObtainedTime,
                activated,
                isMaxStar,
                currentScore,
                nextStarLevel,
                nextStarScore,
                nextNeedCount,
                nextGoldCost,
                canActivate,
                canUpgrade,
                goldEnough,
                hasRedDot,
                isDisplayed,
            };
        });

        return {
            seriesId: toNum(s && s.seriesId),
            bookId: toNum(s && s.bookId) || 1,
            name: String((s && s.name) || '文创藏品'),
            desc: String((s && s.desc) || ''),
            cityId: toNum(s && s.cityId),
            cityName: String((s && s.cityName) || ''),
            rarity,
            rarityName: String((s && s.rarityName) || '珍品'),
            totalCount: items.length,
            activatedCount: seriesActivatedCount,
            score: seriesScore,
            items,
        };
    });

    const displayedItemName = displayedItemId > 0 ? resolveRelicName(displayedItemId) : '';

    return {
        category: defaultCategory,
        maxStarLevel,
        relicScore,
        globalCurrentScore,
        globalClaimedRewardScore,
        canClaimScoreReward,
        nextScoreRewardTarget,
        displayedItemId,
        displayedItemName,
        displayedPedestalId,
        userGold: toNum(userGold),
        series,
        stats: {
            totalCount,
            activatedCount,
            totalOwnedCopies,
            newCount,
            activatableCount,
            upgradableCount,
            redDotCount: newCount + activatableCount + (canClaimScoreReward ? 1 : 0),
        },
    };
}

function readUserGold() {
    try {
        const state = network.getUserState ? network.getUserState() : null;
        return state && state.gold !== undefined ? toNum(state.gold) : -1;
    } catch {
        return -1;
    }
}

/** 获取「文创藏品」完整面板视图 */
async function getRelicsPanelView(forceRefresh = false) {
    const collectionsReply = await getCollectionsForPanel(forceRefresh);
    return buildRelicsView({
        collectionsReply,
        userGold: readUserGold(),
    });
}

/** 手动激活或升星指定文创藏品 */
async function manualUpgradeRelic(collectionId) {
    const cId = toNum(collectionId);
    if (cId <= 0) throw businessError('RELIC_INVALID_ID', '文创藏品 ID 无效');
    const rsp = await upgradeCollectionItem(cId);
    const name = resolveRelicName(cId);
    const starLevel = toNum(rsp && rsp.star_level);
    log('旅行纪念', `${starLevel === 1 ? '已激活' : '已升星'}文创藏品「${name}」至 ${starLevel}★`, {
        module: 'pet_travel',
        event: 'relic_upgrade',
        collectionId: cId,
        starLevel,
    });
    const view = await getRelicsPanelView(true);
    return {
        collectionId: cId,
        name,
        starLevel,
        ownCount: toNum(rsp && rsp.own_count),
        isMaxStar: Boolean(rsp && rsp.is_max_star),
        currentScore: toNum(rsp && rsp.current_score),
        view,
    };
}

/** 手动切换场景展示藏品（collectionId=0 表示取消展示） */
async function manualSwitchRelicDisplay(collectionId) {
    const cId = Math.max(0, toNum(collectionId));
    const current = await getCollectionsForPanel(false);
    const displaySlots = Array.isArray(current && current.display_slots) ? current.display_slots : [];
    const ornamentSlot = displaySlots.find(s => toNum(s && s.slot_type) === DISPLAY_SLOT_ORNAMENT);
    const pedestalId = toNum(ornamentSlot && ornamentSlot.display && ornamentSlot.display.pedestal_id);

    const rsp = await switchSceneDisplay(cId, pedestalId);
    const displayedItemId = toNum(rsp && rsp.display_slot && rsp.display_slot.display && rsp.display_slot.display.item_id);
    if (displayedItemId > 0) {
        log('旅行纪念', `已将文创藏品「${resolveRelicName(displayedItemId)}」设为主场景展示`, {
            module: 'pet_travel',
            event: 'relic_display',
            collectionId: displayedItemId,
        });
    } else {
        log('旅行纪念', '已取消主场景藏品展示', {
            module: 'pet_travel',
            event: 'relic_display_clear',
        });
    }
    const view = await getRelicsPanelView(true);
    return { displayedItemId, view };
}

/** 手动清除新藏品 NEW 标记（传 0 时清除全部旅行文创藏品的 NEW） */
async function manualClearRelicNew(collectionId = 0) {
    const targetId = toNum(collectionId);
    let ids = [];
    if (targetId > 0) {
        ids = [targetId];
    } else {
        const view = await getRelicsPanelView(false);
        for (const s of view.series) {
            for (const it of s.items) {
                if (it.isNew) ids.push(it.collectionId);
            }
        }
    }
    const clearedIds = [];
    for (const id of ids) {
        try {
            await markCollectionViewed(id);
            clearedIds.push(id);
        } catch (err) {
            logWarn('旅行纪念', `清除藏品 #${id} NEW 标记失败: ${(err && err.message) || err}`);
        }
    }
    const view = await getRelicsPanelView(true);
    return { clearedIds, view };
}

/** 手动领取藏品评分奖励 */
async function manualClaimRelicScoreReward() {
    const rsp = await claimCollectionReward();
    const rewards = normalizeRewards(rsp && rsp.total_rewards);
    const rewardText = summarizeRewardsText(rewards) || '领取完成';
    log('旅行纪念', `已领取文创藏品评分奖励：${rewardText}`, {
        module: 'pet_travel',
        event: 'relic_claim_score_reward',
        currentScore: toNum(rsp && rsp.current_score),
        claimedRewardScore: toNum(rsp && rsp.claimed_reward_score),
    });
    const view = await getRelicsPanelView(true);
    return {
        rewards,
        currentScore: toNum(rsp && rsp.current_score),
        claimedRewardScore: toNum(rsp && rsp.claimed_reward_score),
        view,
    };
}

module.exports = {
    COLLECTION_SERVICE,
    CATEGORY_BLUE_LAND,
    invalidateRelicsCache,
    getCollections,
    getCollectionsForPanel,
    buildRelicsView,
    getRelicsPanelView,
    manualUpgradeRelic,
    manualSwitchRelicDisplay,
    manualClearRelicNew,
    manualClaimRelicScoreReward,
};
