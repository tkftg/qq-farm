const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-relics-'));
process.env.FARM_DATA_DIR = dataDir;
const privateConfigPath = path.join(dataDir, 'private-config.json');
fs.writeFileSync(privateConfigPath, '{}\n', { mode: 0o600 });
process.env.FARM_PRIVATE_CONFIG_FILE = privateConfigPath;

const { loadProto, types } = require('../src/utils/proto');
const relics = require('../src/services/pet-travel-relics');
const { registerAdminPetTravelRoutes } = require('../src/controllers/admin-pet-travel-routes');

test.before(async () => {
    await loadProto();
});

test.after(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
});

test('collectionpb Proto 加载、Collection 前缀注册与全部核心消息编解码往返一致', () => {
    const required = [
        'CollectionGetCollectionsRequest',
        'CollectionGetCollectionsReply',
        'CollectionClaimCollectionRewardRequest',
        'CollectionClaimCollectionRewardReply',
        'CollectionUpgradeCollectionRequest',
        'CollectionUpgradeCollectionReply',
        'CollectionMarkCollectionViewedRequest',
        'CollectionMarkCollectionViewedReply',
        'CollectionSwitchSceneDisplayRequest',
        'CollectionSwitchSceneDisplayReply',
        'CollectionDisplayChangeNotify',
    ];
    for (const key of required) {
        assert.ok(types[key], `应注册 types.${key}`);
    }

    const req = types.CollectionGetCollectionsRequest.create({ categories: [1] });
    const decReq = types.CollectionGetCollectionsRequest.decode(
        types.CollectionGetCollectionsRequest.encode(req).finish(),
    );
    assert.deepEqual(decReq.categories, [1]);

    const reply = types.CollectionGetCollectionsReply.create({
        details: [{
            category: 1,
            collections: [{
                collection_id: 730011,
                star_level: 1,
                is_new: true,
                first_obtained_time: 1797100000,
                own_count: 2,
            }],
            claimed_reward_score: 400,
            current_score: 1000,
        }],
        display_slots: [{
            slot_type: 1,
            display: { category: 1, item_id: 730011, pedestal_id: 610211, item_star_level: 1 },
        }],
    });
    const decReply = types.CollectionGetCollectionsReply.decode(
        types.CollectionGetCollectionsReply.encode(reply).finish(),
    );
    assert.equal(decReply.details.length, 1);
    assert.equal(Number(decReply.details[0].collections[0].collection_id), 730011);
    assert.equal(Number(decReply.display_slots[0].display.pedestal_id), 610211);
});

test('buildRelicsView 正确计算蜀韵熊猫 6 件文创藏品激活/升星门槛、评分与展示状态', () => {
    const view = relics.buildRelicsView({
        collectionsReply: {
            details: [{
                category: 1,
                collections: [
                    { collection_id: 730011, star_level: 0, is_new: true, own_count: 1 }, // 可免费激活
                    { collection_id: 730012, star_level: 1, is_new: false, own_count: 2, first_obtained_time: 1797000000 }, // 满足 2★ 门槛
                    { collection_id: 730013, star_level: 5, is_new: false, own_count: 0 }, // 满星
                ],
                claimed_reward_score: 400,
                current_score: 9000,
            }],
            display_slots: [{
                slot_type: 1,
                display: { category: 1, item_id: 730012, pedestal_id: 610211 },
            }],
        },
        userGold: 10_000_000,
    });

    assert.equal(view.series.length, 1);
    const s = view.series[0];
    assert.equal(s.seriesId, 3002);
    assert.equal(s.items.length, 6);
    assert.equal(view.stats.totalCount, 6);
    assert.equal(view.stats.activatedCount, 2);
    // 1★=1000 + 5★=8000
    assert.equal(view.relicScore, 9000);
    assert.equal(view.canClaimScoreReward, true);
    assert.equal(view.displayedItemId, 730012);
    assert.equal(view.displayedItemName, '京彩亮相');

    const byId = new Map(s.items.map(it => [it.collectionId, it]));
    assert.equal(byId.get(730011).canActivate, true);
    assert.equal(byId.get(730011).nextGoldCost, 0);

    const item2 = byId.get(730012);
    assert.equal(item2.canUpgrade, true);
    assert.equal(item2.nextStarLevel, 2);
    assert.equal(item2.nextNeedCount, 2);
    assert.equal(item2.nextGoldCost, 5_000_000);
    assert.equal(item2.isDisplayed, true);

    assert.equal(byId.get(730013).isMaxStar, true);
    assert.equal(byId.get(730013).canUpgrade, false);

    // 金币不足时 canUpgrade 必须为 false
    const poorView = relics.buildRelicsView({
        collectionsReply: {
            details: [{
                category: 1,
                collections: [{ collection_id: 730012, star_level: 1, own_count: 2 }],
            }],
        },
        userGold: 100_000,
    });
    const poorItem = poorView.series[0].items.find(it => it.collectionId === 730012);
    assert.equal(poorItem.goldEnough, false);
    assert.equal(poorItem.canUpgrade, false);
});

test('文创藏品手动操作 RPC 参数、缓存失效与 SwitchSceneDisplay 展台保留一致', async t => {
    const netPath = require.resolve('../src/utils/network');
    const svcPath = require.resolve('../src/services/pet-travel-relics');
    const oldNet = require.cache[netPath];
    const oldSvc = require.cache[svcPath];

    const calls = [];
    let currentStar = 0;
    let displayedId = 0;

    t.after(() => {
        if (oldNet) require.cache[netPath] = oldNet;
        else delete require.cache[netPath];
        if (oldSvc) require.cache[svcPath] = oldSvc;
        else delete require.cache[svcPath];
    });

    const net = require('../src/utils/network');
    require.cache[netPath] = {
        id: netPath,
        filename: netPath,
        loaded: true,
        exports: {
            ...net,
            getUserState: () => ({ gid: 1001, gold: 50_000_000 }),
            sendMsgAsync: async (service, method, body) => {
                assert.equal(service, 'gamepb.collectionpb.CollectionService');
                calls.push(method);
                if (method === 'GetCollections') {
                    return {
                        body: types.CollectionGetCollectionsReply.encode({
                            details: [{
                                category: 1,
                                collections: [
                                    { collection_id: 730011, star_level: currentStar, is_new: true, own_count: 2 },
                                ],
                                claimed_reward_score: 0,
                                current_score: 1000,
                            }],
                            display_slots: [{
                                slot_type: 1,
                                display: { category: 1, item_id: displayedId, pedestal_id: 610211 },
                            }],
                        }).finish(),
                    };
                }
                if (method === 'UpgradeCollection') {
                    const req = types.CollectionUpgradeCollectionRequest.decode(body);
                    assert.equal(Number(req.collection_id), 730011);
                    currentStar = 1;
                    return {
                        body: types.CollectionUpgradeCollectionReply.encode({
                            category: 1,
                            collection_id: 730011,
                            star_level: 1,
                            current_score: 1000,
                            own_count: 1,
                        }).finish(),
                    };
                }
                if (method === 'SwitchSceneDisplay') {
                    const req = types.CollectionSwitchSceneDisplayRequest.decode(body);
                    assert.equal(Number(req.display_slot.slot_type), 1);
                    assert.equal(Number(req.display_slot.display.pedestal_id), 610211);
                    displayedId = Number(req.display_slot.display.item_id);
                    return {
                        body: types.CollectionSwitchSceneDisplayReply.encode({
                            display_slot: req.display_slot,
                        }).finish(),
                    };
                }
                if (method === 'MarkCollectionViewed') {
                    const req = types.CollectionMarkCollectionViewedRequest.decode(body);
                    assert.equal(Number(req.viewed_type), 1);
                    assert.equal(Number(req.item_id), 730011);
                    return {
                        body: types.CollectionMarkCollectionViewedReply.encode({
                            viewed_type: 1,
                            item_id: 730011,
                        }).finish(),
                    };
                }
                if (method === 'ClaimCollectionReward') {
                    return {
                        body: types.CollectionClaimCollectionRewardReply.encode({
                            total_rewards: [{ id: 1001, count: 10000 }],
                            current_score: 1000,
                            claimed_reward_score: 1000,
                        }).finish(),
                    };
                }
                throw new Error(`Unexpected method: ${method}`);
            },
        },
    };
    delete require.cache[svcPath];

    const isolatedRelics = require('../src/services/pet-travel-relics');
    const upRes = await isolatedRelics.manualUpgradeRelic(730011);
    assert.equal(upRes.starLevel, 1);

    const dispRes = await isolatedRelics.manualSwitchRelicDisplay(730011);
    assert.equal(dispRes.displayedItemId, 730011);

    const clearRes = await isolatedRelics.manualClearRelicNew(0);
    assert.deepEqual(clearRes.clearedIds, [730011]);

    const rewardRes = await isolatedRelics.manualClaimRelicScoreReward();
    assert.equal(rewardRes.rewards[0].id, 1001);
    assert.equal(calls.includes('UpgradeCollection'), true);
    assert.equal(calls.includes('SwitchSceneDisplay'), true);
    assert.equal(calls.includes('MarkCollectionViewed'), true);
    assert.equal(calls.includes('ClaimCollectionReward'), true);
});

test('注册全部文创藏品 HTTP 路由并校验鉴权与参数转发', async () => {
    const routes = { get: {}, post: {} };
    const app = {
        get: (p, fn) => { routes.get[p] = fn; },
        post: (p, fn) => { routes.post[p] = fn; },
    };
    const forwarded = [];
    const provider = {
        getPetTravelRelics: async (id, force) => { forwarded.push(['get', id, force]); return { series: [] }; },
        petTravelUpgradeRelic: async (id, cId) => { forwarded.push(['upgrade', id, cId]); return { ok: true }; },
        petTravelSwitchRelicDisplay: async (id, cId) => { forwarded.push(['display', id, cId]); return { ok: true }; },
        petTravelClearRelicNew: async (id, cId) => { forwarded.push(['clearNew', id, cId]); return { ok: true }; },
        petTravelClaimRelicScoreReward: async id => { forwarded.push(['claimReward', id]); return { ok: true }; },
    };

    registerAdminPetTravelRoutes({
        app,
        provider,
        getAccountIdFromRequest: req => req.accountId || '',
        canAccessAccount: (_req, id) => id === 'acc-1',
        sendProviderError: (res, err) => res.status(500).json({ ok: false, error: err.message }),
    });

    assert.ok(routes.get['/api/pet-travel/relics']);
    for (const p of [
        '/api/pet-travel/relics/upgrade',
        '/api/pet-travel/relics/display',
        '/api/pet-travel/relics/clear-new',
        '/api/pet-travel/relics/claim-score-reward',
    ]) {
        assert.ok(routes.post[p], `missing POST ${p}`);
    }

    function mockRes() {
        const out = { statusCode: 200, body: null };
        const res = {
            status(code) { out.statusCode = code; return res; },
            json(payload) { out.body = payload; return res; },
        };
        return { res, out };
    }

    const rDenied = mockRes();
    await routes.get['/api/pet-travel/relics']({ accountId: 'acc-2', query: {} }, rDenied.res);
    assert.equal(rDenied.out.statusCode, 403);

    const rGet = mockRes();
    await routes.get['/api/pet-travel/relics']({ accountId: 'acc-1', query: { force: '1' } }, rGet.res);
    assert.equal(rGet.out.statusCode, 200);

    const rUp = mockRes();
    await routes.post['/api/pet-travel/relics/upgrade']({ accountId: 'acc-1', body: { collectionId: 730011 } }, rUp.res);
    assert.equal(rUp.out.statusCode, 200);

    const rDisp = mockRes();
    await routes.post['/api/pet-travel/relics/display']({ accountId: 'acc-1', body: { collectionId: 0 } }, rDisp.res);
    assert.equal(rDisp.out.statusCode, 200);

    const rClr = mockRes();
    await routes.post['/api/pet-travel/relics/clear-new']({ accountId: 'acc-1', body: {} }, rClr.res);
    assert.equal(rClr.out.statusCode, 200);

    const rClaim = mockRes();
    await routes.post['/api/pet-travel/relics/claim-score-reward']({ accountId: 'acc-1', body: {} }, rClaim.res);
    assert.equal(rClaim.out.statusCode, 200);

    assert.deepEqual(forwarded, [
        ['get', 'acc-1', true],
        ['upgrade', 'acc-1', 730011],
        ['display', 'acc-1', 0],
        ['clearNew', 'acc-1', 0],
        ['claimReward', 'acc-1'],
    ]);
});
