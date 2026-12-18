const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  getFruitPrice,
  getItemById,
  getItemImageById,
  getPlantNameBySeedId,
  getPlantBySeedId,
  getPlantByIdOrSeedId,
  getSeedLevel,
  getSeedPrice,
  isSeedItem,
  getPlantGrowPhases,
} = require('../src/config/gameConfig');
const { getPlantRankings } = require('../src/services/analytics');
const { getBagSeedsFromItems } = require('../src/services/warehouse');

const activityPlants = [
  { asset: 'Crop_9003', seedId: 29003, fruitId: 49003, plantId: 1029003, mutantId: 1049003, name: '星语铃花' },
  { asset: 'Crop_1353', seedId: 21353, fruitId: 41353, plantId: 1021353, mutantId: 1041353, name: '粉樱花' },
  { asset: 'Crop_264', seedId: 20264, fruitId: 40264, plantId: 1020264, mutantId: 1040264, name: '红色郁金香' },
  { asset: 'Crop_1404', seedId: 21404, fruitId: 41404, plantId: 1021404, mutantId: 1041404, name: '白牵牛花' },
  { asset: 'Crop_108', seedId: 20108, fruitId: 40108, plantId: 1020108, mutantId: 1040108, name: '铃兰' },
  { asset: 'Crop_1037', seedId: 21037, fruitId: 41037, plantId: 1021037, mutantId: 1041037, name: '银星海棠' },
  { asset: 'Crop_6032', seedId: 26032, fruitId: 46032, plantId: 1060032, mutantId: 1046032, name: '金盏花' },
  { asset: 'Crop_1050', seedId: 21050, fruitId: 41050, plantId: 1021050, mutantId: 1041050, name: '卷丹百合' },
  { asset: 'Crop_1251', seedId: 21251, fruitId: 41251, plantId: 1021251, mutantId: 1041251, name: '紫玫瑰' },
  { asset: 'Crop_1380', seedId: 21380, fruitId: 41380, plantId: 1021380, mutantId: 1041380, name: '米兰花' },
  { asset: 'Crop_129', seedId: 20129, fruitId: 40129, plantId: 1020129, mutantId: 1040129, name: '勿忘我' },
  { asset: 'Crop_375', seedId: 20375, fruitId: 40375, plantId: 1020375, mutantId: 1040375, name: '木槿' },
];

function assertImageExists(itemId, label) {
  const imageUrl = getItemImageById(itemId);
  assert.match(imageUrl, /^\/game-config\/seed_images_named\/.+\.png$/, label);
  const relativePath = decodeURIComponent(imageUrl.replace('/game-config/', ''));
  assert.equal(
    fs.existsSync(path.join(__dirname, '..', 'src', 'gameConfig', relativePath)),
    true,
    `${label} file`,
  );
}

test('supplemental source mappings resolve names and official images', () => {
  const expected = new Map([
    [20207, '绣球花种子'],
    [40207, '绣球花'],
    [20329, '发财红包种子'],
    [40329, '发财红包'],
    [1040265, '黄金·朱雀花'],
    [1041037, '黄金·银星海棠'],
    [1041050, '黄金·卷丹百合'],
    [1046032, '黄金·金盏花'],
    [1041353, '黄金·粉樱花'],
    [1049003, '黄金·星语铃花'],
    [301102, '足球'],
    [204003, '黄金·哈哈南瓜塔'],
    [204006, '星语花铃'],
    [204007, '黄金·星语花铃'],
  ]);

  for (const [itemId, name] of expected) {
    assert.equal(getItemById(itemId)?.name, name);
    assert.match(getItemImageById(itemId), /^\/game-config\/seed_images_named\/.+\.png$/);
  }
});

test('star bell flower is configured as a 2x2 crop', () => {
  assert.equal(getPlantBySeedId(29003)?.size, 2);
});

test('charity red flower maps the observed plant to its activity seed as a single-grid crop', () => {
  const plant = getPlantBySeedId(20883);
  assert.deepEqual({
    id: plant?.id,
    seedId: plant?.seed_id,
    fruitId: plant?.fruit?.id,
    name: plant?.name,
    size: plant?.size,
  }, {
    id: 1020883,
    seedId: 20883,
    fruitId: 40883,
    name: '小红花',
    size: 1,
  });
  assert.equal(getItemById(20883)?.name, '小红花种子');
  assert.equal(getItemById(40883)?.name, '小红花');
});

test('活动商城明确标为种子的道具进入背包优先种子索引', () => {
  assert.equal(isSeedItem(20522), true);
  assert.equal(isSeedItem(20523), true);
  assert.equal(getItemById(20522)?.name, '金币果种子');
  assert.equal(getItemById(20523)?.name, '经验蘑菇种子');
  assert.equal(getPlantNameBySeedId(20522), '金币果');
});

test('S3 种子区分狗尾草、芦苇与四格泡泡棉花糖，元气糕不会进入种子列表', () => {
  const seeds = getBagSeedsFromItems([
    { id: 20516, count: 56 }, { id: 25995, count: 30 }, { id: 29004, count: 3 },
    { id: 1028, count: 100 }, { id: 80001, count: 2 },
  ]);
  assert.deepEqual(seeds.map(item => [item.seedId, item.name, item.count, item.plantSize, item.requiredLevel]), [
    [20516, '狗尾草种子', 56, 1, 1], [25995, '芦苇种子', 30, 1, 1], [29004, '泡泡棉花糖种子', 3, 2, 1],
  ]);
  for (const seed of seeds) assertImageExists(seed.seedId, seed.name);
  assert.equal(getItemById(1028)?.name, '萌宠元气糕');
  assert.equal(isSeedItem(1028), false);
});

test('黄金芦苇变异物品按 type 17 显示且不进入种子列表', () => {
  assert.equal(getItemById(1045995)?.name, '黄金·芦苇');
  assert.equal(isSeedItem(1045995), false);
  assert.match(getItemImageById(1045995), /1045995\.png$/);
});

test('S3 专属种子 PNG 优先于通用回退，装扮不使用跨物品顶替图', () => {
  const { getGenericFallbackItemIds } = require('../src/config/gameConfig');
  assert.deepEqual(getGenericFallbackItemIds(), []);
  for (const id of [20516, 25995, 29004, 20522, 20523]) assertImageExists(id, 'official seed image');
  for (const id of [201010, 207010, 205009, 202009, 206009, 203010, 208010, 2161, 401005]) {
    assert.match(getItemImageById(id), /^\/game-config\/seed_images_named\/\S+\.png$/);
  }
});

test('土地回包使用 seed id 时通过同一映射得到活动植物配置', () => {
  assert.equal(getPlantByIdOrSeedId(29003)?.id, 1029003);
  assert.equal(getPlantByIdOrSeedId(29003)?.seed_id, 29003);
});

test('qixi activity items resolve official static icons', () => {
  const expected = new Map([
    [1024, '/activity/qixi/qixi-feather.png'],
    [301103, '/activity/qixi/qixi-dew.png'],
  ]);

  for (const [itemId, imageUrl] of expected) {
    assert.equal(getItemImageById(itemId), imageUrl);
    assert.equal(
      fs.existsSync(path.join(__dirname, '..', '..', 'web', 'public', imageUrl)),
      true,
      `${getItemById(itemId)?.name} image file`,
    );
  }
});

test('recent bag items resolve official names and icons', () => {
  const expected = new Map([
    [1026, '鹊羽香囊'],
    [101304, '千星游记礼包'],
  ]);

  for (const [itemId, name] of expected) {
    assert.equal(getItemById(itemId)?.name, name);
    assertImageExists(itemId, `${name} image`);
  }
});

test('activity supplements preserve growth phases from the base plant config', () => {
  const baseBackedActivitySeeds = [
    21353, 20264, 21404, 20108, 21050, 21251, 21380, 20129, 20375, 20329
  ];
  for (const seedId of baseBackedActivitySeeds) {
    const plant = getPlantBySeedId(seedId);
    assert.ok(getPlantGrowPhases(plant.id).length > 0, `${plant.name} growth phases`);
  }
});

test('decoration fruits in the mutant illustrated have complete images', () => {
  assertImageExists(204003, 'golden pumpkin tower image');
  assertImageExists(204004, 'moon lotus tower image');
  assertImageExists(204005, 'golden moon lotus tower image');
  assertImageExists(204006, 'star bell tower image');
  assertImageExists(204007, 'golden star bell tower image');
});

test('current activity plants cover crop and mutant illustrated mappings', () => {
  for (const plant of activityPlants) {
    const seed = getItemById(plant.seedId);
    const fruit = getItemById(plant.fruitId);
    const mutant = getItemById(plant.mutantId);
    const plantConfig = getPlantBySeedId(plant.seedId);

    assert.equal(seed?.name, `${plant.name}种子`, `${plant.asset} seed name`);
    assert.equal(seed?.asset_name, plant.asset, `${plant.asset} seed asset`);
    assert.equal(fruit?.name, plant.name, `${plant.asset} fruit name`);
    assert.equal(fruit?.asset_name, plant.asset, `${plant.asset} fruit asset`);
    assert.equal(plantConfig?.id, plant.plantId, `${plant.asset} plant mapping`);
    assert.equal(plantConfig?.fruit?.id, plant.fruitId, `${plant.asset} fruit mapping`);
    assert.equal(mutant?.name, `黄金·${plant.name}`, `${plant.asset} mutant name`);

    assertImageExists(plant.seedId, `${plant.asset} seed image`);
    assertImageExists(plant.fruitId, `${plant.asset} fruit image`);
    assertImageExists(plant.mutantId, `${plant.asset} mutant image`);
  }
});

test('166至220级高等级常驻作物完整入库，价格、贴图与168级经验/利润排行均生效', () => {
  const highLevelSeeds = [
    [20381, 166, '鸡蛋花', 7872, 196],
    [20397, 168, '仙客来', 15744, 393],
    [20399, 170, '含笑花', 23616, 590],
    [21080, 172, '蛇床', 47232, 1180],
    [21082, 175, '夏枯草', 8320, 208],
    [21096, 178, '三角梅', 16640, 416],
    [21097, 181, '滨紫草', 24960, 624],
    [21099, 184, '松叶菊', 49920, 1248],
    [21100, 187, '香水草', 8768, 219],
    [20374, 190, '飞燕草', 17536, 438],
    [20398, 193, '金雀花', 26304, 657],
    [20457, 196, '火鹤花', 52608, 1315],
    [20107, 199, '仙人掌', 9240, 231],
    [21084, 202, '五味子', 18480, 462],
    [21111, 205, '蓝花楹', 27720, 693],
    [20117, 208, '康乃馨', 55440, 1386],
    [20119, 211, '紫罗兰', 9720, 243],
    [20173, 214, '夜来香', 19440, 486],
    [20125, 217, '太阳花', 29160, 729],
    [20189, 220, '鸡冠花', 58320, 1458],
  ];

  for (const [seedId, level, name, seedPrice, fruitPrice] of highLevelSeeds) {
    const plant = getPlantBySeedId(seedId);
    assert.ok(plant, `${name}(${seedId}) 应在 Plant.json 中存在`);
    assert.equal(plant.name, name);
    assert.equal(getSeedLevel(seedId), level);
    assert.equal(getSeedPrice(seedId), seedPrice, `${name} 种子价格`);
    assert.equal(getFruitPrice(plant.fruit.id), fruitPrice, `${name} 果实单价`);
    assertImageExists(seedId, `${name} seed image`);
  }

  // 168级下四种核心策略（经验/化肥经验/净利润/化肥净利润）都应优先选出168级仙客来而非158级旧作物
  for (const sortBy of ['exp', 'fert', 'profit', 'fert_profit']) {
    const eligible = getPlantRankings(sortBy).filter(r => r.level != null && r.level <= 168 && r.seedPrice > 0);
    assert.ok(eligible.length > 0);
    assert.equal(eligible[0].seedId, 20397, `168级 ${sortBy} 策略首选应为仙客来(20397)`);
    assert.ok(eligible[0].expPerHour > 330);
    assert.ok(eligible[0].profitPerHour > 7800);
  }
});
