/**
 * 宠物旅行服务聚合模块（Barrel）
 */
const api = require('./pet-travel-api');
const analyzer = require('./pet-travel-analyzer');
const orchestrator = require('./pet-travel-orchestrator');
const cardbookApi = require('./pet-travel-cardbook-api');
const cardbook = require('./pet-travel-cardbook');
const relics = require('./pet-travel-relics');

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
    getTravelInvitesView: orchestrator.getTravelInvitesView,
    manualSendInvite: orchestrator.manualSendInvite,
    manualDeployDog: orchestrator.manualDeployDog,
    manualWithdrawDog: orchestrator.manualWithdrawDog,
    getNextPetTravelReadyInMs: orchestrator.getNextPetTravelReadyInMs,
    resetPetTravelStateForTests: orchestrator.resetPetTravelStateForTests,

    // 旅行纪念（明信片图册）
    getCardBookPanelView: cardbook.getCardBookPanelView,
    manualUnlockCard: cardbook.manualUnlockCard,
    manualClaimProgressReward: cardbook.manualClaimProgressReward,
    manualClearNewCards: cardbook.manualClearNewCards,
    getCardFriendCountsView: cardbook.getCardFriendCountsView,
    manualGiftCard: cardbook.manualGiftCard,
    manualRequestCard: cardbook.manualRequestCard,
    manualClaimCardGift: cardbook.manualClaimCardGift,
    manualAgreeCardRequest: cardbook.manualAgreeCardRequest,
    manualRejectCardRequest: cardbook.manualRejectCardRequest,
    runCardBookAutoClaims: cardbook.runCardBookAutoClaims,
    buildCardBookView: cardbook.buildCardBookView,
    invalidateCardBookCache: cardbookApi.invalidateCardBookCache,
    getCardBook: cardbookApi.getCardBook,
    getCardBookForPanel: cardbookApi.getCardBookForPanel,
    getCardBookRedDot: cardbookApi.getCardBookRedDot,

    // 旅行纪念（文创藏品）
    invalidateRelicsCache: relics.invalidateRelicsCache,
    getCollections: relics.getCollections,
    getCollectionsForPanel: relics.getCollectionsForPanel,
    buildRelicsView: relics.buildRelicsView,
    getRelicsPanelView: relics.getRelicsPanelView,
    manualUpgradeRelic: relics.manualUpgradeRelic,
    manualSwitchRelicDisplay: relics.manualSwitchRelicDisplay,
    manualClearRelicNew: relics.manualClearRelicNew,
    manualClaimRelicScoreReward: relics.manualClaimRelicScoreReward,

    // 分析与策略
    GOLD_ITEM_ID: analyzer.GOLD_ITEM_ID,
    DIAMOND_ITEM_ID: analyzer.DIAMOND_ITEM_ID,
    TRAVEL_PET_PHASE: analyzer.TRAVEL_PET_PHASE,
    TRAVEL_INVITE_STATE: analyzer.TRAVEL_INVITE_STATE,
    TRAVEL_INVITE_FRIEND_STATE: analyzer.TRAVEL_INVITE_FRIEND_STATE,
    TRAVEL_FRIEND_BUSY_STATE: analyzer.TRAVEL_FRIEND_BUSY_STATE,
    resolveGoodsCurrency: analyzer.resolveGoodsCurrency,
    analyzeTravelSummary: analyzer.analyzeTravelSummary,
    selectGuardReplacementDog: analyzer.selectGuardReplacementDog,
    selectAutoDog: analyzer.selectAutoDog,
    selectAutoFood: analyzer.selectAutoFood,
    selectAutoToy: analyzer.selectAutoToy,
    buildPanelView: analyzer.buildPanelView,
    normalizeReceivedInvites: analyzer.normalizeReceivedInvites,
    normalizeSentInvites: analyzer.normalizeSentInvites,
    selectAutoAcceptInvite: analyzer.selectAutoAcceptInvite,
    selectAutoSendInviteGids: analyzer.selectAutoSendInviteGids,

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
    listSentInvites: api.listSentInvites,
    listReceivedInvites: api.listReceivedInvites,
    sendInvite: api.sendInvite,
};
