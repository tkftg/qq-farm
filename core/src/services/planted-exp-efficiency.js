const { PlantPhase } = require('../config/config');
const gameConfig = require('../config/gameConfig');
const { toNum } = require('../utils/utils');
const { getUserState, networkEvents } = require('../utils/network');

const SECONDS_PER_HOUR = 3600;
const MATURE_PHASE_RECORD_ID = 19;
const BUFF_EFFECT_EXP_BONUS = 1001;

/** 单格土地等级默认 Buff 表（万分比，10000 = 100%） */
const SINGLE_LAND_LEVEL_BUFF = {
  1: { plantExpBonus: 0, plantingTimeReduction: 0, plantMutantExpBonus: 0 },
  2: { plantExpBonus: 0, plantingTimeReduction: 0, plantMutantExpBonus: 0 },
  3: { plantExpBonus: 0, plantingTimeReduction: 1000, plantMutantExpBonus: 0 },
  4: { plantExpBonus: 2000, plantingTimeReduction: 2000, plantMutantExpBonus: 0 },
  5: { plantExpBonus: 2500, plantingTimeReduction: 2000, plantMutantExpBonus: 2500 },
  6: { plantExpBonus: 3000, plantingTimeReduction: 2000, plantMutantExpBonus: 3000 },
};

/** 2×2 四方福地兜底 Buff 表（对应官方 Level.json 10001~10006，万分比） */
const FOUR_CELL_LAND_LEVEL_BUFF = {
  1: { plantExpBonus: 0, plantingTimeReduction: 0, plantMutantExpBonus: 0 },
  2: { plantExpBonus: 0, plantingTimeReduction: 0, plantMutantExpBonus: 0 },
  3: { plantExpBonus: 0, plantingTimeReduction: 1000, plantMutantExpBonus: 0 },
  4: { plantExpBonus: 2000, plantingTimeReduction: 2000, plantMutantExpBonus: 0 },
  5: { plantExpBonus: 2500, plantingTimeReduction: 2000, plantMutantExpBonus: 2500 },
  6: { plantExpBonus: 2500, plantingTimeReduction: 2000, plantMutantExpBonus: 3000 },
};

/** 自家土地内存快照：landId -> LandInfo */
const ownLandsMap = new Map();

let lastPlayerLevel = 0;
let lastSummary = {
  expPerHour: 0,
  plantedCount: 0,
  totalCycleExp: 0,
};

function getSlaveLandIds(land) {
  const slaveIds = Array.isArray(land && land.slave_land_ids) ? land.slave_land_ids : [];
  return [...new Set(slaveIds.map(id => toNum(id)).filter(Boolean))];
}

function hasPlantData(land) {
  const plant = land && land.plant;
  return !!(plant && Array.isArray(plant.phases) && plant.phases.length > 0);
}

function isOccupiedSlaveLand(land, landMap) {
  const landId = toNum(land && land.id);
  const masterId = toNum(land && land.master_land_id);
  if (masterId && masterId !== landId) {
    const masterLand = landMap.get(masterId);
    if (masterLand && hasPlantData(masterLand)) {
      const slaveIds = getSlaveLandIds(masterLand);
      if (slaveIds.length === 0 || slaveIds.includes(landId)) return true;
    }
  }

  for (const candidate of landMap.values()) {
    const candidateId = toNum(candidate && candidate.id);
    if (!candidateId || candidateId === landId || !hasPlantData(candidate)) continue;
    if (getSlaveLandIds(candidate).includes(landId)) return true;
  }

  return false;
}

/**
 * 解析土地最终生效 Buff（万分比）
 * - 优先使用服务端下发的 land.buff（当存在非零字段或土地等级 <= 2 时）
 * - 若 land.buff 缺失或高阶土地全 0，则按单格 / 2×2 四方福地官方等级表兜底（2×2 按覆盖地块均值）
 */
function resolveLandBuffBps(land, landMap = null) {
  const rawBuff = land && land.buff && typeof land.buff === 'object' ? land.buff : null;
  const buffExp = rawBuff ? toNum(rawBuff.plant_exp_bonus) : 0;
  const buffTimeRed = rawBuff ? toNum(rawBuff.planting_time_reduction) : 0;
  const buffMutantExp = rawBuff ? toNum(rawBuff.plant_mutant_exp_bonus) : 0;
  const landLevel = Math.max(1, toNum(land && land.level) || 1);

  if (rawBuff && (buffExp > 0 || buffTimeRed > 0 || buffMutantExp > 0 || landLevel <= 2)) {
    return {
      plantExpBonus: buffExp,
      plantingTimeReduction: buffTimeRed,
      plantMutantExpBonus: buffMutantExp,
    };
  }

  const slaveIds = getSlaveLandIds(land);
  if (slaveIds.length > 0) {
    const cells = [land];
    const seen = new Set([toNum(land && land.id)]);
    for (const sid of slaveIds) {
      if (seen.has(sid)) continue;
      seen.add(sid);
      const slave = landMap && typeof landMap.get === 'function' ? landMap.get(sid) : null;
      if (slave) cells.push(slave);
    }

    let expSum = 0;
    let timeRedSum = 0;
    let mutantExpSum = 0;
    for (const cell of cells) {
      const lv = Math.max(1, Math.min(6, toNum(cell && cell.level) || landLevel));
      const row = FOUR_CELL_LAND_LEVEL_BUFF[lv] || FOUR_CELL_LAND_LEVEL_BUFF[1];
      expSum += row.plantExpBonus;
      timeRedSum += row.plantingTimeReduction;
      mutantExpSum += row.plantMutantExpBonus;
    }
    const count = cells.length || 1;
    return {
      plantExpBonus: Math.round(expSum / count),
      plantingTimeReduction: Math.round(timeRedSum / count),
      plantMutantExpBonus: Math.round(mutantExpSum / count),
    };
  }

  const clampedLevel = Math.max(1, Math.min(6, landLevel));
  const row = SINGLE_LAND_LEVEL_BUFF[clampedLevel] || SINGLE_LAND_LEVEL_BUFF[1];
  return { ...row };
}

/**
 * 计算按玩家等级缩放后的单季作物基础经验（对齐官方 wx92 G[33137]）
 */
function calcLevelScaledPlantExp(plantConfig, playerLevel = 0) {
  const baseExp = Number(plantConfig && plantConfig.exp) || 0;
  const expRoot = Number(plantConfig && plantConfig.exp_root) || 0;
  const expAlter = Number(plantConfig && plantConfig.exp_alter) || 0;
  const lv = Number(playerLevel) || 0;
  if (expRoot === 0 || lv <= 0) return baseExp;

  if (lv <= 100) {
    return Math.round((baseExp / 100) * Math.pow(lv / 4, expRoot) + expAlter);
  }
  return Math.round((baseExp / 100) * Math.pow(25 + (lv - 100) / 8, expRoot) + expAlter);
}

function getSafeUserLevel() {
  try {
    return typeof getUserState === 'function' ? toNum(getUserState()?.level) : 0;
  } catch {
    return 0;
  }
}

function getSafePlantConfig(rawPlantId) {
  if (typeof gameConfig.getPlantByIdOrSeedId === 'function') {
    return gameConfig.getPlantByIdOrSeedId(rawPlantId) || null;
  }
  if (typeof gameConfig.getPlantById === 'function') {
    return gameConfig.getPlantById(rawPlantId) || null;
  }
  return null;
}

function getSafeMutantEffects(mutantIds) {
  if (!Array.isArray(mutantIds) || mutantIds.length === 0) return [];
  if (typeof gameConfig.getMutantEffectsByIds !== 'function') return [];
  return gameConfig.getMutantEffectsByIds(mutantIds) || [];
}

function parseIgnoredBuffTypes(mutantEffects) {
  const ignored = new Set();
  for (const effect of Array.isArray(mutantEffects) ? mutantEffects : []) {
    const raw = effect && effect.ignore_buff_bonus;
    if (!raw) continue;
    for (const part of String(raw).split(';')) {
      const typeId = toNum(part.split(':')[0]);
      if (typeId > 0) ignored.add(typeId);
    }
  }
  return ignored;
}

/**
 * 计算单块已种植主土地的实时经验与效率明细（对齐官方 wx92 [30219]）
 */
function calculateLandPlantedExp(land, landMap = null, fallbackPlayerLevel = 0) {
  if (!land || !land.unlocked) return null;
  if (landMap && isOccupiedSlaveLand(land, landMap)) return null;
  if (!hasPlantData(land)) return null;

  const plant = land.plant;
  const phaseObj = plant.phases[0] || {};
  const firstPhase = toNum(phaseObj.phase);
  const phaseRecordId = toNum(phaseObj.phase_id);
  if (firstPhase === PlantPhase.DEAD || firstPhase === PlantPhase.UNKNOWN) return null;

  const isMature = firstPhase === PlantPhase.MATURE
    || firstPhase === MATURE_PHASE_RECORD_ID
    || phaseRecordId === MATURE_PHASE_RECORD_ID;

  const rawPlantId = toNum(plant.id);
  const plantConfig = getSafePlantConfig(rawPlantId);
  const plantId = toNum(plantConfig && plantConfig.id) || rawPlantId;
  const landBuff = resolveLandBuffBps(land, landMap);

  let seasonExp = 0;
  if (isMature && toNum(plant.exp) > 0) {
    seasonExp = toNum(plant.exp);
  } else {
    const playerLevel = toNum(plant.planting_player_level)
      || toNum(fallbackPlayerLevel)
      || getSafeUserLevel()
      || 0;
    const mutantIds = Array.isArray(plant.mutant_config_ids)
      ? plant.mutant_config_ids.map(id => toNum(id)).filter(Boolean)
      : [];
    const mutantEffects = getSafeMutantEffects(mutantIds);
    const ignoreLevelBonus = mutantEffects.some(m => m && m.ignore_level_bonus === true);
    const ignoreLandBonus = mutantEffects.some(m => m && m.ignore_land_bonus === true);
    const ignoredBuffTypes = parseIgnoredBuffTypes(mutantEffects);

    let e = ignoreLevelBonus
      ? Math.trunc(Number(plantConfig && plantConfig.exp) || 0)
      : calcLevelScaledPlantExp(plantConfig, playerLevel);

    const w = ignoreLandBonus ? 0 : (landBuff.plantExpBonus / 10000);
    e = Math.max(0, Math.round(e + Math.floor(e * w)));

    let buffExpBps = 0;
    const buffEffects = Array.isArray(plant.buff_effects) ? plant.buff_effects : [];
    for (const effect of buffEffects) {
      const effectType = toNum(effect && effect.effect_type);
      if (!effectType || ignoredBuffTypes.has(effectType)) continue;
      if (effectType === BUFF_EFFECT_EXP_BONUS) {
        buffExpBps += toNum(effect && effect.value);
      }
    }

    seasonExp = Math.round(e * (1 + buffExpBps / 10000));
  }

  const baseGrowSec = (typeof gameConfig.getPlantGrowTime === 'function' ? gameConfig.getPlantGrowTime(plantId) : 0)
    || toNum(plant.grow_sec)
    || 0;
  const timeRedBps = Math.min(9000, Math.max(0, toNum(landBuff.plantingTimeReduction)));
  const seasonGrowSec = baseGrowSec > 0 ? baseGrowSec * (1 - timeRedBps / 10000) : 0;
  const seasons = Math.max(1, Number(plantConfig && plantConfig.seasons) || 1);
  const cycleExp = seasonExp * seasons;
  const cycleGrowSec = seasons > 1
    ? seasonGrowSec * (1 + (seasons - 1) * 0.5)
    : seasonGrowSec;
  const expPerHour = (seasonExp > 0 && cycleGrowSec > 0)
    ? (cycleExp / cycleGrowSec) * SECONDS_PER_HOUR
    : 0;

  return {
    seasonExp,
    cycleExp,
    seasonGrowSec,
    cycleGrowSec,
    expPerHour,
    landBuff,
    isMature,
  };
}

/**
 * 计算已种植农作物的经验效率汇总
 * - 仅统计已解锁、非从属占用、存活中（非空地/非枯死）的在种作物
 * @param {Array} lands - 土地列表
 * @param {number} fallbackPlayerLevel - 兜底玩家等级
 * @returns {{ expPerHour: number, plantedCount: number, totalCycleExp: number }}
 */
function calculatePlantedExpSummary(lands, fallbackPlayerLevel = 0) {
  const list = Array.isArray(lands) ? lands : [];
  if (list.length === 0) {
    return { expPerHour: 0, plantedCount: 0, totalCycleExp: 0 };
  }

  const landMap = new Map();
  for (const land of list) {
    const landId = toNum(land && land.id);
    if (landId > 0) landMap.set(landId, land);
  }

  const resolvedLevel = toNum(fallbackPlayerLevel) || getSafeUserLevel() || 0;
  let expPerHourSum = 0;
  let plantedCount = 0;
  let totalCycleExp = 0;

  for (const land of landMap.values()) {
    const detail = calculateLandPlantedExp(land, landMap, resolvedLevel);
    if (!detail) continue;
    plantedCount += 1;
    expPerHourSum += detail.expPerHour;
    totalCycleExp += detail.cycleExp;
  }

  return {
    expPerHour: Number(expPerHourSum.toFixed(2)),
    plantedCount,
    totalCycleExp,
  };
}

function recomputeAndNotify(fallbackPlayerLevel = 0) {
  const resolvedLevel = toNum(fallbackPlayerLevel) || getSafeUserLevel() || 0;
  lastPlayerLevel = resolvedLevel;
  const next = calculatePlantedExpSummary([...ownLandsMap.values()], resolvedLevel);
  const changed = next.expPerHour !== lastSummary.expPerHour
    || next.plantedCount !== lastSummary.plantedCount
    || next.totalCycleExp !== lastSummary.totalCycleExp;
  lastSummary = next;
  if (changed) {
    networkEvents.emit('plantedExpChanged', { ...lastSummary });
  }
  return { ...lastSummary };
}

/** 用完整土地快照替换自家在种缓存并重算 */
function replaceOwnPlantedLands(lands) {
  ownLandsMap.clear();
  for (const land of Array.isArray(lands) ? lands : []) {
    const landId = toNum(land && land.id);
    if (landId > 0) {
      ownLandsMap.set(landId, land);
    }
  }
  return recomputeAndNotify();
}

/** 增量合并自家土地变化（种植、收获、服务端 LandsNotify）并重算 */
function mergeOwnPlantedLands(lands) {
  const list = Array.isArray(lands) ? lands : [];
  if (list.length === 0) return { ...lastSummary };

  for (const land of list) {
    const landId = toNum(land && land.id);
    if (!landId) continue;

    const prevLand = ownLandsMap.get(landId);
    // 增量协议可能省略未变化的 unlocked 字段：已解锁地块不会回退为未解锁
    const unlocked = land.unlocked === true || Boolean(prevLand && prevLand.unlocked);
    const mergedLand = {
      ...land,
      id: landId,
      unlocked,
    };

    const prevSlaveSet = new Set(getSlaveLandIds(prevLand));
    const nextSlaveSet = new Set(getSlaveLandIds(mergedLand));
    for (const [otherId, otherLand] of ownLandsMap.entries()) {
      if (otherId === landId) continue;
      const wasSlave = toNum(otherLand && otherLand.master_land_id) === landId || prevSlaveSet.has(otherId);
      if (wasSlave && !nextSlaveSet.has(otherId)) {
        ownLandsMap.set(otherId, {
          ...otherLand,
          master_land_id: 0,
          slave_land_ids: [],
          plant: null,
        });
      }
    }

    ownLandsMap.set(landId, mergedLand);
  }

  return recomputeAndNotify();
}

/** 铲除指定地块后清理缓存并重算 */
function clearOwnPlantedLands(landIds) {
  const targets = new Set(
    (Array.isArray(landIds) ? landIds : [landIds])
      .map(id => toNum(id))
      .filter(Boolean)
  );
  if (targets.size === 0) return { ...lastSummary };

  const allCleared = new Set(targets);
  for (const landId of targets) {
    const prevLand = ownLandsMap.get(landId);
    for (const slaveId of getSlaveLandIds(prevLand)) {
      allCleared.add(slaveId);
    }
  }
  for (const [otherId, otherLand] of ownLandsMap.entries()) {
    const masterId = toNum(otherLand && otherLand.master_land_id);
    if (masterId && targets.has(masterId)) {
      allCleared.add(otherId);
    }
  }

  for (const landId of allCleared) {
    const prevLand = ownLandsMap.get(landId);
    if (prevLand) {
      ownLandsMap.set(landId, {
        ...prevLand,
        plant: null,
        slave_land_ids: [],
        master_land_id: 0,
      });
    }
  }

  return recomputeAndNotify();
}

/** 重置自家在种经验缓存（启动/停止清理） */
function resetOwnPlantedLands() {
  ownLandsMap.clear();
  lastPlayerLevel = 0;
  const changed = lastSummary.expPerHour !== 0
    || lastSummary.plantedCount !== 0
    || lastSummary.totalCycleExp !== 0;
  lastSummary = {
    expPerHour: 0,
    plantedCount: 0,
    totalCycleExp: 0,
  };
  if (changed) {
    networkEvents.emit('plantedExpChanged', { ...lastSummary });
  }
  return { ...lastSummary };
}

/** 获取当前已种植作物经验效率汇总（若玩家等级变更则自动重算） */
function getOwnPlantedExpSummary(fallbackPlayerLevel = 0) {
  const effectiveLevel = toNum(fallbackPlayerLevel) || getSafeUserLevel() || 0;
  if (ownLandsMap.size > 0 && effectiveLevel !== lastPlayerLevel) {
    return recomputeAndNotify(effectiveLevel);
  }
  return { ...lastSummary };
}

/** 只读获取当前缓存的自家地块列表（供活动体检复用，零额外请求） */
function getOwnPlantedLandsSnapshot() {
  return Array.from(ownLandsMap.values());
}

module.exports = {
  resolveLandBuffBps,
  calcLevelScaledPlantExp,
  calculateLandPlantedExp,
  calculatePlantedExpSummary,
  replaceOwnPlantedLands,
  mergeOwnPlantedLands,
  clearOwnPlantedLands,
  resetOwnPlantedLands,
  getOwnPlantedExpSummary,
  getOwnPlantedLandsSnapshot,
};
