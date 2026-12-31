/**
 * 餐厅 RPC 收口（对齐 PC QQ 官方客户端 client_1.19.0.2）
 *
 * 与 pasture-api.js 同构：只负责「构造请求 → 发送 → 解码回包」，不含业务决策。
 * 全局场景 ID：GLOBAL_SCENE_ID_RESTAURANT = 3。
 */

const { sendMsgAsync, getUserState } = require('../utils/network');
const { types, waitForProtoReady } = require('../utils/proto');
const { toLong, toNum } = require('../utils/utils');

const RESTAURANT_SERVICE = 'gamepb.restaurantpb.RestaurantService';
const RESTAURANT_RECIPE_SERVICE = 'gamepb.restaurantpb.RestaurantRecipeService';
const RESTAURANT_ORDER_SERVICE = 'gamepb.restaurantpb.RestaurantOrderService';
const RESTAURANT_BUILD_SERVICE = 'gamepb.restaurantpb.RestaurantBuildService';
const RESTAURANT_STAFF_SERVICE = 'gamepb.restaurantpb.RestaurantStaffService';
const RESTAURANT_SOCIAL_SERVICE = 'gamepb.restaurantpb.RestaurantSocialService';
const RESTAURANT_STUDY_SERVICE = 'gamepb.restaurantpb.RestaurantStudyService';
const MALL_SERVICE = 'gamepb.mallpb.MallService';
const SHOP_SERVICE = 'gamepb.shoppb.ShopService';
const TASK_SERVICE = 'gamepb.taskpb.TaskService';
const SHARE_SERVICE = 'gamepb.sharepb.ShareService';
const FRIEND_SERVICE = 'gamepb.friendpb.FriendService';
const VISIT_SERVICE = 'gamepb.visitpb.VisitService';
const ITEM_SERVICE = 'gamepb.itempb.ItemService';
const ACTIVITY_SERVICE = 'gamepb.activitypb.ActivityService';

/** 餐厅全局场景 ID（农场 = 1，牧场 = 2，餐厅 = 3） */
const RESTAURANT_SCENE_ID = 3;
/** 餐厅每日分享 ID（confShareID.RestaurantDayShare = 204） */
const RESTAURANT_DAY_SHARE_ID = 204;
/** 餐厅商城槽位：8 = 餐厅礼包商店，9 = 餐厅限时商店 */
const RESTAURANT_MALL_SLOT_GIFT = 8;
const RESTAURANT_MALL_SLOT_LIMITED = 9;
/** 餐厅核心物品 ID */
const RESTAURANT_COIN_ID = 1034;
const RESTAURANT_SPEEDUP_ID = 1035;
const RESTAURANT_EXP_ID = 1104;

/** 餐厅状态枚举 */
const RESTAURANT_STATUS = {
    UNKNOWN: 0,
    NOT_CREATED: 1,
    CREATED: 2,
};

/** 员工岗位枚举 */
const STAFF_JOB = {
    UNKNOWN: 0,
    COOK: 1,
    WAITER: 2,
    GUARD: 3,
};

/** 打工记录状态枚举 */
const EMPLOYMENT_STATE = {
    UNKNOWN: 0,
    WORKING: 1,
    UNCLAIMED: 2,
    CLAIMED: 3,
};

/** 菜谱状态枚举 */
const RECIPE_STATE = {
    UNKNOWN: 0,
    RESEARCHABLE: 1,
    MASTERED: 2,
    LEVEL_LOCKED: 3,
    RESEARCHING: 4,
};

/** 学艺状态枚举 */
const STUDY_STATE = {
    UNKNOWN: 0,
    LEARNING: 1,
    DONE: 2,
    SETTLED: 3,
};

/** 信任抽检动作与选项枚举 */
const TRUST_CHECK_ACTION = {
    UNKNOWN: 0,
    START: 1,
    DECIDE: 2,
    VIEW_RESULT: 3,
};

const TRUST_CHECK_RECEIVER_OPTION = {
    UNKNOWN: 0,
    TRUST: 1,
    CHECK: 2,
};

/** 常见服务端错误码 */
const RESTAURANT_ERROR_CODES = {
    NOT_CREATED: 1054003,
    SCENE_LOCKED: 1045002,
    INSUFFICIENT_BALANCE: 1000019,
    STUDY_LOCKED: 1054101,
    STUDY_SLOT_FULL: 1054105,
    STUDY_HOST_FULL: 1054106,
    STUDY_IN_PROTECTION: 1054109,
    STUDY_RECALL_EARLY: 1054110,
    RECIPE_TRIAL_REQUIRED: 1054208,
    RECIPE_RESEARCH_BUSY: 1054218,
    STAFF_NOT_UNLOCKED: 1054347,
    STAFF_NO_PENDING_WAGE: 1054321,
    STAFF_WAGE_ALREADY_CLAIMED: 1054330,
};

async function sendRestaurantRequest(service, method, ReqType, ReplyType, payloadObj = {}, options = {}) {
    if (!require('./scene-state').canPlay(getUserState(), RESTAURANT_SCENE_ID)) {
        throw new Error('餐厅未开放或已关闭');
    }
    await waitForProtoReady();
    if (!ReqType || !ReplyType) {
        throw new Error(`餐厅协议类型未就绪: ${service}.${method}`);
    }
    const payload = ReqType.encode(ReqType.create(payloadObj)).finish();
    const reply = await sendMsgAsync(service, method, payload, options.timeout || 20000, options);
    return ReplyType.decode(reply.body);
}

function selfGid() {
    return toNum((getUserState() || {}).gid);
}

// ─── 基础信息（RestaurantService）───

async function getRestaurant(options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_SERVICE, 'GetRestaurant',
        types.RestaurantGetRestaurantRequest, types.RestaurantGetRestaurantReply,
        {}, options
    );
}

async function getRestaurantVisitorView(hostGid, hostType = 0, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_SERVICE, 'GetRestaurantVisitorView',
        types.RestaurantGetRestaurantVisitorViewRequest, types.RestaurantGetRestaurantVisitorViewReply,
        { host_gid: toLong(hostGid), host_type: Number(hostType) || 0 },
        options
    );
}

async function createRestaurant(name, cuisineId = 1, characterId = 1, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_SERVICE, 'CreateRestaurant',
        types.RestaurantCreateRestaurantRequest, types.RestaurantCreateRestaurantReply,
        {
            name: String(name || '').trim(),
            cuisine_id: toLong(cuisineId || 1),
            character_id: toLong(characterId || 1),
        },
        options
    );
}

async function renameRestaurant(name, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_SERVICE, 'RenameRestaurant',
        types.RestaurantRenameRestaurantRequest, types.RestaurantRenameRestaurantReply,
        { name: String(name || '').trim() },
        options
    );
}

async function setRestaurantCharacter(characterId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_SERVICE, 'SetRestaurantCharacter',
        types.RestaurantSetRestaurantCharacterRequest, types.RestaurantSetRestaurantCharacterReply,
        { character_id: toLong(characterId) },
        options
    );
}

// ─── 订单结算（RestaurantOrderService）───

async function processOrders({ orders = [], checkoutOrderIds = [], timestamp = Date.now() } = {}, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_ORDER_SERVICE, 'ProcessOrders',
        types.RestaurantProcessOrdersRequest, types.RestaurantProcessOrdersReply,
        {
            orders: (orders || []).map(o => ({
                place_id: toLong(o.place_id ?? o.placeId),
                client_order_id: toLong(o.client_order_id ?? o.clientOrderId),
            })),
            checkout_order_ids: (checkoutOrderIds || []).map(id => toLong(id)),
            timestamp: toLong(timestamp),
        },
        options
    );
}

// ─── 菜谱与备菜（RestaurantRecipeService）───

async function getAllRecipeProgress(options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_RECIPE_SERVICE, 'GetAllRecipeProgress',
        types.RestaurantGetAllRecipeProgressRequest, types.RestaurantRecipeProgressOverview,
        {}, options
    );
}

async function restockDish({ slot = null, all = false } = {}, options = {}) {
    const payload = {};
    if (all) {
        payload.all = {};
    } else if (slot) {
        payload.slot = {
            slot_id: toLong(slot.slot_id ?? slot.slotId),
            dish_id: toLong(slot.dish_id ?? slot.dishId),
            count: toLong(slot.count),
        };
    }
    return sendRestaurantRequest(
        RESTAURANT_RECIPE_SERVICE, 'RestockDish',
        types.RestaurantRestockDishRequest, types.RestaurantRestockDishReply,
        payload, options
    );
}

async function researchRecipe(dishId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_RECIPE_SERVICE, 'ResearchRecipe',
        types.RestaurantResearchRecipeRequest, types.RestaurantResearchRecipeReply,
        { dish_id: toLong(dishId) },
        options
    );
}

async function replaceDish(slotId, dishId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_RECIPE_SERVICE, 'ReplaceDish',
        types.RestaurantReplaceDishRequest, types.RestaurantReplaceDishReply,
        { slot_id: toLong(slotId), dish_id: toLong(dishId) },
        options
    );
}

async function markResearchPopupViewed(dishId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_RECIPE_SERVICE, 'MarkResearchPopupViewed',
        types.RestaurantMarkResearchPopupViewedRequest, types.RestaurantMarkResearchPopupViewedReply,
        { dish_id: toLong(dishId) },
        options
    );
}

async function markRecipeViewed(dishIds = [], options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_RECIPE_SERVICE, 'MarkRecipeViewed',
        types.RestaurantMarkRecipeViewedRequest, types.RestaurantMarkRecipeViewedReply,
        { dish_ids: (dishIds || []).map(id => toLong(id)) },
        options
    );
}

async function selectCuisine(cuisineId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_RECIPE_SERVICE, 'SelectCuisine',
        types.RestaurantSelectCuisineRequest, types.RestaurantSelectCuisineReply,
        { cuisine_id: toLong(cuisineId) },
        options
    );
}

async function speedUpRecipeResearch(dishId, count = 1, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_RECIPE_SERVICE, 'SpeedUpRecipeResearch',
        types.RestaurantSpeedUpRecipeResearchRequest, types.RestaurantSpeedUpRecipeResearchReply,
        { dish_id: toLong(dishId), count: toLong(Math.max(1, Number(count) || 1)) },
        options
    );
}

async function trialRecipe(dishId, ingredientIds = [], options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_RECIPE_SERVICE, 'TrialRecipe',
        types.RestaurantTrialRecipeRequest, types.RestaurantTrialRecipeReply,
        {
            dish_id: toLong(dishId),
            ingredient_ids: (ingredientIds || []).map(id => toLong(id)),
        },
        options
    );
}

async function revealRecipe(dishId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_RECIPE_SERVICE, 'RevealRecipe',
        types.RestaurantRevealRecipeRequest, types.RestaurantRevealRecipeReply,
        { dish_id: toLong(dishId) },
        options
    );
}

async function recycleDish(slotId, dishId, count = 1, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_RECIPE_SERVICE, 'RecycleDish',
        types.RestaurantRecycleDishRequest, types.RestaurantRecycleDishReply,
        {
            slot_id: toLong(slotId),
            dish_id: toLong(dishId),
            count: toLong(Math.max(1, Number(count) || 1)),
        },
        options
    );
}

// ─── 装扮与布局（RestaurantBuildService）───

async function getDecorLevelRewards(options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_BUILD_SERVICE, 'GetDecorLevelRewards',
        types.RestaurantGetDecorLevelRewardsRequest, types.RestaurantGetDecorLevelRewardsReply,
        {}, options
    );
}

async function getBuildInventory(options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_BUILD_SERVICE, 'GetBuildInventory',
        types.RestaurantGetBuildInventoryRequest, types.RestaurantGetBuildInventoryReply,
        {}, options
    );
}

async function getLayoutSet(options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_BUILD_SERVICE, 'GetLayoutSet',
        types.RestaurantGetLayoutSetRequest, types.RestaurantGetLayoutSetReply,
        {}, options
    );
}

async function getLayout(layoutId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_BUILD_SERVICE, 'GetLayout',
        types.RestaurantGetLayoutRequest, types.RestaurantGetLayoutReply,
        { layout_id: toLong(layoutId) },
        options
    );
}

async function buyLayout(layoutId, expectedCosts = [], options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_BUILD_SERVICE, 'BuyLayout',
        types.RestaurantBuyLayoutRequest, types.RestaurantBuyLayoutReply,
        {
            layout_id: toLong(layoutId),
            expected_costs: (expectedCosts || []).map(item => ({
                id: toLong(item.id),
                count: toLong(item.count),
            })),
        },
        options
    );
}

async function switchLayout(layoutId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_BUILD_SERVICE, 'SwitchLayout',
        types.RestaurantSwitchLayoutRequest, types.RestaurantSwitchLayoutReply,
        { layout_id: toLong(layoutId) },
        options
    );
}

async function renameLayout(layoutId, name, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_BUILD_SERVICE, 'RenameLayout',
        types.RestaurantRenameLayoutRequest, types.RestaurantRenameLayoutReply,
        { layout_id: toLong(layoutId), name: String(name || '').trim() },
        options
    );
}

function encodePlacedFurniturePayload(item) {
    const out = {
        instance_id: toLong(item.instance_id || item.instanceId || 0),
        item_id: toLong(item.item_id || item.itemId || 0),
    };
    const p = item.placement || {};
    out.placement = {
        zone_id: toLong(p.zone_id ?? item.zoneId ?? 0),
        position_x: toLong(p.position_x ?? item.positionX ?? 0),
        position_y: toLong(p.position_y ?? item.positionY ?? 0),
        direction: Number(p.direction ?? item.direction ?? 1) || 1,
    };
    const skinId = Number((item.skin && item.skin.skin_id) ?? item.skinId ?? 0) || 0;
    if (skinId > 0) {
        out.skin = { skin_id: toLong(skinId) };
    }
    return out;
}

function encodeLayoutChangePayload(change = {}) {
    return {
        added: (Array.isArray(change.added) ? change.added : []).map(encodePlacedFurniturePayload),
        updated: (Array.isArray(change.updated) ? change.updated : []).map(encodePlacedFurniturePayload),
        removed_instance_ids: (Array.isArray(change.removed_instance_ids) ? change.removed_instance_ids : []).map(id => toLong(id)),
        covers: (Array.isArray(change.covers) ? change.covers : []).map(c => ({
            item_id: toLong(c.item_id || c.itemId || 0),
            cell_ids: (Array.isArray(c.cell_ids || c.cellIds) ? (c.cell_ids || c.cellIds) : []).map(id => toLong(id)),
        })),
    };
}

async function previewSaveLayout(layoutId, change = {}, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_BUILD_SERVICE, 'PreviewSaveLayout',
        types.RestaurantPreviewSaveLayoutRequest, types.RestaurantPreviewSaveLayoutReply,
        {
            layout_id: toLong(layoutId),
            change: encodeLayoutChangePayload(change),
        },
        options
    );
}

async function saveLayout(layoutId, change = {}, name = '', options = {}) {
    const payload = {
        layout_id: toLong(layoutId),
        change: encodeLayoutChangePayload(change),
    };
    if (name && String(name).trim()) {
        payload.name = String(name).trim();
    }
    return sendRestaurantRequest(
        RESTAURANT_BUILD_SERVICE, 'SaveLayout',
        types.RestaurantSaveLayoutRequest, types.RestaurantSaveLayoutReply,
        payload,
        options
    );
}

async function buyRestaurantShopGoods(goodsId, num = 1, price = 0, options = {}) {
    return sendRestaurantRequest(
        SHOP_SERVICE, 'BuyGoods',
        types.BuyGoodsRequest, types.BuyGoodsReply,
        {
            goods_id: toLong(goodsId),
            num: toLong(Math.max(1, Number(num) || 1)),
            price: toLong(Math.max(0, Number(price) || 0)),
        },
        options
    );
}

async function expandLayout(xCells = 0, yCells = 0, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_BUILD_SERVICE, 'ExpandLayout',
        types.RestaurantExpandLayoutRequest, types.RestaurantExpandLayoutReply,
        { x_cells: toLong(xCells), y_cells: toLong(yCells) },
        options
    );
}

async function upgradeFurniture(instanceId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_BUILD_SERVICE, 'UpgradeFurniture',
        types.RestaurantUpgradeFurnitureRequest, types.RestaurantUpgradeFurnitureReply,
        { instance_id: toLong(instanceId) },
        options
    );
}

// ─── 员工与打工（RestaurantStaffService）───

async function getEmployOverview(options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STAFF_SERVICE, 'GetEmployOverview',
        types.RestaurantGetEmployOverviewRequest, types.RestaurantGetEmployOverviewResponse,
        {}, options
    );
}

async function getEmploymentRecords(options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STAFF_SERVICE, 'GetEmploymentRecords',
        types.RestaurantGetEmploymentRecordsRequest, types.RestaurantGetEmploymentRecordsResponse,
        {}, options
    );
}

async function claimWage(employmentIds = [], options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STAFF_SERVICE, 'ClaimWage',
        types.RestaurantClaimWageRequest, types.RestaurantClaimWageResponse,
        { employment_ids: (employmentIds || []).map(id => toLong(id)) },
        options
    );
}

async function claimEmploymentReward(employmentIds = [], options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STAFF_SERVICE, 'ClaimEmploymentReward',
        types.RestaurantClaimEmploymentRewardRequest, types.RestaurantClaimEmploymentRewardResponse,
        { employment_ids: (employmentIds || []).map(id => toLong(id)) },
        options
    );
}

async function getStaffCandidates(arkSharerGid = 0, arkToken = '', options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STAFF_SERVICE, 'GetStaffCandidates',
        types.RestaurantGetStaffCandidatesRequest, types.RestaurantGetStaffCandidatesResponse,
        {
            ark_sharer_gid: toLong(arkSharerGid || 0),
            ark_token: String(arkToken || ''),
        },
        options
    );
}

async function hireStaff(targets = [], options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STAFF_SERVICE, 'HireStaff',
        types.RestaurantHireStaffRequest, types.RestaurantHireStaffResponse,
        {
            targets: (targets || []).map(t => ({
                source: Number(t.source) || 2,
                target_id: toLong(t.target_id ?? t.targetId),
                tier_id: toLong(t.tier_id ?? t.tierId ?? 1),
                job: Number(t.job) || 1,
                ark_token: String(t.ark_token ?? t.arkToken ?? ''),
                cfg_id: toLong(t.cfg_id ?? t.cfgId ?? 0),
            })),
        },
        options
    );
}

async function changeStaffJob(employmentId, job, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STAFF_SERVICE, 'ChangeStaffJob',
        types.RestaurantChangeStaffJobRequest, types.RestaurantChangeStaffJobResponse,
        { employment_id: toLong(employmentId), job: Number(job) || 1 },
        options
    );
}

async function previewDismissStaff(employmentId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STAFF_SERVICE, 'PreviewDismissStaff',
        types.RestaurantPreviewDismissStaffRequest, types.RestaurantPreviewDismissStaffResponse,
        { employment_id: toLong(employmentId) },
        options
    );
}

async function dismissStaff(employmentId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STAFF_SERVICE, 'DismissStaff',
        types.RestaurantDismissStaffRequest, types.RestaurantDismissStaffResponse,
        { employment_id: toLong(employmentId) },
        options
    );
}

async function previewResignEmployment(employmentId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STAFF_SERVICE, 'PreviewResignEmployment',
        types.RestaurantPreviewResignEmploymentRequest, types.RestaurantPreviewResignEmploymentResponse,
        { employment_id: toLong(employmentId) },
        options
    );
}

async function resignEmployment(employmentId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STAFF_SERVICE, 'ResignEmployment',
        types.RestaurantResignEmploymentRequest, types.RestaurantResignEmploymentResponse,
        { employment_id: toLong(employmentId) },
        options
    );
}

// ─── 清理、蹭饭与抽检（RestaurantSocialService）───

async function cleanTrash(hostGid, trashIds = [], options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_SOCIAL_SERVICE, 'CleanTrash',
        types.RestaurantCleanTrashRequest, types.RestaurantCleanTrashReply,
        {
            host_gid: toLong(hostGid || selfGid()),
            trash_ids: (trashIds || []).map(id => toLong(id)),
        },
        options
    );
}

async function cleanSocialItems(instanceIds = [], options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_SOCIAL_SERVICE, 'CleanSocialItems',
        types.RestaurantCleanSocialItemsRequest, types.RestaurantCleanSocialItemsReply,
        { instance_ids: (instanceIds || []).map(id => toLong(id)) },
        options
    );
}

async function moochDish(hostGid, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_SOCIAL_SERVICE, 'MoochDish',
        types.RestaurantMoochDishRequest, types.RestaurantMoochDishReply,
        { host_gid: toLong(hostGid) },
        options
    );
}

async function trustCheckStart(employmentId, option = 1, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_SOCIAL_SERVICE, 'TrustCheckStart',
        types.RestaurantTrustCheckStartRequest, types.RestaurantTrustCheckStartReply,
        { employment_id: toLong(employmentId), option: Number(option) || 1 },
        options
    );
}

async function trustCheckDecide(employmentId, checkId, option = 1, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_SOCIAL_SERVICE, 'TrustCheckDecide',
        types.RestaurantTrustCheckDecideRequest, types.RestaurantTrustCheckDecideReply,
        { employment_id: toLong(employmentId), check_id: toLong(checkId), option: Number(option) || 1 },
        options
    );
}

async function trustCheckMarkViewed(employmentId, checkId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_SOCIAL_SERVICE, 'TrustCheckMarkViewed',
        types.RestaurantTrustCheckMarkViewedRequest, types.RestaurantTrustCheckMarkViewedReply,
        { employment_id: toLong(employmentId), check_id: toLong(checkId) },
        options
    );
}

// ─── 学艺与偷师（RestaurantStudyService）───

async function getStudyCandidates(hostGid, hostType = 0, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STUDY_SERVICE, 'GetStudyCandidates',
        types.RestaurantGetStudyCandidatesRequest, types.RestaurantGetStudyCandidatesReply,
        { host_gid: toLong(hostGid), host_type: Number(hostType) || 0 },
        options
    );
}

async function dispatchStudy(hostGid, dishId, hostType = 0, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STUDY_SERVICE, 'DispatchStudy',
        types.RestaurantDispatchStudyRequest, types.RestaurantDispatchStudyReply,
        { host_gid: toLong(hostGid), dish_id: toLong(dishId), host_type: Number(hostType) || 0 },
        options
    );
}

async function recallStudy(dispatchId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STUDY_SERVICE, 'RecallStudy',
        types.RestaurantRecallStudyRequest, types.RestaurantRecallStudyReply,
        { dispatch_id: toLong(dispatchId) },
        options
    );
}

async function payStudyTuition(dispatchId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STUDY_SERVICE, 'PayStudyTuition',
        types.RestaurantPayStudyTuitionRequest, types.RestaurantPayStudyTuitionReply,
        { dispatch_id: toLong(dispatchId) },
        options
    );
}

async function getStudyDispatches(options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STUDY_SERVICE, 'GetStudyDispatches',
        types.RestaurantGetStudyDispatchesRequest, types.RestaurantGetStudyDispatchesReply,
        {}, options
    );
}

async function getHostLearners(options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STUDY_SERVICE, 'GetHostLearners',
        types.RestaurantGetHostLearnersRequest, types.RestaurantGetHostLearnersReply,
        {}, options
    );
}

async function previewEvictLearner(learnerGid, dispatchId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STUDY_SERVICE, 'PreviewEvictLearner',
        types.RestaurantPreviewEvictLearnerRequest, types.RestaurantPreviewEvictLearnerReply,
        { learner_gid: toLong(learnerGid), dispatch_id: toLong(dispatchId) },
        options
    );
}

async function evictLearner(learnerGid, dispatchId, previewToken, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STUDY_SERVICE, 'EvictLearner',
        types.RestaurantEvictLearnerRequest, types.RestaurantEvictLearnerReply,
        {
            learner_gid: toLong(learnerGid),
            dispatch_id: toLong(dispatchId),
            preview_token: String(previewToken || ''),
        },
        options
    );
}

async function exposeLearner(hostGid, learnerGid, dispatchId, options = {}) {
    return sendRestaurantRequest(
        RESTAURANT_STUDY_SERVICE, 'ExposeLearner',
        types.RestaurantExposeLearnerRequest, types.RestaurantExposeLearnerReply,
        {
            host_gid: toLong(hostGid),
            learner_gid: toLong(learnerGid),
            dispatch_id: toLong(dispatchId),
        },
        options
    );
}

// ─── 餐厅商城 / 任务 / 分享（复用通用服务，scene_id = 3）───

async function getRestaurantMallList(slotType = RESTAURANT_MALL_SLOT_GIFT, options = {}) {
    const reply = await sendRestaurantRequest(
        MALL_SERVICE, 'GetMallListBySlotType',
        types.GetMallListBySlotTypeRequest, types.GetMallListBySlotTypeResponse,
        {
            slot_type: Number(slotType) || RESTAURANT_MALL_SLOT_GIFT,
            is_manual_open: true,
            global_scene_id: RESTAURANT_SCENE_ID,
        },
        options
    );
    const goods = [];
    for (const raw of Array.isArray(reply && reply.goods_list) ? reply.goods_list : []) {
        try {
            goods.push(types.MallGoods.decode(raw));
        } catch {
            // 单条解码失败不影响其它商品
        }
    }
    return { ...reply, goods };
}

async function purchaseRestaurantMall(goodsId, count = 1, options = {}) {
    return sendRestaurantRequest(
        MALL_SERVICE, 'Purchase',
        types.PurchaseRequest, types.PurchaseResponse,
        { goods_id: Number(goodsId) || 0, count: Number(count) || 1 },
        options
    );
}

async function getRestaurantTasks(options = {}) {
    return sendRestaurantRequest(
        TASK_SERVICE, 'TaskInfo',
        types.TaskInfoRequest, types.TaskInfoReply,
        { scene_id: RESTAURANT_SCENE_ID },
        options
    );
}

async function claimRestaurantTask(taskId, doShared = false, options = {}) {
    return sendRestaurantRequest(
        TASK_SERVICE, 'ClaimTaskReward',
        types.ClaimTaskRewardRequest, types.ClaimTaskRewardReply,
        { id: toLong(taskId), do_shared: !!doShared },
        options
    );
}

async function claimRestaurantTasks(taskIds = [], doShared = false, options = {}) {
    return sendRestaurantRequest(
        TASK_SERVICE, 'BatchClaimTaskReward',
        types.BatchClaimTaskRewardRequest, types.BatchClaimTaskRewardReply,
        { ids: (taskIds || []).map(id => toLong(id)), do_shared: !!doShared },
        options
    );
}

async function claimRestaurantDailyActiveReward(type = 1, pointIds = [], options = {}) {
    return sendRestaurantRequest(
        TASK_SERVICE, 'ClaimDailyReward',
        types.ClaimDailyRewardRequest, types.ClaimDailyRewardReply,
        {
            type: Number(type) || 1,
            point_ids: (pointIds || []).map(id => toLong(id)),
        },
        options
    );
}

// ─── 餐厅独立仓库与外卖（ItemService global_scene_id = 3）───

async function getRestaurantBagTabs(options = {}) {
    return sendRestaurantRequest(
        ITEM_SERVICE, 'GetBagTab',
        types.GetBagTabRequest, types.GetBagTabReply,
        { global_scene_id: RESTAURANT_SCENE_ID },
        options
    );
}

async function getRestaurantBag(tabId = 0, options = {}) {
    return sendRestaurantRequest(
        ITEM_SERVICE, 'GetBag',
        types.GetBagRequest, types.GetBagReply,
        { global_scene_id: RESTAURANT_SCENE_ID, tab_id: toLong(tabId || 0) },
        options
    );
}

async function useRestaurantItem(itemId, count = 1, target = null, options = {}) {
    const payload = {
        item: { id: toLong(itemId), count: toLong(Math.max(1, Number(count) || 1)) },
    };
    if (target && (target.hostGid || target.host_gid || target.useConfigId || target.use_config_id)) {
        payload.target = {
            host_gid: toLong(target.host_gid ?? target.hostGid ?? 0),
            land_ids: (target.land_ids || target.landIds || []).map(id => toLong(id)),
            use_config_id: toLong(target.use_config_id ?? target.useConfigId ?? 0),
        };
    }
    return sendRestaurantRequest(
        ITEM_SERVICE, 'Use',
        types.UseRequest, types.UseReply,
        payload,
        options
    );
}

async function sellRestaurantItems(items = [], options = {}) {
    return sendRestaurantRequest(
        ITEM_SERVICE, 'Sell',
        types.SellRequest, types.SellReply,
        {
            items: (items || []).map(it => ({
                id: toLong(it.id ?? it.itemId),
                count: toLong(Math.max(1, Number(it.count) || 1)),
                uid: toLong(it.uid || 0),
            })),
        },
        options
    );
}

// ─── 餐厅三大活动（ActivityService game_scene_id = 3）───

async function listRestaurantActivities(options = {}) {
    const reply = await sendRestaurantRequest(
        ACTIVITY_SERVICE, 'List',
        types.RestaurantActivityListRequest, types.RestaurantActivityListReply,
        { game_scene_id: RESTAURANT_SCENE_ID },
        options
    );
    return require('./activity-scenes').filterActivityList(reply, RESTAURANT_SCENE_ID);
}

async function getRestaurantActivityGroup(groupId, options = {}) {
    return sendRestaurantRequest(
        ACTIVITY_SERVICE, 'GetGroup',
        types.RestaurantActivityGetGroupRequest, types.RestaurantActivityGetGroupReply,
        { group_id: toLong(groupId) },
        options
    );
}

async function operateRestaurantActivity(activityId, cmd, body = {}, options = {}) {
    return sendRestaurantRequest(
        ACTIVITY_SERVICE, 'Operate',
        types.RestaurantActivityOperateRequest, types.RestaurantActivityOperateReply,
        { id: toLong(activityId), cmd: toLong(cmd), ...body },
        options
    );
}

async function checkCanShare(options = {}) {
    return sendRestaurantRequest(
        SHARE_SERVICE, 'CheckCanShare',
        types.CheckCanShareRequest, types.CheckCanShareReply,
        {}, options
    );
}

async function reportRestaurantShare(shareId = RESTAURANT_DAY_SHARE_ID, params = [], docId = 0, options = {}) {
    const ReqType = types.RanchReportShareRequest || types.ReportShareRequest;
    const ReplyType = types.RanchReportShareReply || types.ReportShareReply;
    return sendRestaurantRequest(
        SHARE_SERVICE, 'ReportShare',
        ReqType, ReplyType,
        {
            share_id: toLong(shareId),
            params: (params || []).map(p => toLong(p)),
            doc_id: toLong(docId),
        },
        options
    );
}

async function claimRestaurantShareReward(shareId = RESTAURANT_DAY_SHARE_ID, options = {}) {
    const ReqType = types.RanchClaimShareRewardRequest || types.ClaimShareRewardRequest;
    const ReplyType = types.RanchClaimShareRewardReply || types.ClaimShareRewardReply;
    return sendRestaurantRequest(
        SHARE_SERVICE, 'ClaimShareReward',
        ReqType, ReplyType,
        { share_id: toLong(shareId) },
        options
    );
}

/**
 * 拉取好友与 NPC 餐厅摘要（global_scene_id=3），
 * 回包每条 GameFriend.restaurant 直接携带 restaurant(名称/等级) / study(can_study/reception_free) / social(can_mooch/can_clean_trash)。
 *
 * 兼容双平台：
 *   - 微信端：FriendService.GetAll(global_scene_id=3) 直接返回全量好友与 NPC；
 *   - QQ 端：GetAll 常为空或不全，需额外通过 GetBriefInfo(scene=3) + 已知好友 GID / 名册快照 / 本地好友缓存，
 *     分批调用 FriendService.GetGameFriends({ gids, global_scene_id: 3 }) 补全全部好友与 NPC 餐厅摘要。
 */
async function getRestaurantFriends(options = {}) {
    const self = selfGid();
    const merged = new Map();
    const addFriends = (list) => {
        for (const f of (Array.isArray(list) ? list : [])) {
            const gid = toNum(f && f.gid);
            if (gid <= 0 || (self > 0 && gid === self)) continue;
            const prev = merged.get(gid);
            if (!prev || (!prev.restaurant && f.restaurant) || (!prev.name && f.name)) {
                merged.set(gid, f);
            }
        }
    };

    let isQq = false;
    try {
        const { CONFIG } = require('../config/config');
        isQq = !!(CONFIG && CONFIG.platform === 'qq');
    } catch { /* ignore */ }

    // 1) FriendService.GetAll(global_scene_id=3)
    let getAllErr = null;
    try {
        const reply = await sendRestaurantRequest(
            FRIEND_SERVICE, 'GetAll',
            types.GetAllFriendsRequest, types.GetAllFriendsReply,
            { global_scene_id: RESTAURANT_SCENE_ID },
            options
        );
        addFriends(reply && reply.game_friends);
    } catch (err) {
        getAllErr = err;
    }

    // 2) QQ 端（或 GetAll 未拿到数据时）用 GetBriefInfo + 已知好友 GID 分批走 GetGameFriends(global_scene_id=3)
    if (isQq || merged.size === 0) {
        const gidSet = new Set();
        const collectGids = (arr) => {
            for (const raw of (Array.isArray(arr) ? arr : [])) {
                const g = toNum(raw);
                if (g <= 0 || (self > 0 && g === self)) continue;
                const existing = merged.get(g);
                if (!existing || !existing.restaurant) {
                    gidSet.add(g);
                }
            }
        };

        // 2a) 纯读 GetBriefInfo(global_scene_id=3)（可补充服务端已知好友及系统 NPC GID）
        if (types.FriendGetBriefInfoRequest && types.FriendGetBriefInfoReply) {
            try {
                const brief = await sendRestaurantRequest(
                    FRIEND_SERVICE, 'GetBriefInfo',
                    types.FriendGetBriefInfoRequest, types.FriendGetBriefInfoReply,
                    { global_scene_id: RESTAURANT_SCENE_ID },
                    options
                );
                collectGids(brief && (brief.friend_gids || brief.friendGids));
            } catch { /* ignore */ }
        }

        // 2b) 从 friend-api 已知 QQ 好友 GID、内存名册快照与本地好友列表缓存补充
        try {
            const friendApi = require('./friend-api');
            if (typeof friendApi.getEffectiveKnownQqFriendGids === 'function') {
                collectGids(friendApi.getEffectiveKnownQqFriendGids());
            }
            if (typeof friendApi.getRosterSnapshot === 'function') {
                const snap = friendApi.getRosterSnapshot();
                if (snap && Array.isArray(snap.gids)) collectGids(snap.gids);
            }
        } catch { /* ignore */ }

        try {
            const storeMod = require('../models/store');
            const acctId = (getUserState() || {}).accountId;
            if (acctId && typeof storeMod.readFriendListCache === 'function') {
                const cached = storeMod.readFriendListCache(acctId);
                if (Array.isArray(cached)) {
                    collectGids(cached.map(f => f && f.gid));
                }
            }
        } catch { /* ignore */ }

        const gids = [...gidSet];
        if (gids.length > 0 && types.GetGameFriendsRequest && types.GetAllFriendsReply) {
            const BATCH_SIZE = 35;
            const capped = gids.slice(0, BATCH_SIZE * 10);
            for (let i = 0; i < capped.length; i += BATCH_SIZE) {
                const batch = capped.slice(i, i + BATCH_SIZE);
                try {
                    const reply = await sendRestaurantRequest(
                        FRIEND_SERVICE, 'GetGameFriends',
                        types.GetGameFriendsRequest, types.GetAllFriendsReply,
                        { gids: batch.map(g => toLong(g)), global_scene_id: RESTAURANT_SCENE_ID },
                        options
                    );
                    addFriends(reply && (reply.game_friends || reply.friends));
                } catch { /* 单批失败不影响其他批次 */ }
                if (i + BATCH_SIZE < capped.length) {
                    await new Promise(resolve => setTimeout(resolve, 150));
                }
            }
        }
    }

    if (merged.size === 0 && getAllErr) {
        throw getAllErr;
    }

    return [...merged.values()];
}

/** 进入好友/NPC 餐厅场景（VisitService.EnterScene global_scene_id=3），服务端校验学艺/偷师前置条件 */
async function enterRestaurantScene(hostGid, hostType = 0, reason = 2, options = {}) {
    return sendRestaurantRequest(
        VISIT_SERVICE, 'EnterScene',
        types.VisitEnterSceneRequest, types.VisitEnterSceneReply,
        {
            host_gid: toLong(hostGid),
            global_scene_id: RESTAURANT_SCENE_ID,
            reason: Number(reason) || 2,
            host_type: Number(hostType) || 0,
        },
        options
    );
}

/** 离开好友/NPC 餐厅场景（VisitService.LeaveScene global_scene_id=3） */
async function leaveRestaurantScene(hostGid, hostType = 0, options = {}) {
    return sendRestaurantRequest(
        VISIT_SERVICE, 'LeaveScene',
        types.VisitLeaveSceneRequest, types.VisitLeaveSceneReply,
        {
            host_gid: toLong(hostGid),
            global_scene_id: RESTAURANT_SCENE_ID,
            host_type: Number(hostType) || 0,
        },
        options
    );
}

/** 在「进入对方餐厅 → 执行回调 → 确保离开」的访问周期内执行好友/NPC 餐厅操作 */
async function withFriendRestaurantVisit(hostGid, hostType, fn, options = {}) {
    const gid = toNum(hostGid);
    if (gid <= 0 || gid === selfGid()) {
        return fn();
    }
    await enterRestaurantScene(gid, hostType, options.reason || 2, options);
    try {
        return await fn();
    } finally {
        try {
            await leaveRestaurantScene(gid, hostType, options);
        } catch { /* 离开异常不覆盖主流程结果 */ }
    }
}

module.exports = {
    RESTAURANT_SERVICE,
    RESTAURANT_RECIPE_SERVICE,
    RESTAURANT_ORDER_SERVICE,
    RESTAURANT_BUILD_SERVICE,
    RESTAURANT_STAFF_SERVICE,
    RESTAURANT_SOCIAL_SERVICE,
    RESTAURANT_STUDY_SERVICE,
    ITEM_SERVICE,
    ACTIVITY_SERVICE,
    RESTAURANT_SCENE_ID,
    RESTAURANT_DAY_SHARE_ID,
    RESTAURANT_MALL_SLOT_GIFT,
    RESTAURANT_MALL_SLOT_LIMITED,
    RESTAURANT_COIN_ID,
    RESTAURANT_SPEEDUP_ID,
    RESTAURANT_EXP_ID,
    RESTAURANT_STATUS,
    RECIPE_STATE,
    STUDY_STATE,
    TRUST_CHECK_ACTION,
    TRUST_CHECK_RECEIVER_OPTION,
    STAFF_JOB,
    EMPLOYMENT_STATE,
    RESTAURANT_ERROR_CODES,
    selfGid,
    getRestaurant,
    getRestaurantVisitorView,
    createRestaurant,
    renameRestaurant,
    setRestaurantCharacter,
    processOrders,
    getAllRecipeProgress,
    restockDish,
    researchRecipe,
    replaceDish,
    markResearchPopupViewed,
    markRecipeViewed,
    selectCuisine,
    speedUpRecipeResearch,
    trialRecipe,
    revealRecipe,
    recycleDish,
    getDecorLevelRewards,
    getBuildInventory,
    getLayoutSet,
    getLayout,
    buyLayout,
    switchLayout,
    renameLayout,
    previewSaveLayout,
    saveLayout,
    buyRestaurantShopGoods,
    expandLayout,
    upgradeFurniture,
    getEmployOverview,
    getEmploymentRecords,
    claimWage,
    claimEmploymentReward,
    getStaffCandidates,
    hireStaff,
    changeStaffJob,
    previewDismissStaff,
    dismissStaff,
    previewResignEmployment,
    resignEmployment,
    cleanTrash,
    cleanSocialItems,
    moochDish,
    trustCheckStart,
    trustCheckDecide,
    trustCheckMarkViewed,
    getStudyCandidates,
    dispatchStudy,
    recallStudy,
    payStudyTuition,
    getStudyDispatches,
    getHostLearners,
    previewEvictLearner,
    evictLearner,
    exposeLearner,
    getRestaurantMallList,
    purchaseRestaurantMall,
    getRestaurantTasks,
    claimRestaurantTask,
    claimRestaurantTasks,
    claimRestaurantDailyActiveReward,
    getRestaurantBagTabs,
    getRestaurantBag,
    useRestaurantItem,
    sellRestaurantItems,
    listRestaurantActivities,
    getRestaurantActivityGroup,
    operateRestaurantActivity,
    checkCanShare,
    reportRestaurantShare,
    claimRestaurantShareReward,
    getRestaurantFriends,
    enterRestaurantScene,
    leaveRestaurantScene,
    withFriendRestaurantVisit,
};
