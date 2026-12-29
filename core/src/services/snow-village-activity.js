/**
 * 雪乡围炉主题装扮祈愿（SnowVillage / SkinLottery，2026122201 族）服务
 *
 * 协议与静态资源对照 2026-12-23 PC QQ 小程序展开源码（activitypb.ts / ActivityEnum.ts /
 * SkinLotteryControl.ts / SkinLotteryHelper.ts / WishShareManager.ts / mainscene/config.afb62.json）：
 * - 祈愿主节点：client_id=211（SNOWVILLAGE_STOVE），activity_id=2026122201，ActivityData field 133 ActivityBodyWish
 *   - Operate cmd=106（WISH_DO），req/rsp field 231（WishDoReq/WishDoRsp）
 *   - Operate cmd=107（WISH_GET_HISTORY），req/rsp field 232（WishGetHistoryReq/WishGetHistoryRsp）
 *   - Operate cmd=108（WISH_SET_SKIP_ANIM），req/rsp field 233
 *   - Operate cmd=109（WISH_SET_SETTLE_SHOWN），req/rsp field 234
 * - 兑换商店节点：client_id=212（SNOWVILLAGE_STOVE_SHOP），ActivityData field 102 ActivityBodyShop
 *   - Operate cmd=1（SHOP_BUY），req/rsp field 101（ShopBuyReq/ShopBuyRsp）
 * - 有福同享礼包节点：client_id=215（SNOWVILLAGE_STOVE_SHARE），ActivityData field 120 ActivityBodyShareReward
 *   - Operate cmd=71（SHARE_REWARD_CLAIM_MILESTONES），req/rsp field 154
 *   - Operate cmd=72（SHARE_REWARD_GET_LOGS），req/rsp field 155
 *   - Operate cmd=105（SHARE_REWARD_GET_LINK），req/rsp field 235
 */

const fs = require('node:fs');
const { sendMsgAsync, isConnected } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, log } = require('../utils/utils');
const { getResourcePath } = require('../config/runtime-paths');
const {
  getItemById,
  getItemImageById,
  getPlantById,
  getPlantByIdOrSeedId,
} = require('../config/gameConfig');
const { getOwnPlantedLandsSnapshot } = require('./planted-exp-efficiency');

const SNOW_VILLAGE_ROOT_ACTIVITY_ID = 2026122200;
const SNOW_VILLAGE_WISH_ACTIVITY_ID = 2026122201;
const SNOW_VILLAGE_SHOP_ACTIVITY_ID = 2026122202;
const SNOW_VILLAGE_SHARE_ACTIVITY_ID = 2026122204;
const SNOW_VILLAGE_DROP_ACTIVITY_ID = 2026122205;
const SNOW_VILLAGE_KNOWN_ACTIVITY_IDS = [
  2026122200,
  2026122201,
  2026122202,
  2026122203,
  2026122204,
  2026122205,
];

const CLIENT_ID_DROP = 216;
const CLIENT_ID_WISH = 211; // confActivityClientId.SNOWVILLAGE_STOVE
const CLIENT_ID_SHOP = 212; // confActivityClientId.SNOWVILLAGE_STOVE_SHOP
const CLIENT_ID_SHARE = 215; // confActivityClientId.SNOWVILLAGE_STOVE_SHARE

const ITEM_DIAMOND_ID = 1004;
const ITEM_STARDUST_ID = 1055; // 星尘
const ITEM_WISH_TICKET_ID = 1056; // 祈愿券（永久）
const ITEM_WISH_LIMITED_TICKET_ID = 1057; // 限时祈愿券
const ITEM_WISH_DISCOUNT_TICKET_ID = 1058; // 祈愿折扣券
const ITEM_SHARE_GIFT_ID = 1059; // 有福同享礼包
const ITEM_SNOW_SEED_PACK_ID = 101628; // 雪乡种子礼包
const ITEM_CATALYST_RARE_ID = 5013; // 珍品催化剂
const ITEM_SNOW_SKIN_SET_ID = 200000; // 雪乡围炉套装

const SNOW_MUTANT_EFFECT_ID = 19; // mutant_effect id=19 雪乡变异
const SNOW_MUTANT_MIN_LAYER = 4; // 4品（layer>=4）及以上普通作物及含雪乡变异组的稀有/活动作物（如黑布林）
const DEFAULT_SNOW_MUTANT_GROUP_IDS = [
  1002, 1003, 1004,
  2001, 2002, 2003, 2004,
  3001, 3002, 3003, 3004,
  4001, 4002, 4003, 4004,
  5001, 5004, 6004,
];

const SINGLE_WISH_COST = 10;
const TEN_WISH_COST = 100;
const SPECIAL_WISH_THRESHOLD = 10;
const DEFAULT_DAILY_WISH_LIMIT = 300;

// 2026-12-24 10:00:00 ~ 2027-01-10 23:59:59（兑换延期至 2027-01-13 23:59:59）+08:00
const DEFAULT_BEGIN_TIME = Math.floor(Date.parse('2026-12-24T10:00:00+08:00') / 1000);
const DEFAULT_SETTLE_START_TIME = Math.floor(Date.parse('2027-01-10T23:59:59+08:00') / 1000);
const DEFAULT_END_TIME = Math.floor(Date.parse('2027-01-13T23:59:59+08:00') / 1000);

const CMD_SHOP_BUY = 1;
const CMD_SHARE_CLAIM_MILESTONES = 71;
const CMD_SHARE_GET_LOGS = 72;
const CMD_WISH_DO = 106;
const CMD_WISH_GET_HISTORY = 107;

const MANUAL_ACTIONS = new Set([
  'wish',
  'getHistory',
  'shopBuy',
  'claimMilestones',
  'getShareLogs',
  'shareGift', 'getGiftDetail', 'receiveGift', 'getExchanges',
  'claimWelcome', 'setSkipAnim', 'markSettlement', 'getTicketOffer', 'claimTicket',
]);

const DAILY_CHECK_COOLDOWN_MS = 10 * 60 * 1000;

let cachedStaticConfig = null;
let inFlightLease = null;
const dailyAutoState = {
  doneDate: '',
  lastCheckAt: 0,
  lastClaimAt: 0,
  lastClaimSummary: '',
};

function loadStaticConfig() {
  if (cachedStaticConfig) return cachedStaticConfig;
  try {
    const filePath = getResourcePath('gameConfig', 'SnowVillageActivity.json');
    if (fs.existsSync(filePath)) {
      cachedStaticConfig = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return cachedStaticConfig;
    }
  } catch {
    // fallback empty
  }
  cachedStaticConfig = { params: [], special: [], pool: [], texts: [] };
  return cachedStaticConfig;
}

function businessError(code, message) {
  const err = new Error(message);
  err.code = code;
  err.business = true;
  return err;
}

function fail(code, message) {
  throw businessError(code, message);
}

function num64(value) {
  return Number(value) || 0;
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

function trimTo(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function inputPositiveInt(value, max = 999999999) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 1 || value > max) return Number.NaN;
    return value;
  }
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value.trim())) {
    const n = Number(value.trim());
    return Number.isSafeInteger(n) && n >= 1 && n <= max ? n : Number.NaN;
  }
  return Number.NaN;
}

function stripRichText(raw) {
  return String(raw == null ? '' : raw)
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function parseRuleLinesFromStatic(staticCfg) {
  const sections = [];
  for (const entry of list(staticCfg?.texts)) {
    const title = trimTo(entry?.tab_Title, 40) || '活动说明';
    const rawDesc = String(entry?.desc || '');
    let lines = [];
    try {
      const parsed = JSON.parse(rawDesc);
      const txt = list(parsed?.tips?.txt);
      lines = txt.map(stripRichText).filter(Boolean);
    } catch {
      lines = rawDesc.split(/\r?\n/).map(stripRichText).filter(Boolean);
    }
    sections.push({
      id: num64(entry?.id),
      title,
      lines,
    });
  }
  return sections;
}

function normalizeItem(raw) {
  const itemId = num64(raw?.id ?? raw?.itemId);
  const count = num64(raw?.count);
  if (itemId <= 0 || count <= 0) return null;
  const meta = getItemById(itemId);
  const fallbackName = itemId === 1001
    ? '金币'
    : itemId === 1002
      ? '点券'
      : itemId === 1004
        ? '钻石'
        : itemId === 1005
          ? '金豆豆'
          : itemId === ITEM_STARDUST_ID
            ? '星尘'
            : itemId === ITEM_WISH_TICKET_ID
              ? '祈愿券'
              : itemId === ITEM_WISH_LIMITED_TICKET_ID
                ? '限时祈愿券'
                : itemId === ITEM_SHARE_GIFT_ID
                  ? '有福同享礼包'
                  : `物品#${itemId}`;
  return {
    itemId,
    count,
    name: meta?.name || fallbackName,
    rarity: num64(meta?.rarity),
    image: getItemImageById(itemId) || '',
    desc: trimTo(meta?.desc, 200),
  };
}

function formatRewardSummary(items) {
  return list(items)
    .map(normalizeItem)
    .filter(Boolean)
    .map(item => `${item.name}×${item.count}`)
    .join('、');
}

function buildStaticPools(staticCfg) {
  const params = list(staticCfg?.params)[0] || {};
  const special = list(staticCfg?.special)[0] || {};
  const poolRows = list(staticCfg?.pool);
  const bigRewardSet = new Set(
    String(params.big_reward_list || String(ITEM_SNOW_SKIN_SET_ID))
      .split(';')
      .map(s => Number(s.trim()))
      .filter(n => n > 0),
  );

  const expandGroups = (groupIdStr) => {
    const groupIds = String(groupIdStr || '')
      .split(';')
      .map(s => Number(s.trim()))
      .filter(n => n > 0);
    const out = [];
    for (const gid of groupIds) {
      for (const row of poolRows) {
        if (num64(row.group_id) !== gid) continue;
        const weight = num64(row.weight);
        const probability = `${((weight / 10000) * 100).toFixed(2)}%`;
        const parts = String(row.rewards || '').split(';').filter(Boolean);
        for (const p of parts) {
          const [idStr, countStr] = p.split(':');
          const item = normalizeItem({ id: Number(idStr), count: Number(countStr) || 1 });
          if (!item) continue;
          out.push({
            goodsId: num64(row.goods_id),
            groupId: gid,
            rarity: num64(row.rarity) || item.rarity || 1,
            weight,
            probability,
            isBigReward: bigRewardSet.has(item.itemId),
            ...item,
          });
        }
      }
    }
    return out;
  };

  return {
    dailyWishLimit: num64(params.daily_wish_limit) || DEFAULT_DAILY_WISH_LIMIT,
    bigRewardIds: Array.from(bigRewardSet),
    normalPool: expandGroups(params.group_ids || '1;2;3;4'),
    specialPool: expandGroups(special.group_id || '5;6;7'),
  };
}

function isSnowVillageNode(head) {
  if (!head) return false;
  const id = num64(head.activity_id ?? head.id);
  const cid = num64(head.client_id);
  const title = String(head.title ?? head.name ?? '');
  if (cid === CLIENT_ID_DROP || cid === CLIENT_ID_WISH || cid === CLIENT_ID_SHOP || cid === CLIENT_ID_SHARE) return true;
  if (id >= 2026122200 && id <= 2026122209) return true;
  if (title.includes('雪乡围炉') || title.includes('雪乡')) return true;
  return false;
}

function collectGroupNodes(group) {
  const nodes = [];
  if (!group) return nodes;
  if (group.head) {
    nodes.push({
      head: group.head,
      wish: group.wish || null,
      shop: group.shop || null,
      share_reward: group.share_reward || null,
    });
  }
  for (const child of list(group.children)) {
    nodes.push(child);
  }
  return nodes;
}

function extractSnowVillageNodesFromGroups(groups) {
  const matchedGroups = [];
  const allNodes = [];
  for (const group of list(groups)) {
    const nodes = collectGroupNodes(group);
    if (nodes.some(n => isSnowVillageNode(n.head) || n.wish)) {
      matchedGroups.push(group);
      allNodes.push(...nodes);
    }
  }
  let wishNode = null;
  let shopNode = null;
  let shareNode = null;
  let dropNode = null;
  let welcomeNode = null;
  let rootHead = matchedGroups[0]?.head || null;

  for (const node of allNodes) {
    const cid = num64(node?.head?.client_id);
    const id = num64(node?.head?.activity_id);
    // afb62 的欢迎界面没有发布独立数字枚举，只认雪乡分组里首档确实发券的签到。
    const firstReward = node.daily_signin?.rewards?.[0];
    if (id && num64(firstReward?.id) && list(firstReward.item).some(i =>
      [ITEM_WISH_TICKET_ID, ITEM_WISH_LIMITED_TICKET_ID].includes(num64(i.id)) && num64(i.count) > 0)) {
      welcomeNode = node;
    } else if (cid === CLIENT_ID_DROP) {
      dropNode = node;
    } else if (!wishNode && (cid === CLIENT_ID_WISH || id === SNOW_VILLAGE_WISH_ACTIVITY_ID || node?.wish)) {
      wishNode = node;
    } else if (!shopNode && (cid === CLIENT_ID_SHOP || (node?.shop && isSnowVillageNode(node.head)))) {
      shopNode = node;
    } else if (!shareNode && (cid === CLIENT_ID_SHARE || (node?.share_reward && isSnowVillageNode(node.head)))) {
      shareNode = node;
    }
  }
  if (!rootHead) {
    rootHead = wishNode?.head || shopNode?.head || shareNode?.head || null;
  }
  return {
    found: !!(wishNode || shopNode || shareNode || matchedGroups.length > 0),
    rootHead,
    groupIds: [...new Set(matchedGroups.map(g => num64(g?.head?.activity_id)).filter(Boolean))],
    wishNode,
    shopNode,
    shareNode,
    dropNode,
    welcomeNode,
  };
}

function decodeSnowVillageList(rawBody) {
  if (!rawBody || !types.SnowVillageListReply) return [];
  const reply = types.SnowVillageListReply.decode(
    Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody),
  );
  return list(require('./activity-scenes').filterActivityList(reply)?.groups);
}

function decodeSnowVillageGroup(rawBody) {
  if (!rawBody || !types.SnowVillageGetGroupReply) return null;
  const reply = types.SnowVillageGetGroupReply.decode(
    Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody),
  );
  return reply?.group || null;
}

function getDefaultDeps() {
  const { getBag, getBagItems } = require('./warehouse');
  const { getAutomation } = require('../models/store');
  return {
    sendMsgAsync,
    isConnected,
    getBag,
    getBagItems,
    getUserState: require('../utils/network').getUserState,
    getWs: require('../utils/network').getWs,
    getMallGoodsList: require('./mall').getMallGoodsList,
    purchaseMallGoods: require('./mall').purchaseMallGoods,
    getAutomation,
    getOwnPlantedLandsSnapshot,
    nowMs: () => Date.now(),
  };
}

function mergeDeps(customDeps) {
  return { ...getDefaultDeps(), ...(customDeps || {}) };
}

function ensureConnected(deps) {
  if (!deps.isConnected()) {
    fail('SNOW_VILLAGE_DISCONNECTED', '当前账号未连接游戏服务，无法访问雪乡围炉');
  }
}

async function fetchSnowVillageLiveGroups(deps) {
  ensureConnected(deps);
  if (!types.ActivityListRequest || !types.ActivityGetGroupRequest || !types.SnowVillageListReply || !types.SnowVillageGetGroupReply) {
    fail('SNOW_VILLAGE_PROTO_UNAVAILABLE', '雪乡围炉协议尚未加载完成，请稍后重试');
  }
  const listReq = types.ActivityListRequest.encode(types.ActivityListRequest.create({ game_scene_id: 1 })).finish();
  const { body: listBody } = await deps.sendMsgAsync('gamepb.activitypb.ActivityService', 'List', listReq);
  const groups = decodeSnowVillageList(listBody);
  const initial = extractSnowVillageNodesFromGroups(groups);
  if (!initial.found) {
    return initial;
  }
  // 对命中的分组拉取最新 GetGroup 详情，补齐完整 wish / shop / share_reward 节点
  const detailedGroups = [];
  for (const gid of initial.groupIds) {
    try {
      const req = types.ActivityGetGroupRequest.encode(
        types.ActivityGetGroupRequest.create({ id: toLong(gid), uid: '' }),
      ).finish();
      const { body } = await deps.sendMsgAsync('gamepb.activitypb.ActivityService', 'GetGroup', req);
      const group = decodeSnowVillageGroup(body);
      if (group) {
        detailedGroups.push(group);
        continue;
      }
    } catch {
      // 仅对失败的组回退到 List，保留其他组的详细数据。
    }
    detailedGroups.push(...groups.filter(g => num64(g.head?.activity_id) === gid));
  }
  if (detailedGroups.length === 0) return initial;
  return extractSnowVillageNodesFromGroups(detailedGroups);
}

async function readSnowVillageInventory(deps) {
  const counts = new Map();
  let available = false;
  try {
    const bagReply = await deps.getBag();
    const items = deps.getBagItems(bagReply);
    for (const raw of list(items)) {
      const id = num64(raw?.id);
      const count = num64(raw?.count);
      const expires = num64(raw?.expire_time);
      if (expires > 0 && expires <= deps.nowMs() / 1000) continue;
      if (id > 0 && count > 0) {
        counts.set(id, (counts.get(id) || 0) + count);
      }
    }
    available = true;
  } catch {
    available = false;
  }
  const getCount = (id) => (available ? (counts.get(id) || 0) : 0);
  const diamond = deps.getUserState?.()?.diamond;
  if (Number.isSafeInteger(diamond) && diamond >= 0) counts.set(ITEM_DIAMOND_ID, diamond);
  const permanentTicket = getCount(ITEM_WISH_TICKET_ID);
  const limitedTicket = getCount(ITEM_WISH_LIMITED_TICKET_ID);
  return {
    available,
    // SkinLotteryHelper.checkTicketEnough 在此版本只校验 1056。
    ticketCount: permanentTicket,
    diamondCount: counts.get(ITEM_DIAMOND_ID) ?? null,
    permanentTicketCount: permanentTicket,
    limitedTicketCount: limitedTicket,
    discountTicketCount: getCount(ITEM_WISH_DISCOUNT_TICKET_ID),
    stardustCount: getCount(ITEM_STARDUST_ID),
    shareGiftCount: getCount(ITEM_SHARE_GIFT_ID),
    seedPackCount: getCount(ITEM_SNOW_SEED_PACK_ID),
    catalystCount: getCount(ITEM_CATALYST_RARE_ID),
    balances: Object.fromEntries(counts),
  };
}

let cachedSnowMutantGroupSet = null;

function getSnowMutantGroupSet() {
  if (cachedSnowMutantGroupSet) return cachedSnowMutantGroupSet;
  const staticCfg = loadStaticConfig();
  const ids = Array.isArray(staticCfg?.snowMutantGroupIds) && staticCfg.snowMutantGroupIds.length > 0
    ? staticCfg.snowMutantGroupIds
    : DEFAULT_SNOW_MUTANT_GROUP_IDS;
  cachedSnowMutantGroupSet = new Set(ids.map(Number).filter(n => n > 0));
  return cachedSnowMutantGroupSet;
}

/**
 * 严格按官方 2026-12-23 mutant_probability（"雪乡变异"）与 Plant.mutant_group_ids 判定作物是否可触发雪乡变异。
 * - 普通作物：4品（ItemInfo.layer >= 4，从 13 级油菜起）及以上全部包含雪乡变异组；1~3品低阶作物不含。
 * - 稀有/珍品/天工/活动作物（如黑布林 group=4002）：按 mutant_group_ids 精确命中；若新活动植物暂未写
 *   mutant_group_ids，则兜底按 layer >= 4 或（无品阶数字且 rarity >= 2）判定。
 */
function isSnowMutationEligiblePlant(plantOrId) {
  let plantCfg = null;
  let fallbackSeedId = 0;
  if (plantOrId && typeof plantOrId === 'object') {
    plantCfg = plantOrId;
    fallbackSeedId = num64(plantOrId.seed_id ?? plantOrId.seedId);
  } else {
    const id = num64(plantOrId);
    if (id <= 0) return false;
    plantCfg = getPlantByIdOrSeedId(id) || null;
    fallbackSeedId = num64(plantCfg?.seed_id) || id;
  }

  const rawGroups = plantCfg?.mutant_group_ids;
  if (rawGroups != null && String(rawGroups).trim() !== '') {
    const groupSet = getSnowMutantGroupSet();
    const groups = String(rawGroups)
      .split(';')
      .map(s => Number(s.trim()))
      .filter(n => n > 0);
    if (groups.length > 0) {
      return groups.some(g => groupSet.has(g));
    }
  }

  const seedItem = fallbackSeedId > 0 ? getItemById(fallbackSeedId) : null;
  const fruitId = num64(plantCfg?.fruit?.id);
  const fruitItem = fruitId > 0 ? getItemById(fruitId) : null;
  const layer = num64(seedItem?.layer) || num64(fruitItem?.layer);
  if (layer > 0) return layer >= SNOW_MUTANT_MIN_LAYER;
  const rarity = num64(seedItem?.rarity) || num64(fruitItem?.rarity);
  return rarity >= 2;
}

function buildFarmMutationCheck(deps) {
  const lands = typeof deps.getOwnPlantedLandsSnapshot === 'function'
    ? list(deps.getOwnPlantedLandsSnapshot())
    : [];
  let plantedCount = 0;
  let qualifiedCount = 0;
  let lowRarityCount = 0;
  let snowMutatedCount = 0;
  const sampleLowCrops = new Set();

  for (const land of lands) {
    if (!land || !land.unlocked) continue;
    if (num64(land.master_land_id) > 0 && num64(land.master_land_id) !== num64(land.id)) continue;
    const plant = land.plant;
    if (!plant || !num64(plant.id)) continue;
    const phases = list(plant.phases);
    const firstPhase = num64(phases[0]?.phase);
    if (firstPhase === 7) continue; // DEAD
    plantedCount += 1;

    const plantCfg = getPlantById(num64(plant.id));
    if (plantCfg) {
      if (isSnowMutationEligiblePlant(plantCfg)) {
        qualifiedCount += 1;
      } else {
        lowRarityCount += 1;
        if (plantCfg.name && sampleLowCrops.size < 3) sampleLowCrops.add(plantCfg.name);
      }
    }

    const mutants = list(plant.mutant_config_ids).map(num64);
    if (mutants.includes(SNOW_MUTANT_EFFECT_ID)) {
      snowMutatedCount += 1;
    }
  }

  let status = 'unknown';
  let tip = '进入农田或等待巡查同步土地后，将自动检测当前作物是否满足雪乡变异掉券条件（4 品及以上普通作物及黑布林等活动/稀有作物）。';
  if (plantedCount > 0) {
    if (qualifiedCount === plantedCount) {
      status = 'optimal';
      tip = `当前全部 ${plantedCount} 块在种作物均满足「雪乡变异」收获额外掉落祈愿券×1 条件。`;
    } else if (qualifiedCount > 0) {
      status = 'partial';
      tip = `当前 ${qualifiedCount}/${plantedCount} 块在种作物可触发雪乡变异；另有 ${lowRarityCount} 块低品阶作物${sampleLowCrops.size ? `（如 ${Array.from(sampleLowCrops).join('、')}）` : ''}无法触发雪乡变异掉券。`;
    } else {
      status = 'warning';
      tip = `当前在种 ${plantedCount} 块作物均低于 4 品${sampleLowCrops.size ? `（如 ${Array.from(sampleLowCrops).join('、')}）` : ''}，活动期间建议改种 4 品及以上作物（如 13 级油菜以上或黑布林）以白嫖雪乡变异祈愿券。`;
    }
  }

  return {
    minRarity: SNOW_MUTANT_MIN_LAYER,
    plantedCount,
    qualifiedCount,
    lowRarityCount,
    snowMutatedCount,
    status,
    tip,
  };
}

function computeTiming(head, nowSec) {
  const beginTime = num64(head?.begin_time) || DEFAULT_BEGIN_TIME;
  const endTime = num64(head?.end_time) || DEFAULT_END_TIME;
  // 官方以 settle_start_time 为准；只给结束时间时不擅自提前 72 小时停用。
  const settleStartTime = num64(head?.settle_start_time)
    || (num64(head?.end_time) ? endTime : DEFAULT_SETTLE_START_TIME);

  let phase = 'active';
  let phaseLabel = '进行中';
  if (beginTime > 0 && nowSec < beginTime) {
    phase = 'upcoming';
    phaseLabel = '待开启';
  } else if (endTime > 0 && nowSec >= endTime) {
    phase = 'ended';
    phaseLabel = '已结束';
  } else if (settleStartTime > 0 && nowSec >= settleStartTime) {
    phase = 'settling';
    phaseLabel = '兑换延期（仅可兑换）';
  }

  return {
    beginTime,
    settleStartTime,
    endTime,
    phase,
    phaseLabel,
    inWishWindow: phase === 'active',
    inExchangeWindow: phase === 'active' || phase === 'settling',
  };
}

// SkinLotteryStoreUI 按分类再按 order 排列，SkinLotteryBuyUI 独立读取满赠商品。
const DECOR_ORDER = ['主题装扮', '头像框', '铭牌', '留言板背景', '盆栽', '藏品展台', '贴纸'];
function categoryRank(item) {
  const index = DECOR_ORDER.indexOf(item.categoryTag);
  return index < 0 ? DECOR_ORDER.length : index;
}

function canReadShop(live, timing, nowSec) {
  const head = live.shopNode?.head;
  return !!head && timing.inExchangeWindow
    && (!num64(head.begin_time) || nowSec >= num64(head.begin_time))
    && (!num64(head.end_time) || nowSec < num64(head.end_time));
}

function normalizeShopGoods(rawShop, inventory) {
  const goods = [];
  for (const g of list(rawShop?.goods)) {
    const bonusNeed = num64(g?.bonus_need);
    // 购券礼包可能从兑换列表隐藏，官方从完整列表按 bonus_need 取出。
    if (!g || (g.is_hide && !bonusNeed)) continue;
    const id = num64(g.id);
    if (id <= 0) continue;
    const awards = list(g.item).map(normalizeItem).filter(Boolean);
    const costs = list(g.cost).map(normalizeItem).filter(Boolean);
    const purchaseLimit = num64(g.purchase_limit);
    const purchasedCount = num64(g.purchased_count);
    const remaining = purchaseLimit > 0 ? Math.max(0, purchaseLimit - purchasedCount) : -1;
    const diamondCost = num64(g.diamond_cost_count);
    if (!costs.length && diamondCost > 0) costs.push(normalizeItem({ id: ITEM_DIAMOND_ID, count: diamondCost }));
    const primaryCost = costs[0] || null;
    const blockedByOwnership = g.blocked_by_ownership === true;
    const soldOut = purchaseLimit > 0 && remaining <= 0;
    const affordable = costs.every(c => num64(inventory.balances?.[c.itemId]) >= c.count);
    const isTicketGoods = bonusNeed > 0 || awards.some(a => a.itemId === ITEM_WISH_TICKET_ID);
    const maxCount = Math.min(isTicketGoods ? 1000 : 99, remaining < 0 ? 999 : remaining);
    const maxAffordable = costs.reduce((max, c) => Math.min(max,
      Math.floor(num64(inventory.balances?.[c.itemId]) / c.count)), maxCount);
    const bonusProgress = num64(g.bonus_progress);
    const bonusRewards = list(g.bonus_reward).map(normalizeItem).filter(Boolean);
    goods.push({
      id,
      name: trimTo(g.name, 60) || awards[0]?.name || `商品#${id}`,
      desc: trimTo(g.desc, 200) || awards[0]?.desc || '',
      order: num64(g.order),
      categoryTag: trimTo(g.category_tag, 30),
      purchaseLimit,
      purchasedCount,
      remaining,
      soldOut,
      blockedByOwnership,
      awards,
      costs,
      primaryAward: awards[0] || null,
      primaryCost,
      affordable,
      canBuy: !soldOut && !blockedByOwnership && affordable && costs.length > 0,
      maxCount,
      maxAffordable: costs.length ? maxAffordable : 0,
      bonusNeed,
      bonusProgress,
      bonusRewards,
      isTicketGoods,
      bonusRemaining: Math.max(0, bonusNeed - bonusProgress),
    });
  }
  goods.sort((a, b) => categoryRank(a) - categoryRank(b) || a.order - b.order);
  return goods;
}

function isShareOpen(head, nowSec) {
  return !!head && num64(head.begin_time) <= nowSec && (!num64(head.end_time) || nowSec < num64(head.end_time));
}

function normalizeShareReward(rawShare, shareHead) {
  const summary = rawShare?.summary;
  if (!summary && !shareHead) {
    return {
      activityId: SNOW_VILLAGE_SHARE_ACTIVITY_ID,
      available: false,
      currentScore: 0,
      dailyClaimedCount: 0,
      dailyClaimLimit: 3,
      poolClaimedCount: 0,
      poolClaimLimit: 5,
      milestones: [],
      claimableMilestoneCount: 0,
      hasClaimableMilestone: false,
      itemLinksCount: 0, gifts: [],
    };
  }
  // QQ 的 item_uid 是 int64，不能经 JS Number 中转。
  const gifts = list(rawShare?.item_links).map(link => ({
    uid: String(link.item_uid || ''),
    itemId: num64(link.item_id),
    claimed: num64(link.claimed_count),
    limit: num64(link.claim_limit) || 5,
  })).filter(g => /^[1-9]\d*$/.test(g.uid) && g.itemId === ITEM_SHARE_GIFT_ID)
    .sort((a, b) => Number(a.claimed >= a.limit) - Number(b.claimed >= b.limit) || a.claimed - b.claimed);
  const milestones = list(summary?.milestones).map((m) => {
    const state = num64(m.state);
    // 官方 ShareRewardMilestoneView.state：1=未达成, 2=可领取, 3=已领取
    const claimable = state === 2;
    const claimed = state === 3;
    return {
      tierId: num64(m.tier_id),
      threshold: num64(m.threshold),
      state,
      claimable,
      claimed,
      rewards: list(m.rewards).map(normalizeItem).filter(Boolean),
    };
  }).sort((a, b) => a.threshold - b.threshold || a.tierId - b.tierId);

  const claimableMilestoneCount = milestones.filter(m => m.claimable && !m.claimed).length;
  return {
    activityId: num64(shareHead?.activity_id) || SNOW_VILLAGE_SHARE_ACTIVITY_ID,
    available: !!summary,
    scoreItemId: num64(summary?.score_item_id),
    currentScore: num64(summary?.current_score),
    dailyClaimedCount: num64(summary?.daily?.claimed_count),
    dailyClaimLimit: num64(summary?.daily?.claim_limit) || 3,
    poolClaimedCount: num64(summary?.my_pool?.claimed_count),
    poolClaimLimit: num64(summary?.my_pool?.claim_limit) || 5,
    milestones,
    claimableMilestoneCount,
    hasClaimableMilestone: claimableMilestoneCount > 0 || summary?.red_dots?.milestone === true,
    itemLinksCount: gifts.length,
    gifts,
  };
}

async function sendSnowVillageOperate(activityId, cmd, fieldName, params, deps) {
  ensureConnected(deps);
  if (!types.SnowVillageOperateRequest || !types.SnowVillageOperateReply) {
    fail('SNOW_VILLAGE_PROTO_UNAVAILABLE', '雪乡围炉操作协议尚未加载完成');
  }
  const payload = {
    id: toLong(activityId),
    cmd: toLong(cmd),
    ...(fieldName ? { [fieldName]: params || {} } : {}),
  };
  const reqBytes = types.SnowVillageOperateRequest.encode(
    types.SnowVillageOperateRequest.create(payload),
  ).finish();
  deps.checkSession?.();
  const { body } = await deps.sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', reqBytes);
  deps.checkSession?.();
  const reply = types.SnowVillageOperateReply.decode(Buffer.isBuffer(body) ? body : Buffer.from(body));
  if ((num64(reply.cmd) && num64(reply.cmd) !== cmd) || (num64(reply.id) && num64(reply.id) !== activityId)) {
    fail('SNOW_VILLAGE_REPLY', '活动回包不匹配，请刷新核实');
  }
  return reply;
}

function normalizeWishResultEntry(res) {
  return {
    goodsId: num64(res?.goods_id),
    source: num64(res?.source),
    isNew: res?.is_new === true,
    items: list(res?.items).map(normalizeItem).filter(Boolean),
  };
}

async function getSnowVillageActivity(customDeps = {}) {
  const deps = mergeDeps(customDeps);
  const nowSec = Math.floor(deps.nowMs() / 1000);
  const staticCfg = loadStaticConfig();
  const pools = buildStaticPools(staticCfg);
  const ruleSections = parseRuleLinesFromStatic(staticCfg);

  const [live, inventory] = await Promise.all([
    fetchSnowVillageLiveGroups(deps),
    readSnowVillageInventory(deps),
  ]);
  const farmCheck = buildFarmMutationCheck(deps);
  farmCheck.drops = list(live.dropNode?.random_drop?.displays).map(drop => ({
    id: num64(drop.id), desc: stripRichText(drop.desc || ''),
    item: normalizeItem(drop.gain_item), count: num64(drop.drop_count), limit: num64(drop.daily_limit),
  }));

  const wishHead = live.wishNode?.head || live.rootHead || null;
  const timing = computeTiming(wishHead, nowSec);
  const wishBody = live.wishNode?.wish || null;
  const ownedGoods = list(wishBody?.owned_goods).map(num64).filter(Boolean);
  const ownedSet = new Set(ownedGoods);
  const totalWishCount = num64(wishBody?.total_wish_count);
  const dailyWishCount = num64(wishBody?.daily_wish_count);
  const specialProgress = num64(wishBody?.special_progress);
  const dailyLimit = pools.dailyWishLimit;
  const dailyRemaining = Math.max(0, dailyLimit - dailyWishCount);

  const shopGoods = normalizeShopGoods(live.shopNode?.shop, inventory);
  const exchangeGoods = shopGoods.filter(g => !g.isTicketGoods);
  const ticketGoods = shopGoods.filter(g => g.isTicketGoods);
  // 同一物品可在两个池中出现。官方依据奖励物品而非单行奖池编号判断已获得。
  const acquired = new Set(exchangeGoods.filter(g => g.soldOut || g.blockedByOwnership)
    .flatMap(g => g.awards.map(item => item.itemId)));
  for (const entry of [...pools.normalPool, ...pools.specialPool]) {
    if (ownedSet.has(entry.goodsId)) acquired.add(entry.itemId);
  }
  const withOwnership = entry => ({ ...entry, owned: acquired.has(entry.itemId) });
  const preview = exchangeGoods.filter(g => !g.soldOut && !g.blockedByOwnership && g.primaryCost?.itemId === ITEM_STARDUST_ID)
    .sort((a, b) => b.primaryCost.count - a.primaryCost.count)[0];
  const shareReward = normalizeShareReward(live.shareNode?.share_reward, live.shareNode?.head);
  shareReward.open = timing.inWishWindow && isShareOpen(live.shareNode?.head, nowSec);
  const opts = deps.getAutomation?.() || {};
  const autoClaimMilestones = opts.snow_village_auto_claim_milestones !== false;

  const canWishSingle = live.found
    && !!live.wishNode
    && timing.inWishWindow
    && dailyRemaining >= 1
    && inventory.available && inventory.ticketCount >= SINGLE_WISH_COST;
  const canWishTen = live.found
    && !!live.wishNode
    && timing.inWishWindow
    && dailyRemaining >= 10
    && inventory.available && inventory.ticketCount >= TEN_WISH_COST;

  return {
    activityId: num64(wishHead?.activity_id) || SNOW_VILLAGE_WISH_ACTIVITY_ID,
    shopActivityId: num64(live.shopNode?.head?.activity_id) || SNOW_VILLAGE_SHOP_ACTIVITY_ID,
    shareActivityId: shareReward.activityId,
    title: trimTo(wishHead?.title, 40) || '雪乡围炉',
    onlineFound: live.found,
    welcome: live.welcomeNode ? {
      claimed: !!live.welcomeNode.daily_signin.claimed_today,
      items: list(live.welcomeNode.daily_signin.rewards[0].item).map(normalizeItem).filter(Boolean),
    } : null,
    timing,
    inventory,
    farmCheck,
    wish: {
      available: !!live.wishNode,
      totalWishCount,
      dailyWishCount,
      dailyWishLimit: dailyLimit,
      dailyRemaining,
      specialProgress,
      specialThreshold: SPECIAL_WISH_THRESHOLD,
      specialRemaining: Math.max(0, SPECIAL_WISH_THRESHOLD - specialProgress),
      ownedGoods,
      singleCost: SINGLE_WISH_COST,
      tenCost: TEN_WISH_COST,
      canWishSingle,
      canWishTen,
      skipAnim: wishBody?.skip_anim === true,
      settleShown: wishBody?.settle_shown === true,
      normalPool: pools.normalPool.map(withOwnership),
      specialPool: pools.specialPool.map(withOwnership),
    },
    shop: {
      available: canReadShop(live, timing, nowSec),
      goods: shopGoods,
      ticketGoods,
      exchangeGoods,
      preview: preview ? {
        name: preview.primaryAward?.name || preview.name,
        price: preview.primaryCost.count,
        shortage: inventory.available ? Math.max(0, preview.primaryCost.count - inventory.stardustCount) : null,
      } : null,
    },
    shareReward,
    automation: {
      autoClaimMilestones,
      autoWish: opts.snow_village_auto_wish === true,
      autoTicket: opts.snow_village_auto_ticket === true,
      preferRare: opts.snow_village_prefer_rare === true,
      status: automationStatus,
      lastClaimSummary: dailyAutoState.lastClaimSummary,
    },
    ruleSections,
    updatedAt: deps.nowMs(),
  };
}

// 每个账号一个 worker。只保存本次运行内经服务端确认的兑换，不缓存分享参数。
const exchangeHistory = [];
let automationStatus = '';

function unknownResult(action) {
  return { action, ok: false, outcome: 'unknown', error: '未收到完整结果，请刷新核实后再操作' };
}

function decodeGiftQuery(input, activityId) {
  try {
    const text = String(input || '').trim();
    if (text.length > 4096) throw new Error();
    const query = new URLSearchParams(text.slice(text.indexOf('?') + 1).split('#')[0]);
    const base64 = (query.get('ark_biz_param') || '').replace(/ /g, '+');
    if (query.get('ark_biz_type') !== '1' || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new Error();
    const data = types.SnowVillageArkClickParam.decode(Buffer.from(base64, 'base64'));
    if (num64(data.activity_id) !== activityId || !data.ark_token) throw new Error();
    return data.ark_token;
  } catch {
    fail('SNOW_VILLAGE_ARK', '请粘贴本期有福同享的完整分享参数或带参数的链接');
  }
}

async function operateGift(action, input, live, deps) {
  const share = normalizeShareReward(live.shareNode?.share_reward, live.shareNode?.head);
  const id = share.activityId;
  if (!live.shareNode || !id) fail('SNOW_VILLAGE_SHARE_UNAVAILABLE', '未找到有福同享活动');
  if (action === 'receiveGift') {
    if (share.dailyClaimedCount >= share.dailyClaimLimit) fail('SNOW_VILLAGE_LIMIT', '今天领取礼包的次数已用完');
    const token = decodeGiftQuery(input.query, id);
    const reply = await sendSnowVillageOperate(id, 73, 'share_reward_resolve', { ark_token: token }, deps);
    const rsp = reply.share_reward_resolve;
    if (!rsp || (num64(rsp.activity_id) && num64(rsp.activity_id) !== id)) return unknownResult(action);
    const rewards = list(rsp.rewards).map(normalizeItem).filter(Boolean);
    const states = { 1: '此礼包未产生新的领取奖励', 3: '礼包已被领完', 4: '今日领取次数已用完', 5: '领取结算中，请稍后查领取记录' };
    if (rsp.result !== 2) return { ok: false, action, error: states[rsp.result] || '未确认领取，请查看领取记录' };
    return { ok: true, action, rewards, message: '领取成功 ' + formatRewardSummary(rewards) };
  }

  const gift = share.gifts.find(g => g.uid === input.uid);
  if (!gift) fail('SNOW_VILLAGE_GIFT', '礼包不存在，请刷新后重试');
  const args = { item_uid: gift.uid, item_id: gift.itemId };
  if (action === 'getGiftDetail') {
    const reply = await sendSnowVillageOperate(id, 105, 'share_reward_get_link', args, deps);
    const link = reply.share_reward_get_link?.link;
    if (!link) return unknownResult(action);
    const claimers = list(link.claimers).map(c => ({
      name: trimTo(c.actor?.name, 40) || '农场好友', time: num64(c.claimed_at),
      rewards: formatRewardSummary(list(c.rewards).map(normalizeItem).filter(Boolean)),
    }));
    return { ok: true, action, uid: gift.uid, claimers, message: '已查询单个礼包领取情况' };
  }
  if (gift.claimed >= gift.limit) fail('SNOW_VILLAGE_GIFT_EMPTY', '该礼包已被领完');
  const reply = await sendSnowVillageOperate(id, 70, 'share_reward_share', args, deps);
  const ark = reply.share_reward_share?.ark;
  if (ark?.ark_biz_type !== 1 || !ark.ark_biz_param?.length) return unknownResult(action);
  // 对应 WishShareManager.handleShare 的 addQuery，不暴露用户 openid 或 share_key。
  const query = new URLSearchParams({
    ark_biz_type: '1', ark_biz_param: Buffer.from(ark.ark_biz_param).toString('base64'),
  }).toString();
  decodeGiftQuery(query, id);
  return { ok: true, action, uid: gift.uid, query, message: '已生成分享参数，可交给好友在此面板领取' };
}

async function getTicketOffer(deps) {
  // 农场礼包和限时商店，按实际下发的奖励识别商品，不能按名称猜商品 ID。
  const products = await deps.getMallGoodsList(0);
  const offers = [];
  for (const product of list(products)) {
    if (!num64(product.share?.share_id) || product.ad_only || num64(product.ad_id) || !num64(product.goods_id)) continue;
    const items = list(product.item_ids).map(raw => types.CoreItem.decode(raw));
    if (!items.some(i => num64(i.id) === ITEM_WISH_TICKET_ID && num64(i.count) > 0)) continue;
    const price = product.price?.length ? types.CoreItem.decode(product.price) : null;
    const limit = require('./mall').parseMallLimitInfo(product.limit);
    const soldOut = limit.limitCount > 0 && limit.boughtNum >= limit.limitCount;
    const expired = num64(product.end_time) > 0 && num64(product.end_time) <= deps.nowMs() / 1000;
    // Purchase 没有“仅免费”参数。拒绝任何存在扣款回退的商品。
    const safe = product.share.share_only === true || (!num64(price?.count) && product.is_free === true);
    offers.push({
      id: num64(product.goods_id), name: trimTo(product.name, 60) || '祈愿券',
      remaining: limit.limitCount ? Math.max(0, limit.limitCount - limit.boughtNum) : null,
      limit: limit.limitCount,
      shareId: num64(product.share.share_id), count: num64(product.share.share_free_count),
      ready: product.share.share_status === 2, safe, soldOut, expired,
      canClaim: safe && !expired && !soldOut && product.share.share_status === 2,
    });
  }
  return offers.find(o => o.canClaim) || offers.find(o => !o.soldOut && !o.expired) || offers[0] || null;
}

async function operateTicket(action, input, deps) {
  const offer = await getTicketOffer(deps);
  if (action === 'getTicketOffer') {
    return { ok: true, action, offer, message: offer ? '已更新商城助力状态' : '当前商城未下发祈愿券助力商品' };
  }
  if (!offer?.canClaim || offer.id !== Number(input.id)) {
    fail('SNOW_VILLAGE_TICKET_LOCKED', '助力状态已变更、限购已满或无法确认免费，未购买');
  }
  deps.checkSession?.();
  if (deps.autoTicket && !deps.getAutomation().snow_village_auto_ticket) fail('SNOW_VILLAGE_AUTO_OFF', '自动领券已关闭');
  // 发送后即占用当天自动领取额度，网络超时也不重复下单。
  ticketClaimDay = getTodayKey(deps.nowMs());
  const rsp = await deps.purchaseMallGoods(offer.id, 1);
  deps.checkSession?.();
  if (!rsp?.success || num64(rsp.goods_id) !== offer.id || !rsp.share_free) return unknownResult(action);
  const rewards = list(rsp.reward_items).map(normalizeItem).filter(Boolean);
  return { ok: true, action, rewards, message: '已领取助力奖励 ' + formatRewardSummary(rewards) };
}

async function getExchanges(live, deps) {
  const shopId = num64(live.shopNode?.head?.activity_id);
  if (!shopId) fail('SNOW_VILLAGE_SHOP_UNAVAILABLE', '当前未下发兑换商店');
  // 商店历史与祈愿历史独立；旧服无明细时仅展示已核实的兑换。
  let remote;
  try {
    const reply = await sendSnowVillageOperate(shopId, 123, 'shop_get_exchange_record', {}, deps);
    remote = reply.shop_get_exchange_record?.records;
  } catch {
    // 查询失败不影响查看本次确认的兑换。
  }
  deps.checkSession?.();
  const records = Array.isArray(remote)
    ? remote.map(r => ({ timestamp: num64(r.timestamp), costs: list(r.costs).map(normalizeItem).filter(Boolean), awards: list(r.awards).map(normalizeItem).filter(Boolean) }))
    : exchangeHistory.filter(r => r.shopActivityId === shopId);
  const totals = list(live.shopNode.shop?.goods).filter(g => !g.is_hide && !num64(g.bonus_need) && num64(g.purchased_count) > 0)
    .map(g => ({ name: trimTo(g.name, 60) || '#' + g.id, count: num64(g.purchased_count) }));
  return { ok: true, action: 'getExchanges', records, totals, remote: Array.isArray(remote),
    message: Array.isArray(remote) ? '已获取兑换记录' : '官方明细不可用，显示商店累计数量和本次运行记录' };
}

async function operateSnowVillage(action, input = {}, customDeps = {}) {
  const act = String(action || '').trim();
  if (!MANUAL_ACTIONS.has(act)) {
    fail('SNOW_VILLAGE_INVALID_ACTION', `未开放的雪乡围炉操作: ${act || '(空)'}`);
  }
  const deps = mergeDeps(customDeps);
  ensureConnected(deps);
  const connection = deps.getWs?.();
  const checkSession = () => {
    ensureConnected(deps);
    if (connection && deps.getWs() !== connection) fail('SNOW_VILLAGE_SESSION', '账号连接已变化，请刷新后重试');
  };
  deps.checkSession = checkSession;
  if (inFlightLease) {
    fail('SNOW_VILLAGE_BUSY', '雪乡围炉正在执行其他操作，请稍后再试');
  }
  const lease = Symbol('snow-village');
  inFlightLease = lease;
  const safeInput = input && typeof input === 'object' ? input : {};

  try {
    const live = await fetchSnowVillageLiveGroups(deps);
    if (!live.found) {
      fail('SNOW_VILLAGE_NOT_STARTED', '雪乡围炉活动尚未开启或当前未在线下发');
    }
    const nowSec = Math.floor(deps.nowMs() / 1000);
    const timing = computeTiming(live.wishNode?.head || live.rootHead, nowSec);

    checkSession();
    if (act === 'getExchanges') {
      if (!canReadShop(live, timing, nowSec)) fail('SNOW_VILLAGE_SHOP_UNAVAILABLE', '兑换商店当前未开放');
      return await getExchanges(live, deps);
    }
    if (['claimWelcome', 'shareGift', 'receiveGift', 'claimTicket', 'claimMilestones', 'getTicketOffer'].includes(act) && !timing.inWishWindow) {
      fail('SNOW_VILLAGE_CLOSED', '当前不在活动开放时间内，延期期间仅可兑换');
    }
    if (['shareGift', 'receiveGift', 'claimMilestones'].includes(act) && !isShareOpen(live.shareNode?.head, nowSec)) {
      fail('SNOW_VILLAGE_SHARE_CLOSED', '有福同享尚未开放或已经结束');
    }
    if (['shareGift', 'receiveGift', 'getGiftDetail'].includes(act)) {
      return await operateGift(act, safeInput, live, deps);
    }
    if (act === 'getTicketOffer' || act === 'claimTicket') return await operateTicket(act, safeInput, deps);
    if (act === 'claimWelcome') {
      const node = live.welcomeNode;
      if (!node || node.daily_signin.claimed_today) fail('SNOW_VILLAGE_WELCOME', '当前没有可领取的迎新券');
      const reward = node.daily_signin.rewards[0];
      const reply = await sendSnowVillageOperate(num64(node.head.activity_id), 4,
        'daily_signin_claim', { reward_id: reward.id }, deps);
      if (!reply.daily_signin_claim) return unknownResult(act);
      const awards = list(reply.daily_signin_claim.awards).map(normalizeItem).filter(Boolean);
      return { ok: true, action: act, awards, message: '已领取迎新奖励 ' + formatRewardSummary(awards) };
    }
    if (act === 'setSkipAnim' || act === 'markSettlement') {
      const skip = act === 'setSkipAnim';
      if (!live.wishNode || (skip ? !timing.inWishWindow : timing.phase !== 'settling')) {
        fail('SNOW_VILLAGE_PHASE', '当前阶段不支持此操作');
      }
      if (skip && typeof safeInput.value !== 'boolean') fail('SNOW_VILLAGE_INPUT', '请选择是否跳过动画');
      const field = skip ? 'wish_set_skip_anim' : 'wish_set_settle_shown';
      const data = skip ? { skip_anim: safeInput.value } : { settle_shown: true };
      const reply = await sendSnowVillageOperate(num64(live.wishNode.head.activity_id), skip ? 108 : 109, field, data, deps);
      if (!reply[field] && !reply.activity?.wish) return unknownResult(act);
      return { ok: true, action: act, message: skip ? '已同步游戏祈愿动画设置' : '已确认活动结算提示' };
    }

    if (act === 'wish') {
      if (!live.wishNode) fail('SNOW_VILLAGE_WISH_UNAVAILABLE', '当前未找到雪乡祈愿活动节点');
      if (!timing.inWishWindow) {
        fail('SNOW_VILLAGE_WISH_CLOSED', timing.phase === 'settling' ? '当前已进入兑换延期阶段，仅可兑换不可祈愿' : '雪乡祈愿不在活动开放时间内');
      }
      const count = Number(safeInput.count) === 10 ? 10 : Number(safeInput.count) === 1 ? 1 : 0;
      if (count !== 1 && count !== 10) {
        fail('SNOW_VILLAGE_INVALID_COUNT', '祈愿次数仅支持 1 次（单抽）或 10 次（十连）');
      }
      const needTickets = count === 10 ? TEN_WISH_COST : SINGLE_WISH_COST;
      const inventory = await readSnowVillageInventory(deps);
      if (!inventory.available) fail('SNOW_VILLAGE_BAG', '无法核实祈愿券数量，已停止祈愿');
      if (inventory.ticketCount < needTickets) {
        fail('SNOW_VILLAGE_INSUFFICIENT_TICKET', `祈愿券不足：需要 ${needTickets} 张，当前持有 ${inventory.ticketCount} 张`);
      }
      const staticCfg = loadStaticConfig();
      const dailyLimit = num64(list(staticCfg?.params)[0]?.daily_wish_limit) || DEFAULT_DAILY_WISH_LIMIT;
      const currentDaily = num64(live.wishNode?.wish?.daily_wish_count);
      if (currentDaily + count > dailyLimit) {
        fail('SNOW_VILLAGE_DAILY_LIMIT', `已超过每日祈愿上限（${currentDaily}/${dailyLimit}）`);
      }
      const wishActivityId = num64(live.wishNode.head?.activity_id) || SNOW_VILLAGE_WISH_ACTIVITY_ID;
      if (deps.autoWish && (!deps.getAutomation().snow_village_auto_wish || !live.wishNode.wish || wishActivityId !== SNOW_VILLAGE_WISH_ACTIVITY_ID)) {
        fail('SNOW_VILLAGE_AUTO_OFF', '未确认本期活动或自动祈愿已关闭');
      }
      if (deps.autoWish) wishUnconfirmed = true;
      const reply = await sendSnowVillageOperate(
        wishActivityId,
        CMD_WISH_DO,
        'wish_do',
        { count: toLong(count) },
        deps,
      );
      const rsp = reply?.wish_do;
      if (!rsp) {
        return { action: act, ok: false, outcome: 'unknown', command: CMD_WISH_DO, error: '祈愿回包缺少奖励明细，请刷新确认' };
      }
      if (deps.autoWish && !list(rsp.costs).length && !list(rsp.normal_rewards).length) return unknownResult(act);
      if (deps.autoWish) wishUnconfirmed = false;
      const normalRewards = list(rsp.normal_rewards).map(normalizeWishResultEntry);
      const specialRewards = list(rsp.special_rewards).map(normalizeWishResultEntry);
      const dropRewards = list(rsp.drop_rewards).map(normalizeItem).filter(Boolean);
      const costs = list(rsp.costs).map(normalizeItem).filter(Boolean);
      const allItems = [
        ...normalRewards.flatMap(r => r.items),
        ...specialRewards.flatMap(r => r.items),
        ...dropRewards,
      ];
      const summary = formatRewardSummary(allItems);
      const specialTag = specialRewards.length > 0 ? `（含 ${specialRewards.length} 次特殊祈愿！）` : '';
      log('活动', `雪乡围炉${count === 10 ? '十连' : '单抽'}祈愿成功${specialTag}: ${summary || '已结算'}`, {
        module: 'activity', event: 'snow_village_wish', action: act, command: CMD_WISH_DO, count,
      });
      return {
        action: act,
        ok: true,
        command: CMD_WISH_DO,
        count,
        normalRewards,
        specialRewards,
        dropRewards,
        costs,
        totalWishCount: num64(rsp.total_wish_count),
        dailyWishCount: num64(rsp.daily_wish_count),
        specialProgress: num64(rsp.special_progress),
        message: `${count === 10 ? '十连' : '单抽'}祈愿成功${specialTag}：${summary || '已结算'}`,
      };
    }

    if (act === 'getHistory') {
      if (!live.wishNode) fail('SNOW_VILLAGE_WISH_UNAVAILABLE', '当前未找到雪乡祈愿活动节点');
      const wishActivityId = num64(live.wishNode.head?.activity_id) || SNOW_VILLAGE_WISH_ACTIVITY_ID;
      const reply = await sendSnowVillageOperate(
        wishActivityId,
        CMD_WISH_GET_HISTORY,
        'wish_get_history',
        {},
        deps,
      );
      if (!reply?.wish_get_history) return unknownResult(act);
      const records = list(reply?.wish_get_history?.records).map(r => ({
        timestamp: num64(r.timestamp),
        source: num64(r.results?.source),
        goodsId: num64(r.results?.goods_id),
        isNew: r.results?.is_new === true,
        items: list(r.results?.items).map(normalizeItem).filter(Boolean),
      }));
      // SkinLotteryControl.reqHistory 同时请求祈愿和商店，按发生时间合并。
      let exchangeSource = 'none';
      if (safeInput.includeExchanges === true && canReadShop(live, timing, nowSec)) {
        const exchange = await getExchanges(live, deps);
        exchangeSource = exchange.remote ? 'official' : 'session';
        for (const entry of exchange.records) {
          records.push({ timestamp: entry.timestamp, source: 3, goodsId: entry.goodsId || 0,
            isNew: false, items: entry.awards, local: !exchange.remote, name: entry.name });
        }
      }
      records.sort((a, b) => b.timestamp - a.timestamp);
      return {
        action: act,
        ok: true,
        command: CMD_WISH_GET_HISTORY,
        records,
        exchangeSource,
        message: `已获取 ${records.length} 条活动记录`,
      };
    }

    if (act === 'shopBuy') {
      if (!live.shopNode) fail('SNOW_VILLAGE_SHOP_UNAVAILABLE', '当前未找到雪乡兑换商店节点');
      if (!timing.inExchangeWindow) fail('SNOW_VILLAGE_ENDED', '雪乡围炉活动及兑换延期已结束');
      const goodsId = inputPositiveInt(safeInput.goodsId);
      const count = safeInput.count == null ? 1 : inputPositiveInt(safeInput.count, 1000);
      if (!Number.isInteger(goodsId) || !Number.isInteger(count)) {
        fail('SNOW_VILLAGE_INVALID_GOODS', '商品 ID 或兑换数量无效');
      }
      const inventory = await readSnowVillageInventory(deps);
      const shopGoods = normalizeShopGoods(live.shopNode.shop, inventory);
      const target = shopGoods.find(g => g.id === goodsId);
      if (!target) fail('SNOW_VILLAGE_GOODS_NOT_FOUND', `兑换商店未找到商品 #${goodsId}`);
      if (target.isTicketGoods && !timing.inWishWindow) fail('SNOW_VILLAGE_CLOSED', '延期期间不能购券');
      if (!target.costs.length) fail('SNOW_VILLAGE_PRICE_UNKNOWN', '未取得有效商品价格，暂不能购买');
      if (!target.isTicketGoods && count > 99) fail('SNOW_VILLAGE_COUNT', '超过单次购买上限');
      if (target.blockedByOwnership) fail('SNOW_VILLAGE_ALREADY_OWNED', `已拥有「${target.name}」，无法重复兑换`);
      if (target.soldOut || (target.purchaseLimit > 0 && count > target.remaining)) {
        fail('SNOW_VILLAGE_LIMIT_REACHED', `「${target.name}」剩余可兑换数量不足`);
      }
      if (count > target.maxCount) fail('SNOW_VILLAGE_COUNT', '超过本商品单次可购买数量');
      if (safeInput.costs && JSON.stringify(safeInput.costs) !== JSON.stringify(target.costs.map(c => [c.itemId, c.count]))) {
        fail('SNOW_VILLAGE_PRICE_CHANGE', '商品价格已变化，请刷新后重新确认');
      }
      for (const cost of target.costs) {
        const totalNeed = cost.count * count;
        const ownedCurrency = num64(inventory.balances?.[cost.itemId]);
        if (ownedCurrency < totalNeed) {
          fail('SNOW_VILLAGE_INSUFFICIENT_CURRENCY', `${cost.name}不足：需要 ${totalNeed}，当前持有 ${ownedCurrency}`);
        }
      }
      const shopActivityId = num64(live.shopNode.head?.activity_id) || SNOW_VILLAGE_SHOP_ACTIVITY_ID;
      const reply = await sendSnowVillageOperate(
        shopActivityId,
        CMD_SHOP_BUY,
        'shop_buy',
        { goods_id: toLong(goodsId), count: toLong(count) },
        deps,
      );
      const rsp = reply?.shop_buy;
      if (!rsp) return unknownResult(act);
      const awards = list(rsp?.awards).map(normalizeItem).filter(Boolean);
      const costs = list(rsp?.costs).map(normalizeItem).filter(Boolean);
      const summary = formatRewardSummary(awards);
      exchangeHistory.unshift({ shopActivityId, timestamp: nowSec, goodsId, count, name: target.name, awards, costs });
      if (exchangeHistory.length > 100) exchangeHistory.pop();
      log('活动', `雪乡围炉兑换「${target.name}」×${count}成功: ${summary || '已到账'}`, {
        module: 'activity', event: 'snow_village_shop_buy', action: act, command: CMD_SHOP_BUY, goodsId, count,
      });
      return {
        action: act,
        ok: true,
        command: CMD_SHOP_BUY,
        goodsId,
        count,
        awards,
        costs,
        message: `兑换成功：${summary || `${target.name}×${count}`}`,
      };
    }

    if (act === 'claimMilestones') {
      if (!live.shareNode) fail('SNOW_VILLAGE_SHARE_UNAVAILABLE', '当前未找到有福同享活动节点');
      const shareActivityId = num64(live.shareNode.head?.activity_id) || SNOW_VILLAGE_SHARE_ACTIVITY_ID;
      if (deps.autoMilestones && (deps.getAutomation().snow_village_auto_claim_milestones === false
        || !normalizeShareReward(live.shareNode.share_reward, live.shareNode.head).hasClaimableMilestone)) {
        return { ok: true, skipped: true, claimed: false, reason: 'changed' };
      }
      const reply = await sendSnowVillageOperate(
        shareActivityId,
        CMD_SHARE_CLAIM_MILESTONES,
        'share_reward_claim_milestones',
        {},
        deps,
      );
      if (!reply?.share_reward_claim_milestones) return unknownResult(act);
      const rewards = list(reply?.share_reward_claim_milestones?.rewards).map(normalizeItem).filter(Boolean);
      const summary = formatRewardSummary(rewards);
      log('活动', `雪乡有福同享领取福气里程碑成功: ${summary || '已领取'}`, {
        module: 'activity', event: 'snow_village_claim_milestones', action: act, command: CMD_SHARE_CLAIM_MILESTONES,
      });
      return {
        action: act,
        ok: true,
        command: CMD_SHARE_CLAIM_MILESTONES,
        rewards,
        message: summary ? `领取福气奖励成功：${summary}` : '暂无新的可领取福气里程碑奖励',
      };
    }

    if (act === 'getShareLogs') {
      if (!live.shareNode) fail('SNOW_VILLAGE_SHARE_UNAVAILABLE', '当前未找到有福同享活动节点');
      const tab = Number(safeInput.tab) === 0 ? 0 : 1;
      const shareActivityId = num64(live.shareNode.head?.activity_id) || SNOW_VILLAGE_SHARE_ACTIVITY_ID;
      const reply = await sendSnowVillageOperate(
        shareActivityId,
        CMD_SHARE_GET_LOGS,
        'share_reward_get_logs',
        { page: -1, page_size: 100, tab },
        deps,
      );
      if (!reply?.share_reward_get_logs) return unknownResult(act);
      const logs = list(reply?.share_reward_get_logs?.logs).map(entry => ({
        seq: num64(entry.seq),
        kind: num64(entry.kind),
        actorName: trimTo(entry.actor?.name, 40) || `玩家#${num64(entry.actor?.gid)}`,
        actorGid: num64(entry.actor?.gid),
        actorLevel: num64(entry.actor?.level),
        score: num64(entry.score),
        createdAt: num64(entry.created_at),
        rewards: list(entry.rewards).map(normalizeItem).filter(Boolean),
      }));
      return {
        action: act,
        ok: true,
        command: CMD_SHARE_GET_LOGS,
        total: num64(reply?.share_reward_get_logs?.total) || logs.length,
        logs,
        message: `已获取 ${logs.length} 条有福同享记录`,
      };
    }

    fail('SNOW_VILLAGE_INVALID_ACTION', `未支持的操作: ${act}`);
  } finally {
    if (inFlightLease === lease) inFlightLease = null;
  }
}

function getTodayKey(nowMs) {
  const d = new Date(nowMs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * 日常零消耗自动巡检：仅自动领取有福同享已达标的福气值里程碑奖励（绝不消耗祈愿券/钻石/星尘）。
 */
async function performDailySnowVillageAutoClaim(force = false, customDeps = {}, snapshot = null) {
  const deps = mergeDeps(customDeps);
  const enabled = deps.getAutomation?.()?.snow_village_auto_claim_milestones !== false;
  if (!enabled) {
    return { skipped: true, reason: 'disabled' };
  }
  const now = deps.nowMs();
  if (!force && now < DEFAULT_BEGIN_TIME * 1000 && !snapshot) {
    return { skipped: true, reason: 'upcoming' };
  }
  if (!force && now - dailyAutoState.lastCheckAt < DAILY_CHECK_COOLDOWN_MS) {
    return { skipped: true, reason: 'cooldown' };
  }
  if (!deps.isConnected()) {
    return { skipped: true, reason: 'disconnected' };
  }
  dailyAutoState.lastCheckAt = now;
  try {
    const live = snapshot || await fetchSnowVillageLiveGroups(deps);
    if (!live.found || !live.shareNode || !computeTiming(live.wishNode?.head || live.rootHead, Math.floor(now / 1000)).inWishWindow) {
      return { skipped: true, reason: 'not_found' };
    }
    if (!isShareOpen(live.shareNode.head, Math.floor(now / 1000))) return { skipped: true, reason: 'closed' };
    const share = normalizeShareReward(live.shareNode.share_reward, live.shareNode.head);
    if (!share.hasClaimableMilestone) {
      return { ok: true, claimed: false };
    }
    const res = await operateSnowVillage('claimMilestones', {}, { ...deps, autoMilestones: true });
    if (!res.ok || res.skipped || !res.rewards?.length) return { ...res, claimed: false };
    dailyAutoState.doneDate = getTodayKey(now);
    dailyAutoState.lastClaimAt = now;
    dailyAutoState.lastClaimSummary = res.message || '';
    return { ok: true, claimed: true, message: res.message };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

let nextAutomationCheck = 0;
let automationRunning = false;
let wishUnconfirmed = false;
let ticketClaimDay = '';
let preferRareUntil = 0;

function rarePlantingActive() {
  return Date.now() < preferRareUntil;
}

// 仅对当前账号的实际在线活动生效。短期缓存失效后自动恢复用户原有选种策略。
async function runSnowVillageAutomation(customDeps = {}) {
  const deps = mergeDeps(customDeps);
  const options = deps.getAutomation() || {};
  const now = deps.nowMs();
  if (!options.snow_village_prefer_rare) preferRareUntil = 0;
  if (automationRunning || inFlightLease || !deps.isConnected()) return;
  // 福气值会随好友领取不断增加。当天已领过一档，或账号在开服前已上线，也要检查后面的档位。
  const checkMilestones = options.snow_village_auto_claim_milestones === true
    && now >= DEFAULT_BEGIN_TIME * 1000 && now < DEFAULT_END_TIME * 1000
    && now - dailyAutoState.lastCheckAt >= DAILY_CHECK_COOLDOWN_MS;
  const checkExtras = now >= nextAutomationCheck && (options.snow_village_auto_wish
    || options.snow_village_auto_ticket || options.snow_village_prefer_rare);
  if (!checkExtras && !checkMilestones) return;
  const connection = deps.getWs?.();
  automationRunning = true;
  if (checkExtras) nextAutomationCheck = now + DAILY_CHECK_COOLDOWN_MS;
  const messages = [];
  try {
    if (!checkExtras) {
      await performDailySnowVillageAutoClaim(false, deps);
      return;
    }
    const live = await fetchSnowVillageLiveGroups(deps);
    if (connection && connection !== deps.getWs()) return;
    if (checkMilestones) await performDailySnowVillageAutoClaim(false, deps, live);
    const timing = computeTiming(live.wishNode?.head || live.rootHead, Math.floor(now / 1000));
    if ((connection && connection !== deps.getWs()) || !live.wishNode?.wish || !timing.inWishWindow
      || num64(live.wishNode.head?.activity_id) !== SNOW_VILLAGE_WISH_ACTIVITY_ID) {
      preferRareUntil = 0;
      automationStatus = '等待雪乡祈愿活动开放';
      return;
    }
    if (deps.getAutomation().snow_village_prefer_rare) {
      preferRareUntil = Math.min(timing.settleStartTime * 1000, timing.endTime * 1000, nextAutomationCheck + 120000);
      messages.push('优先种植四品及以上作物');
    }
    if (options.snow_village_auto_ticket && ticketClaimDay !== getTodayKey(now)) {
      try {
        const offer = await getTicketOffer(deps);
        if (connection && connection !== deps.getWs()) return;
        if (offer?.canClaim && deps.getAutomation().snow_village_auto_ticket && ticketClaimDay !== getTodayKey(now)) {
          const res = await operateSnowVillage('claimTicket', { id: offer.id }, { ...deps, autoTicket: true });
          messages.push(res.message || res.error);
        } else messages.push('等待商城免费助力券');
      } catch (err) {
        messages.push('未领取助力券：' + err.message);
      }
    }
    if (options.snow_village_auto_wish && !wishUnconfirmed) {
      const inventory = await readSnowVillageInventory(deps);
      const limit = num64(loadStaticConfig()?.params?.[0]?.daily_wish_limit) || DEFAULT_DAILY_WISH_LIMIT;
      const remaining = limit - num64(live.wishNode.wish.daily_wish_count);
      const draws = Math.min(remaining, Math.floor(inventory.ticketCount / SINGLE_WISH_COST));
      if (connection && connection !== deps.getWs()) return;
      if (inventory.available && draws >= 1 && deps.getAutomation().snow_village_auto_wish) {
        // 每轮最多一笔。发出前再次检查开关、背包和日上限；结果不确定时暂停。
        const result = await operateSnowVillage('wish', { count: draws >= 10 ? 10 : 1 }, { ...deps, autoWish: true });
        if (result.ok) messages.push(result.message);
      } else messages.push(remaining <= 0 ? '已达每日祈愿上限' : '等待足够的祈愿券');
    }
    if (wishUnconfirmed) messages.push('上次祈愿未确认，核对记录后请关闭再开启自动祈愿');
    automationStatus = messages.join(' · ');
  } catch (err) {
    automationStatus = '本轮暂停：' + err.message;
  } finally {
    automationRunning = false;
  }
}

function snowVillageOptionsChanged(options) {
  nextAutomationCheck = 0;
  if (!options?.snow_village_prefer_rare) preferRareUntil = 0;
  if (!options?.snow_village_auto_wish) wishUnconfirmed = false;
  automationStatus = '';
}

function getSnowVillageDailyState() {
  return { ...dailyAutoState };
}

function resetSnowVillageStateForTest() {
  inFlightLease = null;
  snowVillageOptionsChanged({});
  ticketClaimDay = '';
  exchangeHistory.length = 0;
  automationStatus = '';
  dailyAutoState.doneDate = '';
  dailyAutoState.lastCheckAt = 0;
  dailyAutoState.lastClaimAt = 0;
  dailyAutoState.lastClaimSummary = '';
}

module.exports = {
  SNOW_VILLAGE_ROOT_ACTIVITY_ID,
  SNOW_VILLAGE_WISH_ACTIVITY_ID,
  SNOW_VILLAGE_SHOP_ACTIVITY_ID,
  SNOW_VILLAGE_SHARE_ACTIVITY_ID,
  SNOW_VILLAGE_DROP_ACTIVITY_ID,
  SNOW_VILLAGE_KNOWN_ACTIVITY_IDS,
  CLIENT_ID_DROP,
  CLIENT_ID_WISH,
  CLIENT_ID_SHOP,
  CLIENT_ID_SHARE,
  ITEM_STARDUST_ID,
  ITEM_WISH_TICKET_ID,
  ITEM_WISH_LIMITED_TICKET_ID,
  ITEM_WISH_DISCOUNT_TICKET_ID,
  ITEM_SHARE_GIFT_ID,
  ITEM_SNOW_SEED_PACK_ID,
  ITEM_CATALYST_RARE_ID,
  SNOW_MUTANT_EFFECT_ID,
  MANUAL_ACTIONS,
  decodeSnowVillageList,
  decodeSnowVillageGroup,
  extractSnowVillageNodesFromGroups,
  isSnowMutationEligiblePlant,
  buildFarmMutationCheck,
  getSnowVillageActivity,
  operateSnowVillage,
  performDailySnowVillageAutoClaim,
  getSnowVillageDailyState,
  runSnowVillageAutomation,
  snowVillageOptionsChanged,
  rarePlantingActive,
  resetSnowVillageStateForTest,
};
