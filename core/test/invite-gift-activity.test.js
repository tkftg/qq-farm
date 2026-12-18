const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { loadConfigs, getItemById, getItemImageById } = require('../src/config/gameConfig');
const { loadProto, types } = require('../src/utils/proto');
const activity = require('../src/services/activity');
const {
  INVITE_GIFT_ROOT_ACTIVITY_ID,
  INVITE_GIFT_MAIN_ACTIVITY_ID,
  INVITE_GIFT_ITEM_SHOP_ACTIVITY_ID,
  INVITE_GIFT_GIFT_SHOP_ACTIVITY_ID,
  INVITE_GIFT_TICKET_ITEM_ID,
  decodeInviteGiftGroup,
  getInviteGiftActivity,
  queryInviteGift,
  operateInviteGift,
} = require('../src/services/invite-gift-activity');
const { selectUnknownOnlineActivities } = require('../src/controllers/admin-activity-update-routes');

function encodeListReply(endTimeOffsetSec = 86400) {
  const nowSec = Math.floor(Date.now() / 1000);
  return types.ActivityListReply.encode(types.ActivityListReply.create({
    groups: [
      {
        activity: {
          id: INVITE_GIFT_ROOT_ACTIVITY_ID,
          parent_id: 0,
          type: 1,
          title: '邀友兑好礼',
          start_time: nowSec - 3600,
          end_time: nowSec + endTimeOffsetSec,
          visible: true,
          enabled: true,
          status: 0,
        },
      },
    ],
  })).finish();
}

function encodeGroupReply() {
  const nowSec = Math.floor(Date.now() / 1000);
  const tipsPayload = JSON.stringify({
    uid: 'FriendRecallUI',
    tips: { title: '邀友兑好礼活动规则', txt: ['<b>1. 邀请好友得兑换券</b>'] },
  });
  return types.InviteGiftGetGroupReply.encode(types.InviteGiftGetGroupReply.create({
    group: {
      head: {
        activity_id: INVITE_GIFT_ROOT_ACTIVITY_ID,
        parent_id: 0,
        type: 1,
        title: '邀友兑好礼',
        begin_time: nowSec - 3600,
        end_time: nowSec + 86400,
        visible: true,
        enabled: true,
      },
      children: [
        {
          head: {
            activity_id: INVITE_GIFT_MAIN_ACTIVITY_ID,
            parent_id: INVITE_GIFT_ROOT_ACTIVITY_ID,
            type: 34,
            title: '邀友兑好礼',
            payload: tipsPayload,
            begin_time: nowSec - 3600,
            end_time: nowSec + 86400,
            visible: true,
            enabled: true,
          },
          invite_gift: {
            valid_invites: 3,
            tiers: [
              {
                tier_id: 1,
                required_invites: 3,
                reward: [{ id: INVITE_GIFT_TICKET_ITEM_ID, count: 1 }],
                status: 1,
              },
              {
                tier_id: 2,
                required_invites: 6,
                reward: [{ id: INVITE_GIFT_TICKET_ITEM_ID, count: 2 }],
                status: 0,
              },
            ],
            conds: [{ invitee_type: 1, params: [10] }],
          },
        },
        {
          head: {
            activity_id: INVITE_GIFT_ITEM_SHOP_ACTIVITY_ID,
            parent_id: INVITE_GIFT_ROOT_ACTIVITY_ID,
            type: 3,
            title: '邀友兑好礼',
            begin_time: nowSec - 3600,
            end_time: nowSec + 86400,
            visible: true,
            enabled: true,
          },
          shop: {
            goods: [
              {
                id: 400,
                item: [{ id: 80013, count: 4 }],
                cost: [{ id: INVITE_GIFT_TICKET_ITEM_ID, count: 1 }],
                purchase_limit: 2,
                purchased_count: 1,
                order: 1,
                name: '有机化肥(8小时)',
                desc: '加速成长道具',
              },
            ],
          },
        },
        {
          head: {
            activity_id: INVITE_GIFT_GIFT_SHOP_ACTIVITY_ID,
            parent_id: INVITE_GIFT_ROOT_ACTIVITY_ID,
            type: 35,
            title: '邀友兑好礼',
            begin_time: nowSec - 3600,
            end_time: nowSec + 86400,
            visible: true,
            enabled: true,
          },
          gift_shop: {
            goods: [
              {
                id: 501,
                purchased_count: 0,
                stock: 5,
                next_restock_time: nowSec + 3600,
                name: '川娃子烧椒酱',
                item_id: 101641,
                cost_item_id: INVITE_GIFT_TICKET_ITEM_ID,
                cost_count: 2,
                purchase_limit: 1,
                quota_mode: 1,
                restocks: [{ round_id: 1, start_time: nowSec + 3600, stock: 10 }],
                order: 1,
              },
            ],
          },
        },
      ],
    },
  })).finish();
}

test.before(async () => {
  loadConfigs();
  await loadProto();
});

test('物品 1050 与 101641..101664 静态配置、官方贴图及已知活动 ID 登记完整', () => {
  const ticket = getItemById(INVITE_GIFT_TICKET_ITEM_ID);
  assert.equal(ticket?.name, '邀友活动兑换券');
  const ticketImg = getItemImageById(INVITE_GIFT_TICKET_ITEM_ID);
  assert.match(ticketImg, /^\/game-config\/seed_images_named\/.+\.png$/);
  assert.equal(fs.existsSync(path.join(__dirname, '..', 'src', 'gameConfig', decodeURIComponent(ticketImg.replace('/game-config/', '')))), true);

  for (let id = 101641; id <= 101664; id += 1) {
    const item = getItemById(id);
    assert.ok(item?.name, `实物商品 ${id} 应存在名称`);
    const img = getItemImageById(id);
    assert.match(img, /^\/game-config\/seed_images_named\/icon_bdlink_\d\.png$/);
    assert.equal(fs.existsSync(path.join(__dirname, '..', 'src', 'gameConfig', decodeURIComponent(img.replace('/game-config/', '')))), true);
  }

  const knownIds = Object.entries(activity)
    .filter(([k, v]) => k.endsWith('_ACTIVITY_ID') && Number.isFinite(Number(v)))
    .map(([, v]) => Number(v));
  const unknown = selectUnknownOnlineActivities([
    { id: INVITE_GIFT_ROOT_ACTIVITY_ID, title: '邀友兑好礼' },
    { id: INVITE_GIFT_MAIN_ACTIVITY_ID, title: '邀友兑好礼' },
    { id: INVITE_GIFT_ITEM_SHOP_ACTIVITY_ID, title: '邀友兑好礼' },
    { id: INVITE_GIFT_GIFT_SHOP_ACTIVITY_ID, title: '邀友兑好礼' },
  ], knownIds);
  assert.deepEqual(unknown, []);
});

test('InviteGiftGetGroupReply 完整解码 131/102/132 并标准化商店与兑换券库存', async () => {
  const ws = {};
  const decoded = decodeInviteGiftGroup(encodeGroupReply());
  assert.equal(decoded?.inviteGift?.valid_invites.toString(), '3');
  assert.equal(decoded?.shop?.goods?.[0]?.purchased_count.toString(), '1');
  assert.equal(decoded?.giftShop?.goods?.[0]?.item_id.toString(), '101641');

  const snapshot = await getInviteGiftActivity({
    isConnected: () => true,
    getWs: () => ws,
    getBag: async () => ({ items: [] }),
    getBagItems: () => [{ id: INVITE_GIFT_TICKET_ITEM_ID, uid: 1, count: 4 }],
    sendMsgAsync: async (_svc, method) => {
      if (method === 'List') return { body: encodeListReply() };
      if (method === 'GetGroup') return { body: encodeGroupReply() };
      throw new Error(`unexpected ${method}`);
    },
  });

  assert.equal(snapshot.ticket.count, 4);
  assert.equal(snapshot.inviteGift.claimableTierCount, 1);
  assert.equal(snapshot.itemShop.goods[0].remaining, 1);
  assert.equal(snapshot.giftShop.goods[0].name, '川娃子烧椒酱');
  assert.equal(snapshot.giftShop.goods[0].canBuy, true);
});

test('queryInviteGift(111/121) 与 operateInviteGift(110/1/120) 编解码及余额检验准确', async () => {
  const ws = {};
  const ops = [];
  const deps = {
    isConnected: () => true,
    getWs: () => ws,
    getBag: async () => ({ items: [] }),
    getBagItems: () => [{ id: INVITE_GIFT_TICKET_ITEM_ID, uid: 1, count: 5 }],
    sendMsgAsync: async (_svc, method, reqBytes) => {
      if (method === 'List') return { body: encodeListReply() };
      if (method === 'GetGroup') return { body: encodeGroupReply() };
      if (method === 'Operate') {
        const req = types.InviteGiftOperateRequest.decode(reqBytes);
        const id = Number(req.id);
        const cmd = Number(req.cmd);
        ops.push({ id, cmd, req });
        if (cmd === 110) {
          return {
            body: types.InviteGiftOperateReply.encode({
              id, cmd,
              invite_gift_claim_all: { claimed_tier_ids: [1], awards: [{ id: 1050, count: 1 }] },
            }).finish(),
          };
        }
        if (cmd === 111) {
          return {
            body: types.InviteGiftOperateReply.encode({
              id, cmd,
              invite_gift_get_relations: {
                invitee: { inviter_gid: 10001, inviter_name: '邀请人', invitee_type: 2 },
                invitees: [{ invitee_gid: 20002, invitee_type: 1, name: '新好友', level: 12 }],
              },
            }).finish(),
          };
        }
        if (cmd === 1) {
          return {
            body: types.InviteGiftOperateReply.encode({
              id, cmd,
              shop_buy: { awards: [{ id: 80013, count: 4 }], costs: [{ id: 1050, count: 1 }] },
            }).finish(),
          };
        }
        if (cmd === 120) {
          return {
            body: types.InviteGiftOperateReply.encode({
              id, cmd,
              gift_shop_buy: { awards: [{ id: 101641, count: 1 }], costs: [{ id: 1050, count: 2 }] },
            }).finish(),
          };
        }
        if (cmd === 121) {
          return {
            body: types.InviteGiftOperateReply.encode({
              id, cmd,
              gift_shop_get_exchange_record: {
                records: [{ goods_id: 501, count: 1, item: { id: 101641, count: 1 } }],
              },
            }).finish(),
          };
        }
      }
      throw new Error(`unexpected ${method}`);
    },
  };

  const relRes = await queryInviteGift('relations', deps);
  assert.equal(relRes.inviter?.gid, 10001);
  assert.equal(relRes.invitees[0]?.inviteeTypeLabel, '新用户');

  const recRes = await queryInviteGift('records', deps);
  assert.equal(recRes.records[0]?.itemName, '川娃子烧椒酱');

  const claimRes = await operateInviteGift('claimAllTiers', {}, deps);
  assert.equal(claimRes.ok, true);

  const buyItemRes = await operateInviteGift('buyShopItem', { goodsId: 400, count: 1 }, deps);
  assert.equal(buyItemRes.ok, true);

  const buyGiftRes = await operateInviteGift('buyGiftItem', { goodsId: 501 }, deps);
  assert.equal(buyGiftRes.ok, true);

  assert.deepEqual(
    ops.map(x => [x.id, x.cmd]),
    [
      [INVITE_GIFT_MAIN_ACTIVITY_ID, 111],
      [INVITE_GIFT_GIFT_SHOP_ACTIVITY_ID, 121],
      [INVITE_GIFT_MAIN_ACTIVITY_ID, 110],
      [INVITE_GIFT_ITEM_SHOP_ACTIVITY_ID, 1],
      [INVITE_GIFT_GIFT_SHOP_ACTIVITY_ID, 120],
    ],
  );
});
