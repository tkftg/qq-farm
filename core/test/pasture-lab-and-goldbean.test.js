const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');

function mockModule(relPath, exports) {
    const id = require.resolve(path.join(SRC, relPath));
    require.cache[id] = { id, filename: id, loaded: true, exports };
    return id;
}

test('官方全部 36 种牧场动物、巨大/闪耀幼崽与产物映射齐全', () => {
    const gameConfig = require(path.join(SRC, 'config', 'gameConfig'));
    const pastureApi = require(path.join(SRC, 'services', 'pasture-api'));

    const all = gameConfig.listPastureAnimals();
    assert.equal(all.length, 36, '应包含 20 种窝类 + 16 种棚类共 36 种基础动物');
    assert.equal(gameConfig.getPastureAnimalName(60017), '小熊猫');
    assert.equal(gameConfig.getPastureAnimalName(60020), '安哥拉兔');
    assert.equal(gameConfig.getPastureAnimalName(70013), '袋鼠');
    assert.equal(gameConfig.getPastureAnimalName(70016), '羚羊');
    // 巨大与闪耀幼崽回退 ItemInfo.json
    assert.equal(gameConfig.getPastureAnimalName(65017), '巨大小熊猫幼崽');
    assert.equal(gameConfig.getPastureAnimalName(75016), '巨大羚羊幼崽');
    assert.equal(gameConfig.getPastureAnimalName(67002), '闪耀鸭幼崽');

    // 窝/棚动物与产物判定
    assert.equal(pastureApi.isAnimalItemId(60020), true);
    assert.equal(pastureApi.isAnimalItemId(70016), true);
    assert.equal(pastureApi.isAnimalItemId(75016), true);
    assert.equal(pastureApi.isAnimalItemId(67002), true);
    assert.equal(pastureApi.isAnimalItemId(7001001), false, '牧草机设施 ID 不得误判为动物');
    assert.equal(pastureApi.getAnimalHusbandryType(60020), 1);
    assert.equal(pastureApi.getAnimalHusbandryType(70016), 2);
    assert.equal(gameConfig.isPastureProduceItemId(1060020), true);
    assert.equal(gameConfig.isPastureProduceItemId(1070016), true);
    assert.equal(gameConfig.isPastureProduceItemId(1075016), true);
    assert.equal(gameConfig.isPastureProduceItemId(2060017), true);
    assert.equal(gameConfig.isPastureProduceItemId(2075016), true);
});

test('pasture-analyzer：多轮生产遵循服务端 can_deliver，stage=4 展示成熟中且不误触发生产', () => {
    const { analyzeRanches, buildPanelView } = require(path.join(SRC, 'services', 'pasture-analyzer'));
    const analysis = analyzeRanches([{
        ranch_inst_id: 10001,
        husbandry_type: 1,
        capacity: 4,
        animals: [
            // 已产 2 轮，但服务端下发 can_deliver=true → 必须进入 needsProduce
            { ranch_inst_id: 10001, slot_index: 1, animal_inst_id: 1, animal_id: 60017, stage: 3, produce_count: 2, producing: false, can_deliver: true },
            // 成熟倒计时（stage=4，已产完等待出栏）→ 不能进入 needsProduce
            { ranch_inst_id: 10001, slot_index: 2, animal_inst_id: 2, animal_id: 60018, stage: 4, produce_count: 0, producing: false },
        ],
    }]);
    assert.equal(analysis.needsProduce.length, 1);
    assert.equal(analysis.needsProduce[0].animalInstId, 1);

    const view = buildPanelView(analysis);
    const a1 = view.animals.find(a => a.animalInstId === 1);
    const a2 = view.animals.find(a => a.animalInstId === 2);
    assert.equal(a1.canDeliver, true);
    assert.equal(a2.stageName, '成熟中');
});

test('育种室自动免费培育：仅用免费次数且仅选官方 4 种可培育动物，绝不自动花买次数费', async () => {
    delete require.cache[require.resolve(path.join(SRC, 'services', 'pasture-routines'))];
    const researched = [];
    let freeUsed = 0;

    mockModule('models/store', {
        isAutomationOn: k => k === 'pasture_lab_free',
        getAutomation: () => ({ pasture_lab_free: true }),
        getPasturePreferredAnimal: () => 60017, // 故意配非官方白名单动物，必须被忽略并回退 60002~60005
    });
    mockModule('services/daily-events', { recordEvent: () => {} });
    mockModule('utils/network', { getUserState: () => ({ accountId: '1', gid: 10001 }) });
    mockModule('services/pasture-api', {
        BUCKET_NORMAL: 7003,
        BUCKET_ORGANIC: 7004,
        selfGid: () => 10001,
        getLabInfo: async () => ({
            state: {
                period_free_used: freeUsed,
                period_free_limit: 2,
                period_buy_used: 0,
                period_buy_limit: 5,
                next_buy_price: 100,
                use_diamond: true,
                next_reset_at_ms: Date.now() + 3600_000,
            },
        }),
        researchAnimal: async (animalId) => {
            researched.push(animalId);
            // 模拟 60005 未开放/等级不足（1053003），应自动顺延尝试 60004
            if (animalId === 60005) {
                throw new Error('gamepb.ranchlabpb.RanchLabService.ResearchAnimal 错误: code=1053003 这只动物暂未开放培育');
            }
            freeUsed += 1;
            return {
                reward_cub: { id: 67004, count: 1 },
                state: {
                    period_free_used: freeUsed,
                    period_free_limit: 2,
                    period_buy_used: 0,
                    period_buy_limit: 5,
                    next_buy_price: 100,
                    use_diamond: true,
                    next_reset_at_ms: Date.now() + 3600_000,
                },
            };
        },
    });

    const routines = require(path.join(SRC, 'services', 'pasture-routines'));
    routines.resetRoutineForTests();

    const first = await routines.runLabFreeResearch();
    assert.equal(first, 2, '应精确消耗 2 次免费次数');
    assert.deepEqual(researched, [60005, 60004, 60004]);

    // 免费次数用完后，即便还有 5 次可购买次数也绝不自动调用
    const second = await routines.runLabFreeResearch();
    assert.equal(second, 0);
    assert.equal(researched.length, 3);
});

test('育种室未摆放培育所（1053002）或余额不足时不刷接口；设施升级等级不足（1045134）不中断后续例程', async () => {
    delete require.cache[require.resolve(path.join(SRC, 'services', 'pasture-routines'))];
    delete require.cache[require.resolve(path.join(SRC, 'services', 'pasture-actions'))];
    let labCalls = 0;
    let planUpgradeCalls = 0;

    mockModule('models/store', {
        isAutomationOn: k => k === 'pasture_lab_free' || k === 'pasture_upgrade',
        getAutomation: () => ({ pasture_lab_free: true, pasture_upgrade: true }),
        getPasturePreferredAnimal: () => 0,
    });
    mockModule('services/daily-events', { recordEvent: () => {} });
    mockModule('utils/network', { getUserState: () => ({ accountId: '1', gid: 10001 }) });
    mockModule('services/pasture-api', {
        BUCKET_NORMAL: 7003,
        BUCKET_ORGANIC: 7004,
        selfGid: () => 10001,
        getLabInfo: async () => {
            labCalls += 1;
            return { state: { period_free_used: 0, period_free_limit: 3, next_reset_at_ms: Date.now() + 3600_000 } };
        },
        researchAnimal: async () => {
            throw new Error('gamepb.ranchlabpb.RanchLabService.ResearchAnimal 错误: code=1053002 请先解锁并摆放【动物培育所】');
        },
    });
    mockModule('services/pasture-actions', {
        EXPECTED_CODES: new Set(['RANCH_UPGRADE_UNAVAILABLE']),
        availableOf: (raw, id) => {
            const list = [...((raw?.bag?.physical_items) || []), ...((raw?.bag?.virtual_items) || [])];
            const found = list.find(i => Number(i.id) === Number(id));
            return BigInt(found ? found.count : 0);
        },
        planAction: async (action) => {
            if (action === 'upgrade') planUpgradeCalls += 1;
            return { skipped: false, expected: {} };
        },
        operate: async () => {
            throw new Error('gamepb.homesteadpb.HomesteadService.UpgradeBuilding 错误: code=1045134 牧场等级不足24级');
        },
    });

    const routines = require(path.join(SRC, 'services', 'pasture-routines'));
    routines.resetRoutineForTests();

    // 1) 未摆放培育所且有 facilities 快照时，连 getLabInfo 都不打
    assert.equal(await routines.runLabFreeResearch({
        facilities: [{ instance_id: 1, facility_id: 6001001, module_type: 6, level: 1, state: 1, upgrade_state: 0 }],
        bag: { physical_items: [], virtual_items: [{ id: 1008, count: 5000 }, { id: 1007, count: 20000 }] },
    }), 0);
    assert.equal(labCalls, 0);

    // 2) 收到 1053002 后进入 6 小时冷却，第二次不再调用
    routines.resetRoutineForTests();
    assert.equal(await routines.runLabFreeResearch({
        bag: { physical_items: [], virtual_items: [{ id: 1008, count: 5000 }, { id: 1007, count: 20000 }] },
    }), 0);
    assert.equal(await routines.runLabFreeResearch({
        bag: { physical_items: [], virtual_items: [{ id: 1008, count: 5000 }, { id: 1007, count: 20000 }] },
    }), 0);
    assert.equal(labCalls, 1);

    // 3) 余额不足时 pickLabTargetAnimalIds 返回空列表
    assert.deepEqual(routines.pickLabTargetAnimalIds({
        bag: { physical_items: [], virtual_items: [{ id: 1008, count: 100 }, { id: 1007, count: 500 }] },
    }), []);

    // 4) 设施升级报 1045134 不抛错，并进入冷却不重复请求
    const facilityRaw = {
        facilities: [{ instance_id: 99, facility_id: 6001003, module_type: 6, level: 3, state: 1, upgrade_state: 0 }],
        bag: { physical_items: [], virtual_items: [] },
    };
    assert.equal(await routines.runFacilityUpgrade(facilityRaw), 0);
    assert.equal(planUpgradeCalls, 1);
    // 即使跳过 5 分钟冷却，等级不足表仍拦住同一等级重复请求
    assert.equal(await routines.runFacilityUpgrade(facilityRaw), 0);
    assert.equal(planUpgradeCalls, 1);
});

test('概览金豆会话增减统计：首次同步不产生假增量，后续增减精确显示正负值', () => {
    delete require.cache[require.resolve(path.join(SRC, 'services', 'stats'))];
    const stats = require(path.join(SRC, 'services', 'stats'));

    stats.initStatsWithPersistence('test-goldbean-acc', 1000, 500, 10);
    // 刚登录尚未同步背包金豆时，会话增减为 0
    const beforeSync = stats.getStats({}, { gold: 1000, exp: 500, coupon: 10, goldBean: 0, goldBeanSynced: false }, true, {});
    assert.equal(beforeSync.sessionGoldBeanGained, 0);

    // 首次从背包同步到 1200 金豆：设为基准，不应误显示 +1200
    stats.syncGoldBeanInitial(1200);
    const afterSync = stats.getStats({}, { gold: 1000, exp: 500, coupon: 10, goldBean: 1200, goldBeanSynced: true }, true, {});
    assert.equal(afterSync.status.goldBean, 1200);
    assert.equal(afterSync.sessionGoldBeanGained, 0);

    // 获得 350 金豆 → +350
    const afterGain = stats.getStats({}, { gold: 1000, exp: 500, coupon: 10, goldBean: 1550, goldBeanSynced: true }, true, {});
    assert.equal(afterGain.sessionGoldBeanGained, 350);

    // 消费 600 金豆（余额 950） → -250
    const afterSpend = stats.getStats({}, { gold: 1000, exp: 500, coupon: 10, goldBean: 950, goldBeanSynced: true }, true, {});
    assert.equal(afterSpend.sessionGoldBeanGained, -250);
});

test('resolvePlaceAnimalTarget：巨大与闪耀幼崽正确拆解为 基础animal_id + cub_item_id', () => {
    delete require.cache[require.resolve(path.join(SRC, 'services', 'pasture-api'))];
    const pastureApi = require(path.join(SRC, 'services', 'pasture-api'));
    assert.deepEqual(pastureApi.resolvePlaceAnimalTarget(60001), { animalId: 60001, cubItemId: 0 });
    assert.deepEqual(pastureApi.resolvePlaceAnimalTarget(70016), { animalId: 70016, cubItemId: 0 });
    assert.deepEqual(pastureApi.resolvePlaceAnimalTarget(65017), { animalId: 60017, cubItemId: 65017 });
    assert.deepEqual(pastureApi.resolvePlaceAnimalTarget(75016), { animalId: 70016, cubItemId: 75016 });
    assert.deepEqual(pastureApi.resolvePlaceAnimalTarget(67002), { animalId: 60002, cubItemId: 67002 });
});

test('PlaceAnimal 编码：巨大幼崽 65001 正确编码为 animal_id=60001 且 cub_item_id=65001', async () => {
    const { loadProto, types } = require(path.join(SRC, 'utils', 'proto'));
    await loadProto();
    const encoded = types.RanchPlaceAnimalRequest.encode(types.RanchPlaceAnimalRequest.create({
        items: [{ ranch_inst_id: 10001, animal_id: 60001, cub_item_id: 65001 }],
    })).finish();
    const decoded = types.RanchPlaceAnimalRequest.decode(encoded);
    assert.equal(Number(decoded.items[0].animal_id), 60001);
    assert.equal(Number(decoded.items[0].cub_item_id), 65001);
});

test('集市兑换：余额不足时不发 RotationShopInfo，且进入冷却不每轮刷接口', async () => {
    delete require.cache[require.resolve(path.join(SRC, 'services', 'pasture-routines'))];
    let rotationCalls = 0;

    mockModule('models/store', {
        isAutomationOn: () => false,
        getAutomation: () => ({ pasture_market_poop: true, pasture_market_pinecone: true }),
        getPasturePreferredAnimal: () => 0,
    });
    mockModule('services/daily-events', { recordEvent: () => {} });
    mockModule('utils/network', { getUserState: () => ({ accountId: '1', gid: 10001 }) });
    mockModule('services/pasture-api', {
        BUCKET_NORMAL: 7003,
        BUCKET_ORGANIC: 7004,
        selfGid: () => 10001,
        getRotationShopInfo: async () => {
            rotationCalls += 1;
            return { opened: true, present: true, goods: [] };
        },
    });

    const routines = require(path.join(SRC, 'services', 'pasture-routines'));
    routines.resetRoutineForTests();

    const emptyRaw = { detail: {}, ranches: [], bag: { physical_items: [], virtual_items: [] }, hostGid: 0 };
    assert.equal(await routines.runMarketExchange(emptyRaw), 0);
    assert.equal(await routines.runMarketExchange(emptyRaw), 0);
    assert.equal(rotationCalls, 0, '余额不足时不应调用 RotationShopInfo');
});
