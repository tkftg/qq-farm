const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-panel-'));
process.env.FARM_DATA_DIR = sandbox;
process.env.FARM_ACCOUNT_ID = 'mock-account';
const { getRoot, loadProto } = require('../src/utils/proto');

const calls = [];
const replies = new Map();
const uid = '9007199254740997';

async function sendMsgAsync(service, method, bytes) {
  const root = getRoot();
  const name = `${service.slice(0, service.lastIndexOf('.'))}.${method}`;
  const req = root.lookupType(`${name}Request`);
  const res = root.lookupType(name + (name.startsWith('msgboardpb.') ? 'Response' : 'Reply'));
  calls.push({ service, method, args: req.toObject(req.decode(bytes), { longs: String }) });
  require('../src/services/pasture-context').noteSent(service, method);
  const fixture = replies.get(method) || {};
  if (fixture instanceof Error) throw fixture;
  for (const key of Object.keys(fixture)) assert.ok(res.fields[key], `${name}.${key}`);
  return { body: res.encode(res.fromObject(fixture)).finish() };
}

function mock(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, exports, loaded: true };
}

const mockUserState = { gid: 10, globalSceneId: 1, equipAvatarFrames: [] };
mock('../src/utils/network', { sendMsgAsync, getUserState: () => mockUserState });
mock('../src/services/pasture-scene', { inRanchScene: fn => fn() });
mock('../src/services/warehouse', {
  invalidatePanelBagCache() {},
  getBagForPanel: async () => [{ id: 101, uid, count: 2, is_locked: true }],
  getBagItems: rows => rows,
});
const { runPanelAction: run } = require('../src/services/panel-actions');

test.before(async () => { await loadProto(); getRoot().resolveAll(); });
test.beforeEach(() => { calls.length = 0; replies.clear(); });

test('panel rejects arbitrary methods and invalid parameters before transport', async () => {
  for (const key of ['constructor', '__proto__', 'BuyBuilding', 'sendMsgAsync']) {
    await assert.rejects(run(key), /不支持/);
  }
  await assert.rejects(run('lock', { uids: [Number(uid)], locked: true }));
  await assert.rejects(run('lock', { uids: [uid], locked: 'false' }));
  await assert.rejects(run('mailDelete', { box: 1, ids: [] }));
  assert.equal(calls.length, 0);
});

test('inventory keeps 64-bit uids, distinguishes individual lock failures and previews without consuming', async () => {
  const { items } = await run('inventory');
  assert.equal(items[0].uid, uid);
  assert.equal(items[0].locked, true);
  replies.set('LockItems', { failures: [{ uid, reason_desc: '失败' }] });
  const outcome = await run('lock', { uids: [uid, uid], locked: true });
  assert.equal(outcome.failures[0].uid, uid);
  assert.deepEqual(calls[0].args.uids, [uid]);
  await run('lock', { uids: [uid], locked: false });
  replies.set('GetRandomPackInfo', { groups: [{ items: [{ item_id: 10, probability: 120 }] }] });
  assert.equal((await run('preview', { id: 5 }))[0][0].probability, 120);
  assert.deepEqual(calls.map(c => c.method), ['LockItems', 'UnlockItems', 'GetRandomPackInfo']);
});

test('mail verifies the box and attachments before batch operations and retains partial failures', async () => {
  const p = { box: 2, ids: ['abc'] };
  replies.set('GetEmailList', { emails: [{ id: 'abc', has_reward: true }] });
  await assert.rejects(run('mailDelete', p), /附件/);
  assert.equal(calls.length, 1);
  const list = await run('mailList', { box: 2 });
  assert.equal(list.emails[0].id, 'abc');
  replies.set('ReadEmail', { email: { email_id: 'abc', content: '正文' } });
  assert.equal((await run('mailRead', { box: 2, id: 'abc' })).content, '正文');
  await run('mailClaim', p);
  replies.set('GetEmailList', { emails: [{ id: 'abc' }] });
  await run('mailMark', p);
  replies.set('BatchDeleteEmail', { undeleted_email_ids: ['abc'] });
  assert.deepEqual((await run('mailDelete', p)).remaining, ['abc']);
  assert.ok(calls.every(x => x.args.box_type === 2 && x.args.global_scene_id === 1));
});

test('dog price changes stop purchase and dog and skin ids are independent', async () => {
  replies.set('GetDogInfo', { dogs: [{ id: 7, price: 55 }] });
  const dogs = require('../src/services/dog-skill-gifts');
  await assert.rejects(dogs.buyAndActivateDog(7, 50), /价格/);
  assert.equal(calls.length, 1);
  assert.equal((await run('dogList')).dogs[0].price, '55');
  await dogs.buyAndActivateDog(7, 55);
  await run('dogViewed', { dog: 7 });
  await run('dogViewed', { skin: 16 });
  await run('dogSkin', { dog: 7, skin: 16 });
  assert.deepEqual(calls.at(-1).args, { dog_id: '7', id: '16' });
  await run('dogSkin', { dog: 7, skin: '0' });
  assert.equal(calls.at(-1).args.skin_type, '1');
});

test('collections resolve local catalog and use distinct own, friend, like and wish methods', async () => {
  const p = { id: 1, gid: uid };
  const mine = await run('collectionView');
  assert.ok(mine.cards.length > 0 && mine.cards.every(c => Number(c.id) > 0));
  await run('collectionView', p);
  assert.equal(calls.at(-1).args.friend_gid, uid);
  await run('collectionDetails', { id: 1 });
  await run('collectionDetails', p);
  await run('likeCollection', p);
  await run('wish', { id: 1, cancel: false });
  await run('wish', { id: 1, cancel: true });
  assert.deepEqual(calls.slice(-5).map(x => x.method), ['GetCollectionDetail', 'GetFriendCollectionDetail', 'LikeCollection', 'ToggleCollectionWish', 'CancelCollectionWish']);
});

test('wardrobe keeps owned, equipped and viewed items separate', async () => {
  replies.set('SkinsOwned', { skins: [{ id: 1 }, { id: 2 }] });
  replies.set('SkinsEquipped', { skins: [{ id: 2 }] });
  assert.deepEqual((await run('dress')).skins.map(s => s.equipped), [false, true]);
  await run('equipSkin', { id: 1, type: 2 });
  await run('equipSet', { ids: [1, 2] });
  await run('skinSeen', { ids: [1] });
  await run('friendDress', { gid: uid });
  await run('equipPart', { id: 2, remove: true });
  assert.equal(calls.at(-1).args.operate, '2');
  await run('setEffect', { id: 1, effect: 4, enabled: true });
  await run('frameEquip', { id: 3, remove: false, previous: 1 });
  assert.equal(calls.at(-1).method, 'UpdateEquip');
  mockUserState.equipAvatarFrames = [{ id: 201, type: 1, priority: 10 }];
  replies.set('AvatarFramesOwned', { avatar_frames: [{ id: 101, type: 1 }, { id: 201, type: 1 }, { id: 301, type: 1 }] });
  const frameRows = await run('frameList');
  assert.equal(calls.at(-1).method, 'AvatarFramesOwned');
  assert.equal(calls.at(-1).args.type, 1);
  assert.equal(calls.some(c => c.method === 'AvatarFramesEquiped'), false);
  assert.equal(frameRows.length, 2);
  assert.equal(frameRows[0].name, '金穗至尊SVIP框');
  assert.equal(frameRows[0].equipped, true);
  assert.equal(frameRows[1].equipped, false);
  await run('frameEquip', { id: 1, remove: false });
  await run('frameEquip', { id: 1, remove: true });
  await run('frameSeen', { ids: [1] });
});

test('homestead checks prices, region state and remaining consumables again before writes', async () => {
  const cost = [{ id: 2, count: 43 }];
  const p = { id: 20, quote: '2x43' };
  replies.set('GetMainCityInfo', { goods: [{ goods_id: 20, state: 1, cost }] });
  assert.equal((await run('city')).goods[0].quote, p.quote);
  await assert.rejects(run('buyBuilding', { ...p, quote: '' }), /消耗/);
  await run('buyBuilding', p);
  const cell = { region_id: 3, status: 6, unlock_need: cost };
  replies.set('AllCells', { cells: [cell], region_speed_up: { item_id: 10, own_count: 2 } });
  assert.equal((await run('estate')).regions[0].quote, p.quote);
  await run('unlockRegion', { region: 3, quote: p.quote });
  cell.status = 7;
  await assert.rejects(run('unlockRegion', { region: 3, quote: p.quote }));
  await assert.rejects(run('speedUp', { region: 3, item: 10, count: 3 }));
  await run('speedUp', { region: 3, item: 10, count: 1 });
  cell.status = 8;
  await run('completeRegion', { region: 3 });
  assert.equal(calls.filter(c => c.method === 'SpeedUpRegionUnlock').length, 1);
});

test('building placement, movement, removal and ranch weight rank preserve instance ids', async () => {
  const p = { id: uid, x: 0, y: 2, rotation: 1 };
  await run('place', p);
  assert.equal(calls.at(-1).args.inst_id, uid);
  await run('move', p);
  assert.equal(calls.at(-1).args.instance_id, uid);
  await run('remove', p);
  replies.set('GetFacilityInfo', { info: { name: '小屋' } });
  assert.equal((await run('building', p)).name, '小屋');
  await run('knownGoods', { ids: [1] });
  await run('knownBuildings', { ids: [uid] });
  assert.ok((await run('animals')).length);
  await run('rank', { id: 60001 });
  replies.set('GetMainCityInfo', { main_city: { speed_up: { item_id: 10, own_count: 3 }, upgrade: { inst_id: uid } } });
  await run('speedUp', { id: uid, item: 10, count: 1 });
});

test('friend, close friend, recommendation and board operations bind to expected ids', async () => {
  const p = { gid: uid };
  await run('friendList');
  await run('friendSettings');
  await run('blocked');
  await run('friendTag', { ...p, follow: true });
  assert.equal(calls.at(-1).args.tags.is_follow, true);
  await run('blockFriend', { ...p, block: true });
  await run('blockFriend', { ...p, block: false });
  await run('blockRequests', { block: true });
  await run('rejectRequests', { ids: [uid] });
  await run('recommendations', { offset: 20 });
  await run('recommendations', { encryptedData: 'mock', iv: 'mock' });
  await assert.rejects(run('applyRecommendations', { ids: [uid] }), /未全部成功/);
  await run('candidatesSeen');
  await run('interactionsSeen');
  replies.set('GetMsgBoardProfile', { profile: { welcome_message: '你好' } });
  assert.equal((await run('boardProfile', p)).welcomeMessage, '你好');
  await run('messageDetails', { id: 'abc' });
  await run('welcomeLike', { id: 'abc', like: true });
  assert.deepEqual(calls.at(-1).args, { entry_id: 'abc', is_like: true });
});

test('community and reward routes check live eligibility and claim only selected rewards', async () => {
  await run('community');
  await run('members', { page: 1 });
  await run('communityChoices', { recommended: false });
  await run('communityChoices', { recommended: true });
  await run('bindGroup', { id: 'abc' });
  await run('groupGift');
  await run('leaveGroup');
  await run('followGift');
  await run('followSeen');
  await run('packets');
  await run('invites');
  await assert.rejects(run('claimBenefit', { type: 'follow' }));
  replies.set('GetFollowGiftStatus', { is_followed: true });
  await run('claimBenefit', { type: 'follow' });
  replies.set('GetInviteInfo', { invite_info: { awards: [{ id: 3, can_award: true }] } });
  await run('claimBenefit', { type: 'invite', id: 3 });
  replies.set('GetTodayClaimStatus', { activities: [{ activity_id: 4, status: 1 }] });
  replies.set('ClaimRedPacket', { item: { id: 2, count: 5 } });
  const items = await run('claimBenefit', { type: 'packet', id: 4 });
  assert.equal(items[0].count, 5);
});

test('lost purchase reply reserves costs until the result is acknowledged', async () => {
  const operations = require('../src/services/pasture-operations');
  const p = { id: 42, quote: '1x10' };
  replies.set('GetMainCityInfo', { goods: [{ goods_id: 42, state: 1, cost: [{ id: 1, count: 10 }] }] });
  replies.set('BuyBuilding', new Error('timeout'));
  await assert.rejects(run('buyBuilding', p), /结果未知/);
  await assert.rejects(run('buyBuilding', p), /先在牧场页面核对/);
  assert.equal(calls.filter(c => c.method === 'BuyBuilding').length, 1);
  assert.equal(Number(operations.reserved('mock-account', 'item:1')), 10);
  operations.acknowledge('mock-account', operations.pending('mock-account')[0].id);
  assert.equal(operations.pending('mock-account').length, 0);
});

test('gift code history reloads only masked records for the same account', async () => {
  const modulePath = require.resolve('../src/services/giftcode');
  const gift = require(modulePath);
  await gift.redeemGiftCode('MOCK-2026');
  replies.set('RedeemGiftCode', new Error('MOCK-9999 failed'));
  await assert.rejects(gift.redeemGiftCode('MOCK-9999'));
  delete require.cache[modulePath];
  const records = require(modulePath).getGiftCodeHistory();
  assert.equal(records.length, 2);
  assert.equal(records[0].ok, false);
  assert.equal(records[1].code, '***2026');
  assert.doesNotMatch(JSON.stringify(records), /MOCK/);
  process.env.FARM_ACCOUNT_ID = 'other-account';
  delete require.cache[modulePath];
  assert.deepEqual(require(modulePath).getGiftCodeHistory(), []);
  process.env.FARM_ACCOUNT_ID = 'mock-account';
});

test('account-scoped panel route stops missing and unauthorized accounts before invoking worker', async () => {
  const { registerAdminExtraFeaturesRoutes } = require('../src/controllers/admin-extra-features-routes');
  const routes = new Map();
  const requests = [];
  registerAdminExtraFeaturesRoutes({
    app: { get() {}, post: (url, fn) => routes.set(url, fn) },
    getAccountIdFromRequest: req => req.account,
    canAccessAccount: (_, account) => account === 'allowed',
    provider: { runPanelAction: async (...args) => requests.push(args) },
    sendProviderError: (_, err) => { throw err; },
  });
  const post = routes.get('/api/panel/:action');
  const res = { status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
  const input = { params: { action: 'inventory' }, body: {} };
  await post(input, res);
  assert.equal(res.code, 400);
  await post({ ...input, account: 'blocked' }, res);
  assert.equal(res.code, 403);
  assert.equal(requests.length, 0);
  await post({ ...input, account: 'allowed' }, res);
  assert.deepEqual(requests, [['allowed', 'inventory', {}]]);
  assert.equal(res.data.ok, true);
});

test('旅行加成过滤零值，图鉴按类型取等级，仅清除指定果实', async () => {
  replies.set('GetTravelLevelBonus', { bonus: { duration_reduce: 1000, hidden_rate_bonus: 25 } });
  assert.deepEqual((await run('travelLevelBonus')).map(x => x.percent), [-10, 0.25]);
  replies.set('GetIllustratedLevelListV2', { levels: [{ level: 3, point_condition: 12, can_claim: true,
    buff_effects: [{ attr_id: 3, attr_value: 2 }], rewards: [{ id: 1001, count: 12 }] }] });
  const [level] = await run('illustratedLevels', { type: 2 });
  assert.equal(calls.at(-1).args.type, 2);
  assert.equal(level.claimable, true);
  assert.equal(level.required, 12);
  assert.equal(level.rewards[0].count, 12);
  assert.deepEqual(level.effects, [{ effectType: 3, value: 2 }]);
  await assert.rejects(run('illustratedRead', { fruitId: 44 }), /未确认/);
  replies.set('ClearNewUnlockedFruitsV2', { cleared_fruit_ids: [44] });
  await run('illustratedRead', { fruitId: 44 });
  assert.deepEqual(calls.at(-1).args.fruit_ids, [44]);
});

test('只在本场景需要弹窗时查询访客离线汇总', async () => {
  replies.set('GetInteractInfo', { has_unread: true });
  assert.equal((await run('visitorInfo', { scene: 1 })).unread, true);
  assert.equal(calls.length, 1);
  replies.set('GetInteractInfo', { need_popup: true });
  replies.set('GetInteractSummary', { summary: { total_steal_count: 3 } });
  assert.equal((await run('visitorInfo', { scene: 2 })).summary.total_steal_count, '3');
  assert.deepEqual(calls.map(x => x.args.global_scene_id), [1, 2, 2]);
});

test('环境模式仅供当前已穿戴且生效的套装，切换时重新校验', async () => {
  assert.equal((await run('dress')).environment, null);
  replies.set('SkinsEquipped', { skins: [{ id: 50 }], active_set_effects: [{ set_id: 8, effect_type: 1, is_active: true }] });
  replies.set('GetSkinEffectTypeParams', { effect_type_params: { 1: { param1_int: 3 } } });
  assert.deepEqual((await run('dress')).environment, { setId: '8', mode: 3 });
  await assert.rejects(run('setEnvironment', { setId: 10, mode: 2 }), /变化/);
  await run('setEnvironment', { setId: 8, mode: 2 });
  assert.equal(calls.at(-1).args.params.param1_int, '2');
  assert.equal(calls.at(-1).args.type_id, '1');
});

test('PC QQ c28a6 访客第 11 字段支持无框、单框、多框，9 和 12 独立', () => {
  const record = getRoot().lookupType('gamepb.interactpb.InteractRecord');
  const { normalizeInteractRecord } = require('../src/services/interact');
  for (const [hex, frames] of [['', []], ['5a020801', ['1']], ['5a0208015a020865', ['1', '101']]]) {
    const raw = record.decode(Buffer.from('4801' + hex + '6002', 'hex'));
    const row = normalizeInteractRecord(raw);
    assert.deepEqual(row.avatarFrames.map(f => f.id), frames);
    assert.equal(row.authorizedStatus, 1);
    assert.equal(row.hostType, 2);
    assert.equal('landId' in row, false);
  }
});

test('RefreshLands 只向当前自家农场发送地块与场景，按字段 1 解码返回的土地', async () => {
  const { refreshOwnLands } = require('../src/services/farm-api');
  await assert.rejects(refreshOwnLands(11, [1]), /自家/);
  assert.equal(calls.length, 0);
  replies.set('RefreshLands', { lands: [{ id: 1 }, { id: 2 }] });
  assert.deepEqual((await refreshOwnLands(10, [1, 2])).map(row => Number(row.id)), [1, 2]);
  assert.deepEqual(calls[0].args, { host_gid: '10', land_ids: ['1', '2'], host_type: 0, reason: 0 });
  const type = getRoot().lookupType('gamepb.plantpb.RefreshLandsReply');
  assert.equal(Number(type.decode(Buffer.from('0a020807', 'hex')).lands[0].id), 7);
});
