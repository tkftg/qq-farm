const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');

const { loadProto, types } = require('../src/utils/proto');
const { registerAdminCloseFriendRoutes } = require('../src/controllers/admin-close-friend-routes');

function loadCloseFriendWithMocks({ sendMsgAsync, bagItems = [], lands = [], automation = {}, preferredSeedId = 0 }) {
    const targetPath = require.resolve('../src/services/close-friend');
    const networkPath = require.resolve('../src/utils/network');
    const storePath = require.resolve('../src/models/store');
    const warehousePath = require.resolve('../src/services/warehouse');
    const friendApiPath = require.resolve('../src/services/friend-api');

    delete require.cache[targetPath];
    const origLoad = Module._load;

    const fakeNetwork = {
        sendMsgAsync,
        getUserState: () => ({ gid: 10001, accountId: '1' }),
    };
    const fakeStore = {
        getAutomation: () => ({ ...automation }),
        getCloseFriendHelpPlantSeedId: () => preferredSeedId,
        isAutomationOn: key => automation[key] === true,
    };
    const fakeWarehouse = {
        getBag: async () => ({ items: bagItems }),
        getBagItems: bag => bag?.items || [],
    };
    const fakeFriendApi = {
        enterFriendFarm: async gid => ({ lands, basic: { gid } }),
        leaveFriendFarm: async () => ({}),
    };

    Module._load = function patchedLoad(request, parent, isMain) {
        const resolved = Module._resolveFilename(request, parent, isMain);
        if (resolved === networkPath) return fakeNetwork;
        if (resolved === storePath) return fakeStore;
        if (resolved === warehousePath) return fakeWarehouse;
        if (resolved === friendApiPath) return fakeFriendApi;
        return origLoad.call(this, request, parent, isMain);
    };

    try {
        return require(targetPath);
    } finally {
        Module._load = origLoad;
    }
}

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

test('closefriendpb / friendpb / plantpb 密友与帮种帮收 Proto 编解码无冲突', async () => {
    await loadProto();

    assert.ok(types.CloseFriendInteractRecord);
    assert.ok(types.InteractRecordsReply);
    assert.notEqual(types.CloseFriendInteractRecord, types.InteractRecordsReply);

    const gfBytes = types.GetAllFriendsReply.encode(
        types.GetAllFriendsReply.create({
            game_friends: [{
                gid: 20002,
                name: '密友测试',
                level: 18,
                host_type: 1,
                intimacy_relation: { relation_type: 2, level: 3, intimacy: 520 },
            }],
        })
    ).finish();
    const gfDec = types.GetAllFriendsReply.decode(gfBytes);
    assert.equal(gfDec.game_friends[0].intimacy_relation.relation_type, 2);
    assert.equal(Number(gfDec.game_friends[0].intimacy_relation.level), 3);
    assert.equal(Number(gfDec.game_friends[0].intimacy_relation.intimacy), 520);

    const plantReqBytes = types.PlantRequest.encode(
        types.PlantRequest.create({
            items: [{ seed_id: 20001, land_ids: [1, 2] }],
            mode: 2,
            host_gid: 20002,
            reason: 1,
        })
    ).finish();
    const plantDec = types.PlantRequest.decode(plantReqBytes);
    assert.equal(plantDec.mode, 2);
    assert.equal(Number(plantDec.host_gid), 20002);

    const harvestReqBytes = types.HarvestRequest.encode(
        types.HarvestRequest.create({
            land_ids: [3, 4],
            host_gid: 20002,
            is_all: true,
            mode: 3,
        })
    ).finish();
    const harvestDec = types.HarvestRequest.decode(harvestReqBytes);
    assert.equal(harvestDec.mode, 3);
    assert.equal(Number(harvestDec.host_gid), 20002);
});

test('selectSeedForHelpPlant 优先选择低价普通单格种子，避开 2x2 与活动种子', async () => {
    await loadProto();
    const service = loadCloseFriendWithMocks({
        sendMsgAsync: async () => ({ body: Buffer.alloc(0) }),
    });

    const selected = service.selectSeedForHelpPlant([
        { id: 29003, count: 10 }, // 活动/2x2 种子（星语铃花）
        { id: 20001, count: 5 },  // 较贵普通种子（草莓）
        { id: 20002, count: 8 },  // 低价普通单格种子（白萝卜）
    ], 0);
    assert.ok(selected);
    assert.equal(selected.seedId, 20002);

    const explicit = service.selectSeedForHelpPlant([
        { id: 20002, count: 8 },
        { id: 20001, count: 5 },
    ], 20001);
    assert.equal(explicit.seedId, 20001);
});

test('helpPlantFriend 与 helpHarvestFriend 严格经 CheckCanHelp 校验并发出正确 mode', async () => {
    await loadProto();
    const sent = [];

    // 1. CheckCanHelp 返回 false 时拦截，不发 Plant/Harvest
    const blockedService = loadCloseFriendWithMocks({
        bagItems: [{ id: 20001, count: 10 }],
        lands: [{ id: 1, unlocked: true, plant: null }],
        sendMsgAsync: async (_svc, method) => {
            sent.push(method);
            if (method === 'CheckCanHelp') {
                return {
                    body: types.CheckCanHelpReply.encode(
                        types.CheckCanHelpReply.create({ can_help_plant: false, can_help_harvest: false })
                    ).finish(),
                };
            }
            throw new Error(`Should not send ${method}`);
        },
    });

    const blockedPlant = await blockedService.helpPlantFriend(20002);
    assert.equal(blockedPlant.ok, false);
    assert.equal(blockedPlant.reason, 'not_allowed');
    assert.deepEqual(sent, ['CheckCanHelp']);

    const blockedHarvest = await blockedService.helpHarvestFriend(20002);
    assert.equal(blockedHarvest.ok, false);
    assert.equal(blockedHarvest.reason, 'not_allowed');

    // 2. CheckCanHelp 返回 true 时发出 PLANT_MODE_HELP(2) 和 HARVEST_MODE_HELP(3)
    const okSent = [];
    const nowSec = Math.floor(Date.now() / 1000);
    const okService = loadCloseFriendWithMocks({
        bagItems: [{ id: 20001, count: 5 }],
        lands: [
            { id: 1, unlocked: true, plant: null },
            { id: 2, unlocked: true, plant: null },
            { id: 3, unlocked: true, plant: { id: 1020001, phases: [{ phase: 6, begin_time: nowSec - 60 }] } },
        ],
        sendMsgAsync: async (_svc, method, buf) => {
            okSent.push({ method, buf });
            if (method === 'CheckCanHelp') {
                return {
                    body: types.CheckCanHelpReply.encode(
                        types.CheckCanHelpReply.create({ can_help_plant: true, can_help_harvest: true })
                    ).finish(),
                };
            }
            if (method === 'Plant') {
                const dec = types.PlantRequest.decode(buf);
                assert.equal(dec.mode, 2);
                assert.equal(Number(dec.host_gid), 20002);
                assert.deepEqual(dec.items[0].land_ids.map(Number), [1, 2]);
                return { body: types.PlantReply.encode(types.PlantReply.create({})).finish() };
            }
            if (method === 'Harvest') {
                const dec = types.HarvestRequest.decode(buf);
                assert.equal(dec.mode, 3);
                assert.equal(Number(dec.host_gid), 20002);
                assert.deepEqual(dec.land_ids.map(Number), [3]);
                return { body: types.HarvestReply.encode(types.HarvestReply.create({ land: [{ id: 3, unlocked: true }] })).finish() };
            }
            return { body: Buffer.alloc(0) };
        },
    });

    const pRes = await okService.helpPlantFriend(20002);
    assert.equal(pRes.ok, true);
    assert.equal(pRes.plantedCount, 2);

    const hRes = await okService.helpHarvestFriend(20002);
    assert.equal(hRes.ok, true);
    assert.equal(hRes.harvestedCount, 1);
    assert.deepEqual(okSent.map(x => x.method), ['CheckCanHelp', 'Plant', 'CheckCanHelp', 'Harvest']);
});

test('密友 HTTP 路由参数校验、权限拦截与转发', async () => {
    const { app, routes } = buildApp();
    const calls = [];
    registerAdminCloseFriendRoutes({
        app,
        provider: {
            getStatus: () => ({ connection: { connected: true } }),
            getCloseFriendOverview: async (id, force) => { calls.push(['overview', id, force]); return { closeFriends: [] }; },
            applyCloseFriend: async (id, gid, rel) => { calls.push(['apply', id, gid, rel]); return { ok: true }; },
            acceptCloseFriend: async (id, gid, at) => { calls.push(['accept', id, gid, at]); return { ok: true }; },
            rejectCloseFriend: async (id, gid, at) => { calls.push(['reject', id, gid, at]); return { ok: true }; },
            dissolveCloseFriend: async (id, gid) => { calls.push(['dissolve', id, gid]); return { ok: true }; },
            setCloseFriendRemark: async (id, gid, r) => { calls.push(['remark', id, gid, r]); return { ok: true }; },
            setCloseFriendPrivilege: async (id, gid, s) => { calls.push(['privilege', id, gid, s]); return { ok: true }; },
            claimCloseFriendReward: async (id, input) => { calls.push(['claim', id, input]); return { ok: true }; },
            helpPlantCloseFriend: async (id, gid, o) => { calls.push(['helpPlant', id, gid, o]); return { ok: true }; },
            helpHarvestCloseFriend: async (id, gid, o) => { calls.push(['helpHarvest', id, gid, o]); return { ok: true }; },
        },
        getAccountIdFromRequest: () => '1',
        canAccessAccount: () => true,
        sendProviderError: (res, err) => res.status(500).json({ ok: false, error: err.message }),
    });

    const rBadRel = buildRes();
    await routes.post['/api/close-friends/apply']({ body: { gid: 20002, relationType: 9 } }, rBadRel.res);
    assert.equal(rBadRel.out.statusCode, 400);

    const rPriv = buildRes();
    await routes.post['/api/close-friends/privilege']({ body: { gid: 20002, disableHelpPlant: false } }, rPriv.res);
    assert.equal(rPriv.out.statusCode, 200);
    assert.deepEqual(calls[0], ['privilege', '1', 20002, { disableHelpPlant: false }]);

    const rHelp = buildRes();
    await routes.post['/api/close-friends/help-plant']({ body: { gid: 20002, seedId: 20001 } }, rHelp.res);
    assert.equal(rHelp.out.statusCode, 200);
    assert.deepEqual(calls[1], ['helpPlant', '1', 20002, { seedId: 20001, landIds: null }]);
});

test('密友帮收只计回包确认地块，警告优先，空回包不重发', async () => {
    await loadProto();
    let calls = 0;
    const service = loadCloseFriendWithMocks({
        lands: [1, 2, 3].map(id => ({ id, unlocked: true, plant: { id: 1020001, phases: [{ phase: 6 }] } })),
        sendMsgAsync: async (_svc, method) => {
            if (method === 'CheckCanHelp') return { body: types.CheckCanHelpReply.encode({ can_help_harvest: true }).finish() };
            assert.equal(method, 'Harvest');
            return { body: types.HarvestReply.encode(++calls === 1
                ? { land: [{ id: 1 }, { id: 2 }], warnings: { 2: '作物已收获' } } : {}).finish() };
        },
    });
    const first = await service.helpHarvestFriend(20002);
    assert.deepEqual(first.landIds, [1]);
    assert.equal(first.failedCount, 1);
    assert.equal(first.unconfirmedCount, 1);
    const second = await service.helpHarvestFriend(20002);
    assert.equal(second.ok, false);
    assert.equal(second.unconfirmedCount, 3);
    assert.equal(calls, 2);
});

test('帮铲枯株需密友授权，预览后重新校验且只能确认一次', async () => {
    await loadProto();
    const lands = [7, 6, 2].map((phase, i) => ({
        id: i + 1, unlocked: true, plant: { id: 1020001, phases: [{ phase }] },
    }));
    let allowed = true;
    let writes = 0;
    const service = loadCloseFriendWithMocks({
        lands,
        sendMsgAsync: async (_svc, method, bytes) => {
            if (method === 'GetCloseFriends') return { body: types.CloseFriendGetCloseFriendsReply.encode({
                is_open: true, close_friends: [{ gid: 20002 }],
            }).finish() };
            if (method === 'CheckCanHelp') return { body: types.CheckCanHelpReply.encode({ can_help_harvest: allowed }).finish() };
            assert.equal(method, 'RemovePlant');
            const req = types.RemovePlantRequest.decode(bytes);
            assert.equal(req.mode, 2);
            assert.equal(Number(req.host_gid), 20002);
            assert.deepEqual(req.land_ids.map(Number), [1]);
            writes++;
            return { body: types.RemovePlantReply.encode({ land: [{ id: 1 }] }).finish() };
        },
    });
    await assert.rejects(service.previewDeadLands(10001), /其他密友/);
    const first = await service.previewDeadLands(20002);
    assert.deepEqual(first.landIds, [1]);
    lands[0].plant.phases[0].phase = 2;
    await assert.rejects(service.clearDeadLands(20002, first.ticket), /变化/);
    lands[0].plant.phases[0].phase = 7;
    const second = await service.previewDeadLands(20002);
    allowed = false;
    await assert.rejects(service.clearDeadLands(20002, second.ticket), /未授权/);
    allowed = true;
    const third = await service.previewDeadLands(20002);
    assert.equal((await service.clearDeadLands(20002, third.ticket)).ok, true);
    await assert.rejects(service.clearDeadLands(20002, third.ticket), /失效/);
    assert.equal(writes, 1);
});
