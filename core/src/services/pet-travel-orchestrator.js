/**
 * 宠物旅行自动化编排与面板手动操作服务
 *
 * 自动化闭环：
 * 1. 领初始物资 (ClaimInitialItem)
 * 2. 领归来结算 (ClaimSettle)
 * 3. 领旅行信件 (ClaimLetter)
 * 4. 空闲且无疲劳时：选狗 -> 选金币食物（无库存时仅用金币 1001 自动买 1 份）-> 可选带普通玩具 -> PlaceItem 出发
 *
 * 硬安全护栏：
 * - 自动流程严禁购买或消耗钻石（1004）及未知货币商品；
 * - 手动购买钻石或未知货币商品时，必须携带 confirmDiamond: true 二次确认，否则抛出 DIAMOND_CONFIRM_REQUIRED。
 */

const { getUserState, isConnected } = require('../utils/network');
const { toNum, log, logWarn } = require('../utils/utils');
const {
    getAutomation,
    getPetTravelDogStrategy,
    getPetTravelPreferredDog,
    getPetTravelFoodStrategy,
    getPetTravelPreferredFood,
    getPetTravelPreferredFoodLevel,
    getPetTravelAcceptInviteGids,
    getPetTravelSendInviteGids,
} = require('../models/store');
const { recordEvent } = require('./daily-events');
const dogSkillGifts = require('./dog-skill-gifts');
const api = require('./pet-travel-api');
const analyzer = require('./pet-travel-analyzer');
const cardbook = require('./pet-travel-cardbook');

const UNLOCK_COOLDOWN_MS = 30 * 60_000;
const AUTO_INVITE_RETRY_MS = 10 * 60_000;

let isCheckingPetTravel = false;
let nextReadyAtMs = 0;
let unlockCooldownUntil = 0;
let unlockLoggedOnce = false;
let lastAutoInviteTripId = 0;
let lastAutoInviteAt = 0;

function businessError(code, message) {
    const err = new Error(message);
    err.code = code;
    err.business = true;
    return err;
}

function isSystemLockedError(err) {
    const msg = String((err && err.message) || err || '');
    return /未解锁|未开启|系统未开放|功能未开启|code=\s*(?:1000\d+|2000\d+)/.test(msg)
        && !/钻石|余额|金币/.test(msg);
}

function isDogUnavailablePlaceError(err) {
    const msg = String((err && err.message) || err || '');
    return /code=\s*10490(?:09|10|11)\b|正在看家|疲劳|TravelDogGuarding|TravelDogFatigued|TravelDogBusy/.test(msg);
}

function isDogGuardingPlaceError(err) {
    const msg = String((err && err.message) || err || '');
    return /code=\s*1049009\b|正在看家|TravelDogGuarding/.test(msg);
}

function computeNextFatigueWakeMs(analysis, allowSwapGuard, nowMs = Date.now()) {
    if (!analysis || analysis.activeDog) return 0;
    const nowSec = Math.floor(nowMs / 1000);
    const dogs = Array.isArray(analysis.dogs) ? analysis.dogs : [];
    const fatiguedTimes = dogs
        .filter(d => d.activated && !d.expired && d.fatigueUntil > nowSec && (
            !d.isDeployed || (allowSwapGuard && analyzer.selectGuardReplacementDog(analysis, d.dogId))
        ))
        .map(d => d.fatigueUntil);
    return fatiguedTimes.length > 0 ? (Math.min(...fatiguedTimes) + 2) * 1000 : 0;
}

function summarizeItemsText(items = []) {
    return (Array.isArray(items) ? items : [])
        .filter(it => toNum(it && it.count) > 0)
        .map(it => `${it.name || analyzer.resolveItemName(it.id)}×${it.count}`)
        .join('、');
}

function getNextPetTravelReadyInMs(nowMs = Date.now()) {
    if (unlockCooldownUntil > nowMs) {
        return unlockCooldownUntil - nowMs;
    }
    if (nextReadyAtMs > nowMs) {
        return nextReadyAtMs - nowMs;
    }
    return 0;
}

function updateNextReadyAt(analysis, nowMs = Date.now()) {
    if (!analysis) {
        nextReadyAtMs = 0;
        return;
    }
    if (analysis.nextWakeAtMs && analysis.nextWakeAtMs > nowMs) {
        nextReadyAtMs = analysis.nextWakeAtMs;
        return;
    }
    nextReadyAtMs = 0;
}

function resetPetTravelStateForTests() {
    isCheckingPetTravel = false;
    nextReadyAtMs = 0;
    unlockCooldownUntil = 0;
    unlockLoggedOnce = false;
    lastAutoInviteTripId = 0;
    lastAutoInviteAt = 0;
    api.invalidatePanelCache();
}

/**
 * 拉取一次 DogInfo（失败时降级返回 null，不阻塞旅行状态展示）
 */
async function safeGetDogInfo(usePanelCache = false) {
    try {
        return usePanelCache
            ? await dogSkillGifts.getDogInfoForPanel()
            : await dogSkillGifts.getDogInfo();
    } catch {
        return null;
    }
}

/**
 * 执行一轮宠物旅行自动化（worker 调度与面板「立即执行一轮」共用）
 */
async function checkPetTravel(options = {}) {
    const force = Boolean(options && options.force);
    const nowMs = Date.now();
    if (!force && unlockCooldownUntil > nowMs) {
        return { hadWork: false, actions: [], skipped: 'locked_cooldown' };
    }
    if (isCheckingPetTravel) {
        return { hadWork: false, actions: [], skipped: 'busy' };
    }
    if (!isConnected()) {
        return { hadWork: false, actions: [], skipped: 'disconnected' };
    }

    const auto = getAutomation() || {};
    if (!force && !auto.pet_travel) {
        return { hadWork: false, actions: [], skipped: 'disabled' };
    }

    isCheckingPetTravel = true;
    const actions = [];
    const accountId = process.env.FARM_ACCOUNT_ID || '';

    try {
        let infoReply = await api.getTravelInfo();
        let summary = infoReply && infoReply.summary;
        if (!summary) {
            return { hadWork: false, actions: [], view: null };
        }
        unlockCooldownUntil = 0;
        unlockLoggedOnce = false;

        let dogInfoReply = await safeGetDogInfo(false);
        let analysis = analyzer.analyzeTravelSummary(summary, dogInfoReply, Date.now());

        // 1. 领取初始旅行物资
        if (analysis.hasPendingInitial) {
            try {
                const initRsp = await api.claimInitialItem();
                if (initRsp && initRsp.summary) summary = initRsp.summary;
                actions.push('领取初始行囊物资');
                log('宠物旅行', '已领取初始旅行物资', { module: 'pet_travel', event: 'claim_initial' });
                analysis = analyzer.analyzeTravelSummary(summary, dogInfoReply, Date.now());
            } catch (err) {
                logWarn('宠物旅行', `领取初始物资失败: ${err.message || err}`);
            }
        }

        // 2. 领取旅行归来结算奖励
        if (analysis.hasPendingSettle && (force || auto.pet_travel_auto_settle !== false)) {
            try {
                const settleRsp = await api.claimSettle();
                if (settleRsp && settleRsp.summary) summary = settleRsp.summary;
                const rewards = analyzer.normalizeRewardList(settleRsp && settleRsp.claimed && settleRsp.claimed.rewards);
                const rewardText = summarizeItemsText(rewards) || '结算完成';
                actions.push(`领取归来结算(${rewardText})`);
                log('宠物旅行', `旅行归来领奖: ${rewardText}`, {
                    module: 'pet_travel',
                    event: 'claim_settle',
                    rewardCount: rewards.length,
                });
                recordEvent(accountId, 'info', 'pet_travel_settle', `宠物旅行归来领奖：${rewardText}`);
                analysis = analyzer.analyzeTravelSummary(summary, dogInfoReply, Date.now());
            } catch (err) {
                logWarn('宠物旅行', `领取归来结算失败: ${err.message || err}`);
            }
        }

        // 3. 领取未读旅行信件奖励
        if (analysis.letters.length > 0 && (force || auto.pet_travel_auto_letter !== false)) {
            let claimedLetters = 0;
            for (const letter of analysis.letters) {
                try {
                    const rsp = await api.claimLetter(letter.uid);
                    const items = (Array.isArray(rsp && rsp.items) ? rsp.items : [])
                        .map(it => ({
                            id: toNum(it && it.id),
                            count: toNum(it && it.count),
                            name: analyzer.resolveItemName(it && it.id),
                        }));
                    const text = summarizeItemsText(items);
                    claimedLetters += 1;
                    actions.push(`领取信件#${letter.uid}${text ? `(${text})` : ''}`);
                    log('宠物旅行', `已领取旅行信件 #${letter.uid}${text ? `：${text}` : ''}`, {
                        module: 'pet_travel',
                        event: 'claim_letter',
                        uid: letter.uid,
                    });
                } catch (err) {
                    logWarn('宠物旅行', `领取信件 #${letter.uid} 失败: ${err.message || err}`);
                }
            }
            if (claimedLetters > 0) {
                infoReply = await api.getTravelInfo();
                if (infoReply && infoReply.summary) summary = infoReply.summary;
                analysis = analyzer.analyzeTravelSummary(summary, dogInfoReply, Date.now());
            }
        }

        // 4. 空闲时自动选狗并出发（支持自动将疲劳狗/闲置狗换上看家，释放原看家犬出发）
        if (!analysis.activeDog && !analysis.hasPendingSettle && (force || auto.pet_travel_auto_depart !== false)) {
            if (!dogInfoReply) {
                dogInfoReply = await safeGetDogInfo(false);
                analysis = analyzer.analyzeTravelSummary(summary, dogInfoReply, Date.now());
            }
            const dogStrategy = getPetTravelDogStrategy();
            const preferredDogId = getPetTravelPreferredDog();
            const allowSwapGuard = auto.pet_travel_auto_swap_guard !== false;
            const foodStrategy = getPetTravelFoodStrategy();
            const preferredFoodId = getPetTravelPreferredFood();
            const preferredFoodLevel = typeof getPetTravelPreferredFoodLevel === 'function'
                ? getPetTravelPreferredFoodLevel()
                : 0;
            const allowAutoBuyGold = auto.pet_travel_auto_buy_food !== false;
            const excludedDogIds = new Set();
            const maxAttempts = Math.max(1, (analysis.dogs || []).length + 1);
            let boughtFoodInRound = false;
            let departed = false;

            for (let attempt = 0; attempt < maxAttempts; attempt++) {
                const chosenDog = analyzer.selectAutoDog(analysis, {
                    strategy: dogStrategy,
                    preferredDogId,
                    allowSwapGuard,
                    excludeDogIds: excludedDogIds,
                });
                if (!chosenDog) {
                    if (!allowSwapGuard) {
                        const wakeMs = computeNextFatigueWakeMs(analysis, false, Date.now());
                        if (wakeMs > 0) analysis = { ...analysis, nextWakeAtMs: wakeMs };
                    }
                    break;
                }

                // 先校验食物可用性，避免食物不足/买不起时无谓更换看家犬
                const currentGold = toNum(getUserState().gold);
                const foodPlan = analyzer.selectAutoFood(analysis, {
                    strategy: foodStrategy,
                    preferredFoodId,
                    preferredFoodLevel,
                    allowAutoBuyGold,
                    currentGold,
                });
                if (foodPlan && foodPlan.source === 'insufficient_gold') {
                    log('宠物旅行', `金币不足，跳过自动购买 ${foodPlan.name}（需要 ${foodPlan.price} 金币）`, {
                        module: 'pet_travel',
                        event: 'skip_insufficient_gold',
                    });
                    break;
                }
                if (!foodPlan) {
                    break;
                }

                // 若选中的是看家犬且存在替补看家犬（优先疲劳狗），先换替补狗看家再买食物/出发
                if (chosenDog.isDeployed) {
                    const guardDog = chosenDog.swapGuardDog;
                    if (!allowSwapGuard || !guardDog) {
                        excludedDogIds.add(chosenDog.dogId);
                        continue;
                    }
                    try {
                        await dogSkillGifts.deployDog(guardDog.dogId);
                        const guardStateLabel = guardDog.fatigueRemainSec > 0 ? '（疲劳中）' : '';
                        actions.push(`换 ${guardDog.name}${guardStateLabel} 看家以释放 ${chosenDog.name}`);
                        log('宠物旅行', `已自动切换 ${guardDog.name}${guardStateLabel} 看家，释放 ${chosenDog.name} 准备出发`, {
                            module: 'pet_travel',
                            event: 'auto_swap_guard_dog',
                            deployedDogId: guardDog.dogId,
                            releasedDogId: chosenDog.dogId,
                            guardFatigued: guardDog.fatigueRemainSec > 0,
                        });
                        recordEvent(
                            accountId,
                            'info',
                            'pet_travel_swap_guard',
                            `切换 ${guardDog.name}${guardStateLabel} 看家，安排 ${chosenDog.name} 出发旅行`,
                        );
                        dogInfoReply = await safeGetDogInfo(false) || (dogInfoReply
                            ? { ...dogInfoReply, current_deployed_dog_id: guardDog.dogId }
                            : null);
                        analysis = analyzer.analyzeTravelSummary(summary, dogInfoReply, Date.now());
                    } catch (err) {
                        logWarn('宠物旅行', `自动换 ${guardDog.name} 看家失败，改试其他宠物: ${err.message || err}`);
                        excludedDogIds.add(chosenDog.dogId);
                        continue;
                    }
                }

                let readyToDepart = foodPlan.source === 'bag';
                if (foodPlan.source === 'buy_gold' && !boughtFoodInRound) {
                    // 二次硬防线：绝不允许非金币商品进入自动购买 RPC
                    const currency = analyzer.resolveGoodsCurrency({ id: foodPlan.goodsId, item_id: foodPlan.foodId });
                    if (currency.priceId !== analyzer.GOLD_ITEM_ID || !currency.canAutoBuy) {
                        logWarn('宠物旅行', `安全拦截：禁止自动购买非金币商品 goodsId=${foodPlan.goodsId}`);
                        break;
                    }
                    try {
                        const buyRsp = await api.buyGoods(foodPlan.goodsId, 1);
                        if (buyRsp && buyRsp.summary) summary = buyRsp.summary;
                        boughtFoodInRound = true;
                        readyToDepart = true;
                        actions.push(`金币购买 ${foodPlan.name}`);
                        log('宠物旅行', `金币自动购买行囊食物：${foodPlan.name}（-${foodPlan.price} 金币）`, {
                            module: 'pet_travel',
                            event: 'auto_buy_gold_food',
                            goodsId: foodPlan.goodsId,
                            price: foodPlan.price,
                        });
                        analysis = analyzer.analyzeTravelSummary(summary, dogInfoReply, Date.now());
                    } catch (err) {
                        logWarn('宠物旅行', `金币购买 ${foodPlan.name} 失败: ${err.message || err}`);
                        break;
                    }
                } else if (foodPlan.source === 'buy_gold' && boughtFoodInRound) {
                    break;
                }

                if (!readyToDepart) break;

                const toys = (force || auto.pet_travel_auto_toy !== false)
                    ? (() => {
                        const toy = analyzer.selectAutoToy(analysis);
                        return toy ? [{ id: toy.id, count: 1 }] : [];
                    })()
                    : [];
                const toyLabel = toys.length > 0 ? ` + ${analyzer.resolveItemName(toys[0].id)}` : '';

                let acceptedInvite = null;
                let placeRsp = null;
                if (auto.pet_travel_auto_accept_invite === true) {
                    try {
                        const recvRsp = await api.listReceivedInvites();
                        const receivedList = analyzer.normalizeReceivedInvites(recvRsp);
                        const acceptWhitelist = typeof getPetTravelAcceptInviteGids === 'function'
                            ? getPetTravelAcceptInviteGids()
                            : [];
                        acceptedInvite = analyzer.selectAutoAcceptInvite(receivedList, acceptWhitelist);
                    } catch (err) {
                        logWarn('宠物旅行', `读取结伴邀请失败，按单人出发处理: ${err.message || err}`);
                    }
                }

                if (acceptedInvite) {
                    try {
                        placeRsp = await api.placeItem({
                            dogId: chosenDog.dogId,
                            foods: [{ id: foodPlan.foodId, count: 1 }],
                            toys,
                            hostGid: acceptedInvite.hostGid,
                            tripId: acceptedInvite.tripId,
                            inviteToken: acceptedInvite.inviteToken,
                        });
                        if (placeRsp && placeRsp.summary) summary = placeRsp.summary;
                        analysis = analyzer.analyzeTravelSummary(summary, dogInfoReply, Date.now());
                        actions.push(`接受 ${acceptedInvite.name} 结伴并派遣 ${chosenDog.name} 出发(${foodPlan.name}${toyLabel})`);
                        log('宠物旅行', `已接受 ${acceptedInvite.name}（${acceptedInvite.hostGid}）的结伴邀请，派遣 ${chosenDog.name} 出发：${foodPlan.name}${toyLabel}`, {
                            module: 'pet_travel',
                            event: 'auto_accept_invite_depart',
                            dogId: chosenDog.dogId,
                            foodId: foodPlan.foodId,
                            toyId: toys[0] ? toys[0].id : 0,
                            hostGid: acceptedInvite.hostGid,
                            tripId: acceptedInvite.tripId,
                        });
                        recordEvent(accountId, 'info', 'pet_travel_depart', `与 ${acceptedInvite.name} 结伴，派遣 ${chosenDog.name} 去旅行`);
                        departed = true;
                    } catch (err) {
                        if (isDogUnavailablePlaceError(err)) {
                            logWarn('宠物旅行', `${chosenDog.name} 当前不可出发(${err.message || err})，改试其他可用宠物`);
                            if (isDogGuardingPlaceError(err)) {
                                dogInfoReply = await safeGetDogInfo(false) || dogInfoReply;
                                analysis = analyzer.analyzeTravelSummary(summary, dogInfoReply, Date.now());
                            }
                            excludedDogIds.add(chosenDog.dogId);
                            continue;
                        }
                        logWarn('宠物旅行', `接受 ${acceptedInvite.name} 结伴邀请失败，回退单人出发: ${err.message || err}`);
                        acceptedInvite = null;
                    }
                }

                if (!placeRsp) {
                    try {
                        placeRsp = await api.placeItem({
                            dogId: chosenDog.dogId,
                            foods: [{ id: foodPlan.foodId, count: 1 }],
                            toys,
                        });
                        if (placeRsp && placeRsp.summary) summary = placeRsp.summary;
                        analysis = analyzer.analyzeTravelSummary(summary, dogInfoReply, Date.now());
                        actions.push(`派遣 ${chosenDog.name} 出发(${foodPlan.name}${toyLabel})`);
                        log('宠物旅行', `已派遣 ${chosenDog.name} 出发旅行：${foodPlan.name}${toyLabel}`, {
                            module: 'pet_travel',
                            event: 'auto_depart',
                            dogId: chosenDog.dogId,
                            foodId: foodPlan.foodId,
                            toyId: toys[0] ? toys[0].id : 0,
                        });
                        recordEvent(accountId, 'info', 'pet_travel_depart', `派遣 ${chosenDog.name} 带 ${foodPlan.name}${toyLabel} 去旅行`);
                        departed = true;
                    } catch (err) {
                        if (isDogUnavailablePlaceError(err)) {
                            logWarn('宠物旅行', `派遣 ${chosenDog.name} 出发失败(${err.message || err})，尝试其他可用宠物`);
                            if (isDogGuardingPlaceError(err)) {
                                dogInfoReply = await safeGetDogInfo(false) || dogInfoReply;
                                analysis = analyzer.analyzeTravelSummary(summary, dogInfoReply, Date.now());
                            }
                            excludedDogIds.add(chosenDog.dogId);
                            continue;
                        }
                        logWarn('宠物旅行', `派遣 ${chosenDog.name} 出发失败: ${err.message || err}`);
                        break;
                    }
                }

                if (departed) break;
            }
        }

        // 5. 出发/准备中且暂无搭档时，按策略自动邀请好友结伴
        if (auto.pet_travel_auto_send_invite === true
            && analysis.activeDog
            && !analysis.partner
            && analysis.tripId > 0) {
            const nowInviteMs = Date.now();
            if (analysis.tripId !== lastAutoInviteTripId || nowInviteMs - lastAutoInviteAt >= AUTO_INVITE_RETRY_MS) {
                lastAutoInviteTripId = analysis.tripId;
                lastAutoInviteAt = nowInviteMs;
                try {
                    const sentRsp = await api.listSentInvites();
                    const sent = analyzer.normalizeSentInvites(sentRsp);
                    if (sent.canInvite) {
                        const sendWhitelist = typeof getPetTravelSendInviteGids === 'function'
                            ? getPetTravelSendInviteGids()
                            : [];
                        const targetGids = analyzer.selectAutoSendInviteGids(sent, sendWhitelist);
                        if (targetGids.length > 0) {
                            await api.sendInvite(targetGids);
                            const nameByGid = new Map(sent.friends.map(f => [f.gid, f.name]));
                            const namesText = targetGids.map(gid => nameByGid.get(gid) || String(gid)).join('、');
                            actions.push(`自动邀请结伴(${targetGids.length}位好友)`);
                            log('宠物旅行', `已自动发送结伴邀请给：${namesText}`, {
                                module: 'pet_travel',
                                event: 'auto_send_invite',
                                tripId: analysis.tripId,
                                gids: targetGids,
                            });
                            recordEvent(accountId, 'info', 'pet_travel_invite', `自动邀请好友结伴旅行：${namesText}`);
                        }
                    }
                } catch (err) {
                    logWarn('宠物旅行', `自动发送结伴邀请失败: ${err.message || err}`);
                }
            }
        }

        // 6. 旅行纪念（明信片图册）零消耗自动领奖（进度奖励 + 收件箱好友赠卡）
        if (force || auto.pet_travel_auto_settle !== false) {
            try {
                await cardbook.runCardBookAutoClaims({ actions, accountId });
            } catch (err) {
                logWarn('旅行纪念', `自动领奖检查失败: ${err.message || err}`);
            }
        }

        updateNextReadyAt(analysis, Date.now());
        return {
            hadWork: actions.length > 0,
            actions,
            view: analyzer.buildPanelView(analysis),
        };
    } catch (err) {
        if (isSystemLockedError(err)) {
            unlockCooldownUntil = Date.now() + UNLOCK_COOLDOWN_MS;
            if (!unlockLoggedOnce) {
                unlockLoggedOnce = true;
                log('宠物旅行', '宠物旅行系统尚未解锁，30 分钟内暂停自动巡查', {
                    module: 'pet_travel',
                    event: 'system_locked',
                });
            }
            return { hadWork: false, actions: [], skipped: 'locked' };
        }
        throw err;
    } finally {
        isCheckingPetTravel = false;
    }
}

/** 面板读取：合并旅行状态与狗狗激活列表 */
async function getPetTravelPanelView(forceRefresh = false) {
    const [infoReply, dogInfoReply] = await Promise.all([
        api.getTravelInfoForPanel(forceRefresh),
        safeGetDogInfo(!forceRefresh),
    ]);
    const summary = infoReply && infoReply.summary;
    const analysis = analyzer.analyzeTravelSummary(summary, dogInfoReply, Date.now());
    updateNextReadyAt(analysis, Date.now());
    return analyzer.buildPanelView(analysis);
}

/** 手动领取初始物资 */
async function manualClaimInitial() {
    const rsp = await api.claimInitialItem();
    const dogInfo = await safeGetDogInfo(true);
    const analysis = analyzer.analyzeTravelSummary(rsp && rsp.summary, dogInfo, Date.now());
    updateNextReadyAt(analysis, Date.now());
    return { view: analyzer.buildPanelView(analysis) };
}

/** 手动领取旅行结算 */
async function manualClaimSettle() {
    const rsp = await api.claimSettle();
    const dogInfo = await safeGetDogInfo(true);
    const analysis = analyzer.analyzeTravelSummary(rsp && rsp.summary, dogInfo, Date.now());
    updateNextReadyAt(analysis, Date.now());
    const rewards = analyzer.normalizeRewardList(rsp && rsp.claimed && rsp.claimed.rewards);
    return {
        rewards,
        view: analyzer.buildPanelView(analysis),
    };
}

/** 手动领取单封信件 */
async function manualClaimLetter(uid) {
    const targetUid = toNum(uid);
    if (targetUid <= 0) {
        throw businessError('PET_TRAVEL_INVALID_UID', '信件 UID 无效');
    }
    const rsp = await api.claimLetter(targetUid);
    const items = (Array.isArray(rsp && rsp.items) ? rsp.items : [])
        .map(it => ({
            id: toNum(it && it.id),
            count: toNum(it && it.count),
            name: analyzer.resolveItemName(it && it.id),
        }))
        .filter(it => it.id > 0 && it.count > 0);
    const view = await getPetTravelPanelView(true);
    return { items, unreadCount: toNum(rsp && rsp.unread_count), view };
}

/** 手动选狗/食物/玩具出发（可选携带受邀结伴参数） */
async function manualDepart({ dogId, foodId, foodCount = 1, toyId = 0, toyCount = 1, hostGid = 0, tripId = 0, inviteToken = '' }) {
    const dId = toNum(dogId);
    const fId = toNum(foodId);
    const fCount = Math.max(1, Math.min(9, toNum(foodCount) || 1));
    const tId = toNum(toyId);
    const tCount = Math.max(1, Math.min(9, toNum(toyCount) || 1));
    const hGid = Math.max(0, toNum(hostGid));
    const tTripId = Math.max(0, toNum(tripId));
    const token = String(inviteToken || '').trim();
    if (dId <= 0) throw businessError('PET_TRAVEL_INVALID_DOG', '请选择要出发的宠物');
    if (fId <= 0) throw businessError('PET_TRAVEL_INVALID_FOOD', '请选择旅行食物');

    const rsp = await api.placeItem({
        dogId: dId,
        foods: [{ id: fId, count: fCount }],
        toys: tId > 0 ? [{ id: tId, count: tCount }] : [],
        hostGid: hGid,
        tripId: tTripId,
        inviteToken: token,
    });
    const dogInfo = await safeGetDogInfo(true);
    const analysis = analyzer.analyzeTravelSummary(rsp && rsp.summary, dogInfo, Date.now());
    updateNextReadyAt(analysis, Date.now());
    const dogName = analyzer.getDogMeta(dId)?.name || `宠物#${dId}`;
    const foodText = `${analyzer.resolveItemName(fId)}×${fCount}`;
    const isJoinInvite = hGid > 0 && tTripId > 0 && token.length > 0;
    log('宠物旅行', isJoinInvite
        ? `接受好友(${hGid})结伴邀请，派遣 ${dogName} 出发（${foodText}）`
        : `手动派遣 ${dogName} 出发（${foodText}）`, {
        module: 'pet_travel',
        event: isJoinInvite ? 'manual_accept_invite_depart' : 'manual_depart',
        dogId: dId,
        foodId: fId,
        hostGid: hGid,
        tripId: tTripId,
    });
    return { view: analyzer.buildPanelView(analysis) };
}

/** 读取收到的结伴邀请与可邀请好友列表 */
async function getTravelInvitesView() {
    const [receivedRes, sentRes] = await Promise.all([
        api.listReceivedInvites().then(rsp => ({ ok: true, data: analyzer.normalizeReceivedInvites(rsp), error: '' }))
            .catch(err => ({ ok: false, data: [], error: String((err && err.message) || err || '读取收到邀请失败') })),
        api.listSentInvites().then(rsp => ({ ok: true, data: analyzer.normalizeSentInvites(rsp), error: '' }))
            .catch(err => ({ ok: false, data: { canInvite: false, total: 0, friends: [] }, error: String((err && err.message) || err || '读取可邀请好友失败') })),
    ]);

    return {
        received: receivedRes.data,
        receivedError: receivedRes.error,
        sent: sentRes.data,
        sentError: sentRes.error,
    };
}

/** 手动向指定好友发送结伴旅行邀请 */
async function manualSendInvite(gids = []) {
    const validGids = [];
    for (const raw of (Array.isArray(gids) ? gids : [])) {
        const gid = toNum(raw);
        if (gid > 0 && !validGids.includes(gid)) validGids.push(gid);
    }
    if (validGids.length === 0) {
        throw businessError('PET_TRAVEL_INVALID_INVITE_GIDS', '请选择要邀请的好友');
    }

    const rsp = await api.sendInvite(validGids);
    const invites = await getTravelInvitesView().catch(() => null);
    const tripId = toNum(rsp && rsp.trip_id);
    const inviteToken = String((rsp && rsp.invite_token) || '');
    log('宠物旅行', `已向 ${validGids.length} 位好友发送结伴旅行邀请`, {
        module: 'pet_travel',
        event: 'manual_send_invite',
        tripId,
        gids: validGids,
    });
    return {
        tripId,
        inviteToken,
        invitedGids: validGids,
        invites,
    };
}

/** 切换看家犬（DeployDog） */
async function manualDeployDog(dogId) {
    const dId = toNum(dogId);
    if (dId <= 0) {
        throw businessError('PET_TRAVEL_INVALID_DOG', '请选择要设为看家的宠物');
    }
    const [infoReply, dogInfoReply] = await Promise.all([
        api.getTravelInfo(),
        dogSkillGifts.getDogInfo(),
    ]);
    const analysis = analyzer.analyzeTravelSummary(infoReply && infoReply.summary, dogInfoReply, Date.now());
    const target = (analysis.dogs || []).find(d => d.dogId === dId);
    if (!target || !target.owned || !target.activated || target.expired) {
        throw businessError('PET_TRAVEL_DOG_UNAVAILABLE', '该宠物尚未激活或已过期，无法设为看家');
    }
    if (target.phase === analyzer.TRAVEL_PET_PHASE.PREPARING || target.phase === analyzer.TRAVEL_PET_PHASE.TRAVELING) {
        throw businessError('PET_TRAVEL_DOG_TRAVELING', `${target.name} 正在旅行中，暂无法切换为看家犬`);
    }

    const res = await dogSkillGifts.deployDog(dId);
    const view = await getPetTravelPanelView(true);
    log('宠物旅行', `已切换看家犬为：${target.name}`, {
        module: 'pet_travel',
        event: 'deploy_dog',
        dogId: res.deployedDogId,
        previousDogId: res.previousDeployedDogId,
    });
    return {
        deployedDogId: res.deployedDogId,
        previousDeployedDogId: res.previousDeployedDogId,
        view,
    };
}

/** 收回看家犬（WithdrawDog） */
async function manualWithdrawDog() {
    const res = await dogSkillGifts.withdrawDog();
    const view = await getPetTravelPanelView(true);
    log('宠物旅行', '已收回当前看家犬', {
        module: 'pet_travel',
        event: 'withdraw_dog',
        withdrawnDogId: res.withdrawnDogId,
    });
    return {
        withdrawnDogId: res.withdrawnDogId,
        view,
    };
}

/**
 * 手动购买旅行商店商品（强钻石确认护栏）：
 * - 金币（1001）商品可直接购买；
 * - 钻石（1004）或未收录的未知币种商品，必须传 confirmDiamond === true，否则拒绝发包并报 DIAMOND_CONFIRM_REQUIRED。
 */
async function manualBuyGoods({ goodsId, num = 1, confirmDiamond = false }) {
    const gId = toNum(goodsId);
    const buyNum = Math.max(1, Math.min(99, toNum(num) || 1));
    if (gId <= 0) throw businessError('PET_TRAVEL_INVALID_GOODS', '商品 ID 无效');

    const infoReply = await api.getTravelInfo();
    const dogInfo = await safeGetDogInfo(true);
    const analysis = analyzer.analyzeTravelSummary(infoReply && infoReply.summary, dogInfo, Date.now());
    const target = (analysis.goods || []).find(g => g.goodsId === gId);
    if (!target) {
        throw businessError('PET_TRAVEL_GOODS_NOT_FOUND', `未找到商品 #${gId}`);
    }
    if (!target.unlocked) {
        throw businessError('PET_TRAVEL_GOODS_LOCKED', `${target.name} 需要游历等级 ${target.unlockTravelLevel} 解锁`);
    }
    if (target.soldOut || (target.remaining !== null && buyNum > target.remaining)) {
        throw businessError('PET_TRAVEL_GOODS_LIMIT', `${target.name} 已达限购上限`);
    }

    if (target.priceId !== analyzer.GOLD_ITEM_ID && confirmDiamond !== true) {
        const totalCost = target.effectivePrice * buyNum;
        throw businessError(
            'DIAMOND_CONFIRM_REQUIRED',
            `购买 ${target.name}×${buyNum} 需要消耗 ${totalCost} ${target.currencyName}，请在弹窗二次确认后再购买`,
        );
    }

    const buyRsp = await api.buyGoods(gId, buyNum);
    const nextAnalysis = analyzer.analyzeTravelSummary(
        (buyRsp && buyRsp.summary) || (infoReply && infoReply.summary),
        dogInfo,
        Date.now(),
    );
    updateNextReadyAt(nextAnalysis, Date.now());

    const getItems = (Array.isArray(buyRsp && buyRsp.get_items) ? buyRsp.get_items : [])
        .map(it => ({ id: toNum(it && it.id), count: toNum(it && it.count), name: analyzer.resolveItemName(it && it.id) }));
    const costItems = (Array.isArray(buyRsp && buyRsp.cost_items) ? buyRsp.cost_items : [])
        .map(it => ({ id: toNum(it && it.id), count: toNum(it && it.count), name: analyzer.resolveItemName(it && it.id) }));

    log('宠物旅行', `手动购买 ${target.name}×${buyNum}（${target.currencyName}）`, {
        module: 'pet_travel',
        event: 'manual_buy',
        goodsId: gId,
        num: buyNum,
        currencyType: target.currencyType,
    });

    return {
        getItems,
        costItems,
        view: analyzer.buildPanelView(nextAnalysis),
    };
}

/** 读取旅行地图城市解锁状态 */
async function getTravelMapView() {
    const rsp = await api.getMap();
    const visitedMap = new Map();
    for (const c of (Array.isArray(rsp && rsp.cities) ? rsp.cities : [])) {
        const cid = toNum(c && c.city_id);
        if (cid > 0) visitedMap.set(cid, c);
    }
    const catalogCities = (require('../gameConfig/PetTravelConfig.json').cities || []);
    const cities = catalogCities.map((meta) => {
        const info = visitedMap.get(toNum(meta.cityId));
        return {
            cityId: toNum(meta.cityId),
            name: meta.name,
            desc: meta.desc,
            isHidden: Boolean(meta.isHidden),
            unlocked: Boolean(info),
            visitedAt: info ? toNum(info.visited_at) : 0,
            visitCount: info ? toNum(info.visit_count) : 0,
            isNew: Boolean(info && info.is_new),
            activatedCardCount: Array.isArray(info && info.activated_card_ids) ? info.activated_card_ids.length : 0,
        };
    });
    return { cities };
}

/** 读取旅行游记列表 */
async function getTravelDiariesView(beforeTripId = 0, limit = 20) {
    const rsp = await api.getDiaries(beforeTripId, limit);
    const diaries = (Array.isArray(rsp && rsp.diaries) ? rsp.diaries : []).map(d => ({
        tripId: toNum(d && d.trip_id),
        arrivedAt: toNum(d && d.arrived_at),
        content: String((d && d.content) || ''),
        cityName: String((d && d.city_name) || '') || (analyzer.getCityMeta(d && d.city_id)?.name || ''),
        hiddenCityName: String((d && d.hidden_city_name) || ''),
        dogName: String((d && d.dog_name) || '') || (analyzer.getDogMeta(d && d.dog_id)?.name || ''),
        date: String((d && d.date) || ''),
        weather: String((d && d.weather) || ''),
        companionName: String((d && d.companion_name) || ''),
        rewards: analyzer.normalizeRewardList(d && d.rewards),
    }));
    return {
        diaries,
        hasMore: Boolean(rsp && rsp.has_more),
    };
}

module.exports = {
    checkPetTravel,
    getPetTravelPanelView,
    manualClaimInitial,
    manualClaimSettle,
    manualClaimLetter,
    manualDepart,
    manualBuyGoods,
    getTravelMapView,
    getTravelDiariesView,
    getTravelInvitesView,
    manualSendInvite,
    manualDeployDog,
    manualWithdrawDog,
    getNextPetTravelReadyInMs,
    resetPetTravelStateForTests,
};
