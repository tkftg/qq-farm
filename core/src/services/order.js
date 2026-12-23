/**
 * 订单系统服务（gamepb.orderpb.OrderService）
 *
 * - GetOrderPanel：获取订单面板、剩余提交/刷新次数、保底进度与全部槽位
 * - SubmitOrder：提交指定槽位订单获取奖励
 * - RefreshOrder：刷新指定槽位订单
 * - 支持自动提交可完成订单（automation.order_auto_submit，默认关闭，因消耗仓库作物）
 */

const { sendMsgAsync, isConnected } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum } = require('../utils/utils');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const { isAutomationOn } = require('../models/store');
const { getRewardSummary } = require('./reward-summary');
const { createModuleLogger } = require('./logger');
const { invalidatePanelBagCache } = require('./warehouse');

const ORDER_SERVICE = 'gamepb.orderpb.OrderService';
const ORDER_STATE_SUBMITTABLE = 1;
const ORDER_STATE_ITEMS_LACK = 2;
const PANEL_CACHE_MS = 20 * 1000;
const AUTO_COOLDOWN_MS = 5 * 60 * 1000;

const QUALITY_LABELS = {
    1: '普通',
    2: '精良',
    3: '稀有',
    4: '史诗',
    5: '传说',
};

const logger = createModuleLogger('order');

let panelCache = null;
let panelCacheAt = 0;
let lastAutoRunAt = 0;
let autoRunning = false;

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

function normalizeSlot(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const submitState = toNum(raw.submit_state);
    const quality = toNum(raw.order_quality);
    return {
        slotIndex: toNum(raw.slot_index),
        instanceId: String(raw.instance_id || ''),
        templateId: toNum(raw.template_id),
        poolId: toNum(raw.pool_id),
        quality,
        qualityLabel: QUALITY_LABELS[quality] || `品质${quality}`,
        reqItems: (Array.isArray(raw.req_items) ? raw.req_items : []).map(normalizeItem),
        rewardItems: (Array.isArray(raw.reward_items) ? raw.reward_items : []).map(normalizeItem),
        createdAt: toNum(raw.created_at),
        submitState,
        canSubmit: submitState === ORDER_STATE_SUBMITTABLE && Boolean(raw.instance_id),
        itemsLack: submitState === ORDER_STATE_ITEMS_LACK,
    };
}

function normalizePanel(panel) {
    if (!panel || typeof panel !== 'object') {
        return {
            boardLevel: 0,
            slotNum: 0,
            submitLimit: 0,
            refreshLimit: 0,
            pityCount: 0,
            submitQuota: 0,
            refreshQuota: 0,
            rarePity: 0,
            slots: [],
            submittableCount: 0,
            fetchedAt: Date.now(),
        };
    }
    const slots = (Array.isArray(panel.slots) ? panel.slots : [])
        .map(normalizeSlot)
        .filter(Boolean)
        .sort((a, b) => a.slotIndex - b.slotIndex);

    return {
        boardLevel: toNum(panel.board_level),
        slotNum: toNum(panel.slot_num),
        submitLimit: toNum(panel.submit_limit),
        refreshLimit: toNum(panel.refresh_limit),
        pityCount: toNum(panel.pity_count),
        submitQuota: toNum(panel.submit_quota),
        refreshQuota: toNum(panel.refresh_quota),
        rarePity: toNum(panel.rare_pity),
        slots,
        submittableCount: slots.filter(s => s.canSubmit).length,
        fetchedAt: Date.now(),
    };
}

function invalidateOrderCache() {
    panelCache = null;
    panelCacheAt = 0;
}

async function getOrderPanel({ force = false } = {}) {
    const now = Date.now();
    if (!force && panelCache && now - panelCacheAt < PANEL_CACHE_MS) {
        return panelCache;
    }

    const req = types.OrderGetOrderPanelRequest.encode(
        types.OrderGetOrderPanelRequest.create({})
    ).finish();
    const { body } = await sendMsgAsync(ORDER_SERVICE, 'GetOrderPanel', req);
    const reply = types.OrderGetOrderPanelReply.decode(body);
    const normalized = normalizePanel(reply?.panel);
    panelCache = normalized;
    panelCacheAt = Date.now();
    return normalized;
}

async function submitOrder(slotIndex, instanceId) {
    const idx = toNum(slotIndex);
    const inst = String(instanceId || '').trim();
    if (idx < 0 || !inst) {
        throw new Error('无效的订单槽位或订单实例 ID');
    }

    const req = types.OrderSubmitOrderRequest.encode(
        types.OrderSubmitOrderRequest.create({
            slot_index: idx,
            instance_id: inst,
        })
    ).finish();
    const { body } = await sendMsgAsync(ORDER_SERVICE, 'SubmitOrder', req);
    invalidateOrderCache();
    invalidatePanelBagCache();

    const reply = types.OrderSubmitOrderReply.decode(body);
    const rawRewards = Array.isArray(reply?.rewards) ? reply.rewards : [];
    logger.info(`提交订单槽位 #${idx} 成功，获得 ${getRewardSummary(rawRewards)}`, { slotIndex: idx });
    return {
        ok: true,
        slotIndex: idx,
        newSlot: normalizeSlot(reply?.new_slot),
        rewards: rawRewards.map(normalizeItem),
        rawRewards,
        submitQuota: toNum(reply?.submit_quota),
        rarePity: toNum(reply?.rare_pity),
    };
}

async function refreshOrder(slotIndex) {
    const idx = toNum(slotIndex);
    if (idx < 0) throw new Error('无效的订单槽位');

    const req = types.OrderRefreshOrderRequest.encode(
        types.OrderRefreshOrderRequest.create({ slot_index: idx })
    ).finish();
    const { body } = await sendMsgAsync(ORDER_SERVICE, 'RefreshOrder', req);
    invalidateOrderCache();

    const reply = types.OrderRefreshOrderReply.decode(body);
    return {
        ok: true,
        slotIndex: idx,
        newSlot: normalizeSlot(reply?.new_slot),
        refreshQuota: toNum(reply?.refresh_quota),
        rarePity: toNum(reply?.rare_pity),
    };
}

async function submitAllSubmittableOrders({ maxCount = 5, silent = false } = {}) {
    let panel = await getOrderPanel({ force: true });
    let submitted = 0;
    const rawRewards = [];

    for (let step = 0; step < Math.max(1, maxCount); step++) {
        if (panel.submitQuota <= 0) break;
        const candidate = panel.slots.find(s => s.canSubmit);
        if (!candidate) break;
        try {
            const res = await submitOrder(candidate.slotIndex, candidate.instanceId);
            submitted += 1;
            rawRewards.push(...(res.rawRewards || []));
            panel = await getOrderPanel({ force: true });
        } catch (err) {
            if (!silent) logger.warn(`自动提交订单槽位 #${candidate.slotIndex} 失败: ${err?.message || err}`);
            break;
        }
    }

    return {
        ok: true,
        submitted,
        rewards: rawRewards.map(normalizeItem),
        panel,
    };
}

async function checkAndAutoSubmitOrders() {
    if (!isConnected()) return { skipped: true, reason: 'disconnected' };
    if (!isAutomationOn('order_auto_submit')) return { skipped: true, reason: 'disabled' };
    if (autoRunning) return { skipped: true, reason: 'busy' };
    if (Date.now() - lastAutoRunAt < AUTO_COOLDOWN_MS) {
        return { skipped: true, reason: 'cooldown' };
    }

    autoRunning = true;
    try {
        lastAutoRunAt = Date.now();
        return await submitAllSubmittableOrders({ maxCount: 3, silent: false });
    } catch (err) {
        logger.warn(`自动处理订单失败: ${err?.message || err}`);
        return { ok: false, error: String(err?.message || err) };
    } finally {
        autoRunning = false;
    }
}

module.exports = {
    ORDER_STATE_SUBMITTABLE,
    ORDER_STATE_ITEMS_LACK,
    invalidateOrderCache,
    getOrderPanel,
    submitOrder,
    refreshOrder,
    submitAllSubmittableOrders,
    checkAndAutoSubmitOrders,
};
