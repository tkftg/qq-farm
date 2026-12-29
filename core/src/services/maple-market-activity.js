/**
 * 以薯换福（MapleMarket，2026111707 族）读加写与面板手动操作服务
 *
 * 协议证据来自本机 QQ 小游戏客户端展开源码（1112386029_3_9ce565142522183a3c24f5ae0a6b35b5/game.js）
 * 及 MapleMarket* 配置表与线上 ActivityService.List/GetGroup 实测：
 * - 根活动：2026111707（type=1）
 * - 主玩法子节点：2026111708（type=26，YiShuHuanFuMainUI，ActivityNode field 130）
 * - 辅助子节点：2026111709（type=6，ActivityNode field 117）
 * - Operate 命令字：
 *   91 = 领取今日红薯种子（claim_seed，field 191）
 *   92 = 查询铺子信息（get_stall，field 192）
 *   93 = 卖出蜜薯（sell，field 193）
 *   95 = 查询交易/分红记录（get_records，field 195）
 *   96 = 兑换商店购买（exchange，field 196）
 *   97 = 查询兑换商店状态（get_shop，field 197）
 *   98 = 分享暴击价格（share_boost，field 198）
 *   99 = 领取待领分红/结算奖励（仅传 { id, cmd: 99 }，不附带请求体，回包 field 199）
 */

const { sendMsgAsync, getWs, getUserState, isConnected } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum, toLong, log } = require('../utils/utils');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const CONFIG = require('../gameConfig/MapleMarketActivity.json');

const MAPLE_MARKET_ROOT_ACTIVITY_ID = toNum(CONFIG.rootActivityId) || 2026111707;
const MAPLE_MARKET_MAIN_ACTIVITY_ID = toNum(CONFIG.activityId) || 2026111708;
const MAPLE_MARKET_SUB_ACTIVITY_ID = toNum(CONFIG.subActivityId) || 2026111709;

const CROP_ITEM_ID = toNum(CONFIG.cropItemId) || 1032; // 蜜薯
const SEED_ITEM_ID = toNum(CONFIG.seedItemId) || 20307; // 红薯种子
const COIN_ITEM_ID = toNum(CONFIG.coinItemId) || 1033; // 福气币

const OPERATIONS = {
  claimSeed: [MAPLE_MARKET_MAIN_ACTIVITY_ID, 91, 'claim_seed'],
  queryStall: [MAPLE_MARKET_MAIN_ACTIVITY_ID, 92, 'get_stall'],
  sell: [MAPLE_MARKET_MAIN_ACTIVITY_ID, 93, 'sell'],
  queryRecords: [MAPLE_MARKET_MAIN_ACTIVITY_ID, 95, 'get_records'],
  exchange: [MAPLE_MARKET_MAIN_ACTIVITY_ID, 96, 'exchange'],
  queryShop: [MAPLE_MARKET_MAIN_ACTIVITY_ID, 97, 'get_shop'],
  shareBoost: [MAPLE_MARKET_MAIN_ACTIVITY_ID, 98, 'share_boost'],
  // 官方客户端发 cmd=99 时不设置 field 199 子消息，回包位于 OperateReply field 199 (claim_reward)
  claimReward: [MAPLE_MARKET_MAIN_ACTIVITY_ID, 99, 'claim_reward', { emptyBody: true }],
};

const QUERY_KINDS = {
  stall: 'queryStall',
  shop: 'queryShop',
  records: 'queryRecords',
};

const QUERY_PARAM_KEYS = {
  stall: ['targetGid'],
  shop: [],
  records: [],
};

const MANUAL_ACTIONS = new Set([
  'claimSeed',
  'shareBoost',
  'sell',
  'exchange',
  'claimReward',
]);

function businessError(code, message) {
  const err = new Error(message);
  err.code = code;
  err.business = true;
  return err;
}

function fail(code, message) {
  throw businessError(code, message);
}

function str64(value) {
  return String(value == null ? '' : value);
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

function inputPositiveGid(value) {
  const text = String(value == null ? '' : value).trim();
  if (!/^[1-9]\d{0,19}$/.test(text)) return '';
  return text;
}

function parseTips(payloadRaw) {
  if (!payloadRaw) return { title: '活动说明', lines: [] };
  let parsed = payloadRaw;
  if (typeof payloadRaw === 'string') {
    try {
      parsed = JSON.parse(payloadRaw);
    } catch {
      return { title: '活动说明', lines: [trimTo(payloadRaw, 1000)].filter(Boolean) };
    }
  }
  const title = trimTo(parsed?.tips?.title, 40) || '活动说明';
  const rawLines = Array.isArray(parsed?.tips?.txt) ? parsed.tips.txt : [];
  const lines = rawLines
    .filter(item => typeof item === 'string')
    .map(item => item.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 60);
  return { title, lines };
}

function resolvePriceTier(price, tiers = CONFIG.priceTiers) {
  const value = num64(price);
  if (value <= 0 || !Array.isArray(tiers) || tiers.length === 0) {
    return { tierId: 0, tierName: '未知' };
  }
  const sorted = [...tiers].sort((a, b) => num64(a.priceMin) - num64(b.priceMin));
  const exact = sorted.find(t => value >= num64(t.priceMin) && value <= num64(t.priceMax));
  if (exact) return { tierId: num64(exact.tierId), tierName: String(exact.tierName || '') };
  let fallback = sorted[0];
  for (const tier of sorted) {
    if (value >= num64(tier.priceMin)) fallback = tier;
  }
  return { tierId: num64(fallback.tierId), tierName: String(fallback.tierName || '') };
}

function parseListRootNode(reply) {
  const groups = list(reply?.groups);
  for (const node of groups) {
    const act = node?.activity || node;
    const id = num64(act?.id);
    const parentId = num64(act?.parent_id);
    if (id === MAPLE_MARKET_ROOT_ACTIVITY_ID && parentId === 0) {
      return {
        id,
        parentId,
        type: num64(act?.type),
        title: trimTo(act?.title, 60) || CONFIG.title || '以薯换福',
        startTime: num64(act?.start_time),
        endTime: num64(act?.end_time),
        visible: act?.visible === true,
        enabled: act?.enabled === true,
        status: num64(act?.status),
      };
    }
  }
  return null;
}

function decodeMapleMarketGroup(rawBody) {
  if (!rawBody || !types.MapleMarketGetGroupReply) return null;
  const reply = types.MapleMarketGetGroupReply.decode(
    Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody),
  );
  const group = reply?.group;
  if (!group || num64(group.head?.activity_id) !== MAPLE_MARKET_ROOT_ACTIVITY_ID) return null;
  const children = list(group.children);
  const mainNode = children.find(c => num64(c?.head?.activity_id) === MAPLE_MARKET_MAIN_ACTIVITY_ID) || null;
  const subNode = children.find(c => num64(c?.head?.activity_id) === MAPLE_MARKET_SUB_ACTIVITY_ID) || null;
  return {
    head: group.head,
    mainNode,
    subNode,
    body: mainNode?.maple_market || null,
  };
}

function normalizeMarketBody(body) {
  if (!body) return null;
  const basePrice = num64(body.base_price);
  const bonusPrice = num64(body.bonus_price);
  const finalPrice = basePrice + bonusPrice;
  const baseTier = resolvePriceTier(basePrice, CONFIG.priceTiers);
  const finalTier = resolvePriceTier(finalPrice, CONFIG.finalPriceTiers);
  return {
    dailyState: {
      seedClaimed: body.daily_state?.seed_claimed === true,
      sharedToday: body.daily_state?.shared_today === true,
    },
    shareBoost: {
      bonusPrice: num64(body.share_boost?.bonus_price),
      boosted: body.share_boost?.boosted === true,
    },
    coinBalance: num64(body.coin_balance),
    hasPendingRedDot: body.red_dot?.has_pending_reward === true,
    basePrice,
    bonusPrice,
    finalPrice,
    basePriceTier: baseTier,
    finalPriceTier: finalTier,
    dailyQuotaOrExtra: num64(body.daily_quota_or_extra),
    yesterdaySettledCoin: num64(body.yesterday_settled_coin),
    pendingCommissionCoin: num64(body.pending_commission_coin),
    pendingCommissionGold: num64(body.pending_commission_gold),
    pendingRewardCount: num64(body.pending_reward_count),
    hasPendingReward:
      num64(body.pending_reward_count) > 0
      || num64(body.pending_commission_coin) > 0
      || num64(body.pending_commission_gold) > 0,
  };
}

function normalizeStallDto(rsp) {
  if (!rsp || !rsp.stall) return null;
  const stall = rsp.stall;
  const basePrice = num64(stall.base_price);
  const bonusPrice = num64(stall.bonus_price);
  const finalPrice = basePrice + bonusPrice;
  const owner = stall.owner || null;
  return {
    isSelf: rsp.is_self === true,
    basePrice,
    bonusPrice,
    finalPrice,
    basePriceTier: resolvePriceTier(basePrice, CONFIG.priceTiers),
    finalPriceTier: resolvePriceTier(finalPrice, CONFIG.finalPriceTiers),
    remainQuota: num64(stall.remain_quota),
    owner: owner ? {
      gid: str64(owner.gid),
      name: trimTo(owner.name, 40) || `GID ${str64(owner.gid)}`,
      avatar: trimTo(owner.avatar, 300),
      level: num64(owner.level),
    } : null,
  };
}

function normalizeRecordsDto(rsp) {
  return list(rsp?.records).filter(Boolean).slice(0, 80).map(rec => ({
    sellerGid: str64(rec.seller_gid),
    sellerName: trimTo(rec.seller_name, 40) || `GID ${str64(rec.seller_gid)}`,
    sellerAvatar: trimTo(rec.seller_avatar, 300),
    sellTime: num64(rec.sell_time),
    sellCount: num64(rec.sell_count),
    unitPrice: num64(rec.unit_price),
    earnedCoin: num64(rec.earned_coin),
    commissionCoin: num64(rec.commission_coin),
  }));
}

function mergeShopGoods(remoteShopRsp, coinBalanceFallback = 0) {
  const remoteGoods = list(remoteShopRsp?.goods).filter(Boolean);
  const remoteById = new Map(remoteGoods.map(item => [num64(item.goods_id), item]));
  const synced = remoteShopRsp != null;
  const coinBalance = synced ? num64(remoteShopRsp.coin_balance) : num64(coinBalanceFallback);

  const items = list(CONFIG.goods).map((cfg) => {
    const goodsId = num64(cfg.goodsId);
    const live = remoteById.get(goodsId) || null;
    const price = live && num64(live.price) > 0 ? num64(live.price) : num64(cfg.price);
    const restrictionType = live ? num64(live.restriction_type) : num64(cfg.restrictionType);
    const restrictionTimes = live && num64(live.restriction_times) > 0
      ? num64(live.restriction_times)
      : num64(cfg.restrictionTimes);
    const dailyBought = live ? num64(live.daily_bought) : 0;
    const totalBought = live ? num64(live.total_bought) : 0;
    // restriction_type: 1=每日限购, 2=总限购（与客户端 MapleMarketGoodsPanel 口径一致）
    const usedCount = restrictionType === 1 ? dailyBought : totalBought;
    const remainingLimit = synced
      ? (restrictionTimes > 0 ? Math.max(0, restrictionTimes - usedCount) : null)
      : null;
    const affordableCount = price > 0 ? Math.floor(Math.max(0, coinBalance) / price) : 0;
    let maxExchangeCount = 0;
    let blockReason = '';
    if (!synced) {
      maxExchangeCount = 0;
      blockReason = '商店状态尚未同步，请点击刷新商店';
    } else {
      const cap = remainingLimit == null ? affordableCount : Math.min(remainingLimit, affordableCount);
      maxExchangeCount = Math.max(0, cap);
      if (remainingLimit === 0) {
        blockReason = restrictionType === 1 ? '今日已达兑换上限' : '已达总兑换上限';
      } else if (affordableCount <= 0) {
        blockReason = '福气币不足';
      } else if (live && live.can_exchange === false && maxExchangeCount > 0) {
        maxExchangeCount = 0;
        blockReason = '暂不满足兑换条件';
      }
    }
    const itemId = num64(cfg.itemId);
    const meta = getItemById(itemId);
    return {
      goodsId,
      name: trimTo(cfg.name || meta?.name, 40) || `商品 #${goodsId}`,
      itemId,
      itemName: trimTo(meta?.name || cfg.name, 40) || `物品 #${itemId}`,
      itemCount: num64(cfg.itemCount) || 1,
      image: getItemImageById(itemId) || '',
      price,
      currencyId: COIN_ITEM_ID,
      currencyName: '福气币',
      restrictionType,
      restrictionTimes,
      dailyBought,
      totalBought,
      usedCount,
      remainingLimit,
      affordableCount,
      maxExchangeCount,
      canExchange: synced && maxExchangeCount > 0 && live?.can_exchange !== false,
      blockReason,
    };
  });

  return {
    synced,
    coinBalance,
    items,
  };
}

function timingOf(rootNode, now) {
  const startTime = num64(rootNode?.startTime);
  const endTime = num64(rootNode?.endTime);
  let phase = 'open';
  if (endTime > 0 && now >= endTime) phase = 'ended';
  else if (startTime > 0 && now < startTime) phase = 'beforeStart';
  return { startTime, endTime, phase };
}

function assertTimingOpen(timing) {
  if (timing.phase === 'ended') {
    fail('SEASON_WISH_MAPLE_MARKET_ENDED', '以薯换福已过最终截止时间，停止该操作');
  }
  if (timing.phase === 'beforeStart') {
    fail('SEASON_WISH_MAPLE_MARKET_UNAVAILABLE', '以薯换福尚未开始，暂不可用');
  }
}

function defaultDeps() {
  const warehouse = require('./warehouse');
  const store = require('../models/store');
  return {
    sendMsgAsync,
    getWs,
    getUserState,
    isConnected,
    getBag: warehouse.getBag,
    getBagItems: warehouse.getBagItems,
    getAutomation: () => store.getAutomation(),
    now: Date.now,
  };
}

let inFlightLease = null;

function acquireLease() {
  if (inFlightLease) return null;
  inFlightLease = Symbol('maple-market');
  return inFlightLease;
}

function releaseLease(token) {
  if (token && inFlightLease === token) inFlightLease = null;
}

function assertConnectionStable(deps, initialWs) {
  const ready = typeof deps.isConnected === 'function' ? deps.isConnected() : true;
  if (!ready) {
    fail('SEASON_WISH_MAPLE_MARKET_UNAVAILABLE', '账号未就绪或连接已断开，请稍后重试');
  }
  if (typeof deps.getWs === 'function' && initialWs !== undefined && deps.getWs() !== initialWs) {
    fail('SEASON_WISH_MAPLE_MARKET_UNAVAILABLE', '连接状态已变化，请重新发起');
  }
}

async function fetchListRoot(deps) {
  const req = types.ActivityListRequest.encode(types.ActivityListRequest.create({ game_scene_id: 1 })).finish();
  const { body } = await deps.sendMsgAsync('gamepb.activitypb.ActivityService', 'List', req);
  const reply = require('./activity-scenes').filterActivityList(types.ActivityListReply.decode(body));
  const root = parseListRootNode(reply);
  if (!root) {
    // 保留固定短语「未由当前 ActivityService.List 下发」供路由识别下架状态
    fail('SEASON_WISH_MAPLE_MARKET_UNAVAILABLE', '以薯换福未由当前 ActivityService.List 下发');
  }
  return root;
}

async function fetchMapleMarketGroup(deps) {
  const req = types.ActivityGetGroupRequest.encode(
    types.ActivityGetGroupRequest.create({
      id: MAPLE_MARKET_ROOT_ACTIVITY_ID,
      uid: '',
    }),
  ).finish();
  const { body } = await deps.sendMsgAsync('gamepb.activitypb.ActivityService', 'GetGroup', req);
  const decoded = decodeMapleMarketGroup(body);
  if (!decoded) {
    fail('SEASON_WISH_MAPLE_MARKET_UNAVAILABLE', '服务端未返回以薯换福活动数据');
  }
  return decoded;
}

async function sendMapleMarketOperate(operation, params, deps) {
  const [targetId, cmd, selector, opts] = operation;
  const payload = { id: toLong(targetId), cmd };
  if (selector && !opts?.emptyBody) {
    payload[selector] = params || {};
  }
  const req = types.MapleMarketOperateRequest.encode(
    types.MapleMarketOperateRequest.create(payload),
  ).finish();
  const { body } = await deps.sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', req);
  const reply = types.MapleMarketOperateReply.decode(body);
  if (num64(reply.id) !== targetId || num64(reply.cmd) !== cmd) {
    const err = new Error('以薯换福活动响应不匹配，请刷新核对结果');
    err.code = 'SEASON_WISH_MAPLE_MARKET_REPLY_MISMATCH';
    throw err;
  }
  return reply;
}

async function readBagSnapshot(deps) {
  const counts = new Map();
  if (typeof deps.getBag !== 'function' || typeof deps.getBagItems !== 'function') {
    return { available: false, counts };
  }
  try {
    const bag = await deps.getBag();
    for (const item of deps.getBagItems(bag) || []) {
      const id = num64(item?.id);
      if (id <= 0) continue;
      counts.set(id, (counts.get(id) || 0) + num64(item?.count));
    }
    return { available: true, counts };
  } catch {
    return { available: false, counts };
  }
}

function summarizeSnapshot({ root, decoded, bag, shopRsp, selfStallRsp, selfGid }) {
  const market = normalizeMarketBody(decoded.body);
  const mainHead = decoded.mainNode?.head || decoded.head;
  const tips = parseTips(mainHead?.payload);
  const coinBalance = shopRsp ? num64(shopRsp.coin_balance) : (market?.coinBalance ?? (bag.counts.get(COIN_ITEM_ID) || 0));
  const exchangeShop = mergeShopGoods(shopRsp, coinBalance);
  const selfStall = selfStallRsp ? normalizeStallDto(selfStallRsp) : null;

  return {
    activityId: MAPLE_MARKET_ROOT_ACTIVITY_ID,
    mainActivityId: MAPLE_MARKET_MAIN_ACTIVITY_ID,
    subActivityId: MAPLE_MARKET_SUB_ACTIVITY_ID,
    title: root.title || CONFIG.title || '以薯换福',
    timing: timingOf(root, Math.floor(Date.now() / 1000)),
    selfGid: str64(selfGid),
    market: market ? { ...market, coinBalance } : null,
    selfStall,
    inventory: {
      available: bag.available,
      seedItemId: SEED_ITEM_ID,
      seedName: getItemById(SEED_ITEM_ID)?.name || '红薯种子',
      seedImage: getItemImageById(SEED_ITEM_ID) || '',
      seedCount: bag.counts.get(SEED_ITEM_ID) || 0,
      cropItemId: CROP_ITEM_ID,
      cropName: getItemById(CROP_ITEM_ID)?.name || '蜜薯',
      cropImage: getItemImageById(CROP_ITEM_ID) || '',
      sweetPotatoCount: bag.counts.get(CROP_ITEM_ID) || 0,
      coinItemId: COIN_ITEM_ID,
      coinName: getItemById(COIN_ITEM_ID)?.name || '福气币',
      coinBalance,
    },
    exchangeShop,
    priceTiers: CONFIG.priceTiers,
    finalPriceTiers: CONFIG.finalPriceTiers,
    rulesTitle: tips.title,
    rules: tips.lines,
    config: {
      baseSeedCount: num64(CONFIG.baseSeedCount) || 28,
      shareRewardCount: num64(CONFIG.shareRewardCount) || 4,
      ownerCommissionRateBp: num64(CONFIG.ownerCommissionRateBp) || 200,
    },
  };
}

async function getMapleMarketActivity(customDeps = {}) {
  const deps = { ...defaultDeps(), ...customDeps };
  const initialWs = typeof deps.getWs === 'function' ? deps.getWs() : undefined;
  assertConnectionStable(deps, initialWs);

  const nowSec = () => Math.floor((typeof deps.now === 'function' ? deps.now() : Date.now()) / 1000);
  const root = await fetchListRoot(deps);
  assertConnectionStable(deps, initialWs);
  const timing = timingOf(root, nowSec());
  assertTimingOpen(timing);

  const decoded = await fetchMapleMarketGroup(deps);
  assertConnectionStable(deps, initialWs);
  const bag = await readBagSnapshot(deps);
  const state = typeof deps.getUserState === 'function' ? deps.getUserState() : {};
  const selfGid = str64(state?.gid);

  let shopRsp = null;
  try {
    const reply = await sendMapleMarketOperate(OPERATIONS.queryShop, {}, deps);
    shopRsp = reply.get_shop || null;
  } catch {
    shopRsp = null;
  }

  let selfStallRsp = null;
  if (inputPositiveGid(selfGid)) {
    try {
      const reply = await sendMapleMarketOperate(
        OPERATIONS.queryStall,
        { target_gid: toLong(selfGid) },
        deps,
      );
      selfStallRsp = reply.get_stall || null;
    } catch {
      selfStallRsp = null;
    }
  }

  const snapshot = summarizeSnapshot({
    root,
    decoded,
    bag,
    shopRsp,
    selfStallRsp,
    selfGid,
  });
  snapshot.timing = timing;

  log('活动', '以薯换福只读状态刷新', {
    module: 'activity',
    event: 'maple_market_activity_read',
    activityId: MAPLE_MARKET_ROOT_ACTIVITY_ID,
    coinBalance: snapshot.inventory.coinBalance,
    sweetPotatoCount: snapshot.inventory.sweetPotatoCount,
  });

  return snapshot;
}

async function queryMapleMarketActivity(kind, params = {}, customDeps = {}) {
  if (!Object.prototype.hasOwnProperty.call(QUERY_KINDS, kind)) {
    fail('SEASON_WISH_MAPLE_MARKET_INVALID_INPUT', `不支持的以薯换福查询类型: ${kind || '(空)'}`);
  }
  const safeParams = params && typeof params === 'object' ? params : {};
  const allowedKeys = QUERY_PARAM_KEYS[kind] || [];
  for (const key of Object.keys(safeParams)) {
    if (!allowedKeys.includes(key)) {
      fail('SEASON_WISH_MAPLE_MARKET_INVALID_INPUT', `查询参数不支持: ${key}`);
    }
  }

  const lease = acquireLease();
  if (!lease) {
    fail('SEASON_WISH_MAPLE_MARKET_BUSY', '以薯换福查询或操作正在进行中，请稍后重试');
  }

  const deps = { ...defaultDeps(), ...customDeps };
  const initialWs = typeof deps.getWs === 'function' ? deps.getWs() : undefined;
  const nowSec = () => Math.floor((typeof deps.now === 'function' ? deps.now() : Date.now()) / 1000);

  try {
    assertConnectionStable(deps, initialWs);
    const root = await fetchListRoot(deps);
    assertConnectionStable(deps, initialWs);
    assertTimingOpen(timingOf(root, nowSec()));

    if (kind === 'stall') {
      const state = typeof deps.getUserState === 'function' ? deps.getUserState() : {};
      const rawGid = safeParams.targetGid != null && String(safeParams.targetGid).trim() !== ''
        ? safeParams.targetGid
        : state?.gid;
      const gid = inputPositiveGid(rawGid);
      if (!gid) {
        fail('SEASON_WISH_MAPLE_MARKET_INVALID_INPUT', '请输入有效的好友 GID');
      }
      const reply = await sendMapleMarketOperate(
        OPERATIONS.queryStall,
        { target_gid: toLong(gid) },
        deps,
      );
      const stall = normalizeStallDto(reply.get_stall);
      if (!stall) {
        const err = new Error('服务端未返回铺子详情');
        err.code = 'SEASON_WISH_MAPLE_MARKET_REPLY_MISMATCH';
        throw err;
      }
      return { kind, data: stall };
    }

    if (kind === 'shop') {
      const reply = await sendMapleMarketOperate(OPERATIONS.queryShop, {}, deps);
      if (!reply.get_shop) {
        const err = new Error('服务端未返回商店商品详情');
        err.code = 'SEASON_WISH_MAPLE_MARKET_REPLY_MISMATCH';
        throw err;
      }
      return { kind, data: mergeShopGoods(reply.get_shop, reply.get_shop.coin_balance) };
    }

    const reply = await sendMapleMarketOperate(OPERATIONS.queryRecords, {}, deps);
    if (!reply.get_records) {
      const err = new Error('服务端未返回交易分红记录');
      err.code = 'SEASON_WISH_MAPLE_MARKET_REPLY_MISMATCH';
      throw err;
    }
    return { kind, data: { records: normalizeRecordsDto(reply.get_records) } };
  } finally {
    releaseLease(lease);
  }
}

async function operateMapleMarket(action, input = {}, customDeps = {}) {
  if (!MANUAL_ACTIONS.has(action)) {
    fail('SEASON_WISH_MAPLE_MARKET_INVALID_INPUT', `不支持的操作: ${action || '(空)'}`);
  }
  const safeInput = input && typeof input === 'object' ? input : {};
  const lease = acquireLease();
  if (!lease) {
    fail('SEASON_WISH_MAPLE_MARKET_BUSY', '以薯换福查询或操作正在进行中，请稍后重试');
  }

  const deps = { ...defaultDeps(), ...customDeps };
  const initialWs = typeof deps.getWs === 'function' ? deps.getWs() : undefined;
  const nowSec = () => Math.floor((typeof deps.now === 'function' ? deps.now() : Date.now()) / 1000);

  try {
    assertConnectionStable(deps, initialWs);
    const root = await fetchListRoot(deps);
    assertConnectionStable(deps, initialWs);
    assertTimingOpen(timingOf(root, nowSec()));

    const decoded = await fetchMapleMarketGroup(deps);
    assertConnectionStable(deps, initialWs);
    const market = normalizeMarketBody(decoded.body);

    if (action === 'claimSeed') {
      if (market?.dailyState?.seedClaimed === true) {
        fail('SEASON_WISH_MAPLE_MARKET_SEED_CLAIMED', '今日红薯种子已领取，无需重复领取');
      }
      const reply = await sendMapleMarketOperate(OPERATIONS.claimSeed, {}, deps);
      const reward = reply.claim_seed?.reward;
      if (!reward) {
        return { action, ok: false, outcome: 'unknown', command: 91, error: '领种回复缺少奖励信息，请刷新确认' };
      }
      const rewardItem = {
        itemId: num64(reward.id) || SEED_ITEM_ID,
        itemName: getItemById(num64(reward.id) || SEED_ITEM_ID)?.name || '红薯种子',
        count: num64(reward.count),
      };
      log('活动', `以薯换福领取种子: ${rewardItem.itemName}×${rewardItem.count}`, {
        module: 'activity', event: 'maple_market_operate', action, command: 91,
      });
      return {
        action,
        ok: true,
        command: 91,
        rewards: [rewardItem],
        message: `成功领取 ${rewardItem.itemName} × ${rewardItem.count}`,
      };
    }

    if (action === 'sell') {
      const state = typeof deps.getUserState === 'function' ? deps.getUserState() : {};
      const selfGid = inputPositiveGid(state?.gid);
      const targetGid = inputPositiveGid(
        safeInput.targetGid != null && String(safeInput.targetGid).trim() !== ''
          ? safeInput.targetGid
          : selfGid,
      );
      if (!targetGid) {
        fail('SEASON_WISH_MAPLE_MARKET_INVALID_INPUT', '请输入有效的目标铺子 GID');
      }
      const sellCount = inputPositiveInt(safeInput.count ?? safeInput.sellCount, 999999999);
      if (!Number.isInteger(sellCount)) {
        fail('SEASON_WISH_MAPLE_MARKET_INVALID_INPUT', '卖出蜜薯数量必须为正整数');
      }
      const bag = await readBagSnapshot(deps);
      assertConnectionStable(deps, initialWs);
      if (!bag.available) {
        fail('SEASON_WISH_MAPLE_MARKET_UNAVAILABLE', '无法读取背包蜜薯库存，请稍后重试');
      }
      const owned = bag.counts.get(CROP_ITEM_ID) || 0;
      if (owned < sellCount) {
        fail('SEASON_WISH_MAPLE_MARKET_NO_POTATO', `蜜薯库存不足（当前持有 ${owned}，尝试卖出 ${sellCount}）`);
      }

      if (selfGid && targetGid !== selfGid) {
        const stallReply = await sendMapleMarketOperate(
          OPERATIONS.queryStall,
          { target_gid: toLong(targetGid) },
          deps,
        );
        const stall = normalizeStallDto(stallReply.get_stall);
        if (stall && !stall.isSelf && stall.remainQuota < sellCount) {
          fail(
            'SEASON_WISH_MAPLE_MARKET_QUOTA_LIMIT',
            `对方铺子今日剩余收购额度不足（剩余 ${stall.remainQuota}，尝试卖出 ${sellCount}）`,
          );
        }
      }

      const reply = await sendMapleMarketOperate(
        OPERATIONS.sell,
        { target_gid: toLong(targetGid), sell_count: toLong(sellCount) },
        deps,
      );
      const sellRsp = reply.sell;
      if (!sellRsp) {
        return { action, ok: false, outcome: 'unknown', command: 93, error: '卖出回复缺少结算数据，请刷新确认' };
      }
      const result = {
        soldCount: num64(sellRsp.sold_count),
        unitPrice: num64(sellRsp.unit_price),
        earnedCoin: num64(sellRsp.earned_coin),
        remainQuota: num64(sellRsp.remain_quota),
        coinBalance: num64(sellRsp.coin_balance),
        ownerCommission: num64(sellRsp.owner_commission),
      };
      log('活动', `以薯换福卖出蜜薯 ${result.soldCount} 个，单价 ${result.unitPrice}，获得 ${result.earnedCoin} 福气币`, {
        module: 'activity', event: 'maple_market_operate', action, command: 93, targetGid,
      });
      return {
        action,
        ok: true,
        command: 93,
        sellResult: result,
        message: `成功卖出 ${result.soldCount} 个蜜薯（单价 ${result.unitPrice}），获得 ${result.earnedCoin} 福气币`,
      };
    }

    if (action === 'exchange') {
      const goodsId = inputPositiveInt(safeInput.goodsId, 10000);
      const count = safeInput.count == null ? 1 : inputPositiveInt(safeInput.count, 999);
      if (!Number.isInteger(goodsId)) {
        fail('SEASON_WISH_MAPLE_MARKET_INVALID_INPUT', '兑换商品编号无效');
      }
      if (!Number.isInteger(count)) {
        fail('SEASON_WISH_MAPLE_MARKET_INVALID_INPUT', '兑换数量必须为正整数');
      }
      const cfgGoods = list(CONFIG.goods).find(item => num64(item.goodsId) === goodsId);
      if (!cfgGoods) {
        fail('SEASON_WISH_MAPLE_MARKET_INVALID_INPUT', `未知以薯换福商品编号: ${goodsId}`);
      }

      const shopReply = await sendMapleMarketOperate(OPERATIONS.queryShop, {}, deps);
      const merged = mergeShopGoods(shopReply.get_shop, market?.coinBalance || 0);
      const item = merged.items.find(row => row.goodsId === goodsId);
      if (!item || !merged.synced) {
        fail('SEASON_WISH_MAPLE_MARKET_UNAVAILABLE', '未能读取实时商店状态，已停止兑换');
      }
      if (item.remainingLimit != null && count > item.remainingLimit) {
        fail('SEASON_WISH_MAPLE_MARKET_EXCHANGE_LIMIT', `${item.name} 剩余可兑换上限不足（剩余 ${item.remainingLimit}）`);
      }
      const totalCost = item.price * count;
      if (merged.coinBalance < totalCost) {
        fail('SEASON_WISH_MAPLE_MARKET_NO_COIN', `福气币不足（需要 ${totalCost}，当前 ${merged.coinBalance}）`);
      }

      const reply = await sendMapleMarketOperate(
        OPERATIONS.exchange,
        { goods_id: toLong(goodsId), exchange_count: toLong(count) },
        deps,
      );
      const exRsp = reply.exchange;
      if (!exRsp) {
        return { action, ok: false, outcome: 'unknown', command: 96, error: '兑换回复缺少奖励数据，请刷新确认' };
      }
      const rewards = list(exRsp.rewards).filter(Boolean).map((rw) => {
        const id = num64(rw.id);
        return {
          itemId: id,
          itemName: getItemById(id)?.name || cfgGoods.name || `物品 #${id}`,
          count: num64(rw.count),
        };
      });
      log('活动', `以薯换福兑换 ${item.name} × ${count}，消耗 ${num64(exRsp.cost_coin)} 福气币`, {
        module: 'activity', event: 'maple_market_operate', action, command: 96, goodsId, count,
      });
      return {
        action,
        ok: true,
        command: 96,
        costCoin: num64(exRsp.cost_coin),
        coinBalance: num64(exRsp.coin_balance),
        dailyBought: num64(exRsp.daily_bought),
        totalBought: num64(exRsp.total_bought),
        rewards,
        message: `成功兑换 ${item.name} × ${count}（消耗 ${num64(exRsp.cost_coin)} 福气币）`,
      };
    }

    if (action === 'shareBoost') {
      if (market?.dailyState?.sharedToday === true || market?.shareBoost?.boosted === true) {
        fail('SEASON_WISH_MAPLE_MARKET_ALREADY_SHARED', '今日已完成分享暴击价格，无需重复分享');
      }
      const reply = await sendMapleMarketOperate(OPERATIONS.shareBoost, {}, deps);
      const boostRsp = reply.share_boost;
      if (!boostRsp) {
        return { action, ok: false, outcome: 'unknown', command: 98, error: '分享暴击回复缺少明细数据，请刷新确认' };
      }
      const bonusPrice = num64(boostRsp.bonus_price);
      const finalPrice = num64(boostRsp.final_price);
      const isCrit = boostRsp.is_crit === true;
      const rw = boostRsp.reward;
      const rwCount = rw ? num64(rw.count) : 0;
      const rewards = rw && rwCount > 0
        ? [{
            itemId: num64(rw.id) || SEED_ITEM_ID,
            itemName: getItemById(num64(rw.id) || SEED_ITEM_ID)?.name || '红薯种子',
            count: rwCount,
          }]
        : [];
      const rewardSuffix = rewards.length > 0
        ? `，额外获得 ${rewards[0].itemName} × ${rewards[0].count}`
        : '';
      const message = bonusPrice > 0
        ? `分享暴击成功：收购价 +${bonusPrice}（最新 ${finalPrice || (market?.basePrice || 0) + bonusPrice} 福气币）${rewardSuffix}`
        : `分享完成（最新收购价 ${finalPrice || market?.finalPrice || 0} 福气币）${rewardSuffix}`;
      log('活动', `以薯换福${message}`, {
        module: 'activity', event: 'maple_market_operate', action, command: 98, bonusPrice, finalPrice, isCrit,
      });
      return {
        action,
        ok: true,
        command: 98,
        bonusPrice,
        finalPrice,
        isCrit,
        rewards,
        message,
      };
    }

    // action === 'claimReward'
    if (!market?.hasPendingReward) {
      fail('SEASON_WISH_MAPLE_MARKET_NO_REWARD', '当前没有可领取的待领分红/结算奖励');
    }
    const reply = await sendMapleMarketOperate(OPERATIONS.claimReward, {}, deps);
    const claimRsp = reply.claim_reward;
    if (!claimRsp) {
      return { action, ok: false, outcome: 'unknown', command: 99, error: '领奖回复缺少明细数据，请刷新确认' };
    }
    const claimedCoin = num64(claimRsp.claimed_coin);
    const claimedGold = num64(claimRsp.claimed_gold);
    const coinBalance = num64(claimRsp.coin_balance);
    log('活动', `以薯换福领取待领奖励: 福气币 +${claimedCoin}, 金币 +${claimedGold}`, {
      module: 'activity', event: 'maple_market_operate', action, command: 99,
    });
    return {
      action,
      ok: true,
      command: 99,
      claimedCoin,
      claimedGold,
      coinBalance,
      message: `成功领取待领奖励：福气币 +${claimedCoin}${claimedGold > 0 ? `，金币 +${claimedGold}` : ''}`,
    };
  } finally {
    releaseLease(lease);
  }
}

const DAILY_CHECK_COOLDOWN_MS = 10 * 60 * 1000;

const dailyAutoStates = {
  claimSeed: { key: 'maple_market_claim_seed', doneDateKey: '', lastCheckAt: 0, lastDoneAt: 0 },
  shareBoost: { key: 'maple_market_share_boost', doneDateKey: '', lastCheckAt: 0, lastDoneAt: 0 },
};

const DAILY_TASK_META = {
  claimSeed: {
    autoKey: 'maple_market_auto_claim_seed',
    label: '每日自动领取红薯种子',
    doneErrorCode: 'SEASON_WISH_MAPLE_MARKET_SEED_CLAIMED',
    isDone: market => market?.dailyState?.seedClaimed === true,
  },
  shareBoost: {
    autoKey: 'maple_market_auto_share_boost',
    label: '每日自动分享暴击价格',
    doneErrorCode: 'SEASON_WISH_MAPLE_MARKET_ALREADY_SHARED',
    isDone: market => market?.dailyState?.sharedToday === true || market?.shareBoost?.boosted === true,
  },
};

function getDateKey(nowMs) {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function runDailyMapleMarketTask(taskKind, force = false, customDeps = {}) {
  const meta = DAILY_TASK_META[taskKind];
  const state = dailyAutoStates[taskKind];
  if (!meta || !state) return false;

  const deps = { ...defaultDeps(), ...customDeps };
  const autoConfig = typeof deps.getAutomation === 'function' ? deps.getAutomation() : {};
  if (autoConfig?.[meta.autoKey] !== true) {
    // 开关关闭时绝不标记完成，以便当天随时打开开关能立即执行一次。
    return false;
  }

  const now = typeof deps.now === 'function' ? deps.now() : Date.now();
  const today = getDateKey(now);
  if (!force && state.doneDateKey === today) return false;
  if (!force && state.lastCheckAt > 0 && now - state.lastCheckAt < DAILY_CHECK_COOLDOWN_MS) return false;

  const ready = typeof deps.isConnected === 'function' ? deps.isConnected() : true;
  if (!ready) return false;

  state.lastCheckAt = now;

  try {
    const root = await fetchListRoot(deps);
    const timing = timingOf(root, Math.floor(now / 1000));
    if (timing.phase !== 'open') {
      state.doneDateKey = today;
      return false;
    }

    const decoded = await fetchMapleMarketGroup(deps);
    const market = normalizeMarketBody(decoded.body);
    if (meta.isDone(market)) {
      state.doneDateKey = today;
      return false;
    }

    const res = await operateMapleMarket(taskKind, {}, deps);
    if (res && res.ok === true) {
      state.doneDateKey = today;
      state.lastDoneAt = now;
      log('活动', `${meta.label}: ${res.message || '执行成功'}`, {
        module: 'activity',
        event: state.key,
        result: 'ok',
      });
      return true;
    }
    return false;
  } catch (err) {
    if (err && err.code === meta.doneErrorCode) {
      state.doneDateKey = today;
      return false;
    }
    if (err && err.code === 'SEASON_WISH_MAPLE_MARKET_ENDED') {
      state.doneDateKey = today;
      return false;
    }
    if (
      err
      && err.code === 'SEASON_WISH_MAPLE_MARKET_UNAVAILABLE'
      && String(err.message || '').includes('未由当前 ActivityService.List 下发')
    ) {
      state.doneDateKey = today;
      return false;
    }
    if (err && err.code === 'SEASON_WISH_MAPLE_MARKET_BUSY') {
      return false;
    }
    log('活动', `${meta.label}失败: ${err?.message || err}`, {
      module: 'activity',
      event: state.key,
      result: 'warn',
    });
    return false;
  }
}

function readDailyTaskState(taskKind) {
  const state = dailyAutoStates[taskKind];
  const today = getDateKey(Date.now());
  return {
    key: state.key,
    doneToday: state.doneDateKey === today,
    lastCheckAt: state.lastCheckAt,
    lastDoneAt: state.lastDoneAt,
  };
}

function performDailyMapleMarketClaimSeed(force = false, customDeps = {}) {
  return runDailyMapleMarketTask('claimSeed', force, customDeps);
}

function getMapleMarketClaimSeedDailyState() {
  return readDailyTaskState('claimSeed');
}

function performDailyMapleMarketShareBoost(force = false, customDeps = {}) {
  return runDailyMapleMarketTask('shareBoost', force, customDeps);
}

function getMapleMarketShareBoostDailyState() {
  return readDailyTaskState('shareBoost');
}

function resetMapleMarketDailyStateForTest() {
  dailyAutoStates.claimSeed.doneDateKey = '';
  dailyAutoStates.claimSeed.lastCheckAt = 0;
  dailyAutoStates.claimSeed.lastDoneAt = 0;
  dailyAutoStates.shareBoost.doneDateKey = '';
  dailyAutoStates.shareBoost.lastCheckAt = 0;
  dailyAutoStates.shareBoost.lastDoneAt = 0;
}

module.exports = {
  MAPLE_MARKET_ROOT_ACTIVITY_ID,
  MAPLE_MARKET_MAIN_ACTIVITY_ID,
  MAPLE_MARKET_SUB_ACTIVITY_ID,
  CROP_ITEM_ID,
  SEED_ITEM_ID,
  COIN_ITEM_ID,
  OPERATIONS,
  QUERY_KINDS,
  MANUAL_ACTIONS,
  resolvePriceTier,
  decodeMapleMarketGroup,
  normalizeMarketBody,
  normalizeStallDto,
  normalizeRecordsDto,
  mergeShopGoods,
  getMapleMarketActivity,
  queryMapleMarketActivity,
  operateMapleMarket,
  performDailyMapleMarketClaimSeed,
  getMapleMarketClaimSeedDailyState,
  performDailyMapleMarketShareBoost,
  getMapleMarketShareBoostDailyState,
  resetMapleMarketDailyStateForTest,
};
