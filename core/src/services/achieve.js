/**
 * 成就系统服务（gamepb.achievepb.AchieveService）
 *
 * - 支持查询当前赛季成就总览（GetScopeView）
 * - 支持一键/单项领取达标成就目标奖励（ClaimGoalReward，goal_id=0 为一键领取）
 * - 支持领取成就等级里程碑奖励（ClaimScopeLevel）
 * - 支持日常自动化零消耗自动领取（automation.achieve_auto_claim）
 */

const protobuf = require('protobufjs/minimal');
const { sendMsgAsync, isConnected } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum, toLong } = require('../utils/utils');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const { isAutomationOn } = require('../models/store');
const { getRewardSummary } = require('./reward-summary');
const { createModuleLogger } = require('./logger');

const ACHIEVE_SERVICE = 'gamepb.achievepb.AchieveService';
const SCOPE_KIND_SEASON = 1;
const PANEL_CACHE_MS = 30 * 1000;
const AUTO_ERROR_COOLDOWN_MS = 30 * 60 * 1000;

const logger = createModuleLogger('achieve');

let cachedOverview = null;
let cachedOverviewAt = 0;
let cachedScopeKey = '';
let autoClaimRunning = false;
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

async function fetchCurrentSeasonScope() {
    const { body } = await sendMsgAsync('gamepb.seasonpb.SeasonService', 'GetSeasonInfo', Buffer.alloc(0));
    const outer = protobuf.Reader.create(Buffer.from(body || []));
    let seasonBytes = null;
    while (outer.pos < outer.len) {
        const tag = outer.uint32();
        const fieldNo = tag >>> 3;
        if (fieldNo === 1 && (tag & 7) === 2) {
            seasonBytes = outer.bytes();
        } else {
            outer.skipType(tag & 7);
        }
    }
    if (!seasonBytes || seasonBytes.length === 0) {
        return { seasonId: 0, seasonTitle: '' };
    }
    const inner = protobuf.Reader.create(seasonBytes);
    let seasonId = 0;
    let seasonTitle = '';
    while (inner.pos < inner.len) {
        const tag = inner.uint32();
        const fieldNo = tag >>> 3;
        if (fieldNo === 1 && (tag & 7) === 0) {
            seasonId = toNum(inner.int64());
        } else if (fieldNo === 2 && (tag & 7) === 2) {
            seasonTitle = inner.string();
        } else {
            inner.skipType(tag & 7);
        }
    }
    return { seasonId, seasonTitle };
}

async function resolveScope(scopeKind = SCOPE_KIND_SEASON, scopeId = 0) {
    const kind = toNum(scopeKind) || SCOPE_KIND_SEASON;
    let id = toNum(scopeId);
    let seasonTitle = '';
    if (id <= 0 && kind === SCOPE_KIND_SEASON) {
        try {
            const season = await fetchCurrentSeasonScope();
            id = toNum(season?.seasonId);
            seasonTitle = String(season?.seasonTitle || '');
        } catch {
            // 读取赛季信息失败
        }
    }
    return { scopeKind: kind, scopeId: id, seasonTitle };
}

function isScopeUnavailableError(err) {
    const code = Number(err?.code || 0);
    const msg = String(err?.message || '');
    return code === 1038001
        || code === 1038002
        || code === 1020001
        || msg.includes('1038001')
        || msg.includes('1038002')
        || msg.includes('1020001');
}

function normalizeScopeView(scope, fallbackKind, fallbackId) {
    if (!scope || typeof scope !== 'object') {
        return {
            scopeKind: fallbackKind,
            scopeId: fallbackId,
            currentLevel: 0,
            currentExp: 0,
            nextLevelNeed: 0,
            claimedLevel: 0,
            goals: [],
            levels: [],
            claimableGoalCount: 0,
            claimableLevelCount: 0,
            completedGoalCount: 0,
            totalGoalCount: 0,
        };
    }

    const currentLevel = toNum(scope.current_level);
    const claimedLevel = toNum(scope.claimed_level);
    const goals = (Array.isArray(scope.goals) ? scope.goals : []).map((g) => {
        const progress = toNum(g.progress);
        const totalProgress = toNum(g.total_progress);
        const claimed = !!g.claimed;
        const reached = totalProgress > 0 && progress >= totalProgress;
        return {
            goalId: toNum(g.goal_id),
            condType: toNum(g.cond_type),
            progress,
            totalProgress,
            claimed,
            canClaim: reached && !claimed,
            unlockTime: toNum(g.unlock_time),
            categoryId: toNum(g.category_id),
            scopeExp: toNum(g.scope_exp),
            sortId: toNum(g.sort_id),
            desc: String(g.desc || `成就目标 #${toNum(g.goal_id)}`),
            needItems: (Array.isArray(g.need_items) ? g.need_items : []).map(normalizeItem),
        };
    }).sort((a, b) => {
        if (a.canClaim !== b.canClaim) return a.canClaim ? -1 : 1;
        if (a.claimed !== b.claimed) return a.claimed ? 1 : -1;
        return (a.sortId - b.sortId) || (a.goalId - b.goalId);
    });

    const levels = (Array.isArray(scope.levels) ? scope.levels : []).map((lv) => {
        const level = toNum(lv.level);
        const claimed = !!lv.claimed;
        const canClaim = !claimed && level > 0 && level <= currentLevel;
        return {
            level,
            needExp: toNum(lv.need_exp),
            claimed,
            canClaim,
            rewards: (Array.isArray(lv.rewards) ? lv.rewards : []).map(normalizeItem),
        };
    }).sort((a, b) => a.level - b.level);

    return {
        scopeKind: toNum(scope.scope_kind) || fallbackKind,
        scopeId: toNum(scope.scope_id) || fallbackId,
        currentLevel,
        currentExp: toNum(scope.current_exp),
        nextLevelNeed: toNum(scope.next_level_need),
        claimedLevel,
        goals,
        levels,
        claimableGoalCount: goals.filter(g => g.canClaim).length,
        claimableLevelCount: levels.filter(l => l.canClaim).length,
        completedGoalCount: goals.filter(g => g.claimed || g.canClaim).length,
        totalGoalCount: goals.length,
        fetchedAt: Date.now(),
    };
}

function invalidateAchieveCache() {
    cachedOverview = null;
    cachedOverviewAt = 0;
    cachedScopeKey = '';
}

async function getAchieveOverview({ scopeKind = SCOPE_KIND_SEASON, scopeId = 0, force = false } = {}) {
    const scope = await resolveScope(scopeKind, scopeId);
    if (scope.scopeId <= 0) {
        return {
            ...normalizeScopeView(null, scope.scopeKind, 0),
            available: false,
            seasonTitle: scope.seasonTitle,
            unavailableReason: '当前暂无进行中的赛季成就',
            fetchedAt: Date.now(),
        };
    }

    const key = `${scope.scopeKind}:${scope.scopeId}`;
    const now = Date.now();
    if (!force && cachedOverview && cachedScopeKey === key && now - cachedOverviewAt < PANEL_CACHE_MS) {
        return cachedOverview;
    }

    const req = types.AchieveGetScopeViewRequest.encode(
        types.AchieveGetScopeViewRequest.create({
            scope_kind: scope.scopeKind,
            scope_id: toLong(scope.scopeId),
        })
    ).finish();
    try {
        const { body } = await sendMsgAsync(ACHIEVE_SERVICE, 'GetScopeView', req, 15_000, {
            breakerExemptBusinessError: true,
        });
        const reply = types.AchieveGetScopeViewReply.decode(body);
        const normalized = {
            ...normalizeScopeView(reply?.scope, scope.scopeKind, scope.scopeId),
            available: true,
            seasonTitle: scope.seasonTitle,
            unavailableReason: '',
        };

        cachedOverview = normalized;
        cachedOverviewAt = Date.now();
        cachedScopeKey = key;
        return normalized;
    } catch (err) {
        if (isScopeUnavailableError(err)) {
            const unavailable = {
                ...normalizeScopeView(null, scope.scopeKind, scope.scopeId),
                available: false,
                seasonTitle: scope.seasonTitle,
                unavailableReason: `当前赛季(#${scope.scopeId})暂未开启成就画卷`,
                fetchedAt: Date.now(),
            };
            cachedOverview = unavailable;
            cachedOverviewAt = Date.now();
            cachedScopeKey = key;
            return unavailable;
        }
        throw err;
    }
}

async function claimAchieveGoal(goalId = 0, { scopeKind = SCOPE_KIND_SEASON, scopeId = 0 } = {}) {
    const scope = await resolveScope(scopeKind, scopeId);
    const req = types.AchieveClaimGoalRewardRequest.encode(
        types.AchieveClaimGoalRewardRequest.create({
            goal_id: toLong(Math.max(0, toNum(goalId))),
            scope_kind: scope.scopeKind,
            scope_id: toLong(scope.scopeId),
        })
    ).finish();
    const { body } = await sendMsgAsync(ACHIEVE_SERVICE, 'ClaimGoalReward', req);
    invalidateAchieveCache();
    const reply = types.AchieveClaimGoalRewardReply.decode(body);
    const nextScope = reply?.scope ? normalizeScopeView(reply.scope, scope.scopeKind, scope.scopeId) : null;
    if (nextScope) {
        cachedOverview = nextScope;
        cachedOverviewAt = Date.now();
        cachedScopeKey = `${scope.scopeKind}:${scope.scopeId}`;
    }
    return {
        ok: true,
        goalId: toNum(goalId),
        scopeExpGained: toNum(reply?.scope_exp_gained),
        levelBefore: toNum(reply?.scope_level_before),
        levelAfter: toNum(reply?.scope_level_after),
        scope: nextScope,
    };
}

async function claimAchieveLevel({ scopeKind = SCOPE_KIND_SEASON, scopeId = 0 } = {}) {
    const scope = await resolveScope(scopeKind, scopeId);
    const req = types.AchieveClaimScopeLevelRequest.encode(
        types.AchieveClaimScopeLevelRequest.create({
            scope_kind: scope.scopeKind,
            scope_id: toLong(scope.scopeId),
        })
    ).finish();
    const { body } = await sendMsgAsync(ACHIEVE_SERVICE, 'ClaimScopeLevel', req);
    invalidateAchieveCache();
    const reply = types.AchieveClaimScopeLevelReply.decode(body);
    const rawAwards = [...(reply?.awards || []), ...(reply?.compensated || [])];
    return {
        ok: true,
        awards: rawAwards.map(normalizeItem),
        rawAwards,
    };
}

async function claimAllAchieveRewards({ scopeKind = SCOPE_KIND_SEASON, scopeId = 0, silent = false } = {}) {
    let overview = await getAchieveOverview({ scopeKind, scopeId, force: true });
    let claimedGoals = 0;
    let expGained = 0;
    let claimedLevels = 0;
    const rawAwards = [];

    if (overview.claimableGoalCount > 0) {
        const res = await claimAchieveGoal(0, { scopeKind: overview.scopeKind, scopeId: overview.scopeId });
        claimedGoals = overview.claimableGoalCount;
        expGained = res.scopeExpGained;
        if (res.scope) {
            overview = res.scope;
        } else {
            overview = await getAchieveOverview({ scopeKind: overview.scopeKind, scopeId: overview.scopeId, force: true });
        }
    }

    if (overview.claimableLevelCount > 0) {
        const lvRes = await claimAchieveLevel({ scopeKind: overview.scopeKind, scopeId: overview.scopeId });
        claimedLevels = overview.claimableLevelCount;
        rawAwards.push(...(lvRes.rawAwards || []));
        overview = await getAchieveOverview({ scopeKind: overview.scopeKind, scopeId: overview.scopeId, force: true });
    }

    if ((claimedGoals > 0 || claimedLevels > 0) && !silent) {
        const parts = [];
        if (claimedGoals > 0) parts.push(`成就目标 ${claimedGoals} 项 (+${expGained} 经验)`);
        if (claimedLevels > 0) {
            const rewardText = rawAwards.length ? ` (${getRewardSummary(rawAwards)})` : '';
            parts.push(`成就等级奖励 ${claimedLevels} 档${rewardText}`);
        }
        logger.info(`自动领取 ${parts.join('，')}`, { claimedGoals, claimedLevels, expGained });
    }

    return {
        ok: true,
        claimedGoals,
        expGained,
        claimedLevels,
        awards: rawAwards.map(normalizeItem),
        overview,
    };
}

async function checkAndClaimAchieveRewards() {
    if (!isConnected()) return { skipped: true, reason: 'disconnected' };
    if (!isAutomationOn('achieve_auto_claim')) return { skipped: true, reason: 'disabled' };
    if (autoClaimRunning) return { skipped: true, reason: 'busy' };
    if (Date.now() < autoCooldownUntil) return { skipped: true, reason: 'cooldown' };

    autoClaimRunning = true;
    try {
        const res = await claimAllAchieveRewards({ silent: false });
        if (res?.overview?.available === false) {
            autoCooldownUntil = Date.now() + AUTO_ERROR_COOLDOWN_MS;
        }
        return res;
    } catch (err) {
        if (isScopeUnavailableError(err)) {
            autoCooldownUntil = Date.now() + AUTO_ERROR_COOLDOWN_MS;
            return { ok: false, skipped: true, reason: 'scope_unavailable', error: String(err?.message || err) };
        }
        logger.warn(`自动领取成就奖励失败: ${err?.message || err}`);
        return { ok: false, error: String(err?.message || err) };
    } finally {
        autoClaimRunning = false;
    }
}

module.exports = {
    SCOPE_KIND_SEASON,
    invalidateAchieveCache,
    getAchieveOverview,
    claimAchieveGoal,
    claimAchieveLevel,
    claimAllAchieveRewards,
    checkAndClaimAchieveRewards,
};
