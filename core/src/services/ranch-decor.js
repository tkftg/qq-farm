/**
 * 牧场装饰与装饰奖励服务（gamepb.ranchdecorpb.RanchDecorService）
 *
 * - 支持查询牧场装饰面板（GetRanchDecorPanel）：漫游动物装饰、网格建筑装饰、套装光环、待领奖励
 * - 支持摆放/召回装饰（PlaceDecor / RecallDecor）
 * - 支持一键领取所有待领装饰产出奖励（ClaimDecorRewards）
 * - 支持零消耗日常自动领取（automation.ranch_decor_auto_claim，默认开启）
 */

const { sendMsgAsync, isConnected, getUserState } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum, toLong } = require('../utils/utils');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const { isAutomationOn } = require('../models/store');
const { getRewardSummary } = require('./reward-summary');
const { createModuleLogger } = require('./logger');

const RANCH_DECOR_SERVICE = 'gamepb.ranchdecorpb.RanchDecorService';
const CACHE_MS = 30 * 1000;
const AUTO_ERROR_COOLDOWN_MS = 30 * 60 * 1000;

const logger = createModuleLogger('ranch-decor');

let cachedOverview = null;
let cachedAt = 0;
let autoRunning = false;
let autoCooldownUntil = 0;

function normalizeItem(raw) {
    const id = toNum(raw?.id);
    const count = toNum(raw?.count);
    const info = getItemById(id);
    return {
        id,
        count,
        name: info?.name || `物品#${id}`,
        image: getItemImageById(id) || '',
    };
}

function normalizeSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') {
        return {
            slotLimit: 0,
            placedCount: 0,
            pendingRewardTotal: 0,
            hasUnviewedNew: false,
            snapshotAtMs: 0,
            decors: [],
            auras: [],
        };
    }
    const decors = (Array.isArray(snapshot.decors) ? snapshot.decors : []).map((d) => {
        const itemId = toNum(d?.item_id) || toNum(d?.roaming_animal?.item?.id);
        const meta = getItemById(itemId);
        const kind = toNum(d?.kind);
        const pendingCount = toNum(d?.reward?.pending_count);
        const maxCount = toNum(d?.reward?.max_count);
        const nextRewardAtMs = toNum(d?.reward?.next_reward_at_ms);
        const intervalMs = toNum(d?.reward?.interval_ms);
        return {
            kind,
            kindLabel: kind === 2 ? '建筑装饰' : '漫游装饰',
            isPlaced: !!d?.is_placed,
            entityId: String(d?.entity_id ?? 0),
            itemUid: String(d?.item_uid ?? 0),
            itemId,
            name: meta?.name || `装饰#${itemId}`,
            image: getItemImageById(itemId) || '',
            placedAtMs: toNum(d?.placed_at_ms),
            unequipReadyAtMs: toNum(d?.unequip_ready_at_ms),
            pendingCount,
            maxCount,
            nextRewardAtMs,
            intervalMs,
            posX: d?.grid_building?.pos ? toNum(d.grid_building.pos.pos_x) : null,
            posY: d?.grid_building?.pos ? toNum(d.grid_building.pos.pos_y) : null,
            rotation: d?.grid_building ? toNum(d.grid_building.rotation) : 0,
        };
    });
    const auras = (Array.isArray(snapshot.auras) ? snapshot.auras : []).map((a) => ({
        seriesId: toNum(a?.series_id),
        attrId: toNum(a?.attr_id),
        placedCount: toNum(a?.placed_count),
        activeThreshold: toNum(a?.active_threshold),
        active: toNum(a?.placed_count) >= toNum(a?.active_threshold) && toNum(a?.active_threshold) > 0,
        bondBonusBp: toNum(a?.bond_bonus_bp),
        unitBonusBp: toNum(a?.unit_bonus_bp),
        totalBonusBp: toNum(a?.total_bonus_bp),
    }));
    const placedCount = decors.filter(d => d.isPlaced).length;
    const pendingRewardTotal = decors.reduce((sum, d) => sum + d.pendingCount, 0);
    return {
        slotLimit: toNum(snapshot.slot_limit),
        placedCount,
        pendingRewardTotal,
        hasUnviewedNew: !!snapshot.has_unviewed_new,
        snapshotAtMs: toNum(snapshot.snapshot_at_ms),
        decors,
        auras,
    };
}

function invalidateRanchDecorCache() {
    cachedOverview = null;
    cachedAt = 0;
}

async function getRanchDecorOverview(options = {}) {
    if (!isConnected()) throw new Error('账号未连接，无法获取牧场装饰面板');
    const force = options.force === true;
    const clearRedDot = options.clearRedDot === true;
    const now = Date.now();
    if (!force && !clearRedDot && cachedOverview && (now - cachedAt < CACHE_MS)) {
        return cachedOverview;
    }
    const hostGid = toNum(options.hostGid) || toNum(getUserState()?.gid) || 0;
    const req = types.RanchDecorGetRanchDecorPanelRequest.encode(
        types.RanchDecorGetRanchDecorPanelRequest.create({
            host_gid: toLong(hostGid),
            clear_entry_red_dot: clearRedDot,
        }),
    ).finish();
    try {
        const { body } = await sendMsgAsync(RANCH_DECOR_SERVICE, 'GetRanchDecorPanel', req);
        const reply = types.RanchDecorGetRanchDecorPanelReply.decode(body);
        const data = {
            available: true,
            hostGid,
            ...normalizeSnapshot(reply?.snapshot),
            updatedAt: now,
        };
        if (!options.hostGid) {
            cachedOverview = data;
            cachedAt = now;
        }
        return data;
    } catch (err) {
        const msg = String(err?.message || '');
        if (Number(err?.code) === 1020001 || msg.includes('1020001') || msg.includes('未解锁')) {
            return {
                available: false,
                unavailableReason: '当前账号暂未解锁牧场装饰或服务端未开放',
                hostGid,
                ...normalizeSnapshot(null),
                updatedAt: now,
            };
        }
        throw err;
    }
}

async function placeRanchDecor({ itemUid, kind = 1, posX = null, posY = null, rotation = 0 } = {}) {
    if (!isConnected()) throw new Error('账号未连接');
    const uidStr = String(itemUid || '').trim();
    if (!/^[1-9]\d*$/.test(uidStr)) throw new Error('无效的装饰道具 UID');
    const payload = {
        item_uid: toLong(uidStr),
        kind: toNum(kind) || 1,
    };
    if (posX != null && posY != null) {
        payload.grid_building = {
            pos: { pos_x: toNum(posX), pos_y: toNum(posY) },
            rotation: toNum(rotation) || 0,
        };
    }
    const req = types.RanchDecorPlaceDecorRequest.encode(
        types.RanchDecorPlaceDecorRequest.create(payload),
    ).finish();
    const { body } = await sendMsgAsync(RANCH_DECOR_SERVICE, 'PlaceDecor', req);
    const reply = types.RanchDecorPlaceDecorReply.decode(body);
    invalidateRanchDecorCache();
    logger.info(`已摆放牧场装饰 UID:${uidStr}`, { itemUid: uidStr, kind: payload.kind });
    return {
        ok: true,
        snapshot: normalizeSnapshot(reply?.snapshot),
        message: '摆放牧场装饰成功',
    };
}

async function recallRanchDecor(entityId) {
    if (!isConnected()) throw new Error('账号未连接');
    const idStr = String(entityId || '').trim();
    if (!/^[1-9]\d*$/.test(idStr)) throw new Error('无效的装饰实例 ID');
    const req = types.RanchDecorRecallDecorRequest.encode(
        types.RanchDecorRecallDecorRequest.create({ entity_id: toLong(idStr) }),
    ).finish();
    const { body } = await sendMsgAsync(RANCH_DECOR_SERVICE, 'RecallDecor', req);
    const reply = types.RanchDecorRecallDecorReply.decode(body);
    invalidateRanchDecorCache();
    const returnedItem = reply?.returned_item ? normalizeItem(reply.returned_item) : null;
    logger.info(`已召回牧场装饰 #${idStr}`, { entityId: idStr });
    return {
        ok: true,
        returnedItem,
        compensatedByMail: !!reply?.compensated_by_mail,
        snapshot: normalizeSnapshot(reply?.snapshot),
        message: returnedItem ? `已召回 ${returnedItem.name}` : '已召回牧场装饰',
    };
}

async function claimRanchDecorRewards() {
    if (!isConnected()) throw new Error('账号未连接');
    const req = types.RanchDecorClaimDecorRewardsRequest.encode(
        types.RanchDecorClaimDecorRewardsRequest.create({}),
    ).finish();
    const { body } = await sendMsgAsync(RANCH_DECOR_SERVICE, 'ClaimDecorRewards', req);
    const reply = types.RanchDecorClaimDecorRewardsReply.decode(body);
    invalidateRanchDecorCache();
    const rewards = (Array.isArray(reply?.rewards) ? reply.rewards : []).map(normalizeItem);
    const claimedList = (Array.isArray(reply?.claimed) ? reply.claimed : []).map(c => ({
        entityId: String(c?.entity_id ?? 0),
        claimedCount: toNum(c?.claimed_count),
    }));
    const summary = getRewardSummary(reply?.rewards || []);
    if (rewards.length > 0) {
        logger.info(`领取牧场装饰奖励成功：${summary || `${rewards.length} 项`}`, {
            claimed: claimedList.length,
        });
    }
    return {
        ok: true,
        rewards,
        claimed: claimedList,
        compensatedByMail: !!reply?.compensated_by_mail,
        snapshot: normalizeSnapshot(reply?.snapshot),
        message: summary ? `领取牧场装饰奖励：${summary}` : '当前暂无可领取的牧场装饰奖励',
    };
}

async function checkAndClaimRanchDecorRewards() {
    if (!isConnected() || !isAutomationOn('ranch_decor_auto_claim')) return { skipped: true };
    const now = Date.now();
    if (autoRunning || now < autoCooldownUntil) return { skipped: true };
    autoRunning = true;
    try {
        const overview = await getRanchDecorOverview({ force: true });
        if (!overview.available) {
            autoCooldownUntil = now + AUTO_ERROR_COOLDOWN_MS;
            return { skipped: true, reason: 'unavailable' };
        }
        if (overview.pendingRewardTotal <= 0) {
            return { ok: true, claimed: false };
        }
        const res = await claimRanchDecorRewards();
        return { ok: true, claimed: res.rewards.length > 0, rewards: res.rewards, message: res.message };
    } catch (err) {
        autoCooldownUntil = now + AUTO_ERROR_COOLDOWN_MS;
        return { ok: false, error: err?.message || String(err) };
    } finally {
        autoRunning = false;
    }
}

function resetRanchDecorStateForTest() {
    invalidateRanchDecorCache();
    autoRunning = false;
    autoCooldownUntil = 0;
}

module.exports = {
    getRanchDecorOverview,
    placeRanchDecor,
    recallRanchDecor,
    claimRanchDecorRewards,
    checkAndClaimRanchDecorRewards,
    invalidateRanchDecorCache,
    resetRanchDecorStateForTest,
};
