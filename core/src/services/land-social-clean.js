/**
 * 地块社交互动物品清理服务（gamepb.plantpb.PlantService.CleanSocialItems）
 *
 * 覆盖：
 * - 雪乡「扫雪」（清理地块上的 10024 雪球）
 * - 清理地块上的黄金虫（301101）、足球（301102）、乌云使坏瓶（5006）等挂在 plant.social_items / crop_social_events 上的社交道具
 * - 支持面板查看当前所有地块社交道具并一键清理，以及零消耗自动巡检清理（automation.clean_social_items_auto，默认开启）
 */

const { sendMsgAsync, isConnected } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum, toLong } = require('../utils/utils');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const { isAutomationOn } = require('../models/store');
const { getRewardSummary } = require('./reward-summary');
const { createModuleLogger } = require('./logger');
const { resolveSocialOwnerName, formatSocialOwnerLabel } = require('./social-owner-name');

const PLANT_SERVICE = 'gamepb.plantpb.PlantService';
const ITEM_SNOW_BALL_ID = 10024;
const KNOWN_CLEANABLE_ITEM_NAMES = {
    10024: '雪球',
    301101: '黄金虫',
    301102: '足球',
    5006: '乌云使坏瓶',
};
const AUTO_COOLDOWN_MS = 5 * 60 * 1000;

const logger = createModuleLogger('social-clean');

let autoRunning = false;
let lastAutoCheckAt = 0;
let lastSnapshotItems = [];

function extractSocialItemsFromLands(lands, options = {}) {
    const resolver = typeof options?.resolveOwnerName === 'function'
        ? options.resolveOwnerName
        : resolveSocialOwnerName;
    const entries = [];
    const seen = new Set();
    for (const land of Array.isArray(lands) ? lands : []) {
        if (!land || !land.unlocked || !land.plant) continue;
        const landId = toNum(land.id);
        if (landId <= 0) continue;
        const plantName = String(land.plant.name || `地块#${landId}`);
        const rawList = [
            ...(Array.isArray(land.plant.social_items) ? land.plant.social_items : []),
            ...(Array.isArray(land.plant.crop_social_events) ? land.plant.crop_social_events : []),
        ];
        for (const si of rawList) {
            const itemId = toNum(si?.item_id);
            if (itemId <= 0) continue;
            const key = `${landId}:${itemId}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const meta = getItemById(itemId);
            const ownerGid = toNum(si?.owner_gid ?? si?.owner_id);
            const ownerName = ownerGid > 0 ? String(resolver(ownerGid) || '').trim() : '';
            entries.push({
                landId,
                plantName,
                itemId,
                itemName: meta?.name || KNOWN_CLEANABLE_ITEM_NAMES[itemId] || `道具#${itemId}`,
                image: getItemImageById(itemId) || '',
                ownerGid,
                ownerName,
                putTime: toNum(si?.created_at ?? si?.put_time),
                isSnowball: itemId === ITEM_SNOW_BALL_ID,
            });
        }
    }
    return entries;
}

function formatCleanedItemsSummary(matchedItems) {
    if (!Array.isArray(matchedItems) || matchedItems.length === 0) return '';
    const counts = new Map();
    for (const item of matchedItems) {
        const itemName = String(item?.itemName || `道具#${toNum(item?.itemId)}`);
        const ownerLabel = formatSocialOwnerLabel(item?.ownerGid, item?.ownerName);
        const key = `${itemName}\0${ownerLabel}`;
        const prev = counts.get(key);
        if (prev) prev.count += 1;
        else counts.set(key, { itemName, ownerLabel, count: 1 });
    }
    return [...counts.values()]
        .map(({ itemName, ownerLabel, count }) => (
            ownerLabel ? `${itemName}×${count}（放置者：${ownerLabel}）` : `${itemName}×${count}`
        ))
        .join('、');
}

async function getOwnLandSocialItems(options = {}) {
    if (!isConnected()) throw new Error('账号未连接，无法检查地块社交道具');
    const { getAllLands } = require('./farm-api');
    const landsReply = options.landsReply || await getAllLands();
    const lands = Array.isArray(landsReply?.lands) ? landsReply.lands : [];
    const items = extractSocialItemsFromLands(lands);
    lastSnapshotItems = items;
    return {
        items,
        totalCount: items.length,
        snowballCount: items.filter(i => i.isSnowball).length,
        updatedAt: Date.now(),
    };
}

async function cleanLandSocialItems({ landIds = [], itemIds = [], items = null } = {}) {
    if (!isConnected()) throw new Error('账号未连接');
    let targetLandIds = (Array.isArray(landIds) ? landIds : []).map(toNum).filter(n => n > 0);
    let targetItemIds = (Array.isArray(itemIds) ? itemIds : []).map(toNum).filter(n => n > 0);
    let matchedItems = [];

    if (targetLandIds.length === 0 || targetItemIds.length === 0) {
        const snapshot = await getOwnLandSocialItems();
        if (snapshot.items.length === 0) {
            return {
                ok: true,
                cleanedCount: 0,
                rewards: [],
                message: '当前农田地块上没有需要清理的雪球或社交道具',
            };
        }
        const filtered = snapshot.items.filter(entry => (
            (targetLandIds.length === 0 || targetLandIds.includes(entry.landId))
            && (targetItemIds.length === 0 || targetItemIds.includes(entry.itemId))
        ));
        if (filtered.length === 0) {
            return {
                ok: true,
                cleanedCount: 0,
                rewards: [],
                message: '未匹配到可清理的指定地块社交道具',
            };
        }
        matchedItems = filtered;
        targetLandIds = [...new Set(filtered.map(e => e.landId))];
        targetItemIds = [...new Set(filtered.map(e => e.itemId))];
    } else {
        const sourceItems = Array.isArray(items) ? items : lastSnapshotItems;
        matchedItems = (Array.isArray(sourceItems) ? sourceItems : []).filter(entry => (
            targetLandIds.includes(toNum(entry?.landId))
            && targetItemIds.includes(toNum(entry?.itemId))
        ));
    }

    const req = types.CleanSocialItemsRequest.encode(
        types.CleanSocialItemsRequest.create({
            land_ids: targetLandIds.map(toLong),
            item_ids: targetItemIds.map(toLong),
        }),
    ).finish();
    const { body } = await sendMsgAsync(PLANT_SERVICE, 'CleanSocialItems', req);
    const reply = types.CleanSocialItemsReply.decode(body);

    const rewardItems = [];
    for (const drop of Array.isArray(reply?.land_op_drops) ? reply.land_op_drops : []) {
        for (const item of Array.isArray(drop?.rewards) ? drop.rewards : []) {
            rewardItems.push(item);
        }
    }
    const summary = getRewardSummary(rewardItems);
    const cleanedCount = Math.max(
        Array.isArray(reply?.land) ? reply.land.length : 0,
        targetLandIds.length,
    );
    const detailText = formatCleanedItemsSummary(matchedItems);
    logger.info(
        `已清理 ${cleanedCount} 块地上的社交道具/雪球${detailText ? `（${detailText}）` : ''}${summary ? `，获得 ${summary}` : ''}`,
        {
            landIds: targetLandIds,
            itemIds: targetItemIds,
            details: matchedItems.map(i => ({
                landId: toNum(i?.landId),
                itemId: toNum(i?.itemId),
                itemName: String(i?.itemName || ''),
                ownerGid: toNum(i?.ownerGid),
                ownerName: String(i?.ownerName || ''),
            })),
        },
    );
    return {
        ok: true,
        cleanedCount,
        landIds: targetLandIds,
        itemIds: targetItemIds,
        rewards: rewardItems.map((r) => {
            const id = toNum(r?.id);
            const meta = getItemById(id);
            return { id, count: toNum(r?.count), name: meta?.name || `物品#${id}` };
        }),
        message: `已清理 ${cleanedCount} 块地上的雪球/社交道具${summary ? `（获得 ${summary}）` : ''}`,
    };
}

async function checkAndCleanOwnSocialItems(options = {}) {
    if (!isConnected() || !isAutomationOn('clean_social_items_auto')) return { skipped: true };
    const now = Date.now();
    if (autoRunning || (!options.force && now - lastAutoCheckAt < AUTO_COOLDOWN_MS)) {
        return { skipped: true };
    }
    autoRunning = true;
    lastAutoCheckAt = now;
    try {
        const snapshot = await getOwnLandSocialItems(options);
        if (snapshot.items.length === 0) {
            return { ok: true, cleanedCount: 0 };
        }
        return await cleanLandSocialItems({
            landIds: [...new Set(snapshot.items.map(i => i.landId))],
            itemIds: [...new Set(snapshot.items.map(i => i.itemId))],
            items: snapshot.items,
        });
    } catch (err) {
        return { ok: false, error: err?.message || String(err) };
    } finally {
        autoRunning = false;
    }
}

function resetSocialCleanStateForTest() {
    autoRunning = false;
    lastAutoCheckAt = 0;
    lastSnapshotItems = [];
}

module.exports = {
    ITEM_SNOW_BALL_ID,
    extractSocialItemsFromLands,
    getOwnLandSocialItems,
    cleanLandSocialItems,
    checkAndCleanOwnSocialItems,
    resetSocialCleanStateForTest,
};
