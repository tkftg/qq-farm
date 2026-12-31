/**
 * 餐厅状态分析器（纯函数，无网络副作用）
 *
 * 将 GetRestaurant / GetEmployOverview / GetEmploymentRecords / GetAllRecipeProgress
 * / TaskInfo(scene_id=3) 的原始协议数据转为结构化决策与只读面板视图。
 */

const { toNum } = require('../utils/utils');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const { types } = require('../utils/proto');
const RESTAURANT_CATALOG = require('../gameConfig/RestaurantCatalog.json');
let RESTAURANT_VISUAL_CATALOG = { map: null, furnitures: {}, skins: {}, dishes: {} };
try {
    RESTAURANT_VISUAL_CATALOG = require('../gameConfig/RestaurantVisualCatalog.json');
} catch {}
const {
    RESTAURANT_STATUS,
    RECIPE_STATE,
    STUDY_STATE,
    TRUST_CHECK_ACTION,
    STAFF_JOB,
    EMPLOYMENT_STATE,
} = require('./restaurant-api');

const CUISINE_NAMES = {};
for (const c of Array.isArray(RESTAURANT_CATALOG.cuisines) ? RESTAURANT_CATALOG.cuisines : []) {
    if (c && c.id > 0 && c.name) CUISINE_NAMES[c.id] = c.name;
}

const DISH_CATALOG = RESTAURANT_CATALOG.dishes || {};
const INGREDIENT_CATALOG = RESTAURANT_CATALOG.ingredients || {};
const ITEM_TAB_CATALOG = RESTAURANT_CATALOG.itemTabs || {};
const BUFF_CATALOG = RESTAURANT_CATALOG.buffs || {};
const NPC_STAFF_CATALOG = RESTAURANT_CATALOG.npcStaff || {};
const STAFF_TIER_CATALOG = RESTAURANT_CATALOG.staffTiers || {};
const LAYOUT_SCHEME_CATALOG = RESTAURANT_CATALOG.layoutSchemes || {};
const ZONE_CATALOG = RESTAURANT_CATALOG.zones || {};
const FURNITURE_TYPE_CATALOG = RESTAURANT_CATALOG.furnitureTypes || {};
const TASK_CATALOG = RESTAURANT_CATALOG.tasks || {};
const VISUAL_FURNITURES = RESTAURANT_VISUAL_CATALOG.furnitures || {};
const VISUAL_SKINS = RESTAURANT_VISUAL_CATALOG.skins || {};
const VISUAL_DISHES = RESTAURANT_VISUAL_CATALOG.dishes || {};

function getDishImage(dishId) {
    const id = toNum(dishId);
    if (id <= 0) return '';
    return VISUAL_DISHES[String(id)] || '';
}

function resolveFurnitureVisualMeta(itemId, level = 1, explicitSkinId = 0) {
    const id = toNum(itemId);
    const meta = VISUAL_FURNITURES[String(id)] || null;
    const explicitKey = toNum(explicitSkinId) > 0 ? String(toNum(explicitSkinId)) : '';
    let resolvedSkinId = '';
    if (explicitKey && VISUAL_SKINS[explicitKey]) {
        resolvedSkinId = explicitKey;
    } else if (meta && Array.isArray(meta.defaultSkins) && meta.defaultSkins.length > 0) {
        const idx = Math.max(0, Math.min(Math.max(1, toNum(level)) - 1, meta.defaultSkins.length - 1));
        resolvedSkinId = String(meta.defaultSkins[idx] || meta.defaultSkins[0] || '');
    } else if (id > 0) {
        const fallback = `${id}0001`;
        if (VISUAL_SKINS[fallback]) resolvedSkinId = fallback;
    }
    const skinMeta = resolvedSkinId ? VISUAL_SKINS[resolvedSkinId] : null;
    const width = (skinMeta && Array.isArray(skinMeta.footprint) && toNum(skinMeta.footprint[0]))
        || (meta && toNum(meta.width))
        || 1;
    const height = (skinMeta && Array.isArray(skinMeta.footprint) && toNum(skinMeta.footprint[1]))
        || (meta && toNum(meta.height))
        || 1;
    return {
        skinId: resolvedSkinId,
        furnitureType: (meta && meta.type) || FURNITURE_TYPE_CATALOG[String(id)] || '',
        placeLayer: (meta && toNum(meta.placeLayer)) || 1,
        width,
        height,
    };
}

function normalizeFurnitureItem(f, placed) {
    const itemId = toNum(f && f.item_id);
    const level = toNum(f && f.level);
    const placement = (f && f.placement) || {};
    const zoneId = toNum(placement.zone_id);
    const explicitSkinId = toNum(f && f.skin && f.skin.skin_id);
    const visual = resolveFurnitureVisualMeta(itemId, level, explicitSkinId);
    return {
        instanceId: toNum(f && f.instance_id),
        itemId,
        name: getFurnitureName(itemId),
        image: itemId > 0 ? (getItemImageById(itemId) || '') : '',
        level,
        placed,
        zoneId,
        zoneName: getZoneName(zoneId),
        positionX: toNum(placement.position_x),
        positionY: toNum(placement.position_y),
        direction: toNum(placement.direction) || 1,
        skinId: visual.skinId,
        furnitureType: visual.furnitureType,
        placeLayer: visual.placeLayer,
        width: visual.width,
        height: visual.height,
        buffs: (Array.isArray(f && f.buffs) ? f.buffs : []).map(b => ({
            type: toNum(b.type),
            typeLabel: getBuffName(b.cfg_id, b.type),
            effectValue: toNum(b.effect_value),
        })),
    };
}

function getCuisineName(cuisineId) {
    const id = toNum(cuisineId);
    return CUISINE_NAMES[id] || (id > 0 ? `菜系 #${id}` : '未选菜系');
}

function getDishMeta(dishId) {
    const id = toNum(dishId);
    if (id <= 0) return null;
    return DISH_CATALOG[String(id)] || null;
}

function getDishName(dishId) {
    const id = toNum(dishId);
    if (id <= 0) return '';
    const meta = getDishMeta(id);
    return (meta && meta.name) || `菜品 #${id}`;
}

function parseDishUnlockLevel(cond) {
    const m = String(cond || '').match(/(\d+)/);
    return m ? (Number.parseInt(m[1], 10) || 0) : 0;
}

function getDishUnlockLevel(dishId) {
    const meta = getDishMeta(dishId);
    return parseDishUnlockLevel(meta && meta.cond);
}

function getIngredientName(ingredientId) {
    const id = toNum(ingredientId);
    if (id <= 0) return '';
    if (INGREDIENT_CATALOG[String(id)]) return INGREDIENT_CATALOG[String(id)];
    const item = getItemById(id);
    return (item && item.name) || `食材 #${id}`;
}

function getItemTabName(tabId) {
    const id = toNum(tabId);
    return ITEM_TAB_CATALOG[String(id)] || `分页 #${id}`;
}

function getBuffName(cfgId, type) {
    const cid = toNum(cfgId);
    if (cid > 0 && BUFF_CATALOG[String(cid)] && BUFF_CATALOG[String(cid)].name) {
        return BUFF_CATALOG[String(cid)].name;
    }
    const t = toNum(type);
    return BUFF_TYPE_LABELS[t] || `增益 #${t || cid}`;
}

function getNpcStaffName(job, cfgId, fallbackName = '') {
    if (fallbackName) return fallbackName;
    const cid = toNum(cfgId);
    if (cid > 0) {
        const j = toNum(job);
        const byJob = j === STAFF_JOB.COOK
            ? NPC_STAFF_CATALOG.cook
            : (j === STAFF_JOB.WAITER ? NPC_STAFF_CATALOG.waiter : (j === STAFF_JOB.GUARD ? NPC_STAFF_CATALOG.guard : null));
        if (byJob && byJob[String(cid)]) return byJob[String(cid)];
        for (const dict of [NPC_STAFF_CATALOG.cook, NPC_STAFF_CATALOG.waiter, NPC_STAFF_CATALOG.guard]) {
            if (dict && dict[String(cid)]) return dict[String(cid)];
        }
    }
    return '';
}

function getStaffTierName(tierId) {
    const id = toNum(tierId);
    return STAFF_TIER_CATALOG[String(id)] || (id > 0 ? `档位${id}` : '');
}

function getLayoutSchemeName(layoutId) {
    const id = toNum(layoutId);
    return LAYOUT_SCHEME_CATALOG[String(id)] || `方案 #${id}`;
}

function getZoneName(zoneId) {
    const id = toNum(zoneId);
    return ZONE_CATALOG[String(id)] || '';
}

function getFurnitureName(itemId) {
    const id = toNum(itemId);
    if (id <= 0) return '';
    const item = getItemById(id);
    if (item && item.name) return item.name;
    if (FURNITURE_TYPE_CATALOG[String(id)]) return FURNITURE_TYPE_CATALOG[String(id)];
    return `家具 #${id}`;
}

function getTaskDesc(taskId, fallbackDesc = '') {
    if (fallbackDesc) return fallbackDesc;
    const id = toNum(taskId);
    return TASK_CATALOG[String(id)] || `餐厅任务 #${id}`;
}

const RECIPE_STATE_LABELS = {
    [RECIPE_STATE.RESEARCHABLE]: '可研发',
    [RECIPE_STATE.MASTERED]: '已掌握',
    [RECIPE_STATE.LEVEL_LOCKED]: '等级锁定',
    [RECIPE_STATE.RESEARCHING]: '研发中',
};

const BUFF_TYPE_LABELS = {
    1: '餐厅币收益',
    2: '经验收益',
    3: '烹饪速度',
    4: '上菜速度',
    5: '保安抓蹭饭',
    6: '用餐速度',
};

const STAFF_JOB_LABELS = {
    [STAFF_JOB.COOK]: '厨师',
    [STAFF_JOB.WAITER]: '服务员',
    [STAFF_JOB.GUARD]: '保安',
};

function normalizeMs(raw) {
    const n = toNum(raw);
    if (n <= 0) return 0;
    return n < 100_000_000_000 ? n * 1000 : n;
}

function normalizeDishSlot(slot, fallbackType) {
    const slotId = toNum(slot && slot.slot_id);
    const slotType = toNum(slot && slot.slot_type) || fallbackType;
    const unlocked = !!(slot && slot.unlocked);
    const dishId = toNum(slot && slot.dish_id);
    const remaining = Math.max(0, toNum(slot && slot.remaining));
    const capacity = Math.max(0, toNum(slot && slot.capacity));
    const ratio = capacity > 0 ? remaining / capacity : 0;
    return {
        slotId,
        slotType,
        slotTypeLabel: slotType === 2 ? '配餐' : '主餐',
        unlocked,
        dishId,
        dishName: dishId > 0 ? getDishName(dishId) : '',
        dishImage: dishId > 0 ? getDishImage(dishId) : '',
        remaining,
        capacity,
        ratio,
        soldOut: unlocked && dishId > 0 && remaining <= 0,
        lowStock: unlocked && dishId > 0 && capacity > 0 && ratio <= 0.25,
    };
}

function formatItemBrief(raw) {
    const id = toNum(raw && raw.id);
    const count = toNum(raw && raw.count);
    const meta = id > 0 ? getItemById(id) : null;
    return {
        id,
        count,
        uid: toNum(raw && raw.uid),
        name: (meta && meta.name) || (id > 0 ? `物品 #${id}` : ''),
        image: id > 0 ? (getItemImageById(id) || '') : '',
    };
}

function summarizeTasks(taskReply) {
    const taskInfo = (taskReply && taskReply.task_info) || {};
    const normalizeOne = (t, fallbackGroup) => {
        const id = toNum(t && t.id);
        if (id <= 0) return null;
        const progress = toNum(t.progress);
        const total = toNum(t.total_progress);
        const unlocked = !!t.is_unlocked;
        const claimed = !!t.is_claimed;
        const canClaim = unlocked && !claimed && total > 0 && progress >= total;
        const taskType = toNum(t.task_type);
        const category = taskType === 7 || fallbackGroup === 'growth'
            ? 'growth'
            : (taskType === 8 || fallbackGroup === 'daily' ? 'daily' : 'other');
        return {
            id,
            desc: getTaskDesc(id, String(t.desc || '')),
            progress,
            total,
            unlocked,
            claimed,
            canClaim,
            taskType,
            category,
            rewards: (Array.isArray(t.rewards) ? t.rewards : []).map(formatItemBrief).filter(r => r.id > 0),
        };
    };

    const seen = new Set();
    const tasks = [];
    const pushList = (arr, grp) => {
        for (const t of Array.isArray(arr) ? arr : []) {
            const item = normalizeOne(t, grp);
            if (!item || seen.has(item.id)) continue;
            seen.add(item.id);
            tasks.push(item);
        }
    };
    pushList(taskInfo.growth_tasks, 'growth');
    pushList(taskInfo.daily_tasks, 'daily');
    pushList(taskInfo.tasks, 'other');

    // 解析活跃度进度宝箱（ActiveType: 1=日活, 2=周活; ActiveStatus: 1=未达标, 2=可领取）
    const actives = (Array.isArray(taskInfo.actives) ? taskInfo.actives : []).map(act => {
        const type = toNum(act && act.type);
        const progress = toNum(act && act.progress);
        const rewards = (Array.isArray(act && act.rewards) ? act.rewards : []).map(r => {
            const status = toNum(r && r.status);
            return {
                pointId: toNum(r && r.point_id),
                needProgress: toNum(r && r.need_progress),
                status,
                claimable: status === 2,
                claimed: status > 2,
                items: (Array.isArray(r && r.rewards) ? r.rewards : []).map(formatItemBrief).filter(i => i.id > 0),
            };
        });
        return {
            type,
            typeLabel: type === 2 ? '周活跃' : '日活跃',
            progress,
            rewards,
            claimablePointIds: rewards.filter(r => r.claimable).map(r => r.pointId),
        };
    });

    const claimableActives = actives
        .filter(a => a.claimablePointIds.length > 0)
        .map(a => ({ type: a.type, pointIds: a.claimablePointIds }));

    const growthTasks = tasks.filter(t => t.category === 'growth');
    const dailyTasks = tasks.filter(t => t.category === 'daily');
    const otherTasks = tasks.filter(t => t.category === 'other');
    const claimableIds = tasks.filter(t => t.canClaim).map(t => t.id);
    const activeClaimableCount = claimableActives.reduce((sum, a) => sum + a.pointIds.length, 0);

    return {
        total: tasks.length,
        claimableCount: claimableIds.length + activeClaimableCount,
        taskClaimableCount: claimableIds.length,
        activeClaimableCount,
        claimableIds,
        claimableActives,
        growthTasks,
        dailyTasks,
        otherTasks,
        actives,
        tasks,
    };
}

/** 构造餐厅仓库视图（ItemService.GetBag + GetBagTab, global_scene_id = 3） */
function buildBagView(bagReply, tabsReply) {
    const tabs = (Array.isArray(tabsReply && tabsReply.tabs) ? tabsReply.tabs : []).map(t => ({
        tabId: toNum(t.tab_id),
        tabName: String(t.tab_name || getItemTabName(t.tab_id)),
        itemCount: toNum(t.item_count),
        hasRedDot: !!t.has_red_dot,
    }));
    const mapItem = (raw, category) => {
        const id = toNum(raw && raw.id);
        const count = toNum(raw && raw.count);
        const meta = id > 0 ? getItemById(id) : null;
        const name = (meta && meta.name) || `物品 #${id}`;
        const interactionType = String((meta && meta.interaction_type) || '');
        const isTakeout = /takeout|外卖/i.test(`${name} ${interactionType}`);
        return {
            id,
            uid: toNum(raw && raw.uid),
            count,
            name,
            image: id > 0 ? (getItemImageById(id) || '') : '',
            category,
            isNew: !!(raw && raw.is_new),
            isLocked: !!(raw && raw.is_locked),
            canUse: category === 'physical' && count > 0,
            canSell: category === 'physical' && count > 0 && !(raw && raw.is_locked),
            isTakeout,
            desc: String((meta && meta.desc) || ''),
        };
    };
    const physicalItems = (Array.isArray(bagReply && bagReply.physical_items) ? bagReply.physical_items : [])
        .map(it => mapItem(it, 'physical'))
        .filter(it => it.id > 0 && it.count > 0);
    const virtualItems = (Array.isArray(bagReply && bagReply.virtual_items) ? bagReply.virtual_items : [])
        .map(it => mapItem(it, 'virtual'))
        .filter(it => it.id > 0 && it.count > 0);

    return {
        tabs,
        physicalItems,
        virtualItems,
        currGridNum: toNum(bagReply && bagReply.curr_grid_num),
        maxGridNum: toNum(bagReply && bagReply.max_grid_num),
        fetchedAt: Date.now(),
    };
}

/** 构造菜谱子面板完整视图 */
function buildRecipesView(recipeOverview, dishSlots, nowMs = Date.now()) {
    const cuisineId = toNum(recipeOverview && recipeOverview.cuisine_id);
    const cuisineChangesUsed = toNum(recipeOverview && recipeOverview.cuisine_changes_used);
    const rawMap = (recipeOverview && recipeOverview.recipes && typeof recipeOverview.recipes === 'object')
        ? Object.values(recipeOverview.recipes)
        : [];
    const recipes = rawMap.map(r => {
        const dishId = toNum(r && r.dish_id);
        const state = toNum(r && r.recipe_state);
        const rp = r && r.research_progress;
        const tp = r && r.trial_progress;
        const endAtMs = normalizeMs(rp && rp.end_at_ms);
        const meta = getDishMeta(dishId);
        const candIds = (meta && Array.isArray(meta.candidateIngredients)) ? meta.candidateIngredients : [];
        const knownIds = tp && Array.isArray(tp.ingredient_ids) ? tp.ingredient_ids.map(toNum).filter(id => id > 0) : [];
        return {
            dishId,
            dishName: getDishName(dishId),
            dishType: (meta && meta.dishType) || '',
            cuisineId: (meta && meta.cuisineId) || 0,
            cond: (meta && meta.cond) || '',
            unlockLevel: parseDishUnlockLevel(meta && meta.cond),
            researchCost: (meta && meta.researchCost) || '',
            hintCost: (meta && meta.hintCost) || '',
            ingredientCount: (meta && meta.ingredientCount) || 0,
            candidateIngredients: candIds.map(id => ({ id, name: getIngredientName(id) })),
            state,
            stateLabel: RECIPE_STATE_LABELS[state] || '未知',
            learnSource: toNum(r && r.learn_source),
            proficiency: toNum(r && r.proficiency),
            hasRedDot: !!(r && r.has_red_dot),
            research: rp && endAtMs > 0
                ? {
                    startAtMs: normalizeMs(rp.start_at_ms),
                    durationMs: toNum(rp.duration_ms),
                    endAtMs,
                    remainingMs: Math.max(0, endAtMs - nowMs),
                    popupUnshown: !!rp.popup_unshown,
                }
                : null,
            trial: tp
                ? {
                    failCount: toNum(tp.fail_count),
                    canReveal: !!tp.can_reveal,
                    ingredientIds: knownIds,
                    ingredients: knownIds.map(id => ({ id, name: getIngredientName(id) })),
                }
                : null,
        };
    }).filter(r => r.dishId > 0).sort((a, b) => (b.unlockLevel - a.unlockLevel) || (b.proficiency - a.proficiency) || (b.dishId - a.dishId));

    return {
        cuisineId,
        cuisineName: getCuisineName(cuisineId),
        cuisineChangesUsed,
        availableCuisines: (Array.isArray(RESTAURANT_CATALOG.cuisines) ? RESTAURANT_CATALOG.cuisines : [])
            .map(c => ({ id: c.id, name: c.name })),
        recipes,
        summary: {
            total: recipes.length,
            mastered: recipes.filter(r => r.state === RECIPE_STATE.MASTERED).length,
            researchable: recipes.filter(r => r.state === RECIPE_STATE.RESEARCHABLE).length,
            researching: recipes.filter(r => r.state === RECIPE_STATE.RESEARCHING).length,
            locked: recipes.filter(r => r.state === RECIPE_STATE.LEVEL_LOCKED).length,
        },
        dishSlots: dishSlots || { main: [], side: [] },
        fetchedAt: Date.now(),
    };
}

function formatStaffBuff(b) {
    const cfgId = toNum(b && b.cfg_id);
    const type = toNum(b && b.type);
    const effectValue = toNum(b && b.effect_value);
    const scopeRole = toNum(b && b.scope_role);
    const meta = cfgId > 0 ? BUFF_CATALOG[String(cfgId)] : null;
    const typeLabel = BUFF_TYPE_LABELS[type] || (meta && meta.attrType) || `增益 #${type || cfgId}`;
    const name = String((b && b.name) || (meta && meta.name) || typeLabel);
    const rawGrade = toNum(b && b.grade);
    const inferredGrade = rawGrade > 0
        ? rawGrade
        : (cfgId >= 1 && cfgId <= 15 ? (((cfgId - 1) % 3) + 1) : 1);
    let desc = (meta && meta.desc) ? String(meta.desc) : '';
    if (!desc && effectValue > 0) {
        if (type === 5) {
            desc = `${typeLabel}${effectValue >= 100 ? `${(effectValue / 100).toFixed(effectValue % 100 === 0 ? 0 : 1)}%` : `+${effectValue}%`}`;
        } else if (effectValue >= 100) {
            const pct = effectValue / 100;
            desc = `${typeLabel}+${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
        } else {
            desc = `${typeLabel}+${effectValue}`;
        }
    }
    return {
        cfgId,
        type,
        typeLabel,
        attrType: (meta && meta.attrType) || typeLabel,
        name,
        desc,
        grade: inferredGrade,
        effectValue,
        scopeRole,
        scopeRoleLabel: scopeRole > 0 ? (STAFF_JOB_LABELS[scopeRole] || '') : '',
    };
}

/** 构造工作/员工子面板完整视图 */
function buildStaffView(employOverview, employmentRecords, candidatesReply) {
    const employer = (employOverview && employOverview.employer_state) || {};
    const employee = (employOverview && employOverview.employee_state) || {};

    const staffs = (Array.isArray(employer.staffs) ? employer.staffs : []).map(s => {
        const job = toNum(s.job);
        const cfgId = toNum(s.cfg_id);
        return {
            staffId: toNum(s.staff_id),
            employmentId: toNum(s.employment_id),
            gid: toNum(s.profile && s.profile.gid),
            name: getNpcStaffName(job, cfgId, (s.profile && s.profile.name) || '') || `员工 #${toNum(s.staff_id)}`,
            source: toNum(s.profile && s.profile.source),
            job,
            jobLabel: STAFF_JOB_LABELS[job] || '未分配',
            canChangeJob: !!s.can_change_job,
            endAtMs: normalizeMs(s.end_at),
            buffs: (Array.isArray(s.buffs) ? s.buffs : []).map(formatStaffBuff),
            trustChecks: (Array.isArray(s.trust_checks) ? s.trust_checks : []).map(tc => ({
                checkId: toNum(tc.check_id),
                nextAction: toNum(tc.next_action),
                deadlineAtMs: normalizeMs(tc.deadline_at),
            })),
        };
    });

    const quotas = (Array.isArray(employer.quotas) ? employer.quotas : []).map(q => ({
        job: toNum(q.job),
        jobLabel: STAFF_JOB_LABELS[toNum(q.job)] || '岗位',
        count: toNum(q.count),
        max: toNum(q.max),
    }));

    const normalizeEmp = (e) => ({
        employmentId: toNum(e.employment_id),
        employerName: (e.profile && e.profile.name) || '',
        shopName: (e.shop && e.shop.name) || '',
        job: toNum(e.job),
        jobLabel: STAFF_JOB_LABELS[toNum(e.job)] || '员工',
        status: toNum(e.status),
        startAtMs: normalizeMs(e.start_at),
        endAtMs: normalizeMs(e.end_at),
        expectWage: toNum(e.expect_wage),
        actualWage: toNum(e.actual_wage),
        settledWage: toNum(e.settled_wage),
        workSec: toNum(e.work_sec),
        buffs: (Array.isArray(e.buffs) ? e.buffs : []).map(formatStaffBuff),
    });

    const activeEmployments = (Array.isArray(employee.active) ? employee.active : []).map(normalizeEmp);
    const historyEmployments = (Array.isArray(employee.history) ? employee.history : []).map(normalizeEmp);
    const todayBuffs = (Array.isArray(employee.today_buffs) ? employee.today_buffs : []).map(formatStaffBuff);
    const activeBuffs = (Array.isArray(employOverview && employOverview.active_buffs) ? employOverview.active_buffs : []).map(formatStaffBuff);
    const records = (Array.isArray(employmentRecords && employmentRecords.records) ? employmentRecords.records : []).map(r => ({
        employmentId: toNum(r.employment_id),
        name: (r.profile && r.profile.name) || '',
        job: toNum(r.job),
        jobLabel: STAFF_JOB_LABELS[toNum(r.job)] || '员工',
        workSec: toNum(r.work_sec),
        baseWage: toNum(r.base_wage),
        claimedAt: toNum(r.claimed_at),
        claimableRewards: (Array.isArray(r.claimable_rewards) ? r.claimable_rewards : []).map(formatItemBrief).filter(i => i.id > 0),
    }));

    const candidates = (Array.isArray(candidatesReply && candidatesReply.candidates) ? candidatesReply.candidates : []).map(c => ({
        gid: toNum(c.target && c.target.gid),
        name: getNpcStaffName(c.working_job, c.cfg_id, (c.target && c.target.name) || '') || `候选 #${toNum(c.target && c.target.gid)}`,
        source: toNum(c.target && c.target.source) || 2,
        cfgId: toNum(c.cfg_id),
        state: toNum(c.state), // 1=可雇佣, 2=工作中, 3=冷却中
        workingJob: toNum(c.working_job),
        shopName: (c.shop && c.shop.name) || '',
        shopLevel: toNum(c.shop && c.shop.level),
        buffs: (Array.isArray(c.buffs) ? c.buffs : []).map(formatStaffBuff),
        hireCosts: (Array.isArray(c.hire_costs) ? c.hire_costs : []).map(h => ({
            tierId: toNum(h.tier_id),
            tierName: getStaffTierName(h.tier_id),
            wage: toNum(h.wage),
            hireSec: toNum(h.hire_sec),
        })),
    })).sort((a, b) => {
        const aAvail = a.state === 1 ? 1 : 0;
        const bAvail = b.state === 1 ? 1 : 0;
        if (bAvail !== aAvail) return bAvail - aAvail;
        const aMaxGrade = a.buffs.reduce((m, x) => Math.max(m, x.grade || 0), 0);
        const bMaxGrade = b.buffs.reduce((m, x) => Math.max(m, x.grade || 0), 0);
        if (bMaxGrade !== aMaxGrade) return bMaxGrade - aMaxGrade;
        return (b.buffs.length - a.buffs.length);
    });

    return {
        maxStaffs: toNum(employer.max_staffs),
        quotas,
        staffs,
        activeBuffs,
        todayBuffs,
        hireState: toNum(employee.hire_state),
        activeEmployments,
        historyEmployments,
        unclaimedWageIds: historyEmployments.filter(e => e.status === EMPLOYMENT_STATE.UNCLAIMED).map(e => e.employmentId),
        records,
        unclaimedRewardIds: records.filter(r => r.claimedAt === 0 && r.claimableRewards.length > 0).map(r => r.employmentId),
        candidates,
        fetchedAt: Date.now(),
    };
}

/** 构造装修/布局子面板完整视图 */
function buildDecorView(restaurant, layoutSetReply, inventoryReply, rewardsReply) {
    const score = (restaurant && restaurant.score) || {};
    const layout = (restaurant && restaurant.layout) || {};
    const expansion = (layoutSetReply && layoutSetReply.expansion) || (restaurant && restaurant.expansion) || {};

    const layoutSet = (layoutSetReply && layoutSetReply.layout_set) || {};
    const briefs = (Array.isArray(layoutSet.briefs) ? layoutSet.briefs : []).map(b => ({
        layoutId: toNum(b.layout_id),
        name: String(b.name || getLayoutSchemeName(b.layout_id)),
        active: !!b.active,
        hasSavedLayout: !!b.has_saved_layout,
        lastSaveAtMs: normalizeMs(b.last_save_at),
        version: toNum(b.version),
    }));
    const products = (Array.isArray(layoutSetReply && layoutSetReply.products) ? layoutSetReply.products : []).map(p => ({
        layoutId: toNum(p.layout_id),
        unlocked: !!p.unlocked,
        buyCosts: (Array.isArray(p.buy_costs) ? p.buy_costs : []).map(formatItemBrief).filter(i => i.id > 0),
    }));

    const placedFurnitures = (Array.isArray(layout.furnitures) ? layout.furnitures : [])
        .map(f => normalizeFurnitureItem(f, true))
        .filter(f => f.instanceId > 0);
    const inventoryFurnitures = (Array.isArray(inventoryReply && inventoryReply.furnitures) ? inventoryReply.furnitures : [])
        .map(f => normalizeFurnitureItem(f, false))
        .filter(f => f.instanceId > 0);

    const levelRewards = (Array.isArray(rewardsReply && rewardsReply.levels) ? rewardsReply.levels : []).map(lv => ({
        level: toNum(lv.level),
        requiredScore: toNum(lv.required_score),
        reached: toNum(score.decor_level) >= toNum(lv.level),
        buffs: (Array.isArray(lv.buffs) ? lv.buffs : []).map(b => ({
            type: toNum(b.type),
            typeLabel: BUFF_TYPE_LABELS[toNum(b.type)] || `增益 #${toNum(b.type)}`,
            effectValue: toNum(b.effect_value),
        })),
    }));

    const normalizeShopGood = (g, kind) => {
        const goodsId = toNum(g && g.id);
        const itemId = toNum(g && g.item_id);
        const boughtNum = toNum(g && g.bought_num);
        const limitCount = toNum(g && g.limit_count);
        const price = toNum(g && g.price);
        const discountPrice = toNum(g && g.discount_price);
        const finalPrice = discountPrice > 0 && discountPrice < price ? discountPrice : price;
        const unlocked = !!(g && g.unlocked);
        const owned = !!(g && g.owned);
        const soldOut = limitCount > 0 && boughtNum >= limitCount;
        return {
            goodsId,
            itemId,
            kind,
            name: getFurnitureName(itemId),
            itemCount: Math.max(1, toNum(g && g.item_count)),
            price: finalPrice,
            originalPrice: price,
            boughtNum,
            limitCount,
            unlocked,
            owned,
            soldOut,
            canBuy: goodsId > 0 && unlocked && !soldOut && !(kind === 'skin' && owned),
        };
    };

    const furnitureGoods = (Array.isArray(inventoryReply && inventoryReply.furniture_goods) ? inventoryReply.furniture_goods : [])
        .map(g => normalizeShopGood(g, 'furniture'))
        .filter(g => g.goodsId > 0);
    const skinGoods = (Array.isArray(inventoryReply && inventoryReply.skin_goods) ? inventoryReply.skin_goods : [])
        .map(g => normalizeShopGood(g, 'skin'))
        .filter(g => g.goodsId > 0);

    return {
        score: {
            totalScore: toNum(score.total_score),
            furnitureScore: toNum(score.furniture_score),
            expansionScore: toNum(score.expansion_score),
            skinScore: toNum(score.skin_score),
            decorLevel: toNum(score.decor_level),
            nextDecorLevelScore: toNum(score.next_decor_level_score),
            buffs: (Array.isArray(score.buffs) ? score.buffs : []).map(b => ({
                type: toNum(b.type),
                typeLabel: BUFF_TYPE_LABELS[toNum(b.type)] || `增益 #${toNum(b.type)}`,
                effectValue: toNum(b.effect_value),
            })),
        },
        expansion: {
            x: toNum(expansion.x),
            y: toNum(expansion.y),
            count: toNum(expansion.count),
        },
        activeLayoutId: toNum(layoutSet.active_layout_id) || toNum(layout.layout_id),
        layouts: briefs,
        layoutProducts: products,
        placedFurnitures,
        inventoryFurnitures,
        furnitureGoods,
        skinGoods,
        skinCount: Array.isArray(inventoryReply && inventoryReply.skin_ids) ? inventoryReply.skin_ids.length : 0,
        levelRewards,
        fetchedAt: Date.now(),
    };
}

const STUDY_STATE_LABELS = {
    [STUDY_STATE.LEARNING]: '学艺中',
    [STUDY_STATE.DONE]: '待结算',
    [STUDY_STATE.SETTLED]: '已结算',
};

/** 构造独立「学艺/偷师」子面板视图 */
function buildStudyView(dispatchesReply, hostLearnersReply, friendsList = [], nowMs = Date.now(), extraFriendNames = null) {
    const friendNameMap = new Map();
    if (extraFriendNames instanceof Map) {
        for (const [k, v] of extraFriendNames.entries()) {
            const fgid = toNum(k);
            const fname = String(v || '').trim();
            if (fgid > 0 && fname) friendNameMap.set(fgid, fname);
        }
    } else if (extraFriendNames && typeof extraFriendNames === 'object') {
        for (const [k, v] of Object.entries(extraFriendNames)) {
            const fgid = toNum(k);
            const fname = String(v || '').trim();
            if (fgid > 0 && fname) friendNameMap.set(fgid, fname);
        }
    }
    for (const f of (Array.isArray(friendsList) ? friendsList : [])) {
        const fgid = toNum(f && f.gid);
        const fname = String((f && (f.remark || f.name)) || '').trim();
        if (fgid > 0 && fname) friendNameMap.set(fgid, fname);
    }

    const dispatches = (Array.isArray(dispatchesReply && dispatchesReply.records) ? dispatchesReply.records : []).map(r => {
        const dispatchId = toNum(r.dispatch_id);
        const state = toNum(r.state);
        const hostGid = toNum(r.host_gid);
        const dishId = toNum(r.dish_id);
        const learnedSec = toNum(r.learned_sec);
        const planStudySec = toNum(r.plan_study_sec);
        const startAtMs = normalizeMs(r.start_at);
        const recallReadyAtMs = normalizeMs(r.recall_ready_at);
        const tuitionCost = formatItemBrief(r.tuition);
        // 对齐官方客户端 rstboot：LEARNING(1)/DONE(2) 且无学费账单时，DONE 或学满或过冷却均可走 RecallStudy 召回结算；
        // 有学费账单（被驱逐计费）则只能走 PayStudyTuition 交学费结算。
        const isActive = state === STUDY_STATE.LEARNING || state === STUDY_STATE.DONE;
        const hasTuition = tuitionCost.count > 0;
        const studyTimeFinished = (planStudySec > 0 && learnedSec >= planStudySec)
            || (startAtMs > 0 && planStudySec > 0 && nowMs >= startAtMs + planStudySec * 1000);
        const canRecall = isActive && !hasTuition && (
            state === STUDY_STATE.DONE
            || studyTimeFinished
            || recallReadyAtMs === 0
            || recallReadyAtMs <= nowMs
        );
        const canPayTuition = isActive && hasTuition;
        return {
            dispatchId,
            state,
            stateLabel: STUDY_STATE_LABELS[state] || '未知',
            hostGid,
            hostName: friendNameMap.get(hostGid) || '',
            hostType: toNum(r.host_type),
            dishId,
            dishName: getDishName(dishId),
            learnedSec,
            planStudySec,
            expectedProficiency: toNum(r.expected_proficiency),
            pendingProficiency: toNum(r.pending_proficiency),
            gainedProficiency: toNum(r.gained_proficiency),
            protectionEndAtMs: normalizeMs(r.protection_end_at),
            recallReadyAtMs,
            tuition: tuitionCost.count > 0 ? tuitionCost : null,
            endReason: toNum(r.end_reason),
            canRecall,
            canPayTuition,
        };
    }).filter(r => r.dispatchId > 0);

    const hostLearners = (Array.isArray(hostLearnersReply && hostLearnersReply.learners) ? hostLearnersReply.learners : []).map(entry => {
        const lr = entry && entry.learner;
        const dispatchId = toNum(lr && lr.dispatch_id);
        const learnerGid = toNum(lr && lr.profile && lr.profile.gid);
        const dishId = toNum(lr && lr.dish_id);
        const protectionEndAtMs = normalizeMs(lr && lr.protection_end_at);
        const tuition = formatItemBrief(entry && entry.payable_tuition);
        return {
            dispatchId,
            learnerGid,
            name: (lr && lr.profile && lr.profile.name) || `访客 #${learnerGid}`,
            dishId,
            dishName: getDishName(dishId),
            learnedSec: toNum(lr && lr.learned_sec),
            planStudySec: toNum(lr && lr.plan_study_sec),
            protectionEndAtMs,
            inProtection: protectionEndAtMs > nowMs,
            canEvict: dispatchId > 0 && learnerGid > 0 && (protectionEndAtMs === 0 || protectionEndAtMs <= nowMs),
            canExpose: !!(lr && lr.can_expose),
            payableTuition: tuition.count > 0 ? tuition : null,
        };
    }).filter(item => item.dispatchId > 0);

    const studyFriends = (Array.isArray(friendsList) ? friendsList : [])
        .map(f => {
            const gid = toNum(f && f.gid);
            const hostType = toNum(f && f.host_type);
            const isNpc = hostType === 1 || hostType === 3;
            const rst = f && f.restaurant;
            const rstBrief = (rst && rst.restaurant) || null;
            const study = rst && rst.study;
            const social = rst && rst.social;
            const rawName = String((f && (f.remark || f.name)) || friendNameMap.get(gid) || '').trim();
            const restaurantName = String((rstBrief && rstBrief.name) || '').trim();
            const restaurantLevel = toNum((rstBrief && rstBrief.level) || (rst && rst.level));
            return {
                gid,
                hostType,
                isNpc,
                name: rawName || (isNpc ? `NPC 餐厅 #${gid}` : `好友 #${gid}`),
                restaurantName,
                restaurantLevel,
                canStudy: !!(study && study.can_study),
                receptionFree: toNum(study && study.reception_free),
                canMooch: !!(social && social.can_mooch),
                canCleanTrash: !!(social && social.can_clean_trash),
            };
        })
        .filter(f => f.gid > 0 && (f.canStudy || f.receptionFree > 0 || f.canMooch || f.canCleanTrash || (f.isNpc && f.restaurantLevel > 0)))
        .sort((a, b) => Number(b.canStudy) - Number(a.canStudy)
            || Number(b.receptionFree > 0) - Number(a.receptionFree > 0)
            || b.restaurantLevel - a.restaurantLevel
            || Number(a.isNpc) - Number(b.isNpc));

    return {
        dispatches,
        hostLearners,
        studyFriends,
        dailyTuitionEarned: formatItemBrief(hostLearnersReply && hostLearnersReply.daily_tuition_earned),
        dailyTuitionCap: formatItemBrief(hostLearnersReply && hostLearnersReply.daily_tuition_cap),
        fetchedAt: Date.now(),
    };
}

function decodeCoreItemBytes(raw) {
    if (!raw) return null;
    if (typeof raw === 'object' && !Buffer.isBuffer(raw) && !(raw instanceof Uint8Array)) {
        return formatItemBrief(raw);
    }
    try {
        if (types && types.CoreItem) {
            return formatItemBrief(types.CoreItem.decode(raw));
        }
    } catch { /* ignore */ }
    return null;
}

function decodeLimitBytes(raw) {
    if (!raw) return { boughtCount: 0, limitCount: 0 };
    if (typeof raw === 'object' && !Buffer.isBuffer(raw) && !(raw instanceof Uint8Array)) {
        return {
            boughtCount: toNum(raw.bought_count ?? raw.current_count),
            limitCount: toNum(raw.limit_count ?? raw.max_count),
        };
    }
    try {
        if (types && types.PurchaseLimit) {
            const d = types.PurchaseLimit.decode(raw);
            return { boughtCount: toNum(d.bought_count), limitCount: toNum(d.limit_count) };
        }
    } catch { /* ignore */ }
    return { boughtCount: 0, limitCount: 0 };
}

/** 构造餐厅商城（slot=8 礼包商店 / slot=9 限时商店）视图 */
function buildMallView(giftReply, limitedReply) {
    const parseGoods = (reply, slotType, slotLabel) => (Array.isArray(reply && reply.goods) ? reply.goods : []).map(g => {
        const goodsId = toNum(g && g.goods_id);
        const price = decodeCoreItemBytes(g && g.price);
        const limit = decodeLimitBytes(g && g.limit);
        const rewards = (Array.isArray(g && g.item_ids) ? g.item_ids : [])
            .map(decodeCoreItemBytes)
            .filter(it => it && it.id > 0);
        const isAd = toNum(g && g.ad_id) > 0 || !!(g && g.ad_only);
        const isFree = !!(g && g.is_free) || !price || price.count <= 0;
        const soldOut = limit.limitCount > 0 && limit.boughtCount >= limit.limitCount;
        return {
            goodsId,
            slotType,
            slotLabel,
            name: String((g && g.name) || (rewards[0] && rewards[0].name) || `礼包 #${goodsId}`),
            isFree,
            isAd,
            price: price && price.count > 0 ? price : null,
            rewards,
            boughtCount: limit.boughtCount,
            limitCount: limit.limitCount,
            soldOut,
            canBuy: goodsId > 0 && !soldOut && !isAd,
        };
    }).filter(g => g.goodsId > 0);

    return {
        giftGoods: parseGoods(giftReply, 8, '餐厅礼包商店'),
        limitedGoods: parseGoods(limitedReply, 9, '餐厅限时商店'),
        fetchedAt: Date.now(),
    };
}

/**
 * 分析餐厅原始快照。
 * @param {object|null} restaurant GetRestaurantReply.restaurant
 * @param {object} [extras] { employOverview, employmentRecords, recipeOverview, taskReply }
 * @param {number} [nowMs]
 */
// PC QQ rstRes/b9fd1 的 RSTRestaurantLevel 是累计经验，界面按本级差额展示。
const levels = require('../gameConfig/RestaurantLevel.json');
function restaurantProgress(level, total, limit) {
    if (!level || !levels[level - 1]) return null;
    let index = level - 1;
    while (index > 0 && total < levels[index].exp) index--;
    const current = Math.max(0, total - levels[index].exp);
    const max = level >= (limit || levels.length);
    if (!max && !levels[index + 1]) return null;
    const needed = max ? 0 : levels[index + 1].exp - levels[index].exp;
    return { current, needed, max, percent: max ? 100 : Math.min(100, Math.floor(100 * current / needed)) };
}

function analyzeRestaurant(restaurant, extras = {}, nowMs = Date.now()) {
    const status = toNum(restaurant && restaurant.status);
    const profile = (restaurant && restaurant.profile) || null;
    const level = toNum(profile?.level) || toNum(extras.basic?.restaurantLevel);
    const exp = toNum(profile && Object.hasOwn(profile, 'exp') ? profile.exp : extras.basic?.restaurantExp);
    const created = status === RESTAURANT_STATUS.CREATED
        || (status === RESTAURANT_STATUS.UNKNOWN && !!profile && (toNum(profile.level) > 0 || !!profile.name));

    const mainSlots = ((restaurant && restaurant.dish_slots && restaurant.dish_slots.main_slot) || [])
        .map(s => normalizeDishSlot(s, 1));
    const sideSlots = ((restaurant && restaurant.dish_slots && restaurant.dish_slots.side_slot) || [])
        .map(s => normalizeDishSlot(s, 2));
    const allSlots = [...mainSlots, ...sideSlots];

    const openOrdersRaw = (restaurant && Array.isArray(restaurant.open_orders)) ? restaurant.open_orders : [];
    const openOrders = openOrdersRaw.map(o => {
        const checkoutAtMs = normalizeMs(o.checkout_at_ms);
        return {
            orderId: toNum(o.order_id),
            placeId: toNum(o.place_id),
            mainDishId: toNum(o.main_dish_id),
            sideDishId: toNum(o.side_dish_id),
            createdAtMs: normalizeMs(o.created_at_ms),
            checkoutAtMs,
            ready: checkoutAtMs > 0 && checkoutAtMs <= nowMs,
        };
    }).filter(o => o.orderId > 0);

    const readyOrders = openOrders.filter(o => o.ready);
    const futureCheckouts = openOrders
        .filter(o => !o.ready && o.checkoutAtMs > nowMs)
        .map(o => o.checkoutAtMs);
    const nextCheckoutAtMs = futureCheckouts.length ? Math.min(...futureCheckouts) : 0;

    const social = (restaurant && restaurant.social) || {};
    const trashes = (Array.isArray(social.trashes) ? social.trashes : [])
        .map(t => ({
            trashId: toNum(t.trash_id),
            placerGid: toNum(t.placer_gid),
            appearanceId: toNum(t.appearance_id),
        }))
        .filter(t => t.trashId > 0);
    const socialItems = (Array.isArray(social.social_items) ? social.social_items : [])
        .map(s => {
            const itemId = toNum(s.item_id);
            const itemMeta = itemId > 0 ? getItemById(itemId) : null;
            return {
                instanceId: toNum(s.instance_id),
                itemId,
                name: (itemMeta && itemMeta.name) || (itemId > 0 ? `道具 #${itemId}` : '社交道具'),
                placerGid: toNum(s.placer_gid),
                expiresAtMs: normalizeMs(s.expires_at),
                x: toNum(s.x),
                y: toNum(s.y),
                placerAvatarUrl: String(s.placer_avatar_url || ''),
            };
        })
        .filter(s => s.instanceId > 0);

    const rawExpansion = (restaurant && restaurant.expansion) || {};
    const expansion = {
        x: toNum(rawExpansion.x),
        y: toNum(rawExpansion.y),
        count: toNum(rawExpansion.count),
    };

    const rawLayout = (restaurant && restaurant.layout) || {};
    const layout = {
        layoutId: toNum(rawLayout.layout_id),
        name: String(rawLayout.name || getLayoutSchemeName(rawLayout.layout_id)),
        active: !!rawLayout.active,
        furnitures: (Array.isArray(rawLayout.furnitures) ? rawLayout.furnitures : [])
            .map(f => normalizeFurnitureItem(f, true))
            .filter(f => f.instanceId > 0 || f.itemId > 0),
        covers: (Array.isArray(rawLayout.covers) ? rawLayout.covers : [])
            .map(c => ({
                itemId: toNum(c && c.item_id),
                cellIds: (Array.isArray(c && c.cell_ids) ? c.cell_ids : []).map(toNum),
            }))
            .filter(c => c.itemId > 0),
    };

    const staffs = ((restaurant && Array.isArray(restaurant.staffs)) ? restaurant.staffs : []).map(s => {
        const job = toNum(s.job);
        const cfgId = toNum(s.cfg_id);
        return {
            staffId: toNum(s.staff_id),
            employmentId: toNum(s.employment_id),
            name: getNpcStaffName(job, cfgId, (s.profile && s.profile.name) || '') || `员工 #${toNum(s.staff_id)}`,
            gid: toNum(s.profile && s.profile.gid),
            job,
            jobLabel: STAFF_JOB_LABELS[job] || '未分配',
            endAtMs: normalizeMs(s.end_at),
            pendingTrustChecks: (Array.isArray(s.trust_checks) ? s.trust_checks : [])
                .filter(tc => toNum(tc.next_action) === 2 || toNum(tc.next_action) === 3)
                .map(tc => ({
                    checkId: toNum(tc.check_id),
                    nextAction: toNum(tc.next_action),
                    deadlineAtMs: normalizeMs(tc.deadline_at),
                })),
        };
    });

    const learners = ((restaurant && Array.isArray(restaurant.learners)) ? restaurant.learners : []).map(l => ({
        dispatchId: toNum(l.dispatch_id),
        gid: toNum(l.profile && l.profile.gid),
        name: (l.profile && l.profile.name) || `访客 #${toNum(l.profile && l.profile.gid)}`,
        dishId: toNum(l.dish_id),
        dishName: getDishName(toNum(l.dish_id)),
        learnedSec: toNum(l.learned_sec),
        planStudySec: toNum(l.plan_study_sec),
        protectionEndAtMs: normalizeMs(l.protection_end_at),
        canExpose: !!l.can_expose,
    }));

    const score = (restaurant && restaurant.score) || {};
    const forecast = (restaurant && restaurant.business_forecast) || {};
    const offline = (restaurant && restaurant.offline_settlement) || {};

    // 雇佣/打工信息
    const employOverview = extras.employOverview || null;
    const employeeState = (employOverview && employOverview.employee_state) || {};
    const employerState = (employOverview && employOverview.employer_state) || {};
    const wageHistory = Array.isArray(employeeState.history) ? employeeState.history : [];
    const unclaimedWages = wageHistory
        .filter(e => toNum(e.status) === EMPLOYMENT_STATE.UNCLAIMED && toNum(e.employment_id) > 0)
        .map(e => ({
            employmentId: toNum(e.employment_id),
            shopName: (e.shop && e.shop.name) || '',
            wage: toNum(e.settled_wage || e.actual_wage || e.expect_wage),
        }));

    const recordsReply = extras.employmentRecords || null;
    const employmentRecords = Array.isArray(recordsReply && recordsReply.records) ? recordsReply.records : [];
    const unclaimedEmploymentRewards = employmentRecords
        .filter(r => toNum(r.employment_id) > 0 && toNum(r.claimed_at) === 0
            && Array.isArray(r.claimable_rewards) && r.claimable_rewards.length > 0)
        .map(r => ({
            employmentId: toNum(r.employment_id),
            staffName: (r.profile && r.profile.name) || '',
            rewards: r.claimable_rewards.map(formatItemBrief).filter(item => item.id > 0),
        }));

    // 菜谱进度（严格对齐官方 RecipeState：1=可研发，2=已掌握，3=等级锁定，4=研发中）
    const recipeOverview = extras.recipeOverview || null;
    const cuisineId = toNum(recipeOverview && recipeOverview.cuisine_id);
    const restockThresholdPermyriad = toNum(recipeOverview && recipeOverview.settings && recipeOverview.settings.restock_threshold_permyriad) || 2500;
    const restockRatioThreshold = Math.max(0.05, Math.min(0.95, restockThresholdPermyriad / 10000));
    const recipeEntries = recipeOverview && recipeOverview.recipes && typeof recipeOverview.recipes === 'object'
        ? Object.values(recipeOverview.recipes)
        : [];
    const masteredCount = recipeEntries.filter(r => toNum(r && r.recipe_state) === RECIPE_STATE.MASTERED).length;
    const researchableDishIds = recipeEntries
        .filter(r => toNum(r && r.recipe_state) === RECIPE_STATE.RESEARCHABLE && toNum(r && r.dish_id) > 0)
        .map(r => toNum(r.dish_id))
        .sort((a, b) => a - b);
    const researchingRecipes = recipeEntries
        .filter(r => r && (toNum(r.recipe_state) === RECIPE_STATE.RESEARCHING
            || (r.research_progress && normalizeMs(r.research_progress.end_at_ms) > nowMs)))
        .map(r => ({
            dishId: toNum(r.dish_id),
            endAtMs: normalizeMs(r.research_progress && r.research_progress.end_at_ms),
        }));
    const popupUnshownDishIds = recipeEntries
        .filter(r => r && r.research_progress && r.research_progress.popup_unshown === true && toNum(r.dish_id) > 0)
        .map(r => toNum(r.dish_id));

    // 待处理信任抽检（包含自家在岗员工与自己在好友家打工中的抽检）
    const pendingTrustChecks = [];
    const seenChecks = new Set();
    const collectChecks = (employmentId, checks, role) => {
        const eid = toNum(employmentId);
        if (eid <= 0 || !Array.isArray(checks)) return;
        for (const tc of checks) {
            const cid = toNum(tc && tc.check_id);
            const nextAction = toNum(tc && tc.next_action);
            if (cid <= 0 || (nextAction !== TRUST_CHECK_ACTION.DECIDE && nextAction !== TRUST_CHECK_ACTION.VIEW_RESULT)) continue;
            const key = `${eid}:${cid}:${nextAction}`;
            if (seenChecks.has(key)) continue;
            seenChecks.add(key);
            pendingTrustChecks.push({
                employmentId: eid,
                checkId: cid,
                nextAction,
                role,
                deadlineAtMs: normalizeMs(tc.deadline_at),
            });
        }
    };
    for (const s of (restaurant && Array.isArray(restaurant.staffs)) ? restaurant.staffs : []) {
        collectChecks(s.employment_id, s.trust_checks, 'employer');
    }
    for (const emp of Array.isArray(employeeState.active) ? employeeState.active : []) {
        collectChecks(emp.employment_id, emp.trust_checks, 'employee');
    }

    // 学艺与来访偷师摘要
    const dispatchesRaw = Array.isArray(extras.studyDispatches && extras.studyDispatches.records)
        ? extras.studyDispatches.records
        : [];
    const studyDispatches = dispatchesRaw.map(r => {
        const state = toNum(r.state);
        const learnedSec = toNum(r.learned_sec);
        const planStudySec = toNum(r.plan_study_sec);
        const startAtMs = normalizeMs(r.start_at);
        const recallReadyAtMs = normalizeMs(r.recall_ready_at);
        const hasTuition = toNum(r.tuition && r.tuition.count) > 0;
        const studyTimeFinished = (planStudySec > 0 && learnedSec >= planStudySec)
            || (startAtMs > 0 && planStudySec > 0 && nowMs >= startAtMs + planStudySec * 1000);
        const canRecallNow = !hasTuition && (
            state === STUDY_STATE.DONE
            || (state === STUDY_STATE.LEARNING && studyTimeFinished && (recallReadyAtMs === 0 || recallReadyAtMs <= nowMs))
        );
        return {
            dispatchId: toNum(r.dispatch_id),
            state,
            hostGid: toNum(r.host_gid),
            dishId: toNum(r.dish_id),
            learnedSec,
            planStudySec,
            hasTuition,
            canRecallNow,
        };
    }).filter(r => r.dispatchId > 0);
    const activeStudyCount = studyDispatches.filter(r => r.state === STUDY_STATE.LEARNING || r.state === STUDY_STATE.DONE).length;
    const recallableDispatchIds = studyDispatches.filter(r => r.canRecallNow).map(r => r.dispatchId);

    const hostLearnersRaw = Array.isArray(extras.hostLearners && extras.hostLearners.learners)
        ? extras.hostLearners.learners
        : [];
    const evictableLearners = hostLearnersRaw
        .map(h => {
            const lr = h && h.learner;
            const dispatchId = toNum(lr && lr.dispatch_id);
            const learnerGid = toNum(lr && lr.profile && lr.profile.gid);
            const protectionEndAtMs = normalizeMs(lr && lr.protection_end_at);
            return {
                dispatchId,
                learnerGid,
                name: (lr && lr.profile && lr.profile.name) || `访客 #${learnerGid}`,
                dishId: toNum(lr && lr.dish_id),
                dishName: getDishName(toNum(lr && lr.dish_id)),
                protectionEndAtMs,
                payableTuition: toNum(h && h.payable_tuition && h.payable_tuition.count),
                canEvictNow: dispatchId > 0 && learnerGid > 0 && (protectionEndAtMs === 0 || protectionEndAtMs <= nowMs),
            };
        })
        .filter(item => item.canEvictNow);

    const taskSummary = extras.taskReply ? summarizeTasks(extras.taskReply) : null;

    const totalRemaining = allSlots.reduce((sum, s) => sum + s.remaining, 0);
    const totalCapacity = allSlots.reduce((sum, s) => sum + s.capacity, 0);
    const soldOutCount = allSlots.filter(s => s.soldOut).length;
    const lowStockCount = allSlots.filter(s => s.lowStock).length;
    const minStockThreshold = Math.max(0, toNum(extras.restockConfig && extras.restockConfig.minStockThreshold));
    const restockNeededSlots = allSlots.filter((s) => {
        if (!s.unlocked || s.dishId <= 0 || s.capacity <= 0 || s.remaining >= s.capacity) return false;
        if (minStockThreshold > 0) return s.remaining <= 0 || s.remaining < minStockThreshold;
        return s.remaining <= 0 || (s.remaining / s.capacity) <= restockRatioThreshold;
    });

    const readyOrderIds = readyOrders.map(o => o.orderId);
    const trashIds = trashes.map(t => t.trashId);
    const socialItemIds = socialItems.map(s => s.instanceId);
    const unclaimedWageIds = unclaimedWages.map(w => w.employmentId);
    const unclaimedRewardIds = unclaimedEmploymentRewards.map(r => r.employmentId);

    const hasWork = created && (
        readyOrderIds.length > 0
        || trashIds.length > 0
        || socialItemIds.length > 0
        || unclaimedWageIds.length > 0
        || unclaimedRewardIds.length > 0
        || (taskSummary ? taskSummary.claimableCount > 0 : false)
    );

    const parts = [];
    if (!created) {
        parts.push('尚未开通餐厅');
    } else {
        if (readyOrderIds.length) parts.push(`待结算订单 ${readyOrderIds.length}`);
        if (trashIds.length) parts.push(`待清垃圾 ${trashIds.length}`);
        if (socialItemIds.length) parts.push(`社交道具 ${socialItemIds.length}`);
        if (unclaimedWageIds.length) parts.push(`待领薪水 ${unclaimedWageIds.length}`);
        if (unclaimedRewardIds.length) parts.push(`待领雇佣奖 ${unclaimedRewardIds.length}`);
        if (soldOutCount) parts.push(`售罄菜槽 ${soldOutCount}`);
        if (!parts.length) parts.push('营业平稳');
    }

    return {
        created,
        status,
        profile: {
            name: String((profile && profile.name) || '我的餐厅'),
            level, exp,
            progress: restaurantProgress(level, exp, toNum(extras.basic?.maxRestaurantLevel)),
            createdAtMs: normalizeMs(profile && profile.created_at),
            characterId: toNum(profile && profile.character_id),
        },
        cuisine: {
            id: cuisineId,
            name: CUISINE_NAMES[cuisineId] || (cuisineId > 0 ? `菜系 #${cuisineId}` : '未选菜系'),
            totalRecipes: recipeEntries.length,
            masteredCount,
            researchableCount: researchableDishIds.length,
            researchableDishIds,
            researchingCount: researchingRecipes.length,
            researchingRecipes,
            popupUnshownDishIds,
        },
        score: {
            totalScore: toNum(score.total_score),
            furnitureScore: toNum(score.furniture_score),
            expansionScore: toNum(score.expansion_score),
            skinScore: toNum(score.skin_score),
            decorLevel: toNum(score.decor_level),
            nextDecorLevelScore: toNum(score.next_decor_level_score),
        },
        expansion,
        layout,
        forecast: {
            sellOutAtMs: normalizeMs(forecast.sell_out_at_ms),
            coinPerHour: toNum(forecast.coin_per_hour),
            expPerHour: toNum(forecast.exp_per_hour),
            ordersPerHour: toNum(forecast.orders_per_hour),
        },
        offlineSettlement: {
            offlineSeconds: toNum(offline.offline_seconds),
            mainSoldCount: toNum(offline.main_sold_count),
            sideSoldCount: toNum(offline.side_sold_count),
            coin: toNum(offline.coin),
            exp: toNum(offline.exp),
        },
        dishSlots: {
            main: mainSlots,
            side: sideSlots,
            totalRemaining,
            totalCapacity,
            soldOutCount,
            lowStockCount,
            restockRatioThreshold,
            restockNeededCount: restockNeededSlots.length,
            restockNeededSlots,
        },
        orders: {
            openCount: openOrders.length,
            readyCount: readyOrderIds.length,
            readyOrderIds,
            nextCheckoutAtMs,
            list: openOrders,
        },
        social: {
            trashCount: trashIds.length,
            trashIds,
            trashes,
            socialItemCount: socialItemIds.length,
            socialItemIds,
            socialItems,
            canCleanTrash: !!social.can_clean_trash,
        },
        staffs,
        maxStaffs: toNum(employerState.max_staffs),
        learners,
        employment: {
            hireState: toNum(employeeState.hire_state),
            activeCount: Array.isArray(employeeState.active) ? employeeState.active.length : 0,
            unclaimedWages,
            unclaimedWageIds,
            unclaimedEmploymentRewards,
            unclaimedRewardIds,
        },
        tasks: taskSummary,
        pendingTrustChecks,
        study: {
            activeCount: activeStudyCount,
            dispatches: studyDispatches,
            recallableDispatchIds,
            evictableLearners,
            dailyTuitionEarned: toNum(extras.hostLearners && extras.hostLearners.daily_tuition_earned && extras.hostLearners.daily_tuition_earned.count),
            dailyTuitionCap: toNum(extras.hostLearners && extras.hostLearners.daily_tuition_cap && extras.hostLearners.daily_tuition_cap.count),
        },
        readyOrderIds,
        trashIds,
        socialItemIds,
        unclaimedWageIds,
        unclaimedRewardIds,
        nextCheckoutAtMs,
        hasWork,
        label: parts.join(' / '),
    };
}

/** 生成给前端 RestaurantPanel.vue 的只读视图 */
function buildPanelView(analysis, dailyState = null, meta = {}) {
    if (!analysis) {
        return {
            available: false,
            created: false,
            label: '暂无餐厅数据',
            error: meta.error || '',
            daily: dailyState,
        };
    }
    return {
        available: true,
        created: analysis.created,
        status: analysis.status,
        label: analysis.label,
        coin: typeof meta.coin === 'number' && Number.isFinite(meta.coin) ? Math.max(0, Math.floor(meta.coin)) : null,
        profile: analysis.profile,
        cuisine: analysis.cuisine,
        score: analysis.score,
        expansion: analysis.expansion,
        layout: analysis.layout,
        forecast: analysis.forecast,
        offlineSettlement: analysis.offlineSettlement,
        dishSlots: analysis.dishSlots,
        orders: {
            openCount: analysis.orders.openCount,
            readyCount: analysis.orders.readyCount,
            nextCheckoutAtMs: analysis.orders.nextCheckoutAtMs,
        },
        social: {
            trashCount: analysis.social.trashCount,
            socialItemCount: analysis.social.socialItemCount,
            canCleanTrash: analysis.social.canCleanTrash,
            trashes: analysis.social.trashes || [],
            socialItems: analysis.social.socialItems || [],
        },
        staffs: analysis.staffs,
        maxStaffs: analysis.maxStaffs,
        learners: analysis.learners,
        employment: {
            hireState: analysis.employment.hireState,
            activeCount: analysis.employment.activeCount,
            unclaimedWageCount: analysis.employment.unclaimedWageIds.length,
            unclaimedRewardCount: analysis.employment.unclaimedRewardIds.length,
            unclaimedWages: analysis.employment.unclaimedWages,
            unclaimedEmploymentRewards: analysis.employment.unclaimedEmploymentRewards,
        },
        tasks: analysis.tasks,
        pendingTrustCheckCount: (analysis.pendingTrustChecks || []).length,
        study: analysis.study,
        daily: dailyState,
        fetchedAt: Date.now(),
    };
}

module.exports = {
    restaurantProgress,
    STAFF_JOB_LABELS,
    CUISINE_NAMES,
    RECIPE_STATE_LABELS,
    BUFF_TYPE_LABELS,
    getCuisineName,
    getDishMeta,
    getDishName,
    parseDishUnlockLevel,
    getDishUnlockLevel,
    getDishImage,
    resolveFurnitureVisualMeta,
    getIngredientName,
    getItemTabName,
    getBuffName,
    getNpcStaffName,
    getStaffTierName,
    getLayoutSchemeName,
    getZoneName,
    getFurnitureName,
    getTaskDesc,
    summarizeTasks,
    analyzeRestaurant,
    buildPanelView,
    buildBagView,
    buildRecipesView,
    buildStaffView,
    buildDecorView,
    buildStudyView,
    buildMallView,
};
