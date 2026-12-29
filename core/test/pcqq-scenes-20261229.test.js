const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { Writer } = require('protobufjs');
const { loadProto, getRoot, types } = require('../src/utils/proto');
const calls = [];
let active = 1;
let defaultScene = 3;
let disabled = 0;
let monthCard = true;
const mock = {
  refreshSceneInfo: async () => ({
    globalSceneId: active, unlockedSystemIds: [118], sceneStatuses: { 1: 1, 2: 5, 3: disabled ? 3 : 2 },
  }),
  async sendMsgAsync(service, method, body) {
    const prefix = service.slice(0, service.lastIndexOf('.'));
    const type = suffix => getRoot().lookupType(prefix + '.' + method + suffix);
    const request = type('Request');
    const fields = request.toObject(request.decode(body), { longs: Number });
    calls.push({ method, fields });
    if (method === 'SetGenericSetting') {
      if (fields.key === 'default_globalscene') defaultScene = fields.value.int_val;
      else if (fields.key === 'disable_restaurant') disabled = fields.value.int_val;
      else assert.fail('未知设置键');
    }
    if (method === 'SetUserSettings') monthCard = !fields.disable_month_card;
    const result = {
      GetUserSettings: { settings: { disable_month_card: !monthCard } },
      GetGenericSettings: { settings: [
        { key: 'default_globalscene', value: { int_val: defaultScene }, has_value: true },
        { key: 'disable_restaurant', value: { int_val: disabled }, has_value: true },
      ] },
    }[method] || {};
    return { body: type('Reply').encode(result).finish() };
  },
};
const id = require.resolve('../src/utils/network');
require.cache[id] = { id, filename: id, loaded: true, exports: mock };
const { visitorRows, normalizeInteractRecord } = require('../src/services/interact');
const { normalizeCareer } = require('../src/services/career');
const { restaurantProgress } = require('../src/services/restaurant-analyzer');
const { canPlay, sceneSnapshot, applySceneInfo } = require('../src/services/scene-state');
const { filterActivityList } = require('../src/services/activity-scenes');
const { gameSettings, changeGameSetting } = require('../src/services/panel-game-settings');
before(async () => { await loadProto(); });

test('访客 V1 按操作人关联，双发只计一次，缺失的操作人不串号', () => {
  const bytes = Writer.create()
    .uint32(10).fork().uint32(24).int64(111).ldelim()
    .uint32(18).fork().uint32(8).int64(1800000000).uint32(16).int64(102).uint32(24).int64(777)
    .uint32(34).fork().uint32(66).fork().uint32(8).int64(1900001).uint32(16).int64(10).uint32(24).int64(20).uint32(32).int32(1).ldelim().ldelim().ldelim()
    .uint32(18).fork().uint32(24).int64(999).ldelim()
    .uint32(26).fork().uint32(8).int64(777).uint32(18).fork().uint32(8).int64(777)
    .uint32(18).string('示例').uint32(40).int64(9).uint32(104).int64(15).ldelim().ldelim().finish();
  const reply = types.InteractRecordsReply.decode(bytes);
  const rows = visitorRows(reply);
  assert.equal(rows.length, 1);
  const row = normalizeInteractRecord(rows[0], 0, 3);
  assert.deepEqual([row.nick, row.level, row.dishId, row.studyStart, row.studyEnd, row.studyPhase], ['示例', 15, 1900001, 10, 20, 1]);
  assert.equal(normalizeInteractRecord(rows[0], 0, 2).level, 9);
  assert.equal(visitorRows({ records: reply.records })[0].visitor_gid.toString(), '111');
});

test('分场景生涯优先使用新版农场，兼容纯旧版', () => {
  const bytes = Writer.create().uint32(16).int64(11)
    .uint32(130).fork().uint32(16).int64(81).ldelim()
    .uint32(138).fork().uint32(16).int64(123).ldelim()
    .uint32(146).fork().uint32(64).int64(99)
    .uint32(98).fork().uint32(8).int64(1900001).uint32(16).int64(4).ldelim().ldelim().finish();
  const view = normalizeCareer(types.CareerInfoGetReply.decode(bytes), 1);
  assert.deepEqual([view.totalHarvestCount, view.ranch.totalProduced, view.restaurant.totalSold, view.restaurant.items[0].harvestCount], [123, 81, 99, 4]);
  assert.equal(normalizeCareer({ total_harvest_count: 42 }, 2).totalHarvestCount, 42);
});

test('场景登录只接受匹配快照，关闭及锁定状态覆盖旧解锁列表', () => {
  const state = {};
  const reply = types.PlayerSceneLoginReply.decode(Buffer.from([8, 3, 98, 2, 18, 0]));
  assert.equal(sceneSnapshot(reply, 3).length, 2);
  assert.throws(() => sceneSnapshot(reply, 1));
  assert.throws(() => sceneSnapshot({ ...reply, restaurant_scene_ext_data: null, farm_scene_ext_data: [1] }, 3));
  applySceneInfo(state, { active_global_scene_id: 3, unlocked_scenes: [1, 2], scene_statuses: { 2: 5, 3: 2 } });
  assert.equal(canPlay(state, 2), false);
  assert.equal(canPlay(state, 3), true);
  assert.equal(state.globalSceneId, 3);
  applySceneInfo(state, { scene_statuses: { 3: 3 } });
  assert.equal(canPlay(state, 3), false);
});

test('活动场景，空列表归农场，0 通用，子活动独立过滤', () => {
  const node = (...ids) => ({ activity: { game_scene_ids: ids } });
  const group = { ...node(0), children: [node(1), node(2), node(3), node()] };
  const view = filterActivityList({ groups: [group, node()] }, 2);
  assert.equal(view.groups.length, 1);
  assert.deepEqual(view.groups[0].children, [node(2)]);
  assert.equal(filterActivityList({ groups: [group, node()] }).groups.length, 2);
  assert.equal(Buffer.from(types.ActivityListRequest.encode({ game_scene_id: 2 }).finish()).toString('hex'), '0802');
});

test('餐厅累计经验换算本级进度及服务器等级上限', () => {
  assert.deepEqual(restaurantProgress(2, 4000, 100), { current: 3000, needed: 6000, max: false, percent: 50 });
  assert.equal(restaurantProgress(2, 4000, 2).max, true);
  assert.equal(restaurantProgress(100, 2930429600, 100).max, true);
  assert.equal(restaurantProgress(0, 0, 100), null);
});

test('仅写明确选择的偏好，布尔 false 也发出，写后回读', async () => {
  const start = await gameSettings();
  assert.equal(start.preferences.monthCard, true);
  assert.equal(start.preferences.board, false);
  assert.equal(calls.filter(c => c.method.startsWith('Set')).length, 0);
  await changeGameSetting({ key: 'monthCard', value: false });
  const end = await changeGameSetting({ key: 'monthCard', value: true });
  assert.equal(end.preferences.monthCard, true);
  assert.deepEqual(calls.filter(c => c.method === 'SetUserSettings').map(c => c.fields),
    [{ disable_month_card: true }, { disable_month_card: false }]);
});

test('拒绝未开放和当前场景关闭，关闭默认餐厅时切回农场', async () => {
  calls.length = 0;
  active = 3;
  await assert.rejects(changeGameSetting({ key: 'gameplay', scene: 3, value: false }));
  await assert.rejects(changeGameSetting({ key: 'preferred', value: 2 }));
  await assert.rejects(changeGameSetting({ key: 'offline', value: true }));
  await assert.rejects(changeGameSetting({ key: 'gameplay', value: 'false', scene: 3 }));
  assert.equal(calls.some(c => c.method.startsWith('Set')), false);
  active = 1;
  const result = await changeGameSetting({ key: 'gameplay', scene: 3, value: false });
  assert.equal(result.preferred, 1);
  assert.equal(result.scenes[2].enabled, false);
  assert.deepEqual(calls.filter(c => c.method === 'SetGenericSetting').map(c => c.fields.key), ['disable_restaurant', 'default_globalscene']);
});
