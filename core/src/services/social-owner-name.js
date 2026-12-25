/**
 * 亲密/社交道具放置者昵称解析（纯内存只读，绝不触发额外游戏 RPC）
 *
 * 查找顺序：
 * 1. 当前账号自身 GID → 返回 '自己'
 * 2. 全量好友名册快照 friend-api.getRosterSnapshot().names（remark 优先于 name，无 200 条上限）
 * 3. 运行时活跃名册 friend-activity.getCachedFriendName
 * 4. 未命中返回 ''，由调用方按需回退展示 GID
 */

const { toNum } = require('../utils/utils');

function getSelfGidSafe(deps) {
  try {
    const getUserState = deps && typeof deps.getUserState === 'function'
      ? deps.getUserState
      : require('../utils/network').getUserState;
    return toNum(getUserState && getUserState()?.gid);
  } catch {
    return 0;
  }
}

function getRosterNameSafe(gid, deps) {
  try {
    const getRosterSnapshot = deps && typeof deps.getRosterSnapshot === 'function'
      ? deps.getRosterSnapshot
      : require('./friend-api').getRosterSnapshot;
    const snap = getRosterSnapshot && getRosterSnapshot();
    const raw = snap && snap.names && snap.names[gid];
    return String(raw || '').trim();
  } catch {
    return '';
  }
}

function getCachedActivityNameSafe(gid, deps) {
  try {
    const getCachedFriendName = deps && typeof deps.getCachedFriendName === 'function'
      ? deps.getCachedFriendName
      : require('./friend-activity').getCachedFriendName;
    return String((getCachedFriendName && getCachedFriendName(gid)) || '').trim();
  } catch {
    return '';
  }
}

function resolveSocialOwnerName(ownerGid, deps) {
  const gid = toNum(ownerGid);
  if (gid <= 0) return '';

  const selfGid = getSelfGidSafe(deps);
  if (selfGid > 0 && selfGid === gid) {
    return '自己';
  }

  const rosterName = getRosterNameSafe(gid, deps);
  if (rosterName) return rosterName;

  const activityName = getCachedActivityNameSafe(gid, deps);
  if (activityName) return activityName;

  return '';
}

function formatSocialOwnerLabel(ownerGid, ownerName = '', deps) {
  const gid = toNum(ownerGid);
  const resolved = String(ownerName || '').trim() || resolveSocialOwnerName(gid, deps);
  if (resolved === '自己') return '自己';
  if (resolved && gid > 0) return `${resolved} (GID:${gid})`;
  if (resolved) return resolved;
  if (gid > 0) return `GID:${gid}`;
  return '';
}

module.exports = {
  resolveSocialOwnerName,
  formatSocialOwnerLabel,
};
