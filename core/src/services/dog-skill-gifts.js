const crypto = require('node:crypto');
const { getRewardSummary } = require('./reward-summary');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum, toLong } = require('../utils/utils');
const { createModuleLogger } = require('./logger');
const { invalidatePanelBagCache } = require('./warehouse');

const DOG_SERVICE = 'gamepb.dogpb.DogService';
const DOG_SKILL_GIFT_ITEM_ID = 101351;
const AUTO_FEED_COOLDOWN_MS = 30 * 60 * 1000;
const AUTO_FEED_LOW_THRESHOLD_SEC = 3600;
const logger = createModuleLogger('dog');
let pendingClaim = null;
let lastAutoFeedCheckAt = 0;
let autoFeedRunning = false;

function normalizeItem(raw) {
  const id = toNum(raw?.id);
  const count = toNum(raw?.count);
  const info = getItemById(id);
  return {
    id,
    count,
    name: info?.name || `物品#${id}`,
    image: getItemImageById(id) || '',
  };
}

function normalizeFood(raw) {
  const id = toNum(raw?.id);
  const info = getItemById(id);
  return {
    id,
    duration: toNum(raw?.duration ?? raw?.time),
    count: toNum(raw?.count ?? raw?.own_count),
    name: info?.name || `狗粮#${id}`,
    image: getItemImageById(id) || '',
  };
}

async function getDogInfo() {
  const payload = types.GetDogInfoRequest.encode(types.GetDogInfoRequest.create({})).finish();
  const { body } = await sendMsgAsync('gamepb.dogpb.DogService', 'GetDogInfo', payload);
  return types.GetDogInfoReply.decode(body);
}

// ---- 面板狗信息读取缓存（下游刷新不穿透腾讯上游） ----
// FarmPanel 60s 固定轮询 /api/dog/skill-gifts；无缓存时每次直发
// DogService.GetDogInfo（固定间隔机器指纹）。只供面板 RPC 使用；
// 领取礼包的 checkAndClaimDogSkillGifts 继续走无缓存新鲜读取。
// 语义与 interact.js 相同：60s 成功缓存 + 在途合并 + 60s 失败冷却。
const DOG_INFO_PANEL_CACHE_MS = 60 * 1000;
let panelDogInfoCache = null;
let panelDogInfoCacheAt = 0;
let panelDogInfoInFlight = null;
let panelDogInfoRetryAfter = 0;

async function getDogInfoForPanel() {
  const now = Date.now();
  if (panelDogInfoCache && now - panelDogInfoCacheAt < DOG_INFO_PANEL_CACHE_MS) {
    return panelDogInfoCache;
  }
  if (panelDogInfoInFlight) return panelDogInfoInFlight;
  if (now < panelDogInfoRetryAfter) {
    throw new Error('狗信息读取冷却中，请稍后再试');
  }
  const pending = (async () => {
    try {
      const reply = await getDogInfo();
      if (panelDogInfoInFlight === pending) {
        panelDogInfoCache = reply;
        panelDogInfoCacheAt = Date.now();
        panelDogInfoRetryAfter = 0;
      }
      return reply;
    } catch (err) {
      if (panelDogInfoInFlight === pending) {
        panelDogInfoRetryAfter = Date.now() + DOG_INFO_PANEL_CACHE_MS;
      }
      throw err;
    }
  })();
  panelDogInfoInFlight = pending;
  try {
    return await pending;
  } finally {
    if (panelDogInfoInFlight === pending) panelDogInfoInFlight = null;
  }
}

function invalidatePanelDogInfoCache() {
  panelDogInfoCache = null;
  panelDogInfoCacheAt = 0;
  panelDogInfoRetryAfter = 0;
  // 在途读取解除引用：其完成体检查 inFlight === pending 失败，不写回旧状态
  panelDogInfoInFlight = null;
}

async function claimSkillGifts() {
  const payload = types.ClaimSkillGiftsRequest.encode(types.ClaimSkillGiftsRequest.create({})).finish();
  const { body } = await sendMsgAsync('gamepb.dogpb.DogService', 'ClaimSkillGifts', payload);
  return types.ClaimSkillGiftsReply.decode(body);
}

/** 启用指定看家犬（已启用其它狗时由服务端自动替换下阵） */
async function deployDog(dogId) {
  const id = toNum(dogId);
  if (id <= 0) {
    throw new Error('无效的宠物 ID');
  }
  const payload = types.DeployDogRequest.encode(types.DeployDogRequest.create({
    dog_id: toLong(id),
  })).finish();
  const { body } = await sendMsgAsync('gamepb.dogpb.DogService', 'DeployDog', payload);
  invalidatePanelDogInfoCache();
  const reply = types.DeployDogReply.decode(body);
  return {
    deployedDogId: toNum(reply && (reply.deployed_dog_id ?? reply.deployedDogId)) || id,
    previousDeployedDogId: toNum(reply && (reply.previous_deployed_dog_id ?? reply.previousDeployedDogId)),
  };
}

/** 收回当前看家犬 */
async function withdrawDog() {
  const payload = types.WithdrawDogRequest.encode(types.WithdrawDogRequest.create({})).finish();
  const { body } = await sendMsgAsync('gamepb.dogpb.DogService', 'WithdrawDog', payload);
  invalidatePanelDogInfoCache();
  const reply = types.WithdrawDogReply.decode(body);
  return {
    withdrawnDogId: toNum(reply && (reply.withdrawn_dog_id ?? reply.withdrawnDogId)),
  };
}

function getPendingGiftCount(reply) {
  return Math.max(0, toNum(reply && (reply.pending_gift_count ?? reply.pendingGiftCount)));
}

async function checkAndClaimDogSkillGifts(pendingCountHint) {
  if (pendingClaim) return pendingClaim;

  const request = (async () => {
    try {
      const hintedCount = Math.max(0, toNum(pendingCountHint));
      const pendingCount = hintedCount > 0 ? hintedCount : getPendingGiftCount(await getDogInfo());
      if (pendingCount <= 0) return { claimed: 0, pending: 0, item: null };

      const reply = await claimSkillGifts();
      const items = [...(reply.rewards || []), ...(reply.compensated_items || [])];
      const claimed = Math.max(0, toNum(reply.claimed_count));
      const pending = getPendingGiftCount(reply);
      if (claimed > 0) logger.info(`拾取同气连枝礼包 ${getRewardSummary(items)}`, { count: claimed });
      return { claimed, pending, item: items[0] || null, items };
    } catch (error) {
      logger.warn(`拾取同气连枝礼包失败: ${error?.message || error}`);
      return {
        claimed: 0,
        pending: Math.max(0, toNum(pendingCountHint)),
        item: null,
        error: String(error?.message || error)
      };
    }
  })();

  pendingClaim = request;
  try {
    return await request;
  } finally {
    if (pendingClaim === request) pendingClaim = null;
  }
}

/** 给自己的看家犬补充狗粮 */
async function addOwnDogFood(foodId, count = 1) {
  const fid = toNum(foodId);
  const cnt = Math.max(1, toNum(count) || 1);
  if (fid <= 0) throw new Error('无效的狗粮 ID');
  const payload = types.DogAddFoodRequest.encode(types.DogAddFoodRequest.create({
    food_id: toLong(fid),
    count: toLong(cnt),
  })).finish();
  const { body } = await sendMsgAsync(DOG_SERVICE, 'AddFood', payload);
  invalidatePanelDogInfoCache();
  invalidatePanelBagCache();
  const reply = types.DogAddFoodReply.decode(body);
  const foodLastSec = toNum(reply?.food_last_sec);
  const foodMeta = getItemById(fid);
  logger.info(`补充看家犬狗粮 ${foodMeta?.name || `#${fid}`} ×${cnt}，剩余粮时长 ${foodLastSec}s`);
  return { ok: true, foodId: fid, count: cnt, foodLastSec };
}

/** 查询好友看家犬喂食信息 */
async function getFriendDogFeedInfo(hostGid) {
  const gid = toNum(hostGid);
  if (gid <= 0) throw new Error('无效的好友 GID');
  const payload = types.GetFriendFeedInfoRequest.encode(types.GetFriendFeedInfoRequest.create({
    host_gid: toLong(gid),
  })).finish();
  const { body } = await sendMsgAsync(DOG_SERVICE, 'GetFriendFeedInfo', payload);
  const reply = types.GetFriendFeedInfoReply.decode(body);
  return {
    hostGid: gid,
    action: toNum(reply?.action),
    friendName: String(reply?.friend_name || `GID:${gid}`),
    dogCustomName: String(reply?.dog_custom_name || ''),
    foodLastSec: toNum(reply?.food_last_sec),
    maxFoodLastSec: toNum(reply?.max_food_last_sec),
    foodList: (Array.isArray(reply?.food_list) ? reply.food_list : []).map(normalizeFood),
    dailyFeedDays: toNum(reply?.daily_feed_days),
    dailyLimitDays: toNum(reply?.daily_limit_days),
    remainDays: toNum(reply?.remain_days),
    canFill: !!reply?.can_fill,
    dayRewards: (Array.isArray(reply?.day_rewards) ? reply.day_rewards : []).map(normalizeItem),
    fillItems: (Array.isArray(reply?.fill_items) ? reply.fill_items : []).map(normalizeItem),
  };
}

/** 帮好友喂看家犬（支持指定狗粮或一键喂满 fill=true） */
async function feedFriendDog(hostGid, { foods = [], fill = false } = {}) {
  const gid = toNum(hostGid);
  if (gid <= 0) throw new Error('无效的好友 GID');
  const normalizedFoods = (Array.isArray(foods) ? foods : [])
    .map(f => ({ id: toLong(toNum(f?.id)), count: toLong(Math.max(1, toNum(f?.count) || 1)) }))
    .filter(f => toNum(f.id) > 0);
  if (!fill && normalizedFoods.length === 0) {
    throw new Error('请选择要投喂的狗粮，或使用一键喂满');
  }

  const requestId = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `feed-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const payload = types.FeedFriendDogRequest.encode(types.FeedFriendDogRequest.create({
    host_gid: toLong(gid),
    foods: normalizedFoods,
    fill: !!fill,
    request_id: requestId,
  })).finish();
  const { body } = await sendMsgAsync(DOG_SERVICE, 'FeedFriendDog', payload);
  invalidatePanelBagCache();
  const reply = types.FeedFriendDogReply.decode(body);
  const rawGranted = Array.isArray(reply?.granted_items) ? reply.granted_items : [];
  const rawCost = Array.isArray(reply?.cost_items) ? reply.cost_items : [];
  const feedDays = toNum(reply?.feed_days);
  logger.info(
    `帮好友 GID:${gid} 喂狗 ${feedDays} 天${rawGranted.length ? `，获得 ${getRewardSummary(rawGranted)}` : ''}`,
    { hostGid: gid, feedDays }
  );
  return {
    ok: true,
    hostGid: gid,
    feedDays,
    foodLastSec: toNum(reply?.food_last_sec),
    dailyFeedDays: toNum(reply?.daily_feed_days),
    costItems: rawCost.map(normalizeItem),
    grantedItems: rawGranted.map(normalizeItem),
  };
}

/** 激活已拥有的看家犬 */
async function activateDog(dogId) {
  const id = toNum(dogId);
  if (id <= 0) throw new Error('无效的看家犬 ID');
  const payload = types.ActivateDogRequest.encode(types.ActivateDogRequest.create({
    dog_id: toLong(id),
  })).finish();
  const { body } = await sendMsgAsync(DOG_SERVICE, 'ActivateDog', payload);
  invalidatePanelDogInfoCache();
  const reply = types.ActivateDogReply.decode(body);
  return { ok: true, dog: reply?.dog || null };
}

/** 购买并激活看家犬 */
async function buyAndActivateDog(dogId, price = 0) {
  const id = toNum(dogId);
  if (id <= 0) throw new Error('无效的看家犬 ID');
  const info = await getDogInfo();
  const target = info.dogs?.find(x => toNum(x.id) === id);
  if (!target || target.owned || !Number.isSafeInteger(Number(price)) || Number(price) <= 0 || toNum(target.price) !== Number(price)) {
    throw new Error('看家犬状态或价格已变化，请刷新后再购买');
  }
  const payload = types.BuyAndActivateDogRequest.encode(types.BuyAndActivateDogRequest.create({
    dog_id: toLong(id),
    price: toLong(Math.max(0, toNum(price))),
  })).finish();
  const { body } = await sendMsgAsync(DOG_SERVICE, 'BuyAndActivateDog', payload);
  invalidatePanelDogInfoCache();
  invalidatePanelBagCache();
  const reply = types.BuyAndActivateDogReply.decode(body);
  return {
    ok: true,
    dog: reply?.dog || null,
    costItems: (Array.isArray(reply?.cost_items) ? reply.cost_items : []).map(normalizeItem),
  };
}

/** 修改看家犬自定义昵称 */
async function setDogCustomName(dogId, name) {
  const id = toNum(dogId);
  const customName = String(name || '').trim();
  if (id <= 0) throw new Error('无效的看家犬 ID');
  if (!customName || customName.length > 16) throw new Error('昵称长度需在 1~16 字之间');
  const payload = types.SetDogCustomNameRequest.encode(types.SetDogCustomNameRequest.create({
    dog_id: toLong(id),
    name: customName,
  })).finish();
  const { body } = await sendMsgAsync(DOG_SERVICE, 'SetDogCustomName', payload);
  invalidatePanelDogInfoCache();
  const reply = types.SetDogCustomNameReply.decode(body);
  return { ok: true, dog: reply?.dog || null };
}

/** 获取看家犬守护日志 */
async function getDogProtectLogs({ from = 0, count = 20, filterType = 0 } = {}) {
  const payload = types.GetProtectLogsRequest.encode(types.GetProtectLogsRequest.create({
    from: toLong(Math.max(0, toNum(from))),
    count: toLong(Math.min(50, Math.max(1, toNum(count) || 20))),
    filter_type: toLong(Math.max(0, toNum(filterType))),
  })).finish();
  const { body } = await sendMsgAsync(DOG_SERVICE, 'GetProtectLogs', payload);
  const reply = types.GetProtectLogsReply.decode(body);
  const logs = (Array.isArray(reply?.logs) ? reply.logs : []).map((l) => ({
    gid: toNum(l.gid),
    roleName: String(l.role_name || ''),
    roleLevel: toNum(l.role_level),
    roleAvatarUrl: String(l.role_avatar_url || ''),
    protectTimestamp: toNum(l.protect_timestamp),
    protectCount: toNum(l.protect_count),
    rewardGold: toNum(l.reward_gold),
    dogId: toNum(l.dog_id),
    dogName: String(l.dog_name || ''),
    recordType: toNum(l.record_type),
    skillId: toNum(l.skill_id),
    skillName: String(l.skill_name || ''),
    isRead: !!l.is_read,
  }));
  return {
    logs,
    totalCount: toNum(reply?.total_count),
  };
}

/**
 * 自家看家犬自动续狗粮（仅消耗背包已有狗粮，绝不自动花金币/钻石购买）。
 * 当存在在阵看家犬且剩余粮时长 <= 1 小时时，优先选择时长较短的存粮补充 1 份，防止断粮停工。
 */
async function checkAndAutoFeedOwnDog(options = {}) {
  const force = Boolean(options && options.force);
  const now = Date.now();
  if (autoFeedRunning || (!force && now - lastAutoFeedCheckAt < AUTO_FEED_COOLDOWN_MS)) {
    return { skipped: true };
  }
  const { isAutomationOn } = require('../models/store');
  if (!force && !isAutomationOn('dog_auto_feed')) {
    return { skipped: true, reason: 'disabled' };
  }
  autoFeedRunning = true;
  lastAutoFeedCheckAt = now;
  try {
    const info = await getDogInfo();
    const deployedDogId = toNum(info?.current_deployed_dog_id);
    if (deployedDogId <= 0) {
      return { ok: true, fed: false, reason: 'no_deployed_dog' };
    }
    const foodLastSec = Math.max(0, toNum(info?.food_last_sec));
    const maxFoodLastSec = Math.max(0, toNum(info?.max_food_last_sec));
    if (foodLastSec > AUTO_FEED_LOW_THRESHOLD_SEC) {
      return { ok: true, fed: false, reason: 'sufficient', foodLastSec };
    }
    const availableFoods = (Array.isArray(info?.foods) ? info.foods : [])
      .map(normalizeFood)
      .filter(f => f.id > 0 && f.count > 0 && (maxFoodLastSec <= 0 || foodLastSec + f.duration <= maxFoodLastSec))
      .sort((a, b) => (a.duration - b.duration) || (a.id - b.id));
    if (!availableFoods.length) {
      return { ok: true, fed: false, reason: 'no_food', foodLastSec };
    }
    const chosen = availableFoods[0];
    const res = await addOwnDogFood(chosen.id, 1);
    logger.info(`看家犬自动续粮：投喂 ${chosen.name} ×1（原余 ${foodLastSec}s → 现余 ${res.foodLastSec}s）`);
    return { ok: true, fed: true, foodId: chosen.id, foodName: chosen.name, foodLastSec: res.foodLastSec };
  } catch (error) {
    logger.warn(`看家犬自动续粮失败: ${error?.message || error}`);
    return { ok: false, fed: false, error: String(error?.message || error) };
  } finally {
    autoFeedRunning = false;
  }
}

function resetAutoFeedStateForTest() {
  lastAutoFeedCheckAt = 0;
  autoFeedRunning = false;
}

module.exports = {
  DOG_SKILL_GIFT_ITEM_ID,
  getDogInfo,
  getDogInfoForPanel,
  invalidatePanelDogInfoCache,
  claimSkillGifts,
  deployDog,
  withdrawDog,
  addOwnDogFood,
  getFriendDogFeedInfo,
  feedFriendDog,
  activateDog,
  buyAndActivateDog,
  setDogCustomName,
  getDogProtectLogs,
  getPendingGiftCount,
  checkAndClaimDogSkillGifts,
  checkAndAutoFeedOwnDog,
  resetAutoFeedStateForTest
};
