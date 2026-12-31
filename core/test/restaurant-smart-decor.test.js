const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { loadProto, types } = require('../src/utils/proto');
const {
    listOfficialTemplates,
    planRestaurantDecorUpgrade,
    buildLayoutChange,
    getRoomBounds,
} = require('../src/services/restaurant-layout-planner');
const { SUB_ACTION_WHITELIST, RESTAURANT_OPS } = require('../src/controllers/admin-restaurant-routes');
const { canRunAutoRestockNow } = require('../src/services/restaurant-orchestrator');
const store = require('../src/models/store');

const WEB_SRC = path.resolve(__dirname, '../../web/src');

test('四套官方模板（单桌/对桌/双桌/大桌）加载完整且能合法重排现有与库存家具', () => {
    const templates = listOfficialTemplates();
    assert.equal(templates.length, 4);
    assert.deepEqual(templates.map(t => t.name), ['单桌布局', '对桌布局', '双桌布局', '大桌布局']);

    const mockRestaurant = {
        status: 1,
        score: { total_score: 200, decor_level: 1, next_decor_level_score: 500 },
        expansion: { x: 0, y: 0, count: 0 },
        layout: {
            layout_id: 1,
            name: '方案1',
            active: true,
            furnitures: [
                // 固定基础设施
                { instance_id: 1, item_id: 18060001, level: 1, placement: { zone_id: 105, position_x: 8, position_y: 2, direction: 1 } },
                { instance_id: 2, item_id: 18030001, level: 1, placement: { zone_id: 103, position_x: 6, position_y: 5, direction: 1 } },
                { instance_id: 3, item_id: 18070001, level: 1, placement: { zone_id: 107, position_x: 4, position_y: 3, direction: 1 } },
                // 乱摆的灶台与桌椅
                { instance_id: 10, item_id: 18020001, level: 2, placement: { zone_id: 101, position_x: 3, position_y: 12, direction: 1 } },
                { instance_id: 11, item_id: 18010001, level: 1, placement: { zone_id: 102, position_x: 12, position_y: 12, direction: 1 } },
            ],
        },
    };
    const mockInventory = {
        furnitures: [
            // 仓库中未摆放的桌椅、地毯、墙饰
            { instance_id: 20, item_id: 18010001, level: 1 },
            { instance_id: 21, item_id: 18080010, level: 1 },
            { instance_id: 22, item_id: 18100001, level: 1 },
        ],
        furniture_goods: [],
        skin_goods: [],
    };

    for (const tpl of templates) {
        const plan = planRestaurantDecorUpgrade({
            restaurant: mockRestaurant,
            inventoryReply: mockInventory,
            availableCoin: 0,
            options: { templateId: tpl.id },
        });
        assert.equal(plan.template.id, tpl.id);
        assert.equal(plan.summary.addedFromInventoryCount, 3, `${tpl.name} 应把 3 件库存家具全部摆上`);
        assert.equal(plan.ownedLayoutChange.added.length, 3);
        assert.ok(plan.ownedLayoutChange.updated.length >= 2, `${tpl.name} 应将乱摆的灶台和桌椅重排至模板位`);
        assert.equal(plan.ownedLayoutChange.removed_instance_ids.length, 0);

        // 校验固定基础设施位置完全不变
        const door = plan.previewFurnitures.find(f => f.instanceId === 1);
        const counter = plan.previewFurnitures.find(f => f.instanceId === 2);
        const study = plan.previewFurnitures.find(f => f.instanceId === 3);
        assert.equal(door.positionX, 8);
        assert.equal(counter.positionX, 6);
        assert.equal(study.positionX, 4);

        // 校验灶台落在官方模板 x=5, y=5 位置
        const stove = plan.previewFurnitures.find(f => f.instanceId === 10);
        assert.equal(stove.zoneId, 101);
        assert.equal(stove.positionX, 5);
        assert.equal(stove.positionY, 5);
    }
});

test('升档规划按性价比优先采购美食金币商品，严格遵守 maxCoinSpend 与 reserveCoin 上限', () => {
    const mockRestaurant = {
        status: 1,
        score: { total_score: 400, decor_level: 1, next_decor_level_score: 600 },
        expansion: { x: 0, y: 0, count: 0 },
        layout: {
            layout_id: 1,
            furnitures: [
                { instance_id: 1, item_id: 18060001, level: 1, placement: { zone_id: 105, position_x: 8, position_y: 2, direction: 1 } },
            ],
        },
    };
    const mockInventory = {
        furnitures: [],
        furniture_goods: [
            // 桌椅 score=56, price=1000 -> 0.056 分/币（性价比最高）
            { id: 999001, item_id: 18010001, price: 1000, bought_num: 0, limit_count: 10, unlocked: true },
            // 摆件 18090003 score=48, price=2000 -> 0.024 分/币
            { id: 999002, item_id: 18090003, price: 2000, bought_num: 0, limit_count: 10, unlocked: true },
        ],
        skin_goods: [
            // 皮肤 180100010009 score=350, price=5000 -> 0.070 分/币（0占位且最高性价比）
            { id: 999003, item_id: 180100010009, price: 5000, bought_num: 0, limit_count: 1, unlocked: true, owned: false },
        ],
    };

    // 场景 A：金币充足且不设单次上限 -> 优先选 0 占位高性价比皮肤一步达标
    const planA = planRestaurantDecorUpgrade({
        restaurant: mockRestaurant,
        inventoryReply: mockInventory,
        availableCoin: 20000,
        options: { templateId: 2, maxCoinSpend: 0, reserveCoin: 5000, buySkins: true, buyFurnitures: true },
    });
    assert.equal(planA.summary.targetReached, true);
    assert.equal(planA.budget.usableCoin, 15000);
    assert.equal(planA.purchasePlan.length, 1);
    assert.equal(planA.purchasePlan[0].kind, 'skin');
    assert.equal(planA.budget.totalCoinCost, 5000);

    // 场景 B：限制单次金币上限为 2500 -> 买不起 5000 皮肤，自动买 2 件高性价比家具（耗 2000 <= 2500）
    const planB = planRestaurantDecorUpgrade({
        restaurant: mockRestaurant,
        inventoryReply: mockInventory,
        availableCoin: 20000,
        options: { templateId: 2, maxCoinSpend: 2500, reserveCoin: 0, buySkins: true, buyFurnitures: true },
    });
    assert.ok(planB.budget.totalCoinCost <= 2500, '总花费不得超过 maxCoinSpend');
    assert.equal(planB.purchasePlan[0].itemId, 18010001);
    assert.equal(planB.purchasePlan[0].count, 2);
    assert.equal(planB.summary.targetReached, false);

    // 场景 C：保留底线等于当前金币 -> 可用预算为 0，绝不花钱
    const planC = planRestaurantDecorUpgrade({
        restaurant: mockRestaurant,
        inventoryReply: mockInventory,
        availableCoin: 5000,
        options: { templateId: 2, maxCoinSpend: 0, reserveCoin: 5000, buySkins: true, buyFurnitures: true },
    });
    assert.equal(planC.budget.usableCoin, 0);
    assert.equal(planC.purchasePlan.length, 0);
});

test('PreviewSaveLayout / SaveLayout Protobuf 编解码与路由白名单、配置归一化均完整可用', async () => {
    await loadProto();
    assert.ok(types.RestaurantPreviewSaveLayoutRequest);
    assert.ok(types.RestaurantPreviewSaveLayoutReply);
    assert.ok(types.RestaurantSaveLayoutRequest);
    assert.ok(types.RestaurantSaveLayoutReply);

    const change = buildLayoutChange(
        [{ instanceId: 10, itemId: 18010001, zoneId: 102, positionX: 8, positionY: 8, direction: 1, rawSkinId: 0 }],
        [
            { instanceId: 10, itemId: 18010001, zoneId: 102, positionX: 8, positionY: 7, direction: 2, rawSkinId: 0 },
            { instanceId: 20, itemId: 18020001, zoneId: 101, positionX: 5, positionY: 5, direction: 1, rawSkinId: 0 },
        ],
    );
    assert.equal(change.updated.length, 1);
    assert.equal(change.added.length, 1);

    const encoded = types.RestaurantSaveLayoutRequest.encode(
        types.RestaurantSaveLayoutRequest.create({ layout_id: 1, change, name: '对桌升档' }),
    ).finish();
    const decoded = types.RestaurantSaveLayoutRequest.decode(encoded);
    assert.equal(Number(decoded.layout_id), 1);
    assert.equal(decoded.name, '对桌升档');
    assert.equal(decoded.change.added.length, 1);
    assert.equal(decoded.change.updated.length, 1);

    assert.ok(SUB_ACTION_WHITELIST.build.has('preview_smart_decor'));
    assert.ok(SUB_ACTION_WHITELIST.build.has('apply_smart_decor'));
    assert.ok(RESTAURANT_OPS.has('decor'));
    assert.equal(typeof store.getRestaurantDecorConfig, 'function');
    assert.equal(store.DEFAULT_RESTAURANT_DECOR_CONFIG.templateId, 2);

    const panelSrc = fs.readFileSync(path.join(WEB_SRC, 'components/RestaurantPanel.vue'), 'utf8');
    const cardSrc = fs.readFileSync(path.join(WEB_SRC, 'components/restaurant/RestaurantSmartDecorCard.vue'), 'utf8');
    assert.match(panelSrc, /RestaurantSmartDecorCard/);
    assert.match(panelSrc, /restaurant_auto_decor/);
    assert.match(cardSrc, /单桌布局[\s\S]*对桌布局[\s\S]*双桌布局[\s\S]*大桌布局/);
});

test('官方 Expansion.x/y 最大坐标格式（14/14 未扩建、15/15 扩建2次）严格限制所有家具不越界', () => {
    const unexpanded = getRoomBounds({ x: 14, y: 14, count: 0 });
    assert.deepEqual(unexpanded, { x: 3, y: 3, cols: 12, rows: 12 });

    const expanded2 = getRoomBounds({ x: 15, y: 15, count: 2 });
    assert.deepEqual(expanded2, { x: 3, y: 3, cols: 13, rows: 13 });

    const walls = [];
    for (let i = 3; i <= 15; i += 1) {
        walls.push({ instance_id: 100 + i, item_id: 18050001, level: 1, placement: { zone_id: 105, position_x: i, position_y: 2, direction: 1 } });
        walls.push({ instance_id: 200 + i, item_id: 18050001, level: 1, placement: { zone_id: 106, position_x: 2, position_y: i, direction: 2 } });
    }
    const manyInventory = [];
    for (let i = 1; i <= 40; i += 1) {
        manyInventory.push({ instance_id: 500 + i, item_id: 18100028, level: 1 });
        manyInventory.push({ instance_id: 600 + i, item_id: 18090017, level: 1 });
    }

    const plan = planRestaurantDecorUpgrade({
        restaurant: {
            status: 1,
            score: { total_score: 8633, decor_level: 2, next_decor_level_score: 12000 },
            expansion: { x: 15, y: 15, count: 2 },
            layout: {
                layout_id: 1,
                furnitures: [
                    ...walls,
                    { instance_id: 1, item_id: 18060001, level: 1, placement: { zone_id: 105, position_x: 8, position_y: 2, direction: 1 } },
                    { instance_id: 2, item_id: 18110001, level: 1, placement: { zone_id: 105, position_x: 5, position_y: 2, direction: 3 } },
                ],
            },
        },
        inventoryReply: { furnitures: manyInventory, furniture_goods: [], skin_goods: [] },
        availableCoin: 0,
        options: { templateId: 2 },
    });

    for (const f of plan.previewFurnitures) {
        if (f.zoneId === 105) {
            assert.ok(f.positionX >= 3 && f.positionX <= 15 && f.positionY === 2, `东北墙越界: ${JSON.stringify(f)}`);
        } else if (f.zoneId === 106) {
            assert.ok(f.positionY >= 3 && f.positionY <= 15 && f.positionX === 2, `西北墙越界: ${JSON.stringify(f)}`);
        } else {
            assert.ok(f.positionX >= 3 && f.positionX <= 15 && f.positionY >= 3 && f.positionY <= 15, `室内家具越界: ${JSON.stringify(f)}`);
        }
    }
});

test('餐厅自动补菜支持巡查间隔冷却与北京时间起止时段控制（含跨午夜）', () => {
    const bjTs = (h, m) => Date.UTC(2026, 11, 31, h - 8, m, 0);

    // 1. 默认关闭限制 -> 随时允许
    assert.equal(canRunAutoRestockNow(store.DEFAULT_RESTAURANT_RESTOCK_CONFIG, bjTs(10, 0), bjTs(10, 1)).allowed, true);

    // 2. 间隔 30 分钟冷却
    const cfgInterval = { intervalMinutes: 30, windowEnabled: false, windowStart: '08:00', windowEnd: '23:00' };
    const blockedByCd = canRunAutoRestockNow(cfgInterval, bjTs(10, 0), bjTs(10, 20));
    assert.equal(blockedByCd.allowed, false);
    assert.equal(blockedByCd.reason, 'interval_cooldown');
    assert.equal(canRunAutoRestockNow(cfgInterval, bjTs(10, 0), bjTs(10, 30)).allowed, true);

    // 3. 日间时段 08:00 - 23:00
    const cfgDay = { intervalMinutes: 0, windowEnabled: true, windowStart: '08:00', windowEnd: '23:00' };
    assert.equal(canRunAutoRestockNow(cfgDay, 0, bjTs(12, 0)).allowed, true);
    const outDay = canRunAutoRestockNow(cfgDay, 0, bjTs(3, 30));
    assert.equal(outDay.allowed, false);
    assert.equal(outDay.reason, 'outside_window');

    // 4. 跨午夜时段 22:00 - 06:00
    const cfgNight = { intervalMinutes: 0, windowEnabled: true, windowStart: '22:00', windowEnd: '06:00' };
    assert.equal(canRunAutoRestockNow(cfgNight, 0, bjTs(23, 30)).allowed, true);
    assert.equal(canRunAutoRestockNow(cfgNight, 0, bjTs(2, 15)).allowed, true);
    assert.equal(canRunAutoRestockNow(cfgNight, 0, bjTs(14, 0)).allowed, false);

    assert.equal(typeof store.getRestaurantRestockConfig, 'function');
    const panelSrc = fs.readFileSync(path.join(WEB_SRC, 'components/RestaurantPanel.vue'), 'utf8');
    assert.match(panelSrc, /restaurantRestockConfig/);
    assert.match(panelSrc, /保存补菜节奏/);
});
