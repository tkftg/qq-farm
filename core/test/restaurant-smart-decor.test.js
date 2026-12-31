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
const {
    canRunAutoRestockNow,
    selectDishesForEmptySlots,
    planRestockSlots,
} = require('../src/services/restaurant-orchestrator');
const { buildPanelView } = require('../src/services/restaurant-analyzer');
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
                { instance_id: 2, item_id: 18010001, level: 1, placement: { zone_id: 102, position_x: 8, position_y: 5, direction: 1 } },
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
    assert.match(panelSrc, /保存上菜与补菜策略/);
    assert.match(panelSrc, /空槽位自动上菜/);
});

test('房间满位时支持自动买高密度家具顶替低密度旧家具，并在金币不足时精确测算金币缺口', () => {
    // 构造墙面已满（全是 1 分旧墙饰）的场景，商店有 7 分新墙饰（净增 +6 分/件）
    const placedWalls = [];
    for (let x = 3; x <= 14; x += 1) {
        if (x === 8 || x === 9) continue; // 门
        placedWalls.push({
            instance_id: 100 + x,
            item_id: 18100009, // 雏菊风铃 1x1 score=1
            level: 1,
            placement: { zone_id: 105, position_x: x, position_y: 2, direction: 1 },
        });
    }
    for (let y = 3; y <= 14; y += 1) {
        placedWalls.push({
            instance_id: 200 + y,
            item_id: 18100009, // 雏菊风铃 1x1 score=1
            level: 1,
            placement: { zone_id: 106, position_x: 2, position_y: y, direction: 2 },
        });
    }
    const mockRestaurant = {
        status: 1,
        score: { total_score: 500, decor_level: 1, next_decor_level_score: 530 },
        expansion: { x: 14, y: 14, count: 0 },
        layout: {
            layout_id: 1,
            furnitures: [
                { instance_id: 1, item_id: 18060001, level: 1, placement: { zone_id: 105, position_x: 8, position_y: 2, direction: 1 } },
                ...placedWalls,
            ],
        },
    };
    const mockInventory = {
        furnitures: [],
        furniture_goods: [
            { id: 999101, item_id: 18100021, price: 8000, bought_num: 0, limit_count: 99, unlocked: true }, // 粉绿花窗 1x1 score=7（净增+6）
        ],
        skin_goods: [],
    };

    // 金币够买 5 件换旧（5 * 6 = +30 分 -> 530 分达标）
    const planFull = planRestaurantDecorUpgrade({
        restaurant: mockRestaurant,
        inventoryReply: mockInventory,
        availableCoin: 50000,
        options: { templateId: 2, buyFurnitures: true, buySkins: true },
    });
    assert.equal(planFull.summary.targetReached, true);
    assert.equal(planFull.summary.replaceCount, 5);
    assert.equal(planFull.summary.projectedScore, 530);
    assert.equal(planFull.budget.totalCoinCost, 40000);
    assert.equal(planFull.budget.estimatedExtraCoinNeeded, 0);

    // 金币只够买 2 件（16000 币，净增 +12 分），测算还需 3 件 = 24000 币
    const planPartial = planRestaurantDecorUpgrade({
        restaurant: mockRestaurant,
        inventoryReply: mockInventory,
        availableCoin: 20000,
        options: { templateId: 2, buyFurnitures: true, buySkins: true },
    });
    assert.equal(planPartial.summary.targetReached, false);
    assert.equal(planPartial.summary.replaceCount, 2);
    assert.equal(planPartial.summary.projectedScore, 512);
    assert.equal(planPartial.budget.canReachWithMoreCoins, true);
    assert.equal(planPartial.budget.estimatedExtraCoinNeeded, 24000);
});

test('买新换旧支持整块矩形平铺替换（3x2 低分地毯换 3 张 2x1 高密度地毯）', () => {
    // 填满 12x12 所有合法地毯区（避开 x=6 出餐区）：22 张 3x2 煎蛋地毯 (18080008, 30分 = 5分/格)
    const furnitures = [
        { instance_id: 1, item_id: 18060001, level: 1, placement: { zone_id: 105, position_x: 8, position_y: 2, direction: 1 } },
        { instance_id: 2, item_id: 18030001, level: 1, placement: { zone_id: 103, position_x: 6, position_y: 5, direction: 1 } },
        { instance_id: 3, item_id: 18070001, level: 1, placement: { zone_id: 107, position_x: 4, position_y: 3, direction: 1 } },
    ];
    let idSeq = 100;
    // 厨房/学艺区 x=3..5 (3列) + 大厅左侧 x=7..12 (6列)，均横铺 3x2 (dir=1)
    for (const x of [3, 7, 10]) {
        for (let y = 3; y <= 14; y += 2) {
            const zoneId = x === 3 ? (y <= 4 ? 107 : 101) : 102;
            furnitures.push({
                instance_id: idSeq++,
                item_id: 18080008,
                level: 1,
                placement: { zone_id: zoneId, position_x: x, position_y: y, direction: 1 },
            });
        }
    }
    // 大厅右侧 x=13..14 (2列×12行)，竖铺 4 张 2x3 (dir=4)
    for (let y = 3; y <= 14; y += 3) {
        furnitures.push({
            instance_id: idSeq++,
            item_id: 18080008,
            level: 1,
            placement: { zone_id: 102, position_x: 13, position_y: y, direction: 4 },
        });
    }

    const mockRestaurant = {
        status: 1,
        score: { total_score: 1000, decor_level: 1, next_decor_level_score: 1012 },
        expansion: { x: 14, y: 14, count: 0 },
        layout: { layout_id: 1, name: '方案1', active: true, furnitures },
    };
    const mockInventory = {
        furnitures: [],
        furniture_goods: [
            // 2x1 粉绿樱花地毯：14分 (7分/格)，单价 16000，3 张 = 48000 币，净增 42 - 30 = +12 分
            { id: 40004, item_id: 18080015, price: 16000, discount_price: 0, limit_count: 20, bought_num: 0, unlocked: true },
        ],
        skin_goods: [],
    };

    const plan = planRestaurantDecorUpgrade({
        restaurant: mockRestaurant,
        inventoryReply: mockInventory,
        availableCoin: 60000,
        options: { templateId: 2, buyFurnitures: true, buySkins: false },
    });
    assert.equal(plan.summary.removedCount, 1, '被换旧的 1 张 3x2 煎蛋地毯应进入 removed_instance_ids');
    assert.equal(plan.summary.targetReached, true);
    assert.equal(plan.summary.replaceCount, 3);
    assert.equal(plan.summary.projectedScore, 1012);
    assert.equal(plan.budget.totalCoinCost, 48000);
    assert.equal(plan.budget.estimatedExtraCoinNeeded, 0);
});

test('空槽位自动上菜：严格遵守主餐/配餐槽位上限并按解锁等级最高优先挑选不重复菜品', () => {
    const recipeOverview = {
        cuisine_id: 1,
        recipes: {
            1901001: { dish_id: 1901001, recipe_state: 2, proficiency: 99 }, // 酸辣土豆丝 主餐 Lv.1
            1901005: { dish_id: 1901005, recipe_state: 2, proficiency: 10 }, // 虎皮青椒 主餐 Lv.9
            1901008: { dish_id: 1901008, recipe_state: 2, proficiency: 5 },  // 炝黄瓜 主餐 Lv.15
            1901009: { dish_id: 1901009, recipe_state: 1, proficiency: 0 },  // 未掌握（可研发），不得选中
            1900001: { dish_id: 1900001, recipe_state: 2, proficiency: 50 }, // 白开水 配餐 Lv.2
            1900405: { dish_id: 1900405, recipe_state: 2, proficiency: 20 }, // 绿茶 配餐 Lv.10
            1900410: { dish_id: 1900410, recipe_state: 2, proficiency: 1 },  // 可乐 配餐 Lv.20
        },
    };
    const emptyThreeMainTwoSide = {
        main: [
            { slotId: 1, unlocked: true, slotType: 1, dishId: 0 },
            { slotId: 2, unlocked: true, slotType: 1, dishId: 0 },
            { slotId: 3, unlocked: true, slotType: 1, dishId: 0 },
        ],
        side: [
            { slotId: 4, unlocked: true, slotType: 2, dishId: 0 },
            { slotId: 5, unlocked: true, slotType: 2, dishId: 0 },
        ],
    };

    // 开关关闭时绝不自动上菜
    assert.deepEqual(
        selectDishesForEmptySlots(emptyThreeMainTwoSide, recipeOverview, {
            autoFillEmptySlots: false, mainSlotLimit: 1, sideSlotLimit: 1,
        }),
        [],
    );

    // 3 个主餐槽位但只配 1 个上限 + 2 个配餐槽位配 1 个上限 -> 各只上 1 个且均为解锁等级最高
    const pick1 = selectDishesForEmptySlots(emptyThreeMainTwoSide, recipeOverview, {
        autoFillEmptySlots: true, mainSlotLimit: 1, sideSlotLimit: 1,
    });
    assert.equal(pick1.length, 2);
    assert.equal(pick1[0].slotId, 1);
    assert.equal(pick1[0].dishId, 1901008);
    assert.equal(pick1[0].unlockLevel, 15);
    assert.equal(pick1[1].slotId, 4);
    assert.equal(pick1[1].dishId, 1900410);
    assert.equal(pick1[1].unlockLevel, 20);

    // 已有 1 个主餐槽位上架时，mainSlotLimit=1 不应再填充其余空槽
    const oneOccupied = {
        main: [
            { slotId: 1, unlocked: true, slotType: 1, dishId: 1901008 },
            { slotId: 2, unlocked: true, slotType: 1, dishId: 0 },
            { slotId: 3, unlocked: true, slotType: 1, dishId: 0 },
        ],
        side: [
            { slotId: 4, unlocked: true, slotType: 2, dishId: 1900410 },
            { slotId: 5, unlocked: true, slotType: 2, dishId: 0 },
        ],
    };
    assert.deepEqual(
        selectDishesForEmptySlots(oneOccupied, recipeOverview, {
            autoFillEmptySlots: true, mainSlotLimit: 1, sideSlotLimit: 1,
        }),
        [],
    );

    // mainSlotLimit=2 时只补第 2 个槽位，且自动跳过已上架的 1901008 选次高等级 1901005
    const pick2 = selectDishesForEmptySlots(oneOccupied, recipeOverview, {
        autoFillEmptySlots: true, mainSlotLimit: 2, sideSlotLimit: 0,
    });
    assert.equal(pick2.length, 1);
    assert.equal(pick2[0].slotId, 2);
    assert.equal(pick2[0].dishId, 1901005);
    assert.equal(pick2[0].unlockLevel, 9);
});

test('自定义补菜阈值与主餐/配餐份数控制 + 面板视图美食金币透传', () => {
    const dishSlots = {
        restockRatioThreshold: 0.25,
        main: [
            { slotId: 1, unlocked: true, slotType: 1, dishId: 1901008, remaining: 40, capacity: 300 },
            { slotId: 2, unlocked: true, slotType: 1, dishId: 1901005, remaining: 80, capacity: 300 },
            { slotId: 3, unlocked: true, slotType: 1, dishId: 0, remaining: 0, capacity: 300 },
        ],
        side: [
            { slotId: 4, unlocked: true, slotType: 2, dishId: 1900410, remaining: 10, capacity: 300 },
            { slotId: 5, unlocked: true, slotType: 2, dishId: 1900405, remaining: 260, capacity: 300 },
        ],
    };

    // 默认规则走一键补满 all=true（40/300 <= 25%, 10/300 <= 25%）
    const defaultPlan = planRestockSlots(dishSlots, {
        minStockThreshold: 0, mainRestockAmount: 0, sideRestockAmount: 0,
    });
    assert.equal(defaultPlan.useAll, true);
    assert.deepEqual(defaultPlan.items.map(i => i.slotId), [1, 4]);

    // 少于 50 份才补，主餐每次补 100 份、配餐每次补 80 份
    const customPlan = planRestockSlots(dishSlots, {
        minStockThreshold: 50, mainRestockAmount: 100, sideRestockAmount: 80,
    });
    assert.equal(customPlan.useAll, false);
    assert.deepEqual(
        customPlan.items.map(i => ({ slotId: i.slotId, count: i.count })),
        [{ slotId: 1, count: 100 }, { slotId: 4, count: 80 }],
    );

    // 补菜份数超过剩余可补容量时自动截断到 capacity - remaining
    const cappedPlan = planRestockSlots({
        restockRatioThreshold: 0.25,
        main: [{ slotId: 1, unlocked: true, slotType: 1, dishId: 1901008, remaining: 250, capacity: 300 }],
        side: [],
    }, { minStockThreshold: 260, mainRestockAmount: 100, sideRestockAmount: 0 });
    assert.equal(cappedPlan.useAll, false);
    assert.equal(cappedPlan.items.length, 1);
    assert.equal(cappedPlan.items[0].count, 50);

    // buildPanelView 正确透传美食金币 coin
    const panelView = buildPanelView({
        created: true,
        status: 1,
        label: '营业平稳',
        profile: { name: '测试餐厅', level: 10, exp: 0, progress: null, createdAtMs: 0, characterId: 0 },
        cuisine: {},
        score: {},
        expansion: {},
        layout: {},
        forecast: {},
        offlineSettlement: {},
        dishSlots: {},
        orders: { openCount: 0, readyCount: 0, nextCheckoutAtMs: 0 },
        social: { trashCount: 0, socialItemCount: 0, canCleanTrash: false, trashes: [], socialItems: [] },
        staffs: [],
        maxStaffs: 0,
        learners: [],
        employment: { hireState: 0, activeCount: 0, unclaimedWageIds: [], unclaimedRewardIds: [], unclaimedWages: [], unclaimedEmploymentRewards: [] },
        tasks: null,
        pendingTrustChecks: [],
        study: {},
    }, null, { coin: 448383 });
    assert.equal(panelView.coin, 448383);
});

test('升档方案生成官方 SaveLayout 原子购买载荷（新家具 instance_id=0、旧家具移除、皮肤 updated/covers）', () => {
    const mockRestaurant = {
        status: 1,
        score: { total_score: 500, decor_level: 1, next_decor_level_score: 1200 },
        expansion: { x: 14, y: 14, count: 0 },
        layout: {
            layout_id: 1,
            name: '方案1',
            active: true,
            covers: [{ item_id: 180400010001, cell_ids: [0, 1, 2, 10000] }],
            furnitures: [
                { instance_id: 1, item_id: 18060001, level: 1, placement: { zone_id: 105, position_x: 8, position_y: 2, direction: 1 } },
                { instance_id: 2, item_id: 18030001, level: 1, placement: { zone_id: 103, position_x: 6, position_y: 5, direction: 1 } },
                { instance_id: 3, item_id: 18070001, level: 1, placement: { zone_id: 107, position_x: 4, position_y: 3, direction: 1 } },
            ],
        },
    };
    const mockInventory = {
        furnitures: [],
        furniture_goods: [
            { id: 40036, item_id: 18100021, price: 8000, discount_price: 0, limit_count: 99, bought_num: 0, unlocked: true },
        ],
        skin_goods: [
            { id: 50037, item_id: 180700010006, price: 4300, discount_price: 0, limit_count: 1, bought_num: 0, unlocked: true, owned: false },
            { id: 50023, item_id: 180400010004, price: 350000, discount_price: 0, limit_count: 1, bought_num: 0, unlocked: true, owned: false },
        ],
    };

    const plan = planRestaurantDecorUpgrade({
        restaurant: mockRestaurant,
        inventoryReply: mockInventory,
        availableCoin: 500000,
        options: { templateId: 2, buyFurnitures: true, buySkins: true },
    });

    assert.equal(plan.summary.targetReached, true);
    assert.ok(plan.fullLayoutChange, '应生成完整 fullLayoutChange');
    assert.ok(plan.layoutChangeBatches.length >= 1);
    // 新购家具以 instance_id=0 写入 added
    const newFurns = plan.fullLayoutChange.added.filter(a => a.instance_id === 0);
    assert.equal(newFurns.length, 0 + plan.purchasePlan.filter(p => p.kind === 'furniture').reduce((s, p) => s + p.count, 0));
    // 藤编学艺台皮肤写入 instance_id=3 的 updated.skin
    const studyUpd = plan.fullLayoutChange.updated.find(u => u.instance_id === 3);
    assert.ok(studyUpd && studyUpd.skin && studyUpd.skin.skin_id === 180700010006);
    // 深蓝地板皮肤写入 covers
    assert.equal(plan.fullLayoutChange.covers.length, 1);
    assert.equal(plan.fullLayoutChange.covers[0].item_id, 180400010004);
    assert.deepEqual(plan.fullLayoutChange.covers[0].cell_ids, [0, 1, 2, 10000]);

    const cardSrc = fs.readFileSync(path.join(WEB_SRC, 'components/restaurant/RestaurantSmartDecorCard.vue'), 'utf8');
    assert.match(cardSrc, /res\.buyErrors/);
    assert.match(cardSrc, /lastApplyTone/);
});
