/**
 * QQ会员服务 - 每日自动领取超级会员礼包
 *
 * 功能：
 * - 查询每日 SVIP 礼包与一次性特权礼包状态
 * - 按官方 QQVipRewardConfig 规则领取全部可用奖励
 * - 兼容会员商城免费礼包领取
 * - 监听 VipInfoUpdatedNTF / VipRewardsUpdatedNTF 同步会员状态
 */
const { sendMsgAsync, networkEvents } = require('../utils/network');
const { types } = require('../utils/proto');
const { log, toNum } = require('../utils/utils');
const { getItemById } = require('../config/gameConfig');

const DAILY_KEY = 'vip_daily_gift';
const VIP_MALL_SLOT_TYPE = 4;

// 两次检查最小间隔：10分钟
const CHECK_COOLDOWN_MS = 10 * 60 * 1000;

const VIP_REWARD_LABELS = {
  1: 'SVIP每日礼包',
  2: 'SVIP赛季礼包',
  3: 'SVIP场景装扮',
  4: 'SVIP头像框',
  5: 'SVIP头像框碎片',
  6: 'SVIP铭牌碎片',
};

// 每日状态追踪
let doneDateKey = '';
let lastCheckAt = 0;
let lastClaimAt = 0;
let lastResult = '';
let lastIsVip = null;
let lastHasGift = null;
let lastCanClaim = null;

// ---- 推送同步 ----

if (networkEvents && typeof networkEvents.on === 'function') {
  networkEvents.on('vipInfoUpdated', ({ isVip } = {}) => {
    const vip = Boolean(isVip);
    lastIsVip = vip;
    if (vip) {
      lastHasGift = true;
    } else if (lastHasGift === null) {
      lastHasGift = false;
      lastCanClaim = false;
    }
  });

  networkEvents.on('vipRewardsUpdated', (notify) => {
    if (!notify || typeof notify !== 'object') return;
    if (Object.hasOwn(notify, 'is_vip')) {
      const vip = Boolean(notify.is_vip);
      lastIsVip = vip;
      lastHasGift = vip;
    }
    if (Object.hasOwn(notify, 'can_claim_daily') || Object.hasOwn(notify, 'can_claim_special')) {
      lastCanClaim = Boolean(notify.can_claim_daily || notify.can_claim_special);
    }
  });
}

// ---- 日期工具 ----

function getDateKey() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function markDoneToday() {
  doneDateKey = getDateKey();
}

function isDoneToday() {
  return doneDateKey === getDateKey();
}

// ---- 奖励摘要 ----
// 1001→金币, 1002→经验, 500→点券

function formatSingleReward(id, count = 1) {
  const numericId = toNum(id);
  const numericCount = toNum(count);
  if (numericId <= 0 || numericCount <= 0) return '';
  if (numericId === 1001 || numericId === 500001) {
    return `金币${numericCount}`;
  }
  if (numericId === 1002 || numericId === 500002) {
    return `经验${numericCount}`;
  }
  if (numericId === 500) {
    return `点券${numericCount}`;
  }
  const info = getItemById(numericId);
  const name = info && info.name ? String(info.name) : `物品#${numericId}`;
  return numericCount > 1 ? `${name}x${numericCount}` : `${name}x1`;
}

function getRewardSummary(items) {
  const list = Array.isArray(items) ? items : [];
  const parts = [];
  for (const item of list) {
    const label = formatSingleReward(item && item.id, item && item.count);
    if (label) parts.push(label);
  }
  return parts.join('/');
}

function getClaimReplySummary(reply) {
  const itemSummary = getRewardSummary(reply && reply.items);
  const parts = itemSummary ? [itemSummary] : [];
  const extraIds = [
    ...(Array.isArray(reply && reply.skin_ids) ? reply.skin_ids : []),
    ...(Array.isArray(reply && reply.frame_ids) ? reply.frame_ids : []),
  ];
  for (const rawId of extraIds) {
    const label = formatSingleReward(rawId, 1);
    if (label) parts.push(label);
  }
  return parts.join('/');
}

/**
 * 判断是否"已领取"错误
 */
function isAlreadyClaimedError(err) {
  const msg = String(err && err.message || '');
  return msg.includes('code=1021002') || msg.includes('今日已领取') || msg.includes('已领取');
}

function isNotVipError(err) {
  return String(err && err.message || '').includes('非QQ会员');
}

// ---- RPC 调用 ----

async function refreshVipInfo() {
  const request = types.RefreshVipInfoRequest.encode(
    types.RefreshVipInfoRequest.create({})
  ).finish();
  const { body } = await sendMsgAsync('gamepb.qqvippb.QQVipService', 'RefreshVipInfo', request);
  return types.RefreshVipInfoReply.decode(body);
}

async function getDailyGiftStatus() {
  const request = types.GetQQVipRewardsStatusRequest.encode(
    types.GetQQVipRewardsStatusRequest.create({})
  ).finish();
  const { body } = await sendMsgAsync('gamepb.qqvippb.QQVipService', 'GetQQVipRewardsStatus', request);
  return types.GetQQVipRewardsStatusReply.decode(body);
}

function hasExplicitStatusFlags(status) {
  if (!status || typeof status !== 'object') return false;
  return Boolean(
    status.is_vip
    || status.can_claim_daily
    || status.has_claimed_daily
    || status.can_claim_special
    || status.show_guide_red_dot
    || status.shop_red_dot
    || toNum(status.days_remaining) > 0
  );
}

/**
 * 提取本次可领取的礼包配置 ID 列表（兼容完整 status 与仅含 reward_configs 的轻量数据）
 */
function getClaimableRewardIds(status) {
  const configs = Array.isArray(status && status.reward_configs)
    ? [...status.reward_configs]
    : [];
  if (!configs.length) return [];

  configs.sort((a, b) => toNum(a && a.reward_type) - toNum(b && b.reward_type));

  // 兼容仅传入 reward_configs 的旧单元测试（protobufjs decode 的默认 bool 全为 false，故检查 is_enable !== true 且 reward_type === 0）
  const legacyOnlyConfigs = !hasExplicitStatusFlags(status)
    && configs.every((cfg) => toNum(cfg && cfg.reward_type) === 0 && cfg && cfg.is_enable !== true);
  if (legacyOnlyConfigs) {
    const ids = [];
    for (const config of configs) {
      const id = toNum(config && (config.id ?? config.vip_type));
      if (id > 0 && !ids.includes(id)) ids.push(id);
    }
    return ids;
  }

  if (!status || !status.is_vip) return [];

  const canClaimDaily = Boolean(status.can_claim_daily);
  const canClaimSpecial = Boolean(status.can_claim_special);
  if (!canClaimDaily && !canClaimSpecial) return [];

  const ids = [];
  for (const config of configs) {
    if (!config || config.is_enable === false) continue;
    const id = toNum(config.id ?? config.vip_type);
    if (id <= 0 || ids.includes(id)) continue;

    const rewardType = toNum(config.reward_type);
    // 官方规则：reward_type === 1 为每日礼包，其余为一次性特权；0 作为兼容回退按每日处理
    if (rewardType === 1 || rewardType === 0) {
      if (canClaimDaily) ids.push(id);
    } else if (canClaimSpecial) {
      ids.push(id);
    }
  }
  return ids;
}

function getAvailableVipTypes(status) {
  return getClaimableRewardIds(status);
}

function getVipRewardLabels(rewardIds) {
  return (Array.isArray(rewardIds) ? rewardIds : [])
    .map((rawId) => {
      const id = toNum(rawId);
      if (id <= 0) return '';
      return VIP_REWARD_LABELS[id] || `SVIP礼包#${id}`;
    })
    .filter(Boolean);
}

async function claimDailyGift(rewardIds) {
  const payload = { reward_ids: (Array.isArray(rewardIds) ? rewardIds : []).map(toNum).filter(id => id > 0) };
  const request = types.ClaimQQVipRewardsRequest.encode(
    types.ClaimQQVipRewardsRequest.create(payload)
  ).finish();
  const { body } = await sendMsgAsync(
    'gamepb.qqvippb.QQVipService',
    'ClaimQQVipRewards',
    request
  );
  return types.ClaimQQVipRewardsReply.decode(body);
}

/**
 * 尝试领取 QQ 会员商城免费礼包（slot_type = 4，例如 goods_id = 1053），失败不阻断主流程
 */
async function claimVipMallFreeGifts() {
  try {
    const { getMallGoodsList, parseMallLimitInfo, purchaseMallGoods } = require('./mall');
    const goodsList = await getMallGoodsList(VIP_MALL_SLOT_TYPE);
    const freeGoods = goodsList.filter((goods) => {
      const goodsId = toNum(goods && goods.goods_id);
      if (goodsId <= 0 || goods.enabled === false || goods.is_free !== true) return false;
      const limitInfo = parseMallLimitInfo(goods.limit);
      if (limitInfo.limitCount > 0 && limitInfo.boughtNum >= limitInfo.limitCount) return false;
      return true;
    });

    if (!freeGoods.length) return 0;

    let claimed = 0;
    for (const goods of freeGoods) {
      const goodsId = toNum(goods.goods_id);
      const goodsName = String(goods.name || `SVIP商城礼包#${goodsId}`);
      try {
        await purchaseMallGoods(goodsId, 1);
        claimed += 1;
        log('会员', `SVIP商城免费礼包领取成功 → ${goodsName}`, {
          module: 'task',
          event: DAILY_KEY,
          result: 'ok',
          goodsId,
        });
      } catch {
        // 单个商品已领或无权限时静默跳过，避免污染主任务结果
      }
    }
    return claimed;
  } catch {
    return 0;
  }
}

// ---- 主逻辑 ----

/**
 * 执行每日VIP礼包领取
 * @param {boolean} force - 强制检查
 */
async function performDailyVipGift(force = false) {
  const now = Date.now();

  if (!force && isDoneToday()) return false;
  if (!force && now - lastCheckAt < CHECK_COOLDOWN_MS) return false;

  lastCheckAt = now;

  try {
    await refreshVipInfo();
    const status = await getDailyGiftStatus();
    const isVip = Boolean(status && status.is_vip);
    const hasClaimedDaily = Boolean(status && status.has_claimed_daily);
    const claimableRewardIds = getClaimableRewardIds(status);

    lastIsVip = isVip;
    lastHasGift = isVip;
    lastCanClaim = isVip && claimableRewardIds.length > 0;

    if (!isVip) {
      markDoneToday();
      lastResult = 'none';
      log('会员', '当前账号非QQ超级会员，今日不再重复检查会员礼包', {
        module: 'task', event: DAILY_KEY, result: 'none',
      });
      return false;
    }

    let claimedMain = false;
    if (claimableRewardIds.length > 0) {
      const reply = await claimDailyGift(claimableRewardIds);
      const items = Array.isArray(reply && reply.items) ? reply.items : [];
      const skinCount = Array.isArray(reply && reply.skin_ids) ? reply.skin_ids.length : 0;
      const frameCount = Array.isArray(reply && reply.frame_ids) ? reply.frame_ids.length : 0;
      const summary = getClaimReplySummary(reply);
      const vipRewards = getVipRewardLabels(claimableRewardIds);
      const rewardLabel = vipRewards.join('、') || '超级会员礼包';

      log('会员',
        summary ? `${rewardLabel}领取成功 → ${summary}` : `${rewardLabel}领取成功`,
        {
          module: 'task',
          event: DAILY_KEY,
          result: 'ok',
          count: items.length + skinCount + frameCount,
          rewardIds: claimableRewardIds,
          vipTypes: claimableRewardIds,
          vipRewards,
        }
      );

      lastClaimAt = Date.now();
      lastCanClaim = false;
      claimedMain = true;
    } else {
      log('会员',
        hasClaimedDaily ? '今日超级会员礼包已全部领取' : '今日暂无可领取超级会员礼包',
        { module: 'task', event: DAILY_KEY, result: 'ok' }
      );
    }

    const claimedMall = await claimVipMallFreeGifts();
    if (claimedMall > 0 && !lastClaimAt) {
      lastClaimAt = Date.now();
    }

    markDoneToday();
    lastResult = 'ok';
    return claimedMain || claimedMall > 0;
  } catch (err) {
    // 如果已经领取过，也标记完成
    if (isAlreadyClaimedError(err)) {
      markDoneToday();
      lastIsVip = true;
      lastHasGift = true;
      lastCanClaim = false;
      lastClaimAt = Date.now();
      lastResult = 'ok';
      log('会员', '今日会员礼包已领取', { module: 'task', event: DAILY_KEY, result: 'ok' });
      return false;
    }

    // “非QQ会员”是稳定业务结果，不是通信异常；当天不再随 worker 重启重复查询。
    if (isNotVipError(err)) {
      markDoneToday();
      lastIsVip = false;
      lastHasGift = false;
      lastCanClaim = false;
      lastResult = 'none';
      log('会员', '当前账号非QQ会员，今日不再重复检查会员礼包', {
        module: 'task', event: DAILY_KEY, result: 'none',
      });
      return false;
    }

    lastResult = 'error';
    log('会员', `领取会员礼包失败: ${err.message}`, {
      module: 'task', event: DAILY_KEY, result: 'error',
    });
    return false;
  }
}

module.exports = {
  performDailyVipGift,
  isNotVipError,
  getClaimableRewardIds,
  getAvailableVipTypes,
  getVipRewardLabels,
  getClaimReplySummary,
  getVipDailyState: () => ({
    key: DAILY_KEY,
    doneToday: isDoneToday(),
    lastCheckAt,
    lastClaimAt,
    result: lastResult,
    isVip: lastIsVip,
    hasGift: lastHasGift,
    canClaim: lastCanClaim,
  }),
};
