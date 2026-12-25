'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const ts = require(path.join(root, 'web/node_modules/typescript'));
const { loadProto, types } = require('../src/utils/proto');
const {
  normalizeFarmSocialEvents,
  normalizeCropSocialEvents,
} = require('../src/config/intimacy-items');
const {
  resolveSocialOwnerName,
  formatSocialOwnerLabel,
} = require('../src/services/social-owner-name');
const { registerAdminCloseFriendRoutes } = require('../src/controllers/admin-close-friend-routes');

function loadTsModule(relPath) {
  const source = fs.readFileSync(path.join(root, relPath), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
  }).outputText;
  const mod = { exports: {} };
  vm.compileFunction(code, ['require', 'module', 'exports'])(() => {
    throw new Error('chunk-recovery must stay dependency-free');
  }, mod, mod.exports);
  return mod.exports;
}

async function withPatchedModules(targetFile, mocks, fn) {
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
    return await fn(require(targetPath));
  } finally {
    Module._load = origLoad;
    delete require.cache[targetPath];
  }
}

test('resolveSocialOwnerName 和 formatSocialOwnerLabel 按自己 / 全量名册 / 活跃缓存 / GID 优先级解析', () => {
  const deps = {
    getUserState: () => ({ gid: 999 }),
    getRosterSnapshot: () => ({ names: { 1001: '张三（备注）' } }),
    getCachedFriendName: (gid) => (gid === 1002 ? '李四' : ''),
  };

  assert.equal(resolveSocialOwnerName(999, deps), '自己');
  assert.equal(resolveSocialOwnerName(1001, deps), '张三（备注）');
  assert.equal(resolveSocialOwnerName(1002, deps), '李四');
  assert.equal(resolveSocialOwnerName(1003, deps), '');
  assert.equal(resolveSocialOwnerName(0, deps), '');

  assert.equal(formatSocialOwnerLabel(999, '', deps), '自己');
  assert.equal(formatSocialOwnerLabel(1001, '', deps), '张三（备注） (GID:1001)');
  assert.equal(formatSocialOwnerLabel(1002, '', deps), '李四 (GID:1002)');
  assert.equal(formatSocialOwnerLabel(1003, '', deps), 'GID:1003');
  assert.equal(formatSocialOwnerLabel(1003, '王五', deps), '王五 (GID:1003)');
  assert.equal(formatSocialOwnerLabel(0, '', deps), '');
});

test('normalizeFarmSocialEvents 与 normalizeCropSocialEvents 透传 ownerName', () => {
  const map = { 1001: '张三', 1002: '自己' };
  const resolveOwnerName = (gid) => map[gid] || '';

  const farmEvents = normalizeFarmSocialEvents(
    [{ item_id: 6012, owner_id: 1001, put_time: 1790000000, expire_at: 0 }],
    1790000100,
    { resolveOwnerName },
  );
  assert.equal(farmEvents.length, 1);
  assert.equal(farmEvents[0].ownerId, 1001);
  assert.equal(farmEvents[0].ownerName, '张三');

  const cropEvents = normalizeCropSocialEvents(
    [{ item_id: 301101, owner_id: 1002, put_time: 1790000000, land_id: 3 }],
    { resolveOwnerName },
  );
  assert.equal(cropEvents.length, 1);
  assert.equal(cropEvents[0].ownerId, 1002);
  assert.equal(cropEvents[0].ownerName, '自己');

  // 无 resolver 时向后兼容返回空串
  const plainEvents = normalizeFarmSocialEvents(
    [{ item_id: 6001, owner_id: 1001, put_time: 1790000000, expire_at: 0 }],
    1790000100,
  );
  assert.equal(plainEvents[0].ownerName, '');
});

test('land-social-clean 补全 ownerName 并在清理日志中记录放置者且不增加额外 AllLands RPC', async () => {
  await loadProto();
  const logged = [];
  const rpcCalls = [];

  await withPatchedModules('../src/services/land-social-clean.js', {
    '../src/utils/network.js': {
      isConnected: () => true,
      sendMsgAsync: async (svc, method) => {
        rpcCalls.push(method);
        if (svc === 'gamepb.plantpb.PlantService' && method === 'CleanSocialItems') {
          return {
            body: types.CleanSocialItemsReply.encode(
              types.CleanSocialItemsReply.create({ land_op_drops: [] }),
            ).finish(),
          };
        }
        throw new Error(`unexpected ${svc}.${method}`);
      },
    },
    '../src/services/farm-api.js': {
      getAllLands: async () => {
        rpcCalls.push('AllLands');
        return {
          lands: [{
            id: 3,
            unlocked: true,
            plant: {
              name: '小麦',
              social_items: [
                { item_id: 10024, owner_gid: 1001, created_at: 1790000000 },
                { item_id: 301101, owner_gid: 1002, created_at: 1790000000 },
              ],
            },
          }],
        };
      },
    },
    '../src/services/social-owner-name.js': {
      resolveSocialOwnerName: (gid) => ({ 1001: '张三', 1002: '李四' }[gid] || ''),
      formatSocialOwnerLabel: (gid, name) => (name ? `${name} (GID:${gid})` : `GID:${gid}`),
    },
    '../src/services/logger.js': {
      createModuleLogger: () => ({
        info: (msg, meta) => logged.push({ msg, meta }),
        warn: () => {},
        error: () => {},
      }),
    },
    '../src/models/store.js': {
      isAutomationOn: () => true,
    },
  }, async (svc) => {
    svc.resetSocialCleanStateForTest();
    const snap = await svc.getOwnLandSocialItems();
    assert.equal(snap.items[0].ownerName, '张三');
    assert.equal(snap.items[1].ownerName, '李四');

    rpcCalls.length = 0;
    logged.length = 0;
    await svc.checkAndCleanOwnSocialItems({ force: true });
    assert.deepEqual(rpcCalls, ['AllLands', 'CleanSocialItems']);
    assert.equal(logged.length, 1);
    assert.match(logged[0].msg, /雪球×1（放置者：张三 \(GID:1001\)）/);
    assert.match(logged[0].msg, /黄金虫×1（放置者：李四 \(GID:1002\)）/);
    assert.equal(logged[0].meta.details.length, 2);
  });
});

test('clearOwnFarmSocialEvent 优先使用传入 ownerId，缺省时从缓存回查并在日志中留痕', async () => {
  await loadProto();
  const logs = [];
  await withPatchedModules('../src/services/close-friend.js', {
    '../src/services/farm-api.js': {
      getAllLands: async () => ({ farm_social_events: [] }),
      clearFarmSocialEvents: async () => ({ farm_rewards: [] }),
    },
    '../src/services/farm-land-analyzer.js': {
      buildLandMap: () => new Map(),
      isOccupiedSlaveLand: () => false,
      getCurrentPhase: () => null,
      invalidatePanelLandsCache: () => {},
      getCachedOwnFarmSocialEvents: () => ([
        { itemId: 6012, ownerId: 20002, ownerName: '阿明' },
      ]),
    },
    '../src/services/social-owner-name.js': {
      resolveSocialOwnerName: (gid) => (gid === 20002 ? '阿明' : ''),
      formatSocialOwnerLabel: (gid, name) => (name ? `${name} (GID:${gid})` : (gid ? `GID:${gid}` : '')),
    },
    '../src/utils/utils.js': {
      ...require('../src/utils/utils'),
      log: (cat, msg, meta) => logs.push({ cat, msg, meta }),
    },
  }, async ({ clearOwnFarmSocialEvent }) => {
    const resFromCache = await clearOwnFarmSocialEvent(6012);
    assert.equal(resFromCache.ownerId, 20002);
    assert.equal(resFromCache.ownerName, '阿明');
    assert.match(logs[0].msg, /发疯大葱/);
    assert.match(logs[0].msg, /放置者：阿明 \(GID:20002\)/);

    const resExplicit = await clearOwnFarmSocialEvent(6012, { ownerId: 30003 });
    assert.equal(resExplicit.ownerId, 30003);
    assert.match(logs[1].msg, /放置者：GID:30003/);
  });
});

test('clear-farm-social 路由仅在传入 ownerId 时透传第 3 参', async () => {
  const routes = { get: {}, post: {} };
  const calls = [];
  registerAdminCloseFriendRoutes({
    app: {
      get: (p, h) => { routes.get[p] = h; },
      post: (p, h) => { routes.post[p] = h; },
    },
    provider: {
      getStatus: () => ({ connection: { connected: true } }),
      clearOwnFarmSocialEvent: async (...args) => { calls.push(args); return { ok: true }; },
    },
    getAccountIdFromRequest: () => '1',
    canAccessAccount: () => true,
    sendProviderError: (res, err) => res.status(500).json({ ok: false, error: err.message }),
  });

  const makeRes = () => {
    const out = { statusCode: 200, body: undefined };
    const res = {
      status(code) { out.statusCode = code; return res; },
      json(payload) { out.body = payload; return res; },
    };
    return { res, out };
  };

  await routes.post['/api/close-friends/clear-farm-social']({ body: { itemId: 6001 } }, makeRes().res);
  await routes.post['/api/close-friends/clear-farm-social']({ body: { itemId: 6012, ownerId: 20002 } }, makeRes().res);

  assert.deepEqual(calls[0], ['1', 6001]);
  assert.deepEqual(calls[1], ['1', 6012, { ownerId: 20002 }]);
});

test('chunk-recovery 识别 LandSocialClean 动态导入失败并仅触发一次刷新', () => {
  const recovery = loadTsModule('web/src/router/chunk-recovery.ts');
  const err = new Error('Failed to fetch dynamically imported module: https://47.116.108.81:9543/assets/LandSocialClean-kwd1vyaa.js');
  assert.equal(recovery.isChunkLoadError(err), true);
  assert.equal(recovery.isChunkLoadError(new Error('普通业务报错')), false);

  const values = new Map();
  const storage = {
    getItem: (k) => values.get(k) ?? null,
    setItem: (k, v) => values.set(k, v),
    removeItem: (k) => values.delete(k),
  };
  const replaced = [];
  const loc = { pathname: '/farm', search: '?tab=tools', hash: '#snow' };

  assert.equal(
    recovery.recoverCurrentChunk(err, storage, (p) => replaced.push(p), loc),
    true,
  );
  assert.deepEqual(replaced, ['/farm?tab=tools#snow']);

  // 已重试过一次则不再循环刷新
  assert.equal(
    recovery.recoverCurrentChunk(err, storage, (p) => replaced.push(p), loc),
    false,
  );
  assert.equal(replaced.length, 1);
});

test('interactpb 编解码与 interact.js 正确识别官方 15 种互动类型及亲密道具', async () => {
  await loadProto();
  const { normalizeInteractRecord } = require('../src/services/interact');

  const bytes = types.InteractRecordsReply.encode(
    types.InteractRecordsReply.create({
      records: [
        {
          server_time: 1798194360,
          action_type: 6,
          visitor_gid: 20002,
          nick: '龙三',
          put_social_item_id: 6001,
          put_social_item_num: 1,
          extra: { land_id: 10001 },
        },
        {
          server_time: 1798194300,
          action_type: 7,
          visitor_gid: 20003,
          nick: '张三',
          crop_id: 1020001,
          put_social_item_id: 301101,
          put_social_item_num: 2,
        },
        {
          server_time: 1798194200,
          action_type: 12,
          visitor_gid: 20004,
          nick: '李四',
          times: 3,
          stroke_triggered: true,
        },
        {
          server_time: 1798194100,
          action_type: 14,
          visitor_gid: 20005,
          nick: '王五',
          times: 2,
          help_plant_coin_value: 15000,
        },
        {
          server_time: 1798194000,
          action_type: 15,
          visitor_gid: 20006,
          nick: '赵六',
          times: 4,
        },
      ],
    }),
  ).finish();

  const decoded = types.InteractRecordsReply.decode(bytes);
  assert.equal(decoded.records.length, 5);
  assert.equal(Number(decoded.records[0].put_social_item_id), 6001);
  assert.equal(Number(decoded.records[0].put_social_item_num), 1);
  assert.equal(Boolean(decoded.records[2].stroke_triggered), true);
  assert.equal(Number(decoded.records[3].help_plant_coin_value), 15000);

  const rSocial = normalizeInteractRecord(decoded.records[0], 0);
  assert.equal(rSocial.actionLabel, '使用互动道具');
  assert.equal(rSocial.socialItemName, '烟花·玉兔望月');
  assert.equal(rSocial.actionDetail, '来你家使用 烟花·玉兔望月 × 1');
  assert.doesNotMatch(rSocial.actionDetail, /地块 10001/);

  const rCropSocial = normalizeInteractRecord(decoded.records[1], 1);
  assert.equal(rCropSocial.actionLabel, '作物互动道具');
  assert.equal(rCropSocial.socialItemName, '黄金虫');
  assert.match(rCropSocial.actionDetail, /黄金虫 × 2/);

  const rStroke = normalizeInteractRecord(decoded.records[2], 2);
  assert.equal(rStroke.actionLabel, '照料动物触发变异');
  assert.equal(rStroke.actionDetail, '照料动物 3 次，触发巨大变异');

  const rHelpHarvest = normalizeInteractRecord(decoded.records[3], 3);
  assert.equal(rHelpHarvest.actionLabel, '密友帮收获');
  assert.equal(rHelpHarvest.actionDetail, '密友帮收获 2 次（总价值 15000 金币）');

  const rHelpPlant = normalizeInteractRecord(decoded.records[4], 4);
  assert.equal(rHelpPlant.actionLabel, '密友帮种植');
  assert.equal(rHelpPlant.actionDetail, '密友帮种植 4 次');
});
