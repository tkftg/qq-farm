interface LandVisual {
  level?: number | string
  plantSize?: number | string
  status?: string
  needWater?: boolean
  isSnow?: boolean
  snow?: boolean
  snowy?: boolean
  weather?: string
}

export function getLandTexture(land: LandVisual = {}) {
  const level = Math.min(6, Math.max(1, Number(land.level) || 1))
  const merged = Number(land.plantSize) > 1
  const locked = land.status === 'locked'
  const snow = land.isSnow || land.snow || land.snowy || String(land.weather || '').toLowerCase() === 'snow'
  let name: string
  if (locked) {
    name = snow ? 'land_locked_snow' : 'land_locked'
  }
  else {
    // 只有紫晶和蓝晶有独立的 2×2 缺水贴图，其他等级沿用普通合并地。
    const dry = land.needWater && (!merged || level >= 5)
    const suffix = merged ? '_2x2' : snow && level === 1 ? '_snow' : ''
    name = `land_${dry ? 'dry' : 'valid'}${level}${suffix}`
  }

  return { level, url: `/game-config/land_images/${name}.png` }
}
