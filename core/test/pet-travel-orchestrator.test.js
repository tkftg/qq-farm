const test = require('node:test');
const assert = require('node:assert/strict');

function mockModule(filename, exports) {
    return { id: filename, filename, loaded: true, exports };
}

function loadOrchestratorWithMocks(overrides = {}) {
    const orchPath = require.resolve('../src/services/pet-travel-orchestrator');
    const apiPath = require.resolve('../src/services/pet-travel-api');
    const networkPath = require.resolve('../src/utils/network');
    const storePath = require.resolve('../src/models/store');
    const dogPath = require.resolve('../src/services/dog-skill-gifts');
    const eventsPath = require.resolve('../src/services/daily-events');
    const utilsPath = require.resolve('../src/utils/utils');

    const paths = [orchPath, apiPath, networkPath, storePath, dogPath, eventsPath, utilsPath];
    const previous = new Map(paths.map(p => [p, require.cache[p]]));

    const calls = [];
    const logs = [];
    let currentSummary = {
        ...(overrides.summary || {
            travel_profile: { level: 1, exp: 0 },
            travel_state: { phase: {}, fatigue_until: {} },
            items: [],
            goods_list: [
                { id: 30001, item_id: 8010011, price: 500, unlocked: true },
                { id: 30004, item_id: 8010014, price: 20, unlocked: true },
            ],
            letters: [],
            initial_item: { pending: false, items: [] },
        }),
    };

    require.cache[networkPath] = mockModule(networkPath, {
        isConnected: () => true,
        getUserState: () => ({ gold: overrides.gold ?? 5000, diamond: 100 }),
    });
    require.cache[storePath] = mockModule(storePath, {
        getAutomation: () => ({
            pet_travel: true,
            pet_travel_auto_settle: true,
            pet_travel_auto_letter: true,
            pet_travel_auto_depart: true,
            pet_travel_auto_buy_food: true,
            pet_travel_auto_toy: true,
            ...(overrides.automation || {}),
        }),
        getPetTravelDogStrategy: () => 'fastest',
        getPetTravelPreferredDog: () => 0,
        getPetTravelFoodStrategy: () => 'highest_gold',
        getPetTravelPreferredFood: () => 0,
    });
    require.cache[dogPath] = mockModule(dogPath, {
        getDogInfo: async () => overrides.dogInfo || {
            current_deployed_dog_id: 90001,
            dogs: [{ id: 90001, name: '田园犬', owned: true, activated: true }],
        },
        getDogInfoForPanel: async () => overrides.dogInfo || {
            current_deployed_dog_id: 90001,
            dogs: [{ id: 90001, name: '田园犬', owned: true, activated: true }],
        },
    });
    require.cache[eventsPath] = mockModule(eventsPath, {
        recordEvent: () => {},
    });
    require.cache[utilsPath] = mockModule(utilsPath, {
        toNum: v => Number(v) || 0,
        log: (m, msg) => logs.push([m, msg]),
        logWarn: (m, msg) => logs.push([m, msg]),
    });
    require.cache[apiPath] = mockModule(apiPath, {
        invalidatePanelCache: () => {},
        getTravelInfo: async () => {
            calls.push(['GetTravelInfo']);
            if (overrides.getTravelInfoError) throw overrides.getTravelInfoError;
            return { summary: currentSummary };
        },
        getTravelInfoForPanel: async () => ({ summary: currentSummary }),
        claimInitialItem: async () => {
            calls.push(['ClaimInitialItem']);
            currentSummary = { ...currentSummary, initial_item: { pending: false, items: [] } };
            return { summary: currentSummary };
        },
        claimSettle: async () => {
            calls.push(['ClaimSettle']);
            currentSummary = { ...currentSummary, pending: null, travel_state: { phase: {}, fatigue_until: {} } };
            return {
                summary: currentSummary,
                claimed: { rewards: [{ type: 4, items: [{ item: { id: 1001, count: 600 }, is_new: false }] }] },
            };
        },
        claimLetter: async (uid) => {
            calls.push(['ClaimLetter', uid]);
            currentSummary = {
                ...currentSummary,
                letters: (currentSummary.letters || []).filter(l => l.uid !== uid),
            };
            return { items: [{ id: 1001, count: 200 }], unread_count: 0 };
        },
        buyGoods: async (goodsId, num) => {
            calls.push(['BuyGoods', goodsId, num]);
            const target = (currentSummary.goods_list || []).find(g => g.id === goodsId);
            const itemId = target ? target.item_id : 8010011;
            currentSummary = {
                ...currentSummary,
                items: [...(currentSummary.items || []), { id: itemId, count: num }],
            };
            return {
                summary: currentSummary,
                get_items: [{ id: itemId, count: num }],
                cost_items: [{ id: 1001, count: 500 * num }],
            };
        },
        placeItem: async (req) => {
            calls.push(['PlaceItem', req]);
            currentSummary = {
                ...currentSummary,
                travel_state: { phase: { [req.dog_id]: 2 }, travel_end_s: Math.floor(Date.now() / 1000) + 14400 },
            };
            return { summary: currentSummary };
        },
        getMap: async () => ({ cities: [] }),
        getDiaries: async () => ({ diaries: [], has_more: false }),
    });

    delete require.cache[orchPath];
    const orch = require('../src/services/pet-travel-orchestrator');
    orch.resetPetTravelStateForTests();

    const restore = () => {
        delete require.cache[orchPath];
        for (const p of paths) {
            if (previous.get(p)) require.cache[p] = previous.get(p);
            else delete require.cache[p];
        }
    };
    return { orch, calls, logs, restore };
}

test('checkPetTravel 自动闭环：领初始 -> 领结算 -> 领信件 -> 金币买食物 -> 出发', async () => {
    const { orch, calls, restore } = loadOrchestratorWithMocks({
        summary: {
            travel_profile: { level: 1, exp: 0 },
            travel_state: { phase: {}, fatigue_until: {} },
            initial_item: { pending: true, items: [{ id: 8010011, count: 1 }] },
            pending: { rewards: [{ type: 4, items: [{ item: { id: 1001, count: 300 } }] }] },
            letters: [{ uid: 88, letter_cfg_id: 1001, created_at: 1000, items: [{ id: 1001, count: 200 }], dog_id: 90001 }],
            items: [{ id: 70110001, count: 1 }],
            goods_list: [
                { id: 30001, item_id: 8010011, price: 500, unlocked: true },
                { id: 30004, item_id: 8010014, price: 20, unlocked: true },
            ],
        },
    });
    try {
        const res = await orch.checkPetTravel();
        assert.equal(res.hadWork, true);
        assert.deepEqual(
            calls.map(c => c[0]),
            ['GetTravelInfo', 'ClaimInitialItem', 'ClaimSettle', 'ClaimLetter', 'GetTravelInfo', 'BuyGoods', 'PlaceItem'],
        );
        const buyCall = calls.find(c => c[0] === 'BuyGoods');
        assert.equal(buyCall[1], 30001); // 必须是金币商品，绝非 30004 钻石商品
        const placeCall = calls.find(c => c[0] === 'PlaceItem');
        assert.equal(placeCall[1].dogId, 90001);
        assert.equal(placeCall[1].foods[0].id, 8010011);
        assert.equal(placeCall[1].toys[0].id, 70110001);
    } finally {
        restore();
    }
});

test('checkPetTravel 仅有钻石商品时绝不自动购买也不出发', async () => {
    const { orch, calls, restore } = loadOrchestratorWithMocks({
        summary: {
            travel_profile: { level: 1, exp: 0 },
            travel_state: { phase: {}, fatigue_until: {} },
            items: [],
            goods_list: [{ id: 30004, item_id: 8010014, price: 20, unlocked: true }],
            letters: [],
            initial_item: { pending: false, items: [] },
        },
    });
    try {
        const res = await orch.checkPetTravel();
        assert.equal(res.hadWork, false);
        assert.deepEqual(calls.map(c => c[0]), ['GetTravelInfo']);
    } finally {
        restore();
    }
});

test('manualBuyGoods 钻石商品未二次确认时硬拦截，确认后放行', async () => {
    const { orch, calls, restore } = loadOrchestratorWithMocks();
    try {
        // 金币商品可直接买
        await orch.manualBuyGoods({ goodsId: 30001, num: 2, confirmDiamond: false });
        assert.deepEqual(calls.filter(c => c[0] === 'BuyGoods'), [['BuyGoods', 30001, 2]]);

        // 钻石商品未传 confirmDiamond=true 时抛业务错误且不发 BuyGoods
        await assert.rejects(
            () => orch.manualBuyGoods({ goodsId: 30004, num: 1, confirmDiamond: false }),
            err => err && err.business === true && err.code === 'DIAMOND_CONFIRM_REQUIRED',
        );
        assert.equal(calls.filter(c => c[0] === 'BuyGoods').length, 1);

        // 传入 confirmDiamond=true 后才放行
        await orch.manualBuyGoods({ goodsId: 30004, num: 1, confirmDiamond: true });
        assert.deepEqual(calls.filter(c => c[0] === 'BuyGoods'), [['BuyGoods', 30001, 2], ['BuyGoods', 30004, 1]]);
    } finally {
        restore();
    }
});

test('系统未解锁时进入冷却期，不再重复打接口', async () => {
    const { orch, calls, restore } = loadOrchestratorWithMocks({
        getTravelInfoError: new Error('宠物游历系统未解锁'),
    });
    try {
        const r1 = await orch.checkPetTravel();
        assert.equal(r1.skipped, 'locked');
        const r2 = await orch.checkPetTravel();
        assert.equal(r2.skipped, 'locked_cooldown');
        assert.equal(calls.length, 1);
    } finally {
        restore();
    }
});
