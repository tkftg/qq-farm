/**
 * 4 项新增官方功能单元测试：
 * ① 牧场装饰与装饰奖励（RanchDecorService）
 * ② 地块扫雪与社交道具清理（PlantService.CleanSocialItems）
 * ③ 变异图鉴与清红点（MutantService）
 * ④ 弱引导任务奖励领取（GuideService）
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadProto, types } = require('../src/utils/proto');

const SRC = path.join(__dirname, '..', 'src');

function mockModule(relPath, exports) {
    const id = require.resolve(path.join(SRC, relPath));
    const prev = require.cache[id];
    require.cache[id] = { id, filename: id, loaded: true, exports };
    return () => {
        if (prev) require.cache[id] = prev;
        else delete require.cache[id];
    };
}

function clearModule(relPath) {
    delete require.cache[require.resolve(path.join(SRC, relPath))];
}

test('proto 加载 4 项新功能的官方协议定义', async () => {
    await loadProto();
    for (const name of [
        'RanchDecorGetRanchDecorPanelRequest',
        'RanchDecorGetRanchDecorPanelReply',
        'RanchDecorPlaceDecorRequest',
        'RanchDecorPlaceDecorReply',
        'RanchDecorRecallDecorRequest',
        'RanchDecorRecallDecorReply',
        'RanchDecorClaimDecorRewardsRequest',
        'RanchDecorClaimDecorRewardsReply',
        'CleanSocialItemsRequest',
        'CleanSocialItemsReply',
        'MutantGetSystemOpenInfoRequest',
        'MutantGetSystemOpenInfoReply',
        'MutantReadMutantBookRequest',
        'MutantReadMutantBookReply',
        'GuideGetInfoRequest',
        'GuideGetInfoReply',
        'GuideClaimWeakGuideRewardRequest',
        'GuideClaimWeakGuideRewardReply',
    ]) {
        assert.ok(types[name], `missing proto type ${name}`);
    }
});

test('牧场装饰服务支持面板读取、摆放/召回与自动领取产出奖励', async () => {
    await loadProto();
    const calls = [];
    const restoreNet = mockModule('utils/network', {
        isConnected: () => true,
        getUserState: () => ({ gid: 8801 }),
        sendMsgAsync: async (svc, method, payload) => {
            calls.push(`${svc}.${method}`);
            if (method === 'GetRanchDecorPanel') {
                const req = types.RanchDecorGetRanchDecorPanelRequest.decode(payload);
                assert.equal(Number(req.host_gid), 8801);
                return {
                    body: types.RanchDecorGetRanchDecorPanelReply.encode(
                        types.RanchDecorGetRanchDecorPanelReply.create({
                            snapshot: {
                                slot_limit: 6,
                                decors: [
                                    {
                                        kind: 1,
                                        is_placed: true,
                                        entity_id: 9001,
                                        item_uid: 7001,
                                        item_id: 610314,
                                        reward: { pending_count: 2, max_count: 5 },
                                    },
                                    {
                                        kind: 1,
                                        is_placed: false,
                                        entity_id: 0,
                                        item_uid: 7002,
                                        item_id: 204014,
                                    },
                                ],
                                auras: [
                                    { series_id: 1, attr_id: 101, placed_count: 1, active_threshold: 1, total_bonus_bp: 500 },
                                ],
                            },
                        }),
                    ).finish(),
                };
            }
            if (method === 'ClaimDecorRewards') {
                return {
                    body: types.RanchDecorClaimDecorRewardsReply.encode(
                        types.RanchDecorClaimDecorRewardsReply.create({
                            rewards: [{ id: 1001, count: 800 }],
                            claimed: [{ entity_id: 9001, claimed_count: 2 }],
                        }),
                    ).finish(),
                };
            }
            if (method === 'PlaceDecor') {
                const req = types.RanchDecorPlaceDecorRequest.decode(payload);
                assert.equal(String(req.item_uid), '7002');
                return {
                    body: types.RanchDecorPlaceDecorReply.encode(
                        types.RanchDecorPlaceDecorReply.create({}),
                    ).finish(),
                };
            }
            if (method === 'RecallDecor') {
                const req = types.RanchDecorRecallDecorRequest.decode(payload);
                assert.equal(String(req.entity_id), '9001');
                return {
                    body: types.RanchDecorRecallDecorReply.encode(
                        types.RanchDecorRecallDecorReply.create({ returned_item: { id: 610314, count: 1 } }),
                    ).finish(),
                };
            }
            throw new Error(`unexpected ${svc}.${method}`);
        },
    });
    const restoreStore = mockModule('models/store', {
        isAutomationOn: k => k === 'ranch_decor_auto_claim',
    });

    try {
        clearModule('services/ranch-decor');
        const svc = require('../src/services/ranch-decor');
        svc.resetRanchDecorStateForTest();

        const view = await svc.getRanchDecorOverview({ force: true });
        assert.equal(view.available, true);
        assert.equal(view.slotLimit, 6);
        assert.equal(view.placedCount, 1);
        assert.equal(view.pendingRewardTotal, 2);
        assert.equal(view.auras[0].active, true);

        const autoRes = await svc.checkAndClaimRanchDecorRewards();
        assert.equal(autoRes.ok, true);
        assert.equal(autoRes.claimed, true);
        assert.equal(autoRes.rewards[0].count, 800);

        await svc.placeRanchDecor({ itemUid: '7002', kind: 1 });
        const recallRes = await svc.recallRanchDecor('9001');
        assert.equal(recallRes.ok, true);
        assert.equal(recallRes.returnedItem.id, 610314);
        assert.ok(calls.includes('gamepb.ranchdecorpb.RanchDecorService.ClaimDecorRewards'));
    } finally {
        restoreNet();
        restoreStore();
        clearModule('services/ranch-decor');
    }
});

test('地块扫雪与社交道具清理按官方 CleanSocialItems 协议发包并提取奖励', async () => {
    await loadProto();
    let capturedReq = null;
    const calls = [];
    const restoreNet = mockModule('utils/network', {
        isConnected: () => true,
        sendMsgAsync: async (svc, method, payload) => {
            assert.equal(svc, 'gamepb.plantpb.PlantService');
            calls.push(method);
            if (method === 'AllLands') {
                const body = types.AllLandsReply.encode({
                    lands: [{
                        id: 3,
                        unlocked: true,
                        plant: {
                            id: 1020017,
                            name: '黑布林',
                            social_items: [{ item_id: 10024, owner_gid: 555 }],
                            crop_social_events: [{ item_id: 301101, owner_id: 666, land_id: 3 }],
                        },
                    }],
                }).finish();
                return { body };
            }
            assert.equal(method, 'CleanSocialItems');
            capturedReq = types.CleanSocialItemsRequest.decode(payload);
            return {
                body: types.CleanSocialItemsReply.encode(
                    types.CleanSocialItemsReply.create({
                        land: [{ id: 3, unlocked: true }],
                        land_op_drops: [{ land_id: 3, rewards: [{ id: 1001, count: 200 }] }],
                    }),
                ).finish(),
            };
        },
    });
    const restorePlanted = mockModule('services/planted-exp-efficiency', {
        replaceOwnPlantedLands: () => {},
    });
    const restoreStore = mockModule('models/store', {
        isAutomationOn: k => k === 'clean_social_items_auto',
    });

    try {
        clearModule('services/farm-api');
        clearModule('services/land-social-clean');
        const svc = require('../src/services/land-social-clean');
        svc.resetSocialCleanStateForTest();

        const snap = await svc.getOwnLandSocialItems();
        assert.deepEqual(calls, ['AllLands']);
        assert.equal(snap.totalCount, 2);
        assert.equal(snap.snowballCount, 1);

        calls.length = 0;
        const manualRes = await svc.cleanLandSocialItems();
        assert.deepEqual(calls, ['AllLands', 'CleanSocialItems']);
        assert.equal(manualRes.cleanedCount, 1);

        calls.length = 0;
        const cleanRes = await svc.checkAndCleanOwnSocialItems({ force: true });
        assert.deepEqual(calls, ['AllLands', 'CleanSocialItems']);
        assert.equal(cleanRes.ok, true);
        assert.equal(cleanRes.cleanedCount, 1);
        assert.deepEqual(capturedReq.land_ids.map(Number), [3]);
        assert.deepEqual(capturedReq.item_ids.map(Number).sort((a, b) => a - b), [10024, 301101]);
    } finally {
        restoreNet();
        restorePlanted();
        restoreStore();
        clearModule('services/farm-api');
        clearModule('services/land-social-clean');
    }
});

test('变异图鉴与弱引导任务领奖正确对接官方服务并仅领取 status=1 的弱引导', async () => {
    await loadProto();
    const claimedNodeIds = [];
    const restoreNet = mockModule('utils/network', {
        isConnected: () => true,
        sendMsgAsync: async (svc, method, payload) => {
            if (svc === 'gamepb.mutantpb.MutantService' && method === 'GetSystemOpenInfo') {
                return {
                    body: types.MutantGetSystemOpenInfoReply.encode(
                        types.MutantGetSystemOpenInfoReply.create({ tips: '解锁变异图鉴', reward: [{ id: 1001, count: 100 }] }),
                    ).finish(),
                };
            }
            if (svc === 'gamepb.mutantpb.MutantService' && method === 'ReadMutantBook') {
                return {
                    body: types.MutantReadMutantBookReply.encode(
                        types.MutantReadMutantBookReply.create({ code: 0 }),
                    ).finish(),
                };
            }
            if (svc === 'gamepb.guidepb.GuideService' && method === 'GetInfo') {
                return {
                    body: types.GuideGetInfoReply.encode(
                        types.GuideGetInfoReply.create({
                            info: {
                                curr_node_id: 10,
                                weak_guide_nodes: [
                                    { id: 101, status: 1, items: [{ id: 1001, count: 500 }] },
                                    { id: 102, status: 3, items: [{ id: 1001, count: 300 }] },
                                    { id: 103, status: 0, items: [{ id: 1001, count: 200 }] },
                                ],
                            },
                        }),
                    ).finish(),
                };
            }
            if (svc === 'gamepb.guidepb.GuideService' && method === 'ClaimWeakGuideReward') {
                const req = types.GuideClaimWeakGuideRewardRequest.decode(payload);
                claimedNodeIds.push(Number(req.node_id));
                return {
                    body: types.GuideClaimWeakGuideRewardReply.encode(
                        types.GuideClaimWeakGuideRewardReply.create({
                            node: { id: req.node_id, status: 3, items: [{ id: 1001, count: 500 }] },
                        }),
                    ).finish(),
                };
            }
            throw new Error(`unexpected ${svc}.${method}`);
        },
    });
    const restoreStore = mockModule('models/store', {
        isAutomationOn: k => k === 'weak_guide_auto_claim',
    });

    try {
        clearModule('services/mutant-book');
        clearModule('services/guide');
        const mutantSvc = require('../src/services/mutant-book');
        const guideSvc = require('../src/services/guide');
        guideSvc.resetGuideStateForTest();

        const book = await mutantSvc.getMutantBookOverview();
        assert.equal(book.openTips, '');
        assert.ok(book.totalCount >= 18);
        const readRes = await mutantSvc.markMutantBookRead(0);
        assert.equal(readRes.ok, true);

        const guideView = await guideSvc.getGuideOverview();
        assert.equal(guideView.claimableCount, 1);
        assert.equal(guideView.claimedCount, 1);
        const claimRes = await guideSvc.checkAndClaimWeakGuideRewards();
        assert.equal(claimRes.ok, true);
        assert.equal(claimRes.claimedCount, 1);
        assert.deepEqual(claimedNodeIds, [101]);
    } finally {
        restoreNet();
        restoreStore();
        clearModule('services/mutant-book');
        clearModule('services/guide');
    }
});
