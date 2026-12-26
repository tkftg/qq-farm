/**
 * 宠物旅行纯分析层：状态归约、币种判定、选狗/选食物/选玩具策略、唤醒计算与面板视图构建
 *
 * 设计边界：本模块不做任何网络 I/O，只消费静态配置 PetTravelConfig.json 与 proto 解码对象。
 * 货币护栏核心规则：
 * - 服务端 shoppb.GoodsInfo 不携带 price_id，必须通过 PetTravelConfig.shopGoods 白名单表识别币种；
 * - 仅 priceId === 1001（金币）允许自动购买与自动消耗；
 * - 钻石（1004）与未收录的未知币种商品严禁自动购买，仅允许在用户手动二次确认后购买。
 */

const protobuf = require('protobufjs');
const CONFIG = require('../gameConfig/PetTravelConfig.json');
const { getItemById } = require('../config/gameConfig');
const { toNum } = require('../utils/utils');

const GOLD_ITEM_ID = 1001;
const DIAMOND_ITEM_ID = 1004;

const TRAVEL_PET_PHASE = Object.freeze({
    NONE: 0,
    PREPARING: 1,
    TRAVELING: 2,
    PENDING_CLAIM: 3,
});

const PHASE_NAMES = Object.freeze({
    [TRAVEL_PET_PHASE.NONE]: '空闲中',
    [TRAVEL_PET_PHASE.PREPARING]: '准备出发',
    [TRAVEL_PET_PHASE.TRAVELING]: '旅行中',
    [TRAVEL_PET_PHASE.PENDING_CLAIM]: '待结算领奖',
});

const TRAVEL_INVITE_STATE = Object.freeze({
    UNKNOWN: 0,
    OPEN: 1,
    PAIRED: 2,
    CLOSED: 3,
    DONE: 4,
});

const INVITE_STATE_NAMES = Object.freeze({
    [TRAVEL_INVITE_STATE.UNKNOWN]: '未知',
    [TRAVEL_INVITE_STATE.OPEN]: '可加入',
    [TRAVEL_INVITE_STATE.PAIRED]: '已结伴',
    [TRAVEL_INVITE_STATE.CLOSED]: '已关闭',
    [TRAVEL_INVITE_STATE.DONE]: '已完成',
});

const TRAVEL_INVITE_FRIEND_STATE = Object.freeze({
    NONE: 0,
    INVITED: 1,
    PAIRED: 2,
});

const INVITE_FRIEND_STATE_NAMES = Object.freeze({
    [TRAVEL_INVITE_FRIEND_STATE.NONE]: '未邀请',
    [TRAVEL_INVITE_FRIEND_STATE.INVITED]: '已邀请',
    [TRAVEL_INVITE_FRIEND_STATE.PAIRED]: '已结伴',
});

const TRAVEL_FRIEND_BUSY_STATE = Object.freeze({
    UNKNOWN: 0,
    AVAILABLE: 1,
    PREPARING: 2,
    TRAVELING: 3,
    FATIGUE: 4,
    NO_DOG: 5,
    LOCKED: 6,
});

const FRIEND_BUSY_STATE_NAMES = Object.freeze({
    [TRAVEL_FRIEND_BUSY_STATE.UNKNOWN]: '未知',
    [TRAVEL_FRIEND_BUSY_STATE.AVAILABLE]: '空闲',
    [TRAVEL_FRIEND_BUSY_STATE.PREPARING]: '准备中',
    [TRAVEL_FRIEND_BUSY_STATE.TRAVELING]: '旅行中',
    [TRAVEL_FRIEND_BUSY_STATE.FATIGUE]: '疲劳中',
    [TRAVEL_FRIEND_BUSY_STATE.NO_DOG]: '无宠物',
    [TRAVEL_FRIEND_BUSY_STATE.LOCKED]: '未解锁',
});

const TRAVEL_COMPANION_ROLE = Object.freeze({
    UNKNOWN: 0,
    HOST: 1,
    GUEST: 2,
});

const COMPANION_ROLE_NAMES = Object.freeze({
    [TRAVEL_COMPANION_ROLE.UNKNOWN]: '',
    [TRAVEL_COMPANION_ROLE.HOST]: '发起人',
    [TRAVEL_COMPANION_ROLE.GUEST]: '受邀搭档',
});

const foodMap = new Map((CONFIG.foods || []).map(f => [Number(f.id), f]));
const toyMap = new Map((CONFIG.toys || []).map(t => [Number(t.id), t]));
const shopGoodsMap = new Map((CONFIG.shopGoods || []).map(g => [Number(g.goodsId), g]));
const shopGoodsByItemMap = new Map((CONFIG.shopGoods || []).map(g => [Number(g.itemId), g]));
const dogMetaMap = new Map((CONFIG.dogs || []).map(d => [Number(d.dogId), d]));
const cityMetaMap = new Map((CONFIG.cities || []).map(c => [Number(c.cityId), c]));
const levelMetaMap = new Map((CONFIG.levels || []).map(l => [Number(l.level), l]));

function getFoodMeta(itemId) {
    return foodMap.get(toNum(itemId)) || null;
}

function getToyMeta(itemId) {
    return toyMap.get(toNum(itemId)) || null;
}

function getGoodsMeta(goodsId) {
    return shopGoodsMap.get(toNum(goodsId)) || null;
}

function getGoodsMetaByItemId(itemId) {
    return shopGoodsByItemMap.get(toNum(itemId)) || null;
}

function getDogMeta(dogId) {
    return dogMetaMap.get(toNum(dogId)) || null;
}

function getCityMeta(cityId) {
    return cityMetaMap.get(toNum(cityId)) || null;
}

function getLevelMeta(level) {
    return levelMetaMap.get(toNum(level)) || null;
}

function resolveItemName(itemId, fallbackPrefix = '物品') {
    const id = toNum(itemId);
    if (id <= 0) return '';
    const food = getFoodMeta(id);
    if (food && food.name) return food.name;
    const toy = getToyMeta(id);
    if (toy && toy.name) return toy.name;
    const item = getItemById(id);
    if (item && item.name) return item.name;
    return `${fallbackPrefix}#${id}`;
}

/**
 * 解析商品货币类型（唯一权威白名单）。
 * 未收录进 PetTravelConfig.shopGoods 的商品一律视为 unknown，禁止自动购买且要求人工确认。
 */
function resolveGoodsCurrency(goods) {
    const goodsId = toNum(goods && (goods.id ?? goods.goodsId));
    const itemId = toNum(goods && (goods.item_id ?? goods.itemId));
    const meta = getGoodsMeta(goodsId) || getGoodsMetaByItemId(itemId);
    const priceId = toNum(meta && meta.priceId);
    if (priceId === GOLD_ITEM_ID) {
        return { priceId: GOLD_ITEM_ID, currencyType: 'gold', currencyName: '金币', canAutoBuy: true };
    }
    if (priceId === DIAMOND_ITEM_ID) {
        return { priceId: DIAMOND_ITEM_ID, currencyType: 'diamond', currencyName: '钻石', canAutoBuy: false };
    }
    return { priceId: priceId || 0, currencyType: 'unknown', currencyName: '未知货币', canAutoBuy: false };
}

function isGoldFoodItem(itemId) {
    const food = getFoodMeta(itemId);
    if (food) return toNum(food.priceId) === GOLD_ITEM_ID;
    const g = getGoodsMetaByItemId(itemId);
    return Boolean(g && toNum(g.priceId) === GOLD_ITEM_ID);
}

function normalizeRewardList(rawRewards = []) {
    const groups = Array.isArray(rawRewards) ? rawRewards : [];
    const list = [];
    for (const group of groups) {
        const rewardType = toNum(group && group.type);
        const items = Array.isArray(group && group.items) ? group.items : [];
        for (const entry of items) {
            const item = entry && entry.item ? entry.item : entry;
            const id = toNum(item && item.id);
            const count = toNum(item && item.count);
            if (id <= 0 || count <= 0) continue;
            list.push({
                id,
                count,
                name: resolveItemName(id),
                isNew: Boolean(entry && entry.is_new),
                rewardType,
            });
        }
    }
    return list;
}

function normalizeGoodsList(rawGoodsList = [], nowSec = Math.floor(Date.now() / 1000)) {
    const arr = Array.isArray(rawGoodsList) ? rawGoodsList : [];
    return arr
        .map((g) => {
            const id = toNum(g && g.id);
            const itemId = toNum(g && g.item_id);
            if (id <= 0 || itemId <= 0) return null;
            const meta = getGoodsMeta(id) || getGoodsMetaByItemId(itemId);
            const foodMeta = getFoodMeta(itemId);
            const currency = resolveGoodsCurrency({ id, item_id: itemId });
            const basePrice = Math.max(0, toNum(g && g.price));
            const discountPrice = Math.max(0, toNum(g && g.discount_price));
            const discountStart = toNum(g && g.discount_start_time);
            const discountEnd = toNum(g && g.discount_end_time);
            const isDiscount = discountPrice > 0 && discountStart > 0 && nowSec >= discountStart && nowSec < discountEnd;
            const effectivePrice = isDiscount ? discountPrice : basePrice;
            const limitCount = Math.max(0, toNum(g && g.limit_count));
            const boughtNum = Math.max(0, toNum(g && g.bought_num));
            const remaining = limitCount > 0 ? Math.max(0, limitCount - boughtNum) : null;
            const unlocked = Boolean(g && g.unlocked);
            const conds = Array.isArray(g && g.conds) ? g.conds : [];
            const travelCond = conds.find(c => toNum(c && c.type) === 4);
            const unlockTravelLevel = travelCond ? toNum(travelCond.param) : (foodMeta ? toNum(foodMeta.unlockTravelLevel) : 1);

            return {
                goodsId: id,
                itemId,
                name: (meta && meta.name) || resolveItemName(itemId),
                itemCount: Math.max(1, toNum(g && g.item_count) || (meta && meta.oneBuyCount) || 1),
                price: basePrice,
                effectivePrice,
                isDiscount,
                discountPrice,
                priceId: currency.priceId,
                currencyType: currency.currencyType,
                currencyName: currency.currencyName,
                canAutoBuy: currency.canAutoBuy,
                requiresConfirm: currency.currencyType !== 'gold',
                unlocked,
                unlockTravelLevel,
                limitCount,
                boughtNum,
                remaining,
                soldOut: limitCount > 0 && boughtNum >= limitCount,
                foodLevel: foodMeta ? toNum(foodMeta.level) : 0,
                travelMinutes: foodMeta ? toNum(foodMeta.travelMinutes) : 0,
                tag: foodMeta ? foodMeta.tag : '',
                desc: foodMeta ? foodMeta.desc : '',
            };
        })
        .filter(Boolean)
        .sort((a, b) => {
            if (a.currencyType !== b.currencyType) {
                if (a.currencyType === 'gold') return -1;
                if (b.currencyType === 'gold') return 1;
            }
            if (a.foodLevel !== b.foodLevel) return a.foodLevel - b.foodLevel;
            return a.goodsId - b.goodsId;
        });
}

function normalizeBagItems(rawItems = []) {
    const arr = Array.isArray(rawItems) ? rawItems : [];
    const foodItems = [];
    const toyItems = [];
    const otherItems = [];

    for (const raw of arr) {
        const id = toNum(raw && raw.id);
        const count = toNum(raw && raw.count);
        if (id <= 0 || count <= 0) continue;
        const foodMeta = getFoodMeta(id);
        if (foodMeta) {
            foodItems.push({
                id,
                count,
                name: foodMeta.name,
                level: foodMeta.level,
                travelMinutes: foodMeta.travelMinutes,
                placeMax: foodMeta.placeMax,
                priceId: foodMeta.priceId,
                isGoldFood: toNum(foodMeta.priceId) === GOLD_ITEM_ID,
                tag: foodMeta.tag,
                desc: foodMeta.desc,
            });
            continue;
        }
        const toyMeta = getToyMeta(id);
        if (toyMeta) {
            toyItems.push({
                id,
                count,
                name: toyMeta.name,
                toyType: toyMeta.toyType,
                isSpecial: Boolean(toyMeta.isSpecial),
                desc: toyMeta.desc,
            });
            continue;
        }
        otherItems.push({ id, count, name: resolveItemName(id) });
    }

    foodItems.sort((a, b) => (a.level - b.level) || (a.id - b.id));
    toyItems.sort((a, b) => (Number(a.isSpecial) - Number(b.isSpecial)) || (a.id - b.id));
    return { foodItems, toyItems, otherItems };
}

/**
 * 归一化 protobufjs map<int64, ...> 键：
 * protobufjs 对 int64 map 键 decode 时会生成 8 字节 LongBits 哈希字符串，
 * 手写 mock/JSON 则通常使用十进制数字字符串。此处统一还原为数值键字典。
 */
function normalizeInt64Map(rawMap) {
    const result = {};
    if (!rawMap || typeof rawMap !== 'object') return result;
    for (const [rawKey, rawVal] of Object.entries(rawMap)) {
        let numericKey = 0;
        if (/^-?\d+$/.test(rawKey)) {
            numericKey = Number(rawKey);
        } else if (typeof rawKey === 'string' && rawKey.length === 8 && protobuf.util?.LongBits?.fromHash) {
            try {
                numericKey = protobuf.util.LongBits.fromHash(rawKey).toNumber();
            } catch {
                numericKey = 0;
            }
        }
        if (Number.isFinite(numericKey) && numericKey > 0) {
            result[numericKey] = toNum(rawVal);
        }
    }
    return result;
}

function normalizeDogList(travelState, dogInfoReply, nowSec) {
    const phaseMap = normalizeInt64Map(travelState && travelState.phase);
    const fatigueMap = normalizeInt64Map(travelState && travelState.fatigue_until);
    const deployedDogId = toNum(dogInfoReply && dogInfoReply.current_deployed_dog_id);
    const dogRows = Array.isArray(dogInfoReply && dogInfoReply.dogs) ? dogInfoReply.dogs : [];

    const byId = new Map();
    for (const raw of dogRows) {
        const dogId = toNum(raw && raw.id);
        if (dogId <= 0) continue;
        const phase = toNum(phaseMap[String(dogId)] ?? phaseMap[dogId]);
        const isDeployed = deployedDogId > 0 && dogId === deployedDogId;
        const activated = Boolean(raw && raw.activated) || isDeployed || phase > 0;
        const owned = activated || Boolean(raw && raw.owned);
        const expireTime = toNum(raw && raw.expire_time);
        const expired = expireTime > 0 && expireTime <= nowSec;
        const originName = String((raw && raw.name) || '').trim() || (getDogMeta(dogId)?.name) || `宠物#${dogId}`;
        const customName = String((raw && raw.rename_info && raw.rename_info.custom_name) || '').trim();
        byId.set(dogId, {
            dogId,
            name: customName || originName,
            originName,
            customName,
            owned,
            activated,
            expired,
            isDeployed,
        });
    }

    // 合并 travel_state 中的 phase/fatigue_until 键（兼容未传 DogInfoReply 或测试场景）
    for (const key of new Set([...Object.keys(phaseMap), ...Object.keys(fatigueMap)])) {
        const dogId = toNum(key);
        if (dogId <= 0 || byId.has(dogId)) continue;
        const originName = getDogMeta(dogId)?.name || `宠物#${dogId}`;
        byId.set(dogId, {
            dogId,
            name: originName,
            originName,
            customName: '',
            owned: true,
            activated: true,
            expired: false,
            isDeployed: deployedDogId > 0 && dogId === deployedDogId,
        });
    }

    // 若 DogInfo 与 state 都为空，不凭空伪造拥有宠物
    const dogs = [];
    for (const base of byId.values()) {
        const meta = getDogMeta(base.dogId);
        const phase = toNum(phaseMap[String(base.dogId)] ?? phaseMap[base.dogId]);
        const fatigueUntil = toNum(fatigueMap[String(base.dogId)] ?? fatigueMap[base.dogId]);
        const fatigueRemainSec = fatigueUntil > nowSec ? fatigueUntil - nowSec : 0;
        const canGuard = base.activated && !base.expired && phase === TRAVEL_PET_PHASE.NONE;
        const canDepart = canGuard && fatigueRemainSec <= 0 && !base.isDeployed;
        const canSwapToDepart = canGuard && fatigueRemainSec <= 0 && base.isDeployed;

        dogs.push({
            ...base,
            speed: meta ? toNum(meta.speed) : 100,
            skillIds: meta ? meta.skillIds : [],
            phase,
            phaseName: PHASE_NAMES[phase] || '未知',
            fatigueUntil,
            fatigueRemainSec,
            canGuard,
            canDepart,
            canSwapToDepart,
        });
    }

    dogs.sort((a, b) => {
        if (b.phase !== a.phase) return b.phase - a.phase;
        if (b.canDepart !== a.canDepart) return Number(b.canDepart) - Number(a.canDepart);
        if (b.canSwapToDepart !== a.canSwapToDepart) return Number(b.canSwapToDepart) - Number(a.canSwapToDepart);
        if (b.speed !== a.speed) return b.speed - a.speed;
        return a.dogId - b.dogId;
    });
    return dogs;
}

/**
 * 汇总分析一次 GetTravelInfo (+ 可选 GetDogInfo) 结果
 */
function analyzeTravelSummary(summary, dogInfoReply = null, nowMs = Date.now()) {
    const nowSec = Math.floor(nowMs / 1000);
    const safe = summary || {};
    const profileRaw = safe.travel_profile || {};
    const level = Math.max(1, toNum(profileRaw.level) || 1);
    const exp = Math.max(0, toNum(profileRaw.exp));
    const levelMeta = getLevelMeta(level);
    const nextLevelExp = levelMeta ? toNum(levelMeta.exp) : 0;

    const stateRaw = safe.travel_state || {};
    const prepareStartSec = toNum(stateRaw.prepare_start_s);
    const prepareEndSec = toNum(stateRaw.prepare_end_s);
    const travelStartSec = toNum(stateRaw.travel_start_s);
    const travelEndSec = toNum(stateRaw.travel_end_s);

    const dogs = normalizeDogList(stateRaw, dogInfoReply, nowSec);
    const activeDog = dogs.find(d => d.phase !== TRAVEL_PET_PHASE.NONE) || null;
    const activePhase = activeDog ? activeDog.phase : TRAVEL_PET_PHASE.NONE;

    const initialRaw = safe.initial_item || {};
    const initialItems = Array.isArray(initialRaw.items) ? initialRaw.items : [];
    const hasPendingInitial = Boolean(initialRaw.pending);

    const pendingRaw = safe.pending || null;
    const pendingRewards = normalizeRewardList(pendingRaw && pendingRaw.rewards);
    const pendingCityIds = [
        pendingRaw?.city_id,
        ...(Array.isArray(pendingRaw?.city_ids) ? pendingRaw.city_ids : []),
        pendingRaw?.hidden_city_id,
        ...(Array.isArray(pendingRaw?.hidden_city_ids) ? pendingRaw.hidden_city_ids : []),
    ].map(toNum).filter(cid => cid > 0);
    const pendingCities = [...new Set(pendingCityIds)]
        .map(cid => ({ cityId: toNum(cid), name: getCityMeta(cid)?.name || `城市#${cid}` }));
    const hasPendingSettle = activePhase === TRAVEL_PET_PHASE.PENDING_CLAIM
        || pendingRewards.length > 0
        || pendingCities.length > 0;

    const dogById = new Map(dogs.map(d => [d.dogId, d]));
    const lettersRaw = Array.isArray(safe.letters) ? safe.letters : [];
    const letters = lettersRaw
        .map((l) => {
            const uid = toNum(l && l.uid);
            if (uid <= 0) return null;
            const dogId = toNum(l && l.dog_id);
            const matchedDog = dogById.get(dogId);
            return {
                uid,
                letterCfgId: toNum(l && l.letter_cfg_id),
                createdAt: toNum(l && l.created_at),
                travelStartAt: toNum(l && l.travel_start_at),
                dogId,
                dogName: (matchedDog && matchedDog.name) || getDogMeta(dogId)?.name || (dogId > 0 ? `宠物#${dogId}` : ''),
                items: (Array.isArray(l && l.items) ? l.items : [])
                    .map(it => ({
                        id: toNum(it && it.id),
                        count: toNum(it && it.count),
                        name: resolveItemName(it && it.id),
                    }))
                    .filter(it => it.id > 0 && it.count > 0),
            };
        })
        .filter(Boolean);

    const { foodItems, toyItems, otherItems } = normalizeBagItems(safe.items);
    const goods = normalizeGoodsList(safe.goods_list, nowSec);

    const luggageRaw = safe.luggage || {};
    const luggageFoodId = toNum(luggageRaw.food && luggageRaw.food.id);
    const luggageFoodCount = toNum(luggageRaw.food && luggageRaw.food.count);
    const luggageToyId = toNum(luggageRaw.toy && luggageRaw.toy.id);
    const luggageToyCount = toNum(luggageRaw.toy && luggageRaw.toy.count);
    const luggage = {
        food: luggageFoodId > 0 && luggageFoodCount > 0
            ? { id: luggageFoodId, count: luggageFoodCount, name: resolveItemName(luggageFoodId) }
            : null,
        toy: luggageToyId > 0 && luggageToyCount > 0
            ? { id: luggageToyId, count: luggageToyCount, name: resolveItemName(luggageToyId) }
            : null,
    };

    const partnerRaw = safe.partner || null;
    const partnerRole = partnerRaw ? toNum(partnerRaw.role) : 0;
    const partner = partnerRaw && toNum(partnerRaw.gid) > 0
        ? {
            gid: toNum(partnerRaw.gid),
            name: String(partnerRaw.name || ''),
            avatar: String(partnerRaw.avatar || ''),
            role: partnerRole,
            roleName: COMPANION_ROLE_NAMES[partnerRole] || '',
        }
        : null;

    // 计算精准下一次唤醒时间（毫秒）
    let nextWakeAtMs = 0;
    if (hasPendingInitial || hasPendingSettle || letters.length > 0) {
        nextWakeAtMs = 0; // 立刻有事可做
    } else if (activePhase === TRAVEL_PET_PHASE.PREPARING && prepareEndSec > nowSec) {
        nextWakeAtMs = (prepareEndSec + 2) * 1000;
    } else if (activePhase === TRAVEL_PET_PHASE.TRAVELING && travelEndSec > nowSec) {
        nextWakeAtMs = (travelEndSec + 2) * 1000;
    } else if (!activeDog) {
        const hasDirectlyAvailable = dogs.some(d => d.canDepart);
        const hasSwappable = dogs.some(d => d.canSwapToDepart && selectGuardReplacementDog({ dogs }, d.dogId));
        if (!hasDirectlyAvailable && !hasSwappable) {
            const nonDeployedFatigued = dogs
                .filter(d => d.activated && !d.expired && !d.isDeployed && d.fatigueUntil > nowSec)
                .map(d => d.fatigueUntil);
            const fatiguedTimes = nonDeployedFatigued.length > 0
                ? nonDeployedFatigued
                : dogs
                    .filter(d => d.activated && !d.expired && d.fatigueUntil > nowSec
                        && (!d.isDeployed || selectGuardReplacementDog({ dogs }, d.dogId)))
                    .map(d => d.fatigueUntil);
            if (fatiguedTimes.length > 0) {
                nextWakeAtMs = (Math.min(...fatiguedTimes) + 2) * 1000;
            }
        }
    }

    const prepareRemainSec = activePhase === TRAVEL_PET_PHASE.PREPARING && prepareEndSec > nowSec
        ? prepareEndSec - nowSec
        : 0;
    const travelRemainSec = activePhase === TRAVEL_PET_PHASE.TRAVELING && travelEndSec > nowSec
        ? travelEndSec - nowSec
        : 0;

    return {
        nowSec,
        tripId: toNum(safe.trip_id),
        profile: { level, exp, nextLevelExp, available: Boolean(safe.travel_profile) },
        dogs,
        activeDog,
        activePhase,
        activePhaseName: PHASE_NAMES[activePhase] || '空闲中',
        prepareStartSec,
        prepareEndSec,
        prepareRemainSec,
        travelStartSec,
        travelEndSec,
        travelRemainSec,
        luggage,
        hasPendingInitial,
        initialItems: initialItems
            .map(it => ({ id: toNum(it && it.id), count: toNum(it && it.count), name: resolveItemName(it && it.id) }))
            .filter(it => it.id > 0 && it.count > 0),
        hasPendingSettle,
        pendingSettle: hasPendingSettle
            ? {
                partnerGid: toNum(pendingRaw && pendingRaw.partner_gid),
                cities: pendingCities,
                rewards: pendingRewards,
            }
            : null,
        letters,
        foodItems,
        toyItems,
        otherItems,
        goods,
        partner,
        inviteToken: String(safe.invite_token || ''),
        nextWakeAtMs,
    };
}

/**
 * 为准备出发的看家犬挑选一只替补看家犬（保证农场看家不断档）：
 * 1. 优先选当前处于疲劳中的闲置狗（无法出发，拿来看家零成本；多只时优先疲劳剩余更长、速度更慢的）；
 * 2. 若无疲劳狗，则选速度最慢的闲置狗顶替看家（把高速狗留给旅行）；
 * 3. 无其他可看家的宠物时返回 null（绝不裸奔撤下唯一看家犬）。
 */
function selectGuardReplacementDog(analysis, departDogId) {
    if (!analysis) return null;
    const targetId = toNum(departDogId);
    const candidates = (analysis.dogs || []).filter(d => (
        d
        && d.dogId > 0
        && d.dogId !== targetId
        && d.activated
        && !d.expired
        && d.phase === TRAVEL_PET_PHASE.NONE
        && !d.isDeployed
    ));
    if (candidates.length === 0) return null;

    const sorted = [...candidates].sort((a, b) => {
        const aFatigued = a.fatigueRemainSec > 0 ? 1 : 0;
        const bFatigued = b.fatigueRemainSec > 0 ? 1 : 0;
        if (bFatigued !== aFatigued) return bFatigued - aFatigued;
        if (aFatigued && bFatigued && b.fatigueRemainSec !== a.fatigueRemainSec) {
            return b.fatigueRemainSec - a.fatigueRemainSec;
        }
        if (a.speed !== b.speed) return a.speed - b.speed;
        return a.dogId - b.dogId;
    });
    return sorted[0] || null;
}

/**
 * 根据策略筛选可用出发宠物：
 * - 官方服务端禁止直接派看家犬出发（code=1049009）；
 * - allowSwapGuard=true 时，若看家犬未疲劳且存在替补看家犬（优先疲劳狗），允许纳入候选并附带 swapGuardDog；
 * - allowSwapGuard=false 时，严格排除正在看家的宠物。
 */
function selectAutoDog(analysis, {
    strategy = 'fastest',
    preferredDogId = 0,
    allowSwapGuard = true,
    excludeDogIds = null,
} = {}) {
    if (!analysis || analysis.activeDog) return null;
    const excluded = excludeDogIds instanceof Set
        ? excludeDogIds
        : new Set((Array.isArray(excludeDogIds) ? excludeDogIds : []).map(toNum).filter(id => id > 0));

    const candidates = [];
    for (const d of (analysis.dogs || [])) {
        if (!d || excluded.has(d.dogId)) continue;
        if (d.canDepart) {
            candidates.push({ ...d, swapGuardDog: null });
            continue;
        }
        if (allowSwapGuard && d.canSwapToDepart) {
            const replacement = selectGuardReplacementDog(analysis, d.dogId);
            if (replacement) {
                candidates.push({ ...d, swapGuardDog: replacement });
            }
        }
    }
    if (candidates.length === 0) return null;

    const preferredId = toNum(preferredDogId);
    if (strategy === 'preferred' && preferredId > 0) {
        const hit = candidates.find(d => d.dogId === preferredId);
        if (hit) return hit;
    }

    const sorted = [...candidates].sort((a, b) => {
        if (strategy === 'idle_first' && a.isDeployed !== b.isDeployed) {
            return Number(a.isDeployed) - Number(b.isDeployed);
        }
        if (b.speed !== a.speed) return b.speed - a.speed;
        if (a.isDeployed !== b.isDeployed) return Number(a.isDeployed) - Number(b.isDeployed);
        return a.dogId - b.dogId;
    });
    return sorted[0] || null;
}

/**
 * 自动出发选食物策略（强安全边界）：
 * - 严禁自动购买任何钻石（1004）或未知货币商品；
 * - 未显式指定具体背包食物时，绝不自动消耗背包里的钻石食物；
 * - 支持 4 种策略：
 *   1. highest_gold（默认 / 未指定时回退）：按当前最高等级出发；背包有当前最高级金币食物直接用，
 *      若背包无金币食物或背包金币食物等级低于商店已解锁最高级，且开启自动购买金币食物，则自动购买最高等级金币食物；
 *   2. preferred（指定背包食物）：优先使用背包中指定食物（支持背包内金币或钻石食物），
 *      背包没有时若指定的是金币食物则尝试自动购买同款，若未指定或钻石食物用完/不可买则回退最高等级策略；
 *   3. level（指定食物等级 1~5）：优先使用背包中对应等级的金币食物，没有时自动购买该等级金币食物，
 *      若未指定或该等级尚未解锁则回退最高等级策略；
 *   4. cheapest_gold（最便宜金币食物）：优先背包最低级金币食物，没有时自动购买最便宜金币食物。
 */
function selectAutoFood(analysis, {
    strategy = 'highest_gold',
    preferredFoodId = 0,
    preferredFoodLevel = 0,
    allowAutoBuyGold = true,
    currentGold = 0,
} = {}) {
    if (!analysis) return null;
    const preferredId = toNum(preferredFoodId);
    const targetLevel = Math.max(0, Math.min(5, toNum(preferredFoodLevel)));
    const allBagFoods = (analysis.foodItems || []).filter(f => f.count > 0);
    const goldBagFoods = allBagFoods.filter(f => isGoldFoodItem(f.id));
    const gold = Math.max(0, toNum(currentGold));

    // 严格从已解锁、未售罄、白名单确认金币（1001）的商品中筛选
    const goldGoods = (analysis.goods || []).filter(g => (
        g.canAutoBuy === true
        && g.priceId === GOLD_ITEM_ID
        && g.currencyType === 'gold'
        && g.unlocked === true
        && !g.soldOut
        && g.effectivePrice > 0
    ));

    const toBagPlan = (food) => ({
        source: 'bag',
        foodId: food.id,
        name: food.name,
        level: toNum(food.level),
        count: 1,
    });

    const toBuyPlan = (goods) => {
        if (!goods) return null;
        if (gold > 0 && gold < goods.effectivePrice) {
            return {
                source: 'insufficient_gold',
                foodId: goods.itemId,
                goodsId: goods.goodsId,
                name: goods.name,
                level: toNum(goods.foodLevel),
                price: goods.effectivePrice,
                priceId: GOLD_ITEM_ID,
            };
        }
        return {
            source: 'buy_gold',
            foodId: goods.itemId,
            goodsId: goods.goodsId,
            name: goods.name,
            level: toNum(goods.foodLevel),
            price: goods.effectivePrice,
            priceId: GOLD_ITEM_ID,
            count: 1,
        };
    };

    const pickHighestGoldPlan = () => {
        const bestBag = [...goldBagFoods].sort((a, b) => (b.level - a.level) || (a.id - b.id))[0] || null;
        const bestShop = [...goldGoods].sort((a, b) => (b.foodLevel - a.foodLevel) || (b.effectivePrice - a.effectivePrice))[0] || null;

        // 背包已有当前最高等级（或商店没有更高级可买）→ 直接使用背包最高级
        if (bestBag && (!bestShop || !allowAutoBuyGold || bestBag.level >= bestShop.foodLevel)) {
            return toBagPlan(bestBag);
        }

        // 无食物，或背包食物等级非当前最高 → 自动购买当前最高等级金币食物
        if (allowAutoBuyGold && bestShop) {
            const buyPlan = toBuyPlan(bestShop);
            if (buyPlan && buyPlan.source === 'buy_gold') {
                return buyPlan;
            }
            // 金币不足买最高级时，若背包有次级金币食物则兜底用背包出发，否则返回 insufficient_gold
            if (bestBag) {
                return toBagPlan(bestBag);
            }
            return buyPlan;
        }

        return bestBag ? toBagPlan(bestBag) : null;
    };

    // 1. 指定背包食物（允许指定金币食物或背包里已有的钻石食物）
    if (strategy === 'preferred' && preferredId > 0) {
        const hitBag = allBagFoods.find(f => f.id === preferredId);
        if (hitBag) {
            return toBagPlan(hitBag);
        }
        // 背包无该指定食物：仅当它属于金币白名单商品且已解锁时才自动购买，绝不自动买钻石食物
        if (allowAutoBuyGold && isGoldFoodItem(preferredId)) {
            const targetGoods = goldGoods.find(g => g.itemId === preferredId) || null;
            if (targetGoods) {
                return toBuyPlan(targetGoods);
            }
        }
        // 指定食物不可用（例如背包钻石食物已用完，或指定金币食物未解锁）→ 回退按最高等级处理
        return pickHighestGoldPlan();
    }

    // 2. 指定食物等级（Lv.1 ~ Lv.5）
    if (strategy === 'level' && targetLevel > 0) {
        const levelBagGold = goldBagFoods
            .filter(f => toNum(f.level) === targetLevel)
            .sort((a, b) => a.id - b.id)[0] || null;
        if (levelBagGold) {
            return toBagPlan(levelBagGold);
        }
        if (allowAutoBuyGold) {
            const levelShopGold = goldGoods
                .filter(g => toNum(g.foodLevel) === targetLevel)
                .sort((a, b) => (a.effectivePrice - b.effectivePrice) || (a.goodsId - b.goodsId))[0] || null;
            if (levelShopGold) {
                return toBuyPlan(levelShopGold);
            }
        }
        // 该等级尚未解锁或不可买 → 回退按最高等级处理
        return pickHighestGoldPlan();
    }

    // 3. 最便宜金币食物
    if (strategy === 'cheapest_gold') {
        const cheapestBag = [...goldBagFoods].sort((a, b) => (a.level - b.level) || (a.id - b.id))[0] || null;
        if (cheapestBag) {
            return toBagPlan(cheapestBag);
        }
        if (!allowAutoBuyGold) return null;
        const cheapestShop = [...goldGoods].sort((a, b) => (a.effectivePrice - b.effectivePrice) || (a.foodLevel - b.foodLevel))[0] || null;
        return toBuyPlan(cheapestShop);
    }

    // 4. 默认 / 未指定（highest_gold 及其他回退）：最高等级优先
    return pickHighestGoldPlan();
}

/** 自动出发挑选玩具（仅从背包普通玩具中选择，绝不自动购买，默认保留特殊玩具） */
function selectAutoToy(analysis) {
    if (!analysis) return null;
    const normalToys = (analysis.toyItems || []).filter(t => t.count > 0 && !t.isSpecial);
    if (normalToys.length === 0) return null;
    const sorted = [...normalToys].sort((a, b) => (b.count - a.count) || (a.id - b.id));
    const chosen = sorted[0];
    return { id: chosen.id, name: chosen.name, count: 1 };
}

/** 转为前端面板渲染对象 */
function buildPanelView(analysis) {
    if (!analysis) return null;
    const remainSec = analysis.activePhase === TRAVEL_PET_PHASE.PREPARING
        ? analysis.prepareRemainSec
        : analysis.activePhase === TRAVEL_PET_PHASE.TRAVELING
            ? analysis.travelRemainSec
            : 0;

    return {
        tripId: analysis.tripId,
        profile: analysis.profile,
        activePhase: analysis.activePhase,
        activePhaseName: analysis.activePhaseName,
        activeDog: analysis.activeDog,
        remainSec,
        prepareEndSec: analysis.prepareEndSec,
        travelEndSec: analysis.travelEndSec,
        luggage: analysis.luggage,
        dogs: analysis.dogs,
        hasPendingInitial: analysis.hasPendingInitial,
        initialItems: analysis.initialItems,
        hasPendingSettle: analysis.hasPendingSettle,
        pendingSettle: analysis.pendingSettle,
        letters: analysis.letters,
        foodItems: analysis.foodItems,
        toyItems: analysis.toyItems,
        goods: analysis.goods,
        partner: analysis.partner,
        inviteToken: analysis.inviteToken || '',
        nextWakeAtMs: analysis.nextWakeAtMs,
        catalog: {
            foods: CONFIG.foods || [],
            toys: CONFIG.toys || [],
            cities: CONFIG.cities || [],
            dogs: CONFIG.dogs || [],
        },
    };
}

/** 归一化收到的结伴邀请列表 */
function normalizeReceivedInvites(reply) {
    const rawList = Array.isArray(reply && reply.invites) ? reply.invites : [];
    return rawList
        .map((inv) => {
            const tripId = toNum(inv && inv.trip_id);
            const hostGid = toNum(inv && inv.gid);
            const totalSeconds = Math.max(0, toNum(inv && inv.total_seconds));
            const elapsedSeconds = Math.max(0, toNum(inv && inv.elapsed_seconds));
            const remainSeconds = Math.max(0, totalSeconds - elapsedSeconds);
            const standardMinutes = Math.max(0, toNum(inv && inv.standard_minutes));
            const state = toNum(inv && inv.state);
            const inviteToken = String((inv && inv.invite_token) || '');
            const canAccept = state === TRAVEL_INVITE_STATE.OPEN
                && tripId > 0
                && hostGid > 0
                && inviteToken.length > 0;

            return {
                tripId,
                hostGid,
                name: String((inv && inv.name) || '') || `好友#${hostGid}`,
                avatar: String((inv && inv.avatar) || ''),
                totalSeconds,
                elapsedSeconds,
                remainSeconds,
                standardMinutes,
                state,
                stateName: INVITE_STATE_NAMES[state] || '未知',
                inviteToken,
                canAccept,
            };
        })
        .filter(item => item.tripId > 0 || item.hostGid > 0);
}

/** 归一化可邀请好友与已发送邀请状态 */
function normalizeSentInvites(reply) {
    const canInvite = Boolean(reply && reply.can_invite);
    const rawFriends = Array.isArray(reply && reply.friends) ? reply.friends : [];
    const friends = rawFriends
        .map((entry) => {
            const f = (entry && entry.friend) || {};
            const gid = toNum(f.gid);
            if (gid <= 0) return null;
            const inviteState = toNum(entry && entry.invite_state);
            const busyState = toNum(entry && entry.busy_state);
            const name = String(f.remark || f.name || '').trim() || `好友#${gid}`;
            const canInviteNow = canInvite
                && inviteState === TRAVEL_INVITE_FRIEND_STATE.NONE
                && (busyState === TRAVEL_FRIEND_BUSY_STATE.AVAILABLE || busyState === TRAVEL_FRIEND_BUSY_STATE.UNKNOWN);

            return {
                gid,
                name,
                avatar: String(f.avatar_url || ''),
                level: Math.max(0, toNum(f.level)),
                inviteState,
                inviteStateName: INVITE_FRIEND_STATE_NAMES[inviteState] || '未知',
                busyState,
                busyStateName: FRIEND_BUSY_STATE_NAMES[busyState] || '未知',
                travelStartSec: toNum(entry && entry.travel_start_s),
                travelEndSec: toNum(entry && entry.travel_end_s),
                canInviteNow,
            };
        })
        .filter(Boolean);

    return {
        canInvite,
        total: Math.max(friends.length, toNum(reply && reply.total)),
        friends,
    };
}

/**
 * 自动接受邀请筛选：
 * - 仅从 canAccept 为 true 的有效邀请中选择；
 * - 若 acceptWhitelistGids 非空：仅保留白名单内的 hostGid，并按白名单先后顺序优先，同序按 elapsedSeconds 升序取最新；
 * - 若 acceptWhitelistGids 为空：按 elapsedSeconds 升序取最新一条邀请。
 */
function selectAutoAcceptInvite(receivedInvites = [], acceptWhitelistGids = []) {
    const candidates = (Array.isArray(receivedInvites) ? receivedInvites : [])
        .filter(inv => inv && inv.canAccept === true);
    if (candidates.length === 0) return null;

    const whitelist = [];
    for (const raw of (Array.isArray(acceptWhitelistGids) ? acceptWhitelistGids : [])) {
        const gid = toNum(raw);
        if (gid > 0 && !whitelist.includes(gid)) whitelist.push(gid);
    }

    if (whitelist.length > 0) {
        const orderMap = new Map(whitelist.map((gid, idx) => [gid, idx]));
        const matched = candidates
            .filter(inv => orderMap.has(inv.hostGid))
            .sort((a, b) => {
                const orderDiff = orderMap.get(a.hostGid) - orderMap.get(b.hostGid);
                if (orderDiff !== 0) return orderDiff;
                return (a.elapsedSeconds - b.elapsedSeconds) || (b.tripId - a.tripId);
            });
        return matched[0] || null;
    }

    const sorted = [...candidates].sort((a, b) => (a.elapsedSeconds - b.elapsedSeconds) || (b.tripId - a.tripId));
    return sorted[0] || null;
}

/**
 * 自动发送邀请筛选：
 * - canInvite 为 false 时返回 []；
 * - 仅筛选 inviteState === 0 且空闲的好友（若列表包含明确 busyState > 0 的记录则严格要求 busyState === 1，否则兼容 busyState === 0）；
 * - 若 sendWhitelistGids 非空：仅保留白名单内且满足条件的好友，并按白名单顺序截取最多 maxPerCall 个；
 * - 若 sendWhitelistGids 为空：按服务端返回顺序截取最多 maxPerCall 个。
 */
function selectAutoSendInviteGids(sentInvitesData, sendWhitelistGids = [], maxPerCall = 10) {
    if (!sentInvitesData || sentInvitesData.canInvite !== true) return [];
    const friends = Array.isArray(sentInvitesData.friends) ? sentInvitesData.friends : [];
    const hasExplicitBusyState = friends.some(f => toNum(f && f.busyState) > TRAVEL_FRIEND_BUSY_STATE.UNKNOWN);
    const eligible = friends.filter((f) => {
        if (!f || toNum(f.gid) <= 0) return false;
        if (toNum(f.inviteState) !== TRAVEL_INVITE_FRIEND_STATE.NONE) return false;
        const busy = toNum(f.busyState);
        return hasExplicitBusyState
            ? busy === TRAVEL_FRIEND_BUSY_STATE.AVAILABLE
            : (busy === TRAVEL_FRIEND_BUSY_STATE.AVAILABLE || busy === TRAVEL_FRIEND_BUSY_STATE.UNKNOWN);
    });
    if (eligible.length === 0) return [];

    const limit = Math.max(1, toNum(maxPerCall) || 10);
    const whitelist = [];
    for (const raw of (Array.isArray(sendWhitelistGids) ? sendWhitelistGids : [])) {
        const gid = toNum(raw);
        if (gid > 0 && !whitelist.includes(gid)) whitelist.push(gid);
    }

    if (whitelist.length > 0) {
        const eligibleSet = new Set(eligible.map(f => toNum(f.gid)));
        return whitelist.filter(gid => eligibleSet.has(gid)).slice(0, limit);
    }
    return eligible.map(f => toNum(f.gid)).slice(0, limit);
}

module.exports = {
    GOLD_ITEM_ID,
    DIAMOND_ITEM_ID,
    TRAVEL_PET_PHASE,
    PHASE_NAMES,
    TRAVEL_INVITE_STATE,
    TRAVEL_INVITE_FRIEND_STATE,
    TRAVEL_FRIEND_BUSY_STATE,
    TRAVEL_COMPANION_ROLE,
    getFoodMeta,
    getToyMeta,
    getGoodsMeta,
    getGoodsMetaByItemId,
    getDogMeta,
    getCityMeta,
    getLevelMeta,
    resolveItemName,
    resolveGoodsCurrency,
    isGoldFoodItem,
    normalizeInt64Map,
    normalizeRewardList,
    analyzeTravelSummary,
    selectGuardReplacementDog,
    selectAutoDog,
    selectAutoFood,
    selectAutoToy,
    buildPanelView,
    normalizeReceivedInvites,
    normalizeSentInvites,
    selectAutoAcceptInvite,
    selectAutoSendInviteGids,
};
