'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');

const {
  getRanchLevelExpTable,
  getRanchLevelByExp,
  getRanchLevelExpProgress,
} = require('../src/config/gameConfig');
const { loadProto, types } = require('../src/utils/proto');
const stats = require('../src/services/stats');
const { registerAdminFarmResourceRoutes } = require('../src/controllers/admin-farm-resource-routes');

test('BigFarmLevel.json 正常加载并支持牧场等级反推与进度计算', () => {
  const table = getRanchLevelExpTable();
  assert.ok(Array.isArray(table));
  assert.equal(table[1], 0);
  assert.equal(table[2], 300);
  assert.equal(table[90], 13023100);

  assert.equal(getRanchLevelByExp(0), 1);
  assert.equal(getRanchLevelByExp(299), 1);
  assert.equal(getRanchLevelByExp(300), 2);
  assert.equal(getRanchLevelByExp(13023100), 90);
  assert.equal(getRanchLevelByExp(99999999), 90);

  const lv1 = getRanchLevelExpProgress(1, 120);
  assert.deepEqual(lv1, { current: 120, needed: 300, maxLevel: false });

  // level 缺失时可按 exp 自动反推
  const inferred = getRanchLevelExpProgress(0, 350);
  assert.equal(inferred.maxLevel, false);
  assert.equal(inferred.current, 50);
  assert.equal(inferred.needed, table[3] - table[2]);

  // 满级边界
  const maxLv = getRanchLevelExpProgress(90, 13023100);
  assert.deepEqual(maxLv, { current: 0, needed: 0, maxLevel: true });
});

test('userpb.BasicInfo 正确编解码 big_farm_level / big_farm_exp / world_coin', async () => {
  await loadProto();
  const raw = types.LoginReply.encode(
    types.LoginReply.create({
      basic: {
        gid: 10001,
        name: '测试农夫',
        level: 171,
        exp: 999999,
        gold: 100000,
        big_farm_level: 18,
        big_farm_exp: 88000,
        max_farm_level: 280,
        world_coin: 54321,
      },
    }),
  ).finish();

  const decoded = types.LoginReply.decode(raw);
  assert.equal(Number(decoded.basic.big_farm_level), 18);
  assert.equal(Number(decoded.basic.big_farm_exp), 88000);
  assert.equal(Number(decoded.basic.max_farm_level), 280);
  assert.equal(Number(decoded.basic.world_coin), 54321);
});

test('stats.js 正确追踪金券与松果会话增减且不把初始库存误算为增量', () => {
  stats.initStatsWithPersistence('', 1000, 500, 10);

  // 未 synced 前，sessionRanchGoldGained 与 sessionPineconeGained 均为 0
  const s0 = stats.getStats({}, {
    name: '农夫',
    level: 171,
    gold: 1000,
    exp: 500,
    coupon: 10,
    ranchLevel: 15,
    ranchExp: 50000,
    ranchGold: 20000,
    ranchGoldSynced: false,
    pinecone: 3000,
    pineconeSynced: false,
  }, true, {});
  assert.equal(s0.status.ranchLevel, 15);
  assert.equal(s0.status.ranchExp, 50000);
  assert.equal(s0.status.ranchGold, 20000);
  assert.equal(s0.status.pinecone, 3000);
  assert.equal(s0.sessionRanchGoldGained, 0);
  assert.equal(s0.sessionPineconeGained, 0);

  // 首次同步设定基准
  stats.syncRanchGoldInitial(20000);
  stats.syncPineconeInitial(3000);

  // 后续增加金券与消耗松果
  const s1 = stats.getStats({}, {
    name: '农夫',
    level: 171,
    gold: 1000,
    exp: 500,
    coupon: 10,
    ranchLevel: 15,
    ranchExp: 50200,
    ranchGold: 21250,
    ranchGoldSynced: true,
    pinecone: 2000,
    pineconeSynced: true,
  }, true, {});
  assert.equal(s1.sessionRanchGoldGained, 1250);
  assert.equal(s1.sessionPineconeGained, -1000);
});

test('/api/status 自动补全 ranchLevel 与 ranchLevelProgress', async () => {
  const routes = {};
  registerAdminFarmResourceRoutes({
    app: {
      get: (p, h) => { routes[p] = h; },
      post: () => {},
    },
    provider: {
      getStatus: () => ({
        connection: { connected: true },
        status: {
          level: 10,
          exp: 15000,
          ranchLevel: 0,
          ranchExp: 350,
          ranchGold: 8888,
          pinecone: 1200,
        },
      }),
    },
    getAccountIdFromRequest: () => '1',
    canAccessAccount: () => true,
    sendProviderError: () => {},
  });

  let payload = null;
  await routes['/api/status']({}, { json: (d) => { payload = d; } });
  assert.equal(payload.ok, true);
  assert.equal(payload.data.status.ranchLevel, 2);
  assert.equal(payload.data.ranchLevelProgress.current, 50);
  assert.ok(payload.data.ranchLevelProgress.needed > 0);
});
