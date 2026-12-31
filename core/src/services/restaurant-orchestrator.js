/**
 * 餐厅第一阶段自动化编排（零成本高频日常 + 只读面板数据源）
 *
 * 覆盖范围（全部 0 货币消耗）：
 *   1. 自动订单结算（RestaurantOrderService.ProcessOrders）
 *   2. 自动清理垃圾与社交道具（RestaurantSocialService.CleanTrash / CleanSocialItems）
 *   3. 自动领取打工薪水与雇佣奖励（RestaurantStaffService.ClaimWage / ClaimEmploymentReward）
 *   4. 自动领取餐厅商城每日免费礼包（MallService slot 8 / 9，严格对齐 isTrueFree）
 *   5. 自动领取餐厅每日首次分享礼包（ShareService share_id=204）
 *   6. 自动领取餐厅每日任务（TaskService scene_id=3）
 *
 * 风控与容错底线：
 *   - 账号未解锁或未创建餐厅（1054003 / 1045002 / status=1）自动进入 60 分钟退避，不刷接口。
 *   - 低频模块（员工薪水/雇佣奖励 5 分钟、任务 10 分钟、每日福利/分享跨日幂等）各自带冷却。
 */

const { toNum, log, logWarn } = require('../utils/utils');
const { isConnected, getUserState, getWs, loginGameScene, invalidateGameScene } = require('../utils/network');
const { runExclusiveAutomationTask } = require('./automation-lock');
const { getAutomation, isAutomationOn, getRestaurantDecorConfig, getRestaurantRestockConfig } = require('../models/store');
const { types } = require('../utils/proto');
const { recordEvent } = require('./daily-events');
const { getItemById } = require('../config/gameConfig');
const { isClaimableFreeCanMallGood } = require('./pasture-routines');
const api = require('./restaurant-api');
const {
    STAFF_JOB_LABELS,
    analyzeRestaurant,
    buildPanelView,
    summarizeTasks,
    buildBagView,
    buildRecipesView,
    buildStaffView,
    buildDecorView,
    buildStudyView,
    buildMallView,
    getCuisineName,
    getDishMeta,
    getDishName,
    getDishUnlockLevel,
    getIngredientName,
    getLayoutSchemeName,
} = require('./restaurant-analyzer');
const { checkFriendRestaurants, resetRestaurantVisitForTests } = require('./restaurant-visit');
const {
    RESTAURANT_COIN_ID,
    getSkinRule,
    planRestaurantDecorUpgrade,
} = require('./restaurant-layout-planner');
const {
    fetchRestaurantActivitiesPanel,
    claimOpeningSignin,
    claimBoomPlanRewards,
    claimReunionRewards,
    claimNewbieRedpackRewards,
    resolveBoomPlanGift,
    getReunionRelationsAndReturnable,
    runRestaurantActivitiesAutomation,
    resetRestaurantActivityStateForTests,
} = require('./restaurant-activity');

const RETRY_MS = 10 * 60_000;
const NOT_READY_BACKOFF_MS = 60 * 60_000;
const WAGE_CHECK_COOLDOWN_MS = 5 * 60_000;
const TASK_CHECK_COOLDOWN_MS = 10 * 60_000;
const STAFF_LOCKED_COOLDOWN_MS = 6 * 60 * 60_000;
const RESTOCK_NO_COIN_COOLDOWN_MS = 30 * 60_000;
const RESEARCH_CHECK_COOLDOWN_MS = 10 * 60_000;
const STUDY_CHECK_COOLDOWN_MS = 5 * 60_000;
const STUDY_LOCKED_COOLDOWN_MS = 6 * 60 * 60_000;

const ALREADY_DONE_CODES = new Set([1009001, 1009002, 1031003]);

let isCheckingRestaurant = false;
let isFirstRestaurantCheck = true;
let notReadyUntilMs = 0;
let lastNotReadyLogAtMs = 0;
let lastWageCheckAtMs = 0;
let staffLockedUntilMs = 0;
let lastTaskCheckAtMs = 0;
let restockNoCoinUntilMs = 0;
let lastRestockAtMs = 0;
let lastResearchCheckAtMs = 0;
let lastStudyCheckAtMs = 0;
let studyLockedUntilMs = 0;
let lastNextCheckoutAtMs = 0;

const daily = {
    dateKey: '',
    benefit: { done: false, nextAt: 0, result: '', lastAt: 0 },
    share: { done: false, nextAt: 0, result: '', lastAt: 0 },
};

function gameDateKey(now = Date.now()) {
    const d = new Date(now + 8 * 3600_000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function today() {
    const key = gameDateKey();
    if (daily.dateKey !== key) {
        daily.dateKey = key;
        daily.benefit = { done: false, nextAt: 0, result: '', lastAt: 0 };
        daily.share = { done: false, nextAt: 0, result: '', lastAt: 0 };
    }
    return daily;
}

function logRestaurant(message, extra) {
    log('餐厅', message, { module: 'restaurant', ...(extra || {}) });
}

function noteEvent(level, message) {
    try {
        recordEvent((getUserState() || {}).accountId, level, 'restaurant', message);
    } catch { /* 事件流水失败不影响业务 */ }
}

function extractServerErrorCode(err) {
    const direct = Number(err && (err.serverErrorCode ?? err.code));
    if (Number.isFinite(direct) && direct > 0) return direct;
    const match = String((err && err.message) || '').match(/code=\s*(\d+)/);
    return match ? Number(match[1]) : 0;
}

function isAlreadyDoneError(err) {
    return ALREADY_DONE_CODES.has(extractServerErrorCode(err));
}

function isRestaurantUnavailableError(err) {
    const code = extractServerErrorCode(err);
    if (code === api.RESTAURANT_ERROR_CODES.NOT_CREATED || code === api.RESTAURANT_ERROR_CODES.SCENE_LOCKED) {
        return true;
    }
    const msg = String((err && err.message) || '');
    return /未创建|还未解锁|暂未开放/.test(msg);
}

function isTransientNetworkError(err) {
    const msg = String((err && err.message) || '');
    return /请求超时|连接未打开|连接已关闭|WebSocket|LOCAL_BUSINESS_PAUSED|ECONNRESET|ETIMEDOUT/.test(msg);
}

function decodeMallLimit(rawLimit) {
    if (!rawLimit) return { limitType: 0, boughtCount: 0, limitCount: 0 };
    if (typeof rawLimit === 'object' && !Buffer.isBuffer(rawLimit) && !(rawLimit instanceof Uint8Array)) {
        return {
            limitType: toNum(rawLimit.limit_type ?? rawLimit.type),
            boughtCount: toNum(rawLimit.bought_count ?? rawLimit.current_count),
            limitCount: toNum(rawLimit.limit_count ?? rawLimit.max_count),
        };
    }
    try {
        if (types && types.PurchaseLimit) {
            const decoded = types.PurchaseLimit.decode(rawLimit);
            return {
                limitType: toNum(decoded.limit_type),
                boughtCount: toNum(decoded.bought_count),
                limitCount: toNum(decoded.limit_count),
            };
        }
    } catch { /* ignore */ }
    return { limitType: 0, boughtCount: 0, limitCount: 0 };
}

// ─── 单项零成本日常动作 ───

async function performCheckoutOrders(analysis) {
    if (!analysis || !analysis.readyOrderIds.length) return 0;
    const reply = await api.processOrders({
        checkoutOrderIds: analysis.readyOrderIds,
        timestamp: Date.now(),
    });
    const receipts = Array.isArray(reply && reply.receipts) ? reply.receipts : [];
    if (!receipts.length) return 0;
    const totalCoin = receipts.reduce((sum, r) => sum + toNum(r.coin), 0);
    const totalExp = receipts.reduce((sum, r) => sum + toNum(r.exp), 0);
    logRestaurant(`订单结算 ${receipts.length} 单（餐厅币 +${totalCoin}，经验 +${totalExp}）`, {
        event: '餐厅订单结算', count: receipts.length, coin: totalCoin, exp: totalExp,
    });
    noteEvent('info', `餐厅结算 ${receipts.length} 单（+${totalCoin} 币）`);
    return receipts.length;
}

async function performClean(analysis) {
    if (!analysis) return 0;
    let cleaned = 0;
    if (analysis.trashIds.length > 0) {
        try {
            const reply = await api.cleanTrash(api.selfGid(), analysis.trashIds);
            const count = toNum(reply && reply.cleaned_count) || analysis.trashIds.length;
            cleaned += count;
            logRestaurant(`清理餐厅垃圾 ${count} 处`, { event: '餐厅清理垃圾', count });
        } catch (err) {
            if (!isTransientNetworkError(err)) {
                logWarn('餐厅', `清理垃圾失败: ${err.message}`);
            }
        }
    }
    if (analysis.socialItemIds.length > 0) {
        try {
            const reply = await api.cleanSocialItems(analysis.socialItemIds);
            const count = toNum(reply && reply.cleaned_count) || analysis.socialItemIds.length;
            cleaned += count;
            logRestaurant(`清理餐厅社交道具 ${count} 个`, { event: '餐厅清理道具', count });
        } catch (err) {
            if (!isTransientNetworkError(err)) {
                logWarn('餐厅', `清理社交道具失败: ${err.message}`);
            }
        }
    }
    if (cleaned > 0) noteEvent('info', `餐厅清理 ${cleaned} 项`);
    return cleaned;
}

async function performClaimWagesAndRewards(options = {}) {
    const now = Date.now();
    if (!options.force) {
        if (now < staffLockedUntilMs) return 0;
        if (now - lastWageCheckAtMs < WAGE_CHECK_COOLDOWN_MS) return 0;
    }
    lastWageCheckAtMs = now;

    let claimed = 0;

    // 1. 领取打工薪水（employee_state.history 中 status === 2）
    try {
        const overview = await api.getEmployOverview();
        const history = (overview && overview.employee_state && Array.isArray(overview.employee_state.history))
            ? overview.employee_state.history
            : [];
        const wageIds = history
            .filter(e => toNum(e.status) === api.EMPLOYMENT_STATE.UNCLAIMED && toNum(e.employment_id) > 0)
            .map(e => toNum(e.employment_id));
        if (wageIds.length > 0) {
            const reply = await api.claimWage(wageIds);
            const gotIds = Array.isArray(reply && reply.employment_ids) ? reply.employment_ids : wageIds;
            const wageCount = toNum(reply && reply.wage && reply.wage.count);
            claimed += gotIds.length || 1;
            logRestaurant(`领取打工薪水 ${gotIds.length} 笔${wageCount > 0 ? `（+${wageCount}）` : ''}`, {
                event: '餐厅领薪', count: gotIds.length, wage: wageCount,
            });
            noteEvent('info', `餐厅领取打工薪水 ${gotIds.length} 笔`);
        }
    } catch (err) {
        const code = extractServerErrorCode(err);
        if (code === api.RESTAURANT_ERROR_CODES.STAFF_NOT_UNLOCKED) {
            staffLockedUntilMs = Date.now() + STAFF_LOCKED_COOLDOWN_MS;
            return 0;
        }
        if (code !== api.RESTAURANT_ERROR_CODES.STAFF_NO_PENDING_WAGE
            && code !== api.RESTAURANT_ERROR_CODES.STAFF_WAGE_ALREADY_CLAIMED
            && !isTransientNetworkError(err)) {
            logWarn('餐厅', `领取打工薪水失败: ${err.message}`);
        }
    }

    // 2. 领取雇佣奖励（records 中 claimable_rewards 非空且 claimed_at === 0）
    try {
        const recReply = await api.getEmploymentRecords();
        const records = Array.isArray(recReply && recReply.records) ? recReply.records : [];
        const rewardIds = records
            .filter(r => toNum(r.employment_id) > 0 && toNum(r.claimed_at) === 0
                && Array.isArray(r.claimable_rewards) && r.claimable_rewards.length > 0)
            .map(r => toNum(r.employment_id));
        if (rewardIds.length > 0) {
            const reply = await api.claimEmploymentReward(rewardIds);
            const gotIds = Array.isArray(reply && reply.employment_ids) ? reply.employment_ids : rewardIds;
            claimed += gotIds.length || 1;
            logRestaurant(`领取雇佣奖励 ${gotIds.length} 笔`, {
                event: '餐厅雇佣奖励', count: gotIds.length,
            });
            noteEvent('info', `餐厅领取雇佣奖励 ${gotIds.length} 笔`);
        }
    } catch (err) {
        const code = extractServerErrorCode(err);
        if (code === api.RESTAURANT_ERROR_CODES.STAFF_NOT_UNLOCKED) {
            staffLockedUntilMs = Date.now() + STAFF_LOCKED_COOLDOWN_MS;
        } else if (!isTransientNetworkError(err)) {
            logWarn('餐厅', `领取雇佣奖励失败: ${err.message}`);
        }
    }

    return claimed;
}

async function runDailyBenefit(options = {}) {
    const state = today();
    if (!options.force && (state.benefit.done || Date.now() < state.benefit.nextAt)) return 0;

    const nowSec = Math.floor(Date.now() / 1000);
    const candidates = [];
    const seenGoodsIds = new Set();
    let fetchedSlots = 0;
    let lastFetchErr = null;

    for (const slotType of [api.RESTAURANT_MALL_SLOT_GIFT, api.RESTAURANT_MALL_SLOT_LIMITED]) {
        let list;
        try {
            list = await api.getRestaurantMallList(slotType);
            fetchedSlots += 1;
        } catch (err) {
            lastFetchErr = err;
            continue;
        }
        const freeGoods = (list && Array.isArray(list.goods) ? list.goods : [])
            .filter(g => isClaimableFreeCanMallGood(g, nowSec));
        for (const good of freeGoods) {
            const gid = toNum(good.goods_id);
            if (seenGoodsIds.has(gid)) continue;
            seenGoodsIds.add(gid);
            candidates.push({ slotType, good });
        }
    }

    if (fetchedSlots === 0) {
        state.benefit.nextAt = Date.now() + RETRY_MS;
        state.benefit.result = 'error';
        logRestaurant(`餐厅每日福利查询商城失败（稍后重试）：${(lastFetchErr && lastFetchErr.message) || '接口异常'}`, {
            event: '餐厅每日福利', result: 'error',
        });
        return 0;
    }

    if (!candidates.length) {
        state.benefit.done = true;
        state.benefit.result = 'unavailable';
        state.benefit.lastAt = Date.now();
        logRestaurant('餐厅商城今日暂无免费福利商品', { event: '餐厅每日福利', result: 'unavailable' });
        return 0;
    }

    let claimed = 0;
    let alreadyClaimedCount = 0;
    let retryableError = null;

    for (const { slotType, good } of candidates) {
        const goodsId = toNum(good.goods_id);
        const limit = decodeMallLimit(good.limit);
        if (limit.limitCount > 0 && limit.boughtCount >= limit.limitCount) {
            alreadyClaimedCount += 1;
            continue;
        }
        try {
            const reply = await api.purchaseRestaurantMall(goodsId, 1);
            const ok = reply && (
                reply.success === true
                || (reply.success !== false && toNum(reply.goods_id) === goodsId)
            );
            if (ok) {
                claimed += 1;
            } else {
                retryableError = new Error(`购买回包未确认(goodsId=${goodsId})`);
            }
        } catch (err) {
            if (isAlreadyDoneError(err)) {
                alreadyClaimedCount += 1;
                continue;
            }
            retryableError = err;
            logRestaurant(`餐厅每日福利（goodsId=${goodsId}）领取失败：${err.message}`, {
                event: '餐厅每日福利', goodsId, slotType,
            });
        }
    }

    if (claimed > 0) {
        if (!retryableError) {
            state.benefit.done = true;
            state.benefit.result = 'ok';
        } else {
            state.benefit.nextAt = Date.now() + RETRY_MS;
            state.benefit.result = 'partial';
        }
        state.benefit.lastAt = Date.now();
        logRestaurant(`餐厅商城每日免费礼包已领取（${claimed} 项）`, { event: '餐厅每日福利', count: claimed });
        noteEvent('info', `餐厅商城每日福利已领取（${claimed} 项）`);
        return claimed;
    }

    if (alreadyClaimedCount >= candidates.length) {
        state.benefit.done = true;
        state.benefit.result = 'already_claimed';
        state.benefit.lastAt = Date.now();
        return 0;
    }

    state.benefit.nextAt = Date.now() + RETRY_MS;
    state.benefit.result = 'error';
    return 0;
}

async function runDailyShare(options = {}) {
    const state = today();
    if (!options.force && (state.share.done || Date.now() < state.share.nextAt)) return 0;

    try {
        const can = await api.checkCanShare();
        if (can && can.can_share === false) {
            state.share.nextAt = Date.now() + RETRY_MS;
            state.share.result = 'unavailable';
            return 0;
        }
        await api.reportRestaurantShare(api.RESTAURANT_DAY_SHARE_ID, [], 0);
        await api.claimRestaurantShareReward(api.RESTAURANT_DAY_SHARE_ID);
        state.share.done = true;
        state.share.result = 'ok';
        state.share.lastAt = Date.now();
        logRestaurant('餐厅每日首次分享礼包已领取', { event: '餐厅每日分享' });
        noteEvent('info', '餐厅每日首次分享礼包已领取');
        return 1;
    } catch (err) {
        if (isAlreadyDoneError(err)) {
            state.share.done = true;
            state.share.result = 'already_claimed';
            state.share.lastAt = Date.now();
            return 0;
        }
        state.share.nextAt = Date.now() + RETRY_MS;
        state.share.result = 'error';
        logRestaurant(`餐厅每日分享失败：${err.message}`, { event: '餐厅每日分享' });
        return 0;
    }
}

async function performClaimTasks(options = {}) {
    const now = Date.now();
    if (!options.force && now - lastTaskCheckAtMs < TASK_CHECK_COOLDOWN_MS) return 0;
    lastTaskCheckAtMs = now;

    try {
        const reply = await api.getRestaurantTasks();
        const summary = summarizeTasks(reply);
        let claimed = 0;

        if (summary.claimableIds.length > 0) {
            if (summary.claimableIds.length > 1) {
                try {
                    await api.claimRestaurantTasks(summary.claimableIds, false);
                    claimed += summary.claimableIds.length;
                } catch {
                    for (const id of summary.claimableIds) {
                        try {
                            await api.claimRestaurantTask(id, false);
                            claimed += 1;
                        } catch { /* ignore individual task failure */ }
                    }
                }
            } else {
                await api.claimRestaurantTask(summary.claimableIds[0], false);
                claimed += 1;
            }
        }

        // 领取已达标的活跃度进度宝箱（ClaimDailyReward）
        const activeList = Array.isArray(summary.claimableActives) ? summary.claimableActives : [];
        for (const activeItem of activeList) {
            if (!activeItem.pointIds.length) continue;
            try {
                await api.claimRestaurantDailyActiveReward(activeItem.type, activeItem.pointIds);
                claimed += activeItem.pointIds.length;
            } catch (err) {
                if (!isTransientNetworkError(err)) {
                    logWarn('餐厅', `领取餐厅活跃宝箱失败: ${err.message}`);
                }
            }
        }

        if (claimed > 0) {
            logRestaurant(`领取餐厅任务/活跃奖励 ${claimed} 项`, { event: '餐厅任务', count: claimed });
            noteEvent('info', `餐厅任务/活跃奖励已领取 ${claimed} 项`);
        }
        return claimed;
    } catch (err) {
        if (!isTransientNetworkError(err)) {
            logWarn('餐厅', `扫描餐厅任务失败: ${err.message}`);
        }
        return 0;
    }
}

// ─── 第二阶段：自动补菜 / 菜谱研发 / 信任抽检 / 学艺与驱逐 ───

function parseClockMinutes(clockStr) {
    const m = String(clockStr || '').trim().match(/^(\d{1,2}):(\d{1,2})$/);
    if (!m) return null;
    const h = Number.parseInt(m[1], 10);
    const min = Number.parseInt(m[2], 10);
    if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 23 || min < 0 || min > 59) return null;
    return h * 60 + min;
}

/**
 * 校验当前北京时间是否允许自动补菜（支持巡查间隔冷却 + 每日起止时段，支持跨午夜）。
 */
function canRunAutoRestockNow(config, lastAtMs = 0, nowMs = Date.now()) {
    const cfg = config && typeof config === 'object' ? config : {};
    const intervalMinutes = Math.max(0, Math.min(1440, Math.floor(Number(cfg.intervalMinutes) || 0)));

    if (cfg.windowEnabled === true) {
        const startMin = parseClockMinutes(cfg.windowStart);
        const endMin = parseClockMinutes(cfg.windowEnd);
        if (startMin !== null && endMin !== null && startMin !== endMin) {
            const bjMs = nowMs + 8 * 3600_000;
            const curMin = Math.floor((((bjMs % 86400_000) + 86400_000) % 86400_000) / 60_000);
            const inWindow = startMin < endMin
                ? (curMin >= startMin && curMin < endMin)
                : (curMin >= startMin || curMin < endMin);
            if (!inWindow) {
                return { allowed: false, reason: 'outside_window', nextAtMs: 0 };
            }
        }
    }

    if (intervalMinutes > 0 && lastAtMs > 0) {
        const nextAtMs = lastAtMs + intervalMinutes * 60_000;
        if (nowMs < nextAtMs) {
            return { allowed: false, reason: 'interval_cooldown', nextAtMs };
        }
    }

    return { allowed: true, reason: '', nextAtMs: 0 };
}

/**
 * 根据「空槽位自动上菜」配置与已掌握菜谱，挑选待上架的高等级菜品。
 * - 主餐（slotType=1）仅从已掌握的 `dishType==='主餐'` 中挑；配餐（slotType=2）仅从 `dishType==='配餐'` 中挑；
 * - 排序优先级：解锁等级降序 -> 熟练度降序 -> dishId 降序；
 * - 严格不超过 `mainSlotLimit` / `sideSlotLimit`，且不与同类型已有菜槽重复上同一道菜；不会自动回收已有菜槽。
 */
function selectDishesForEmptySlots(dishSlots, recipeOverview, restockConfig) {
    const cfg = restockConfig && typeof restockConfig === 'object' ? restockConfig : null;
    if (!cfg || cfg.autoFillEmptySlots !== true) return [];
    if (!dishSlots || !recipeOverview || !recipeOverview.recipes) return [];

    const rawRecipes = typeof recipeOverview.recipes === 'object'
        ? Object.values(recipeOverview.recipes)
        : [];
    const mainCandidates = [];
    const sideCandidates = [];
    for (const r of rawRecipes) {
        const dishId = toNum(r && r.dish_id);
        if (dishId <= 0 || toNum(r && r.recipe_state) !== api.RECIPE_STATE.MASTERED) continue;
        const meta = getDishMeta(dishId);
        if (!meta) continue;
        const entry = {
            dishId,
            dishName: getDishName(dishId),
            unlockLevel: getDishUnlockLevel(dishId),
            proficiency: toNum(r && r.proficiency),
        };
        if (meta.dishType === '主餐') mainCandidates.push(entry);
        else if (meta.dishType === '配餐') sideCandidates.push(entry);
    }

    const sortByHighestLevel = (a, b) => {
        if (b.unlockLevel !== a.unlockLevel) return b.unlockLevel - a.unlockLevel;
        if (b.proficiency !== a.proficiency) return b.proficiency - a.proficiency;
        return b.dishId - a.dishId;
    };
    mainCandidates.sort(sortByHighestLevel);
    sideCandidates.sort(sortByHighestLevel);

    const planCategory = (slots, candidates, limitRaw, slotType, slotTypeLabel) => {
        const limit = Math.max(0, Math.min(10, Math.floor(Number(limitRaw) || 0)));
        if (limit <= 0 || !Array.isArray(slots) || !candidates.length) return [];
        const unlocked = slots.filter(s => s && s.unlocked && toNum(s.slotId) > 0)
            .sort((a, b) => toNum(a.slotId) - toNum(b.slotId));
        const occupied = unlocked.filter(s => toNum(s.dishId) > 0);
        const needCount = limit - occupied.length;
        if (needCount <= 0) return [];
        const emptySlots = unlocked.filter(s => toNum(s.dishId) <= 0);
        if (!emptySlots.length) return [];

        const usedDishIds = new Set(occupied.map(s => toNum(s.dishId)));
        const assignments = [];
        for (const slot of emptySlots) {
            if (assignments.length >= needCount) break;
            const pick = candidates.find(c => !usedDishIds.has(c.dishId));
            if (!pick) break;
            usedDishIds.add(pick.dishId);
            assignments.push({
                slotId: toNum(slot.slotId),
                slotType,
                slotTypeLabel,
                dishId: pick.dishId,
                dishName: pick.dishName,
                unlockLevel: pick.unlockLevel,
                proficiency: pick.proficiency,
            });
        }
        return assignments;
    };

    return [
        ...planCategory(dishSlots.main, mainCandidates, cfg.mainSlotLimit, 1, '主餐'),
        ...planCategory(dishSlots.side, sideCandidates, cfg.sideSlotLimit, 2, '配餐'),
    ];
}

/**
 * 计算本轮自动补菜计划：
 * - 手动 force 保持官方 all=true 行为；
 * - 未设置自定义阈值/份数时继续走单次 all=true 高效路径；
 * - 设置了 `minStockThreshold` 或 `mainRestockAmount` / `sideRestockAmount` 时，按槽位逐个精准补指定份数。
 */
function planRestockSlots(dishSlots, restockConfig, options = {}) {
    const cfg = restockConfig && typeof restockConfig === 'object' ? restockConfig : {};
    const mainSlots = Array.isArray(dishSlots && dishSlots.main) ? dishSlots.main : [];
    const sideSlots = Array.isArray(dishSlots && dishSlots.side) ? dishSlots.side : [];
    const fallbackNeeded = Array.isArray(dishSlots && dishSlots.restockNeededSlots)
        ? dishSlots.restockNeededSlots
        : [];
    const allSlots = (mainSlots.length || sideSlots.length)
        ? [...mainSlots, ...sideSlots]
        : fallbackNeeded;
    const ratioThreshold = Number(dishSlots && dishSlots.restockRatioThreshold) || 0.25;

    if (options.force) {
        const needed = fallbackNeeded.length
            ? fallbackNeeded
            : allSlots.filter(s => s && s.unlocked !== false && s.dishId > 0 && s.capacity > 0 && s.remaining < s.capacity);
        return {
            useAll: true,
            items: needed.map(s => ({
                slotId: s.slotId,
                dishId: s.dishId,
                dishName: s.dishName || getDishName(s.dishId),
                slotType: s.slotType,
                remaining: s.remaining,
                capacity: s.capacity,
                count: Math.max(0, s.capacity - s.remaining),
            })).filter(it => it.count > 0),
        };
    }

    const minStockThreshold = Math.max(0, Math.min(9999, Math.floor(Number(cfg.minStockThreshold) || 0)));
    const mainRestockAmount = Math.max(0, Math.min(9999, Math.floor(Number(cfg.mainRestockAmount) || 0)));
    const sideRestockAmount = Math.max(0, Math.min(9999, Math.floor(Number(cfg.sideRestockAmount) || 0)));
    const hasCustomRule = minStockThreshold > 0 || mainRestockAmount > 0 || sideRestockAmount > 0;

    const items = [];
    for (const s of allSlots) {
        if (!s || s.unlocked === false || s.dishId <= 0 || s.capacity <= 0 || s.remaining >= s.capacity) continue;
        const shouldRestock = minStockThreshold > 0
            ? (s.remaining <= 0 || s.remaining < minStockThreshold)
            : (s.remaining <= 0 || (s.remaining / s.capacity) <= ratioThreshold);
        if (!shouldRestock) continue;

        const needFull = Math.max(0, s.capacity - s.remaining);
        const customAmount = s.slotType === 2 ? sideRestockAmount : mainRestockAmount;
        const count = customAmount > 0 ? Math.min(needFull, customAmount) : needFull;
        if (count <= 0) continue;
        items.push({
            slotId: s.slotId,
            dishId: s.dishId,
            dishName: s.dishName || getDishName(s.dishId),
            slotType: s.slotType,
            remaining: s.remaining,
            capacity: s.capacity,
            count,
        });
    }

    return {
        useAll: !hasCustomRule,
        items,
    };
}

async function performAutoFillEmptySlots(analysis, options = {}) {
    if (!analysis || !analysis.dishSlots) return 0;
    const restockCfg = options.restockConfig
        || (typeof getRestaurantRestockConfig === 'function' ? getRestaurantRestockConfig() : null);
    if (!restockCfg || restockCfg.autoFillEmptySlots !== true) return 0;

    const checkNeedsFill = (slots, limitRaw) => {
        const limit = Math.max(0, Math.min(10, Math.floor(Number(limitRaw) || 0)));
        if (limit <= 0 || !Array.isArray(slots)) return false;
        const unlocked = slots.filter(s => s && s.unlocked);
        const occupiedCount = unlocked.filter(s => toNum(s.dishId) > 0).length;
        const emptyCount = unlocked.filter(s => toNum(s.dishId) <= 0).length;
        return occupiedCount < limit && emptyCount > 0;
    };

    const mainNeeds = checkNeedsFill(analysis.dishSlots.main, restockCfg.mainSlotLimit);
    const sideNeeds = checkNeedsFill(analysis.dishSlots.side, restockCfg.sideSlotLimit);
    if (!mainNeeds && !sideNeeds) return 0;

    let recipeOverview;
    try {
        recipeOverview = await api.getAllRecipeProgress();
    } catch (err) {
        if (!isTransientNetworkError(err)) {
            logWarn('餐厅', `查询菜谱以自动上菜失败: ${err.message}`);
        }
        return 0;
    }

    const assignments = selectDishesForEmptySlots(analysis.dishSlots, recipeOverview, restockCfg);
    if (!assignments.length) return 0;

    let filled = 0;
    for (const task of assignments) {
        try {
            const reply = await api.replaceDish(task.slotId, task.dishId);
            filled += 1;
            const updatedSlot = reply && reply.slot;
            const targetList = task.slotType === 2 ? analysis.dishSlots.side : analysis.dishSlots.main;
            const slotObj = Array.isArray(targetList)
                ? targetList.find(s => toNum(s.slotId) === task.slotId)
                : null;
            if (slotObj) {
                slotObj.dishId = toNum(updatedSlot && updatedSlot.dish_id) || task.dishId;
                slotObj.dishName = getDishName(slotObj.dishId);
                slotObj.remaining = updatedSlot && updatedSlot.remaining !== undefined
                    ? toNum(updatedSlot.remaining)
                    : 0;
                slotObj.capacity = toNum(updatedSlot && updatedSlot.capacity) || slotObj.capacity || 300;
                slotObj.ratio = slotObj.capacity > 0 ? Number((slotObj.remaining / slotObj.capacity).toFixed(3)) : 0;
                slotObj.soldOut = slotObj.unlocked && slotObj.dishId > 0 && slotObj.remaining <= 0;
                slotObj.lowStock = slotObj.unlocked && slotObj.dishId > 0 && slotObj.capacity > 0 && slotObj.ratio <= 0.25;
                if (Array.isArray(analysis.dishSlots.restockNeededSlots)
                    && !analysis.dishSlots.restockNeededSlots.some(s => toNum(s.slotId) === task.slotId)) {
                    analysis.dishSlots.restockNeededSlots.push(slotObj);
                    analysis.dishSlots.restockNeededCount = analysis.dishSlots.restockNeededSlots.length;
                }
            }
            logRestaurant(`空槽自动上菜：${task.slotTypeLabel} #${task.slotId} 上架「${task.dishName}」(Lv.${task.unlockLevel})`, {
                event: '餐厅自动上菜', slotId: task.slotId, dishId: task.dishId, unlockLevel: task.unlockLevel,
            });
            noteEvent('info', `餐厅${task.slotTypeLabel}自动上架 ${task.dishName}`);
        } catch (err) {
            if (!isTransientNetworkError(err)) {
                logWarn('餐厅', `空槽 #${task.slotId} 自动上架「${task.dishName}」失败: ${err.message}`);
            }
        }
    }
    return filled;
}

async function performRestock(analysis, options = {}) {
    if (!analysis || !analysis.dishSlots) return 0;
    const now = Date.now();
    if (!options.force && now < restockNoCoinUntilMs) return 0;
    const restockCfg = options.restockConfig
        || (typeof getRestaurantRestockConfig === 'function' ? getRestaurantRestockConfig() : null);
    if (!options.force) {
        const gate = canRunAutoRestockNow(restockCfg, lastRestockAtMs, now);
        if (!gate.allowed) return 0;
    }

    const plan = planRestockSlots(analysis.dishSlots, restockCfg, { force: !!options.force });
    if (!plan.items.length) return 0;

    try {
        if (plan.useAll) {
            const reply = await api.restockDish({ all: true });
            lastRestockAtMs = Date.now();
            const slots = Array.isArray(reply && reply.slots) ? reply.slots : [];
            const costCoin = (Array.isArray(reply && reply.costs) ? reply.costs : [])
                .reduce((sum, item) => sum + toNum(item && item.count), 0);
            const count = slots.length || plan.items.length;
            logRestaurant(`一键补菜完成（${count} 个菜槽${costCoin > 0 ? `，消耗 ${costCoin}` : ''}）`, {
                event: '餐厅补菜', count, costCoin,
            });
            noteEvent('info', `餐厅一键补菜 ${count} 个菜槽`);
            return count;
        }

        let restockedCount = 0;
        let totalPortions = 0;
        let totalCostCoin = 0;
        for (const item of plan.items) {
            const reply = await api.restockDish({
                slot: { slotId: item.slotId, dishId: item.dishId, count: item.count },
            });
            restockedCount += 1;
            totalPortions += item.count;
            totalCostCoin += (Array.isArray(reply && reply.costs) ? reply.costs : [])
                .reduce((sum, c) => sum + toNum(c && c.count), 0);
        }
        if (restockedCount > 0) {
            lastRestockAtMs = Date.now();
            logRestaurant(`按策略补菜完成（${restockedCount} 个菜槽，共补 ${totalPortions} 份${totalCostCoin > 0 ? `，消耗 ${totalCostCoin}` : ''}）`, {
                event: '餐厅补菜', count: restockedCount, totalPortions, costCoin: totalCostCoin,
            });
            noteEvent('info', `餐厅补菜 ${restockedCount} 个菜槽（共 ${totalPortions} 份）`);
        }
        return restockedCount;
    } catch (err) {
        const code = extractServerErrorCode(err);
        if (code === api.RESTAURANT_ERROR_CODES.INSUFFICIENT_BALANCE || /不足/.test(String(err.message || ''))) {
            restockNoCoinUntilMs = Date.now() + RESTOCK_NO_COIN_COOLDOWN_MS;
            logRestaurant(`餐厅补菜跳过（餐厅币不足，30 分钟内不重试）：${err.message}`, { event: '餐厅补菜跳过' });
            return 0;
        }
        if (!isTransientNetworkError(err)) {
            logWarn('餐厅', `补菜失败: ${err.message}`);
        }
        return 0;
    }
}

function sleepMs(ms) {
    if (ms <= 0) return Promise.resolve();
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * 菜谱自动免费试配算法：
 *   - 读取官方 RSTRestaurantDish 中的 ingredientCount (k=2..4) 与 candidateIngredients (10选k)。
 *   - 每次调用 TrialRecipe(dishId, batch) 免费提交 k 个食材，根据回包 slots[i].match
 *     锁定已命中食材并永久排除未命中食材，最多 3~5 轮必然 100% 试配成功。
 */
async function autoTrialRecipe(dishId, options = {}) {
    const id = toNum(dishId);
    const meta = getDishMeta(id);
    if (!meta || !meta.ingredientCount || !Array.isArray(meta.candidateIngredients) || meta.candidateIngredients.length < meta.ingredientCount) {
        throw new Error(`菜谱 ${getDishName(id)} 缺少试配候选食材配置，请手工试配或点击揭示配方`);
    }

    const needCount = meta.ingredientCount;
    const pool = [...meta.candidateIngredients];
    const matchedSet = new Set(
        (Array.isArray(options.knownIngredientIds) ? options.knownIngredientIds : [])
            .map(toNum)
            .filter(x => x > 0 && pool.includes(x)),
    );
    const eliminatedSet = new Set();
    const delayMs = options.delayMs === undefined ? 120 : Number(options.delayMs) || 0;
    const maxAttempts = Math.min(10, Math.ceil(pool.length / Math.max(1, needCount)) + 3);

    let attempts = 0;
    for (let round = 0; round < maxAttempts; round++) {
        const batch = [...matchedSet].slice(0, needCount);
        for (const cand of pool) {
            if (batch.length >= needCount) break;
            if (!matchedSet.has(cand) && !eliminatedSet.has(cand)) {
                batch.push(cand);
            }
        }
        if (batch.length < needCount) {
            throw new Error(`菜谱 ${getDishName(id)} 候选食材已耗尽仍未匹配成功`);
        }

        if (attempts > 0 && delayMs > 0) {
            await sleepMs(delayMs);
        }
        attempts += 1;
        const reply = await api.trialRecipe(id, batch);

        if (reply && reply.matched) {
            const matchedIds = [...batch];
            logRestaurant(`菜谱 ${getDishName(id)} 试配成功（第 ${attempts} 次，配方：${matchedIds.map(getIngredientName).join(' + ')}）`, {
                event: '餐厅试配成功', dishId: id, attempts,
            });
            return { matched: true, attempts, ingredientIds: matchedIds, reply };
        }

        // 记录命中与排除项；若服务端在 trial_progress 里也给了已知食材则一并吸收
        const slots = Array.isArray(reply && reply.slots) ? reply.slots : [];
        let learnedSomething = false;
        for (const slot of slots) {
            const ingId = toNum(slot && slot.ingredient_id);
            if (ingId <= 0) continue;
            if (slot.match) {
                if (!matchedSet.has(ingId)) {
                    matchedSet.add(ingId);
                    learnedSomething = true;
                }
            } else if (!eliminatedSet.has(ingId)) {
                eliminatedSet.add(ingId);
                learnedSomething = true;
            }
        }
        const tpIds = Array.isArray(reply && reply.trial_progress && reply.trial_progress.ingredient_ids)
            ? reply.trial_progress.ingredient_ids.map(toNum)
            : [];
        for (const knownId of tpIds) {
            if (knownId > 0 && pool.includes(knownId) && !matchedSet.has(knownId)) {
                matchedSet.add(knownId);
                learnedSomething = true;
            }
        }

        // 若服务端未返回逐槽 match 标记则把本轮非已知项排除，避免死循环
        if (!learnedSomething) {
            for (const ingId of batch) {
                if (!matchedSet.has(ingId)) eliminatedSet.add(ingId);
            }
        }
    }

    throw new Error(`菜谱 ${getDishName(id)} 自动试配超过上限（${attempts} 次）仍未匹配`);
}

/**
 * 发起菜谱研发：若服务端返回 code=1054208（请先试配成功），自动完成免费试配后再发起研发。
 */
async function researchRecipeWithAutoTrial(dishId, options = {}) {
    const id = toNum(dishId);
    const dishName = getDishName(id);
    try {
        const reply = await api.researchRecipe(id);
        return {
            dishId: id,
            dishName,
            autoTrialed: false,
            trialAttempts: 0,
            recipe: reply && reply.recipe,
            costs: (reply && reply.costs) || [],
        };
    } catch (err) {
        if (extractServerErrorCode(err) !== api.RESTAURANT_ERROR_CODES.RECIPE_TRIAL_REQUIRED) {
            throw err;
        }
        // 需要先试配：执行免费自动试配，成功后立即再次发起研发
        let trialRes;
        try {
            trialRes = await autoTrialRecipe(id, {
                knownIngredientIds: options.knownIngredientIds,
                delayMs: options.delayMs,
            });
        } catch (trialErr) {
            if (!trialErr.code) trialErr.code = api.RESTAURANT_ERROR_CODES.RECIPE_TRIAL_REQUIRED;
            throw trialErr;
        }
        const reply = await api.researchRecipe(id);
        return {
            dishId: id,
            dishName,
            autoTrialed: true,
            trialAttempts: trialRes.attempts,
            matchedIngredients: trialRes.ingredientIds.map(x => ({ id: x, name: getIngredientName(x) })),
            recipe: reply && reply.recipe,
            costs: (reply && reply.costs) || [],
        };
    }
}

async function performRecipeResearch(options = {}) {
    const now = Date.now();
    if (!options.force && now - lastResearchCheckAtMs < RESEARCH_CHECK_COOLDOWN_MS) return 0;
    lastResearchCheckAtMs = now;

    let overview;
    try {
        overview = await api.getAllRecipeProgress();
    } catch (err) {
        if (!isTransientNetworkError(err)) {
            logWarn('餐厅', `读取菜谱研发进度失败: ${err.message}`);
        }
        return 0;
    }

    const recipes = overview && overview.recipes && typeof overview.recipes === 'object'
        ? Object.values(overview.recipes)
        : [];

    // 1. 清理研发完成未确认弹窗
    for (const r of recipes) {
        const dishId = toNum(r && r.dish_id);
        if (dishId > 0 && r.research_progress && r.research_progress.popup_unshown === true) {
            try {
                await api.markResearchPopupViewed(dishId);
            } catch { /* ignore */ }
        }
    }

    // 2. 已有正在研发中的菜谱时不再重复触发
    const isBusy = recipes.some(r => toNum(r && r.recipe_state) === api.RECIPE_STATE.RESEARCHING);
    if (isBusy) return 0;

    // 3. 挑出可研发的菜谱（state === 1），自动处理需试配（1054208）并研发
    const researchable = recipes
        .filter(r => toNum(r && r.recipe_state) === api.RECIPE_STATE.RESEARCHABLE && toNum(r && r.dish_id) > 0)
        .sort((a, b) => toNum(a.dish_id) - toNum(b.dish_id));

    for (const rec of researchable) {
        const dishId = toNum(rec.dish_id);
        const knownIds = Array.isArray(rec.trial_progress && rec.trial_progress.ingredient_ids)
            ? rec.trial_progress.ingredient_ids.map(toNum)
            : [];
        try {
            const res = await researchRecipeWithAutoTrial(dishId, {
                knownIngredientIds: knownIds,
                delayMs: options.delayMs,
            });
            logRestaurant(
                `开始研发菜谱 ${res.dishName}(#${dishId})${res.autoTrialed ? `（已自动试配 ${res.trialAttempts} 次）` : ''}`,
                { event: '餐厅研发', dishId },
            );
            noteEvent('info', `餐厅开始研发菜谱 ${res.dishName}`);
            return 1;
        } catch (err) {
            const code = extractServerErrorCode(err);
            if (code === api.RESTAURANT_ERROR_CODES.RECIPE_TRIAL_REQUIRED) {
                continue;
            }
            if (code === api.RESTAURANT_ERROR_CODES.RECIPE_RESEARCH_BUSY
                || code === api.RESTAURANT_ERROR_CODES.INSUFFICIENT_BALANCE) {
                return 0;
            }
            if (!isTransientNetworkError(err)) {
                logWarn('餐厅', `菜谱 ${getDishName(dishId)}(#${dishId}) 研发失败: ${err.message}`);
            }
            return 0;
        }
    }
    return 0;
}

async function performTrustChecks(analysis) {
    const checks = (analysis && Array.isArray(analysis.pendingTrustChecks))
        ? analysis.pendingTrustChecks
        : [];
    if (!checks.length) return 0;

    let handled = 0;
    for (const item of checks) {
        try {
            if (item.nextAction === api.TRUST_CHECK_ACTION.DECIDE) {
                await api.trustCheckDecide(item.employmentId, item.checkId, api.TRUST_CHECK_RECEIVER_OPTION.TRUST);
                handled += 1;
            } else if (item.nextAction === api.TRUST_CHECK_ACTION.VIEW_RESULT) {
                await api.trustCheckMarkViewed(item.employmentId, item.checkId);
                handled += 1;
            }
        } catch (err) {
            if (!isTransientErrorOrExpected(err)) {
                logWarn('餐厅', `处理信任抽检 #${item.checkId} 失败: ${err.message}`);
            }
        }
    }
    if (handled > 0) {
        logRestaurant(`已处理信任抽检 ${handled} 项`, { event: '餐厅抽检', count: handled });
    }
    return handled;
}

function isTransientErrorOrExpected(err) {
    return isTransientNetworkError(err) || extractServerErrorCode(err) === api.RESTAURANT_ERROR_CODES.STAFF_NOT_UNLOCKED;
}

async function performStudyAndLearners(options = {}) {
    const auto = getAutomation() || {};
    const wantRecall = options.force || auto.restaurant_study_recall !== false;
    const wantEvict = options.forceEvict === true || !!auto.restaurant_evict_learner;
    const now = Date.now();
    if (!options.force) {
        if (now < studyLockedUntilMs) return { recalled: 0, evicted: 0, activeStudyCount: 0 };
        if (now - lastStudyCheckAtMs < STUDY_CHECK_COOLDOWN_MS) {
            return { recalled: 0, evicted: 0, activeStudyCount: 0 };
        }
    }
    lastStudyCheckAtMs = now;

    let recalled = 0;
    let evicted = 0;
    let activeStudyCount = 0;

    // 1. 学艺学满自动召回
    if (wantRecall) {
        try {
            const dispReply = await api.getStudyDispatches();
            const records = Array.isArray(dispReply && dispReply.records) ? dispReply.records : [];
            for (const rec of records) {
                const state = toNum(rec.state);
                if (state !== api.STUDY_STATE.LEARNING && state !== api.STUDY_STATE.DONE) continue;
                activeStudyCount += 1;
                const dispatchId = toNum(rec.dispatch_id);
                const tuitionCount = toNum(rec.tuition && rec.tuition.count);
                // 被房主驱逐开出学费账单时绝不自动扣费，留给用户手动确认交学费
                if (tuitionCount > 0) continue;
                const learnedSec = toNum(rec.learned_sec);
                const planStudySec = toNum(rec.plan_study_sec);
                const startAt = toNum(rec.start_at);
                const startAtMs = startAt > 0 && startAt < 100_000_000_000 ? startAt * 1000 : startAt;
                const recallReadyAt = toNum(rec.recall_ready_at);
                const recallReadyMs = recallReadyAt > 0 && recallReadyAt < 100_000_000_000 ? recallReadyAt * 1000 : recallReadyAt;
                const studyFinished = state === api.STUDY_STATE.DONE
                    || (planStudySec > 0 && learnedSec >= planStudySec)
                    || (startAtMs > 0 && planStudySec > 0 && now >= startAtMs + planStudySec * 1000);
                const canAutoRecall = dispatchId > 0
                    && studyFinished
                    && (state === api.STUDY_STATE.DONE || recallReadyMs === 0 || recallReadyMs <= now);
                if (canAutoRecall) {
                    try {
                        await api.recallStudy(dispatchId);
                        recalled += 1;
                        activeStudyCount = Math.max(0, activeStudyCount - 1);
                        logRestaurant(`${state === api.STUDY_STATE.DONE ? '学艺待结算' : '学艺已满'}，自动召回结算（派驻 #${dispatchId}，${getDishName(rec.dish_id)}）`, {
                            event: '餐厅学艺召回', dispatchId,
                        });
                    } catch (err) {
                        if (extractServerErrorCode(err) !== api.RESTAURANT_ERROR_CODES.STUDY_RECALL_EARLY
                            && !isTransientNetworkError(err)) {
                            logWarn('餐厅', `召回学艺 #${dispatchId} 失败: ${err.message}`);
                        }
                    }
                }
            }
        } catch (err) {
            if (extractServerErrorCode(err) === api.RESTAURANT_ERROR_CODES.STUDY_LOCKED) {
                studyLockedUntilMs = Date.now() + STUDY_LOCKED_COOLDOWN_MS;
                return { recalled: 0, evicted: 0, activeStudyCount: 0 };
            }
            if (!isTransientNetworkError(err)) {
                logWarn('餐厅', `查询学艺派驻失败: ${err.message}`);
            }
        }
    }

    // 2. 来访偷师者保护期结束后自动驱逐收学费
    if (wantEvict) {
        try {
            const hostReply = await api.getHostLearners();
            const learners = Array.isArray(hostReply && hostReply.learners) ? hostReply.learners : [];
            for (const entry of learners) {
                const lr = entry && entry.learner;
                const dispatchId = toNum(lr && lr.dispatch_id);
                const learnerGid = toNum(lr && lr.profile && lr.profile.gid);
                const protEnd = toNum(lr && lr.protection_end_at);
                const protEndMs = protEnd > 0 && protEnd < 100_000_000_000 ? protEnd * 1000 : protEnd;
                if (dispatchId <= 0 || learnerGid <= 0 || (protEndMs > 0 && protEndMs > now)) continue;
                try {
                    const preview = await api.previewEvictLearner(learnerGid, dispatchId);
                    if (toNum(preview && preview.protection_remain_sec) > 0) continue;
                    const token = String((preview && preview.preview_token) || '');
                    await api.evictLearner(learnerGid, dispatchId, token);
                    evicted += 1;
                    logRestaurant(`已驱逐偷师访客 ${(lr.profile && lr.profile.name) || learnerGid}`, {
                        event: '餐厅驱逐偷师', learnerGid, dispatchId,
                    });
                } catch (err) {
                    if (extractServerErrorCode(err) !== api.RESTAURANT_ERROR_CODES.STUDY_IN_PROTECTION
                        && !isTransientNetworkError(err)) {
                        logWarn('餐厅', `驱逐访客 ${learnerGid} 失败: ${err.message}`);
                    }
                }
            }
        } catch (err) {
            if (extractServerErrorCode(err) === api.RESTAURANT_ERROR_CODES.STUDY_LOCKED) {
                studyLockedUntilMs = Date.now() + STUDY_LOCKED_COOLDOWN_MS;
            } else if (!isTransientNetworkError(err)) {
                logWarn('餐厅', `查询来访学艺者失败: ${err.message}`);
            }
        }
    }

    if (recalled > 0 || evicted > 0) {
        noteEvent('info', `餐厅学艺处理：召回 ${recalled}，驱逐 ${evicted}`);
    }
    return { recalled, evicted, activeStudyCount };
}

// ─── 主流程 ───

/**
 * 执行一轮餐厅第一阶段操作。
 * @param {'all'|'orders'|'clean'|'wage'|'benefit'|'share'|'task'} opType
 */
const AUTO_DECOR_COOLDOWN_MS = 30 * 60_000;
let lastAutoDecorAttemptAt = 0;

function extractCoinBalanceFromBag(bagReply) {
    const virtuals = Array.isArray(bagReply && bagReply.virtual_items) ? bagReply.virtual_items : [];
    for (const v of virtuals) {
        if (toNum(v && v.id) === RESTAURANT_COIN_ID) return Math.max(0, toNum(v.count));
    }
    const items = Array.isArray(bagReply && bagReply.item_bag && bagReply.item_bag.items)
        ? bagReply.item_bag.items
        : [];
    for (const it of items) {
        if (toNum(it && it.id) === RESTAURANT_COIN_ID) return Math.max(0, toNum(it.count));
    }
    return 0;
}

async function readRestaurantCoinBalance() {
    try {
        const bagReply = await api.getRestaurantBag(0);
        return extractCoinBalanceFromBag(bagReply);
    } catch {
        return 0;
    }
}

function mergeDecorPlanOptions(payload = {}) {
    const saved = typeof getRestaurantDecorConfig === 'function' ? getRestaurantDecorConfig() : {};
    const src = payload && typeof payload === 'object' ? payload : {};
    return {
        templateId: src.templateId !== undefined ? Number(src.templateId) : (saved.templateId || 2),
        targetDecorLevel: toNum(src.targetDecorLevel),
        targetScore: toNum(src.targetScore),
        maxCoinSpend: src.maxCoinSpend !== undefined ? Math.max(0, toNum(src.maxCoinSpend)) : Math.max(0, toNum(saved.maxCoinSpend)),
        reserveCoin: src.reserveCoin !== undefined ? Math.max(0, toNum(src.reserveCoin)) : Math.max(0, toNum(saved.reserveCoin)),
        buySkins: src.buySkins !== undefined ? src.buySkins !== false : saved.buySkins !== false,
        buyFurnitures: src.buyFurnitures !== undefined ? src.buyFurnitures !== false : saved.buyFurnitures !== false,
    };
}

async function previewSmartDecorPlan(payload = {}) {
    const options = mergeDecorPlanOptions(payload);
    const [restRes, invRes, rewRes, coinBalance] = await Promise.all([
        api.getRestaurant(),
        api.getBuildInventory(),
        api.getDecorLevelRewards().catch(() => null),
        readRestaurantCoinBalance(),
    ]);
    const restaurant = restRes && restRes.restaurant;
    if (!restaurant) throw new Error('尚未获取到餐厅数据');

    const plan = planRestaurantDecorUpgrade({
        restaurant,
        inventoryReply: invRes,
        rewardsReply: rewRes,
        availableCoin: coinBalance,
        options,
    });

    let serverPreview = null;
    let serverPreviewError = '';
    const previewBatch = (Array.isArray(plan.layoutChangeBatches) && plan.layoutChangeBatches[0])
        || plan.fullLayoutChange
        || plan.ownedLayoutChange;
    if (plan.summary.hasLayoutDelta && previewBatch) {
        try {
            const reply = await api.previewSaveLayout(plan.layoutId, previewBatch);
            const sp = (reply && reply.score_preview) || null;
            serverPreview = {
                verified: true,
                beforeTotal: sp ? toNum(sp.before_total) : plan.summary.currentScore,
                afterTotal: sp ? toNum(sp.after_total) : plan.summary.projectedScore,
                beforeBuildLevel: sp ? toNum(sp.before_build_level) : plan.summary.currentLevel,
                afterBuildLevel: sp ? toNum(sp.after_build_level) : plan.summary.currentLevel,
                costs: (Array.isArray(reply && reply.costs) ? reply.costs : []).map(c => ({
                    id: toNum(c && c.id),
                    count: toNum(c && c.count),
                })).filter(c => c.id > 0 && c.count > 0),
            };
        } catch (err) {
            serverPreviewError = err && err.message ? err.message : '官方服务端预演校验未通过';
        }
    }

    return {
        plan,
        options,
        serverPreview,
        serverPreviewError,
    };
}

/**
 * 切入餐厅全局场景（global_scene_id = 3）执行强依赖场景上下文的接口（如 ShopService.BuyGoods
 * 购买 shop_id=9/10 餐厅家具与皮肤，避免农场场景 1 下触发 code=1004008 ShopSceneNotMatch），
 * 执行结束后自动切回原场景。
 */
async function inRestaurantScene(run) {
    const runDirectly = () => run();
    const state = typeof getUserState === 'function' ? (getUserState() || {}) : {};
    const socket = typeof getWs === 'function' ? getWs() : null;
    const previous = Number(state.globalSceneId) || 1;
    if (!socket || typeof loginGameScene !== 'function' || previous === api.RESTAURANT_SCENE_ID) {
        return runDirectly();
    }

    return runExclusiveAutomationTask('restaurant.scene', async () => {
        const curState = typeof getUserState === 'function' ? (getUserState() || {}) : {};
        const curSocket = typeof getWs === 'function' ? getWs() : null;
        const prevScene = Number(curState.globalSceneId) || 1;
        const shouldEnter = !!curSocket && prevScene !== api.RESTAURANT_SCENE_ID;
        let entered = false;
        try {
            if (shouldEnter) {
                try {
                    await loginGameScene(api.RESTAURANT_SCENE_ID);
                    entered = true;
                } catch (err) {
                    const code = extractServerErrorCode(err);
                    if (code === api.RESTAURANT_ERROR_CODES.SCENE_LOCKED || /还未解锁/.test(String(err && err.message))) {
                        logWarn('餐厅', `切入餐厅场景失败（${err.message}），尝试直连执行`);
                    } else {
                        throw err;
                    }
                }
            }
            return await run();
        } finally {
            if (entered && typeof getWs === 'function' && getWs() === curSocket) {
                try {
                    await loginGameScene(prevScene);
                } catch (err) {
                    logWarn('餐厅', `餐厅操作结束后恢复原场景 ${prevScene} 失败：${err.message}`);
                    if (typeof invalidateGameScene === 'function') {
                        invalidateGameScene('餐厅操作结束后场景恢复未确认，需要重新登录');
                    }
                }
            }
        }
    });
}

async function applySmartDecorPlan(payload = {}, { auto = false } = {}) {
    const options = mergeDecorPlanOptions(payload);
    const [restRes, invRes, rewRes, coinBalance] = await Promise.all([
        api.getRestaurant(),
        api.getBuildInventory(),
        api.getDecorLevelRewards().catch(() => null),
        readRestaurantCoinBalance(),
    ]);
    const restaurant = restRes && restRes.restaurant;
    if (!restaurant) throw new Error('尚未获取到餐厅数据');

    const plan = planRestaurantDecorUpgrade({
        restaurant,
        inventoryReply: invRes,
        rewardsReply: rewRes,
        availableCoin: coinBalance,
        options,
    });

    if (!plan.summary.canApply) {
        return {
            applied: false,
            reason: '当前布局与装扮已达最优或无可变更项',
            plan,
        };
    }

    // 自动模式下仅当“可达到下一升档目标”或“有免费库存家具可摆上”时才出手，避免零散乱买
    if (auto && !plan.summary.targetReached && plan.summary.addedFromInventoryCount <= 0) {
        return {
            applied: false,
            reason: '当前可用美食金币尚不足以达成下一升档目标，暂不自动采购',
            plan,
        };
    }

    // 官方餐厅家具与皮肤商店（shop_id=9/10）统一通过 PreviewSaveLayout + SaveLayout 原子扣费购买并生效
    const batches = Array.isArray(plan.layoutChangeBatches) && plan.layoutChangeBatches.length > 0
        ? plan.layoutChangeBatches
        : (plan.summary.hasLayoutDelta ? [plan.fullLayoutChange || plan.ownedLayoutChange] : []);

    let layoutSaved = false;
    let totalCoinSpent = 0;
    let saveError = '';
    const buyErrors = [];

    for (let i = 0; i < batches.length; i += 1) {
        const batch = batches[i];
        try {
            const prevReply = await api.previewSaveLayout(plan.layoutId, batch);
            const saveReply = await api.saveLayout(plan.layoutId, batch);
            layoutSaved = true;
            const rawCosts = Array.isArray(saveReply && saveReply.costs) && saveReply.costs.length > 0
                ? saveReply.costs
                : (Array.isArray(prevReply && prevReply.costs) ? prevReply.costs : []);
            const batchCoin = rawCosts
                .filter(c => toNum(c && c.id) === RESTAURANT_COIN_ID)
                .reduce((sum, c) => sum + toNum(c && c.count), 0);
            totalCoinSpent += batchCoin;
        } catch (err) {
            const msg = err && err.message ? err.message : '保存布局失败';
            saveError = batches.length > 1 ? `第 ${i + 1} 批保存失败：${msg}` : msg;
            logWarn('餐厅', `保存餐厅升档布局失败: ${saveError}`);
            break;
        }
    }

    const boughtCount = layoutSaved ? (plan.summary.buyCount || 0) : 0;
    if (layoutSaved && totalCoinSpent === 0 && plan.budget.totalCoinCost > 0) {
        totalCoinSpent = plan.budget.totalCoinCost;
    }

    // 刷新最新装扮分回报结果
    const afterRestRes = layoutSaved
        ? await api.getRestaurant().catch(() => null)
        : null;
    const afterScoreObj = (afterRestRes && afterRestRes.restaurant && afterRestRes.restaurant.score) || {};
    const afterScore = toNum(afterScoreObj.total_score) || (layoutSaved ? plan.summary.projectedScore : plan.summary.currentScore);
    const afterDecorLevel = toNum(afterScoreObj.decor_level) || plan.summary.currentLevel;

    const applied = layoutSaved;
    const failReason = !applied
        ? (saveError ? `应用失败：${saveError}` : '当前无需调整布局或未发生变更')
        : '';

    const summaryParts = [
        `${auto ? '自动' : '手动'}按「${plan.template.name}」应用升档布局：`,
        `采购 ${boughtCount} 件（消耗 ${totalCoinSpent} 美食金币），`,
        `新增摆放 ${plan.summary.addedFromInventoryCount} 件、重排 ${plan.summary.movedCount} 件，`,
        `装扮分 ${plan.summary.currentScore} → ${afterScore}（Lv.${afterDecorLevel}）`,
    ];
    if (saveError) summaryParts.push(`；布局保存失败：${saveError}`);
    const summaryText = summaryParts.join('');
    logRestaurant(summaryText, {
        event: '餐厅升档布局',
        templateId: plan.template.id,
        boughtCount,
        totalCoinSpent,
        layoutSaved,
        buyErrors,
        saveError,
    });

    return {
        applied,
        reason: failReason,
        boughtCount,
        totalCoinSpent,
        layoutSaved,
        buyErrors,
        saveError,
        templateId: plan.template.id,
        templateName: plan.template.name,
        beforeScore: plan.summary.currentScore,
        afterScore,
        beforeDecorLevel: plan.summary.currentLevel,
        afterDecorLevel,
        addedFromInventoryCount: plan.summary.addedFromInventoryCount,
        movedCount: plan.summary.movedCount,
    };
}

async function performAutoDecorUpgrade(analysis, { force = false } = {}) {
    const now = Date.now();
    if (!force && now - lastAutoDecorAttemptAt < AUTO_DECOR_COOLDOWN_MS) return 0;
    const curScore = toNum(analysis && analysis.score && analysis.score.totalScore);
    const nextScore = toNum(analysis && analysis.score && analysis.score.nextDecorLevelScore);
    if (!force && (nextScore <= 0 || curScore >= nextScore)) return 0;

    lastAutoDecorAttemptAt = now;
    try {
        const res = await applySmartDecorPlan({}, { auto: !force });
        return res && res.applied ? 1 : 0;
    } catch (err) {
        if (!isTransientNetworkError(err)) {
            logWarn('餐厅', `自动升档布局失败: ${err.message}`);
        }
        return 0;
    }
}

async function runRestaurantOperation(opType = 'all', options = {}) {
    const nowMs = Date.now();
    if (!options.force && opType === 'all' && nowMs < notReadyUntilMs) {
        return { hadWork: false, actions: [], analysis: null, skipped: 'backoff' };
    }

    let reply;
    try {
        reply = await api.getRestaurant();
    } catch (err) {
        if (isRestaurantUnavailableError(err)) {
            notReadyUntilMs = nowMs + NOT_READY_BACKOFF_MS;
            if (nowMs - lastNotReadyLogAtMs >= NOT_READY_BACKOFF_MS) {
                lastNotReadyLogAtMs = nowMs;
                logRestaurant(`餐厅暂未解锁或未创建（60 分钟后再查）：${err.message}`);
            }
            return { hadWork: false, actions: [], analysis: null, unavailable: true };
        }
        throw err;
    }

    const restaurant = reply && reply.restaurant;
    const restockCfg = typeof getRestaurantRestockConfig === 'function' ? getRestaurantRestockConfig() : null;
    const analysis = analyzeRestaurant(restaurant, { restockConfig: restockCfg }, nowMs);
    if (!analysis.created) {
        notReadyUntilMs = nowMs + NOT_READY_BACKOFF_MS;
        if (nowMs - lastNotReadyLogAtMs >= NOT_READY_BACKOFF_MS) {
            lastNotReadyLogAtMs = nowMs;
            logRestaurant('账号尚未开通餐厅（60 分钟后再查）');
        }
        return { hadWork: false, actions: [], analysis, unavailable: true };
    }

    notReadyUntilMs = 0;
    lastNextCheckoutAtMs = analysis.nextCheckoutAtMs;

    const auto = getAutomation() || {};
    const want = (name, switchKey, defaultOn = true) => (opType === 'all'
        ? (defaultOn ? auto[switchKey] !== false : auto[switchKey] === true)
        : opType === name);
    const actions = [];

    if (want('orders', 'restaurant_orders') && analysis.readyOrderIds.length > 0) {
        try {
            const n = await performCheckoutOrders(analysis);
            if (n > 0) actions.push('checkout_orders');
        } catch (err) {
            if (!isTransientNetworkError(err)) {
                logWarn('餐厅', `订单结算失败: ${err.message}`);
            }
        }
    }

    if (want('clean', 'restaurant_clean') && (analysis.trashIds.length > 0 || analysis.socialItemIds.length > 0)) {
        const n = await performClean(analysis);
        if (n > 0) actions.push('clean');
    }

    if (opType === 'all' && restockCfg && restockCfg.autoFillEmptySlots === true) {
        const filled = await performAutoFillEmptySlots(analysis, { restockConfig: restockCfg });
        if (filled > 0) actions.push('auto_fill_slots');
    }

    if (want('restock', 'restaurant_restock', false)) {
        const n = await performRestock(analysis, {
            force: !!options.force || opType === 'restock',
            restockConfig: restockCfg,
        });
        if (n > 0) actions.push('restock');
    }

    if (want('research', 'restaurant_research', false)) {
        const n = await performRecipeResearch({ force: !!options.force || opType === 'research' });
        if (n > 0) actions.push('recipe_research');
    }

    if (want('decor', 'restaurant_auto_decor', false)) {
        const n = await performAutoDecorUpgrade(analysis, { force: !!options.force || opType === 'decor' });
        if (n > 0) actions.push('auto_decor');
    }

    if (want('trust_check', 'restaurant_trust_check', true) && analysis.pendingTrustChecks.length > 0) {
        const n = await performTrustChecks(analysis);
        if (n > 0) actions.push('trust_check');
    }

    if (want('wage', 'restaurant_wage')) {
        const n = await performClaimWagesAndRewards({ force: !!options.force || opType === 'wage' });
        if (n > 0) actions.push('claim_wage');
    }

    let activeStudyCount = 0;
    if (opType === 'all' || opType === 'study' || opType === 'evict') {
        const studyRes = await performStudyAndLearners({
            force: !!options.force || opType === 'study' || opType === 'evict',
            forceEvict: opType === 'evict',
        });
        activeStudyCount = studyRes.activeStudyCount;
        if (studyRes.recalled > 0) actions.push('study_recall');
        if (studyRes.evicted > 0) actions.push('evict_learner');
    }

    if (want('benefit', 'restaurant_daily_benefit')) {
        const n = await runDailyBenefit({ force: !!options.force || opType === 'benefit' });
        if (n > 0) actions.push('daily_benefit');
    }

    if (want('share', 'restaurant_share')) {
        const n = await runDailyShare({ force: !!options.force || opType === 'share' });
        if (n > 0) actions.push('daily_share');
    }

    if (want('task', 'restaurant_task')) {
        const n = await performClaimTasks({ force: !!options.force || opType === 'task' });
        if (n > 0) actions.push('claim_tasks');
    }

    if (opType === 'all' || opType === 'activities') {
        const actRes = await runRestaurantActivitiesAutomation({
            force: !!options.force || opType === 'activities',
        });
        if (actRes.signin > 0) actions.push('activity_signin');
        if (actRes.boomPlan > 0) actions.push('activity_boom_plan');
        if (actRes.reunion > 0) actions.push('activity_reunion');
        if (actRes.newbieRedpack > 0) actions.push('activity_newbie_redpack');
    }

    if (opType === 'all' || opType === 'visit') {
        const visitRes = await checkFriendRestaurants({
            force: !!options.force || opType === 'visit',
            activeStudyCount,
        });
        if (visitRes.cleaned > 0) actions.push('friend_clean');
        if (visitRes.mooched > 0) actions.push('friend_mooch');
        if (visitRes.studied > 0) actions.push('study_dispatch');
    }

    if (isFirstRestaurantCheck) {
        isFirstRestaurantCheck = false;
        logRestaurant(
            `餐厅就绪：${analysis.profile.name} Lv.${analysis.profile.level}，`
            + `在售库存 ${analysis.dishSlots.totalRemaining}/${analysis.dishSlots.totalCapacity}，${analysis.label}`
        );
    } else if (actions.length) {
        logRestaurant(`本轮操作：${actions.join(' → ')}`, { event: '餐厅轮次', actions });
    }

    return {
        hadWork: actions.length > 0,
        actions,
        analysis,
        label: analysis.label,
    };
}

/** 调度器入口 */
async function checkRestaurant(options = {}) {
    const userState = getUserState();
    if (isCheckingRestaurant || !userState.gid || !isConnected()) return false;
    if (!isAutomationOn('restaurant')) return false;

    isCheckingRestaurant = true;
    try {
        const result = await runRestaurantOperation(options.opType || 'all', options);
        return !!(result && result.hadWork);
    } catch (err) {
        if (!isTransientNetworkError(err)) {
            logWarn('餐厅', `巡查失败: ${err.message}`);
        }
        return false;
    } finally {
        isCheckingRestaurant = false;
    }
}

/** 只读面板完整快照 */
async function getRestaurantPanelData() {
    let restaurantReply;
    try {
        restaurantReply = await api.getRestaurant();
    } catch (err) {
        if (isRestaurantUnavailableError(err)) {
            return buildPanelView(null, getRestaurantDailyState(), { error: '当前账号暂未解锁或尚未创建餐厅' });
        }
        throw err;
    }

    const restaurant = restaurantReply && restaurantReply.restaurant;
    const baseAnalysis = analyzeRestaurant(restaurant, {}, Date.now());
    if (!baseAnalysis.created) {
        return buildPanelView(baseAnalysis, getRestaurantDailyState());
    }

    // 并行读取补充信息（单项接口受限时容错降级，不阻断主面板）
    const [employRes, recordsRes, recipeRes, taskRes, dispatchesRes, learnersRes, bagRes] = await Promise.allSettled([
        api.getEmployOverview(),
        api.getEmploymentRecords(),
        api.getAllRecipeProgress(),
        api.getRestaurantTasks(),
        api.getStudyDispatches(),
        api.getHostLearners(),
        api.getRestaurantBag(0),
    ]);

    const restockCfg = typeof getRestaurantRestockConfig === 'function' ? getRestaurantRestockConfig() : null;
    const analysis = analyzeRestaurant(restaurant, {
        basic: getUserState(),
        restockConfig: restockCfg,
        employOverview: employRes.status === 'fulfilled' ? employRes.value : null,
        employmentRecords: recordsRes.status === 'fulfilled' ? recordsRes.value : null,
        recipeOverview: recipeRes.status === 'fulfilled' ? recipeRes.value : null,
        taskReply: taskRes.status === 'fulfilled' ? taskRes.value : null,
        studyDispatches: dispatchesRes.status === 'fulfilled' ? dispatchesRes.value : null,
        hostLearners: learnersRes.status === 'fulfilled' ? learnersRes.value : null,
    }, Date.now());

    const coin = bagRes.status === 'fulfilled' ? extractCoinBalanceFromBag(bagRes.value) : null;
    return buildPanelView(analysis, getRestaurantDailyState(), { coin });
}

/** 餐厅子面板按需查询（活动 / 任务 / 仓库 / 菜谱 / 工作 / 装修） */
async function getRestaurantSubPanel(section, params = {}) {
    switch (section) {
        case 'activities':
            return fetchRestaurantActivitiesPanel();
        case 'tasks': {
            const reply = await api.getRestaurantTasks();
            return { ...summarizeTasks(reply), fetchedAt: Date.now() };
        }
        case 'bag': {
            const tabId = toNum(params.tabId);
            const [bagRes, tabsRes] = await Promise.allSettled([
                api.getRestaurantBag(tabId),
                api.getRestaurantBagTabs(),
            ]);
            const bagReply = bagRes.status === 'fulfilled' ? bagRes.value : null;
            const tabsReply = tabsRes.status === 'fulfilled' ? tabsRes.value : null;
            if (!bagReply && bagRes.status === 'rejected') throw bagRes.reason;
            return buildBagView(bagReply, tabsReply);
        }
        case 'recipes': {
            const [recipeRes, restRes] = await Promise.allSettled([
                api.getAllRecipeProgress(),
                api.getRestaurant(),
            ]);
            if (recipeRes.status === 'rejected') throw recipeRes.reason;
            const restaurant = restRes.status === 'fulfilled' ? (restRes.value && restRes.value.restaurant) : null;
            const analyzed = restaurant ? analyzeRestaurant(restaurant, {}, Date.now()) : null;
            return buildRecipesView(recipeRes.value, analyzed ? analyzed.dishSlots : null, Date.now());
        }
        case 'staff': {
            const [employRes, recordsRes, candRes] = await Promise.allSettled([
                api.getEmployOverview(),
                api.getEmploymentRecords(),
                api.getStaffCandidates(),
            ]);
            if (employRes.status === 'rejected') throw employRes.reason;
            return buildStaffView(
                employRes.value,
                recordsRes.status === 'fulfilled' ? recordsRes.value : null,
                candRes.status === 'fulfilled' ? candRes.value : null,
            );
        }
        case 'build': {
            const [restRes, layoutRes, invRes, rewRes] = await Promise.allSettled([
                api.getRestaurant(),
                api.getLayoutSet(),
                api.getBuildInventory(),
                api.getDecorLevelRewards(),
            ]);
            if (restRes.status === 'rejected') throw restRes.reason;
            const restaurant = restRes.value && restRes.value.restaurant;
            return buildDecorView(
                restaurant,
                layoutRes.status === 'fulfilled' ? layoutRes.value : null,
                invRes.status === 'fulfilled' ? invRes.value : null,
                rewRes.status === 'fulfilled' ? rewRes.value : null,
            );
        }
        case 'study': {
            const [dispRes, hostRes, friendsRes] = await Promise.allSettled([
                api.getStudyDispatches(),
                api.getHostLearners(),
                api.getRestaurantFriends(),
            ]);
            if (dispRes.status === 'rejected' && hostRes.status === 'rejected') {
                throw dispRes.reason;
            }
            const dispValue = dispRes.status === 'fulfilled' ? dispRes.value : null;
            const extraFriendNames = new Map();
            try {
                const storeMod = require('../models/store');
                const acctId = (getUserState() || {}).accountId;
                if (acctId && typeof storeMod.readFriendListCache === 'function') {
                    const cached = storeMod.readFriendListCache(acctId);
                    if (Array.isArray(cached)) {
                        for (const f of cached) {
                            const fgid = toNum(f && f.gid);
                            const fname = String((f && (f.remark || f.name || f.nick)) || '').trim();
                            if (fgid > 0 && fname) extraFriendNames.set(fgid, fname);
                        }
                    }
                }
            } catch { /* ignore */ }
            try {
                const { getRosterSnapshot } = require('./friend-api');
                const snap = typeof getRosterSnapshot === 'function' ? getRosterSnapshot() : null;
                if (snap && snap.names && typeof snap.names === 'object') {
                    for (const [gidStr, fname] of Object.entries(snap.names)) {
                        const fgid = toNum(gidStr);
                        const cleaned = String(fname || '').trim();
                        if (fgid > 0 && cleaned) extraFriendNames.set(fgid, cleaned);
                    }
                }
            } catch { /* ignore */ }
            try {
                const { getCachedFriendName } = require('./friend-activity');
                if (typeof getCachedFriendName === 'function') {
                    const recs = Array.isArray(dispValue && dispValue.records) ? dispValue.records : [];
                    for (const r of recs) {
                        const fgid = toNum(r && r.host_gid);
                        if (fgid > 0 && !extraFriendNames.has(fgid)) {
                            const fname = String(getCachedFriendName(fgid) || '').trim();
                            if (fname) extraFriendNames.set(fgid, fname);
                        }
                    }
                }
            } catch { /* ignore */ }
            return buildStudyView(
                dispValue,
                hostRes.status === 'fulfilled' ? hostRes.value : null,
                friendsRes.status === 'fulfilled' ? friendsRes.value : [],
                Date.now(),
                extraFriendNames,
            );
        }
        case 'mall': {
            const [giftRes, limitedRes] = await Promise.allSettled([
                api.getRestaurantMallList(api.RESTAURANT_MALL_SLOT_GIFT),
                api.getRestaurantMallList(api.RESTAURANT_MALL_SLOT_LIMITED),
            ]);
            if (giftRes.status === 'rejected' && limitedRes.status === 'rejected') {
                throw giftRes.reason;
            }
            return buildMallView(
                giftRes.status === 'fulfilled' ? giftRes.value : null,
                limitedRes.status === 'fulfilled' ? limitedRes.value : null,
            );
        }
        default:
            throw new Error(`未知的餐厅子面板: ${section}`);
    }
}

/** 餐厅子面板手动操作统一入口（凡消耗币/钻的操作均只由用户手动触发） */
async function doRestaurantSubAction(section, action, payload = {}) {
    switch (section) {
        case 'profile': {
            if (action === 'create') {
                const name = String(payload.name || '').trim();
                const cuisineId = toNum(payload.cuisineId) || 1;
                const characterId = toNum(payload.characterId) || 1;
                if (name.length < 2 || name.length > 7) throw new Error('餐厅名称需为 2~7 个字符');
                const reply = await api.createRestaurant(name, cuisineId, characterId);
                notReadyUntilMs = 0;
                logRestaurant(`成功开通餐厅「${name}」（${getCuisineName(cuisineId)}）`);
                return { restaurant: reply && reply.restaurant };
            }
            if (action === 'rename') {
                const name = String(payload.name || '').trim();
                if (name.length < 2 || name.length > 7) throw new Error('餐厅名称需为 2~7 个字符');
                const reply = await api.renameRestaurant(name);
                logRestaurant(`餐厅改名为「${name}」`);
                return { profile: reply && reply.profile };
            }
            if (action === 'set_character') {
                const characterId = toNum(payload.characterId);
                if (characterId <= 0) throw new Error('请选择有效的主角形象');
                const reply = await api.setRestaurantCharacter(characterId);
                logRestaurant(`切换餐厅主角形象为 #${characterId}`);
                return { characterId: toNum(reply && reply.character_id) || characterId };
            }
            throw new Error(`不支持的餐厅基础操作: ${action}`);
        }
        case 'activities': {
            if (action === 'claim_signin') {
                return claimOpeningSignin({ rewardId: toNum(payload.rewardId), force: true });
            }
            if (action === 'claim_boom_plan') {
                return claimBoomPlanRewards({ tierId: toNum(payload.tierId), force: true });
            }
            if (action === 'claim_reunion_all') {
                return claimReunionRewards({ mode: 'all', tierIds: payload.tierIds });
            }
            if (action === 'claim_reunion_self') {
                return claimReunionRewards({ mode: 'self' });
            }
            if (action === 'claim_newbie_redpack') {
                return claimNewbieRedpackRewards({ taskId: toNum(payload.taskId) });
            }
            if (action === 'claim_all') {
                return runRestaurantActivitiesAutomation({ force: true });
            }
            if (action === 'resolve_gift') {
                return resolveBoomPlanGift({ giftId: payload.giftId, accept: payload.accept !== false });
            }
            if (action === 'relations') {
                return getReunionRelationsAndReturnable();
            }
            throw new Error(`不支持的活动操作: ${action}`);
        }
        case 'tasks': {
            if (action === 'claim_all') {
                const count = await performClaimTasks({ force: true });
                return { claimed: count };
            }
            if (action === 'claim_task') {
                const taskId = toNum(payload.taskId);
                if (taskId <= 0) throw new Error('缺少有效的 taskId');
                const reply = await api.claimRestaurantTask(taskId, false);
                return { taskId, items: (reply && reply.items) || [] };
            }
            if (action === 'claim_active') {
                const type = toNum(payload.type) || 1;
                const pointIds = (Array.isArray(payload.pointIds) ? payload.pointIds : [payload.pointId])
                    .map(toNum).filter(id => id > 0);
                if (!pointIds.length) throw new Error('缺少有效的活跃度宝箱档位');
                const reply = await api.claimRestaurantDailyActiveReward(type, pointIds);
                return { type, pointIds, items: (reply && reply.items) || [] };
            }
            throw new Error(`不支持的任务操作: ${action}`);
        }
        case 'bag': {
            if (action === 'use') {
                const itemId = toNum(payload.itemId);
                const count = Math.max(1, toNum(payload.count) || 1);
                if (itemId <= 0) throw new Error('缺少有效的 itemId');
                const reply = await api.useRestaurantItem(itemId, count, payload.target || null);
                const takeout = reply && reply.takeout
                    ? {
                        usedCount: toNum(reply.takeout.used_count),
                        soldCount: toNum(reply.takeout.sold_count),
                        coin: toNum(reply.takeout.coin),
                        exp: toNum(reply.takeout.exp),
                    }
                    : null;
                const itemMeta = getItemById(itemId);
                const itemName = (itemMeta && itemMeta.name) || `道具 #${itemId}`;
                logRestaurant(`使用餐厅道具 ${itemName} x${count}${takeout ? `（外卖售出 ${takeout.soldCount}，+${takeout.coin} 美食金币）` : ''}`);
                return { itemId, count, takeout, items: (reply && reply.items) || [] };
            }
            if (action === 'sell') {
                const rawItems = Array.isArray(payload.items) && payload.items.length
                    ? payload.items
                    : [{ id: toNum(payload.itemId), count: Math.max(1, toNum(payload.count) || 1), uid: toNum(payload.uid) }];
                const items = rawItems
                    .map(it => ({ id: toNum(it.id ?? it.itemId), count: Math.max(1, toNum(it.count) || 1), uid: toNum(it.uid) }))
                    .filter(it => it.id > 0);
                if (!items.length) throw new Error('缺少待出售的物品');
                const reply = await api.sellRestaurantItems(items);
                logRestaurant(`出售餐厅仓库物品 ${items.length} 种`);
                return {
                    soldItems: (reply && reply.sell_items) || [],
                    getItems: (reply && reply.get_items) || [],
                };
            }
            throw new Error(`不支持的仓库操作: ${action}`);
        }
        case 'recipes': {
            if (action === 'select_cuisine') {
                const cuisineId = toNum(payload.cuisineId);
                if (cuisineId <= 0) throw new Error('缺少有效的 cuisineId');
                const reply = await api.selectCuisine(cuisineId);
                logRestaurant(`切换菜系至 ${getCuisineName(cuisineId)}`);
                return { cuisineId: toNum(reply && reply.cuisine_id) || cuisineId, costs: (reply && reply.costs) || [] };
            }
            if (action === 'research') {
                const dishId = toNum(payload.dishId);
                if (dishId <= 0) throw new Error('缺少有效的 dishId');
                const res = await researchRecipeWithAutoTrial(dishId, {
                    knownIngredientIds: payload.knownIngredientIds,
                    delayMs: payload.delayMs,
                });
                logRestaurant(
                    `手动研发菜谱 ${res.dishName}(#${dishId})${res.autoTrialed ? `（已自动试配 ${res.trialAttempts} 次）` : ''}`,
                );
                return res;
            }
            if (action === 'speed_up') {
                const dishId = toNum(payload.dishId);
                const count = Math.max(1, toNum(payload.count) || 1);
                if (dishId <= 0) throw new Error('缺少有效的 dishId');
                const reply = await api.speedUpRecipeResearch(dishId, count);
                logRestaurant(`加速菜谱 ${getDishName(dishId)} 研发（x${count}）`);
                return { dishId, count, recipe: reply && reply.recipe, costs: (reply && reply.costs) || [] };
            }
            if (action === 'trial') {
                const dishId = toNum(payload.dishId);
                const ingredientIds = (Array.isArray(payload.ingredientIds) ? payload.ingredientIds : []).map(toNum).filter(id => id > 0);
                if (dishId <= 0 || !ingredientIds.length) throw new Error('试做需要提供 dishId 与食材列表');
                const reply = await api.trialRecipe(dishId, ingredientIds);
                return {
                    dishId,
                    matched: !!(reply && reply.matched),
                    slots: (reply && reply.slots) || [],
                    trialProgress: (reply && reply.trial_progress) || null,
                };
            }
            if (action === 'reveal') {
                const dishId = toNum(payload.dishId);
                if (dishId <= 0) throw new Error('缺少有效的 dishId');
                const reply = await api.revealRecipe(dishId);
                return {
                    dishId,
                    ingredientIds: ((reply && reply.ingredient_ids) || []).map(toNum),
                    costs: (reply && reply.costs) || [],
                };
            }
            if (action === 'restock') {
                if (payload.slotId && payload.dishId && payload.count) {
                    const reply = await api.restockDish({
                        slot: { slotId: toNum(payload.slotId), dishId: toNum(payload.dishId), count: toNum(payload.count) },
                    });
                    return { slots: (reply && reply.slots) || [], costs: (reply && reply.costs) || [] };
                }
                const reply = await api.restockDish({ all: true });
                return { slots: (reply && reply.slots) || [], costs: (reply && reply.costs) || [] };
            }
            if (action === 'replace') {
                const slotId = toNum(payload.slotId);
                const dishId = toNum(payload.dishId);
                if (slotId <= 0 || dishId <= 0) throw new Error('换菜需要提供 slotId 与 dishId');
                const reply = await api.replaceDish(slotId, dishId);
                logRestaurant(`菜槽 #${slotId} 换菜为 ${getDishName(dishId)}`);
                return { slot: reply && reply.slot };
            }
            if (action === 'recycle') {
                const slotId = toNum(payload.slotId);
                const dishId = toNum(payload.dishId);
                const count = Math.max(1, toNum(payload.count) || 1);
                if (slotId <= 0 || dishId <= 0) throw new Error('回收菜品需要提供 slotId 与 dishId');
                const reply = await api.recycleDish(slotId, dishId, count);
                logRestaurant(`菜槽 #${slotId} 回收菜品 ${getDishName(dishId)} x${count}`);
                return { slot: reply && reply.slot, refund: (reply && reply.refund) || [] };
            }
            throw new Error(`不支持的菜谱操作: ${action}`);
        }
        case 'staff': {
            if (action === 'hire') {
                const targetId = toNum(payload.targetId);
                if (targetId <= 0) throw new Error('雇佣需要提供有效的 targetId');
                const reply = await api.hireStaff([{
                    source: toNum(payload.source) || 2,
                    targetId,
                    tierId: toNum(payload.tierId) || 1,
                    job: toNum(payload.job) || 1,
                    cfgId: toNum(payload.cfgId) || 0,
                }]);
                const jobId = toNum(payload.job) || 1;
                logRestaurant(`雇佣员工 #${targetId}（${STAFF_JOB_LABELS[jobId] || `岗位${jobId}`}）`);
                return { results: (reply && reply.results) || [], totalCost: reply && reply.total_cost };
            }
            if (action === 'change_job') {
                const employmentId = toNum(payload.employmentId);
                const job = toNum(payload.job);
                if (employmentId <= 0 || job <= 0) throw new Error('调岗需要提供 employmentId 与 job');
                const reply = await api.changeStaffJob(employmentId, job);
                logRestaurant(`调整员工 #${employmentId} 岗位至 ${STAFF_JOB_LABELS[job] || `岗位${job}`}`);
                return { staff: reply && reply.staff };
            }
            if (action === 'preview_dismiss') {
                const employmentId = toNum(payload.employmentId);
                if (employmentId <= 0) throw new Error('缺少有效的 employmentId');
                const reply = await api.previewDismissStaff(employmentId);
                return { employmentId, refund: reply && reply.refund, penaltyBp: toNum(reply && reply.penalty_bp) };
            }
            if (action === 'dismiss') {
                const employmentId = toNum(payload.employmentId);
                if (employmentId <= 0) throw new Error('缺少有效的 employmentId');
                const reply = await api.dismissStaff(employmentId);
                logRestaurant(`解雇员工 #${employmentId}`);
                return { employmentId, refund: reply && reply.refund };
            }
            if (action === 'preview_resign') {
                const employmentId = toNum(payload.employmentId);
                if (employmentId <= 0) throw new Error('缺少有效的 employmentId');
                const reply = await api.previewResignEmployment(employmentId);
                return { employmentId, lostWage: toNum(reply && reply.lost_wage) };
            }
            if (action === 'resign') {
                const employmentId = toNum(payload.employmentId);
                if (employmentId <= 0) throw new Error('缺少有效的 employmentId');
                const reply = await api.resignEmployment(employmentId);
                logRestaurant(`辞去打工 #${employmentId}`);
                return { employmentId, wage: reply && reply.wage };
            }
            if (action === 'claim_wage') {
                const ids = (Array.isArray(payload.employmentIds) ? payload.employmentIds : [payload.employmentId])
                    .map(toNum).filter(id => id > 0);
                if (ids.length) {
                    const reply = await api.claimWage(ids);
                    return { employmentIds: ids, wage: reply && reply.wage };
                }
                const count = await performClaimWagesAndRewards({ force: true });
                return { claimed: count };
            }
            if (action === 'claim_reward') {
                const ids = (Array.isArray(payload.employmentIds) ? payload.employmentIds : [payload.employmentId])
                    .map(toNum).filter(id => id > 0);
                if (ids.length) {
                    const reply = await api.claimEmploymentReward(ids);
                    return { employmentIds: ids, rewards: (reply && reply.rewards) || [] };
                }
                const count = await performClaimWagesAndRewards({ force: true });
                return { claimed: count };
            }
            if (action === 'trust_check_start') {
                const employmentId = toNum(payload.employmentId);
                const option = toNum(payload.option) || 1;
                if (employmentId <= 0) throw new Error('缺少有效的 employmentId');
                const reply = await api.trustCheckStart(employmentId, option);
                return { trustCheck: reply && reply.trust_check };
            }
            throw new Error(`不支持的工作操作: ${action}`);
        }
        case 'build': {
            if (action === 'switch_layout') {
                const layoutId = toNum(payload.layoutId);
                if (layoutId <= 0) throw new Error('缺少有效的 layoutId');
                const reply = await api.switchLayout(layoutId);
                logRestaurant(`切换餐厅布局方案至 ${getLayoutSchemeName(layoutId)}`);
                return { layout: reply && reply.layout };
            }
            if (action === 'buy_layout') {
                const layoutId = toNum(payload.layoutId);
                if (layoutId <= 0) throw new Error('缺少有效的 layoutId');
                const reply = await api.buyLayout(layoutId, payload.expectedCosts || []);
                logRestaurant(`购买餐厅布局方案 ${getLayoutSchemeName(layoutId)}`);
                return { costs: (reply && reply.costs) || [] };
            }
            if (action === 'expand') {
                const xCells = toNum(payload.xCells);
                const yCells = toNum(payload.yCells);
                if (xCells <= 0 && yCells <= 0) throw new Error('扩建需指定 xCells 或 yCells');
                const reply = await api.expandLayout(xCells, yCells);
                logRestaurant(`餐厅扩建（+${xCells}x${yCells}）`);
                return { expansion: reply && reply.expansion, costs: (reply && reply.costs) || [] };
            }
            if (action === 'upgrade_furniture') {
                const instanceId = toNum(payload.instanceId);
                if (instanceId <= 0) throw new Error('缺少有效的家具 instanceId');
                const reply = await api.upgradeFurniture(instanceId);
                logRestaurant(`升级餐厅家具 #${instanceId}`);
                return { furniture: reply && reply.furniture, cost: reply && reply.cost };
            }
            if (action === 'rename_layout') {
                const layoutId = toNum(payload.layoutId);
                const name = String(payload.name || '').trim();
                if (layoutId <= 0 || !name) throw new Error('重命名方案需提供 layoutId 与新名称');
                const reply = await api.renameLayout(layoutId, name);
                logRestaurant(`布局方案 #${layoutId} 重命名为「${name}」`);
                return { layout: reply && reply.layout };
            }
            if (action === 'buy_furniture_good') {
                const goodsId = toNum(payload.goodsId);
                const itemId = toNum(payload.itemId);
                const kind = String(payload.kind || '');
                const num = Math.max(1, toNum(payload.num) || 1);
                const price = Math.max(0, toNum(payload.price));
                if (goodsId <= 0) throw new Error('缺少有效的家具商品 goodsId');

                // 餐厅皮肤商店（shop_id=10）需通过 SaveLayout 装备到对应家具/地板触发官方原子购买
                const skinMeta = (kind === 'skin' || itemId > 1_000_000_000) ? getSkinRule(itemId) : null;
                if (skinMeta) {
                    const restRes = await api.getRestaurant();
                    const rest = restRes && restRes.restaurant;
                    const layout = (rest && rest.layout) || {};
                    const layoutId = toNum(layout.layout_id) || 1;
                    const change = { added: [], updated: [], removed_instance_ids: [], covers: [] };
                    if (skinMeta.furnitureId === 18040001) {
                        const cellIds = [];
                        for (const c of Array.isArray(layout.covers) ? layout.covers : []) {
                            for (const cid of Array.isArray(c && c.cell_ids) ? c.cell_ids : []) cellIds.push(toNum(cid));
                        }
                        if (!cellIds.length) throw new Error('当前布局缺少地板覆盖格，无法购买地板皮肤');
                        change.covers.push({ item_id: itemId, cell_ids: cellIds });
                    } else {
                        const inst = (Array.isArray(layout.furnitures) ? layout.furnitures : [])
                            .find(f => toNum(f && f.item_id) === skinMeta.furnitureId && toNum(f && f.instance_id) > 0);
                        if (!inst) throw new Error('当前餐厅未摆放对应家具，无法直接购买该皮肤');
                        const p = inst.placement || {};
                        change.updated.push({
                            instance_id: toNum(inst.instance_id),
                            item_id: toNum(inst.item_id),
                            placement: {
                                zone_id: toNum(p.zone_id),
                                position_x: toNum(p.position_x),
                                position_y: toNum(p.position_y),
                                direction: Number(p.direction) || 1,
                            },
                            skin: { skin_id: itemId },
                        });
                    }
                    await api.previewSaveLayout(layoutId, change);
                    const saveReply = await api.saveLayout(layoutId, change);
                    logRestaurant(`通过布局保存购买并装备餐厅皮肤 #${itemId}`);
                    return { layout: saveReply && saveReply.layout, costItems: (saveReply && saveReply.costs) || [] };
                }

                const reply = await inRestaurantScene(() => api.buyRestaurantShopGoods(goodsId, num, price));
                logRestaurant(`购买餐厅装修商品 #${goodsId} x${num}`);
                return { goods: reply && reply.goods, getItems: (reply && reply.get_items) || [], costItems: (reply && reply.cost_items) || [] };
            }
            if (action === 'preview_smart_decor') {
                return previewSmartDecorPlan(payload);
            }
            if (action === 'apply_smart_decor') {
                return applySmartDecorPlan(payload, { auto: false });
            }
            throw new Error(`不支持的装修操作: ${action}`);
        }
        case 'study': {
            const runInHostRestaurant = (hostGid, hostType, fn) => (
                typeof api.withFriendRestaurantVisit === 'function'
                    ? api.withFriendRestaurantVisit(hostGid, hostType, fn)
                    : fn()
            );
            if (action === 'candidates') {
                const hostGid = toNum(payload.hostGid);
                const hostType = toNum(payload.hostType) || 0;
                if (hostGid <= 0) throw new Error('缺少有效的好友 hostGid');
                const reply = await runInHostRestaurant(hostGid, hostType, () => api.getStudyCandidates(hostGid, hostType));
                const list = (Array.isArray(reply && reply.candidates) ? reply.candidates : []).map(c => {
                    const dishId = toNum(c.dish_id);
                    const meta = getDishMeta(dishId);
                    const unlockLevel = getDishUnlockLevel(dishId);
                    const cuisineId = toNum(meta && meta.cuisineId);
                    return {
                        dishId,
                        dishName: getDishName(dishId),
                        unlockLevel,
                        cond: (meta && meta.cond) || '',
                        dishType: (meta && meta.dishType) || '',
                        cuisineId,
                        cuisineName: cuisineId > 0 ? getCuisineName(cuisineId) : '通用',
                        totalProficiency: toNum(c.total_proficiency),
                        proficiencyCap: toNum(c.proficiency_cap),
                        isMyCuisine: !!c.is_my_cuisine,
                        planStudySec: toNum(c.preview && c.preview.plan_study_sec),
                        expectedProficiency: toNum(c.preview && c.preview.expected_proficiency),
                    };
                }).sort((a, b) => Number(b.isMyCuisine) - Number(a.isMyCuisine)
                    || b.unlockLevel - a.unlockLevel
                    || b.proficiencyCap - a.proficiencyCap
                    || b.dishId - a.dishId);
                return { hostGid, candidates: list };
            }
            if (action === 'dispatch') {
                const hostGid = toNum(payload.hostGid);
                const hostType = toNum(payload.hostType) || 0;
                const dishId = toNum(payload.dishId);
                if (hostGid <= 0 || dishId <= 0) throw new Error('派驻学艺需提供 hostGid 与 dishId');
                const reply = await runInHostRestaurant(hostGid, hostType, () => api.dispatchStudy(hostGid, dishId, hostType));
                logRestaurant(`手动派驻到好友 #${hostGid} 餐厅学艺（${getDishName(dishId)}）`);
                return { dispatchId: toNum(reply && reply.dispatch_id) };
            }
            if (action === 'recall') {
                const dispatchId = toNum(payload.dispatchId);
                if (dispatchId <= 0) throw new Error('缺少有效的 dispatchId');
                const reply = await api.recallStudy(dispatchId);
                logRestaurant(`手动召回学艺派驻 #${dispatchId}`);
                return { endReason: toNum(reply && reply.end_reason), gainResult: reply && reply.gain_result };
            }
            if (action === 'pay_tuition') {
                const dispatchId = toNum(payload.dispatchId);
                if (dispatchId <= 0) throw new Error('缺少有效的 dispatchId');
                const reply = await api.payStudyTuition(dispatchId);
                logRestaurant(`已交学费保留学艺熟练度（派驻 #${dispatchId}）`);
                return { cost: reply && reply.cost, gainResult: reply && reply.gain_result };
            }
            if (action === 'evict') {
                const learnerGid = toNum(payload.learnerGid);
                const dispatchId = toNum(payload.dispatchId);
                if (learnerGid <= 0 || dispatchId <= 0) throw new Error('驱逐偷师需提供 learnerGid 与 dispatchId');
                const preview = await api.previewEvictLearner(learnerGid, dispatchId);
                if (toNum(preview && preview.protection_remain_sec) > 0) {
                    throw new Error(`该访客尚在保护期内（剩余 ${toNum(preview.protection_remain_sec)} 秒）`);
                }
                const reply = await api.evictLearner(learnerGid, dispatchId, String((preview && preview.preview_token) || ''));
                logRestaurant(`手动驱逐偷师访客 #${learnerGid}`);
                return { actualTuition: reply && reply.actual_tuition, billedLearner: !!(reply && reply.billed_learner) };
            }
            if (action === 'expose') {
                const hostGid = toNum(payload.hostGid) || api.selfGid();
                const learnerGid = toNum(payload.learnerGid);
                const dispatchId = toNum(payload.dispatchId);
                if (learnerGid <= 0 || dispatchId <= 0) throw new Error('揭发偷师需提供 learnerGid 与 dispatchId');
                const reply = await api.exposeLearner(hostGid, learnerGid, dispatchId);
                logRestaurant(`已揭发偷师访客 #${learnerGid}`);
                return { learner: reply && reply.learner };
            }
            throw new Error(`不支持的学艺操作: ${action}`);
        }
        case 'mall': {
            if (action === 'buy') {
                const goodsId = toNum(payload.goodsId);
                const count = Math.max(1, toNum(payload.count) || 1);
                if (goodsId <= 0) throw new Error('缺少有效的商城商品 goodsId');
                const reply = await api.purchaseRestaurantMall(goodsId, count);
                logRestaurant(`手动购买餐厅商城商品 #${goodsId} x${count}`);
                return { goodsId, count, success: !!(reply && reply.success !== false) };
            }
            throw new Error(`不支持的商城操作: ${action}`);
        }
        default:
            throw new Error(`未知的餐厅子系统: ${section}`);
    }
}

function getRestaurantDailyState() {
    const state = today();
    return {
        dateKey: state.dateKey,
        benefit: { ...state.benefit },
        share: { ...state.share },
    };
}

function getNextRestaurantReadyInMs() {
    if (!lastNextCheckoutAtMs) return 0;
    return Math.max(0, lastNextCheckoutAtMs - Date.now());
}

function isRestaurantAutomationEnabled() {
    const auto = getAutomation();
    return !!(auto && auto.restaurant);
}

function resetRestaurantStateForTests() {
    isCheckingRestaurant = false;
    isFirstRestaurantCheck = true;
    notReadyUntilMs = 0;
    lastNotReadyLogAtMs = 0;
    lastWageCheckAtMs = 0;
    staffLockedUntilMs = 0;
    lastTaskCheckAtMs = 0;
    restockNoCoinUntilMs = 0;
    lastRestockAtMs = 0;
    lastResearchCheckAtMs = 0;
    lastStudyCheckAtMs = 0;
    studyLockedUntilMs = 0;
    lastNextCheckoutAtMs = 0;
    daily.dateKey = '';
    daily.benefit = { done: false, nextAt: 0, result: '', lastAt: 0 };
    daily.share = { done: false, nextAt: 0, result: '', lastAt: 0 };
    resetRestaurantVisitForTests();
    resetRestaurantActivityStateForTests();
}

module.exports = {
    checkRestaurant,
    runRestaurantOperation,
    getRestaurantPanelData,
    getRestaurantSubPanel,
    doRestaurantSubAction,
    getRestaurantDailyState,
    getNextRestaurantReadyInMs,
    isRestaurantAutomationEnabled,
    performCheckoutOrders,
    performClean,
    performAutoFillEmptySlots,
    selectDishesForEmptySlots,
    planRestockSlots,
    performRestock,
    canRunAutoRestockNow,
    inRestaurantScene,
    applySmartDecorPlan,
    autoTrialRecipe,
    researchRecipeWithAutoTrial,
    performRecipeResearch,
    performTrustChecks,
    performStudyAndLearners,
    performClaimWagesAndRewards,
    runDailyBenefit,
    runDailyShare,
    performClaimTasks,
    checkFriendRestaurants,
    resetRestaurantStateForTests,
};
