const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { loadProto, types } = require('../src/utils/proto');
const analyzer = require('../src/services/pet-travel-analyzer');
const { registerAdminPetTravelRoutes } = require('../src/controllers/admin-pet-travel-routes');

test('DeployDog / WithdrawDog / 结伴邀请 Proto 编解码往返一致', async () => {
    await loadProto();

    const deployReq = types.DeployDogRequest.decode(
        types.DeployDogRequest.encode(types.DeployDogRequest.create({ dog_id: 90003 })).finish()
    );
    assert.equal(Number(deployReq.dog_id), 90003);

    const deployRsp = types.DeployDogReply.decode(
        types.DeployDogReply.encode(types.DeployDogReply.create({
            deployed_dog_id: 90003,
            previous_deployed_dog_id: 90031,
        })).finish()
    );
    assert.equal(Number(deployRsp.deployed_dog_id), 90003);
    assert.equal(Number(deployRsp.previous_deployed_dog_id), 90031);

    const withdrawRsp = types.WithdrawDogReply.decode(
        types.WithdrawDogReply.encode(types.WithdrawDogReply.create({ withdrawn_dog_id: 90003 })).finish()
    );
    assert.equal(Number(withdrawRsp.withdrawn_dog_id), 90003);

    const sendInviteReq = types.TravelSendInviteRequest.decode(
        types.TravelSendInviteRequest.encode(types.TravelSendInviteRequest.create({ gids: [1001, 1002] })).finish()
    );
    assert.deepEqual(sendInviteReq.gids.map(Number), [1001, 1002]);

    const recvRsp = types.TravelListReceivedInvitesReply.decode(
        types.TravelListReceivedInvitesReply.encode(types.TravelListReceivedInvitesReply.create({
            invites: [{
                trip_id: 5566,
                gid: 2001,
                name: '小明',
                total_seconds: 1800,
                elapsed_seconds: 120,
                standard_minutes: 30,
                state: 1,
                invite_token: 'inv-tok-1',
            }],
        })).finish()
    );
    assert.equal(recvRsp.invites.length, 1);
    assert.equal(Number(recvRsp.invites[0].trip_id), 5566);
    assert.equal(recvRsp.invites[0].invite_token, 'inv-tok-1');
});

test('selectAutoAcceptInvite 与 selectAutoSendInviteGids 策略与白名单筛选', () => {
    const received = analyzer.normalizeReceivedInvites({
        invites: [
            { trip_id: 101, gid: 5001, name: '好友A', total_seconds: 1800, elapsed_seconds: 300, state: 1, invite_token: 't1' },
            { trip_id: 102, gid: 5002, name: '好友B', total_seconds: 1800, elapsed_seconds: 100, state: 1, invite_token: 't2' },
            { trip_id: 103, gid: 5003, name: '好友C', total_seconds: 1800, elapsed_seconds: 10, state: 2, invite_token: 't3' }, // 已结伴不可接受
        ],
    });

    // 无白名单时按 elapsedSeconds 升序选最新可加入邀请
    const anyPick = analyzer.selectAutoAcceptInvite(received, []);
    assert.equal(anyPick?.hostGid, 5002);

    // 指定白名单时仅选白名单好友，且按白名单先后优先
    const wlPick = analyzer.selectAutoAcceptInvite(received, [5003, 5001, 5002]);
    assert.equal(wlPick?.hostGid, 5001);

    // 未在白名单内的邀请必须返回 null
    const noMatch = analyzer.selectAutoAcceptInvite(received, [9999]);
    assert.equal(noMatch, null);

    const sentData = analyzer.normalizeSentInvites({
        can_invite: true,
        total: 4,
        friends: [
            { friend: { gid: 6001, name: 'F1', level: 10 }, invite_state: 0, busy_state: 1 },
            { friend: { gid: 6002, name: 'F2', level: 12 }, invite_state: 1, busy_state: 1 }, // 已邀请
            { friend: { gid: 6003, name: 'F3', level: 15 }, invite_state: 0, busy_state: 3 }, // 旅行中
            { friend: { gid: 6004, name: 'F4', level: 18 }, invite_state: 0, busy_state: 1 },
        ],
    });
    assert.deepEqual(analyzer.selectAutoSendInviteGids(sentData, []), [6001, 6004]);
    assert.deepEqual(analyzer.selectAutoSendInviteGids(sentData, [6004, 6003, 6002, 6001]), [6004, 6001]);
    assert.deepEqual(analyzer.selectAutoSendInviteGids({ ...sentData, canInvite: false }, []), []);
});

function loadOrchestratorWithMocks({
    automation,
    acceptWhitelist = [],
    sendWhitelist = [],
    sendMsgAsync,
}) {
    const orchPath = require.resolve('../src/services/pet-travel-orchestrator');
    const apiPath = require.resolve('../src/services/pet-travel-api');
    const dogPath = require.resolve('../src/services/dog-skill-gifts');
    const storePath = require.resolve('../src/models/store');
    const networkPath = require.resolve('../src/utils/network');
    const dailyPath = require.resolve('../src/services/daily-events');

    for (const p of [orchPath, apiPath, dogPath]) delete require.cache[p];
    const origLoad = Module._load;

    const fakeStore = {
        getAutomation: () => ({ ...automation }),
        getPetTravelDogStrategy: () => 'fastest',
        getPetTravelPreferredDog: () => 0,
        getPetTravelFoodStrategy: () => 'highest_gold',
        getPetTravelPreferredFood: () => 0,
        getPetTravelAcceptInviteGids: () => [...acceptWhitelist],
        getPetTravelSendInviteGids: () => [...sendWhitelist],
    };
    const fakeNetwork = {
        sendMsgAsync,
        getUserState: () => ({ gold: 500000 }),
        isConnected: () => true,
    };
    const fakeDaily = {
        recordEvent: () => {},
    };

    Module._load = function patchedLoad(request, parent, isMain) {
        const resolved = Module._resolveFilename(request, parent, isMain);
        if (resolved === storePath) return fakeStore;
        if (resolved === networkPath) return fakeNetwork;
        if (resolved === dailyPath) return fakeDaily;
        return origLoad.call(this, request, parent, isMain);
    };

    try {
        return require(orchPath);
    } finally {
        Module._load = origLoad;
    }
}

test('manualDeployDog 切换看家犬并拦截旅行中宠物；manualWithdrawDog 正常收回', async () => {
    await loadProto();
    const rpcCalls = [];
    const orch = loadOrchestratorWithMocks({
        automation: { pet_travel: true },
        sendMsgAsync: async (svc, method, rawReq) => {
            rpcCalls.push({ svc, method });
            if (method === 'GetTravelInfo') {
                return {
                    body: types.TravelGetTravelInfoReply.encode(types.TravelGetTravelInfoReply.create({
                        summary: {
                            travel_profile: { level: 1, exp: 0 },
                            travel_state: { phase: { 90031: 2 } }, // 比熊犬旅行中
                        },
                    })).finish(),
                };
            }
            if (method === 'GetDogInfo') {
                return {
                    body: types.GetDogInfoReply.encode(types.GetDogInfoReply.create({
                        current_deployed_dog_id: rpcCalls.some(c => c.method === 'DeployDog') ? 90003 : 90031,
                        dogs: [
                            { id: 90003, name: '斑点狗', owned: true, activated: true },
                            { id: 90031, name: '比熊犬', owned: true, activated: true },
                        ],
                    })).finish(),
                };
            }
            if (method === 'DeployDog') {
                const req = types.DeployDogRequest.decode(rawReq);
                assert.equal(Number(req.dog_id), 90003);
                return {
                    body: types.DeployDogReply.encode(types.DeployDogReply.create({
                        deployed_dog_id: 90003,
                        previous_deployed_dog_id: 90031,
                    })).finish(),
                };
            }
            if (method === 'WithdrawDog') {
                return {
                    body: types.WithdrawDogReply.encode(types.WithdrawDogReply.create({
                        withdrawn_dog_id: 90003,
                    })).finish(),
                };
            }
            throw new Error(`Unexpected RPC: ${svc}.${method}`);
        },
    });
    orch.resetPetTravelStateForTests();

    await assert.rejects(
        () => orch.manualDeployDog(90031),
        err => err.code === 'PET_TRAVEL_DOG_TRAVELING',
    );

    const deployRes = await orch.manualDeployDog(90003);
    assert.equal(deployRes.deployedDogId, 90003);
    assert.equal(deployRes.previousDeployedDogId, 90031);

    const withdrawRes = await orch.manualWithdrawDog();
    assert.equal(withdrawRes.withdrawnDogId, 90003);
});

test('checkPetTravel 自动接受白名单结伴邀请、失效回退单人出发及出发后自动发邀防重', async () => {
    await loadProto();

    // 1. 接受指定好友邀请并出发
    const acceptedCalls = [];
    const orch1 = loadOrchestratorWithMocks({
        automation: {
            pet_travel: true,
            pet_travel_auto_depart: true,
            pet_travel_auto_accept_invite: true,
            pet_travel_auto_send_invite: false,
            pet_travel_auto_toy: false,
        },
        acceptWhitelist: [8802],
        sendMsgAsync: async (svc, method, rawReq) => {
            if (method === 'GetTravelInfo') {
                return {
                    body: types.TravelGetTravelInfoReply.encode(types.TravelGetTravelInfoReply.create({
                        summary: {
                            travel_profile: { level: 2, exp: 10 },
                            items: [{ id: 8010011, count: 2 }],
                        },
                    })).finish(),
                };
            }
            if (method === 'GetDogInfo') {
                return {
                    body: types.GetDogInfoReply.encode(types.GetDogInfoReply.create({
                        dogs: [{ id: 90003, name: '斑点狗', owned: true, activated: true }],
                    })).finish(),
                };
            }
            if (method === 'ListReceivedInvites') {
                return {
                    body: types.TravelListReceivedInvitesReply.encode(types.TravelListReceivedInvitesReply.create({
                        invites: [
                            { trip_id: 7001, gid: 8801, name: '路人甲', state: 1, invite_token: 'tok-8801' },
                            { trip_id: 7002, gid: 8802, name: '好友乙', state: 1, invite_token: 'tok-8802' },
                        ],
                    })).finish(),
                };
            }
            if (method === 'PlaceItem') {
                const dec = types.TravelPlaceItemRequest.decode(rawReq);
                acceptedCalls.push({
                    dogId: Number(dec.dog_id),
                    hostGid: Number(dec.host_gid),
                    tripId: Number(dec.trip_id),
                    inviteToken: dec.invite_token,
                });
                return {
                    body: types.TravelPlaceItemReply.encode(types.TravelPlaceItemReply.create({
                        summary: {
                            trip_id: 7002,
                            travel_state: { phase: { 90003: 1 } },
                            partner: { gid: 8802, name: '好友乙', role: 2 },
                        },
                    })).finish(),
                };
            }
            throw new Error(`Unexpected RPC: ${svc}.${method}`);
        },
    });
    orch1.resetPetTravelStateForTests();
    const res1 = await orch1.checkPetTravel();
    assert.equal(acceptedCalls.length, 1);
    assert.deepEqual(acceptedCalls[0], { dogId: 90003, hostGid: 8802, tripId: 7002, inviteToken: 'tok-8802' });
    assert.ok(res1.actions.some(a => a.includes('好友乙')));

    // 2. 结伴出发失败时回退单人出发，随后自动按白名单发送邀请，同 trip_id 第二轮不再重发
    const placeHistory = [];
    const sentHistory = [];
    let isDeparted = false;
    const orch2 = loadOrchestratorWithMocks({
        automation: {
            pet_travel: true,
            pet_travel_auto_depart: true,
            pet_travel_auto_accept_invite: true,
            pet_travel_auto_send_invite: true,
            pet_travel_auto_toy: false,
        },
        acceptWhitelist: [8802],
        sendWhitelist: [9902],
        sendMsgAsync: async (svc, method, rawReq) => {
            if (method === 'GetTravelInfo') {
                return {
                    body: types.TravelGetTravelInfoReply.encode(types.TravelGetTravelInfoReply.create({
                        summary: {
                            trip_id: isDeparted ? 9100 : 0,
                            travel_profile: { level: 2, exp: 10 },
                            travel_state: isDeparted ? { phase: { 90003: 1 }, prepare_end_s: Math.floor(Date.now() / 1000) + 600 } : {},
                            items: [{ id: 8010011, count: 2 }],
                        },
                    })).finish(),
                };
            }
            if (method === 'GetDogInfo') {
                return {
                    body: types.GetDogInfoReply.encode(types.GetDogInfoReply.create({
                        dogs: [{ id: 90003, name: '斑点狗', owned: true, activated: true }],
                    })).finish(),
                };
            }
            if (method === 'ListReceivedInvites') {
                return {
                    body: types.TravelListReceivedInvitesReply.encode(types.TravelListReceivedInvitesReply.create({
                        invites: [{ trip_id: 7002, gid: 8802, name: '好友乙', state: 1, invite_token: 'tok-expired' }],
                    })).finish(),
                };
            }
            if (method === 'PlaceItem') {
                const dec = types.TravelPlaceItemRequest.decode(rawReq);
                const hostGid = Number(dec.host_gid);
                placeHistory.push(hostGid);
                if (hostGid > 0) {
                    throw new Error('邀请已失效');
                }
                isDeparted = true;
                return {
                    body: types.TravelPlaceItemReply.encode(types.TravelPlaceItemReply.create({
                        summary: {
                            trip_id: 9100,
                            travel_state: { phase: { 90003: 1 }, prepare_end_s: Math.floor(Date.now() / 1000) + 600 },
                        },
                    })).finish(),
                };
            }
            if (method === 'ListSentInvites') {
                return {
                    body: types.TravelListSentInvitesReply.encode(types.TravelListSentInvitesReply.create({
                        can_invite: true,
                        friends: [
                            { friend: { gid: 9901, name: '好友1' }, invite_state: 0, busy_state: 1 },
                            { friend: { gid: 9902, name: '好友2' }, invite_state: 0, busy_state: 1 },
                        ],
                    })).finish(),
                };
            }
            if (method === 'SendInvite') {
                const dec = types.TravelSendInviteRequest.decode(rawReq);
                sentHistory.push(dec.gids.map(Number));
                return {
                    body: types.TravelSendInviteReply.encode(types.TravelSendInviteReply.create({
                        trip_id: 9100,
                        invite_token: 'my-inv-tok',
                    })).finish(),
                };
            }
            throw new Error(`Unexpected RPC: ${svc}.${method}`);
        },
    });
    orch2.resetPetTravelStateForTests();
    await orch2.checkPetTravel();
    assert.deepEqual(placeHistory, [8802, 0]);
    assert.deepEqual(sentHistory, [[9902]]);

    // 同一次出行第二次巡查不应重复发送 SendInvite
    await orch2.checkPetTravel();
    assert.deepEqual(sentHistory, [[9902]]);
});

test('pet-travel 新增 HTTP 路由与 store.js 结伴邀请白名单持久化', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-travel-invite-store-'));
    const prevDataDir = process.env.FARM_DATA_DIR;
    const storePath = require.resolve('../src/models/store');
    delete require.cache[storePath];
    process.env.FARM_DATA_DIR = tmpDir;

    try {
        const store = require(storePath);
        store.addOrUpdateAccount({ id: '9001', name: 'Test', code: 'c' });
        store.applyConfigSnapshot({
            automation: {
                pet_travel_auto_accept_invite: true,
                pet_travel_auto_send_invite: true,
            },
            petTravelAcceptInviteGids: [101, 102, 101, 0, -5],
            petTravelSendInviteGids: [201, 202, 201],
        }, { accountId: '9001', persist: true });

        assert.equal(store.getAutomation('9001').pet_travel_auto_accept_invite, true);
        assert.equal(store.getAutomation('9001').pet_travel_auto_send_invite, true);
        assert.deepEqual(store.getPetTravelAcceptInviteGids('9001'), [101, 102]);
        assert.deepEqual(store.getPetTravelSendInviteGids('9001'), [201, 202]);
    } finally {
        delete require.cache[storePath];
        if (prevDataDir === undefined) delete process.env.FARM_DATA_DIR;
        else process.env.FARM_DATA_DIR = prevDataDir;
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    const routes = { get: {}, post: {} };
    const calls = [];
    registerAdminPetTravelRoutes({
        app: {
            get: (p, h) => { routes.get[p] = h; },
            post: (p, h) => { routes.post[p] = h; },
        },
        provider: {
            petTravelDeployDog: async (id, dogId) => { calls.push(['deploy', id, dogId]); return { deployedDogId: dogId }; },
            petTravelWithdrawDog: async (id) => { calls.push(['withdraw', id]); return { withdrawnDogId: 90003 }; },
            getPetTravelInvites: async (id) => { calls.push(['invites', id]); return { received: [], sent: { friends: [] } }; },
            petTravelSendInvite: async (id, gids) => { calls.push(['send', id, gids]); return { invitedGids: gids }; },
        },
        getAccountIdFromRequest: () => '9001',
        canAccessAccount: () => true,
        sendProviderError: (res, err) => res.status(500).json({ ok: false, error: err.message }),
    });

    const mkRes = () => {
        const out = { statusCode: 200, body: undefined };
        const res = {
            status(code) { out.statusCode = code; return res; },
            json(payload) { out.body = payload; return res; },
        };
        return { res, out };
    };

    const r1 = mkRes();
    await routes.post['/api/pet-travel/deploy-dog']({ body: { dogId: 90003 } }, r1.res);
    assert.equal(r1.out.statusCode, 200);

    const r2 = mkRes();
    await routes.post['/api/pet-travel/withdraw-dog']({ body: {} }, r2.res);
    assert.equal(r2.out.statusCode, 200);

    const r3 = mkRes();
    await routes.get['/api/pet-travel/invites']({ query: {} }, r3.res);
    assert.equal(r3.out.statusCode, 200);

    const r4 = mkRes();
    await routes.post['/api/pet-travel/invite']({ body: { gids: [101, 102] } }, r4.res);
    assert.equal(r4.out.statusCode, 200);

    assert.deepEqual(calls, [
        ['deploy', '9001', 90003],
        ['withdraw', '9001'],
        ['invites', '9001'],
        ['send', '9001', [101, 102]],
    ]);
});
