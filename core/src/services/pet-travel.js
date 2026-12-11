/**
 * 宠物旅行服务聚合模块（Barrel）
 */
const api = require('./pet-travel-api');
const analyzer = require('./pet-travel-analyzer');
const orchestrator = require('./pet-travel-orchestrator');

module.exports = {
    // 编排与手动操作
    checkPetTravel: orchestrator.checkPetTravel,
    getPetTravelPanelView: orchestrator.getPetTravelPanelView,
    manualClaimInitial: orchestrator.manualClaimInitial,
    manualClaimSettle: orchestrator.manualClaimSettle,
    manualClaimLetter: orchestrator.manualClaimLetter,
    manualDepart: orchestrator.manualDepart,
    manualBuyGoods: orchestrator.manualBuyGoods,
    getTravelMapView: orchestrator.getTravelMapView,
    getTravelDiariesView: orchestrator.getTravelDiariesView,
    getNextPetTravelReadyInMs: orchestrator.getNextPetTravelReadyInMs,
    resetPetTravelStateForTests: orchestrator.resetPetTravelStateForTests,

    // 分析与策略
    GOLD_ITEM_ID: analyzer.GOLD_ITEM_ID,
    DIAMOND_ITEM_ID: analyzer.DIAMOND_ITEM_ID,
    TRAVEL_PET_PHASE: analyzer.TRAVEL_PET_PHASE,
    resolveGoodsCurrency: analyzer.resolveGoodsCurrency,
    analyzeTravelSummary: analyzer.analyzeTravelSummary,
    selectAutoDog: analyzer.selectAutoDog,
    selectAutoFood: analyzer.selectAutoFood,
    selectAutoToy: analyzer.selectAutoToy,
    buildPanelView: analyzer.buildPanelView,

    // 底层 RPC 与缓存
    getTravelInfo: api.getTravelInfo,
    getTravelInfoForPanel: api.getTravelInfoForPanel,
    updateCachedSummary: api.updateCachedSummary,
    invalidatePanelCache: api.invalidatePanelCache,
    claimInitialItem: api.claimInitialItem,
    placeItem: api.placeItem,
    claimSettle: api.claimSettle,
    claimLetter: api.claimLetter,
    buyGoods: api.buyGoods,
    getMap: api.getMap,
    getDiaries: api.getDiaries,
    getTravelRedDot: api.getTravelRedDot,
    markRedDot: api.markRedDot,
};
