/**
 * 密友系统服务（CloseFriendService + 密友帮种 / 帮收）
 *
 * - 亲密度展示与绑定门槛（亲密度 >= 100 可申请建立关系）
 * - 关系管理：恋人(1, 上限1) / 闺蜜(2, 上限5) / 兄弟(3, 上限5) / 死党(4, 上限5)
 * - 申请审批（建立 / 解除）、改备注、特权设置（帮种/帮收）、等级奖励领取、互动记录
 * - 帮密友种地（PlantMode=2）与帮密友收获（HarvestMode=3），发请求前均先经 CheckCanHelp 校验
 */

const { PlantPhase } = require('../config/config');
const {
    getItemById,
    getItemImageById,
    getPlantBySeedId,
    getSeedPrice,
    isSeedItem,
} = require('../config/gameConfig');
const {
    hasLandSocialItem,
    INTIMACY_ITEMS,
    getInteractTypeLabel,
    getIntimacyItemMeta,
} = require('../config/intimacy-items');
const {
    getAutomation,
    getCloseFriendHelpPlantSeedId,
    isAutomationOn,
} = require('../models/store');
const { sendMsgAsync, getUserState } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, toNum, log, logWarn, sleep } = require('../utils/utils');
const { clearFarmSocialEvents, getAllLands } = require('./farm-api');
const {
    buildLandMap,
    isOccupiedSlaveLand,
    getCurrentPhase,
    invalidatePanelLandsCache,
} = require('./farm-land-analyzer');
const { enterFriendFarm, leaveFriendFarm } = require('./friend-api');
const {
    getBag,
    getBagForPanel,
    getBagItems,
    invalidatePanelBagCache,
    useItem,
} = require('./warehouse');

const CLOSE_FRIEND_SERVICE = 'gamepb.closefriendpb.CloseFriendService';
const PLANT_SERVICE = 'gamepb.plantpb.PlantService';

const INTIMACY_THRESHOLD = 100;
const RELATION_META = {
    1: { type: 1, name: '恋人', limit: 1 },
    2: { type: 2, name: '闺蜜', limit: 5 },
    3: { type: 3, name: '兄弟', limit: 5 },
    4: { type: 4, name: '死党', limit: 5 },
};

const PLANT_MODE_HELP = 2;
const HARVEST_MODE_HELP = 3;
const PANEL_CACHE_MS = 30 * 1000;
const AUTO_HELP_COOLDOWN_MS = 10 * 60 * 1000;

let overviewCache = null;
let overviewCacheAt = 0;
let overviewInFlight = null;
const friendHelpCooldownMap = new Map();
let autoRunning = false;
let itemUseDailyState = { visitorDaily: {}, hostDaily: {}, updatedAt: 0 };

function normalizeDailyCountMap(rawMap = {}) {
    const out = {};
    for (const [k, v] of Object.entries(rawMap || {})) {
        const key = toNum(k);
        if (key <= 0 || !v) continue;
        out[key] = {
            current: toNum(v.current),
            max: toNum(v.max),
        };
    }
    return out;
}

function updateItemUseDaily(notify) {
    if (!notify || typeof notify !== 'object') return itemUseDailyState;
    itemUseDailyState = {
        visitorDaily: normalizeDailyCountMap(notify.visitor_daily),
        hostDaily: normalizeDailyCountMap(notify.host_daily),
        updatedAt: Date.now(),
    };
    invalidateCloseFriendCache();
    return itemUseDailyState;
}

function getRelationName(relationType) {
    return RELATION_META[toNum(relationType)]?.name || '';
}

function getRelationLimitsMap() {
    return {
        1: RELATION_META[1].limit,
        2: RELATION_META[2].limit,
        3: RELATION_META[3].limit,
        4: RELATION_META[4].limit,
    };
}

function normalizeTimestampSec(raw) {
    const num = toNum(raw);
    if (!num) return 0;
    return num > 1e12 ? Math.floor(num / 1000) : num;
}

function normalizeCloseFriend(raw) {
    const gid = toNum(raw?.gid);
    const relationType = toNum(raw?.relation_type);
    const stats = raw?.social_stats || {};
    const priv = raw?.privilege_setting || {};

    return {
        gid,
        relationType,
        relationName: getRelationName(relationType),
        name: String(raw?.name || `GID:${gid}`),
        avatarUrl: String(raw?.avatar_url || ''),
        remark: String(raw?.remark || ''),
        level: toNum(raw?.level),
        intimacy: toNum(raw?.intimacy),
        weekIntimacyRemain: toNum(raw?.week_intimacy_remain),
        rewardClaimable: !!raw?.reward_claimable,
        playerLevel: toNum(raw?.player_level),
        socialStats: {
            closeFriendDays: toNum(stats.close_friend_days),
            totalStealItemNum: toNum(stats.total_steal_item_num),
            totalHelpCount: toNum(stats.total_help_count),
            totalPutSocialItemCount: toNum(stats.total_put_social_item_count),
        },
        privilegeSetting: {
            disableHelpPlant: !!priv.disable_help_plant,
            disableHelpHarvest: !!priv.disable_help_harvest,
            allowHelpPlant: !priv.disable_help_plant,
            allowHelpHarvest: !priv.disable_help_harvest,
        },
    };
}

function normalizeCandidate(raw) {
    const gid = toNum(raw?.gid);
    const intimacy = toNum(raw?.intimacy);
    const cooldownUntil = normalizeTimestampSec(raw?.reject_cooldown_until);
    const applied = !!raw?.applied;
    const nowSec = Math.floor(Date.now() / 1000);

    return {
        gid,
        name: String(raw?.name || `GID:${gid}`),
        avatarUrl: String(raw?.avatar_url || ''),
        intimacy,
        playerLevel: toNum(raw?.player_level),
        applied,
        rejectCooldownUntil: cooldownUntil,
        canApply: intimacy >= INTIMACY_THRESHOLD && !applied && (cooldownUntil === 0 || nowSec >= cooldownUntil),
    };
}

function normalizeApplication(raw) {
    const gid = toNum(raw?.gid);
    const relationType = toNum(raw?.relation_type);
    const applyType = toNum(raw?.apply_type);
    return {
        gid,
        name: String(raw?.name || `GID:${gid}`),
        avatarUrl: String(raw?.avatar_url || ''),
        applyType,
        applyTypeLabel: applyType === 2 ? '解除密友' : '建立密友',
        relationType,
        relationName: getRelationName(relationType),
        appliedAt: normalizeTimestampSec(raw?.applied_at),
        isNew: !!raw?.is_new,
        playerLevel: toNum(raw?.player_level),
    };
}

function normalizeInteractionsReply(reply) {
    const rewardRecords = (reply?.reward_record || []).map(rec => {
        const u = rec?.user_info || {};
        return {
            gid: toNum(u.gid),
            nickname: String(u.op_nickname || ''),
            avatarUrl: String(u.op_avatar_url || ''),
            oldLevel: toNum(rec?.old_level),
            newLevel: toNum(rec?.new_level),
            recordTime: normalizeTimestampSec(rec?.record_time),
        };
    });

    const records = (reply?.records || []).map(rec => {
        const u = rec?.user_info || {};
        const rel = u?.intimacy_relation || {};
        return {
            gid: toNum(u.gid),
            nickname: String(u.op_nickname || ''),
            avatarUrl: String(u.op_avatar_url || ''),
            level: toNum(u.level),
            relationType: toNum(rel.relation_type),
            relationName: getRelationName(rel.relation_type),
            relationLevel: toNum(rel.level),
            time: normalizeTimestampSec(rec?.time),
            interactType: toNum(rec?.interact_type),
            interactTypeLabel: getInteractTypeLabel(rec?.interact_type),
            count: toNum(rec?.count),
            helpPlantCoinValue: toNum(rec?.help_plant_coin_value),
        };
    });

    return {
        rewardRecords,
        records,
        hasUnreadInteraction: !!reply?.has_unread_interaction,
        hasReward: !!reply?.has_reward,
    };
}

async function getCloseFriends(gids = []) {
    const req = types.CloseFriendGetCloseFriendsRequest.encode(
        types.CloseFriendGetCloseFriendsRequest.create({
            gids: (gids || []).map(id => toLong(id)),
        })
    ).finish();
    const { body } = await sendMsgAsync(CLOSE_FRIEND_SERVICE, 'GetCloseFriends', req);
    const reply = types.CloseFriendGetCloseFriendsReply.decode(body);
    return {
        isOpen: reply?.is_open !== false,
        hasUnreadCandidates: !!reply?.has_unread_candidates,
        closeFriends: (reply?.close_friends || []).map(normalizeCloseFriend),
    };
}

async function getCloseFriendCandidates() {
    const req = types.CloseFriendGetCloseFriendCandidatesRequest.encode(
        types.CloseFriendGetCloseFriendCandidatesRequest.create({})
    ).finish();
    const { body } = await sendMsgAsync(CLOSE_FRIEND_SERVICE, 'GetCloseFriendCandidates', req);
    const reply = types.CloseFriendGetCloseFriendCandidatesReply.decode(body);
    return (reply?.candidates || []).map(normalizeCandidate);
}

async function getCloseFriendApplications() {
    const req = types.CloseFriendGetCloseFriendApplicationsRequest.encode(
        types.CloseFriendGetCloseFriendApplicationsRequest.create({})
    ).finish();
    const { body } = await sendMsgAsync(CLOSE_FRIEND_SERVICE, 'GetCloseFriendApplications', req);
    const reply = types.CloseFriendGetCloseFriendApplicationsReply.decode(body);
    return (reply?.applications || []).map(normalizeApplication);
}

async function getCloseFriendInteractions(globalSceneId = 1) {
    const req = types.CloseFriendGetCloseFriendInteractionsRequest.encode(
        types.CloseFriendGetCloseFriendInteractionsRequest.create({ global_scene_id: toNum(globalSceneId) || 1 })
    ).finish();
    const { body } = await sendMsgAsync(CLOSE_FRIEND_SERVICE, 'GetCloseFriendInteractions', req);
    const reply = types.CloseFriendGetCloseFriendInteractionsReply.decode(body);
    return normalizeInteractionsReply(reply);
}

function invalidateCloseFriendCache() {
    overviewCache = null;
    overviewCacheAt = 0;
    overviewInFlight = null;
}

async function checkIntimacyWeeklyLimit(gid, itemId = 0) {
    const targetGid = toNum(gid);
    if (targetGid <= 0) throw new Error('无效的好友 GID');
    const req = types.CloseFriendCheckIntimacyWeeklyLimitRequest.encode(
        types.CloseFriendCheckIntimacyWeeklyLimitRequest.create({
            gid: toLong(targetGid),
            item_id: toLong(toNum(itemId)),
        })
    ).finish();
    const { body } = await sendMsgAsync(CLOSE_FRIEND_SERVICE, 'CheckIntimacyWeeklyLimit', req);
    const reply = types.CloseFriendCheckIntimacyWeeklyLimitReply.decode(body);
    return {
        gid: toNum(reply?.gid) || targetGid,
        weekIntimacyRemain: toNum(reply?.week_intimacy_remain),
        weekIntimacyStartTs: normalizeTimestampSec(reply?.week_intimacy_start_ts),
        intimacyNextResetTs: normalizeTimestampSec(reply?.intimacy_next_reset_ts),
        intimacyLimitTipDismissedTs: normalizeTimestampSec(reply?.intimacy_limit_tip_dismissed_ts),
        canAddIntimacy: reply?.can_add_intimacy !== false,
    };
}

async function getIntimacyItemsStatus({ freshBag = false } = {}) {
    const bag = !freshBag && typeof getBagForPanel === 'function'
        ? await getBagForPanel()
        : await getBag();
    const rawItems = getBagItems(bag);
    const byId = new Map();

    for (const raw of rawItems || []) {
        const id = toNum(raw?.id);
        const count = Math.max(0, toNum(raw?.count));
        if (id <= 0 || count <= 0 || !getIntimacyItemMeta(id)) continue;
        if (!byId.has(id)) {
            byId.set(id, { totalCount: 0, stacks: [] });
        }
        const bucket = byId.get(id);
        bucket.totalCount += count;
        bucket.stacks.push({ uid: toNum(raw?.uid), count });
    }

    const items = INTIMACY_ITEMS.map((meta) => {
        const bagEntry = byId.get(meta.id);
        const info = getItemById(meta.id);
        const visitorDaily = itemUseDailyState.visitorDaily[meta.visitorDailyKey];
        const hostDaily = itemUseDailyState.hostDaily[meta.hostDailyKey];
        return {
            id: meta.id,
            name: info?.name || meta.name,
            desc: info?.desc || meta.desc,
            image: getItemImageById(meta.id) || '',
            intimacyGain: meta.intimacyGain,
            expGain: meta.expGain,
            scope: meta.scope,
            canSelfUse: meta.canSelfUse,
            limitTip: meta.limitTip,
            clearActionLabel: meta.clearActionLabel,
            count: bagEntry ? bagEntry.totalCount : 0,
            stacks: bagEntry ? bagEntry.stacks : [],
            dailyUsed: visitorDaily ? visitorDaily.current : 0,
            dailyLimit: visitorDaily && visitorDaily.max > 0 ? visitorDaily.max : meta.visitorDailyLimit,
            hostDailyUsed: hostDaily ? hostDaily.current : 0,
            hostDailyLimit: hostDaily && hostDaily.max > 0 ? hostDaily.max : meta.hostDailyLimit,
        };
    });

    items.sort((a, b) => {
        const hasA = a.count > 0 ? 1 : 0;
        const hasB = b.count > 0 ? 1 : 0;
        if (hasA !== hasB) return hasB - hasA;
        if (a.intimacyGain !== b.intimacyGain) return b.intimacyGain - a.intimacyGain;
        return a.id - b.id;
    });

    const ownedKinds = items.filter(it => it.count > 0).length;
    const ownedTotalCount = items.reduce((sum, it) => sum + it.count, 0);

    return {
        items,
        ownedKinds,
        ownedTotalCount,
        dailyUpdatedAt: itemUseDailyState.updatedAt,
    };
}

async function getCloseFriendOverview({ force = false } = {}) {
    const now = Date.now();
    if (!force && overviewCache && now - overviewCacheAt < PANEL_CACHE_MS) {
        return overviewCache;
    }
    if (!force && overviewInFlight) return overviewInFlight;

    const pending = (async () => {
        const [friendsRes, candidatesRes, appliesRes, interactionsRes, itemsRes] = await Promise.allSettled([
            getCloseFriends([]),
            getCloseFriendCandidates(),
            getCloseFriendApplications(),
            getCloseFriendInteractions(1),
            getIntimacyItemsStatus({ freshBag: force }),
        ]);

        const listData = friendsRes.status === 'fulfilled'
            ? friendsRes.value
            : { isOpen: true, hasUnreadCandidates: false, closeFriends: [] };
        const candidates = candidatesRes.status === 'fulfilled' ? candidatesRes.value : [];
        const applications = appliesRes.status === 'fulfilled' ? appliesRes.value : [];
        const interactionData = interactionsRes.status === 'fulfilled'
            ? interactionsRes.value
            : { rewardRecords: [], records: [], hasUnreadInteraction: false, hasReward: false };
        const itemsData = itemsRes.status === 'fulfilled'
            ? itemsRes.value
            : { items: [], ownedKinds: 0, ownedTotalCount: 0, dailyUpdatedAt: 0 };

        const relationCounts = { 1: 0, 2: 0, 3: 0, 4: 0 };
        for (const cf of listData.closeFriends) {
            if (relationCounts[cf.relationType] !== undefined) {
                relationCounts[cf.relationType] += 1;
            }
        }

        const result = {
            isOpen: listData.isOpen,
            hasUnreadCandidates: listData.hasUnreadCandidates,
            closeFriends: listData.closeFriends,
            candidates,
            applications,
            rewardRecords: interactionData.rewardRecords,
            interactions: interactionData.records,
            intimacyItems: itemsData.items,
            intimacyItemSummary: {
                ownedKinds: itemsData.ownedKinds,
                ownedTotalCount: itemsData.ownedTotalCount,
                dailyUpdatedAt: itemsData.dailyUpdatedAt,
            },
            relationCounts,
            relationLimits: getRelationLimitsMap(),
            intimacyThreshold: INTIMACY_THRESHOLD,
            claimableRewardCount: listData.closeFriends.filter(cf => cf.rewardClaimable).length,
            pendingApplyCount: applications.length,
            fetchedAt: Date.now(),
        };

        if (overviewInFlight === pending) {
            overviewCache = result;
            overviewCacheAt = Date.now();
        }
        return result;
    })();

    overviewInFlight = pending;
    try {
        return await pending;
    } finally {
        if (overviewInFlight === pending) overviewInFlight = null;
    }
}

async function applyCloseFriend(gid, relationType) {
    const targetGid = toNum(gid);
    const relType = toNum(relationType);
    if (targetGid <= 0) throw new Error('无效的好友 GID');
    if (!RELATION_META[relType]) throw new Error('无效的密友关系类型');

    const req = types.CloseFriendApplyCloseFriendRequest.encode(
        types.CloseFriendApplyCloseFriendRequest.create({
            gid: toLong(targetGid),
            relation_type: relType,
        })
    ).finish();
    await sendMsgAsync(CLOSE_FRIEND_SERVICE, 'ApplyCloseFriend', req);
    invalidateCloseFriendCache();
    log('好友', `已向 GID:${targetGid} 发送「${getRelationName(relType)}」密友申请`, {
        module: 'friend',
        event: '密友申请',
        friendGid: targetGid,
        relationType: relType,
    });
    return { ok: true, gid: targetGid, relationType: relType };
}

async function acceptCloseFriend(gid, applyType = 1) {
    const targetGid = toNum(gid);
    if (targetGid <= 0) throw new Error('无效的好友 GID');
    const isDissolve = toNum(applyType) === 2;
    const method = isDissolve ? 'AcceptCloseFriendDissolve' : 'AcceptCloseFriend';
    const ReqType = isDissolve
        ? types.CloseFriendAcceptCloseFriendDissolveRequest
        : types.CloseFriendAcceptCloseFriendRequest;
    const ReplyType = isDissolve
        ? types.CloseFriendAcceptCloseFriendDissolveReply
        : types.CloseFriendAcceptCloseFriendReply;

    const req = ReqType.encode(ReqType.create({ gid: toLong(targetGid) })).finish();
    const { body } = await sendMsgAsync(CLOSE_FRIEND_SERVICE, method, req);
    invalidateCloseFriendCache();
    const reply = ReplyType.decode(body);
    return {
        ok: true,
        closeFriend: reply?.close_friend ? normalizeCloseFriend(reply.close_friend) : null,
    };
}

async function rejectCloseFriend(gid, applyType = 1) {
    const targetGid = toNum(gid);
    if (targetGid <= 0) throw new Error('无效的好友 GID');
    const isDissolve = toNum(applyType) === 2;
    const method = isDissolve ? 'RejectCloseFriendDissolve' : 'RejectCloseFriend';
    const ReqType = isDissolve
        ? types.CloseFriendRejectCloseFriendDissolveRequest
        : types.CloseFriendRejectCloseFriendRequest;

    const req = ReqType.encode(ReqType.create({ gid: toLong(targetGid) })).finish();
    await sendMsgAsync(CLOSE_FRIEND_SERVICE, method, req);
    invalidateCloseFriendCache();
    return { ok: true, gid: targetGid };
}

async function dissolveCloseFriend(gid, check = 0) {
    const targetGid = toNum(gid);
    if (targetGid <= 0) throw new Error('无效的好友 GID');
    const payload = { gid: toLong(targetGid) };
    if (toNum(check) > 0) payload.check = toLong(check);

    const req = types.CloseFriendDissolveCloseFriendRequest.encode(
        types.CloseFriendDissolveCloseFriendRequest.create(payload)
    ).finish();
    const { body } = await sendMsgAsync(CLOSE_FRIEND_SERVICE, 'DissolveCloseFriend', req);
    invalidateCloseFriendCache();
    const reply = types.CloseFriendDissolveCloseFriendReply.decode(body);
    return {
        ok: true,
        canDissolveDirect: !!reply?.can_dissolve_direct,
        result: toNum(reply?.result),
    };
}

async function setCloseFriendRemark(gid, remark = '') {
    const targetGid = toNum(gid);
    if (targetGid <= 0) throw new Error('无效的好友 GID');
    const cleanRemark = String(remark || '').trim().slice(0, 32);

    const req = types.CloseFriendSetCloseFriendRemarkRequest.encode(
        types.CloseFriendSetCloseFriendRemarkRequest.create({
            gid: toLong(targetGid),
            remark: cleanRemark,
        })
    ).finish();
    await sendMsgAsync(CLOSE_FRIEND_SERVICE, 'SetCloseFriendRemark', req);
    invalidateCloseFriendCache();
    return { ok: true, gid: targetGid, remark: cleanRemark };
}

async function setCloseFriendPrivilege(gid, { disableHelpPlant, disableHelpHarvest } = {}) {
    const targetGid = toNum(gid);
    if (targetGid <= 0) throw new Error('无效的好友 GID');
    const payload = { gid: toLong(targetGid) };
    if (typeof disableHelpPlant === 'boolean') payload.disable_help_plant = disableHelpPlant;
    if (typeof disableHelpHarvest === 'boolean') payload.disable_help_harvest = disableHelpHarvest;

    const req = types.CloseFriendSetCloseFriendPrivilegeSettingRequest.encode(
        types.CloseFriendSetCloseFriendPrivilegeSettingRequest.create(payload)
    ).finish();
    const { body } = await sendMsgAsync(CLOSE_FRIEND_SERVICE, 'SetCloseFriendPrivilegeSetting', req);
    invalidateCloseFriendCache();
    const reply = types.CloseFriendSetCloseFriendPrivilegeSettingReply.decode(body);
    return {
        ok: true,
        setting: {
            disableHelpPlant: !!reply?.setting?.disable_help_plant,
            disableHelpHarvest: !!reply?.setting?.disable_help_harvest,
            allowHelpPlant: !reply?.setting?.disable_help_plant,
            allowHelpHarvest: !reply?.setting?.disable_help_harvest,
        },
    };
}

async function claimCloseFriendReward(gid, oldLevel = 0, newLevel = 0) {
    const targetGid = toNum(gid);
    if (targetGid <= 0) throw new Error('无效的好友 GID');

    let fromLv = toNum(oldLevel);
    let toLv = toNum(newLevel);
    if (toLv <= fromLv) {
        const interactions = await getCloseFriendInteractions(1);
        const rec = interactions.rewardRecords.find(r => r.gid === targetGid);
        if (rec) {
            fromLv = rec.oldLevel;
            toLv = rec.newLevel;
        } else {
            const list = await getCloseFriends([targetGid]);
            const cf = list.closeFriends.find(f => f.gid === targetGid);
            toLv = Math.max(1, toNum(cf?.level));
            fromLv = Math.max(0, toLv - 1);
        }
    }

    const req = types.CloseFriendClaimCloseFriendRewardRequest.encode(
        types.CloseFriendClaimCloseFriendRewardRequest.create({
            gid: toLong(targetGid),
            old_level: toLong(fromLv),
            new_level: toLong(toLv),
        })
    ).finish();
    const { body } = await sendMsgAsync(CLOSE_FRIEND_SERVICE, 'ClaimCloseFriendReward', req);
    invalidateCloseFriendCache();
    const reply = types.CloseFriendClaimCloseFriendRewardReply.decode(body);

    const rewards = (reply?.rewards || []).map(item => ({
        id: toNum(item?.id),
        count: toNum(item?.count),
        name: getItemById(toNum(item?.id))?.name || `物品#${toNum(item?.id)}`,
    }));

    log('好友', `领取密友(GID:${targetGid}) Lv.${toLv} 奖励：${rewards.map(r => `${r.name}×${r.count}`).join('、') || '完成'}`, {
        module: 'friend',
        event: '领取密友奖励',
        friendGid: targetGid,
        level: toLv,
    });

    return {
        ok: true,
        rewards,
        unlockedPrivilegeIds: (reply?.unlocked_privilege_ids || []).map(toNum),
    };
}

async function claimAllCloseFriendRewards({ silent = false } = {}) {
    try {
        const { closeFriends } = await getCloseFriends([]);
        const claimable = closeFriends.filter(cf => cf.rewardClaimable);
        if (claimable.length === 0) return { claimedCount: 0, rewards: [] };

        const interactions = await getCloseFriendInteractions(1).catch(() => ({ rewardRecords: [] }));
        const claimed = [];
        for (const cf of claimable) {
            const matched = interactions.rewardRecords.filter(r => r.gid === cf.gid);
            if (matched.length > 0) {
                for (const rec of matched) {
                    const res = await claimCloseFriendReward(cf.gid, rec.oldLevel, rec.newLevel);
                    claimed.push(...res.rewards);
                    await sleep(200);
                }
            } else {
                const res = await claimCloseFriendReward(cf.gid, Math.max(0, cf.level - 1), cf.level);
                claimed.push(...res.rewards);
                await sleep(200);
            }
        }
        return { claimedCount: claimable.length, rewards: claimed };
    } catch (err) {
        if (!silent) throw err;
        return { claimedCount: 0, rewards: [], error: err.message };
    }
}

async function checkCanHelpFriend(hostGid) {
    const req = types.CheckCanHelpRequest.encode(
        types.CheckCanHelpRequest.create({ host_gid: toLong(hostGid) })
    ).finish();
    const { body } = await sendMsgAsync(PLANT_SERVICE, 'CheckCanHelp', req);
    const reply = types.CheckCanHelpReply.decode(body);
    return {
        canHelpPlant: !!reply?.can_help_plant,
        canHelpHarvest: !!reply?.can_help_harvest,
    };
}

function isOrdinarySingleCellSeed(seedId) {
    const id = toNum(seedId);
    if (id <= 0 || !isSeedItem(id)) return false;
    const plant = getPlantBySeedId(id);
    if (!plant) return false;
    if (Number(plant.size) > 1) return false;
    // 排除活动限定或非商店常驻高价值特殊种子（价格为 0 或活动段 29xxx）
    if (id >= 29000) return false;
    const price = toNum(getSeedPrice(id));
    if (price <= 0) return false;
    return true;
}

function selectSeedForHelpPlant(bagItems = [], preferredSeedId = 0) {
    const bagCounts = new Map();
    for (const item of bagItems || []) {
        const id = toNum(item?.id);
        const count = Math.max(0, toNum(item?.count));
        if (id > 0 && count > 0) {
            bagCounts.set(id, (bagCounts.get(id) || 0) + count);
        }
    }

    const pref = toNum(preferredSeedId);
    if (pref > 0) {
        const count = bagCounts.get(pref) || 0;
        const plant = getPlantBySeedId(pref);
        if (count > 0 && (!plant || Number(plant.size || 1) <= 1)) {
            return {
                seedId: pref,
                count,
                name: getItemById(pref)?.name || plant?.name || `种子#${pref}`,
            };
        }
        return null;
    }

    const candidates = [];
    for (const [id, count] of bagCounts.entries()) {
        if (!isOrdinarySingleCellSeed(id)) continue;
        const price = toNum(getSeedPrice(id));
        const info = getItemById(id);
        candidates.push({
            seedId: id,
            count,
            price,
            name: info?.name || `种子#${id}`,
        });
    }

    if (candidates.length === 0) return null;
    // 帮好友种地优先选低价普通单格种子，同价按库存多者优先
    candidates.sort((a, b) => (a.price - b.price) || (b.count - a.count) || (a.seedId - b.seedId));
    return candidates[0];
}

function collectFriendEmptyAndMatureLands(lands = [], onlyLandIds = null) {
    const filterSet = Array.isArray(onlyLandIds) && onlyLandIds.length > 0
        ? new Set(onlyLandIds.map(toNum).filter(n => n > 0))
        : null;
    const landMap = buildLandMap(lands);
    const emptyLands = [];
    const matureLands = [];

    for (const land of lands) {
        const landId = toNum(land?.id);
        if (landId <= 0 || !land?.unlocked) continue;
        if (isOccupiedSlaveLand(land, landMap)) continue;
        if (filterSet && !filterSet.has(landId)) continue;

        const plant = land?.plant;
        if (!plant || !Array.isArray(plant.phases) || plant.phases.length === 0) {
            emptyLands.push(landId);
            continue;
        }
        const phaseInfo = getCurrentPhase(plant.phases, false, '', toNum(plant.id));
        if (phaseInfo && phaseInfo.phase === PlantPhase.MATURE) {
            matureLands.push(landId);
        }
    }

    return { emptyLands, matureLands };
}

async function helpPlantFriend(hostGid, { seedId = 0, landIds = null } = {}) {
    const targetGid = toNum(hostGid);
    if (targetGid <= 0) throw new Error('无效的密友 GID');
    const userState = getUserState();
    if (targetGid === toNum(userState?.gid)) throw new Error('不能向自己发起密友帮种');

    const bag = await getBag();
    const bagItems = getBagItems(bag);
    const preferred = toNum(seedId) || getCloseFriendHelpPlantSeedId(userState?.accountId || '');
    const selectedSeed = selectSeedForHelpPlant(bagItems, preferred);
    if (!selectedSeed) {
        throw new Error(preferred > 0 ? `背包中没有可用的指定单格种子(${preferred})` : '背包中没有可用于帮种的普通单格种子');
    }

    const enterReply = await enterFriendFarm(targetGid);
    try {
        const helpCap = await checkCanHelpFriend(targetGid);
        if (!helpCap.canHelpPlant) {
            return { ok: false, reason: 'not_allowed', message: '对方未授权帮种或密友特权等级不足', plantedCount: 0 };
        }

        const { emptyLands } = collectFriendEmptyAndMatureLands(enterReply?.lands || [], landIds);
        if (emptyLands.length === 0) {
            return { ok: true, reason: 'no_empty_lands', message: '密友农场当前没有空地', plantedCount: 0 };
        }

        const targetLands = emptyLands.slice(0, selectedSeed.count);
        const req = types.PlantRequest.encode(
            types.PlantRequest.create({
                items: [{
                    seed_id: toLong(selectedSeed.seedId),
                    land_ids: targetLands.map(id => toLong(id)),
                }],
                mode: PLANT_MODE_HELP,
                host_gid: toLong(targetGid),
                reason: 1,
            })
        ).finish();
        await sendMsgAsync(PLANT_SERVICE, 'Plant', req);

        log('好友', `密友帮种成功：为 GID:${targetGid} 种植 ${selectedSeed.name}×${targetLands.length}`, {
            module: 'friend',
            event: '密友帮种',
            result: 'success',
            friendGid: targetGid,
            seedId: selectedSeed.seedId,
            plantedCount: targetLands.length,
        });

        return {
            ok: true,
            plantedCount: targetLands.length,
            seedId: selectedSeed.seedId,
            seedName: selectedSeed.name,
            landIds: targetLands,
        };
    } finally {
        await leaveFriendFarm(targetGid).catch(() => {});
    }
}

function summarizeHelp(ids, reply, action) {
    const confirmed = new Set([
        ...(reply.land || []).map(row => toNum(row.id)),
        ...(reply.land_op_drops || []).map(row => toNum(row.land_id)),
    ]);
    const failed = new Set();
    const warnings = [];
    for (const [key, value] of Object.entries(reply.warnings || {})) {
        if (!value || value === '0') continue;
        // protobufjs decodes int64 map keys as little-endian hashes.
        const id = key.length === 8 ? Number(Buffer.from(key, 'latin1').readBigInt64LE()) : Number(key);
        if (ids.includes(id)) failed.add(id);
        warnings.push({ id, value });
    }
    const globalWarning = warnings.some(w => !ids.includes(w.id));
    const landIds = ids.filter(id => !globalWarning && confirmed.has(id) && !failed.has(id));
    const unconfirmedCount = ids.length - failed.size - landIds.length;
    return {
        ok: landIds.length === ids.length, landIds, failedCount: failed.size, unconfirmedCount, warnings,
        message: `${action}成功 ${landIds.length} 块，失败 ${failed.size} 块，未确认 ${unconfirmedCount} 块`
            + (warnings.length ? `（${[...new Set(warnings.map(w => w.value))].join('、')}）` : ''),
    };
}

// 每个账号 worker 只保留最近一次预览。写请求不得接受来自页面的地块列表。
let deadPreview = null;

async function withDeadLands(gid, fn) {
    const owner = toNum(getUserState()?.gid);
    if (!owner || !gid || owner === gid) throw new Error('请选择其他密友');
    const { isOpen, closeFriends } = await getCloseFriends([gid]);
    if (!isOpen || !closeFriends.some(row => row.gid === gid)) throw new Error('密友关系不可用');
    const visit = await enterFriendFarm(gid);
    try {
        if (toNum(visit.basic?.gid) !== gid || !(await checkCanHelpFriend(gid)).canHelpHarvest)
            throw new Error('农场不匹配或未授权帮收');
        const lands = visit.lands || [];
        const map = buildLandMap(lands);
        const dead = lands.filter(land => land.unlocked && toNum(land.id) > 0
            && !isOccupiedSlaveLand(land, map) && toNum(land.plant?.id) > 0
            && land.plant.phases?.[0]?.phase === PlantPhase.DEAD)
            .map(({ id, plant }) => [toNum(id), toNum(plant.id), String(plant.phases[0].begin_time)])
            .sort((a, b) => a[0] - b[0]);
        if (owner !== toNum(getUserState()?.gid)) throw new Error('账号已切换');
        return await fn(dead.map(row => row[0]), JSON.stringify([owner, gid, dead]));
    } finally {
        await leaveFriendFarm(gid).catch(() => {});
    }
}

async function previewDeadLands(gid) {
    deadPreview = null;
    return withDeadLands(gid, (landIds, snapshot) => {
        if (!landIds.length) return { landIds };
        const ticket = require('node:crypto').randomUUID();
        deadPreview = { ticket, gid, snapshot, expires: Date.now() + 45000 };
        return { ticket, landIds };
    });
}

async function clearDeadLands(gid, ticket) {
    const pending = deadPreview;
    if (!pending || pending.gid !== gid || pending.ticket !== ticket || pending.expires <= Date.now())
        throw new Error('确认已失效，请重新检查枯株');
    deadPreview = null;
    return withDeadLands(gid, async (ids, snapshot) => {
        if (!ids.length || snapshot !== pending.snapshot || pending.expires <= Date.now())
            throw new Error('地块已变化或确认超时，请重新检查枯株');
        const req = types.RemovePlantRequest.encode(types.RemovePlantRequest.create({
            land_ids: ids.map(id => toLong(id)), host_gid: toLong(gid), mode: 2,
        })).finish();
        const { body } = await sendMsgAsync(PLANT_SERVICE, 'RemovePlant', req);
        return summarizeHelp(ids, types.RemovePlantReply.decode(body), '帮铲');
    });
}

async function helpHarvestFriend(hostGid, { landIds = null } = {}) {
    const targetGid = toNum(hostGid);
    if (targetGid <= 0) throw new Error('无效的密友 GID');
    const userState = getUserState();
    if (targetGid === toNum(userState?.gid)) throw new Error('不能向自己发起密友帮收');

    const enterReply = await enterFriendFarm(targetGid);
    try {
        const helpCap = await checkCanHelpFriend(targetGid);
        if (!helpCap.canHelpHarvest) {
            return { ok: false, reason: 'not_allowed', message: '对方未授权帮收或密友特权等级不足', harvestedCount: 0 };
        }

        const { matureLands } = collectFriendEmptyAndMatureLands(enterReply?.lands || [], landIds);
        if (matureLands.length === 0) {
            return { ok: true, reason: 'no_mature_lands', message: '密友农场当前没有可帮收的成熟作物', harvestedCount: 0 };
        }

        const req = types.HarvestRequest.encode(
            types.HarvestRequest.create({
                land_ids: matureLands.map(id => toLong(id)),
                host_gid: toLong(targetGid),
                is_all: !Array.isArray(landIds) || landIds.length === 0,
                host_type: 0,
                reason: 1,
                mode: HARVEST_MODE_HELP,
            })
        ).finish();
        const { body } = await sendMsgAsync(PLANT_SERVICE, 'Harvest', req);
        const result = summarizeHelp(matureLands, types.HarvestReply.decode(body), '帮收');
        const harvestedCount = result.landIds.length;
        log('好友', `密友 GID:${targetGid} ${result.message}`, {
            module: 'friend', event: '密友帮收', result: result.ok ? 'success' : 'warning',
            friendGid: targetGid, harvestedCount,
        });
        return { ...result, harvestedCount };
    } finally {
        await leaveFriendFarm(targetGid).catch(() => {});
    }
}

async function markCloseFriendApplicationsViewed(fromGids = []) {
    const gids = (Array.isArray(fromGids) ? fromGids : []).map(toNum).filter(n => n > 0);
    const req = types.CloseFriendMarkCloseFriendApplicationsViewedRequest.encode(
        types.CloseFriendMarkCloseFriendApplicationsViewedRequest.create({
            from_gids: gids.map(id => toLong(id)),
        })
    ).finish();
    await sendMsgAsync(CLOSE_FRIEND_SERVICE, 'MarkCloseFriendApplicationsViewed', req);
    invalidateCloseFriendCache();
    return { ok: true, count: gids.length };
}

async function checkAndRunCloseFriendAutomation() {
    if (autoRunning) return { skipped: true, reason: 'in_flight' };
    const automation = getAutomation() || {};
    const autoClaim = automation.close_friend_auto_claim_reward === true;
    const autoAcceptApply = automation.close_friend_auto_accept_apply === true;
    const autoPlant = automation.close_friend_auto_help_plant === true;
    const autoHarvest = automation.close_friend_auto_help_harvest === true;

    if (!autoClaim && !autoAcceptApply && !autoPlant && !autoHarvest) {
        return { skipped: true, reason: 'disabled' };
    }

    autoRunning = true;
    try {
        let claimedCount = 0;
        if (autoClaim) {
            const res = await claimAllCloseFriendRewards({ silent: true });
            claimedCount = res.claimedCount || 0;
        }

        // 自动审批建立密友申请（仅处理 applyType === 1 建立申请，绝不自动同意解除申请）
        let acceptedCount = 0;
        if (autoAcceptApply) {
            const apps = await getCloseFriendApplications().catch(() => []);
            for (const app of apps) {
                if (app.applyType !== 1 || app.gid <= 0) continue;
                try {
                    await acceptCloseFriend(app.gid, 1);
                    acceptedCount += 1;
                    log('好友', `已自动同意「${app.name}」的${app.relationName || '密友'}申请`, {
                        module: 'friend',
                        event: '自动审批密友申请',
                        friendGid: app.gid,
                    });
                    await sleep(250);
                } catch (err) {
                    logWarn('好友', `自动同意「${app.name}」密友申请失败: ${err?.message || err}`);
                }
            }
        }

        if (!autoPlant && !autoHarvest) {
            return { skipped: false, claimedCount, acceptedCount, helpedCount: 0 };
        }

        const { closeFriends } = await getCloseFriends([]);
        const now = Date.now();
        let helpedCount = 0;

        for (const cf of closeFriends) {
            const lastAt = friendHelpCooldownMap.get(cf.gid) || 0;
            if (now - lastAt < AUTO_HELP_COOLDOWN_MS) continue;
            friendHelpCooldownMap.set(cf.gid, now);

            if (autoHarvest && isAutomationOn('close_friend_auto_help_harvest')) {
                await helpHarvestFriend(cf.gid).then((r) => {
                    if (r && r.harvestedCount > 0) helpedCount += 1;
                }).catch(() => {});
                await sleep(300);
            }
            if (autoPlant && isAutomationOn('close_friend_auto_help_plant')) {
                await helpPlantFriend(cf.gid).then((r) => {
                    if (r && r.plantedCount > 0) helpedCount += 1;
                }).catch(() => {});
                await sleep(300);
            }
        }

        return { skipped: false, claimedCount, helpedCount };
    } catch (err) {
        logWarn('好友', `密友自动处理失败: ${err.message}`, {
            module: 'friend',
            event: '密友自动处理',
            result: 'error',
            error: err.message,
        });
        return { skipped: true, reason: 'error', error: err.message };
    } finally {
        autoRunning = false;
    }
}

function hasActiveFarmSocialEvent(events = [], itemId, nowSec = Math.floor(Date.now() / 1000)) {
    const targetId = toNum(itemId);
    for (const ev of Array.isArray(events) ? events : []) {
        if (toNum(ev?.item_id) !== targetId) continue;
        const expireAt = normalizeTimestampSec(ev?.expire_at);
        if (expireAt === 0 || expireAt > nowSec) return true;
    }
    return false;
}

function collectFriendLandTargetsForIntimacy(lands = [], onlyLandIds = null) {
    const filterSet = Array.isArray(onlyLandIds) && onlyLandIds.length > 0
        ? new Set(onlyLandIds.map(toNum).filter(n => n > 0))
        : null;
    const landMap = buildLandMap(lands);
    const targets = [];

    for (const land of lands) {
        const landId = toNum(land?.id);
        if (landId <= 0 || !land?.unlocked) continue;
        if (isOccupiedSlaveLand(land, landMap)) continue;
        if (filterSet && !filterSet.has(landId)) continue;

        const plant = land?.plant;
        if (!plant || !Array.isArray(plant.phases) || plant.phases.length === 0) continue;

        const phaseInfo = getCurrentPhase(plant.phases, false, '', toNum(plant.id));
        if (!phaseInfo) continue;
        if (phaseInfo.phase === PlantPhase.MATURE || phaseInfo.phase === PlantPhase.DEAD) continue;

        if (hasLandSocialItem(plant)) continue;

        targets.push(landId);
    }

    return targets;
}

function buildStackUidQueue(bagItems = [], itemId) {
    const targetId = toNum(itemId);
    const queue = [];
    let totalCount = 0;
    for (const raw of bagItems || []) {
        if (toNum(raw?.id) !== targetId) continue;
        const cnt = Math.max(0, toNum(raw?.count));
        if (cnt <= 0) continue;
        totalCount += cnt;
        queue.push({ uid: toNum(raw?.uid), remaining: cnt });
    }
    return { totalCount, queue };
}

function popNextUid(queue) {
    for (const stack of queue) {
        if (stack.remaining > 0) {
            stack.remaining -= 1;
            return stack.uid;
        }
    }
    return 0;
}

async function useIntimacyItemForFriend(hostGid, itemId, { count = 1, landIds = null, ignoreWeeklyLimit = false } = {}) {
    const meta = getIntimacyItemMeta(itemId);
    if (!meta) throw new Error(`不支持的亲密互动道具: ${itemId}`);

    const targetGid = toNum(hostGid);
    if (targetGid <= 0) throw new Error('无效的目标好友 GID');

    const userState = getUserState();
    const selfGid = toNum(userState?.gid);
    const isSelfTarget = selfGid > 0 && targetGid === selfGid;
    if (isSelfTarget && !meta.canSelfUse) {
        throw new Error(`「${meta.name}」仅可在好友农场使用`);
    }

    const bag = await getBag();
    const { totalCount, queue } = buildStackUidQueue(getBagItems(bag), meta.id);
    if (totalCount <= 0) {
        return { ok: false, reason: 'insufficient_item', message: `背包中没有「${meta.name}」` };
    }

    let weeklyLimit = null;
    if (!isSelfTarget) {
        weeklyLimit = await checkIntimacyWeeklyLimit(targetGid, meta.id);
        if ((!weeklyLimit.canAddIntimacy || weeklyLimit.weekIntimacyRemain <= 0) && !ignoreWeeklyLimit) {
            return {
                ok: false,
                reason: 'weekly_limit_reached',
                weeklyLimit,
                message: '本周与该好友亲密度已达上限，继续使用将不再增加亲密度',
            };
        }
    }

    const nowSec = Math.floor(Date.now() / 1000);
    let usedCount = 0;
    const usedLandIds = [];
    let partialError = '';

    if (isSelfTarget) {
        const allLands = await getAllLands();
        if (hasActiveFarmSocialEvent(allLands?.farm_social_events, meta.id, nowSec)) {
            return { ok: false, reason: 'already_exists', message: meta.limitTip || '自己农场已存在该道具' };
        }
        const uid = popNextUid(queue);
        await useItem(meta.id, 1, uid, { hostGid: selfGid, landIds: [], useConfigId: 0 });
        usedCount = 1;
        if (typeof invalidatePanelLandsCache === 'function') invalidatePanelLandsCache();
    } else {
        const enterReply = await enterFriendFarm(targetGid);
        try {
            if (meta.scope === 'friend_farm') {
                if (hasActiveFarmSocialEvent(enterReply?.farm_social_events, meta.id, nowSec)) {
                    return { ok: false, reason: 'already_exists', message: meta.limitTip || '好友农场已存在该道具' };
                }
                const uid = popNextUid(queue);
                await useItem(meta.id, 1, uid, { hostGid: targetGid, landIds: [], useConfigId: 0 });
                usedCount = 1;
            } else {
                const candidates = collectFriendLandTargetsForIntimacy(enterReply?.lands || [], landIds);
                if (candidates.length === 0) {
                    return { ok: false, reason: 'no_available_land', message: '好友农场当前没有可放置该道具的生长中作物' };
                }
                const planned = Math.min(Math.max(1, toNum(count) || 1), totalCount, candidates.length, 24);
                const selectedLands = candidates.slice(0, planned);
                for (let idx = 0; idx < selectedLands.length; idx += 1) {
                    const landId = selectedLands[idx];
                    const uid = popNextUid(queue);
                    try {
                        await useItem(meta.id, 1, uid, { hostGid: targetGid, landIds: [landId], useConfigId: 0 });
                        usedCount += 1;
                        usedLandIds.push(landId);
                        if (idx + 1 < selectedLands.length) await sleep(350);
                    } catch (err) {
                        partialError = err?.message || '投放失败';
                        break;
                    }
                }
                if (usedCount === 0 && partialError) {
                    throw new Error(partialError);
                }
            }
        } finally {
            await leaveFriendFarm(targetGid).catch(() => {});
        }
    }

    invalidateCloseFriendCache();
    if (typeof invalidatePanelBagCache === 'function') invalidatePanelBagCache();

    if (!isSelfTarget) {
        weeklyLimit = await checkIntimacyWeeklyLimit(targetGid, meta.id).catch(() => weeklyLimit);
    }

    const estimatedIntimacyGain = isSelfTarget
        ? 0
        : (weeklyLimit && !weeklyLimit.canAddIntimacy ? 0 : usedCount * meta.intimacyGain);
    const estimatedExpGain = usedCount * meta.expGain;

    log('好友', `${isSelfTarget ? '在自己农场' : `对 GID:${targetGid}`} 使用「${meta.name}」×${usedCount}${estimatedIntimacyGain > 0 ? `（预计亲密 +${estimatedIntimacyGain}）` : ''}`, {
        module: 'friend',
        event: '使用亲密道具',
        result: partialError ? 'partial' : 'success',
        friendGid: targetGid,
        itemId: meta.id,
        usedCount,
        landIds: usedLandIds,
        estimatedIntimacyGain,
        estimatedExpGain,
    });

    return {
        ok: true,
        gid: targetGid,
        itemId: meta.id,
        itemName: meta.name,
        usedCount,
        estimatedIntimacyGain,
        estimatedExpGain,
        landIds: usedLandIds,
        weeklyLimit,
        partialError,
    };
}

async function clearOwnFarmSocialEvent(itemId, options = {}) {
    const targetItemId = toNum(itemId);
    if (targetItemId <= 0) throw new Error('无效的社交道具 ID');

    let ownerId = toNum(options?.ownerId);
    let fallbackOwnerName = String(options?.ownerName || '').trim();
    if (ownerId <= 0) {
        try {
            const { getCachedOwnFarmSocialEvents } = require('./farm-land-analyzer');
            const cachedEvents = typeof getCachedOwnFarmSocialEvents === 'function'
                ? getCachedOwnFarmSocialEvents()
                : [];
            const matched = cachedEvents.find(ev => toNum(ev?.itemId) === targetItemId);
            if (matched) {
                ownerId = toNum(matched.ownerId);
                if (!fallbackOwnerName) fallbackOwnerName = String(matched.ownerName || '').trim();
            }
        } catch { /* 缓存回查失败不影响清理主流程 */ }
    }

    let ownerName = fallbackOwnerName;
    let ownerLabel = '';
    try {
        const { resolveSocialOwnerName, formatSocialOwnerLabel } = require('./social-owner-name');
        if (!ownerName && ownerId > 0) ownerName = resolveSocialOwnerName(ownerId);
        ownerLabel = formatSocialOwnerLabel(ownerId, ownerName);
    } catch {
        ownerLabel = ownerId > 0 ? `GID:${ownerId}` : '';
    }

    const reply = await clearFarmSocialEvents([targetItemId]);
    if (typeof invalidatePanelLandsCache === 'function') invalidatePanelLandsCache();
    if (typeof invalidatePanelBagCache === 'function') invalidatePanelBagCache();

    const rewards = [];
    for (const fr of reply?.farm_rewards || []) {
        for (const item of fr?.rewards || []) {
            const id = toNum(item?.id);
            const count = toNum(item?.count);
            if (id <= 0 || count <= 0) continue;
            rewards.push({
                id,
                count,
                name: getItemById(id)?.name || `物品#${id}`,
            });
        }
    }

    const meta = getIntimacyItemMeta(targetItemId);
    log('农场', `已处理自家农场「${meta?.name || `道具#${targetItemId}`}」${ownerLabel ? `（放置者：${ownerLabel}）` : ''}${rewards.length ? `，获得：${rewards.map(r => `${r.name}×${r.count}`).join('、')}` : ''}`, {
        module: 'farm',
        event: '清理农场社交道具',
        itemId: targetItemId,
        ownerId,
        ownerName,
        rewards,
    });

    return {
        ok: true,
        itemId: targetItemId,
        ownerId,
        ownerName,
        rewards,
    };
}

function cleanupCloseFriend() {
    invalidateCloseFriendCache();
    friendHelpCooldownMap.clear();
    autoRunning = false;
    itemUseDailyState = { visitorDaily: {}, hostDaily: {}, updatedAt: 0 };
}

module.exports = {
    INTIMACY_THRESHOLD,
    RELATION_META,
    PLANT_MODE_HELP,
    HARVEST_MODE_HELP,
    getRelationName,
    getCloseFriends,
    getCloseFriendCandidates,
    getCloseFriendApplications,
    getCloseFriendInteractions,
    getCloseFriendOverview,
    invalidateCloseFriendCache,
    updateItemUseDaily,
    checkIntimacyWeeklyLimit,
    getIntimacyItemsStatus,
    useIntimacyItemForFriend,
    clearOwnFarmSocialEvent,
    applyCloseFriend,
    acceptCloseFriend,
    rejectCloseFriend,
    markCloseFriendApplicationsViewed,
    dissolveCloseFriend,
    setCloseFriendRemark,
    setCloseFriendPrivilege,
    claimCloseFriendReward,
    claimAllCloseFriendRewards,
    checkCanHelpFriend,
    isOrdinarySingleCellSeed,
    selectSeedForHelpPlant,
    helpPlantFriend,
    helpHarvestFriend,
    previewDeadLands,
    clearDeadLands,
    checkAndRunCloseFriendAutomation,
    cleanupCloseFriend,
};
