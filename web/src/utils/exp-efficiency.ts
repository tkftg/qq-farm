export interface LevelProgressLike {
  current?: number
  needed?: number
}

/** 格式化已种植作物的平均每小时经验速率 */
export function formatExpRate(expPerHour: number): string {
  const rate = Number(expPerHour)
  if (!Number.isFinite(rate) || rate <= 0)
    return '0/小时'
  if (rate < 10)
    return `${Number(rate.toFixed(1))}/小时`
  return `${Math.round(rate)}/小时`
}

/** 计算当前等级距离下一级还差的经验缺口 */
export function computeExpGap(levelProgress?: LevelProgressLike | null): number {
  const needed = Number(levelProgress?.needed) || 0
  const current = Number(levelProgress?.current) || 0
  if (needed <= 0)
    return 0
  return Math.max(0, Math.round(needed - current))
}

/** 按当前在种每小时经验与经验缺口计算预计升级时间（大于 24 小时按「X天Y小时」显示） */
export function formatUpgradeEta(
  expGap: number,
  expPerHour: number,
  hasLevelProgress = true,
): string {
  if (!hasLevelProgress)
    return ''
  if (expGap <= 0)
    return '即将升级'
  if (!Number.isFinite(expPerHour) || expPerHour <= 0)
    return ''

  const hours = expGap / expPerHour
  if (hours > 24) {
    const totalHours = Math.ceil(hours)
    const days = Math.floor(totalHours / 24)
    const remHours = totalHours % 24
    return remHours > 0 ? `约 ${days}天${remHours}小时后升级` : `约 ${days}天后升级`
  }

  if (hours >= 1) {
    const rounded = Number(hours.toFixed(1))
    return `约 ${rounded} 小时后升级`
  }

  const mins = Math.max(1, Math.ceil(hours * 60))
  return mins >= 60 ? '约 1 小时后升级' : `约 ${mins} 分钟后升级`
}
