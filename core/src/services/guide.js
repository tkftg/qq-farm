/**
 * 弱引导任务奖励服务（gamepb.guidepb.GuideService）
 *
 * - 支持查询当前引导进度与全部弱引导节点（GetInfo）
 * - 支持标记弱引导节点完成（SetWeakGuideNodeComplete）并领取奖励（ClaimWeakGuideReward）
 * - 状态枚举对照官方 WeakGuideModel.ts：status === 1 表示已完成且奖励可领取，status === 3 表示已领取
 * - 支持零消耗日常自动领取已完成的弱引导奖励（automation.weak_guide_auto_claim，默认开启）
 */

const { sendMsgAsync, isConnected } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum, toLong } = require('../utils/utils');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const { isAutomationOn } = require('../models/store');
const { getRewardSummary } = require('./reward-summary');
const { createModuleLogger } = require('./logger');

const GUIDE_SERVICE = 'gamepb.guidepb.GuideService';
const STATUS_CLAIMABLE = 1;
const STATUS_CLAIMED = 3;
const AUTO_COOLDOWN_MS = 30 * 60 * 1000;

const logger = createModuleLogger('guide');

let autoRunning = false;
let autoCooldownUntil = 0;

function normalizeItem(raw) {
    const id = toNum(raw?.id);
    const count = toNum(raw?.count);
    const meta = getItemById(id);
    return {
        id,
        count,
        name: meta?.name || `物品#${id}`,
        image: getItemImageById(id) || '',
    };
}

function normalizeWeakNode(node) {
    const id = toNum(node?.id);
    const status = toNum(node?.status);
    const items = (Array.isArray(node?.items) ? node.items : []).map(normalizeItem);
    const claimable = status === STATUS_CLAIMABLE;
    const claimed = status === STATUS_CLAIMED;
    return {
        id,
        status,
        statusLabel: claimed ? '已领取' : claimable ? '可领取' : '未完成',
        claimable,
        claimed,
        items,
    };
}

async function getGuideOverview() {
    if (!isConnected()) throw new Error('账号未连接，无法获取引导任务信息');
    const req = types.GuideGetInfoRequest.encode(
        types.GuideGetInfoRequest.create({}),
    ).finish();
    const { body } = await sendMsgAsync(GUIDE_SERVICE, 'GetInfo', req);
    const reply = types.GuideGetInfoReply.decode(body);
    const info = reply?.info || {};
    const nodes = (Array.isArray(info.weak_guide_nodes) ? info.weak_guide_nodes : [])
        .map(normalizeWeakNode)
        .sort((a, b) => Number(b.claimable) - Number(a.claimable) || a.id - b.id);
    return {
        currNodeId: toNum(info.curr_node_id),
        guideVersion: toNum(info.guide_version),
        nodes,
        claimableCount: nodes.filter(n => n.claimable).length,
        claimedCount: nodes.filter(n => n.claimed).length,
        totalCount: nodes.length,
        updatedAt: Date.now(),
    };
}

async function claimWeakGuideReward(nodeId) {
    if (!isConnected()) throw new Error('账号未连接');
    const id = toNum(nodeId);
    if (id <= 0) throw new Error('无效的弱引导节点 ID');
    const req = types.GuideClaimWeakGuideRewardRequest.encode(
        types.GuideClaimWeakGuideRewardRequest.create({ node_id: toLong(id) }),
    ).finish();
    const { body } = await sendMsgAsync(GUIDE_SERVICE, 'ClaimWeakGuideReward', req);
    const reply = types.GuideClaimWeakGuideRewardReply.decode(body);
    const node = reply?.node ? normalizeWeakNode(reply.node) : { id, status: STATUS_CLAIMED, claimable: false, claimed: true, items: [] };
    const summary = getRewardSummary(reply?.node?.items || []);
    logger.info(`领取弱引导节点 #${id} 奖励成功${summary ? `：${summary}` : ''}`, { nodeId: id });
    return {
        ok: true,
        node,
        message: summary ? `领取引导奖励成功：${summary}` : `已领取弱引导 #${id} 奖励`,
    };
}

async function claimAllWeakGuideRewards() {
    const overview = await getGuideOverview();
    const targets = overview.nodes.filter(n => n.claimable);
    if (targets.length === 0) {
        return { ok: true, claimedCount: 0, rewards: [], message: '当前没有可领取的弱引导奖励' };
    }
    const allRewards = [];
    let claimedCount = 0;
    for (const target of targets) {
        try {
            const res = await claimWeakGuideReward(target.id);
            if (res.ok) {
                claimedCount += 1;
                allRewards.push(...(res.node?.items || []));
            }
        } catch {
            // 单个节点失败继续处理其余节点
        }
    }
    const summary = allRewards.map(r => `${r.name}×${r.count}`).join('、');
    return {
        ok: true,
        claimedCount,
        rewards: allRewards,
        message: claimedCount > 0
            ? `已领取 ${claimedCount} 项弱引导奖励${summary ? `（${summary}）` : ''}`
            : '弱引导奖励领取未产生新收益',
    };
}

async function checkAndClaimWeakGuideRewards() {
    if (!isConnected() || !isAutomationOn('weak_guide_auto_claim')) return { skipped: true };
    const now = Date.now();
    if (autoRunning || now < autoCooldownUntil) return { skipped: true };
    autoRunning = true;
    try {
        const res = await claimAllWeakGuideRewards();
        if (res.claimedCount === 0) {
            autoCooldownUntil = now + AUTO_COOLDOWN_MS;
        }
        return res;
    } catch (err) {
        autoCooldownUntil = now + AUTO_COOLDOWN_MS;
        return { ok: false, error: err?.message || String(err) };
    } finally {
        autoRunning = false;
    }
}

function resetGuideStateForTest() {
    autoRunning = false;
    autoCooldownUntil = 0;
}

module.exports = {
    STATUS_CLAIMABLE,
    STATUS_CLAIMED,
    getGuideOverview,
    claimWeakGuideReward,
    claimAllWeakGuideRewards,
    checkAndClaimWeakGuideRewards,
    resetGuideStateForTest,
};
