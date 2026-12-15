const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');

const { getItemById, isSeedItem } = require('../src/config/gameConfig');
const { INTIMACY_ITEMS, getIntimacyItemMeta } = require('../src/config/intimacy-items');
const { registerAdminCloseFriendRoutes } = require('../src/controllers/admin-close-friend-routes');
const { loadProto, types } = require('../src/utils/proto');

function buildApp() {
  const routes = { get: {}, post: {} };
  return {
    app: {
      get: (p, h) => { routes.get[p] = h; },
      post: (p, h) => { routes.post[p] = h; },
    },
    routes,
  };
}

function buildRes() {
  const out = { statusCode: 200, body: undefined };
  const res = {
    status(code) { out.statusCode = code; return res; },
    json(payload) { out.body = payload; return res; },
  };
  return { res, out };
}

function withPatchedModules(targetFile, mocks, fn) {
  const targetPath = require.resolve(targetFile);
  delete require.cache[targetPath];
  const origLoad = Module._load;
  const resolvedMocks = new Map();
  for (const [id, mock] of Object.entries(mocks)) {
    resolvedMocks.set(require.resolve(id), mock);
  }
  Module._load = function patchedLoad(request, parent, isMain) {
    const resolved = Module._resolveFilename(request, parent, isMain);
    if (resolvedMocks.has(resolved)) return resolvedMocks.get(resolved);
    return origLoad.call(this, request, parent, isMain);
  };
  try {
    const mod = require(targetPath);
    return fn(mod);
  } finally {
    Module._load = origLoad;
    delete require.cache[targetPath];
  }
}

test('亲密道具相关 Protobuf 编解码（UseTarget / SocialEvents / FarmingRequest / ItemUseDailyNotify）', async () => {
  await loadProto();

  const useBytes = types.UseRequest.encode(
    types.UseRequest.create({
      item: { id: 6011, count: 1, uid: 9001 },
      target: { host_gid: 20002, land_ids: [3, 5], use_config_id: 0 },
    }),
  ).finish();
  const useDec = types.UseRequest.decode(useBytes);
  assert.equal(Number(useDec.item.id), 6011);
  assert.equal(Number(useDec.item.uid), 9001);
  assert.equal(Number(useDec.target.host_gid), 20002);
  assert.deepEqual(useDec.target.land_ids.map(Number), [3, 5]);

  const useSimpleBytes = types.UseRequest.encode(
    types.UseRequest.create({ item: { id: 101304, count: 1, uid: 8558 } }),
  ).finish();
  const useSimpleDec = types.UseRequest.decode(useSimpleBytes);
  assert.equal(Number(useSimpleDec.item.id), 101304);
  assert.equal(useSimpleDec.target, null);

  const enterBytes = types.VisitEnterReply.encode(
    types.VisitEnterReply.create({
      farm_social_events: [{ item_id: 6001, owner_id: 10001, put_time: 1790000000, expire_at: 0 }],
      lands: [{
        id: 1,
        unlocked: true,
        plant: {
          id: 1020001,
          crop_social_events: [{ item_id: 5006, owner_id: 10001, put_time: 1790000000, land_id: 1 }],
        },
      }],
    }),
  ).finish();
  const enterDec = types.VisitEnterReply.decode(enterBytes);
  assert.equal(Number(enterDec.farm_social_events[0].item_id), 6001);
  assert.equal(Number(enterDec.lands[0].plant.crop_social_events[0].item_id), 5006);

  const allLandsBytes = types.AllLandsReply.encode(
    types.AllLandsReply.create({
      farm_social_events: [{ item_id: 6012, owner_id: 20002, put_time: 1790000000, expire_at: 1790014400 }],
    }),
  ).finish();
  const allLandsDec = types.AllLandsReply.decode(allLandsBytes);
  assert.equal(Number(allLandsDec.farm_social_events[0].item_id), 6012);

  const farmingBytes = types.FarmingRequest.encode(
    types.FarmingRequest.create({
      land_ids: [],
      host_gid: 10001,
      clear_farm_social_item_ids: [6001, 6012],
    }),
  ).finish();
  const farmingDec = types.FarmingRequest.decode(farmingBytes);
  assert.deepEqual(farmingDec.clear_farm_social_item_ids.map(Number), [6001, 6012]);

  const dailyBytes = types.ItemUseDailyNotify.encode(
    types.ItemUseDailyNotify.create({
      visitor_daily: { 11: { current: 3, max: 10 } },
      host_daily: { 12: { current: 5, max: 100 } },
    }),
  ).finish();
  const dailyDec = types.ItemUseDailyNotify.decode(dailyBytes);
  assert.equal(Number(dailyDec.visitor_daily[11].current), 3);
  assert.equal(Number(dailyDec.host_daily[12].max), 100);
});

test('8 种亲密道具静态配置与目录完整且 EventItems 无重复 ID', () => {
  const eventItems = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/gameConfig/EventItems.json'), 'utf8'));
  const ids = eventItems.map(item => Number(item.id));
  assert.equal(new Set(ids).size, ids.length);

  const expected = [
    [6012, '发疯大葱', 20],
    [6001, '烟花·玉兔望月', 10],
    [6002, '烟花·花好月圆', 10],
    [6011, '小兔子', 10],
    [5005, '青蛙使坏瓶', 10],
    [5006, '乌云使坏瓶', 2],
    [301101, '黄金虫', 2],
    [301102, '足球', 2],
  ];
  assert.equal(INTIMACY_ITEMS.length, expected.length);

  for (const [id, name, gain] of expected) {
    const info = getItemById(id);
    assert.ok(info, `Item ${id} must exist in gameConfig`);
    assert.equal(info.name, name);
    assert.equal(Number(info.type), 23);
    assert.equal(isSeedItem(id), false);
    const meta = getIntimacyItemMeta(id);
    assert.equal(meta?.intimacyGain, gain);
  }
});

test('getBagDetail 为亲密道具补充 intimacyItem 元信息并保持 usable === false', async () => {
  await loadProto();
  const bagItems = [
    { id: 6001, count: 2, uid: 101 },
    { id: 6002, count: 1, uid: 102 },
    { id: 6011, count: 3, uid: 103 },
    { id: 6012, count: 1, uid: 104 },
    { id: 5005, count: 2, uid: 105 },
    { id: 5006, count: 4, uid: 106 },
    { id: 301101, count: 5, uid: 107 },
    { id: 301102, count: 1, uid: 108 },
  ];
  await withPatchedModules('../src/services/warehouse.js', {
    '../src/utils/network.js': {
      sendMsgAsync: async () => ({ body: Buffer.alloc(0) }),
      networkEvents: { emit: () => {} },
      getUserState: () => ({}),
    },
    '../src/utils/proto.js': {
      types: {
        BagRequest: { create: v => v, encode: () => ({ finish: () => Buffer.alloc(0) }) },
        BagReply: { decode: () => ({ item_bag: { items: bagItems } }) },
      },
    },
  }, async ({ getBagDetail }) => {
    const detail = await getBagDetail();
    for (const raw of bagItems) {
      const entry = detail.items.find(it => it.id === raw.id);
      assert.ok(entry, `bag item ${raw.id} should be present`);
      assert.equal(entry.usable, false, `intimacy item ${raw.id} must not use untargeted Use`);
      assert.ok(entry.intimacyItem, `intimacyItem metadata missing for ${raw.id}`);
      assert.equal(entry.itemType, 23);
    }
  });
});

test('getFriendsList 保留未绑定密友好友的亲密度字段', async () => {
  await loadProto();
  await withPatchedModules('../src/services/friend-land-analyzer.js', {
    '../src/services/friend-api.js': {
      enterFriendFarm: async () => ({}),
      leaveFriendFarm: async () => ({}),
      getDogName: () => '',
      handleFriendEnterError: () => {},
      getAllFriends: async () => ({
        game_friends: [
          {
            gid: 20001,
            name: '未绑定好友',
            level: 10,
            intimacy_relation: { relation_type: 0, level: 0, intimacy: 45 },
          },
          {
            gid: 20002,
            name: '已绑定密友',
            level: 20,
            intimacy_relation: { relation_type: 2, level: 3, intimacy: 600 },
          },
        ],
      }),
    },
    '../src/utils/network.js': {
      getUserState: () => ({ gid: 10001, accountId: '1' }),
    },
  }, async ({ getFriendsList }) => {
    const list = await getFriendsList(true);
    const unbound = list.find(f => f.gid === 20001);
    const bound = list.find(f => f.gid === 20002);
    assert.ok(unbound?.intimacyRelation);
    assert.equal(unbound.intimacyRelation.relationType, 0);
    assert.equal(unbound.intimacyRelation.intimacy, 45);
    assert.equal(bound?.intimacyRelation?.relationType, 2);
    assert.equal(bound?.intimacyRelation?.intimacy, 600);
  });
});

test('useIntimacyItemForFriend 覆盖农场级/地块级/防重/周上限/自用拦截全分支', async () => {
  await loadProto();
  const nowSec = Math.floor(Date.now() / 1000);

  // 1. 农场级道具（6011 小兔子）：成功投放并校验 UseTarget
  const useCalls = [];
  await withPatchedModules('../src/services/close-friend.js', {
    '../src/utils/network.js': {
      sendMsgAsync: async (_svc, method) => {
        if (method === 'CheckIntimacyWeeklyLimit') {
          return {
            body: types.CloseFriendCheckIntimacyWeeklyLimitReply.encode(
              types.CloseFriendCheckIntimacyWeeklyLimitReply.create({
                gid: 20002,
                week_intimacy_remain: 400,
                can_add_intimacy: true,
              }),
            ).finish(),
          };
        }
        return { body: Buffer.alloc(0) };
      },
      getUserState: () => ({ gid: 10001, accountId: '1' }),
    },
    '../src/services/warehouse.js': {
      getBag: async () => ({ items: [{ id: 6011, count: 2, uid: 555 }, { id: 6001, count: 1, uid: 556 }] }),
      getBagForPanel: async () => ({ items: [{ id: 6011, count: 2, uid: 555 }, { id: 6001, count: 1, uid: 556 }] }),
      getBagItems: b => b.items,
      invalidatePanelBagCache: () => {},
      useItem: async (itemId, count, uid, target) => {
        useCalls.push({ itemId, count, uid, target });
        return {};
      },
    },
    '../src/services/friend-api.js': {
      enterFriendFarm: async () => ({
        farm_social_events: [{ item_id: 6001, owner_id: 30003, expire_at: nowSec + 3600 }],
        lands: [],
      }),
      leaveFriendFarm: async () => ({}),
    },
    '../src/services/farm-api.js': {
      getAllLands: async () => ({ farm_social_events: [] }),
      clearFarmSocialEvents: async () => ({ farm_rewards: [] }),
    },
  }, async ({ useIntimacyItemForFriend }) => {
    const res = await useIntimacyItemForFriend(20002, 6011);
    assert.equal(res.ok, true);
    assert.equal(res.usedCount, 1);
    assert.equal(res.estimatedIntimacyGain, 10);
    assert.equal(useCalls.length, 1);
    assert.deepEqual(useCalls[0], {
      itemId: 6011,
      count: 1,
      uid: 555,
      target: { hostGid: 20002, landIds: [], useConfigId: 0 },
    });

    // 场景已有 6001 烟花 -> 返回 already_exists
    const dup = await useIntimacyItemForFriend(20002, 6001);
    assert.equal(dup.ok, false);
    assert.equal(dup.reason, 'already_exists');

    // 6011 小兔子不允许自用
    await assert.rejects(() => useIntimacyItemForFriend(10001, 6011), /仅可在好友农场使用/);

    // 6001 烟花允许在自己农场使用
    const selfUse = await useIntimacyItemForFriend(10001, 6001);
    assert.equal(selfUse.ok, true);
    assert.equal(selfUse.estimatedIntimacyGain, 0);
    assert.equal(useCalls[1].target.hostGid, 10001);
  });

  // 2. 周亲密度上限拦截 + ignoreWeeklyLimit 放行
  await withPatchedModules('../src/services/close-friend.js', {
    '../src/utils/network.js': {
      sendMsgAsync: async (_svc, method) => {
        if (method === 'CheckIntimacyWeeklyLimit') {
          return {
            body: types.CloseFriendCheckIntimacyWeeklyLimitReply.encode(
              types.CloseFriendCheckIntimacyWeeklyLimitReply.create({
                gid: 20002,
                week_intimacy_remain: 0,
                can_add_intimacy: false,
              }),
            ).finish(),
          };
        }
        return { body: Buffer.alloc(0) };
      },
      getUserState: () => ({ gid: 10001, accountId: '1' }),
    },
    '../src/services/warehouse.js': {
      getBag: async () => ({ items: [{ id: 6012, count: 1, uid: 777 }] }),
      getBagForPanel: async () => ({ items: [{ id: 6012, count: 1, uid: 777 }] }),
      getBagItems: b => b.items,
      invalidatePanelBagCache: () => {},
      useItem: async () => ({}),
    },
    '../src/services/friend-api.js': {
      enterFriendFarm: async () => ({ farm_social_events: [], lands: [] }),
      leaveFriendFarm: async () => ({}),
    },
  }, async ({ useIntimacyItemForFriend }) => {
    const blocked = await useIntimacyItemForFriend(20002, 6012);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, 'weekly_limit_reached');

    const forced = await useIntimacyItemForFriend(20002, 6012, { ignoreWeeklyLimit: true });
    assert.equal(forced.ok, true);
    assert.equal(forced.estimatedIntimacyGain, 0);
  });

  // 3. 地块级道具（5006 乌云使坏瓶）跳过成熟/枯死/互斥地块，批量投放到生长中空事件地块
  const landCalls = [];
  await withPatchedModules('../src/services/close-friend.js', {
    '../src/utils/network.js': {
      sendMsgAsync: async (_svc, method) => {
        if (method === 'CheckIntimacyWeeklyLimit') {
          return {
            body: types.CloseFriendCheckIntimacyWeeklyLimitReply.encode(
              types.CloseFriendCheckIntimacyWeeklyLimitReply.create({
                gid: 20002,
                week_intimacy_remain: 500,
                can_add_intimacy: true,
              }),
            ).finish(),
          };
        }
        return { body: Buffer.alloc(0) };
      },
      getUserState: () => ({ gid: 10001, accountId: '1' }),
    },
    '../src/services/warehouse.js': {
      getBag: async () => ({ items: [{ id: 5006, count: 3, uid: 888 }] }),
      getBagForPanel: async () => ({ items: [{ id: 5006, count: 3, uid: 888 }] }),
      getBagItems: b => b.items,
      invalidatePanelBagCache: () => {},
      useItem: async (itemId, count, uid, target) => {
        landCalls.push({ itemId, uid, target });
        return {};
      },
    },
    '../src/services/friend-api.js': {
      enterFriendFarm: async () => ({
        farm_social_events: [],
        lands: [
          { id: 1, unlocked: true, plant: { id: 1020001, phases: [{ phase: 6, begin_time: nowSec - 10 }] } }, // 成熟跳过
          { id: 2, unlocked: true, plant: { id: 1020001, phases: [{ phase: 2, begin_time: nowSec - 60 }, { phase: 6, begin_time: nowSec + 3600 }], crop_social_events: [{ item_id: 301101 }] } }, // 已有黄金虫互斥跳过
          { id: 3, unlocked: true, plant: { id: 1020001, phases: [{ phase: 2, begin_time: nowSec - 60 }, { phase: 6, begin_time: nowSec + 3600 }] } }, // 可放
          { id: 4, unlocked: true, plant: { id: 1020001, phases: [{ phase: 3, begin_time: nowSec - 60 }, { phase: 6, begin_time: nowSec + 3600 }] } }, // 可放
        ],
      }),
      leaveFriendFarm: async () => ({}),
    },
  }, async ({ useIntimacyItemForFriend }) => {
    const res = await useIntimacyItemForFriend(20002, 5006, { count: 3 });
    assert.equal(res.ok, true);
    assert.equal(res.usedCount, 2);
    assert.deepEqual(res.landIds, [3, 4]);
    assert.equal(res.estimatedIntimacyGain, 4);
    assert.deepEqual(landCalls.map(c => c.target.landIds), [[3], [4]]);
  });
});

test('clearOwnFarmSocialEvent 发送 FarmingRequest.clear_farm_social_item_ids', async () => {
  await loadProto();
  let capturedIds = null;
  await withPatchedModules('../src/services/close-friend.js', {
    '../src/services/farm-api.js': {
      getAllLands: async () => ({ farm_social_events: [] }),
      clearFarmSocialEvents: async (ids) => {
        capturedIds = ids;
        return { farm_rewards: [{ source_item_id: 6001, rewards: [{ id: 1001, count: 500 }] }] };
      },
    },
  }, async ({ clearOwnFarmSocialEvent }) => {
    const res = await clearOwnFarmSocialEvent(6001);
    assert.equal(res.ok, true);
    assert.deepEqual(capturedIds, [6001]);
    assert.equal(res.rewards[0].id, 1001);
    assert.equal(res.rewards[0].count, 500);
  });
});

test('亲密道具 HTTP 路由参数校验与转发', async () => {
  const { app, routes } = buildApp();
  const calls = [];
  registerAdminCloseFriendRoutes({
    app,
    provider: {
      getStatus: () => ({ connection: { connected: true } }),
      getIntimacyItems: async (id, fresh) => { calls.push(['items', id, fresh]); return { items: [] }; },
      checkIntimacyWeeklyLimit: async (id, gid, itemId) => { calls.push(['limit', id, gid, itemId]); return { gid }; },
      useIntimacyItem: async (id, payload) => { calls.push(['use', id, payload]); return { ok: true }; },
      clearOwnFarmSocialEvent: async (id, itemId) => { calls.push(['clear', id, itemId]); return { ok: true }; },
    },
    getAccountIdFromRequest: () => '1',
    canAccessAccount: () => true,
    sendProviderError: (res, err) => res.status(500).json({ ok: false, error: err.message }),
  });

  const rBadUse = buildRes();
  await routes.post['/api/close-friends/use-intimacy-item']({ body: { gid: 0, itemId: 6001 } }, rBadUse.res);
  assert.equal(rBadUse.out.statusCode, 400);

  const rUse = buildRes();
  await routes.post['/api/close-friends/use-intimacy-item']({
    body: { gid: 20002, itemId: 6011, count: 1, ignoreWeeklyLimit: true },
  }, rUse.res);
  assert.equal(rUse.out.statusCode, 200);
  assert.deepEqual(calls[0], ['use', '1', { gid: 20002, itemId: 6011, count: 1, landIds: null, ignoreWeeklyLimit: true }]);

  const rLimit = buildRes();
  await routes.get['/api/close-friends/weekly-limit']({ query: { gid: '20002', itemId: '6012' } }, rLimit.res);
  assert.equal(rLimit.out.statusCode, 200);
  assert.deepEqual(calls[1], ['limit', '1', 20002, 6012]);

  const rClear = buildRes();
  await routes.post['/api/close-friends/clear-farm-social']({ body: { itemId: 6001 } }, rClear.res);
  assert.equal(rClear.out.statusCode, 200);
  assert.deepEqual(calls[2], ['clear', '1', 6001]);
});
