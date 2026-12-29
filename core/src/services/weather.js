/**
 * 天气与天气采集瓶服务
 *
 * - WeatherService.GetWeatherStatus：查询实时天气、持续时间、余晖阶段及可采集状态
 * - ActivityService.Operate (cmd=9 LOTTERY_DRAW / cmd=10 LOTTERY_GET_HISTORY)：
 *   天气采集瓶抽奖与采集历史记录
 * - 支持自动免费采集天气瓶（automation.weather_auto_collect，只用免费次数，不消耗付费道具）
 */

const { sendMsgAsync, getUserState, isConnected } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum, toLong } = require('../utils/utils');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const { isAutomationOn } = require('../models/store');
const { getRewardSummary } = require('./reward-summary');
const { createModuleLogger } = require('./logger');
const { getBag, getBagForPanel, getBagItems, invalidatePanelBagCache } = require('./warehouse');

const WEATHER_SERVICE = 'gamepb.weatherpb.WeatherService';
const ACTIVITY_SERVICE = 'gamepb.activitypb.ActivityService';
const LOTTERY_DRAW_CMD = 9;
const LOTTERY_GET_HISTORY_CMD = 10;
const LEGACY_WEATHER_ACTIVITY_ID = 2026070303;
const WEATHER_BOTTLE_ITEM_ID = 5001;
const WEATHER_REWARD_ITEM_ID = 5002;
const PANEL_CACHE_MS = 20 * 1000;
const AUTO_COLLECT_COOLDOWN_MS = 10 * 60 * 1000;

const WEATHER_TYPE_META = {
    0: { type: 0, name: '晴天', icon: 'sun', desc: '常规天气，暂无异象加成' },
    1: { type: 1, name: '雷雨', icon: 'storm', desc: '雷雨异象生效中，作物有几率触发天气变异与天气掉落' },
    2: { type: 2, name: '雨后余晖', icon: 'afterglow', desc: '余晖阶段生效中，仍可查看状态与采集' },
};

const logger = createModuleLogger('weather');

let statusCache = null;
let statusCacheAt = 0;
let cachedActivity = null;
let lastAutoCollectAt = 0;
let autoCollectRunning = false;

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

function normalizeWeatherStatus(raw) {
    if (!raw || typeof raw !== 'object') {
        return {
            weatherType: 0,
            weatherName: WEATHER_TYPE_META[0].name,
            weatherDesc: WEATHER_TYPE_META[0].desc,
            source: 0,
            beginTime: 0,
            endTime: 0,
            isActive: false,
            afterglowTime: 0,
            afterglowWeatherType: 0,
            canCollect: false,
            blockReason: 0,
            fetchedAt: Date.now(),
        };
    }
    const weatherType = toNum(raw.weather_type);
    const afterglowTime = toNum(raw.afterglow_time);
    const afterglowWeatherType = toNum(raw.afterglow_weather_type);
    const isActive = !!raw.is_active;
    const nowSec = Math.floor(Date.now() / 1000);
    const inAfterglow = !isActive && afterglowTime > nowSec;
    const displayType = inAfterglow ? 2 : weatherType;
    const meta = WEATHER_TYPE_META[displayType] || {
        type: displayType,
        name: `天气 #${displayType}`,
        icon: 'cloud',
        desc: '特殊天气状态',
    };

    return {
        weatherType,
        displayType,
        weatherName: meta.name,
        weatherIcon: meta.icon,
        weatherDesc: meta.desc,
        source: toNum(raw.source),
        beginTime: toNum(raw.begin_time),
        endTime: toNum(raw.end_time),
        isActive,
        afterglowTime,
        afterglowWeatherType,
        inAfterglow,
        canCollect: !!raw.can_collect,
        blockReason: toNum(raw.block_reason),
        fetchedAt: Date.now(),
    };
}

function invalidateWeatherCache() {
    statusCache = null;
    statusCacheAt = 0;
}

async function getWeatherStatus({ force = false } = {}) {
    const now = Date.now();
    if (!force && statusCache && now - statusCacheAt < PANEL_CACHE_MS) {
        return statusCache;
    }

    const req = types.WeatherGetWeatherStatusRequest.encode(
        types.WeatherGetWeatherStatusRequest.create({})
    ).finish();
    const { body } = await sendMsgAsync(WEATHER_SERVICE, 'GetWeatherStatus', req);
    const reply = types.WeatherGetWeatherStatusReply.decode(body);
    const status = normalizeWeatherStatus(reply?.status);
    statusCache = status;
    statusCacheAt = Date.now();
    return status;
}

async function resolveWeatherCollectActivityId(explicitId = 0, force = false) {
    const now = Date.now();
    if (!force && cachedActivity?.until > now && (!explicitId || toNum(explicitId) === cachedActivity.id)) {
        return cachedActivity.id;
    }
    const request = types.ActivityListRequest.encode({ game_scene_id: 1 }).finish();
    const { body } = await sendMsgAsync(ACTIVITY_SERVICE, 'List', request);
    const { groups } = require('./activity-scenes').filterActivityList(types.ActivityListReply.decode(body));
    const matches = [];
    function visit(nodes, parentEnd = Infinity) {
        for (const node of nodes || []) {
            const info = node.activity;
            const start = toNum(info?.start_time) * 1000;
            const end = Math.min(parentEnd, toNum(info?.end_time) * 1000 || Infinity);
            if (start > now || end <= now || (info && Object.hasOwn(info, 'enabled') && !info.enabled)) continue;
            visit(node.children, end);
            const id = toNum(info?.id);
            if (id > 0 && (/采集瓶|天气采集/.test(info.title) || id === LEGACY_WEATHER_ACTIVITY_ID)) {
                matches.push({ id, start, until: Math.min(now + PANEL_CACHE_MS, end) });
            }
        }
    }
    visit(groups);
    matches.sort((a, b) => b.start - a.start);
    cachedActivity = matches[0] || null;
    if (explicitId && cachedActivity?.id !== toNum(explicitId)) throw new Error('天气活动已变化，请刷新后重试');
    return cachedActivity?.id || 0;
}

async function getWeatherBottleBagCounts(fresh = false) {
    try {
        const bag = fresh ? await getBag() : await getBagForPanel();
        const items = getBagItems(bag) || [];
        let bottleCount = 0;
        let rewardItemCount = 0;
        for (const it of items) {
            const id = toNum(it?.id);
            const count = Math.max(0, toNum(it?.count));
            if (id === WEATHER_BOTTLE_ITEM_ID && !it.is_locked) bottleCount += count;
            if (id === WEATHER_REWARD_ITEM_ID) rewardItemCount += count;
        }
        return {
            bottleItemId: WEATHER_BOTTLE_ITEM_ID,
            bottleName: getItemById(WEATHER_BOTTLE_ITEM_ID)?.name || '天气采集瓶',
            bottleImage: getItemImageById(WEATHER_BOTTLE_ITEM_ID) || '',
            bottleCount,
            rewardItemId: WEATHER_REWARD_ITEM_ID,
            rewardItemName: getItemById(WEATHER_REWARD_ITEM_ID)?.name || '天气精华',
            rewardItemImage: getItemImageById(WEATHER_REWARD_ITEM_ID) || '',
            rewardItemCount,
        };
    } catch {
        return {
            bottleItemId: WEATHER_BOTTLE_ITEM_ID,
            bottleName: '天气采集瓶',
            bottleImage: '',
            bottleCount: 0,
            rewardItemId: WEATHER_REWARD_ITEM_ID,
            rewardItemName: '天气精华',
            rewardItemImage: '',
            rewardItemCount: 0,
        };
    }
}

async function getWeatherLotteryHistory({ activityId = 0 } = {}) {
    const actId = await resolveWeatherCollectActivityId(activityId);
    if (!actId) return [];
    const req = types.WeatherWeatherLotteryOperateRequest.encode(
        types.WeatherWeatherLotteryOperateRequest.create({
            id: toLong(actId),
            cmd: toLong(LOTTERY_GET_HISTORY_CMD),
            lottery_get_history: {},
        })
    ).finish();
    const { body } = await sendMsgAsync(ACTIVITY_SERVICE, 'Operate', req, 15_000, {
        breakerExemptBusinessError: true,
    });
    const reply = types.WeatherWeatherLotteryOperateReply.decode(body);
    const rawRecords = Array.isArray(reply?.lottery_get_history?.records)
        ? reply.lottery_get_history.records
        : [];
    return rawRecords.map((rec) => ({
        timestamp: toNum(rec?.timestamp),
        costType: toNum(rec?.cost_type),
        costCount: toNum(rec?.cost_count),
        results: (Array.isArray(rec?.results) ? rec.results : []).map((r) => ({
            goodsId: toNum(r?.goods_id),
            quality: toNum(r?.quality),
            isGuarantee: !!r?.is_guarantee,
            items: (Array.isArray(r?.items) ? r.items : []).map(normalizeItem),
        })),
    }));
}

async function drawWeatherBottle({ freeCount = 1, paidCount = 0, hostGid = 0, activityId = 0 } = {}) {
    const actId = await resolveWeatherCollectActivityId(activityId, true);
    if (!actId) throw new Error('当前没有开放的天气采集活动');
    const selfGid = toNum(hostGid) || toNum(getUserState()?.gid);
    const free = Math.max(0, toNum(freeCount));
    const paid = Math.max(0, toNum(paidCount));

    if (![free, paid].every(Number.isSafeInteger) || free + paid <= 0) throw new Error('无效的采集数量');
    if (free && !(await getWeatherStatus({ force: true })).canCollect) throw new Error('当前不可免费采集');
    if (paid && (await getWeatherBottleBagCounts(true)).bottleCount < paid) throw new Error('天气采集瓶不足');
    const req = types.WeatherWeatherLotteryOperateRequest.encode(
        types.WeatherWeatherLotteryOperateRequest.create({
            id: toLong(actId),
            cmd: toLong(LOTTERY_DRAW_CMD),
            lottery_draw: {
                free_count: toLong(free),
                paid_count: toLong(paid),
                host_gid: toLong(selfGid),
            },
        })
    ).finish();

    const { body } = await sendMsgAsync(ACTIVITY_SERVICE, 'Operate', req);
    invalidateWeatherCache();
    invalidatePanelBagCache();
    const reply = types.WeatherWeatherLotteryOperateReply.decode(body);
    const rsp = reply?.lottery_draw || {};
    const errorCode = toNum(rsp.error_code);
    if (errorCode !== 0 && !rsp.partial_success) {
        throw new Error(String(rsp.error_msg || `天气采集失败 (code=${errorCode})`));
    }

    const rawRewards = Array.isArray(rsp.total_rewards) ? rsp.total_rewards : [];
    const rawCosts = Array.isArray(rsp.costs) ? rsp.costs : [];
    if (rawRewards.length > 0) {
        logger.info(`天气采集瓶获得 ${getRewardSummary(rawRewards)}`, { activityId: actId, free, paid });
    }

    return {
        ok: true,
        activityId: actId,
        partialSuccess: !!rsp.partial_success,
        errorCode,
        errorMsg: String(rsp.error_msg || ''),
        rewards: rawRewards.map(normalizeItem),
        rawRewards,
        costs: rawCosts.map(normalizeItem),
        results: (Array.isArray(rsp.results) ? rsp.results : []).map((r) => ({
            goodsId: toNum(r?.goods_id),
            quality: toNum(r?.quality),
            isGuarantee: !!r?.is_guarantee,
            items: (Array.isArray(r?.items) ? r.items : []).map(normalizeItem),
        })),
    };
}

async function getWeatherOverview({ force = false } = {}) {
    const activityId = await resolveWeatherCollectActivityId(0, force).catch(() => 0);
    const [statusRes, bagRes, historyRes] = await Promise.allSettled([
        getWeatherStatus({ force }),
        getWeatherBottleBagCounts(),
        activityId ? getWeatherLotteryHistory({ activityId }) : [],
    ]);

    const status = statusRes.status === 'fulfilled' ? statusRes.value : normalizeWeatherStatus(null);
    const bag = bagRes.status === 'fulfilled' ? bagRes.value : await getWeatherBottleBagCounts();
    const history = historyRes.status === 'fulfilled' ? historyRes.value : [];

    return {
        status,
        bag,
        activityId,
        history,
        fetchedAt: Date.now(),
    };
}

async function checkAndAutoCollectWeather() {
    if (!isConnected()) return { skipped: true, reason: 'disconnected' };
    if (!isAutomationOn('weather_auto_collect')) return { skipped: true, reason: 'disabled' };
    if (autoCollectRunning) return { skipped: true, reason: 'busy' };
    if (Date.now() - lastAutoCollectAt < AUTO_COLLECT_COOLDOWN_MS) {
        return { skipped: true, reason: 'cooldown' };
    }

    autoCollectRunning = true;
    try {
        const status = await getWeatherStatus({ force: true });
        if (!status.canCollect) {
            return { skipped: true, reason: 'not_collectable', status };
        }
        lastAutoCollectAt = Date.now();
        return await drawWeatherBottle({ freeCount: 1, paidCount: 0 });
    } catch (err) {
        lastAutoCollectAt = Date.now();
        logger.warn(`自动免费天气采集跳过: ${err?.message || err}`);
        return { ok: false, error: String(err?.message || err) };
    } finally {
        autoCollectRunning = false;
    }
}

module.exports = {
    WEATHER_TYPE_META,
    WEATHER_BOTTLE_ITEM_ID,
    invalidateWeatherCache,
    getWeatherStatus,
    getWeatherLotteryHistory,
    drawWeatherBottle,
    getWeatherOverview,
    checkAndAutoCollectWeather,
};
