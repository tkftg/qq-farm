/**
 * 访客互动记录服务 - 获取和解析好友互动记录
 *
 * 功能：
 * - 使用既有主路由获取访客记录，异常时不试探其他 RPC
 * - 互动类型识别（偷取/帮忙/捣乱）
 * - 作物名称解析
 */
const {
  getFruitName,
  getItemById,
  getPlantByFruitId,
  getPlantByIdOrSeedId,
  getKnownPlantName,
} = require('../config/gameConfig');
const { getIntimacyItemMeta } = require('../config/intimacy-items');
const { sendMsgAsync, getUserState } = require('../utils/network');
const { types } = require('../utils/proto');
const { logWarn, toNum, toTimeSec, sleep } = require('../utils/utils');

// ---- RPC 路由 ----

// 仅保留已有主路由。不得在错误后改猜 service/method；新路由必须先有
// 当前官方客户端自然流量证据。
const RPC_ROUTE = ['gamepb.interactpb.InteractService', 'InteractRecords'];

// ---- 并发锁与最小间隔 ----

let lastFetchInteractTime = 0;

// 两次请求最小间隔：500ms
const FETCH_INTERACT_MIN_INTERVAL_MS = 500;
const INTERACT_RECORDS_CACHE_MS = 60 * 1000;
// 每个账号使用独立 worker。按场景隔离访客数据，推送后丢弃旧请求结果。
const scenes = new Map();
function invalidateInteractRecords(scene) {
  if ([1, 2, 3].includes(scene)) scenes.delete(scene);
  else scenes.clear();
}

// ---- 互动类型标签（对齐 PC QQ 官方 1~15） ----

const ACTION_LABELS = {
  '1': '偷取作物',
  '2': '帮忙',
  '3': '捣乱',
  '4': '摘取友谊树',
  '5': '助力友谊树',
  '6': '使用互动道具',
  '7': '作物互动道具',
  '8': '赠送牧草',
  '9': '照顾牧场',
  '10': '点赞藏品',
  '11': '照料动物',
  '12': '照料动物触发变异',
  '13': '偷取作物',
  '14': '密友帮收获',
  '15': '密友帮种植',
  100: '餐厅蹭饭', 101: '蹭饭被保安抓住', 102: '偷学菜谱', 103: '打扫餐厅',
  104: '丢垃圾', 105: '餐厅互动道具', 106: '偷师被主人逐出', 107: '偷师被举报逐出',
};

function getActionLabel(actionType) {
  return ACTION_LABELS[actionType] || '互动';
}

// ---- 数据解析 ----

/**
 * 解析互动道具 / 藏品名称
 */
function resolveItemName(itemId) {
  const id = Number(itemId) || 0;
  if (id <= 0) return '';

  const intimacyMeta = getIntimacyItemMeta(id);
  if (intimacyMeta && intimacyMeta.name) return intimacyMeta.name;

  const itemMeta = getItemById(id);
  if (itemMeta && itemMeta.name) return itemMeta.name;

  return `道具#${id}`;
}

/**
 * 构建互动详情文字描述
 */
function buildActionDetail(record) {
  const actionType = Number(record.actionType) || 0;
  const cropCount = Number(record.cropCount) || 0;
  const times = Number(record.times) || 0;
  const parts = [];

  if (actionType === 1 || actionType === 13) {
    // 偷取
    if (record.cropName && cropCount > 0) {
      parts.push(`偷取 ${record.cropName} × ${cropCount}`);
    } else if (record.cropName) {
      parts.push(`偷取 ${record.cropName}`);
    } else if (cropCount > 0) {
      parts.push(`偷取作物 × ${cropCount}`);
    } else {
      parts.push('偷取作物');
    }
  } else if (actionType === 2) {
    // 帮忙
    parts.push(times > 0 ? `帮忙 ${times} 次` : '帮忙');
  } else if (actionType === 3) {
    // 捣乱
    parts.push(times > 0 ? `捣乱 ${times} 次` : '捣乱');
  } else if (actionType === 4) {
    parts.push(times > 0 ? `摘取友谊树果实 × ${times}` : '摘取友谊树果实');
  } else if (actionType === 5) {
    parts.push('助力友谊树升级');
  } else if (actionType === 6) {
    const itemCount = Number(record.putSocialItemNum) || times || 1;
    const itemName = record.socialItemName || '互动道具';
    parts.push(`来你家使用 ${itemName} × ${itemCount}`);
  } else if (actionType === 7) {
    const itemCount = Number(record.putSocialItemNum) || times || 1;
    const itemName = record.socialItemName || '互动道具';
    parts.push(
      record.cropName
        ? `对 ${record.cropName} 使用 ${itemName} × ${itemCount}`
        : `对作物使用 ${itemName} × ${itemCount}`
    );
  } else if (actionType === 8) {
    const feedCount = Number(record.feedItemNum) || times || 1;
    parts.push(`赠送牧草 × ${feedCount}`);
  } else if (actionType === 9) {
    parts.push(times > 0 ? `照顾牧场 ${times} 次` : '照顾牧场');
  } else if (actionType === 10) {
    parts.push(record.likeItemName ? `点赞了藏品「${record.likeItemName}」` : '点赞了藏品');
  } else if (actionType === 11 || actionType === 12) {
    const base = times > 0 ? `照料动物 ${times} 次` : '照料动物';
    parts.push(actionType === 12 || record.strokeTriggered ? `${base}，触发巨大变异` : base);
  } else if (actionType === 14) {
    const base = times > 0 ? `密友帮收获 ${times} 次` : '密友帮收获';
    const coinVal = Number(record.helpPlantCoinValue) || 0;
    parts.push(coinVal > 0 ? `${base}（总价值 ${coinVal} 金币）` : base);
  } else if (actionType === 15) {
    parts.push(times > 0 ? `密友帮种植 ${times} 次` : '密友帮种植');
  } else {
    parts.push(times > 0 ? `互动 ${times} 次` : '互动');
  }

  // 官方协议中字段 11 实际为头像框消息，仅在合理地块编号范围内展示

  return parts.join(' · ');
}

/**
 * 解析作物名称
 */
function resolveCropName(cropId) {
  const id = Number(cropId) || 0;
  if (id <= 0) return '';

  if (getPlantByIdOrSeedId(id)) return getKnownPlantName(id);
  if (getPlantByFruitId(id)) return getFruitName(id);

  return '';
}

/**
 * 标准化互动记录
 */
function normalizeInteractRecord(raw, index = 0, scene = 1) {
  const actionType = toNum(raw && raw.action_type);
  const visitorGid = toNum(raw && raw.visitor_gid);
  const cropId = toNum(raw && raw.crop_id);
  const cropCount = toNum(raw && raw.crop_count);
  const times = toNum(raw && raw.times);
  const level = toNum(scene === 3 ? raw?.restaurant_level : scene === 2 ? raw?.big_farm_level : raw?.level);
  const serverTimeSec = toTimeSec(raw && raw.server_time);
  const putSocialItemId = toNum(raw && raw.put_social_item_id);
  const putSocialItemNum = toNum(raw && raw.put_social_item_num);
  const socialItemName = resolveItemName(putSocialItemId);
  const feedItemId = toNum(raw && raw.feed_item_id);
  const feedItemNum = toNum(raw && raw.feed_item_num);
  const likeItemId = toNum(raw && raw.like_item_id);
  const likeItemName = resolveItemName(likeItemId);
  const strokeAnimalId = toNum(raw && raw.stroke_animal_id);
  const strokeTriggered = !!(raw && raw.stroke_triggered);
  const helpPlantCoinValue = toNum(raw && raw.help_plant_coin_value);

  const cropName = resolveCropName(cropId);
  const nick = String(raw && raw.nick || '').trim() || `GID:${visitorGid}`;
  const avatarUrl = String(raw && raw.avatar_url || '').trim();

  const record = {
    key: `${serverTimeSec || 0}-${visitorGid || 0}-${actionType || 0}-${index}`,
    serverTimeSec,
    serverTimeMs: serverTimeSec > 0 ? serverTimeSec * 1000 : 0,
    actionType,
    actionLabel: getActionLabel(actionType),
    visitorGid,
    nick,
    avatarUrl,
    cropId,
    cropName,
    cropCount,
    times,
    level,
    authorizedStatus: toNum(raw?.authorized_status),
    hostType: toNum(raw?.host_type),
    avatarFrames: (raw?.equip_avatar_frames || []).map(f => ({
      id: String(f.id), type: toNum(f.type), count: toNum(f.count), isNew: !!f.is_new,
      priority: toNum(f.priority), expireTime: toNum(f.expire_time),
    })),
    putSocialItemId,
    putSocialItemNum,
    socialItemName,
    feedItemId,
    feedItemNum,
    likeItemId,
    likeItemName,
    strokeAnimalId,
    strokeTriggered,
    helpPlantCoinValue,
    dishId: toNum(raw?.restaurant_dish_id),
    studyStart: toNum(raw?.restaurant_study_start),
    studyEnd: toNum(raw?.restaurant_study_end),
    studyPhase: toNum(raw?.restaurant_study_phase),
  };

  record.actionDetail = buildActionDetail(record);
  if (scene === 3 && actionType >= 100) {
    const detail = [record.actionLabel];
    if (record.dishId) detail.push(require('./restaurant-analyzer').getDishName(record.dishId));
    if (socialItemName && putSocialItemId) detail.push(socialItemName);
    if (times || putSocialItemNum) detail.push('×' + (times || putSocialItemNum));
    record.actionDetail = detail.join(' · ');
  }
  return record;
}

// 与 InteractRecordControl 一致，双发时仅用 V1，避免重复计数。
// protobufjs 的 int64 map 键可能为 8 字节哈希，优先用资料本身的 gid 关联。
function visitorRows(reply) {
  if (!reply?.records_v1?.length) return reply?.records || [];
  const operators = new Map(Object.entries(reply.operators || {}).map(([key, value]) =>
    [Number(value.gid) ? String(value.gid) : /^\d+$/.test(key) ? key : require('protobufjs').util.longFromHash(key).toString(), value]));
  return reply.records_v1.flatMap(row => {
    const person = operators.get(String(row.operator_gid));
    if (!person) return [];
    const p = row.params || {};
    const steal = p.steal_params || p.ranch_steal_params;
    const social = p.put_social_item_params || p.restaurant_send_flower_params;
    const study = p.restaurant_study_params || p.restaurant_study_learn_params;
    const value = steal || social || p.feed_params || p.like_params || p.stroke_params
      || p.help_harvest_params || study || p.default_params;
    return [{
      ...person, server_time: row.time, action_type: row.interact_type,
      visitor_gid: row.operator_gid, nick: person.nickname, times: value?.count,
      crop_id: steal?.item_id, crop_count: steal?.item_num,
      put_social_item_id: social?.item_id, put_social_item_num: social?.item_num || social?.count,
      feed_item_id: p.feed_params?.item_id, feed_item_num: p.feed_params?.item_num,
      like_item_id: p.like_params?.item_id, stroke_animal_id: p.stroke_params?.animal_id,
      stroke_triggered: p.stroke_params?.triggered, help_plant_coin_value: p.help_harvest_params?.coin_value,
      restaurant_dish_id: study?.dish_id, restaurant_study_start: study?.start,
      restaurant_study_end: study?.end, restaurant_study_phase: study?.phase,
    }];
  });
}

// ---- RPC 调用 ----

/**
 * 获取互动记录（单路由，未知错误立即停手）
 */
async function fetchInteractReply(scene) {
  if (!types.InteractRecordsRequest || !types.InteractRecordsReply) {
    throw new Error('访客记录 proto 未加载');
  }

  // 最小间隔检查
  const now = Date.now();
  const elapsed = now - lastFetchInteractTime;
  if (elapsed < FETCH_INTERACT_MIN_INTERVAL_MS) {
    await sleep(FETCH_INTERACT_MIN_INTERVAL_MS - elapsed);
  }

  lastFetchInteractTime = Date.now();

  const request = types.InteractRecordsRequest.encode(
    types.InteractRecordsRequest.create({ global_scene_id: scene })
  ).finish();

  const [service, method] = RPC_ROUTE;
  try {
    const { body } = await sendMsgAsync(service, method, request);
    return types.InteractRecordsReply.decode(body);
  } catch (err) {
    logWarn('好友', `访客记录读取失败，已停止且不尝试其他 RPC: ${err.message}`, {
      module: 'friend',
      event: 'interact_records',
      result: 'error',
    });
    throw new Error('访客记录接口当前不可用，已停止请求');
  }
}

// ---- 主入口 ----

/**
 * 获取并标准化互动记录列表
 * 按时间降序 → 访客ID降序 → 操作类型降序排列
 */
async function getInteractRecords(scene = 1) {
  if (![1, 2, 3].includes(scene)) throw new Error('访客场景无效');
  if (scene !== 1 && !require('./scene-state').canPlay(getUserState?.(), scene)) throw new Error('该场景未解锁或已关闭');
  if (!scenes.has(scene)) scenes.set(scene, {});
  const state = scenes.get(scene);
  const now = Date.now();
  if (state.records && now - state.cachedAt < INTERACT_RECORDS_CACHE_MS) {
    return state.records;
  }
  if (state.pending) return state.pending;
  if (now < state.retryAfter) {
    throw new Error('访客记录接口暂停请求，请稍后再试');
  }

  const pending = (async () => {
    try {
      const reply = await fetchInteractReply(scene);
      const records = visitorRows(reply);
      const normalized = records
        .map((raw, idx) => normalizeInteractRecord(raw, idx, scene))
        .sort(
          (a, b) =>
            b.serverTimeSec - a.serverTimeSec ||
            b.visitorGid - a.visitorGid ||
            b.actionType - a.actionType
        );
      state.records = normalized;
      state.cachedAt = Date.now();
      state.retryAfter = 0;
      return normalized;
    } catch (err) {
      state.retryAfter = Date.now() + INTERACT_RECORDS_CACHE_MS;
      throw err;
    }
  })();

  state.pending = pending;
  try {
    return await pending;
  } finally {
    if (state.pending === pending) state.pending = null;
  }
}

module.exports = {
  INTERACT_RECORDS_CACHE_MS,
  getActionLabel,
  buildActionDetail,
  invalidateInteractRecords,
  normalizeInteractRecord,
  visitorRows,
  getInteractRecords,
};
