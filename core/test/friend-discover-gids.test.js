const assert = require('node:assert/strict');
const test = require('node:test');

const { loadProto, types } = require('../src/utils/proto');
const {
  mergeKnownFriendGidsFromVisitors,
  discoverQqFriendGids,
} = require('../src/services/friend-api');
const { registerAdminFriendRoutes } = require('../src/controllers/admin-friend-routes');

test('friendpb GetBriefInfo 与 GetAllRequest.global_scene_id 编解码正确', async () => {
  await loadProto();

  assert.ok(types.FriendGetBriefInfoRequest);
  assert.ok(types.FriendGetBriefInfoReply);

  const reqBytes = types.FriendGetBriefInfoRequest.encode(
    types.FriendGetBriefInfoRequest.create({ global_scene_id: 1 }),
  ).finish();
  const reqDecoded = types.FriendGetBriefInfoRequest.decode(reqBytes);
  assert.equal(Number(reqDecoded.global_scene_id), 1);

  const repBytes = types.FriendGetBriefInfoReply.encode(
    types.FriendGetBriefInfoReply.create({ friend_gids: [1001, 1002, 1003] }),
  ).finish();
  const repDecoded = types.FriendGetBriefInfoReply.decode(repBytes);
  assert.deepEqual(repDecoded.friend_gids.map(Number), [1001, 1002, 1003]);

  const getAllReq = types.GetAllFriendsRequest.decode(
    types.GetAllFriendsRequest.encode(
      types.GetAllFriendsRequest.create({ global_scene_id: 1 }),
    ).finish(),
  );
  assert.equal(Number(getAllReq.global_scene_id), 1);
});

test('mergeKnownFriendGidsFromVisitors 在 knownFriendGids 非空时持续合并并过滤自己/黑名单', () => {
  let known = [10001, 10002];
  const savedSnapshots = [];
  const posted = [];

  const res = mergeKnownFriendGidsFromVisitors(
    [
      { visitorGid: 10001 }, // 已存在
      { visitorGid: 99999 }, // 自己
      { visitorGid: 88888 }, // 黑名单
      { visitorGid: 77777 }, // 失效冷却
      { visitorGid: 10003 }, // 新增
      { visitorGid: 10004 }, // 新增
    ],
    {
      forcePlatform: true,
      silent: true,
      deps: {
        accountId: 'acc-1',
        getKnownFriendGids: () => known,
        applyConfigSnapshot: (patch) => {
          savedSnapshots.push(patch.knownFriendGids);
          known = patch.knownFriendGids;
        },
        postToMaster: (msg) => {
          posted.push(msg);
          return true;
        },
        getFriendBlacklist: () => [88888],
        getInvalidKnownFriendGidSet: () => new Set([77777]),
        getUserState: () => ({ gid: 99999 }),
      },
    },
  );

  assert.deepEqual(res.added, [10003, 10004]);
  assert.equal(res.total, 4);
  assert.deepEqual(known, [10001, 10002, 10003, 10004]);
  assert.equal(savedSnapshots.length, 1);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].type, 'known_friend_gids_sync');
});

test('discoverQqFriendGids 合并三路纯读接口，单路报错不阻塞且绝不发送 SyncAll', async () => {
  await loadProto();

  let known = [20001];
  const sentMethods = [];

  const result = await discoverQqFriendGids({
    accountId: 'acc-1',
    getKnownFriendGids: () => known,
    applyConfigSnapshot: (patch) => { known = patch.knownFriendGids; },
    postToMaster: () => true,
    getFriendBlacklist: () => [20099],
    getInvalidKnownFriendGidSet: () => new Set(),
    getUserState: () => ({ gid: 10000 }),
    getInteractRecords: async () => [
      { visitorGid: 20003 },
      { visitorGid: 20099 }, // 黑名单过滤
    ],
    sendMsgAsync: async (service, method) => {
      sentMethods.push(`${service}.${method}`);
      if (method === 'GetBriefInfo') {
        throw new Error('synthetic GetBriefInfo unsupported');
      }
      if (method === 'GetAll') {
        return {
          body: types.GetAllFriendsReply.encode(types.GetAllFriendsReply.create({
            game_friends: [
              { gid: 20001, name: '旧好友' },
              { gid: 20002, name: '新后台好友' },
              { gid: 10000, name: '自己' },
            ],
          })).finish(),
        };
      }
      throw new Error(`unexpected ${method}`);
    },
  });

  assert.ok(!sentMethods.some(m => m.includes('SyncAll')), '不得向 QQ 账号发送 SyncAll');
  assert.equal(result.beforeCount, 1);
  assert.equal(result.afterCount, 3);
  assert.equal(result.addedCount, 2);
  assert.deepEqual(result.addedGids, [20002, 20003]);
  assert.deepEqual(result.sources, { briefInfo: 0, getAll: 3, visitors: 2 });
  assert.equal(result.errors.length, 1);
  assert.ok(result.errors[0].includes('GetBriefInfo'));
});

test('POST /api/friends/discover-gids 路由鉴权与返回结构', async () => {
  const routes = {};
  const app = {
    get: (path, handler) => { routes[`GET ${path}`] = handler; },
    post: (path, handler) => { routes[`POST ${path}`] = handler; },
  };
  let stored = [1001, 1002];
  registerAdminFriendRoutes({
    app,
    provider: {
      discoverQqFriendGids: async () => {
        stored = [1001, 1002, 1003];
        return {
          beforeCount: 2,
          afterCount: 3,
          addedCount: 1,
          addedGids: [1003],
          sources: { briefInfo: 3, getAll: 1, visitors: 2 },
          friendsCount: 3,
        };
      },
    },
    store: {
      getKnownFriendGids: () => stored,
    },
    getAccountIdFromRequest: req => req.headers['x-account-id'] || '',
    canAccessAccount: (_req, id) => id === 'acc-1',
    sendProviderError: (res, err) => res.status(500).json({ ok: false, error: err.message }),
  });

  function makeRes() {
    return {
      statusCode: 200,
      payload: null,
      status(code) { this.statusCode = code; return this; },
      json(data) { this.payload = data; return this; },
    };
  }

  const forbidden = makeRes();
  await routes['POST /api/friends/discover-gids']({ headers: { 'x-account-id': 'acc-2' } }, forbidden);
  assert.equal(forbidden.statusCode, 403);

  const okRes = makeRes();
  await routes['POST /api/friends/discover-gids']({ headers: { 'x-account-id': 'acc-1' } }, okRes);
  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.payload.ok, true);
  assert.equal(okRes.payload.data.addedCount, 1);
  assert.deepEqual(okRes.payload.data.knownFriendGids, [1001, 1002, 1003]);
});
