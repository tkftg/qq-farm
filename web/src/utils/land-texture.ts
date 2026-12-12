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

// 现有晶体纹理只有紫晶一套。蓝晶共用其明暗和厚边，只给地面着色。
const BLUE_CRYSTAL = 'hue-rotate(-71deg) saturate(2) brightness(0.97)'

// 不支持 Canvas 2D filter 的浏览器由 LandCard 的地面层显示蓝晶。
export const canFilterLand = typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype

export function getLandTexture(land: LandVisual = {}) {
  const level = Math.min(6, Math.max(1, Number(land.level) || 1))
  const merged = Number(land.plantSize) > 1
  const locked = land.status === 'locked'
  const snow = land.isSnow || land.snow || land.snowy || String(land.weather || '').toLowerCase() === 'snow'
  const source = level === 6 ? 5 : level
  let name = land.needWater ? `land_dry${source}` : `land_valid${source}`
  if (locked)
    name = snow ? 'land_locked_snow' : 'land_locked'
  else if (merged)
    name = `land_valid${source}_2x2`
  else if (snow && level === 1)
    name += '_snow'

  return {
    level,
    url: `/game-config/land_images/${name}.png`,
    // 只有单格湿润晶地的厚边在顶部，缺水和 2×2 贴图已朝下。
    rotate: name === 'land_valid5',
    filter: !locked && level === 6 ? BLUE_CRYSTAL : '',
  }
}
