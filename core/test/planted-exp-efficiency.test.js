const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { PlantPhase } = require('../src/config/config');
const { loadConfigs, getPlantByIdOrSeedId } = require('../src/config/gameConfig');
const { types, loadProto } = require('../src/utils/proto');
const { networkEvents } = require('../src/utils/network');
const {
  resolveLandBuffBps,
  calcLevelScaledPlantExp,
  calculateLandPlantedExp,
  calculatePlantedExpSummary,
  replaceOwnPlantedLands,
  mergeOwnPlantedLands,
  clearOwnPlantedLands,
  resetOwnPlantedLands,
  getOwnPlantedExpSummary,
} = require('../src/services/planted-exp-efficiency');

loadConfigs();

function makeGrowingLand(id, plantId, extra = {}) {
  return {
    id,
    unlocked: true,
    level: 1,
    master_land_id: 0,
    slave_land_ids: [],
    plant: {
      id: plantId,
      phases: [{ phase: PlantPhase.SEED, begin_time: 1000 }],
      ...(extra.plant || {}),
    },
    ...extra,
  };
}

function loadFrontendExpEfficiencyUtils() {
  const tsPath = path.resolve(__dirname, '../../web/src/utils/exp-efficiency.ts');
  const tsSource = fs.readFileSync(tsPath, 'utf8');
  const ts = require('../../web/node_modules/typescript');
  const { outputText } = ts.transpileModule(tsSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const wrapper = new Function('exports', 'module', outputText);
  wrapper(mod.exports, mod);
  return mod.exports;
}

test('plantpb.proto 支持 LandInfo.Buff 与 PlantInfo 经验/Buff 扩展字段编解码', async () => {
  await loadProto();
  const encoded = types.AllLandsReply.encode(types.AllLandsReply.create({
    lands: [{
      id: 1,
      unlocked: true,
      level: 6,
      buff: {
        plant_yield_bonus: 40000,
        planting_time_reduction: 2000,
        plant_exp_bonus: 3000,
        plant_mutant_bonus: 12500,
        bp_exp_bonus: 5000,
        plant_mutant_exp_bonus: 3000,
      },
      plant: {
        id: 1029011,
        exp: 6259,
        planting_player_level: 168,
        buff_effects: [
          { effect_type: 1001, value: 1500, source: 10010 },
        ],
      },
    }],
  })).finish();

  const decoded = types.AllLandsReply.decode(encoded).lands[0];
  assert.equal(Number(decoded.buff.bp_exp_bonus), 5000);
  assert.equal(Number(decoded.buff.plant_mutant_exp_bonus), 3000);
  assert.equal(Number(decoded.plant.exp), 6259);
  assert.equal(Number(decoded.plant.planting_player_level), 168);
  assert.equal(decoded.plant.buff_effects.length, 1);
  assert.equal(Number(decoded.plant.buff_effects[0].effect_type), 1001);
  assert.equal(Number(decoded.plant.buff_effects[0].value), 1500);
  assert.equal(Number(decoded.plant.buff_effects[0].source), 10010);
});

test('calculatePlantedExpSummary 对空地、未解锁与枯死土地返回 0', () => {
  assert.deepEqual(calculatePlantedExpSummary([], 0), {
    expPerHour: 0,
    plantedCount: 0,
    totalCycleExp: 0,
  });

  const lands = [
    { id: 1, unlocked: false, plant: { id: 1020002, phases: [{ phase: PlantPhase.SEED }] } },
    { id: 2, unlocked: true, plant: null },
    { id: 3, unlocked: true, plant: { id: 1020002, phases: [] } },
    { id: 4, unlocked: true, plant: { id: 1020002, phases: [{ phase: PlantPhase.DEAD }] } },
    { id: 5, unlocked: true, plant: { id: 1020002, phases: [{ phase: PlantPhase.UNKNOWN }] } },
  ];

  assert.deepEqual(calculatePlantedExpSummary(lands, 0), {
    expPerHour: 0,
    plantedCount: 0,
    totalCycleExp: 0,
  });
});

test('calculatePlantedExpSummary 在 1级地且无等级缩放上下文时按基础公式计算单季、多季与 2x2', () => {
  const lands = [
    makeGrowingLand(1, 1020002),
    makeGrowingLand(2, 1020516),
    makeGrowingLand(3, 1020050),
    makeGrowingLand(4, 1029004, { slave_land_ids: [5, 8, 9] }),
    makeGrowingLand(5, 1029004, { master_land_id: 4 }),
    makeGrowingLand(8, 1029004),
    makeGrowingLand(9, 1029004),
  ];

  const summary = calculatePlantedExpSummary(lands, 0);
  assert.equal(summary.plantedCount, 4);
  assert.equal(summary.expPerHour, 60 + 120 + 143 + 640);
  assert.equal(summary.totalCycleExp, 1 + 1440 + 429 * 2 + 7680);
});

test('Lv.168 普通川芎在蓝晶/紫晶/金土地上按等级缩放与土地加成精确计算', () => {
  const chuanxiong = getPlantByIdOrSeedId(1029011);
  assert.equal(calcLevelScaledPlantExp(chuanxiong, 168), 4817);

  const blueLand = makeGrowingLand(1, 1029011, { level: 6 });
  const purpleLand = makeGrowingLand(2, 1029011, { level: 5 });
  const goldLand = makeGrowingLand(3, 1029011, { level: 4 });

  const blueDetail = calculateLandPlantedExp(blueLand, null, 168);
  const purpleDetail = calculateLandPlantedExp(purpleLand, null, 168);
  const goldDetail = calculateLandPlantedExp(goldLand, null, 168);

  assert.equal(blueDetail.seasonExp, 6262);
  assert.equal(Number(blueDetail.expPerHour.toFixed(2)), 652.29);

  assert.equal(purpleDetail.seasonExp, 6021);
  assert.equal(Number(purpleDetail.expPerHour.toFixed(2)), 627.19);

  assert.equal(goldDetail.seasonExp, 5780);
  assert.equal(Number(goldDetail.expPerHour.toFixed(2)), 602.08);

  // 若服务端显式下发 land.buff（如含额外加成），优先采用服务端字段
  const customBuffLand = makeGrowingLand(4, 1029011, {
    level: 6,
    buff: { plant_exp_bonus: 4000, planting_time_reduction: 2500, plant_mutant_exp_bonus: 3000 },
  });
  const customDetail = calculateLandPlantedExp(customBuffLand, null, 168);
  assert.equal(customDetail.seasonExp, 4817 + Math.floor(4817 * 0.4));
  assert.equal(customDetail.seasonGrowSec, 43200 * 0.75);
});

test('黄金变异忽略等级与普通土地经验加成，且支持 buff_effects 与成熟态下发经验', () => {
  // 黄金·川芎（mutant_config_ids: [5]）在 Lv.168 蓝晶地：
  // ignore_level_bonus=true => e=1440；ignore_land_bonus=true => w=0；时间仍按蓝晶地 -20% (9.6h)
  const goldenLand = makeGrowingLand(1, 1029011, {
    level: 6,
    plant: {
      id: 1029011,
      phases: [{ phase: PlantPhase.SEED, begin_time: 1000 }],
      mutant_config_ids: [5],
    },
  });
  const goldenDetail = calculateLandPlantedExp(goldenLand, null, 168);
  assert.equal(goldenDetail.seasonExp, 1440);
  assert.equal(goldenDetail.expPerHour, 150);

  // 叠加作物 buff_effects (effect_type=1001, +25%) => 1440 * 1.25 = 1800
  const goldenWithBuff = makeGrowingLand(2, 1029011, {
    level: 6,
    plant: {
      id: 1029011,
      phases: [{ phase: PlantPhase.SEED, begin_time: 1000 }],
      mutant_config_ids: [5],
      buff_effects: [{ effect_type: 1001, value: 2500, source: 1 }],
    },
  });
  assert.equal(calculateLandPlantedExp(goldenWithBuff, null, 168).seasonExp, 1800);

  // 成熟态且服务端下发 plant.exp 时，优先读取服务端下发经验
  const matureLand = makeGrowingLand(3, 1029011, {
    level: 6,
    plant: {
      id: 1029011,
      phases: [{ phase: PlantPhase.MATURE, phase_id: 19, begin_time: 1000 }],
      exp: 7500,
    },
  });
  const matureDetail = calculateLandPlantedExp(matureLand, null, 168);
  assert.equal(matureDetail.isMature, true);
  assert.equal(matureDetail.seasonExp, 7500);
});

test('2x2 合种大作物在跨等级地块上按四方福地均值或主地 buff 计算并跳过从属地', () => {
  // 泡泡棉花糖 1029004: exp=7680, exp_root=1.6, exp_alter=4531.2, grow=43200s
  // 覆盖 蓝晶(6, 2500) + 紫晶(5, 2500) + 紫晶(5, 2500) + 金(4, 2000) => 均值 plantExpBonus = 2375, timeRed = 2000
  const lands = [
    makeGrowingLand(1, 1029004, { level: 6, slave_land_ids: [2, 5, 6] }),
    makeGrowingLand(2, 1029004, { level: 5, master_land_id: 1 }),
    makeGrowingLand(5, 1029004, { level: 5, master_land_id: 1 }),
    makeGrowingLand(6, 1029004, { level: 4, master_land_id: 1 }),
  ];
  const landMap = new Map(lands.map(l => [l.id, l]));
  const buff = resolveLandBuffBps(lands[0], landMap);
  assert.equal(buff.plantExpBonus, 2375);
  assert.equal(buff.plantingTimeReduction, 2000);

  const summary = calculatePlantedExpSummary(lands, 168);
  assert.equal(summary.plantedCount, 1);

  const scaled = calcLevelScaledPlantExp(getPlantByIdOrSeedId(1029004), 168);
  const expectedExp = scaled + Math.floor(scaled * 0.2375);
  assert.equal(summary.totalCycleExp, expectedExp);
});

test('动态缓存随种植、换茬重种、铲除和等级变化实时更新，并按变化去重触发事件', () => {
  resetOwnPlantedLands();
  const events = [];
  const onChanged = (payload) => events.push(payload);
  networkEvents.on('plantedExpChanged', onChanged);

  try {
    const emptyRes = replaceOwnPlantedLands([
      { id: 1, unlocked: true, level: 1, plant: null },
      { id: 2, unlocked: true, level: 1, plant: null },
    ]);
    assert.deepEqual(emptyRes, { expPerHour: 0, plantedCount: 0, totalCycleExp: 0 });
    assert.equal(events.length, 0);

    const s1 = mergeOwnPlantedLands([
      { id: 1, unlocked: false, level: 1, plant: { id: 1020002, phases: [{ phase: PlantPhase.SEED }] } },
      { id: 2, unlocked: false, level: 1, plant: { id: 1020002, phases: [{ phase: PlantPhase.SEED }] } },
    ]);
    assert.deepEqual(s1, { expPerHour: 120, plantedCount: 2, totalCycleExp: 2 });
    assert.equal(events.length, 1);

    mergeOwnPlantedLands([
      { id: 1, unlocked: true, level: 1, plant: { id: 1020002, phases: [{ phase: PlantPhase.GERMINATION }] } },
    ]);
    assert.equal(events.length, 1);

    const s2 = mergeOwnPlantedLands([
      { id: 1, unlocked: true, level: 1, plant: { id: 1020516, phases: [{ phase: PlantPhase.SEED }] } },
    ]);
    assert.deepEqual(s2, { expPerHour: 180, plantedCount: 2, totalCycleExp: 1441 });
    assert.equal(events.length, 2);

    // 玩家等级提升后，调用 getOwnPlantedExpSummary(level) 自动按新等级重算
    const atLv168 = getOwnPlantedExpSummary(168);
    assert.ok(atLv168.expPerHour > 180);

    clearOwnPlantedLands([1]);
    clearOwnPlantedLands([2]);
    assert.deepEqual(getOwnPlantedExpSummary(168), { expPerHour: 0, plantedCount: 0, totalCycleExp: 0 });
  } finally {
    networkEvents.off('plantedExpChanged', onChanged);
    resetOwnPlantedLands();
  }
});

test('2x2 合种作物主地被铲除或重新种植时清除从属关联并实时重算', () => {
  resetOwnPlantedLands();
  try {
    replaceOwnPlantedLands([
      makeGrowingLand(1, 1029004, { slave_land_ids: [2, 5, 6] }),
      makeGrowingLand(2, 1029004, { master_land_id: 1 }),
      makeGrowingLand(5, 1029004, { master_land_id: 1 }),
      makeGrowingLand(6, 1029004, { master_land_id: 1 }),
    ]);
    assert.equal(getOwnPlantedExpSummary(0).expPerHour, 640);
    assert.equal(getOwnPlantedExpSummary(0).plantedCount, 1);

    clearOwnPlantedLands([1]);
    assert.deepEqual(getOwnPlantedExpSummary(0), {
      expPerHour: 0,
      plantedCount: 0,
      totalCycleExp: 0,
    });
  } finally {
    resetOwnPlantedLands();
  }
});

test('前端 exp-efficiency 工具函数覆盖速率、经验缺口与大于24小时天+小时显示', () => {
  const { formatExpRate, computeExpGap, formatUpgradeEta } = loadFrontendExpEfficiencyUtils();

  assert.equal(formatExpRate(0), '0/小时');
  assert.equal(formatExpRate(-10), '0/小时');
  assert.equal(formatExpRate(2.34), '2.3/小时');
  assert.equal(formatExpRate(120.4), '120/小时');
  assert.equal(formatExpRate(2879.6), '2880/小时');

  assert.equal(computeExpGap({ current: 1181046, needed: 1919200 }), 738154);
  assert.equal(computeExpGap({ current: 200, needed: 100 }), 0);
  assert.equal(computeExpGap(null), 0);

  assert.equal(formatUpgradeEta(1000, 100, false), '');
  assert.equal(formatUpgradeEta(0, 100, true), '即将升级');
  assert.equal(formatUpgradeEta(1000, 0, true), '');
  assert.equal(formatUpgradeEta(30, 60, true), '约 30 分钟后升级');
  assert.equal(formatUpgradeEta(500, 100, true), '约 5 小时后升级');
  assert.equal(formatUpgradeEta(2400, 100, true), '约 24 小时后升级');
  assert.equal(formatUpgradeEta(2401, 100, true), '约 1天1小时后升级');
  assert.equal(formatUpgradeEta(4800, 100, true), '约 2天后升级');
  assert.equal(formatUpgradeEta(738154, 2880, true), '约 10天17小时后升级');
});
