/**
 * 餐厅服务聚合模块（Barrel）
 *
 * 与 services/pasture.js 同构：worker.js 只从这里取餐厅能力，不直接依赖子模块。
 */
const restaurantApi = require('./restaurant-api');
const {
    analyzeRestaurant,
    buildPanelView,
    summarizeTasks,
} = require('./restaurant-analyzer');
const {
    checkRestaurant,
    runRestaurantOperation,
    getRestaurantPanelData,
    getRestaurantSubPanel,
    doRestaurantSubAction,
    getRestaurantDailyState,
    getNextRestaurantReadyInMs,
    isRestaurantAutomationEnabled,
    checkFriendRestaurants,
    resetRestaurantStateForTests,
} = require('./restaurant-orchestrator');
const restaurantActivity = require('./restaurant-activity');

module.exports = {
    // 编排与面板
    checkRestaurant,
    runRestaurantOperation,
    getRestaurantPanelData,
    getRestaurantSubPanel,
    doRestaurantSubAction,
    getRestaurantDailyState,
    getNextRestaurantReadyInMs,
    isRestaurantAutomationEnabled,
    checkFriendRestaurants,
    resetRestaurantStateForTests,
    fetchRestaurantActivitiesPanel: restaurantActivity.fetchRestaurantActivitiesPanel,
    claimOpeningSignin: restaurantActivity.claimOpeningSignin,
    claimBoomPlanRewards: restaurantActivity.claimBoomPlanRewards,
    claimReunionRewards: restaurantActivity.claimReunionRewards,
    runRestaurantActivitiesAutomation: restaurantActivity.runRestaurantActivitiesAutomation,

    // 分析
    analyzeRestaurant,
    buildPanelView,
    summarizeTasks,

    // RPC
    getRestaurant: restaurantApi.getRestaurant,
    getRestaurantVisitorView: restaurantApi.getRestaurantVisitorView,
    processOrders: restaurantApi.processOrders,
    getAllRecipeProgress: restaurantApi.getAllRecipeProgress,
    restockDish: restaurantApi.restockDish,
    researchRecipe: restaurantApi.researchRecipe,
    replaceDish: restaurantApi.replaceDish,
    getEmployOverview: restaurantApi.getEmployOverview,
    getEmploymentRecords: restaurantApi.getEmploymentRecords,
    claimWage: restaurantApi.claimWage,
    claimEmploymentReward: restaurantApi.claimEmploymentReward,
    cleanTrash: restaurantApi.cleanTrash,
    cleanSocialItems: restaurantApi.cleanSocialItems,
    moochDish: restaurantApi.moochDish,
    getRestaurantMallList: restaurantApi.getRestaurantMallList,
    purchaseRestaurantMall: restaurantApi.purchaseRestaurantMall,
    getRestaurantTasks: restaurantApi.getRestaurantTasks,
    claimRestaurantTask: restaurantApi.claimRestaurantTask,
    claimRestaurantTasks: restaurantApi.claimRestaurantTasks,

    // 常量
    RESTAURANT_SCENE_ID: restaurantApi.RESTAURANT_SCENE_ID,
    RESTAURANT_DAY_SHARE_ID: restaurantApi.RESTAURANT_DAY_SHARE_ID,
    RESTAURANT_MALL_SLOT_GIFT: restaurantApi.RESTAURANT_MALL_SLOT_GIFT,
    RESTAURANT_MALL_SLOT_LIMITED: restaurantApi.RESTAURANT_MALL_SLOT_LIMITED,
    RESTAURANT_COIN_ID: restaurantApi.RESTAURANT_COIN_ID,
    RESTAURANT_EXP_ID: restaurantApi.RESTAURANT_EXP_ID,
};
