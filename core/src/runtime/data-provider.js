const {
    findAccountByRef,
    normalizeAccountRef,
    resolveAccountId: resolveAccountIdByList
} = require('../services/account-resolver');
const { getSchedulerRegistrySnapshot } = require('../services/scheduler');
const { hasMengkaBinding } = require('../services/mengka-qq-login');

/**
 * 创建数据提供器 —— 封装对 Worker 的 API 调用，供 Admin Server 使用
 */
function createDataProvider(deps) {
    const {
        workers,
        globalLogs,
        accountLogs,
        store,
        getAccounts,
        callWorkerApi,
        buildDefaultStatus,
        normalizeStatusForPanel,
        filterLogs,
        nextConfigRevision,
        broadcastConfigToWorkers,
        startWorker,
        stopWorker,
        restartWorker,
        scheduleAutoCodeRefresh,
        stopAutoCodeRefresh,
        refreshAccountCode,
        scheduleRescanRecovery,
        needsWxRescan
    } = deps;

    /** 获取账号列表 */
    function getAllAccountList() {
        const data = getAccounts();
        return Array.isArray(data.accounts) ? data.accounts : [];
    }

    /** 解析账号引用（account-ref / accountId） */
    function resolveAccountId(ref) {
        const normalized = normalizeAccountRef(ref);
        if (!normalized) return '';
        const id = resolveAccountIdByList(getAllAccountList(), normalized);
        return id || normalized;
    }

    /** 根据引用查找账号 */
    function findAccount(ref) {
        return findAccountByRef(getAllAccountList(), ref);
    }

    // 超时配置
    const FRIEND_TIMEOUT = { _timeoutMs: 180000 };       // 3分钟
    const SYNC_TIMEOUT = { _timeoutMs: 180000 };          // 3分钟
    const DOG_INFO_TIMEOUT = { _timeoutMs: 600000 };     // 10分钟

    return {
        /** 获取账号运行状态 */
        getStatus: (ref) => {
            const id = resolveAccountId(ref);
            if (!id) return buildDefaultStatus('');

            const worker = workers[id];
            if (!worker || !worker.status) return buildDefaultStatus(id);

            return {
                ...buildDefaultStatus(id),
                ...normalizeStatusForPanel(worker.status, id, worker.name),
                wsError: worker.wsError || null
            };
        },

        /** 获取日志 */
        getLogs: (ref, opts) => {
            const options = typeof opts === 'object' && opts ? opts : { limit: opts };
            const limit = Math.max(100, Number(options.limit) || 200);

            const normalized = normalizeAccountRef(ref);
            const id = resolveAccountId(ref);

            if (!normalized || normalized === 'all') {
                return filterLogs(globalLogs, options).slice(-limit);
            }

            if (!id) return [];

            const accountIdStr = String(id || '');
            return filterLogs(
                globalLogs.filter(e => String(e.accountId || '') === accountIdStr),
                options
            ).slice(-limit);
        },

        /** 获取账号操作日志 */
        getAccountLogs: (limit) => accountLogs.slice(-limit).reverse(),

        /** 清空日志 */
        clearLogs: (ref) => {
            const normalized = normalizeAccountRef(ref);
            const id = resolveAccountId(ref);

            if (!normalized || normalized === 'all') {
                const clearedRuntimeLogs = globalLogs.length;
                const clearedAccountLogs = accountLogs.length;
                globalLogs.length = 0;
                accountLogs.length = 0;
                return {
                    cleared: 'all',
                    clearedRuntimeLogs,
                    clearedAccountLogs
                };
            }

            const result = {
                cleared: 0,
                clearedRuntimeLogs: 0,
                clearedAccountLogs: 0
            };
            if (!id) return result;

            const idStr = String(id || '');
            const runtimeLogsBefore = globalLogs.length;
            for (let i = globalLogs.length - 1; i >= 0; i--) {
                if (String(globalLogs[i].accountId || '') === idStr) {
                    globalLogs.splice(i, 1);
                }
            }
            const accountLogsBefore = accountLogs.length;
            for (let i = accountLogs.length - 1; i >= 0; i--) {
                if (String(accountLogs[i].accountId || accountLogs[i].id || '') === idStr) {
                    accountLogs.splice(i, 1);
                }
            }

            result.clearedRuntimeLogs = runtimeLogsBefore - globalLogs.length;
            result.clearedAccountLogs = accountLogsBefore - accountLogs.length;
            result.cleared = result.clearedRuntimeLogs + result.clearedAccountLogs;
            return { ...result, accountId: id };
        },

        // ========== Farm API ==========
        getLands: (ref) => callWorkerApi(resolveAccountId(ref), 'getLands'),
        getSeeds: (ref) => callWorkerApi(resolveAccountId(ref), 'getSeeds'),
        getBag: (ref) => callWorkerApi(resolveAccountId(ref), 'getBag'),
        getBagSeeds: (ref) => callWorkerApi(resolveAccountId(ref), 'getBagSeeds'),
        getDailyEvents: (ref) => callWorkerApi(resolveAccountId(ref), 'getDailyEvents'),
        clearBreaker: (ref) => callWorkerApi(resolveAccountId(ref), 'clearBreaker'),
        runPanelAction: (ref, name, params) => callWorkerApi(resolveAccountId(ref), 'runPanelAction', name, params),
        getDogSkillGiftStatus: (ref) => callWorkerApi(resolveAccountId(ref), 'getDogSkillGiftStatus'),
        claimDogSkillGifts: (ref) => callWorkerApi(resolveAccountId(ref), 'claimDogSkillGifts'),
        addOwnDogFood: (ref, foodId, count) => callWorkerApi(resolveAccountId(ref), 'addOwnDogFood', foodId, count),
        getFriendDogFeedInfo: (ref, hostGid) => callWorkerApi(resolveAccountId(ref), 'getFriendDogFeedInfo', hostGid),
        feedFriendDog: (ref, hostGid, opts) => callWorkerApi(resolveAccountId(ref), 'feedFriendDog', hostGid, opts || {}),
        activateDog: (ref, dogId) => callWorkerApi(resolveAccountId(ref), 'activateDog', dogId),
        buyAndActivateDog: (ref, dogId, price) => callWorkerApi(resolveAccountId(ref), 'buyAndActivateDog', dogId, price),
        setDogCustomName: (ref, dogId, name) => callWorkerApi(resolveAccountId(ref), 'setDogCustomName', dogId, name),
        getDogProtectLogs: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'getDogProtectLogs', opts || {}),
        markCloseFriendApplicationsViewed: (ref, fromGids) => callWorkerApi(resolveAccountId(ref), 'markCloseFriendApplicationsViewed', fromGids || []),

        // ========== Achieve / SolarTermsV2 / Weather / GiftCode / Orders / MsgBoard ==========
        getAchieveOverview: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'getAchieveOverview', opts || {}),
        claimAchieveGoal: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'claimAchieveGoal', opts || {}),
        claimAchieveLevel: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'claimAchieveLevel', opts || {}),
        claimAllAchieveRewards: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'claimAllAchieveRewards', opts || {}),
        getSolarTermsV2Overview: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'getSolarTermsV2Overview', opts || {}),
        claimSolarTermsV2: (ref, id) => callWorkerApi(resolveAccountId(ref), 'claimSolarTermsV2', id),
        answerSolarTermsV2: (ref, id, optionIndex) => callWorkerApi(resolveAccountId(ref), 'answerSolarTermsV2', id, optionIndex),
        claimSolarSeasonV2: (ref, id) => callWorkerApi(resolveAccountId(ref), 'claimSolarSeasonV2', id),
        claimAllSolarTermsV2Rewards: (ref) => callWorkerApi(resolveAccountId(ref), 'claimAllSolarTermsV2Rewards'),
        getWeatherOverview: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'getWeatherOverview', opts || {}),
        drawWeatherBottle: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'drawWeatherBottle', opts || {}),
        getGiftCodeHistory: (ref) => callWorkerApi(resolveAccountId(ref), 'getGiftCodeHistory'),
        redeemGiftCode: (ref, code) => callWorkerApi(resolveAccountId(ref), 'redeemGiftCode', code),
        getOrderPanel: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'getOrderPanel', opts || {}),
        submitOrder: (ref, slotIndex, instanceId) => callWorkerApi(resolveAccountId(ref), 'submitOrder', slotIndex, instanceId),
        refreshOrder: (ref, slotIndex) => callWorkerApi(resolveAccountId(ref), 'refreshOrder', slotIndex),
        submitAllSubmittableOrders: (ref) => callWorkerApi(resolveAccountId(ref), 'submitAllSubmittableOrders'),
        // ⑨ 牧场装饰 / ⑩ 地块扫雪社交清理 / ⑪ 变异图鉴 / ⑫ 弱引导奖励
        getRanchDecorOverview: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'getRanchDecorOverview', opts || {}),
        placeRanchDecor: (ref, payload) => callWorkerApi(resolveAccountId(ref), 'placeRanchDecor', payload || {}),
        recallRanchDecor: (ref, entityId) => callWorkerApi(resolveAccountId(ref), 'recallRanchDecor', entityId),
        claimRanchDecorRewards: (ref) => callWorkerApi(resolveAccountId(ref), 'claimRanchDecorRewards'),
        getOwnLandSocialItems: (ref) => callWorkerApi(resolveAccountId(ref), 'getOwnLandSocialItems'),
        cleanLandSocialItems: (ref, payload) => callWorkerApi(resolveAccountId(ref), 'cleanLandSocialItems', payload || {}),
        getMutantBookOverview: (ref) => callWorkerApi(resolveAccountId(ref), 'getMutantBookOverview'),
        markMutantBookRead: (ref, bookType) => callWorkerApi(resolveAccountId(ref), 'markMutantBookRead', bookType || 0),
        getGuideOverview: (ref) => callWorkerApi(resolveAccountId(ref), 'getGuideOverview'),
        claimWeakGuideReward: (ref, nodeId) => callWorkerApi(resolveAccountId(ref), 'claimWeakGuideReward', nodeId),
        claimAllWeakGuideRewards: (ref) => callWorkerApi(resolveAccountId(ref), 'claimAllWeakGuideRewards'),
        getMsgBoardMessages: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'getMsgBoardMessages', opts || {}),
        postMsgBoardMessage: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'postMsgBoardMessage', opts || {}),
        postMsgBoardReply: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'postMsgBoardReply', opts || {}),
        deleteMsgBoardEntry: (ref, entryId) => callWorkerApi(resolveAccountId(ref), 'deleteMsgBoardEntry', entryId),
        likeMsgBoardEntry: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'likeMsgBoardEntry', opts || {}),
        pinMsgBoardEntry: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'pinMsgBoardEntry', opts || {}),
        getMsgBoardInteractions: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'getMsgBoardInteractions', opts || {}),
        deleteMsgBoardInteractions: (ref, ids) => callWorkerApi(resolveAccountId(ref), 'deleteMsgBoardInteractions', ids || []),
        setMsgBoardProfile: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'setMsgBoardProfile', opts || {}),
        setMsgBoardClosed: (ref, closed) => callWorkerApi(resolveAccountId(ref), 'setMsgBoardClosed', closed === true),
        doFarmOp: (ref, op) => callWorkerApi(resolveAccountId(ref), 'doFarmOp', op),
        buyFertilizer: (ref, type, count) => callWorkerApi(resolveAccountId(ref), 'buyFertilizer', type, count),
        checkAndBuyFertilizer: (ref, opts) => callWorkerApi(resolveAccountId(ref), 'checkAndBuyFertilizer', opts),
        fertilizeLand: (ref, landId) => callWorkerApi(resolveAccountId(ref), 'fertilizeLand', landId),
        removePlant: (ref, landId) => callWorkerApi(resolveAccountId(ref), 'removePlant', landId),
        removeAllPlants: (ref) => callWorkerApi(resolveAccountId(ref), 'removeAllPlants'),
        getShopInfo: (ref, shopId) => callWorkerApi(resolveAccountId(ref), 'getShopInfo', shopId),
        buyGoods: (ref, shopId, goodsId, count) => callWorkerApi(resolveAccountId(ref), 'buyGoods', shopId, goodsId, count),
        doAnalytics: (ref, days) => callWorkerApi(resolveAccountId(ref), 'getAnalytics', days),

        // ========== Pasture API ==========
        getPasture: (ref) => callWorkerApi(resolveAccountId(ref), 'getPasture'),
        getPastureTasks: (ref) => callWorkerApi(resolveAccountId(ref), 'getPastureTasks'),
        listPastureAnimals: (ref) => callWorkerApi(resolveAccountId(ref), 'listPastureAnimals'),
        getPastureAnimalStats: (ref) => callWorkerApi(resolveAccountId(ref), 'getPastureAnimalStats'),
        claimPastureTasks: (ref) => callWorkerApi(resolveAccountId(ref), 'claimPastureTasks'),
        doPastureOp: (ref, opType) => callWorkerApi(resolveAccountId(ref), 'doPastureOp', opType),
        planPastureAction: (ref, action, input) => callWorkerApi(resolveAccountId(ref), 'planPastureAction', action, input || {}),
        operatePastureAction: (ref, action, input) => callWorkerApi(resolveAccountId(ref), 'operatePastureAction', action, input || {}),
        getPastureLedger: (ref) => callWorkerApi(resolveAccountId(ref), 'getPastureLedger'),
        getPastureLab: (ref) => callWorkerApi(resolveAccountId(ref), 'getPastureLab'),
        researchPastureAnimal: (ref, animalId) => callWorkerApi(resolveAccountId(ref), 'researchPastureAnimal', animalId),

        // ========== Restaurant API ==========
        getRestaurant: (ref) => callWorkerApi(resolveAccountId(ref), 'getRestaurant'),
        doRestaurantOp: (ref, opType) => callWorkerApi(resolveAccountId(ref), 'doRestaurantOp', opType),
        getRestaurantSubPanel: (ref, section, params) => callWorkerApi(resolveAccountId(ref), 'getRestaurantSubPanel', section, params || {}),
        doRestaurantSubAction: (ref, section, action, payload) => callWorkerApi(resolveAccountId(ref), 'doRestaurantSubAction', section, action, payload || {}),

        // ========== Pet Travel API ==========
        getPetTravel: (ref, forceRefresh = false) => callWorkerApi(resolveAccountId(ref), 'getPetTravel', forceRefresh),
        doPetTravelOp: (ref) => callWorkerApi(resolveAccountId(ref), 'doPetTravelOp'),
        petTravelDepart: (ref, input) => callWorkerApi(resolveAccountId(ref), 'petTravelDepart', input || {}),
        petTravelClaimInitial: (ref) => callWorkerApi(resolveAccountId(ref), 'petTravelClaimInitial'),
        petTravelClaimSettle: (ref) => callWorkerApi(resolveAccountId(ref), 'petTravelClaimSettle'),
        petTravelClaimLetter: (ref, uid) => callWorkerApi(resolveAccountId(ref), 'petTravelClaimLetter', uid),
        petTravelBuyGoods: (ref, input) => callWorkerApi(resolveAccountId(ref), 'petTravelBuyGoods', input || {}),
        getPetTravelMap: (ref) => callWorkerApi(resolveAccountId(ref), 'getPetTravelMap'),
        getPetTravelDiaries: (ref, beforeTripId = 0, limit = 20) => callWorkerApi(resolveAccountId(ref), 'getPetTravelDiaries', beforeTripId, limit),
        petTravelDeployDog: (ref, dogId) => callWorkerApi(resolveAccountId(ref), 'petTravelDeployDog', dogId),
        petTravelWithdrawDog: (ref) => callWorkerApi(resolveAccountId(ref), 'petTravelWithdrawDog'),
        getPetTravelInvites: (ref) => callWorkerApi(resolveAccountId(ref), 'getPetTravelInvites'),
        petTravelSendInvite: (ref, gids) => callWorkerApi(resolveAccountId(ref), 'petTravelSendInvite', gids),
        getPetTravelCardBook: (ref, forceRefresh = false) => callWorkerApi(resolveAccountId(ref), 'getPetTravelCardBook', forceRefresh),
        petTravelUnlockCard: (ref, cardId) => callWorkerApi(resolveAccountId(ref), 'petTravelUnlockCard', cardId),
        petTravelClaimCardProgress: (ref, bookId) => callWorkerApi(resolveAccountId(ref), 'petTravelClaimCardProgress', bookId),
        petTravelClearNewCards: (ref, cardIds) => callWorkerApi(resolveAccountId(ref), 'petTravelClearNewCards', cardIds),
        getPetTravelCardFriendCounts: (ref, cardId) => callWorkerApi(resolveAccountId(ref), 'getPetTravelCardFriendCounts', cardId),
        petTravelGiftCard: (ref, cardId, receiverGid) => callWorkerApi(resolveAccountId(ref), 'petTravelGiftCard', cardId, receiverGid),
        petTravelRequestCard: (ref, cardId, targetGid) => callWorkerApi(resolveAccountId(ref), 'petTravelRequestCard', cardId, targetGid),
        petTravelClaimCardGift: (ref, messageId) => callWorkerApi(resolveAccountId(ref), 'petTravelClaimCardGift', messageId),
        petTravelAgreeCardRequest: (ref, messageId) => callWorkerApi(resolveAccountId(ref), 'petTravelAgreeCardRequest', messageId),
        petTravelRejectCardRequest: (ref, messageId) => callWorkerApi(resolveAccountId(ref), 'petTravelRejectCardRequest', messageId),
        getPetTravelRelics: (ref, forceRefresh = false) => callWorkerApi(resolveAccountId(ref), 'getPetTravelRelics', forceRefresh),
        petTravelUpgradeRelic: (ref, collectionId) => callWorkerApi(resolveAccountId(ref), 'petTravelUpgradeRelic', collectionId),
        petTravelSwitchRelicDisplay: (ref, collectionId) => callWorkerApi(resolveAccountId(ref), 'petTravelSwitchRelicDisplay', collectionId),
        petTravelClearRelicNew: (ref, collectionId = 0) => callWorkerApi(resolveAccountId(ref), 'petTravelClearRelicNew', collectionId),
        petTravelClaimRelicScoreReward: (ref) => callWorkerApi(resolveAccountId(ref), 'petTravelClaimRelicScoreReward'),

        // ========== Friend API ==========
        getFriends: (ref, force = false) => callWorkerApi(resolveAccountId(ref), 'getFriends', force,
            force ? FRIEND_TIMEOUT : undefined),
        clearFriendsCache: (ref) => callWorkerApi(resolveAccountId(ref), 'clearFriendsCache'),
        // 只读探测：摘要字段在线漂移（gapMs 秒间隔两次全量摘要 diff），超时放宽到 90s。
        probeFriendSummaryDrift: (ref, gapMs = 15_000) => callWorkerApi(
            resolveAccountId(ref), 'probeFriendSummaryDrift', gapMs, 90_000
        ),
        getInteractRecords: (ref, scene = 1) => callWorkerApi(resolveAccountId(ref), 'getInteractRecords', scene),
        getFriendLands: (ref, gid) => callWorkerApi(resolveAccountId(ref), 'getFriendLands', gid),
        doFriendOp: (ref, gid, op) => callWorkerApi(resolveAccountId(ref), 'doFriendOp', gid, op),
        getFriendDogInfo: (ref, gid) => callWorkerApi(resolveAccountId(ref), 'getFriendDogInfo', gid),
        batchGetFriendDogInfo: (ref, gids) => callWorkerApi(resolveAccountId(ref), 'batchGetFriendDogInfo', gids),
        syncFriendsFromGids: (ref, gids) => callWorkerApi(resolveAccountId(ref), 'syncFriendsFromGids', gids, SYNC_TIMEOUT),
        discoverQqFriendGids: (ref) => callWorkerApi(resolveAccountId(ref), 'discoverQqFriendGids', SYNC_TIMEOUT),
        fetchFriendsDogInfo: (ref) => callWorkerApi(resolveAccountId(ref), 'fetchFriendsDogInfo', DOG_INFO_TIMEOUT),
        delFriend: (ref, gid) => callWorkerApi(resolveAccountId(ref), 'delFriend', gid),

        // ========== 仓库 ==========
        useItem: (ref, itemId, count, uid) => callWorkerApi(resolveAccountId(ref), 'useItem', itemId, count, uid),
        sellItems: (ref, items) => callWorkerApi(resolveAccountId(ref), 'sellItems', items),

        // ========== 每日礼包 ==========
        getDailyGifts: (ref) => callWorkerApi(resolveAccountId(ref), 'getDailyGiftOverview'),

        // ========== Mall ==========
        getMallGoods: (ref) => callWorkerApi(resolveAccountId(ref), 'getMallGoods'),
        buyMallGoods: (ref, goodsId, count) => callWorkerApi(resolveAccountId(ref), 'buyMallGoods', goodsId, count),
        getMysteryShop: (ref) => callWorkerApi(resolveAccountId(ref), 'getMysteryShop'),
        buyMysteryShopGoods: (ref, npcId) => callWorkerApi(resolveAccountId(ref), 'buyMysteryShopGoods', npcId),
        abandonMysteryShop: (ref) => callWorkerApi(resolveAccountId(ref), 'abandonMysteryShop'),
        getRareShop: (ref, force = false) => callWorkerApi(resolveAccountId(ref), 'getRareShop', force),
        buyRareShopGoods: (ref, input) => callWorkerApi(resolveAccountId(ref), 'buyRareShopGoods', input || {}),
        refreshRareShop: (ref, input) => callWorkerApi(resolveAccountId(ref), 'refreshRareShop', input || {}),
        refreshRareShopByAd: (ref) => callWorkerApi(resolveAccountId(ref), 'refreshRareShopByAd'),
        runRareShopAutoBuy: (ref) => callWorkerApi(resolveAccountId(ref), 'runRareShopAutoBuy'),

        // ========== Close Friends ==========
        getCloseFriendOverview: (ref, force = false) => callWorkerApi(resolveAccountId(ref), 'getCloseFriendOverview', force),
        applyCloseFriend: (ref, gid, relationType) => callWorkerApi(resolveAccountId(ref), 'applyCloseFriend', gid, relationType),
        acceptCloseFriend: (ref, gid, applyType = 1) => callWorkerApi(resolveAccountId(ref), 'acceptCloseFriend', gid, applyType),
        rejectCloseFriend: (ref, gid, applyType = 1) => callWorkerApi(resolveAccountId(ref), 'rejectCloseFriend', gid, applyType),
        dissolveCloseFriend: (ref, gid, check = 0) => callWorkerApi(resolveAccountId(ref), 'dissolveCloseFriend', gid, check),
        setCloseFriendRemark: (ref, gid, remark) => callWorkerApi(resolveAccountId(ref), 'setCloseFriendRemark', gid, remark),
        setCloseFriendPrivilege: (ref, gid, setting) => callWorkerApi(resolveAccountId(ref), 'setCloseFriendPrivilege', gid, setting || {}),
        claimCloseFriendReward: (ref, input) => callWorkerApi(resolveAccountId(ref), 'claimCloseFriendReward', input || {}),
        helpPlantCloseFriend: (ref, gid, options) => callWorkerApi(resolveAccountId(ref), 'helpPlantCloseFriend', gid, options || {}),
        helpHarvestCloseFriend: (ref, gid, options) => callWorkerApi(resolveAccountId(ref), 'helpHarvestCloseFriend', gid, options || {}),
        getIntimacyItems: (ref, freshBag = false) => callWorkerApi(resolveAccountId(ref), 'getIntimacyItems', freshBag),
        checkIntimacyWeeklyLimit: (ref, gid, itemId = 0) => callWorkerApi(resolveAccountId(ref), 'checkIntimacyWeeklyLimit', gid, itemId),
        useIntimacyItem: (ref, payload) => callWorkerApi(resolveAccountId(ref), 'useIntimacyItem', payload || {}),
        clearOwnFarmSocialEvent: (ref, itemId, options) => (
            options
                ? callWorkerApi(resolveAccountId(ref), 'clearOwnFarmSocialEvent', itemId, options)
                : callWorkerApi(resolveAccountId(ref), 'clearOwnFarmSocialEvent', itemId)
        ),

        // ========== Activity ==========
        getActivityDiscoveryList: (ref) => callWorkerApi(resolveAccountId(ref), 'getActivityDiscoveryList'),
        getOfficialAnnouncements: (ref) => callWorkerApi(resolveAccountId(ref), 'getOfficialAnnouncements'),
        getActivityGroupSnapshot: (ref, activityId, uid = '') => callWorkerApi(resolveAccountId(ref), 'getActivityGroupSnapshot', activityId, uid),
        getMapleMarketActivity: (ref) => callWorkerApi(resolveAccountId(ref), 'getMapleMarketActivity'),
        queryMapleMarketActivity: (ref, kind, params) => callWorkerApi(resolveAccountId(ref), 'queryMapleMarketActivity', kind, params),
        operateMapleMarket: (ref, action, input) => callWorkerApi(resolveAccountId(ref), 'operateMapleMarket', action, input),
        getTravelBattlePassActivity: (ref) => callWorkerApi(resolveAccountId(ref), 'getTravelBattlePassActivity'),
        operateTravelBattlePass: (ref, action, input) => callWorkerApi(resolveAccountId(ref), 'operateTravelBattlePass', action, input),
        getPlumWineActivity: (ref) => callWorkerApi(resolveAccountId(ref), 'getPlumWineActivity'),
        operatePlumWine: (ref, action, input) => callWorkerApi(resolveAccountId(ref), 'operatePlumWine', action, input),
        getSnowVillageActivity: (ref) => callWorkerApi(resolveAccountId(ref), 'getSnowVillageActivity'),
        operateSnowVillage: (ref, action, input) => callWorkerApi(resolveAccountId(ref), 'operateSnowVillage', action, input),
        getInviteGiftActivity: (ref) => callWorkerApi(resolveAccountId(ref), 'getInviteGiftActivity'),
        queryInviteGift: (ref, kind) => callWorkerApi(resolveAccountId(ref), 'queryInviteGift', kind),
        operateInviteGift: (ref, action, input) => callWorkerApi(resolveAccountId(ref), 'operateInviteGift', action, input),
        // 奶茶热销中（S4）已于 2026-11-16 退役归档（core/archive/milk-tea/）：
        // getMilkTeaActivity/queryMilkTeaActivity/operateMilkTea 转发与对应
        // Worker case 一并移除，旧链路不可达。
        // S3 萌宠 / 秋祈良愿 / 快乐不独享已随 S4 轮换下架（2026-10-15 退役）：
        // getBearActivity/getWishActivity/getHappyShareActivity/operatePetDiary/
        // operateSeasonWish 转发与对应 Worker case 一并移除，旧链路不可达。

        // ========== Illustrated ==========
        getIllustratedList: (ref, type, level) => callWorkerApi(resolveAccountId(ref), 'getIllustratedList', type, level),
        claimIllustratedRewards: (ref, type) => callWorkerApi(resolveAccountId(ref), 'claimIllustratedRewards', type),

        // ========== Career ==========
        getCareerInfo: (ref, gid) => callWorkerApi(resolveAccountId(ref), 'getCareerInfo', gid),

        // ========== 配置 ==========
        setAutomation: async (ref, key, value) => {
            const id = resolveAccountId(ref);
            if (!id) throw new Error('Missing x-account-id');
            store.setAutomation(key, value, id);
            const rev = nextConfigRevision();
            broadcastConfigToWorkers(id);
            return { automation: store.getAutomation(id), configRevision: rev };
        },

        saveSettings: async (ref, settings) => {
            const id = resolveAccountId(ref);
            if (!id) throw new Error('Missing x-account-id');
            const s = settings && typeof settings === 'object' ? settings : {};
            const patch = {
                plantingStrategy: s.plantingStrategy !== undefined ? s.plantingStrategy : s.strategy,
                preferredSeedId: s.preferredSeedId !== undefined ? s.preferredSeedId : s.seedId,
                prioritize2x2Crops: s.prioritize2x2Crops,
                intervals: s.intervals,
                friendQuietHours: s.friendQuietHours,
                kickoutRelogin: s.kickoutRelogin,
                autoCodeRefresh: s.autoCodeRefresh,
                restaurantDecorConfig: s.restaurantDecorConfig,
                restaurantRestockConfig: s.restaurantRestockConfig,
                stealDelaySeconds: s.stealDelaySeconds,
                stealDelayMaxSeconds: s.stealDelayMaxSeconds,
                plantOrderRandom: s.plantOrderRandom,
                plantDelaySeconds: s.plantDelaySeconds,
                fertilizerBuyOrganicCount: s.fertilizerBuyOrganicCount,
                fertilizerBuyOrganicThresholdHours: s.fertilizerBuyOrganicThresholdHours,
                fertilizerBuyNormalCount: s.fertilizerBuyNormalCount,
                fertilizerBuyNormalThresholdHours: s.fertilizerBuyNormalThresholdHours,
                fertilizerBuyCheckIntervalMinutes: s.fertilizerBuyCheckIntervalMinutes,
                goldenBugKeepCount: s.goldenBugKeepCount,
                goldenBugRoundLimit: s.goldenBugRoundLimit,
                autoAcceptFriendMinLevel: s.autoAcceptFriendMinLevel,
                bagSeedPriority: s.bagSeedPriority,
                bagSeedKnownIds: s.bagSeedKnownIds,
                bagSeedFallbackStrategy: s.bagSeedFallbackStrategy,
                pastureBuyStrategy: s.pastureBuyStrategy,
                pasturePreferredAnimal: s.pasturePreferredAnimal,
                pastureStealWhitelist: s.pastureStealWhitelist,
                petTravelDogStrategy: s.petTravelDogStrategy,
                petTravelPreferredDog: s.petTravelPreferredDog,
                petTravelFoodStrategy: s.petTravelFoodStrategy,
                petTravelPreferredFood: s.petTravelPreferredFood,
                petTravelPreferredFoodLevel: s.petTravelPreferredFoodLevel,
                petTravelAcceptInviteGids: s.petTravelAcceptInviteGids,
                petTravelSendInviteGids: s.petTravelSendInviteGids,
                closeFriendHelpPlantSeedId: s.closeFriendHelpPlantSeedId,
            };
            store.applyConfigSnapshot(patch, { accountId: id });
            const rev = nextConfigRevision();
            broadcastConfigToWorkers(id);
            if (s.autoCodeRefresh && typeof scheduleAutoCodeRefresh === 'function') {
                scheduleAutoCodeRefresh(id);
            }
            return {
                strategy: store.getPlantingStrategy(id),
                preferredSeed: store.getPreferredSeed(id),
                prioritize2x2Crops: store.getPrioritize2x2Crops(id),
                intervals: store.getIntervals(id),
                friendQuietHours: store.getFriendQuietHours(id),
                kickoutRelogin: store.getKickoutRelogin(id),
                autoCodeRefresh: store.getAutoCodeRefresh(id),
                restaurantDecorConfig: typeof store.getRestaurantDecorConfig === 'function'
                    ? store.getRestaurantDecorConfig(id)
                    : { templateId: 2, maxCoinSpend: 0, reserveCoin: 0, buySkins: true, buyFurnitures: true },
                restaurantRestockConfig: typeof store.getRestaurantRestockConfig === 'function'
                    ? store.getRestaurantRestockConfig(id)
                    : { intervalMinutes: 0, windowEnabled: false, windowStart: '08:00', windowEnd: '23:00' },
                stealDelaySeconds: store.getStealDelaySeconds(id),
                stealDelayMaxSeconds: typeof store.getStealDelayMaxSeconds === 'function'
                    ? store.getStealDelayMaxSeconds(id)
                    : 0,
                plantOrderRandom: store.getPlantOrderRandom(id),
                plantDelaySeconds: store.getPlantDelaySeconds(id),
                fertilizerBuyOrganicCount: store.getFertilizerBuyOrganicCount(id),
                fertilizerBuyOrganicThresholdHours: store.getFertilizerBuyOrganicThresholdHours(id),
                fertilizerBuyNormalCount: store.getFertilizerBuyNormalCount(id),
                fertilizerBuyNormalThresholdHours: store.getFertilizerBuyNormalThresholdHours(id),
                fertilizerBuyCheckIntervalMinutes: store.getFertilizerBuyCheckIntervalMinutes(id),
                goldenBugKeepCount: store.getConfigSnapshot(id).goldenBugKeepCount,
                goldenBugRoundLimit: store.getConfigSnapshot(id).goldenBugRoundLimit,
                autoAcceptFriendMinLevel: store.getAutoAcceptFriendMinLevel(id),
                bagSeedPriority: store.getBagSeedPriority(id),
                bagSeedFallbackStrategy: store.getBagSeedFallbackStrategy(id),
                pastureBuyStrategy: store.getPastureBuyStrategy(id),
                pasturePreferredAnimal: store.getPasturePreferredAnimal(id),
                pastureStealWhitelist: store.getPastureStealWhitelist(id),
                petTravelDogStrategy: store.getPetTravelDogStrategy(id),
                petTravelPreferredDog: store.getPetTravelPreferredDog(id),
                petTravelFoodStrategy: store.getPetTravelFoodStrategy(id),
                petTravelPreferredFood: store.getPetTravelPreferredFood(id),
                petTravelPreferredFoodLevel: store.getPetTravelPreferredFoodLevel(id),
                petTravelAcceptInviteGids: store.getPetTravelAcceptInviteGids(id),
                petTravelSendInviteGids: store.getPetTravelSendInviteGids(id),
                configRevision: rev
            };
        },

        invalidateAccountCredentialTasks: (ref) => {
            const id = resolveAccountId(ref);
            if (id && typeof stopAutoCodeRefresh === 'function') stopAutoCodeRefresh(id);
        },

        saveAutoCodeRefresh: async (ref, config) => {
            const id = resolveAccountId(ref);
            if (!id) throw new Error('Missing x-account-id');
            const data = store.setAutoCodeRefresh(id, config || {});
            if (typeof scheduleAutoCodeRefresh === 'function') scheduleAutoCodeRefresh(id);
            return { autoCodeRefresh: data };
        },

        refreshAccountCode: async (ref, reason) => {
            const id = resolveAccountId(ref);
            if (!id) throw new Error('Missing x-account-id');
            if (typeof refreshAccountCode !== 'function') throw new Error('自动刷新服务不可用');
            const ok = await refreshAccountCode(id, reason || 'manual');
            return { ok };
        },

        // 自助扫码「授权已保存但换码/启动未收口」时的自动恢复排程：沿既有
        // scheduleRelogin（原 intervalMinutes 节奏 + 每日 5 次/连续失败 3 次的
        // 既有预算与退避），只做接线，不改分类/预算/节奏。reason 原样上抛，
        // 由 runtime-engine 接线统一包装为分类器已识别的
        // refresh_failed:rescan:<stage>（裸阶段码不计预算会永远循环）。
        // 预算耗尽或运行时未接线时如实返回 false，保留手动「重试登录农场」。
        scheduleRescanRecovery: (ref, reason) => {
            const id = resolveAccountId(ref);
            if (!id || typeof scheduleRescanRecovery !== 'function') return false;
            try {
                return scheduleRescanRecovery(id, reason || 'rescan_recovery') === true;
            } catch {
                return false;
            }
        },

        setUITheme: async (theme) => {
            const result = store.setUITheme(theme);
            return { ui: result.ui || store.getUI() };
        },

        broadcastConfig: (accountId) => {
            broadcastConfigToWorkers(accountId);
        },

        setRuntimeAccountName: (ref, name) => {
            const id = resolveAccountId(ref);
            if (!id) return;
            const worker = workers[id];
            if (worker) {
                worker.name = String(name || worker.name || id);
            }
        },

        // ========== 账号管理 ==========
        getAccounts: () => {
            const data = getAccounts();
            data.accounts.forEach(acc => {
                const worker = workers[acc.id];
                acc.running = !!worker;
                acc.autoLogin = store.isAccountAutoLogin(acc);
                acc.hasWxCredential = !!acc.loginBuffer;
                acc.hasMengkaCredential = hasMengkaBinding(acc);
                // 微信账号凭据已被判定明确失效、等待用户重新扫码。
                acc.needsWxRescan = acc.platform === 'wx'
                    && typeof needsWxRescan === 'function'
                    && needsWxRescan(acc.id) === true;
                delete acc.loginBuffer;
                delete acc.refreshtoken;
                delete acc.accesstoken;
                delete acc.wxCredentialExpiresAt;
                delete acc.wxCredentialExpiresIn;
                delete acc.wxRefreshTokenObservedAt;
                delete acc.wxCredentialLastSuccessAt;
                if (worker && worker.status && worker.status.status && worker.status.status.name) {
                    acc.nick = worker.status.status.name;
                }
            });
            return data;
        },

        // 自助扫码已换发并落盘新 Code，直接沿现有 Worker 路径恢复，避免再次换码。
        // startWorker 是纯取值器（true=已拉起 / false=拒绝），必须如实透传：
        // 不能把「新授权已保存」冒充成「账号已启动」（2026-10-04 授权后未登录事故）。
        startAccountFromSavedWxCode: (ref, expectedCode) => {
            const id = resolveAccountId(ref);
            const account = findAccount(id || ref);
            if (!account || account.platform !== 'wx' || !account.loginBuffer
                || !expectedCode || account.code !== expectedCode) return false;
            store.addOrUpdateAccount({ id: account.id, autoLogin: true });
            if (typeof scheduleAutoCodeRefresh === 'function') scheduleAutoCodeRefresh(account.id);
            return startWorker(findAccount(id || ref) || account);
        },

        startAccount: async (ref, options = {}) => {
            const id = resolveAccountId(ref);
            const account = findAccount(id || ref);
            if (!account) return false;
            store.addOrUpdateAccount({ id: account.id, autoLogin: true });
            if (typeof scheduleAutoCodeRefresh === 'function') scheduleAutoCodeRefresh(account.id);
            const latest = findAccount(id || ref) || account;
            const skipCodeRefresh = Boolean(options && options.skipCodeRefresh === true);
            const mengkaCfg = typeof store.getMengkaConfig === 'function' ? store.getMengkaConfig() : null;
            const canRefreshMengka = hasMengkaBinding(latest)
                && Boolean(mengkaCfg && mengkaCfg.enabled === true && String(mengkaCfg.serviceToken || '').trim());
            if (!skipCodeRefresh && typeof refreshAccountCode === 'function'
                && ((latest.platform === 'wx' && latest.loginBuffer) || canRefreshMengka)) {
                const refreshed = await refreshAccountCode(latest.id, 'manual_start');
                if (refreshed) return true;
            }
            startWorker(latest);
            return true;
        },

        stopAccount: (ref) => {
            const id = resolveAccountId(ref);
            const account = findAccount(id || ref);
            if (!account) return false;
            if (id) stopWorker(id);
            return true;
        },

        holdAccountOffline: (ref) => {
            const id = resolveAccountId(ref);
            const account = findAccount(id || ref);
            if (!account) return false;
            store.addOrUpdateAccount({ id: account.id, autoLogin: false });
            if (typeof stopAutoCodeRefresh === 'function') stopAutoCodeRefresh(account.id);
            if (id) stopWorker(id);
            return true;
        },

        restartAccount: (ref) => {
            const id = resolveAccountId(ref);
            const account = findAccount(id || ref);
            if (!account) return false;
            // restartWorker：true/false = 同步 startWorker 的结果；undefined = 重启
            // 已排队（等旧进程退出后拉起）。原样透传，调用方据此区分「已提交
            // 重连」与「真正启动」，绝不把排队冒充已连接。
            return restartWorker(account);
        },

        isAccountRunning: (ref) => {
            const id = resolveAccountId(ref);
            return !!(id && workers[id]);
        },

        getRunningAccountCount: () => Object.keys(workers).length,

        // ========== 调度器状态 ==========
        getSchedulerStatus: async (ref) => {
            const id = resolveAccountId(ref);
            const runtimeSchedulers = getSchedulerRegistrySnapshot();
            let workerSchedulers = null;
            let workerError = '';

            if (!id) {
                return { accountId: '', runtime: runtimeSchedulers, worker: workerSchedulers, workerError: '' };
            }

            if (!workers[id]) {
                return { accountId: id, runtime: runtimeSchedulers, worker: workerSchedulers, workerError: '账号未运行' };
            }

            try {
                workerSchedulers = await callWorkerApi(id, 'getSchedulers');
            } catch (err) {
                workerError = err && err.message ? err.message : String(err || 'unknown');
            }

            return { accountId: id, runtime: runtimeSchedulers, worker: workerSchedulers, workerError };
        }
    };
}

module.exports = { createDataProvider };
