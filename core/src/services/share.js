/**
 * 分享服务 - 每日自动完成分享并领取奖励
 *
 * 功能：
 * - 检查是否可以分享
 * - 上报分享状态
 * - 领取分享奖励
 */
const { util } = require('protobufjs');
const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { log, toNum } = require('../utils/utils');
const { getRewardSummary } = require('./reward-summary');

const DAILY_KEY = 'daily_share';

// 两次检查最小间隔：10分钟
const CHECK_COOLDOWN_MS = 10 * 60 * 1000;

// 每日状态追踪
let doneDateKey = '';
let lastCheckAt = 0;
let lastClaimAt = 0;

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

/**
 * 判断是否"已领取"错误
 */
function isAlreadyClaimedError(err) {
  const msg = String(err && err.message || '');
  return msg.includes('code=1009001') || msg.includes('已经领取');
}

// ---- RPC 调用 ----

async function checkCanShare() {
  const request = types.CheckCanShareRequest.encode(
    types.CheckCanShareRequest.create({})
  ).finish();
  const { body } = await sendMsgAsync('gamepb.sharepb.ShareService', 'CheckCanShare', request);
  return types.CheckCanShareReply.decode(body);
}

const DAY_SHARE_ID = 1;

function dailyShareInfo(reply) {
  const infos = reply?.share_infos;
  // protobufjs 以 8 字节哈希作为 int64 map 的键。
  return infos?.[DAY_SHARE_ID] ?? infos?.[util.longToHash(DAY_SHARE_ID)];
}

async function reportShare() {
  const request = types.ReportShareRequest.encode(
    types.ReportShareRequest.create({ share_id: DAY_SHARE_ID })
  ).finish();
  const { body } = await sendMsgAsync('gamepb.sharepb.ShareService', 'ReportShare', request);
  return types.ReportShareReply.decode(body);
}

async function claimShareReward() {
  const request = types.ClaimShareRewardRequest.encode(
    types.ClaimShareRewardRequest.create({ share_id: DAY_SHARE_ID })
  ).finish();
  const { body } = await sendMsgAsync('gamepb.sharepb.ShareService', 'ClaimShareReward', request);
  return types.ClaimShareRewardReply.decode(body);
}

// ---- 主逻辑 ----

/**
 * 执行每日分享任务
 * @param {boolean} force - 强制检查
 */
async function performDailyShare(force = false) {
  const now = Date.now();

  if (!force && isDoneToday()) return false;
  if (!force && now - lastCheckAt < CHECK_COOLDOWN_MS) return false;

  lastCheckAt = now;

  try {
    // 检查是否可以分享
    const canShareResult = await checkCanShare();
    if (!canShareResult || !canShareResult.can_share) {
      markDoneToday();
      log('分享', '今日暂无可领取分享礼包', { module: 'task', event: DAILY_KEY, result: 'none' });
      return false;
    }

    // 上报分享
    const reportResult = await reportShare();
    const info = dailyShareInfo(reportResult);
    if (info?.is_claimed) {
      markDoneToday();
      return false;
    }
    if (!(toNum(info?.share_count) > 0)) {
      log('分享', '上报分享状态失败', { module: 'task', event: DAILY_KEY, result: 'error' });
      return false;
    }

    // 领取奖励
    let claimResult = null;
    try {
      claimResult = await claimShareReward();
    } catch (err) {
      if (isAlreadyClaimedError(err)) {
        markDoneToday();
        log('分享', '今日分享奖励已领取', { module: 'task', event: DAILY_KEY, result: 'none' });
        return false;
      }
      throw err;
    }

    const items = [...(claimResult?.rewards || []), ...(claimResult?.compensated_items || [])];
    if (!items.length && !dailyShareInfo(claimResult)?.is_claimed) {
      log('分享', '领取分享礼包失败', { module: 'task', event: DAILY_KEY, result: 'error' });
      return false;
    }

    const summary = getRewardSummary(items);

    log('分享',
      summary ? `领取成功 → ${summary}` : '领取成功',
      { module: 'task', event: DAILY_KEY, result: 'ok', count: items.length }
    );

    lastClaimAt = Date.now();
    markDoneToday();
    return true;
  } catch (err) {
    log('分享', `领取失败: ${err.message}`, { module: 'task', event: DAILY_KEY, result: 'error' });
    return false;
  }
}

module.exports = {
  performDailyShare,
  getShareDailyState: () => ({
    key: DAILY_KEY,
    doneToday: isDoneToday(),
    lastCheckAt,
    lastClaimAt,
  }),
};
