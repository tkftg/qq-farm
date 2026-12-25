/**
 * 亲密互动道具目录与互助记录文案映射
 *
 * 数据来源：微信客户端 v92 `config/ItemInfo`、`config/ItemUseConfig`、`config/Interact`
 */

const { toNum } = require('../utils/utils');

const INTIMACY_ITEMS = [
  {
    id: 6012,
    name: '发疯大葱',
    intimacyGain: 20,
    expGain: 30,
    scope: 'friend_farm',
    canSelfUse: true,
    visitorDailyKey: 11,
    visitorDailyLimit: 10,
    hostDailyKey: 12,
    hostDailyLimit: 100,
    limitTip: '场景已存在发疯大葱',
    clearActionLabel: '提前释放',
    desc: '使用后可在自己或好友农场放置发疯大葱，获得30点经验和20点亲密度，放置后4小时自动消失，主人长按大葱可提前释放。',
  },
  {
    id: 6001,
    name: '烟花·玉兔望月',
    intimacyGain: 10,
    expGain: 30,
    scope: 'friend_farm',
    canSelfUse: true,
    visitorDailyKey: 11,
    visitorDailyLimit: 10,
    hostDailyKey: 12,
    hostDailyLimit: 100,
    limitTip: '烟花燃放已达上限',
    clearActionLabel: '点燃烟花',
    desc: '使用后可在自己农场或好友农场放置玉兔望月烟花桶，放置烟花桶可获得30点经验和10点亲密度，烟花桶仅农场主可点燃。',
  },
  {
    id: 6002,
    name: '烟花·花好月圆',
    intimacyGain: 10,
    expGain: 30,
    scope: 'friend_farm',
    canSelfUse: true,
    visitorDailyKey: 11,
    visitorDailyLimit: 10,
    hostDailyKey: 12,
    hostDailyLimit: 100,
    limitTip: '烟花燃放已达上限',
    clearActionLabel: '点燃烟花',
    desc: '使用后可在自己农场或好友农场放置花好月圆烟花桶，放置烟花桶可获得30点经验和10点亲密度，烟花桶仅农场主可点燃。',
  },
  {
    id: 6011,
    name: '小兔子',
    intimacyGain: 10,
    expGain: 30,
    scope: 'friend_farm',
    canSelfUse: false,
    visitorDailyKey: 7,
    visitorDailyLimit: 100,
    hostDailyKey: 7,
    hostDailyLimit: 99999,
    limitTip: '场景已存在兔子',
    clearActionLabel: '清理',
    desc: '使用后可在好友农场放出一只可爱的小兔子，可得30点经验和10点亲密度。',
  },
  {
    id: 5005,
    name: '青蛙使坏瓶',
    intimacyGain: 10,
    expGain: 30,
    scope: 'friend_farm',
    canSelfUse: false,
    visitorDailyKey: 7,
    visitorDailyLimit: 100,
    hostDailyKey: 7,
    hostDailyLimit: 99999,
    limitTip: '场景已存在使坏青蛙',
    clearActionLabel: '清理',
    desc: '雨落成诗活动道具，在好友农场放出一只捣乱的小青蛙，可得30经验和10点亲密度。',
  },
  {
    id: 5006,
    name: '乌云使坏瓶',
    intimacyGain: 2,
    expGain: 30,
    scope: 'friend_land',
    canSelfUse: false,
    visitorDailyKey: 8,
    visitorDailyLimit: 100,
    hostDailyKey: 8,
    hostDailyLimit: 99999,
    limitTip: '该作物已存在同类型道具',
    clearActionLabel: '',
    desc: '雨落成诗活动道具，在好友作物上放出一朵乌云，可得30经验和2点亲密度。',
  },
  {
    id: 301101,
    name: '黄金虫',
    intimacyGain: 2,
    expGain: 30,
    scope: 'friend_land',
    canSelfUse: false,
    visitorDailyKey: 1,
    visitorDailyLimit: 100,
    hostDailyKey: 1,
    hostDailyLimit: 200,
    limitTip: '该作物已存在同类型道具',
    clearActionLabel: '',
    desc: '在好友农场放置可获得30经验和2点亲密度，仅限好友本人清除，可获得相同奖励。',
  },
  {
    id: 301102,
    name: '足球',
    intimacyGain: 2,
    expGain: 30,
    scope: 'friend_land',
    canSelfUse: false,
    visitorDailyKey: 2,
    visitorDailyLimit: 100,
    hostDailyKey: 2,
    hostDailyLimit: 200,
    limitTip: '该作物已存在同类型道具',
    clearActionLabel: '',
    desc: '在好友农场放置可获得30经验和2点亲密度，仅限好友本人清除，可获得金豆奖励，通过足球狂欢季活动获取。',
  },
];

const INTIMACY_ITEM_MAP = new Map(INTIMACY_ITEMS.map(item => [item.id, item]));
const FRIEND_LAND_MUTEX_ITEM_IDS = new Set(
  INTIMACY_ITEMS.filter(item => item.scope === 'friend_land').map(item => item.id),
);

const INTERACT_TYPE_LABELS = {
  1: '摘取果实',
  2: '照顾农场',
  3: '农场使坏',
  4: '摘取友谊树果实',
  5: '助力友谊树升级',
  6: '使用互动道具',
  7: '对作物使用互动道具',
  8: '赠送牧草',
  9: '照顾牧场',
  10: '点赞藏品',
  11: '照料动物',
  12: '照料动物触发变异',
  13: '偷取作物',
  14: '密友帮收获',
  15: '密友帮种植',
};

function getIntimacyItemMeta(itemId) {
  return INTIMACY_ITEM_MAP.get(toNum(itemId)) || null;
}

function isIntimacyItem(itemId) {
  return INTIMACY_ITEM_MAP.has(toNum(itemId));
}

function listIntimacyItemMetas() {
  return INTIMACY_ITEMS.map(item => ({ ...item }));
}

function getInteractTypeLabel(interactType) {
  return INTERACT_TYPE_LABELS[toNum(interactType)] || '';
}

function normalizeTimestampSec(raw) {
  const num = toNum(raw);
  if (!num) return 0;
  return num > 1e12 ? Math.floor(num / 1000) : num;
}

function normalizeFarmSocialEvents(rawEvents = [], nowSec = Math.floor(Date.now() / 1000), options = {}) {
  const resolver = typeof options?.resolveOwnerName === 'function' ? options.resolveOwnerName : null;
  const list = [];
  for (const ev of Array.isArray(rawEvents) ? rawEvents : []) {
    const itemId = toNum(ev?.item_id ?? ev?.itemId);
    if (itemId <= 0) continue;
    const expireAt = normalizeTimestampSec(ev?.expire_at ?? ev?.expireAt);
    const stateUntil = normalizeTimestampSec(ev?.state_until ?? ev?.stateUntil);
    if (expireAt > 0 && expireAt <= nowSec) continue;
    const meta = getIntimacyItemMeta(itemId);
    const ownerId = toNum(ev?.owner_id ?? ev?.ownerId);
    const ownerName = ownerId > 0 && resolver ? String(resolver(ownerId) || '').trim() : '';
    list.push({
      itemId,
      itemName: meta?.name || `道具#${itemId}`,
      ownerId,
      ownerName,
      putTime: normalizeTimestampSec(ev?.put_time ?? ev?.putTime),
      expireAt,
      phase: toNum(ev?.phase),
      stateAt: normalizeTimestampSec(ev?.state_at ?? ev?.stateAt),
      stateUntil,
      clearActionLabel: meta?.clearActionLabel || '清理',
    });
  }
  return list;
}

// 新旧客户端分别在 crop_social_events 和 social_items 返回作物上的社交道具。
function hasLandSocialItem(plant, ids = FRIEND_LAND_MUTEX_ITEM_IDS) {
  return [plant?.crop_social_events, plant?.social_items].some(entries =>
    Array.isArray(entries) && entries.some(entry => ids.has(Number(entry?.item_id))));
}

function normalizeCropSocialEvents(rawEvents = [], options = {}) {
  const resolver = typeof options?.resolveOwnerName === 'function' ? options.resolveOwnerName : null;
  const list = [];
  for (const ev of Array.isArray(rawEvents) ? rawEvents : []) {
    const itemId = toNum(ev?.item_id ?? ev?.itemId);
    if (itemId <= 0) continue;
    const meta = getIntimacyItemMeta(itemId);
    const ownerId = toNum(ev?.owner_id ?? ev?.ownerId);
    const ownerName = ownerId > 0 && resolver ? String(resolver(ownerId) || '').trim() : '';
    list.push({
      itemId,
      itemName: meta?.name || `道具#${itemId}`,
      ownerId,
      ownerName,
      putTime: normalizeTimestampSec(ev?.put_time ?? ev?.putTime),
      landId: toNum(ev?.land_id ?? ev?.landId),
    });
  }
  return list;
}

module.exports = {
  hasLandSocialItem,
  INTIMACY_ITEMS,
  FRIEND_LAND_MUTEX_ITEM_IDS,
  INTERACT_TYPE_LABELS,
  getIntimacyItemMeta,
  isIntimacyItem,
  listIntimacyItemMetas,
  getInteractTypeLabel,
  normalizeFarmSocialEvents,
  normalizeCropSocialEvents,
};
