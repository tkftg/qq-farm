const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    analyzeRestaurant,
    buildPanelView,
    buildDecorView,
    getDishImage,
    resolveFurnitureVisualMeta,
} = require('../src/services/restaurant-analyzer');

const GAME_CONFIG_DIR = path.resolve(__dirname, '../src/gameConfig');
const CATALOG_PATH = path.join(GAME_CONFIG_DIR, 'RestaurantVisualCatalog.json');
const WEB_SRC = path.resolve(__dirname, '../../web/src');

test('RestaurantVisualCatalog.json 包含官方地图参数、家具皮肤与菜品贴图，且导出的贴图文件真实存在', () => {
    assert.ok(fs.existsSync(CATALOG_PATH), '缺少 RestaurantVisualCatalog.json');
    const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
    assert.equal(catalog.version, 1);
    assert.equal(catalog.map.tileWidth, 218);
    assert.equal(catalog.map.tileHeight, 108);
    assert.equal(catalog.map.restaurant.cols, 12);
    assert.equal(catalog.map.restaurant.rows, 12);
    assert.ok(catalog.map.assets.background, '缺少官方外景背景图');
    assert.ok(Object.keys(catalog.furnitures).length >= 70, '家具配置表应覆盖官方 72 类家具');
    assert.ok(Object.keys(catalog.skins).length >= 100, '皮肤目录应包含官方全部家具皮肤');
    assert.ok(Object.keys(catalog.dishes).length >= 50, '应已导出常见菜品官方贴图');

    // 验证代表性贴图文件确实存在于 core/src/gameConfig/restaurant_images/
    const checkAssetUrl = (url) => {
        assert.ok(url && url.startsWith('/game-config/restaurant_images/'), `非法资源路径: ${url}`);
        const rel = url.replace(/^\/game-config\//, '');
        const full = path.join(GAME_CONFIG_DIR, rel);
        assert.ok(fs.existsSync(full) && fs.statSync(full).size > 0, `贴图文件缺失: ${full}`);
    };

    checkAssetUrl(catalog.map.assets.background);
    const tableSkin = catalog.skins['180100010001'];
    assert.ok(tableSkin && tableSkin.variants.length >= 4);
    checkAssetUrl(tableSkin.variants[0].parts[0].url);

    const floorSkin = catalog.skins['180400010001'];
    checkAssetUrl(floorSkin.variants[0].body.url);

    const sampleDishUrl = Object.values(catalog.dishes)[0];
    checkAssetUrl(sampleDishUrl);
});

test('analyzeRestaurant / buildPanelView / buildDecorView 完整输出空间布局坐标、皮肤映射、菜品贴图与清理项坐标', () => {
    const rawRestaurant = {
        status: 1,
        profile: { name: '川味小馆', level: 5, exp: 3200, character_id: 1 },
        expansion: { x: 2, y: 1, count: 3 },
        layout: {
            layout_id: 1,
            name: '默认方案',
            active: true,
            furnitures: [
                {
                    instance_id: 1001,
                    item_id: 18010001,
                    level: 2,
                    placement: { zone_id: 102, position_x: 8, position_y: 6, direction: 4 },
                    buffs: [{ cfg_id: 1, type: 1, effect_value: 20 }],
                },
                {
                    instance_id: 1002,
                    item_id: 18020001,
                    level: 1,
                    placement: { zone_id: 101, position_x: 4, position_y: 6, direction: 1 },
                    skin: { skin_id: 180200010001 },
                },
            ],
            covers: [
                { item_id: 18040001, cell_ids: [101, 102] },
            ],
        },
        dish_slots: {
            main_slot: [
                { slot_id: 1, slot_type: 1, unlocked: true, dish_id: 1901001, remaining: 12, capacity: 40 },
            ],
            side_slot: [
                { slot_id: 1, slot_type: 2, unlocked: true, dish_id: 1900001, remaining: 0, capacity: 30 },
            ],
        },
        social: {
            can_clean_trash: true,
            trashes: [{ trash_id: 901, placer_gid: 12345, appearance_id: 2 }],
            social_items: [{ instance_id: 801, item_id: 10001, placer_gid: 54321, x: 9, y: 8, expires_at: 0 }],
        },
    };

    const analysis = analyzeRestaurant(rawRestaurant);
    const panel = buildPanelView(analysis);

    assert.deepEqual(panel.expansion, { x: 2, y: 1, count: 3 });
    assert.equal(panel.layout.layoutId, 1);
    assert.equal(panel.layout.furnitures.length, 2);

    const table = panel.layout.furnitures[0];
    assert.equal(table.positionX, 8);
    assert.equal(table.positionY, 6);
    assert.equal(table.direction, 4);
    assert.equal(table.skinId, '180100010002');
    assert.equal(table.width, 1);
    assert.equal(table.height, 2);

    assert.equal(panel.layout.covers.length, 1);
    assert.deepEqual(panel.layout.covers[0].cellIds, [101, 102]);

    assert.ok(panel.dishSlots.main[0].dishImage.startsWith('/game-config/restaurant_images/dish/'));
    assert.ok(panel.dishSlots.side[0].dishImage.startsWith('/game-config/restaurant_images/dish/'));
    assert.equal(getDishImage(1901001), panel.dishSlots.main[0].dishImage);

    assert.equal(panel.social.trashes.length, 1);
    assert.equal(panel.social.socialItems.length, 1);
    assert.equal(panel.social.socialItems[0].x, 9);
    assert.equal(panel.social.socialItems[0].y, 8);

    const decor = buildDecorView(rawRestaurant, {}, {}, {});
    assert.equal(decor.placedFurnitures[0].positionX, 8);
    assert.equal(decor.placedFurnitures[0].direction, 4);
    assert.equal(decor.placedFurnitures[0].skinId, '180100010002');

    const visual = resolveFurnitureVisualMeta(18020001, 3, 0);
    assert.equal(visual.skinId, '180200010003');
});

test('RestaurantPanel.vue 已集成 RestaurantScenePreview 2.5D 实景预览组件', () => {
    const panelSrc = fs.readFileSync(path.join(WEB_SRC, 'components/RestaurantPanel.vue'), 'utf8');
    const previewSrc = fs.readFileSync(path.join(WEB_SRC, 'components/restaurant/RestaurantScenePreview.vue'), 'utf8');

    assert.match(panelSrc, /import RestaurantScenePreview from '@\/components\/restaurant\/RestaurantScenePreview\.vue'/);
    assert.match(panelSrc, /<RestaurantScenePreview[\s\S]*?@upgrade-furniture="handleSceneUpgradeFurniture"/);
    assert.match(previewSrc, /RestaurantVisualCatalog\.json/);
    assert.match(previewSrc, /餐厅 2\.5D 实景预览/);
});
