/**
 * 邀友兑好礼（FriendRecallUI / BDLink，2026121600 族）服务
 *
 * 协议与静态资源对照 PC QQ 小游戏最新展开源码（game.js / BDLinkMainUI）及线上 ActivityService 实测：
 * - 根活动：2026121600（type=1）
 * - 邀友进度与加赠子节点：2026121601（type=34，uid='FriendRecallUI'，ActivityNode field 131 ActivityBodyInviteGift）
 *   Operate cmd=110（INVITE_GIFT_CLAIM_ALL），请求 field 210 {}，回包 field 210 { claimed_tier_ids, awards }
 *   Operate cmd=111（INVITE_GIFT_GET_RELATIONS），请求 field 211 {}，回包 field 211 { invitee, invitees }
 * - 道具兑换商店子节点：2026121602（type=3，ActivityNode field 102 ActivityBodyShop）
 *   Operate cmd=1（SHOP_BUY），请求 field 101 { goods_id, count }，回包 field 101 { awards, costs }
 * - 实物兑换商店子节点：2026121603（type=35，ActivityNode field 132 ActivityBodyGiftShop）
 *   Operate cmd=120（GIFT_SHOP_BUY），请求 field 220 { goods_id }，回包 field 220 { awards, costs, goods }
 *   Operate cmd=121（GIFT_SHOP_GET_EXCHANGE_RECORD），请求 field 221 {}，回包 field 221 { records }
 */

const { sendMsgAsync, getWs, isConnected } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, log } = require('../utils/utils');
const { getItemById, getItemImageById } = require('../config/gameConfig');

const INVITE_GIFT_ROOT_ACTIVITY_ID = 2026121600;
const INVITE_GIFT_MAIN_ACTIVITY_ID = 2026121601;
const INVITE_GIFT_ITEM_SHOP_ACTIVITY_ID = 2026121602;
const INVITE_GIFT_GIFT_SHOP_ACTIVITY_ID = 2026121603;
const INVITE_GIFT_ACTIVITY_UID = 'FriendRecallUI';
const INVITE_GIFT_TICKET_ITEM_ID = 1050;

const TIER_STATUS_NOT_ARRIVED = 0;
const TIER_STATUS_CAN_CLAIM = 1;
const TIER_STATUS_CLAIMED = 2;

const OPERATIONS = {
  claimAllTiers: [INVITE_GIFT_MAIN_ACTIVITY_ID, 110, 'invite_gift_claim_all'],
  relations: [INVITE_GIFT_MAIN_ACTIVITY_ID, 111, 'invite_gift_get_relations'],
  buyShopItem: [INVITE_GIFT_ITEM_SHOP_ACTIVITY_ID, 1, 'shop_buy'],
  buyGiftItem: [INVITE_GIFT_GIFT_SHOP_ACTIVITY_ID, 120, 'gift_shop_buy'],
  records: [INVITE_GIFT_GIFT_SHOP_ACTIVITY_ID, 121, 'gift_shop_get_exchange_record'],
};

const QUERY_KINDS = new Set(['relations', 'records']);
const MANUAL_ACTIONS = new Set(['claimAllTiers', 'buyShopItem', 'buyGiftItem']);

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

function normalizeItem(raw) {
  const itemId = num64(raw?.id ?? raw?.itemId);
  const count = num64(raw?.count);
  if (itemId <= 0 || count <= 0) return null;
  const meta = getItemById(itemId);
  const fallbackName = itemId === INVITE_GIFT_TICKET_ITEM_ID ? '邀友活动兑换券' : `物品 #${itemId}`;
  return {
    itemId,
    count,
    itemName: trimTo(meta?.name, 40) || fallbackName,
    image: getItemImageById(itemId) || '',
  };
}

function summarizeAwards(rawAwards) {
  const merged = new Map();
  for (const raw of list(rawAwards)) {
    const item = normalizeItem(raw);
    if (!item) continue;
    const prev = merged.get(item.itemId);
    if (prev) prev.count += item.count;
    else merged.set(item.itemId, { ...item });
  }
  return [...merged.values()];
}

function parseListRootNode(reply) {
  const groups = list(reply?.groups);
  for (const node of groups) {
    const act = node?.activity || node;
    const id = num64(act?.id);
    const parentId = num64(act?.parent_id);
    if (id === INVITE_GIFT_ROOT_ACTIVITY_ID && parentId === 0) {
      return {
        id,
        parentId,
        type: num64(act?.type),
        title: trimTo(act?.title, 60) || '邀友兑好礼',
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

function timingOf(rootNode, nowSec) {
  const startTime = num64(rootNode?.startTime);
  const endTime = num64(rootNode?.endTime);
  let phase = 'open';
  if (endTime > 0 && nowSec >= endTime) phase = 'ended';
  else if (startTime > 0 && nowSec < startTime) phase = 'beforeStart';
  return { startTime, endTime, phase };
}

function assertTimingOpen(timing) {
  if (timing.phase === 'ended') {
    fail('INVITE_GIFT_ENDED', '邀友兑好礼已过截止时间，活动已结束');
  }
  if (timing.phase === 'beforeStart') {
    fail('INVITE_GIFT_UNAVAILABLE', '邀友兑好礼尚未开始，暂不可用');
  }
}

function decodeInviteGiftGroup(rawBody) {
  if (!rawBody || !types.InviteGiftGetGroupReply) return null;
  const reply = types.InviteGiftGetGroupReply.decode(
    Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody),
  );
  const group = reply?.group;
  if (!group || num64(group.head?.activity_id) !== INVITE_GIFT_ROOT_ACTIVITY_ID) return null;
  const children = list(group.children);
  const mainNode = children.find(c => num64(c?.head?.activity_id) === INVITE_GIFT_MAIN_ACTIVITY_ID) || null;
  const itemShopNode = children.find(c => num64(c?.head?.activity_id) === INVITE_GIFT_ITEM_SHOP_ACTIVITY_ID) || null;
  const giftShopNode = children.find(c => num64(c?.head?.activity_id) === INVITE_GIFT_GIFT_SHOP_ACTIVITY_ID) || null;
  return {
    head: group.head,
    mainNode,
    itemShopNode,
    giftShopNode,
    inviteGift: mainNode?.invite_gift || null,
    shop: itemShopNode?.shop || null,
    giftShop: giftShopNode?.gift_shop || null,
  };
}

function tierStatusLabel(status) {
  if (status === TIER_STATUS_CAN_CLAIM) return '可领取';
  if (status === TIER_STATUS_CLAIMED) return '已领取';
  return '未达成';
}

function normalizeInviteGiftBody(body) {
  const validInvites = num64(body?.valid_invites);
  const tiers = list(body?.tiers)
    .filter(Boolean)
    .map((tier) => {
      const tierId = num64(tier.tier_id);
      const requiredInvites = num64(tier.required_invites);
      const status = num64(tier.status);
      const rewards = list(tier.reward).map(normalizeItem).filter(Boolean);
      return {
        tierId,
        requiredInvites,
        status,
        statusLabel: tierStatusLabel(status),
        canClaim: status === TIER_STATUS_CAN_CLAIM,
        claimed: status === TIER_STATUS_CLAIMED,
        rewards,
      };
    })
    .sort((a, b) => a.requiredInvites - b.requiredInvites || a.tierId - b.tierId);

  const conds = list(body?.conds)
    .filter(Boolean)
    .map(cond => ({
      inviteeType: num64(cond.invitee_type),
      params: list(cond.params).map(num64),
    }));

  const claimableTierCount = tiers.filter(t => t.canClaim).length;

  return {
    activityId: INVITE_GIFT_MAIN_ACTIVITY_ID,
    validInvites,
    claimableTierCount,
    hasClaimable: claimableTierCount > 0,
    tiers,
    conds,
  };
}

function normalizeItemShopGoods(shopNode, rawShop, ticketCount) {
  const head = shopNode?.head || null;
  const items = list(rawShop?.goods)
    .filter(Boolean)
    .map((g) => {
      const id = num64(g.id);
      const goodsItems = list(g.item).map(normalizeItem).filter(Boolean);
      const costs = list(g.cost).map(normalizeItem).filter(Boolean);
      const primaryItem = goodsItems[0] || null;
      const primaryCost = costs[0] || null;
      const purchaseLimit = num64(g.purchase_limit);
      const purchasedCount = num64(g.purchased_count);
      const remaining = purchaseLimit > 0 ? Math.max(0, purchaseLimit - purchasedCount) : -1;
      const soldOut = purchaseLimit > 0 && remaining === 0;
      const costItemId = primaryCost?.itemId || INVITE_GIFT_TICKET_ITEM_ID;
      const costCount = primaryCost?.count || 0;
      const affordable = costItemId === INVITE_GIFT_TICKET_ITEM_ID ? ticketCount >= costCount : true;

      return {
        id,
        order: num64(g.order),
        name: trimTo(g.name, 60) || primaryItem?.itemName || `商品 #${id}`,
        desc: trimTo(g.desc, 160),
        itemId: primaryItem?.itemId || 0,
        itemCount: primaryItem?.count || 1,
        image: primaryItem?.image || '',
        items: goodsItems,
        costItemId,
        costItemName: primaryCost?.itemName || '邀友活动兑换券',
        costItemImage: primaryCost?.image || getItemImageById(costItemId) || '',
        costCount,
        costs,
        purchaseLimit,
        purchasedCount,
        remaining,
        soldOut,
        affordable,
        canBuy: !soldOut && affordable,
        categoryTag: trimTo(g.category_tag, 40),
      };
    })
    .sort((a, b) => a.order - b.order || a.id - b.id);

  return {
    activityId: num64(head?.activity_id) || INVITE_GIFT_ITEM_SHOP_ACTIVITY_ID,
    startTime: num64(head?.begin_time),
    endTime: num64(head?.end_time),
    goods: items,
  };
}

function normalizeGiftShopGoods(giftShopNode, rawGiftShop, ticketCount) {
  const head = giftShopNode?.head || null;
  const items = list(rawGiftShop?.goods)
    .filter(Boolean)
    .map((g) => {
      const id = num64(g.id);
      const itemId = num64(g.item_id);
      const itemMeta = itemId > 0 ? getItemById(itemId) : null;
      const costItemId = num64(g.cost_item_id) || INVITE_GIFT_TICKET_ITEM_ID;
      const costMeta = getItemById(costItemId);
      const costCount = num64(g.cost_count);
      const stock = Math.max(0, num64(g.stock));
      const purchasedCount = Math.max(0, num64(g.purchased_count));
      const purchaseLimit = Math.max(0, num64(g.purchase_limit));
      const quotaMode = num64(g.quota_mode);
      const exchanged = purchaseLimit > 0 && purchasedCount >= purchaseLimit;
      const soldOut = stock <= 0;
      const affordable = costItemId === INVITE_GIFT_TICKET_ITEM_ID ? ticketCount >= costCount : true;
      const restocks = list(g.restocks)
        .filter(Boolean)
        .map(r => ({
          roundId: num64(r.round_id),
          startTime: num64(r.start_time),
          stock: Math.max(0, num64(r.stock)),
        }))
        .sort((a, b) => a.startTime - b.startTime || a.roundId - b.roundId);

      return {
        id,
        order: num64(g.order),
        name: trimTo(g.name, 60) || trimTo(itemMeta?.name, 60) || `实物商品 #${id}`,
        desc: trimTo(itemMeta?.desc, 200),
        itemId,
        itemCount: 1,
        image: (itemId > 0 ? getItemImageById(itemId) : '') || '',
        costItemId,
        costItemName: trimTo(costMeta?.name, 40) || '邀友活动兑换券',
        costItemImage: getItemImageById(costItemId) || '',
        costCount,
        stock,
        purchasedCount,
        purchaseLimit,
        quotaMode,
        nextRestockTime: num64(g.next_restock_time),
        restocks,
        exchanged,
        soldOut,
        affordable,
        canBuy: !exchanged && !soldOut && affordable,
      };
    })
    .sort((a, b) => a.order - b.order || a.id - b.id);

  return {
    activityId: num64(head?.activity_id) || INVITE_GIFT_GIFT_SHOP_ACTIVITY_ID,
    startTime: num64(head?.begin_time),
    endTime: num64(head?.end_time),
    goods: items,
  };
}

function defaultDeps() {
  const warehouse = require('./warehouse');
  return {
    sendMsgAsync,
    getWs,
    isConnected,
    getBag: warehouse.getBag,
    getBagItems: warehouse.getBagItems,
    now: Date.now,
  };
}

let inFlightLease = null;

function acquireLease() {
  if (inFlightLease) return null;
  inFlightLease = Symbol('invite-gift');
  return inFlightLease;
}

function releaseLease(token) {
  if (token && inFlightLease === token) inFlightLease = null;
}

function assertConnectionStable(deps, initialWs) {
  const ready = typeof deps.isConnected === 'function' ? deps.isConnected() : true;
  if (!ready) {
    fail('INVITE_GIFT_UNAVAILABLE', '账号未就绪或连接已断开，请稍后重试');
  }
  if (typeof deps.getWs === 'function' && initialWs !== undefined && deps.getWs() !== initialWs) {
    fail('INVITE_GIFT_UNAVAILABLE', '连接状态已变化，请重新发起');
  }
}

async function fetchListRoot(deps) {
  const req = types.ActivityListRequest.encode(types.ActivityListRequest.create({ game_scene_id: 1 })).finish();
  const { body } = await deps.sendMsgAsync('gamepb.activitypb.ActivityService', 'List', req);
  const reply = require('./activity-scenes').filterActivityList(types.ActivityListReply.decode(body));
  const root = parseListRootNode(reply);
  if (!root) {
    // 保留固定短语「未由当前 ActivityService.List 下发」供路由识别下架状态
    fail('INVITE_GIFT_UNAVAILABLE', '邀友兑好礼未由当前 ActivityService.List 下发');
  }
  return root;
}

async function fetchInviteGiftGroup(deps) {
  let lastErr = null;
  for (const uid of [INVITE_GIFT_ACTIVITY_UID, '']) {
    try {
      const req = types.ActivityGetGroupRequest.encode(
        types.ActivityGetGroupRequest.create({
          id: INVITE_GIFT_ROOT_ACTIVITY_ID,
          uid,
        }),
      ).finish();
      const { body } = await deps.sendMsgAsync('gamepb.activitypb.ActivityService', 'GetGroup', req);
      const decoded = decodeInviteGiftGroup(body);
      if (decoded && (decoded.inviteGift || decoded.shop || decoded.giftShop)) {
        return decoded;
      }
    } catch (err) {
      lastErr = err;
    }
  }
  if (lastErr) throw lastErr;
  fail('INVITE_GIFT_UNAVAILABLE', '服务端未返回邀友兑好礼活动数据');
}

async function sendInviteGiftOperate(operation, params, deps) {
  const [targetId, cmd, selector] = operation;
  const payload = { id: toLong(targetId), cmd };
  if (selector) {
    payload[selector] = params || {};
  }
  const req = types.InviteGiftOperateRequest.encode(
    types.InviteGiftOperateRequest.create(payload),
  ).finish();
  const { body } = await deps.sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', req);
  const reply = types.InviteGiftOperateReply.decode(body);
  if (num64(reply.id) !== targetId || num64(reply.cmd) !== cmd) {
    const err = new Error('邀友兑好礼活动响应不匹配，请刷新核对结果');
    err.code = 'INVITE_GIFT_REPLY_MISMATCH';
    throw err;
  }
  return reply;
}

async function readTicketInventory(deps) {
  if (typeof deps.getBag !== 'function' || typeof deps.getBagItems !== 'function') {
    return { available: false, ticketCount: 0 };
  }
  try {
    const bag = await deps.getBag();
    let ticketCount = 0;
    for (const item of list(deps.getBagItems(bag))) {
      if (num64(item?.id) === INVITE_GIFT_TICKET_ITEM_ID) {
        ticketCount += Math.max(0, num64(item?.count));
      }
    }
    return { available: true, ticketCount };
  } catch {
    return { available: false, ticketCount: 0 };
  }
}

function summarizeSnapshot({ root, decoded, inventory, timing }) {
  const ticketMeta = getItemById(INVITE_GIFT_TICKET_ITEM_ID);
  const inviteGift = normalizeInviteGiftBody(decoded.inviteGift);
  const itemShop = normalizeItemShopGoods(decoded.itemShopNode, decoded.shop, inventory.ticketCount);
  const giftShop = normalizeGiftShopGoods(decoded.giftShopNode, decoded.giftShop, inventory.ticketCount);
  const tips = parseTips(decoded.mainNode?.head?.payload || decoded.head?.payload);

  return {
    activityId: INVITE_GIFT_ROOT_ACTIVITY_ID,
    mainActivityId: INVITE_GIFT_MAIN_ACTIVITY_ID,
    itemShopActivityId: INVITE_GIFT_ITEM_SHOP_ACTIVITY_ID,
    giftShopActivityId: INVITE_GIFT_GIFT_SHOP_ACTIVITY_ID,
    title: root.title || '邀友兑好礼',
    timing,
    ticket: {
      itemId: INVITE_GIFT_TICKET_ITEM_ID,
      itemName: trimTo(ticketMeta?.name, 40) || '邀友活动兑换券',
      image: getItemImageById(INVITE_GIFT_TICKET_ITEM_ID) || '',
      count: inventory.ticketCount,
      available: inventory.available,
    },
    inviteGift,
    itemShop,
    giftShop,
    rulesTitle: tips.title,
    rules: tips.lines,
  };
}

async function getInviteGiftActivity(customDeps = {}) {
  const deps = { ...defaultDeps(), ...customDeps };
  const initialWs = typeof deps.getWs === 'function' ? deps.getWs() : undefined;
  assertConnectionStable(deps, initialWs);

  const nowSec = Math.floor((typeof deps.now === 'function' ? deps.now() : Date.now()) / 1000);
  const root = await fetchListRoot(deps);
  assertConnectionStable(deps, initialWs);
  const timing = timingOf(root, nowSec);
  assertTimingOpen(timing);

  const decoded = await fetchInviteGiftGroup(deps);
  assertConnectionStable(deps, initialWs);
  const inventory = await readTicketInventory(deps);
  const snapshot = summarizeSnapshot({ root, decoded, inventory, timing });

  log('活动', '邀友兑好礼只读状态刷新', {
    module: 'activity',
    event: 'invite_gift_activity_read',
    activityId: INVITE_GIFT_ROOT_ACTIVITY_ID,
    validInvites: snapshot.inviteGift.validInvites,
    ticketCount: snapshot.ticket.count,
    claimableTierCount: snapshot.inviteGift.claimableTierCount,
  });

  return snapshot;
}

function inviteeTypeLabel(type) {
  if (num64(type) === 1) return '新用户';
  if (num64(type) === 2) return '回流用户';
  return '受邀好友';
}

async function queryInviteGift(kind, customDeps = {}) {
  if (!QUERY_KINDS.has(kind)) {
    fail('INVITE_GIFT_INVALID_INPUT', `不支持的查询类型: ${kind || '(空)'}`);
  }
  const deps = { ...defaultDeps(), ...customDeps };
  const initialWs = typeof deps.getWs === 'function' ? deps.getWs() : undefined;
  assertConnectionStable(deps, initialWs);

  const nowSec = Math.floor((typeof deps.now === 'function' ? deps.now() : Date.now()) / 1000);
  const root = await fetchListRoot(deps);
  assertConnectionStable(deps, initialWs);
  assertTimingOpen(timingOf(root, nowSec));

  if (kind === 'relations') {
    const reply = await sendInviteGiftOperate(OPERATIONS.relations, {}, deps);
    const rsp = reply?.invite_gift_get_relations || {};
    const inviterRaw = rsp.invitee || null;
    const inviter = inviterRaw && num64(inviterRaw.inviter_gid) > 0
      ? {
          gid: num64(inviterRaw.inviter_gid),
          name: trimTo(inviterRaw.inviter_name, 60) || `好友 #${num64(inviterRaw.inviter_gid)}`,
          avatarUrl: trimTo(inviterRaw.inviter_avatar_url, 400),
          inviteeType: num64(inviterRaw.invitee_type),
          inviteeTypeLabel: inviteeTypeLabel(inviterRaw.invitee_type),
        }
      : null;
    const invitees = list(rsp.invitees)
      .filter(Boolean)
      .map(item => ({
        gid: num64(item.invitee_gid),
        inviteeType: num64(item.invitee_type),
        inviteeTypeLabel: inviteeTypeLabel(item.invitee_type),
        name: trimTo(item.name, 60) || `好友 #${num64(item.invitee_gid)}`,
        avatarUrl: trimTo(item.avatar_url, 400),
        level: num64(item.level),
      }));
    return { ok: true, kind, inviter, invitees };
  }

  // kind === 'records'
  const reply = await sendInviteGiftOperate(OPERATIONS.records, {}, deps);
  const rsp = reply?.gift_shop_get_exchange_record || {};
  const records = list(rsp.records)
    .filter(Boolean)
    .map((rec) => {
      const normalized = normalizeItem(rec.item);
      const count = num64(rec.count) || normalized?.count || 1;
      return {
        goodsId: num64(rec.goods_id),
        count,
        itemId: normalized?.itemId || num64(rec.item?.id),
        itemName: normalized?.itemName || `商品 #${num64(rec.goods_id)}`,
        image: normalized?.image || '',
      };
    });
  return { ok: true, kind, records };
}

async function operateInviteGift(action, input = {}, customDeps = {}) {
  if (!MANUAL_ACTIONS.has(action)) {
    fail('INVITE_GIFT_INVALID_INPUT', `不支持的操作: ${action || '(空)'}`);
  }
  const safeInput = input && typeof input === 'object' ? input : {};
  const lease = acquireLease();
  if (!lease) {
    fail('INVITE_GIFT_BUSY', '邀友兑好礼操作正在进行中，请稍后重试');
  }

  const deps = { ...defaultDeps(), ...customDeps };
  const initialWs = typeof deps.getWs === 'function' ? deps.getWs() : undefined;

  try {
    assertConnectionStable(deps, initialWs);
    const nowSec = Math.floor((typeof deps.now === 'function' ? deps.now() : Date.now()) / 1000);
    const root = await fetchListRoot(deps);
    assertConnectionStable(deps, initialWs);
    assertTimingOpen(timingOf(root, nowSec));

    const decoded = await fetchInviteGiftGroup(deps);
    assertConnectionStable(deps, initialWs);
    const inventory = await readTicketInventory(deps);

    if (action === 'claimAllTiers') {
      const inviteGift = normalizeInviteGiftBody(decoded.inviteGift);
      if (!inviteGift.hasClaimable) {
        fail('INVITE_GIFT_NO_CLAIMABLE', '当前没有可领取的邀友加赠档位');
      }
      const reply = await sendInviteGiftOperate(OPERATIONS.claimAllTiers, {}, deps);
      const rsp = reply?.invite_gift_claim_all;
      if (!rsp) {
        return { action, ok: false, outcome: 'unknown', command: 110, error: '领奖回复缺少明细数据，请刷新确认' };
      }
      const claimedTierIds = list(rsp.claimed_tier_ids).map(num64).filter(id => id > 0);
      const awards = summarizeAwards(rsp.awards);
      const summaryText = awards.length > 0
        ? awards.map(a => `${a.itemName}×${a.count}`).join('、')
        : `共 ${claimedTierIds.length} 档奖励`;
      log('活动', `邀友兑好礼领取加赠成功: ${summaryText}`, {
        module: 'activity', event: 'invite_gift_claim_all', action, command: 110, claimedTierIds,
      });
      return {
        action,
        ok: true,
        command: 110,
        claimedTierIds,
        rewards: awards,
        message: `成功领取邀友加赠：${summaryText}`,
      };
    }

    if (action === 'buyShopItem') {
      const goodsId = inputPositiveInt(safeInput.goodsId, 100000);
      const count = safeInput.count == null ? 1 : inputPositiveInt(safeInput.count, 99);
      if (!Number.isInteger(goodsId)) {
        fail('INVITE_GIFT_INVALID_INPUT', '请输入有效的道具商品编号');
      }
      if (!Number.isInteger(count)) {
        fail('INVITE_GIFT_INVALID_INPUT', '兑换数量必须为 1~99 的正整数');
      }
      const itemShop = normalizeItemShopGoods(decoded.itemShopNode, decoded.shop, inventory.ticketCount);
      const goods = itemShop.goods.find(g => g.id === goodsId);
      if (!goods) {
        fail('INVITE_GIFT_GOODS_NOT_FOUND', `未找到道具商品 #${goodsId}`);
      }
      if (goods.soldOut || (goods.remaining >= 0 && count > goods.remaining)) {
        fail('INVITE_GIFT_LIMIT_REACHED', `${goods.name} 剩余可兑换次数不足`);
      }
      if (inventory.available && goods.costItemId === INVITE_GIFT_TICKET_ITEM_ID) {
        const need = goods.costCount * count;
        if (inventory.ticketCount < need) {
          fail('INVITE_GIFT_NO_TICKET', `${goods.costItemName}不足（需要 ${need}，当前 ${inventory.ticketCount}）`);
        }
      }
      const reply = await sendInviteGiftOperate(
        OPERATIONS.buyShopItem,
        { goods_id: toLong(goodsId), count: toLong(count) },
        deps,
      );
      const rsp = reply?.shop_buy;
      if (!rsp) {
        return { action, ok: false, outcome: 'unknown', command: 1, error: '道具兑换回复缺少明细数据，请刷新确认' };
      }
      const awards = summarizeAwards(rsp.awards);
      const costs = summarizeAwards(rsp.costs);
      const summaryText = awards.length > 0
        ? awards.map(a => `${a.itemName}×${a.count}`).join('、')
        : `${goods.name}×${count}`;
      log('活动', `邀友兑好礼兑换道具成功: ${summaryText}`, {
        module: 'activity', event: 'invite_gift_shop_buy', action, command: 1, goodsId, count,
      });
      return {
        action,
        ok: true,
        command: 1,
        goodsId,
        count,
        rewards: awards,
        costs,
        message: `成功兑换：${summaryText}`,
      };
    }

    // action === 'buyGiftItem'
    const goodsId = inputPositiveInt(safeInput.goodsId, 100000);
    if (!Number.isInteger(goodsId)) {
      fail('INVITE_GIFT_INVALID_INPUT', '请输入有效的实物商品编号');
    }
    const giftShop = normalizeGiftShopGoods(decoded.giftShopNode, decoded.giftShop, inventory.ticketCount);
    const goods = giftShop.goods.find(g => g.id === goodsId);
    if (!goods) {
      fail('INVITE_GIFT_GOODS_NOT_FOUND', `未找到实物商品 #${goodsId}`);
    }
    if (goods.exchanged) {
      fail('INVITE_GIFT_LIMIT_REACHED', `${goods.name} 已兑换过，每人限兑 1 次`);
    }
    if (goods.soldOut) {
      fail('INVITE_GIFT_SOLD_OUT', `${goods.name} 当前暂无库存，请留意补货时间`);
    }
    if (inventory.available && goods.costItemId === INVITE_GIFT_TICKET_ITEM_ID && inventory.ticketCount < goods.costCount) {
      fail('INVITE_GIFT_NO_TICKET', `${goods.costItemName}不足（需要 ${goods.costCount}，当前 ${inventory.ticketCount}）`);
    }

    const reply = await sendInviteGiftOperate(
      OPERATIONS.buyGiftItem,
      { goods_id: toLong(goodsId) },
      deps,
    );
    const rsp = reply?.gift_shop_buy;
    if (!rsp) {
      return { action, ok: false, outcome: 'unknown', command: 120, error: '实物兑换回复缺少明细数据，请刷新确认' };
    }
    const awards = summarizeAwards(rsp.awards);
    const costs = summarizeAwards(rsp.costs);
    const summaryText = awards.length > 0
      ? awards.map(a => `${a.itemName}×${a.count}`).join('、')
      : goods.name;
    log('活动', `邀友兑好礼兑换实物礼包成功: ${summaryText}`, {
      module: 'activity', event: 'invite_gift_buy_real', action, command: 120, goodsId,
    });
    return {
      action,
      ok: true,
      command: 120,
      goodsId,
      rewards: awards,
      costs,
      message: `成功兑换实物礼包：${summaryText}（请前往仓库查收礼包）`,
    };
  } finally {
    releaseLease(lease);
  }
}

module.exports = {
  INVITE_GIFT_ROOT_ACTIVITY_ID,
  INVITE_GIFT_MAIN_ACTIVITY_ID,
  INVITE_GIFT_ITEM_SHOP_ACTIVITY_ID,
  INVITE_GIFT_GIFT_SHOP_ACTIVITY_ID,
  INVITE_GIFT_ACTIVITY_UID,
  INVITE_GIFT_TICKET_ITEM_ID,
  TIER_STATUS_NOT_ARRIVED,
  TIER_STATUS_CAN_CLAIM,
  TIER_STATUS_CLAIMED,
  OPERATIONS,
  QUERY_KINDS,
  MANUAL_ACTIONS,
  decodeInviteGiftGroup,
  normalizeInviteGiftBody,
  normalizeItemShopGoods,
  normalizeGiftShopGoods,
  getInviteGiftActivity,
  queryInviteGift,
  operateInviteGift,
};
