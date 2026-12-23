/**
 * 二十四节气 V2 服务（gamepb.solartermspb.SolarTermsV2Service）
 *
 * - GetSolarTermsV2：查询节气活动列表、节气季合集进度、红点
 * - ClaimSolarTermsV2：领取开启中节气的直接礼包
 * - AnswerSolarTerms：节气趣味问答领奖（记录已排除错误选项）
 * - ClaimSolarSeason：领取节气季点亮合集奖励
 * - 每日自动巡查零消耗领取节气直接礼包与节气季奖励（automation.solar_terms_v2_auto_claim）
 */

const { sendMsgAsync, isConnected } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum, toLong } = require('../utils/utils');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const { isAutomationOn } = require('../models/store');
const { getRewardSummary } = require('./reward-summary');
const { createModuleLogger } = require('./logger');

const SOLAR_TERMS_V2_SERVICE = 'gamepb.solartermspb.SolarTermsV2Service';
const WINDOW_STATUS_LOCKED = 1;
const WINDOW_STATUS_OPEN = 2;
const WINDOW_STATUS_EXPIRED = 3;
const PANEL_CACHE_MS = 30 * 1000;

const SOLAR_TERM_NAMES = [
    '', '立春', '雨水', '惊蛰', '春分', '清明', '谷雨',
    '立夏', '小满', '芒种', '夏至', '小暑', '大暑',
    '立秋', '处暑', '白露', '秋分', '寒露', '霜降',
    '立冬', '小雪', '大雪', '冬至', '小寒', '大寒',
];

const SEASON_NAMES = {
    1: '春季合集',
    2: '夏季合集',
    3: '秋季合集',
    4: '冬季合集',
};

const logger = createModuleLogger('solar_terms_v2');

let overviewCache = null;
let overviewCacheAt = 0;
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

function getSolarTermName(id) {
    const n = toNum(id);
    if (n >= 1 && n < SOLAR_TERM_NAMES.length) return SOLAR_TERM_NAMES[n];
    const mod = ((n - 1) % 24) + 1;
    if (n > 0 && mod >= 1 && mod <= 24) return `${SOLAR_TERM_NAMES[mod]} (#${n})`;
    return `节气 #${n}`;
}

function getWindowStatusLabel(status) {
    if (status === WINDOW_STATUS_OPEN) return '进行中';
    if (status === WINDOW_STATUS_EXPIRED) return '已结束';
    if (status === WINDOW_STATUS_LOCKED) return '未开启';
    return '未知';
}

function normalizeEvent(raw) {
    const id = toNum(raw?.id);
    const windowStatus = toNum(raw?.window_status);
    const directClaimed = !!raw?.direct_claimed;
    const quizClaimed = !!raw?.quiz_claimed;
    const quizWrongToday = !!raw?.quiz_wrong_today;
    const isOpen = windowStatus === WINDOW_STATUS_OPEN;
    const wrongOptions = (Array.isArray(raw?.wrong_options) ? raw.wrong_options : []).map(toNum);

    return {
        id,
        name: getSolarTermName(id),
        windowStatus,
        windowStatusLabel: getWindowStatusLabel(windowStatus),
        openStartTime: toNum(raw?.open_start_time),
        openEndTime: toNum(raw?.open_end_time),
        rewards: (Array.isArray(raw?.rewards) ? raw.rewards : []).map(normalizeItem),
        questionRewards: (Array.isArray(raw?.question_rewards) ? raw.question_rewards : []).map(normalizeItem),
        directClaimed,
        quizClaimed,
        quizWrongToday,
        wrongOptions,
        canClaimDirect: isOpen && !directClaimed,
        canAnswerQuiz: isOpen && !quizClaimed && !quizWrongToday,
    };
}

function normalizeSeason(raw) {
    const id = toNum(raw?.id);
    return {
        id,
        name: SEASON_NAMES[id] || `节气季 #${id}`,
        eventIds: (Array.isArray(raw?.event_ids) ? raw.event_ids : []).map(toNum),
        litCount: toNum(raw?.lit_count),
        totalCount: toNum(raw?.total_count),
        rewardClaimable: !!raw?.reward_claimable,
        rewardClaimed: !!raw?.reward_claimed,
        current: !!raw?.current,
        rewards: (Array.isArray(raw?.rewards) ? raw.rewards : []).map(normalizeItem),
    };
}

function invalidateSolarTermsV2Cache() {
    overviewCache = null;
    overviewCacheAt = 0;
}

async function getSolarTermsV2Overview({ force = false } = {}) {
    const now = Date.now();
    if (!force && overviewCache && now - overviewCacheAt < PANEL_CACHE_MS) {
        return overviewCache;
    }

    const req = types.SolarTermsGetSolarTermsV2Request.encode(
        types.SolarTermsGetSolarTermsV2Request.create({})
    ).finish();
    const { body } = await sendMsgAsync(SOLAR_TERMS_V2_SERVICE, 'GetSolarTermsV2', req);
    const reply = types.SolarTermsGetSolarTermsV2Reply.decode(body);

    const events = (Array.isArray(reply?.events) ? reply.events : []).map(normalizeEvent);
    const seasons = (Array.isArray(reply?.seasons) ? reply.seasons : []).map(normalizeSeason);

    const overview = {
        events,
        seasons,
        serverTime: toNum(reply?.server_time),
        defaultEventId: toNum(reply?.default_event_id),
        entryRedDot: !!reply?.entry_red_dot,
        albumRedDot: !!reply?.album_red_dot,
        claimableDirectCount: events.filter(e => e.canClaimDirect).length,
        claimableSeasonCount: seasons.filter(s => s.rewardClaimable && !s.rewardClaimed).length,
        answerableQuizCount: events.filter(e => e.canAnswerQuiz).length,
        fetchedAt: Date.now(),
    };

    overviewCache = overview;
    overviewCacheAt = Date.now();
    return overview;
}

async function claimSolarTermsV2(id) {
    const eventId = toNum(id);
    if (eventId <= 0) throw new Error('无效的节气事件 ID');

    const req = types.SolarTermsClaimSolarTermsV2Request.encode(
        types.SolarTermsClaimSolarTermsV2Request.create({ id: toLong(eventId) })
    ).finish();
    const { body } = await sendMsgAsync(SOLAR_TERMS_V2_SERVICE, 'ClaimSolarTermsV2', req);
    invalidateSolarTermsV2Cache();
    const reply = types.SolarTermsClaimSolarTermsV2Reply.decode(body);
    const rawRewards = Array.isArray(reply?.rewards) ? reply.rewards : [];
    return {
        ok: true,
        id: eventId,
        rewards: rawRewards.map(normalizeItem),
        rawRewards,
        updatedEvent: reply?.updated_event ? normalizeEvent(reply.updated_event) : null,
    };
}

async function answerSolarTermsV2(id, optionIndex) {
    const eventId = toNum(id);
    const opt = toNum(optionIndex);
    if (eventId <= 0) throw new Error('无效的节气事件 ID');
    if (opt < 0 || opt > 10) throw new Error('无效的答案选项');

    const req = types.SolarTermsAnswerSolarTermsRequest.encode(
        types.SolarTermsAnswerSolarTermsRequest.create({
            id: toLong(eventId),
            option_index: opt,
        })
    ).finish();
    const { body } = await sendMsgAsync(SOLAR_TERMS_V2_SERVICE, 'AnswerSolarTerms', req);
    invalidateSolarTermsV2Cache();
    const reply = types.SolarTermsAnswerSolarTermsReply.decode(body);
    const rawRewards = Array.isArray(reply?.rewards) ? reply.rewards : [];
    return {
        ok: true,
        id: eventId,
        optionIndex: opt,
        correct: !!reply?.correct,
        rewards: rawRewards.map(normalizeItem),
        rawRewards,
        updatedEvent: reply?.updated_event ? normalizeEvent(reply.updated_event) : null,
    };
}

async function claimSolarSeasonV2(id) {
    const seasonId = toNum(id);
    if (seasonId <= 0) throw new Error('无效的节气季 ID');

    const req = types.SolarTermsClaimSolarSeasonRequest.encode(
        types.SolarTermsClaimSolarSeasonRequest.create({ id: toLong(seasonId) })
    ).finish();
    const { body } = await sendMsgAsync(SOLAR_TERMS_V2_SERVICE, 'ClaimSolarSeason', req);
    invalidateSolarTermsV2Cache();
    const reply = types.SolarTermsClaimSolarSeasonReply.decode(body);
    const rawRewards = Array.isArray(reply?.rewards) ? reply.rewards : [];
    return {
        ok: true,
        id: seasonId,
        rewards: rawRewards.map(normalizeItem),
        rawRewards,
        updatedSeason: reply?.updated_season ? normalizeSeason(reply.updated_season) : null,
    };
}

async function claimAllSolarTermsV2Rewards({ silent = false } = {}) {
    const overview = await getSolarTermsV2Overview({ force: true });
    let claimedEvents = 0;
    let claimedSeasons = 0;
    const rawRewards = [];

    for (const ev of overview.events) {
        if (!ev.canClaimDirect) continue;
        try {
            const res = await claimSolarTermsV2(ev.id);
            claimedEvents += 1;
            rawRewards.push(...(res.rawRewards || []));
        } catch (err) {
            if (!silent) logger.warn(`领取节气 V2「${ev.name}」失败: ${err?.message || err}`);
        }
    }

    for (const season of overview.seasons) {
        if (!season.rewardClaimable || season.rewardClaimed) continue;
        try {
            const res = await claimSolarSeasonV2(season.id);
            claimedSeasons += 1;
            rawRewards.push(...(res.rawRewards || []));
        } catch (err) {
            if (!silent) logger.warn(`领取节气季「${season.name}」失败: ${err?.message || err}`);
        }
    }

    if ((claimedEvents > 0 || claimedSeasons > 0) && !silent) {
        logger.info(
            `节气 V2 自动领取完成：节气礼包 ${claimedEvents} 份，节气季奖励 ${claimedSeasons} 份 (${getRewardSummary(rawRewards)})`,
            { claimedEvents, claimedSeasons }
        );
    }

    const latest = (claimedEvents > 0 || claimedSeasons > 0)
        ? await getSolarTermsV2Overview({ force: true })
        : overview;

    return {
        ok: true,
        claimedEvents,
        claimedSeasons,
        rewards: rawRewards.map(normalizeItem),
        overview: latest,
    };
}

async function checkAndClaimSolarTermsV2() {
    if (!isConnected()) return { skipped: true, reason: 'disconnected' };
    if (!isAutomationOn('solar_terms_v2_auto_claim')) return { skipped: true, reason: 'disabled' };
    if (autoRunning) return { skipped: true, reason: 'busy' };

    autoRunning = true;
    try {
        return await claimAllSolarTermsV2Rewards({ silent: false });
    } catch (err) {
        logger.warn(`节气 V2 自动巡查失败: ${err?.message || err}`);
        return { ok: false, error: String(err?.message || err) };
    } finally {
        autoRunning = false;
    }
}

module.exports = {
    WINDOW_STATUS_LOCKED,
    WINDOW_STATUS_OPEN,
    WINDOW_STATUS_EXPIRED,
    invalidateSolarTermsV2Cache,
    getSolarTermsV2Overview,
    claimSolarTermsV2,
    answerSolarTermsV2,
    claimSolarSeasonV2,
    claimAllSolarTermsV2Rewards,
    checkAndClaimSolarTermsV2,
};
