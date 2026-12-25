/**
 * 邮箱服务 - 自动领取邮件奖励
 * 
 * 功能：
 * - 获取邮箱列表（系统邮件 + 玩家邮件）
 * - 批量领取邮件附件
 * - 每日自动检查并领取邮箱奖励
 */
const { sendMsgAsync, getUserState } = require('../utils/network');
const { types } = require('../utils/proto');
const { log, toNum } = require('../utils/utils');
const { getRewardSummary } = require('./reward-summary');

const DAILY_KEY = 'email_rewards';

// 每日状态追踪
let doneDateKey = '';
let lastCheckAt = 0;

// 两次检查最小间隔：5分钟
const CHECK_COOLDOWN_MS = 5 * 60 * 1000;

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

// ---- RPC 调用 ----

function mailSceneId() {
  return toNum(getUserState()?.globalSceneId) || 1;
}

async function getEmailList(boxType = 1, sceneId = mailSceneId()) {
  const request = types.GetEmailListRequest.encode(
    types.GetEmailListRequest.create({ box_type: Number(boxType) || 1, global_scene_id: sceneId })
  ).finish();
  const { body } = await sendMsgAsync('gamepb.emailpb.EmailService', 'GetEmailList', request);
  return types.GetEmailListReply.decode(body);
}

async function claimEmail(boxType = 1, emailId = '') {
  const request = types.ClaimEmailRequest.encode(
    types.ClaimEmailRequest.create({
      box_type: Number(boxType) || 1,
      email_id: String(emailId || ''),
      global_scene_id: mailSceneId(),
    })
  ).finish();
  const { body } = await sendMsgAsync('gamepb.emailpb.EmailService', 'ClaimEmail', request);
  return types.ClaimEmailReply.decode(body);
}

async function batchClaimEmail(boxType = 0, emailIds = [], sceneId = mailSceneId()) {
  const request = types.BatchClaimEmailRequest.encode(
    types.BatchClaimEmailRequest.create({
      box_type: Number(boxType) || 0,
      email_ids: (Array.isArray(emailIds) ? emailIds : [emailIds]).filter(Boolean).map(String),
      global_scene_id: sceneId,
    })
  ).finish();
  const { body } = await sendMsgAsync('gamepb.emailpb.EmailService', 'BatchClaimEmail', request);
  return types.BatchClaimEmailReply.decode(body);
}

// ---- 数据解析 ----

/**
 * 筛选出有未领取奖励的邮件
 */
function collectClaimableEmails(reply) {
  const emails = reply && Array.isArray(reply.emails) ? reply.emails : [];
  return emails.filter(
    (e) => e && e.id && e.has_reward === true && e.is_read !== true
  );
}

/**
 * 判断是否因单封附件道具数量达到上限/包裹已满导致无法领取
 */
function isClaimLimitError(err) {
  const code = Number(err && (err.code || err.serverErrorCode));
  if (code === 1003003) return true;
  const msg = String((err && err.message) || err || '');
  return /code=\s*1003003\b|达到上限|数量已达上限|包裹已满/.test(msg);
}

/**
 * 检查并领取所有邮箱奖励
 * @param {boolean} force - 强制检查（跳过每日完成和冷却检查）
 */
async function checkAndClaimEmails(force = false) {
  const now = Date.now();
  const emptyResult = { claimed: 0, rewardItems: 0 };

  if (!force && isDoneToday()) return emptyResult;

  const result = { claimed: 0, rewardItems: 0 };

  if (!force && now - lastCheckAt < CHECK_COOLDOWN_MS) return result;

  lastCheckAt = now;

  try {
    const sceneId = mailSceneId();
    const boxes = await Promise.all([getEmailList(1, sceneId), getEmailList(2, sceneId)]);
    const allItems = [];
    let claimed = 0;
    let requested = 0;
    let skippedByLimit = 0;
    for (const [index, box] of boxes.entries()) {
      const boxType = index + 1;
      const ids = [...new Set(collectClaimableEmails(box).map(email => email.id))];
      if (!ids.length) continue;
      requested += ids.length;
      try {
        const batch = await batchClaimEmail(boxType, ids, sceneId);
        const failed = new Set(batch.unclaimed_email_ids);
        claimed += ids.filter(id => !failed.has(id)).length;
        allItems.push(...(batch.items || []));
      } catch (err) {
        if (isClaimLimitError(err) && ids.length > 0) {
          // 单封化肥礼包等达到上限会导致整批 BatchClaimEmail 被拒；降级逐封领取跳过受限邮件
          if (ids.length === 1) {
            skippedByLimit += 1;
            log('邮箱', `邮件附件已达上限，已跳过: ${ids[0]} (${err.message})`, {
              module: 'task', event: DAILY_KEY, result: 'skip_limit', emailId: ids[0],
            });
            continue;
          }
          for (const emailId of ids) {
            try {
              const single = await claimEmail(boxType, emailId);
              claimed += 1;
              if (Array.isArray(single && single.items)) {
                allItems.push(...single.items);
              }
            } catch (singleErr) {
              if (isClaimLimitError(singleErr)) {
                skippedByLimit += 1;
                log('邮箱', `邮件附件已达上限，已跳过: ${emailId} (${singleErr.message})`, {
                  module: 'task', event: DAILY_KEY, result: 'skip_limit', emailId,
                });
              } else {
                log('邮箱', `逐封领取邮件 ${emailId} 失败: ${singleErr.message}`, {
                  module: 'task', event: DAILY_KEY, result: 'error', emailId,
                });
              }
            }
          }
        } else {
          // 超时后无法断定服务端是否已发奖，下次先重新拉列表。
          log('邮箱', err.message, { module: 'task', event: DAILY_KEY, result: 'error' });
        }
      }
    }
    if (claimed === requested) markDoneToday();
    if (claimed > 0) {
      const summary = getRewardSummary(allItems);
      const limitHint = skippedByLimit > 0 ? `（另有 ${skippedByLimit} 封因上限跳过）` : '';
      log('邮箱',
        summary
          ? `[邮箱领取] 领取成功 ${claimed} 封 → ${summary}${limitHint}`
          : `[邮箱领取] 领取成功 ${claimed} 封${limitHint}`,
        { module: 'task', event: DAILY_KEY, result: 'ok', count: claimed, skippedByLimit }
      );
    }

    return { claimed, rewardItems: allItems.length, ...(skippedByLimit > 0 ? { skippedByLimit } : {}) };
  } catch (err) {
    log('邮箱', `领取邮箱奖励失败: ${err.message}`, {
      module: 'task', event: DAILY_KEY, result: 'error',
    });
    return { claimed: 0, rewardItems: 0 };
  }
}

function resetEmailStateForTest() {
  doneDateKey = '';
  lastCheckAt = 0;
}

module.exports = {
  getEmailList,
  claimEmail,
  batchClaimEmail,
  checkAndClaimEmails,
  isClaimLimitError,
  resetEmailStateForTest,
  getEmailDailyState: () => ({
    key: DAILY_KEY,
    doneToday: isDoneToday(),
    lastCheckAt,
  }),
};
