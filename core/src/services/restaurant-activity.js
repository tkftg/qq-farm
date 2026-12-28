/**
 * 餐厅三大配套活动服务（对齐 PC QQ 官方客户端 client_1.19.0.2）
 *
 * 覆盖活动（均通过 ActivityService.List({ game_scene_id: 3 }) + GetGroup 发现）：
 *   1. 开业大吉-餐厅七日签到（client_id = 301）：
 *      兼容 ActivityBodyNewbieOpen（field 123, cmd=77 NEWBIE_OPEN_SIGNIN_CLAIM）
 *      与 ActivityBodyDailySignin（field 103, cmd=4 DAILY_SIGNIN_CLAIM）。
 *   2. 爆单计划-餐厅成长基金（client_id = 222）：
 *      ActivityBodyGrowthFund（field 122, cmd=76 GROWTH_FUND_CLAIM），
 *      兼容 1.19.0.2 多分组 groups/offers/pending_gifts；
 *      安全底线：绝不自动解锁付费档位（cmd=75）或花钻买经验（cmd=100），仅领免费/已解锁可领奖励。
 *   3. 餐厅相聚 / 新手红包（client_id = 311 / 312）：
 *      ActivityBodyInviteGift（field 131），
 *      支持 cmd=110（INVITE_GIFT_CLAIM_ALL 领进度档位奖励）与 cmd=112（INVITE_GIFT_CLAIM_SELF 领自身福利）。
 */

const { toNum, toLong, log, logWarn } = require('../utils/utils');
const { getAutomation } = require('../models/store');
const { getUserState } = require('../utils/network');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const { recordEvent } = require('./daily-events');
const api = require('./restaurant-api');

const RESTAURANT_ACTIVITY_CLIENT_IDS = {
    OPENING_SIGNIN: 301,     // 开业大吉-餐厅七日签到
    BOOM_PLAN: 222,          // 爆单计划-餐厅成长基金
    REUNION: 311,            // 餐厅相聚（2026122900 族）
    REUNION_NEWBIE: 312,     // 新手红包（2026123100 族，ActivityBodyTask field 124）
};

// 已适配的线上餐厅活动批次 ID（导出供 activity.js 与活动更新扫描器识别）
const RESTAURANT_REUNION_ROOT_ACTIVITY_ID = 2026122900;
const RESTAURANT_REUNION_MAIN_ACTIVITY_ID = 2026122901;
const RESTAURANT_NEWBIE_REDPACK_ROOT_ACTIVITY_ID = 2026123100;
const RESTAURANT_NEWBIE_REDPACK_MAIN_ACTIVITY_ID = 2026123101;
const RESTAURANT_KNOWN_ACTIVITY_IDS = [
    RESTAURANT_REUNION_ROOT_ACTIVITY_ID,
    RESTAURANT_REUNION_MAIN_ACTIVITY_ID,
    RESTAURANT_NEWBIE_REDPACK_ROOT_ACTIVITY_ID,
    RESTAURANT_NEWBIE_REDPACK_MAIN_ACTIVITY_ID,
];

const ACTIVITY_CMD = {
    DAILY_SIGNIN_CLAIM: 4,
    GROWTH_FUND_CLAIM: 76,
    NEWBIE_OPEN_SIGNIN_CLAIM: 77,
    TASK_CLAIM: 82,
    GROWTH_FUND_RESOLVE_GIFT: 104,
    INVITE_GIFT_CLAIM_ALL: 110,
    INVITE_GIFT_GET_RELATIONS: 111,
    INVITE_GIFT_CLAIM_SELF: 112,
    INVITE_GIFT_GET_RETURNABLE_LIST: 113,
};

const ACTIVITY_CHECK_COOLDOWN_MS = 10 * 60_000;

let lastActivityCheckAtMs = 0;

function normalizeItem(raw) {
    const id = toNum(raw && (raw.id ?? raw.item_id));
    const count = toNum(raw && raw.count);
    if (id <= 0 || count <= 0) return null;
    const meta = getItemById(id);
    return {
        id,
        count,
        name: (meta && meta.name) || `物品 #${id}`,
        image: getItemImageById(id) || '',
    };
}

function normalizeItems(list) {
    if (!Array.isArray(list)) return [];
    return list.map(normalizeItem).filter(Boolean);
}

function normalizeHead(head) {
    if (!head) return null;
    return {
        id: toNum(head.id),
        groupId: toNum(head.group_id),
        type: toNum(head.type),
        name: String(head.name || ''),
        desc: String(head.desc || ''),
        startTime: toNum(head.start_time),
        endTime: toNum(head.end_time),
        clientId: toNum(head.client_id),
        status: toNum(head.status),
        hasRedDot: !!head.has_red_dot,
        settleStartTime: toNum(head.settle_start_time),
    };
}

function isTimingOpen(head, nowSec) {
    if (!head) return false;
    if (head.endTime > 0 && nowSec >= head.endTime) return false;
    if (head.startTime > 0 && nowSec < head.startTime) return false;
    return true;
}

/**
 * 扁平化收集一个或多个 ActivityGroup 下所有节点（含 group.head 与 children）。
 */
function flattenActivityNodes(groups) {
    const out = [];
    for (const group of Array.isArray(groups) ? groups : []) {
        const gHead = normalizeHead(group && group.head);
        const children = Array.isArray(group && group.children) ? group.children : [];
        for (const child of children) {
            const cHead = normalizeHead(child && child.head);
            if (!cHead) continue;
            out.push({
                groupId: (gHead && gHead.id) || cHead.groupId,
                groupName: (gHead && gHead.name) || '',
                head: cHead,
                raw: child,
            });
        }
    }
    return out;
}

/** 解析开业大吉（client_id = 301，兼容 NewbieOpen / DailySignin） */
function parseOpeningSigninNode(entry, nowSec) {
    if (!entry) return null;
    const { head, raw, groupId } = entry;
    const open = isTimingOpen(head, nowSec);
    const newbie = raw && raw.newbie_open;
    const daily = raw && raw.daily_signin;

    if (newbie && Array.isArray(newbie.signin_days) && newbie.signin_days.length > 0) {
        const days = newbie.signin_days.map(d => {
            const state = toNum(d.state); // 1=LOCKED, 2=CLAIMABLE, 3=CLAIMED
            return {
                day: toNum(d.day),
                state,
                claimable: state === 2,
                claimed: state === 3,
                rewards: normalizeItems(d.rewards),
            };
        }).sort((a, b) => a.day - b.day);
        const claimableDays = days.filter(d => d.claimable).map(d => d.day);
        return {
            found: true,
            open,
            mode: 'newbie_open',
            activityId: head.id,
            groupId,
            clientId: head.clientId,
            name: head.name || '开业大吉',
            startTime: head.startTime,
            endTime: head.endTime,
            participateEndAt: toNum(newbie.participate_end_at),
            privilegeExpireAt: toNum(newbie.privilege_expire_at),
            monthCardGranted: !!newbie.month_card_granted,
            days,
            claimableDays,
            claimableCount: claimableDays.length,
            claimedToday: claimableDays.length === 0 && days.some(d => d.claimed),
        };
    }

    if (daily) {
        const claimedToday = !!daily.claimed_today;
        const rewards = (Array.isArray(daily.rewards) ? daily.rewards : []).map(r => ({
            rewardId: toNum(r.id),
            desc: String(r.desc || ''),
            items: normalizeItems(r.item),
        }));
        const claimableRewardIds = !claimedToday
            ? rewards.map(r => r.rewardId).filter(id => id > 0)
            : [];
        return {
            found: true,
            open,
            mode: 'daily_signin',
            activityId: head.id,
            groupId,
            clientId: head.clientId,
            name: head.name || '开业大吉',
            startTime: head.startTime,
            endTime: head.endTime,
            claimedToday,
            rewards,
            claimableRewardIds,
            claimableCount: !claimedToday && (rewards.length > 0 || open) ? 1 : 0,
            days: rewards.map((r, idx) => ({
                day: idx + 1,
                rewardId: r.rewardId,
                desc: r.desc,
                state: claimedToday ? 3 : 2,
                claimable: !claimedToday,
                claimed: claimedToday,
                rewards: r.items,
            })),
        };
    }

    return {
        found: true,
        open,
        mode: 'unknown',
        activityId: head.id,
        groupId,
        clientId: head.clientId,
        name: head.name || '开业大吉',
        startTime: head.startTime,
        endTime: head.endTime,
        days: [],
        claimableCount: 0,
        claimedToday: false,
    };
}

function normalizeGrowthFundTier(tier, groupUnlocked, isFreeGroup = false) {
    const tierId = toNum(tier && tier.tier_id);
    const groupId = toNum(tier && tier.group_id);
    const state = toNum(tier && tier.state);
    const conditions = (Array.isArray(tier && tier.conditions) ? tier.conditions : []).map(c => ({
        type: String(c.type || ''),
        currentValue: toNum(c.current_value),
        targetValue: toNum(c.target_value),
        reached: !!c.reached,
    }));
    const reached = tier && tier.reached === true
        ? true
        : (conditions.length > 0 ? conditions.every(c => c.reached || (c.targetValue > 0 && c.currentValue >= c.targetValue)) : state >= 1);
    const rawFreeRewards = normalizeItems(tier && tier.free_reward);
    const rawPaidRewards = normalizeItems(tier && tier.reward);
    // 1.19.0.2 多分组爆单计划中 group_id === 1 为免费基础组，其奖励直接放在 tier.reward 且以 paid_claimed 标记领取状态
    const freeRewards = isFreeGroup && rawFreeRewards.length === 0 ? rawPaidRewards : rawFreeRewards;
    const paidRewards = isFreeGroup && rawFreeRewards.length === 0 ? [] : rawPaidRewards;
    const freeClaimed = isFreeGroup && rawFreeRewards.length === 0
        ? !!(tier && (tier.free_claimed || tier.paid_claimed))
        : !!(tier && tier.free_claimed);
    const paidClaimed = !!(tier && tier.paid_claimed);

    const canClaimFree = reached && freeRewards.length > 0 && !freeClaimed;
    const canClaimPaid = reached && groupUnlocked && paidRewards.length > 0 && !paidClaimed;
    const serverClaimable = !!(tier && tier.claimable);
    const claimableFreeOrUnlocked = canClaimFree || canClaimPaid
        || (serverClaimable && (groupUnlocked || isFreeGroup || (freeRewards.length > 0 && !freeClaimed)));

    return {
        tierId,
        groupId,
        state,
        reached,
        conditions,
        freeRewards,
        paidRewards,
        freeClaimed,
        paidClaimed,
        canClaimFree,
        canClaimPaid,
        claimable: claimableFreeOrUnlocked,
    };
}

/** 解析爆单计划（client_id = 222，餐厅成长基金 / RstBattlePass） */
function parseBoomPlanNode(entry, nowSec) {
    if (!entry) return null;
    const { head, raw, groupId } = entry;
    const open = isTimingOpen(head, nowSec);
    const body = raw && raw.growth_fund;
    if (!body) {
        return {
            found: true,
            open,
            activityId: head.id,
            groupId,
            clientId: head.clientId,
            name: head.name || '爆单计划',
            startTime: head.startTime,
            endTime: head.endTime,
            unlocked: false,
            level: 0,
            score: 0,
            groups: [],
            tiers: [],
            claimableTierIds: [],
            freeClaimableTierIds: [],
            claimableCount: 0,
        };
    }

    const rootUnlocked = !!body.unlocked;
    const groups = (Array.isArray(body.groups) ? body.groups : []).map(g => {
        const gid = toNum(g.group_id);
        const isFreeGroup = gid === 1;
        const unlocked = !!(g.unlocked || rootUnlocked);
        const tiers = (Array.isArray(g.tiers) ? g.tiers : [])
            .map(t => normalizeGrowthFundTier(t, unlocked, isFreeGroup))
            .sort((a, b) => a.tierId - b.tierId);
        return {
            groupId: gid,
            unlocked: unlocked || isFreeGroup,
            level: toNum(g.level),
            hasClaimableReward: !!g.has_claimable_reward || tiers.some(t => t.claimable),
            tiers,
        };
    });

    const flatTiers = groups.length > 0
        ? groups.flatMap(g => g.tiers)
        : (Array.isArray(body.tiers) ? body.tiers : [])
            .map(t => normalizeGrowthFundTier(t, rootUnlocked))
            .sort((a, b) => a.tierId - b.tierId);

    const freeClaimableTierIds = flatTiers.filter(t => t.canClaimFree).map(t => t.tierId);
    const claimableTierIds = flatTiers.filter(t => t.claimable).map(t => t.tierId);

    const pendingGifts = (Array.isArray(body.pending_gifts) ? body.pending_gifts : []).map(g => ({
        giftId: String(g.gift_id || ''),
        senderGid: toNum(g.sender_gid),
        senderName: String(g.sender_name || (toNum(g.sender_gid) > 0 ? `好友 #${toNum(g.sender_gid)}` : '')),
        confirmDeadlineAt: toNum(g.confirm_deadline_at),
        grantGroupIds: (Array.isArray(g.grant_group_ids) ? g.grant_group_ids : []).map(toNum),
        giftRuleId: toNum(g.gift_rule_id),
        state: toNum(g.state), // 1 = PENDING
        receiverGid: toNum(g.receiver_gid),
    })).filter(g => g.giftId);

    return {
        found: true,
        open,
        activityId: head.id,
        groupId,
        clientId: head.clientId,
        name: head.name || '爆单计划',
        startTime: head.startTime,
        endTime: head.endTime,
        unlocked: rootUnlocked || groups.some(g => g.unlocked),
        passType: toNum(body.pass_type),
        level: toNum(body.level),
        score: toNum(body.score),
        unlockCost: normalizeItems(body.unlock_cost),
        groups,
        tiers: flatTiers,
        freeClaimableTierIds,
        claimableTierIds,
        claimableCount: claimableTierIds.length,
        pendingGifts,
        pendingGiftsCount: pendingGifts.length,
    };
}

/** 解析餐厅相聚（client_id = 311 / 312，InviteGift / RSTReunion） */
function parseReunionNode(entry, nowSec) {
    if (!entry) return null;
    const { head, raw, groupId } = entry;
    const open = isTimingOpen(head, nowSec);
    const body = raw && raw.invite_gift;
    if (!body) {
        return {
            found: true,
            open,
            activityId: head.id,
            groupId,
            clientId: head.clientId,
            name: head.name || '餐厅相聚',
            startTime: head.startTime,
            endTime: head.endTime,
            validInvites: 0,
            tiers: [],
            conds: [],
            claimableTierIds: [],
            canClaimSelf: false,
            claimableCount: 0,
        };
    }

    const tiers = (Array.isArray(body.tiers) ? body.tiers : []).map(t => {
        const status = toNum(t.status); // 0=未达标, 1=可领取, 2=已领取
        const tasks = (Array.isArray(t.task) ? t.task : []).map(tk => ({
            id: toNum(tk.id),
            value: toNum(tk.value),
        }));
        return {
            tierId: toNum(t.tier_id),
            requiredInvites: toNum(t.required_invites),
            progress: toNum(t.progress),
            status,
            claimable: status === 1,
            claimed: status === 2,
            rewards: normalizeItems(t.reward),
            tasks,
        };
    }).sort((a, b) => a.tierId - b.tierId);

    const myInviteeType = toNum(body.my_invitee_type);
    const conds = (Array.isArray(body.conds) ? body.conds : []).map(c => ({
        inviteeType: toNum(c.invitee_type),
        params: (Array.isArray(c.params) ? c.params : []).map(toNum),
        rewards: normalizeItems(c.reward),
        buffId: toNum(c.buff_id),
        buffDuration: toNum(c.buff_duration),
        rewardClaimed: !!c.reward_claimed,
    }));

    const matchedSelfCond = myInviteeType > 0
        ? conds.find(c => c.inviteeType === myInviteeType)
        : null;
    const canClaimSelf = !!(matchedSelfCond && !matchedSelfCond.rewardClaimed
        && (matchedSelfCond.rewards.length > 0 || matchedSelfCond.buffId > 0));
    const claimableTierIds = tiers.filter(t => t.claimable).map(t => t.tierId);

    return {
        found: true,
        open,
        activityId: head.id,
        groupId,
        clientId: head.clientId,
        name: head.name || (head.clientId === RESTAURANT_ACTIVITY_CLIENT_IDS.REUNION_NEWBIE ? '餐厅相聚·新手红包' : '餐厅相聚'),
        startTime: head.startTime,
        endTime: head.endTime,
        validInvites: toNum(body.valid_invites),
        myInviteeType,
        buffExpireAt: toNum(body.buff_expire_at),
        inviter: body.inviter && toNum(body.inviter.inviter_gid) > 0
            ? {
                gid: toNum(body.inviter.inviter_gid),
                name: String(body.inviter.inviter_name || ''),
                level: toNum(body.inviter.inviter_level),
            }
            : null,
        tiers,
        conds,
        claimableTierIds,
        canClaimSelf,
        claimableCount: claimableTierIds.length + (canClaimSelf ? 1 : 0),
    };
}

/** 解析新手红包（client_id = 312，2026123100 族，ActivityType=30 TASK，field 124） */
function parseNewbieRedpackNode(entry, nowSec) {
    if (!entry) return null;
    const { head, raw, groupId } = entry;
    const open = isTimingOpen(head, nowSec);
    const body = raw && raw.task;
    const tasks = (Array.isArray(body && body.tasks) ? body.tasks : []).map(t => {
        const status = toNum(t && t.status); // 1=进行中, 2=已完成可领, 3=已领取, 4=未解锁
        return {
            taskId: toNum(t && t.task_id),
            progress: toNum(t && t.progress),
            target: toNum(t && t.target),
            status,
            claimable: status === 2,
            claimed: status === 3,
            desc: String((t && t.desc) || '新手升级红包任务'),
            rewards: normalizeItems(t && t.reward),
        };
    }).filter(t => t.taskId > 0);
    const claimableTaskIds = tasks.filter(t => t.claimable).map(t => t.taskId);
    return {
        found: true,
        open,
        activityId: head.id,
        groupId,
        clientId: head.clientId,
        name: head.name || '新手红包',
        startTime: head.startTime,
        endTime: head.endTime,
        tasks,
        claimableTaskIds,
        claimableCount: claimableTaskIds.length,
    };
}

/**
 * 纯函数：把 ActivityService 返回的组列表解析为餐厅配套活动视图（开业大吉 / 爆单计划 / 餐厅相聚 / 新手红包）。
 */
function parseRestaurantActivitiesFromGroups(groups, nowSec = Math.floor(Date.now() / 1000)) {
    const nodes = flattenActivityNodes(groups);
    const findByClientIds = (ids) => nodes.find(n => ids.includes(n.head.clientId)) || null;

    const signinEntry = findByClientIds([RESTAURANT_ACTIVITY_CLIENT_IDS.OPENING_SIGNIN])
        || nodes.find(n => n.raw && (n.raw.newbie_open || n.raw.daily_signin)) || null;
    const boomEntry = findByClientIds([RESTAURANT_ACTIVITY_CLIENT_IDS.BOOM_PLAN])
        || nodes.find(n => n.raw && n.raw.growth_fund) || null;
    const reunionEntry = findByClientIds([RESTAURANT_ACTIVITY_CLIENT_IDS.REUNION])
        || nodes.find(n => n.raw && n.raw.invite_gift) || null;
    const newbieRedpackEntry = nodes.find(n => n.head.clientId === RESTAURANT_ACTIVITY_CLIENT_IDS.REUNION_NEWBIE && (n.head.type === 30 || (n.raw && n.raw.task)))
        || nodes.find(n => n.head.id === RESTAURANT_NEWBIE_REDPACK_MAIN_ACTIVITY_ID)
        || nodes.find(n => n.raw && n.raw.task && n.head.type === 30) || null;

    const openingSignin = parseOpeningSigninNode(signinEntry, nowSec) || {
        found: false, open: false, name: '开业大吉', days: [], claimableCount: 0,
    };
    const boomPlan = parseBoomPlanNode(boomEntry, nowSec) || {
        found: false, open: false, name: '爆单计划', groups: [], tiers: [], claimableTierIds: [], freeClaimableTierIds: [], claimableCount: 0,
    };
    const reunion = parseReunionNode(reunionEntry, nowSec) || {
        found: false, open: false, name: '餐厅相聚', tiers: [], conds: [], claimableTierIds: [], canClaimSelf: false, claimableCount: 0,
    };
    const newbieRedpack = parseNewbieRedpackNode(newbieRedpackEntry, nowSec) || {
        found: false, open: false, name: '新手红包', tasks: [], claimableTaskIds: [], claimableCount: 0,
    };

    return {
        openingSignin,
        boomPlan,
        reunion,
        newbieRedpack,
        totalClaimableCount: openingSignin.claimableCount + boomPlan.claimableCount + reunion.claimableCount + newbieRedpack.claimableCount,
        rawGroupCount: Array.isArray(groups) ? groups.length : 0,
        fetchedAt: Date.now(),
    };
}

/**
 * 拉取餐厅场景（game_scene_id = 3）所有活动详情。
 * 如果 List 回包的子活动 body 为空，按 group_id 补拉一次 GetGroup 确保拿到完整数据。
 */
async function fetchRestaurantActivitiesPanel() {
    const listReply = await api.listRestaurantActivities();
    const groups = Array.isArray(listReply && listReply.groups) ? listReply.groups : [];
    const targetClientIds = new Set([
        RESTAURANT_ACTIVITY_CLIENT_IDS.OPENING_SIGNIN,
        RESTAURANT_ACTIVITY_CLIENT_IDS.BOOM_PLAN,
        RESTAURANT_ACTIVITY_CLIENT_IDS.REUNION,
        RESTAURANT_ACTIVITY_CLIENT_IDS.REUNION_NEWBIE,
    ]);

    const enrichedGroups = [];
    for (const g of groups) {
        const gId = toNum(g && g.head && g.head.id);
        const children = Array.isArray(g && g.children) ? g.children : [];
        const hasTargetChild = children.some(c => targetClientIds.has(toNum(c && c.head && c.head.client_id)));
        const hasAnyBody = children.some(c => c && (c.daily_signin || c.newbie_open || c.growth_fund || c.task || c.invite_gift));
        const gClientId = toNum(g && g.head && g.head.client_id);

        if (gId > 0 && ((hasTargetChild && !hasAnyBody) || (children.length === 0 && targetClientIds.has(gClientId)))) {
            try {
                const detail = await api.getRestaurantActivityGroup(gId);
                if (detail && detail.group) {
                    enrichedGroups.push(detail.group);
                    continue;
                }
            } catch {
                // 单组补拉失败沿用 List 原数据
            }
        }
        enrichedGroups.push(g);
    }

    return parseRestaurantActivitiesFromGroups(enrichedGroups, Math.floor(Date.now() / 1000));
}

function noteActivityEvent(message) {
    try {
        recordEvent((getUserState() || {}).accountId, 'info', 'restaurant', message);
    } catch { /* ignore */ }
}

/** 领取「开业大吉」签到奖励 */
async function claimOpeningSignin(options = {}) {
    const panel = options.panel || await fetchRestaurantActivitiesPanel();
    const act = panel.openingSignin;
    if (!act || !act.found || !act.open || !act.activityId) {
        return { claimed: 0, awards: [], reason: 'unavailable' };
    }
    if (act.claimableCount <= 0 && !options.force) {
        return { claimed: 0, awards: [], reason: 'nothing_to_claim' };
    }

    if (act.mode === 'newbie_open') {
        const reply = await api.operateRestaurantActivity(
            act.activityId,
            ACTIVITY_CMD.NEWBIE_OPEN_SIGNIN_CLAIM,
            { newbie_open_signin_claim: {} },
        );
        const rsp = reply && reply.newbie_open_signin_claim;
        const claimedDays = Array.isArray(rsp && rsp.claimed_days) ? rsp.claimed_days.map(toNum) : act.claimableDays || [];
        const awards = normalizeItems(rsp && rsp.awards);
        const count = claimedDays.length || (awards.length > 0 ? 1 : 0);
        if (count > 0) {
            log('餐厅', `开业大吉签到已领取 ${count} 天奖励`, { module: 'restaurant', event: '开业大吉签到', count });
            noteActivityEvent(`开业大吉七日签到领取 ${count} 天奖励`);
        }
        return { claimed: count, claimedDays, awards };
    }

    if (act.mode === 'daily_signin') {
        const rewardId = toNum(options.rewardId) || (act.claimableRewardIds && act.claimableRewardIds[0]) || 0;
        const reply = await api.operateRestaurantActivity(
            act.activityId,
            ACTIVITY_CMD.DAILY_SIGNIN_CLAIM,
            { daily_signin_claim: { reward_id: toLong(rewardId) } },
        );
        const rsp = reply && reply.daily_signin_claim;
        const awards = normalizeItems(rsp && rsp.awards);
        log('餐厅', '开业大吉每日签到奖励已领取', { module: 'restaurant', event: '开业大吉签到', rewardId });
        noteActivityEvent('开业大吉每日签到奖励已领取');
        return { claimed: 1, rewardId, awards };
    }

    return { claimed: 0, awards: [], reason: 'unsupported_mode' };
}

/**
 * 领取「爆单计划」奖励（仅领免费档与已解锁档，绝不触发付费解锁/买经验）
 */
async function claimBoomPlanRewards(options = {}) {
    const panel = options.panel || await fetchRestaurantActivitiesPanel();
    const act = panel.boomPlan;
    if (!act || !act.found || !act.open || !act.activityId) {
        return { claimed: 0, awards: [], reason: 'unavailable' };
    }
    const targetTierId = toNum(options.tierId);
    if (targetTierId > 0) {
        const tier = act.tiers.find(t => t.tierId === targetTierId);
        if (!tier || (!tier.claimable && !options.force)) {
            return { claimed: 0, awards: [], reason: 'tier_not_claimable' };
        }
        const reply = await api.operateRestaurantActivity(
            act.activityId,
            ACTIVITY_CMD.GROWTH_FUND_CLAIM,
            { growth_fund_claim: { tier_id: targetTierId } },
        );
        const rsp = reply && reply.growth_fund_claim;
        const awards = normalizeItems(rsp && rsp.awards);
        const claimedTierIds = Array.isArray(rsp && rsp.claimed_tier_ids) ? rsp.claimed_tier_ids.map(toNum) : [targetTierId];
        log('餐厅', `爆单计划已领取档位 #${targetTierId}`, { module: 'restaurant', event: '爆单计划领奖', tierId: targetTierId });
        noteActivityEvent(`爆单计划领取档位 #${targetTierId}`);
        return { claimed: claimedTierIds.length || 1, claimedTierIds, awards };
    }

    if (!act.claimableTierIds.length) {
        return { claimed: 0, awards: [], reason: 'nothing_to_claim' };
    }

    // 一键领取：与官方 TravelBattlePass 一致，不传 growth_fund_claim 即一键领全部已达标免费/已解锁档位
    const reply = await api.operateRestaurantActivity(
        act.activityId,
        ACTIVITY_CMD.GROWTH_FUND_CLAIM,
        {},
    );
    const rsp = reply && reply.growth_fund_claim;
    const awards = normalizeItems(rsp && rsp.awards);
    const claimedTierIds = Array.isArray(rsp && rsp.claimed_tier_ids) && rsp.claimed_tier_ids.length
        ? rsp.claimed_tier_ids.map(toNum)
        : (Array.isArray(rsp && rsp.claimed_tiers) ? rsp.claimed_tiers.map(t => toNum(t.tier_id)) : act.claimableTierIds);
    const count = claimedTierIds.length || (awards.length > 0 ? 1 : 0);
    if (count > 0) {
        log('餐厅', `爆单计划已一键领取 ${count} 档奖励`, { module: 'restaurant', event: '爆单计划领奖', count });
        noteActivityEvent(`爆单计划一键领取 ${count} 档奖励`);
    }
    return { claimed: count, claimedTierIds, awards };
}

/** 领取「餐厅相聚」档位奖励与自身新手/回归福利 */
async function claimReunionRewards(options = {}) {
    const panel = options.panel || await fetchRestaurantActivitiesPanel();
    const act = panel.reunion;
    if (!act || !act.found || !act.open || !act.activityId) {
        return { claimed: 0, awards: [], reason: 'unavailable' };
    }

    const mode = String(options.mode || 'auto');
    let claimed = 0;
    const awards = [];
    const claimedTierIds = [];

    if ((mode === 'auto' || mode === 'all') && act.claimableTierIds.length > 0) {
        const tierIds = Array.isArray(options.tierIds) && options.tierIds.length
            ? options.tierIds.map(toNum).filter(id => id > 0)
            : act.claimableTierIds;
        const reply = await api.operateRestaurantActivity(
            act.activityId,
            ACTIVITY_CMD.INVITE_GIFT_CLAIM_ALL,
            { invite_gift_claim_all: { tier_ids: tierIds.map(id => toLong(id)) } },
        );
        const rsp = reply && reply.invite_gift_claim_all;
        const gotIds = Array.isArray(rsp && rsp.claimed_tier_ids) ? rsp.claimed_tier_ids.map(toNum) : tierIds;
        claimedTierIds.push(...gotIds);
        awards.push(...normalizeItems(rsp && rsp.awards));
        claimed += gotIds.length || 1;
    }

    if ((mode === 'auto' || mode === 'self') && act.canClaimSelf) {
        const reply = await api.operateRestaurantActivity(
            act.activityId,
            ACTIVITY_CMD.INVITE_GIFT_CLAIM_SELF,
            { invite_gift_claim_self: {} },
        );
        const rsp = reply && reply.invite_gift_claim_self;
        awards.push(...normalizeItems(rsp && rsp.awards));
        claimed += 1;
    }

    if (claimed > 0) {
        log('餐厅', `餐厅相聚已领取 ${claimed} 项福利奖励`, { module: 'restaurant', event: '餐厅相聚领奖', count: claimed });
        noteActivityEvent(`餐厅相聚领取 ${claimed} 项奖励`);
    }
    return { claimed, claimedTierIds, awards };
}

/** 接收或拒绝爆单计划好友赠送的礼券（cmd = 104） */
async function resolveBoomPlanGift({ giftId, accept = true, panel = null } = {}) {
    const idStr = String(giftId || '').trim();
    if (!idStr) throw new Error('缺少有效的 giftId');
    const actPanel = panel || await fetchRestaurantActivitiesPanel();
    const act = actPanel.boomPlan;
    if (!act || !act.found || !act.activityId) {
        throw new Error('当前未检测到爆单计划活动');
    }
    await api.operateRestaurantActivity(
        act.activityId,
        ACTIVITY_CMD.GROWTH_FUND_RESOLVE_GIFT,
        { growth_fund_resolve_gift: { gift_id: idStr, accept: !!accept } },
    );
    log('餐厅', `${accept ? '接收' : '拒绝'}爆单计划好友赠礼（${idStr}）`, { module: 'restaurant', event: '爆单赠礼处理' });
    return { giftId: idStr, accept: !!accept };
}

/** 查询餐厅相聚的邀请关系与可召回好友列表（cmd = 111 & 113） */
async function getReunionRelationsAndReturnable(options = {}) {
    const actPanel = options.panel || await fetchRestaurantActivitiesPanel();
    const act = actPanel.reunion;
    if (!act || !act.found || !act.activityId) {
        return { inviter: null, invitees: [], returnable: [] };
    }
    const [relRes, retRes] = await Promise.allSettled([
        api.operateRestaurantActivity(act.activityId, ACTIVITY_CMD.INVITE_GIFT_GET_RELATIONS, { invite_gift_get_relations: {} }),
        api.operateRestaurantActivity(act.activityId, ACTIVITY_CMD.INVITE_GIFT_GET_RETURNABLE_LIST, { invite_gift_get_returnable_list: {} }),
    ]);

    const rel = relRes.status === 'fulfilled' ? (relRes.value && relRes.value.invite_gift_get_relations) : null;
    const ret = retRes.status === 'fulfilled' ? (retRes.value && retRes.value.invite_gift_get_returnable_list) : null;

    const inviter = rel && rel.invitee && toNum(rel.invitee.inviter_gid) > 0
        ? {
            gid: toNum(rel.invitee.inviter_gid),
            name: String(rel.invitee.inviter_name || `好友 #${toNum(rel.invitee.inviter_gid)}`),
            level: toNum(rel.invitee.inviter_level),
            inviteeType: toNum(rel.invitee.invitee_type),
        }
        : null;

    const invitees = (Array.isArray(rel && rel.invitees) ? rel.invitees : []).map(it => ({
        gid: toNum(it.invitee_gid),
        name: String(it.name || `好友 #${toNum(it.invitee_gid)}`),
        level: toNum(it.level),
        restaurantLevel: toNum(it.restaurant_level),
        inviteeType: toNum(it.invitee_type),
    })).filter(it => it.gid > 0);

    const returnable = (Array.isArray(ret && ret.list) ? ret.list : []).map(it => ({
        gid: toNum(it.gid),
        name: String(it.name || `好友 #${toNum(it.gid)}`),
        level: toNum(it.level),
        offlineDays: toNum(it.offline_days),
        lastLoginTime: toNum(it.last_login_time),
    })).filter(it => it.gid > 0);

    return { inviter, invitees, returnable };
}

/** 领取「新手红包（2026123100 族）」任务奖励（cmd = 82 TASK_CLAIM） */
async function claimNewbieRedpackRewards(options = {}) {
    const panel = options.panel || await fetchRestaurantActivitiesPanel();
    const act = panel.newbieRedpack;
    if (!act || !act.found || !act.open || !act.activityId) {
        return { claimed: 0, claimedTaskIds: [], awards: [], reason: 'unavailable' };
    }
    const targetIds = toNum(options.taskId) > 0
        ? [toNum(options.taskId)]
        : act.claimableTaskIds;
    if (!targetIds.length) {
        return { claimed: 0, claimedTaskIds: [], awards: [], reason: 'nothing_to_claim' };
    }

    const claimedTaskIds = [];
    const awards = [];
    for (const tid of targetIds) {
        const reply = await api.operateRestaurantActivity(
            act.activityId,
            ACTIVITY_CMD.TASK_CLAIM,
            { task_claim: { task_id: toLong(tid) } },
        );
        const rsp = reply && reply.task_claim;
        const gotIds = Array.isArray(rsp && rsp.claimed_task_ids) && rsp.claimed_task_ids.length
            ? rsp.claimed_task_ids.map(toNum)
            : [tid];
        claimedTaskIds.push(...gotIds);
        awards.push(...normalizeItems(rsp && rsp.awards));
    }

    if (claimedTaskIds.length > 0) {
        log('餐厅', `新手红包已领取 ${claimedTaskIds.length} 项任务奖励`, { module: 'restaurant', event: '新手红包领奖', count: claimedTaskIds.length });
        noteActivityEvent(`新手红包领取 ${claimedTaskIds.length} 项奖励`);
    }
    return { claimed: claimedTaskIds.length, claimedTaskIds, awards };
}

/**
 * 定时自动巡查餐厅配套活动（开业大吉 / 爆单计划 / 餐厅相聚 / 新手红包，纯零成本免费领奖，带 10 分钟冷却）。
 */
async function runRestaurantActivitiesAutomation(options = {}) {
    const now = Date.now();
    if (!options.force && now - lastActivityCheckAtMs < ACTIVITY_CHECK_COOLDOWN_MS) {
        return { signin: 0, boomPlan: 0, reunion: 0, newbieRedpack: 0, skipped: 'cooldown' };
    }
    lastActivityCheckAtMs = now;

    const auto = getAutomation() || {};
    const wantSignin = options.only ? options.only === 'signin' : auto.restaurant_activity_signin !== false;
    const wantBoom = options.only ? options.only === 'boom_plan' : auto.restaurant_activity_boom_plan !== false;
    const wantReunion = options.only ? options.only === 'reunion' : auto.restaurant_activity_reunion !== false;

    if (!wantSignin && !wantBoom && !wantReunion) {
        return { signin: 0, boomPlan: 0, reunion: 0, newbieRedpack: 0 };
    }

    let panel;
    try {
        panel = await fetchRestaurantActivitiesPanel();
    } catch (err) {
        logWarn('餐厅', `查询餐厅活动列表失败: ${err.message}`);
        return { signin: 0, boomPlan: 0, reunion: 0, newbieRedpack: 0 };
    }

    const result = { signin: 0, boomPlan: 0, reunion: 0, newbieRedpack: 0 };

    if (wantSignin && panel.openingSignin.found && panel.openingSignin.open && panel.openingSignin.claimableCount > 0) {
        try {
            const r = await claimOpeningSignin({ panel });
            result.signin = r.claimed || 0;
        } catch (err) {
            logWarn('餐厅', `开业大吉自动签到失败: ${err.message}`);
        }
    }

    if (wantBoom && panel.boomPlan.found && panel.boomPlan.open && panel.boomPlan.claimableCount > 0) {
        try {
            const r = await claimBoomPlanRewards({ panel });
            result.boomPlan = r.claimed || 0;
        } catch (err) {
            logWarn('餐厅', `爆单计划自动领奖失败: ${err.message}`);
        }
    }

    if (wantReunion && panel.reunion.found && panel.reunion.open && panel.reunion.claimableCount > 0) {
        try {
            const r = await claimReunionRewards({ panel, mode: 'auto' });
            result.reunion = r.claimed || 0;
        } catch (err) {
            logWarn('餐厅', `餐厅相聚自动领奖失败: ${err.message}`);
        }
    }

    if (wantReunion && panel.newbieRedpack.found && panel.newbieRedpack.open && panel.newbieRedpack.claimableCount > 0) {
        try {
            const r = await claimNewbieRedpackRewards({ panel });
            result.newbieRedpack = r.claimed || 0;
        } catch (err) {
            logWarn('餐厅', `新手红包自动领奖失败: ${err.message}`);
        }
    }

    return result;
}

function resetRestaurantActivityStateForTests() {
    lastActivityCheckAtMs = 0;
}

module.exports = {
    RESTAURANT_ACTIVITY_CLIENT_IDS,
    RESTAURANT_REUNION_ROOT_ACTIVITY_ID,
    RESTAURANT_REUNION_MAIN_ACTIVITY_ID,
    RESTAURANT_NEWBIE_REDPACK_ROOT_ACTIVITY_ID,
    RESTAURANT_NEWBIE_REDPACK_MAIN_ACTIVITY_ID,
    RESTAURANT_KNOWN_ACTIVITY_IDS,
    ACTIVITY_CMD,
    parseRestaurantActivitiesFromGroups,
    fetchRestaurantActivitiesPanel,
    claimOpeningSignin,
    claimBoomPlanRewards,
    claimReunionRewards,
    claimNewbieRedpackRewards,
    resolveBoomPlanGift,
    getReunionRelationsAndReturnable,
    runRestaurantActivitiesAutomation,
    resetRestaurantActivityStateForTests,
};
