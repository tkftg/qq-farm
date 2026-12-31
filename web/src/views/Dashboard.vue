<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import api from '@/api'
import FarmLandscape from '@/components/FarmLandscape.vue'
import AccountModal from '@/components/AccountModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { useAccountStore } from '@/stores/account'
import { useBagStore } from '@/stores/bag'
import { usePastureStore } from '@/stores/pasture'
import { useRestaurantStore } from '@/stores/restaurant'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { computeExpGap, formatExpRate, formatUpgradeEta } from '@/utils/exp-efficiency'
import { formatCouponAmount, formatGoldAmount, formatGoldBeanAmount } from '@/utils/number-format'

const statusStore = useStatusStore()
const accountStore = useAccountStore()
const bagStore = useBagStore()
const pastureStore = usePastureStore()
const restaurantStore = useRestaurantStore()
const toastStore = useToastStore()

const {
  status,
  logs: statusLogs,
  accountLogs: statusAccountLogs,
  realtimeConnected,
  currentStatusReady,
} = storeToRefs(statusStore)
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const reloginBusy = ref(false)
const showReloginModal = ref(false)
const toast = useToastStore()

// UI 操作代次：新扫码取代进行中的直接重登反馈（账号锁/后台代次各自独立处理）
let loginFlowSeq = 0

async function reloginFromHome() {
  const account = accountStore.currentAccount
  if (!account || reloginBusy.value)
    return
  reloginBusy.value = true
  const flow = loginFlowSeq
  const requestedAccountId = account.id
  try {
    // 先试直接登录（refreshtoken 刷凭据，无需扫码）；失败自动弹扫码。
    // await 期间用户可能已切换账号或已主动重新扫码：迟到结果既不能给
    // 别的账号弹扫码、不能误提示旧成功，也不能重新弹已被扫码取代的 QR。
    const result = await accountStore.reloginAccount(account.id)
    const superseded = loginFlowSeq !== flow
      || accountStore.currentAccount?.id !== requestedAccountId
    if (superseded)
      return
    if (result.ok) {
      toast.success('直接登录成功（免扫码）')
      return
    }
    showReloginModal.value = true
  }
  catch {
    if (loginFlowSeq === flow && accountStore.currentAccount?.id === requestedAccountId)
      showReloginModal.value = true
  }
  finally {
    if (loginFlowSeq === flow)
      reloginBusy.value = false
  }
}

// 显式重新扫码授权：不尝试旧凭据，直接为当前账号打开微信扫码（在线也可用）。
// 取代进行中的直接重登：其迟到成功/失败都被忽略，旧 finally 不再动 busy。
function rescanFromHome() {
  const account = accountStore.currentAccount
  if (!account || account.platform !== 'wx')
    return
  loginFlowSeq += 1
  reloginBusy.value = false
  showReloginModal.value = true
}

// 凭据已被系统判定失效的微信账号：跳转自助重扫页（可把二维码推送到手机）。
const currentAccountNeedsRescan = computed(() =>
  !!(currentAccount.value as (typeof currentAccount.value & { needsWxRescan?: boolean }) | null)?.needsWxRescan)

function openWxLoginHelp() {
  const account = accountStore.currentAccount
  if (!account || account.platform !== 'wx')
    return
  window.location.href = `/wx-login-help?accountId=${encodeURIComponent(String(account.id))}`
}

// 扫码保存成功：刷新账号列表；仅当保存的就是当前账号时清它的旧状态
// 显示缓存并等待新状态（打开 QR 或保存失败都不清，保留旧正常显示）
async function onAccountSaved(savedAccountId?: string) {
  showReloginModal.value = false
  const savedId = savedAccountId == null ? '' : String(savedAccountId)
  const isCurrentAccountSaved = !!savedId && savedId === String(accountStore.currentAccount?.id ?? '')
  // 先清当前账号旧状态再刷新列表：授权已保存落盘，列表刷新失败也不得把
  // 已保存当失败回滚显示（不重开 QR、不清别的账号）
  if (isCurrentAccountSaved)
    statusStore.clearAccountScopedData()
  try {
    await accountStore.fetchAccounts()
  }
  catch { /* 账号列表刷新失败有界处理：缓存已清，等 realtime / 下次轮询补齐 */ }
  if (isCurrentAccountSaved)
    await refresh()
}
const { dashboardItems, allItems: bagAllItems } = storeToRefs(bagStore)

const logContainer = ref<HTMLElement | null>(null)
const autoScroll = ref(true)
const lastBagFetchAt = ref(0)
const clearingLogs = ref(false)

const filter = reactive({
  module: '',
  event: '',
  keyword: '',
  isWarn: '',
})

const hasActiveLogFilter = computed(() =>
  !!(filter.module || filter.event || filter.keyword || filter.isWarn),
)
const currentAccountDisconnected = computed(() =>
  currentStatusReady.value && !status.value?.connection?.connected,
)

const allLogs = computed(() => {
  const sLogs = statusLogs.value || []
  const aLogs = (statusAccountLogs.value || []).map((log: any) => ({
    ts: new Date(log.time).getTime(),
    time: log.time,
    tag: log.action === 'Error' ? '错误' : '系统',
    msg: log.reason ? `${log.msg} (${log.reason})` : log.msg,
    isAccountLog: true,
  }))

  // 新日志在上、旧日志在下
  return [...sLogs, ...aLogs]
    .sort((a: any, b: any) => b.ts - a.ts)
})

const modules = [
  { label: '全部模块', value: '' },
  { label: '农场', value: 'farm' },
  { label: '牧场', value: 'pasture' },
  { label: '餐厅', value: 'restaurant' },
  { label: '宠物旅行', value: 'pet_travel' },
  { label: '好友', value: 'friend' },
  { label: '仓库', value: 'warehouse' },
  { label: '任务', value: 'task' },
  { label: '活动', value: 'activity' },
  { label: '系统', value: 'system' },
]

// value 必须与后端日志 meta.event 一致；同一动作在不同代码路径有中英文两种事件名，
// 用逗号合并（后端按逗号拆分做 OR 匹配）
const events = [
  { label: '全部事件', value: '' },
  { label: '偷好友菜', value: '偷好友菜' },
  { label: '化肥趋势触发', value: '化肥趋势触发' },
  { label: '化肥盯梢冷却', value: '化肥盯梢冷却' },
  { label: '重点预布控', value: '重点预布控' },
  { label: '重点监控生效', value: '重点监控' },
  { label: '重点低频观察', value: '重点低频观察窗口,重点盯梢窗口' },
  { label: '照顾好友', value: '照顾好友' },
  { label: '帮助好友', value: '帮助好友' },
  { label: '进入农场', value: '进入农场' },
  { label: '好友巡查', value: '好友巡查循环' },
  { label: '偷菜巡查', value: '偷菜巡查' },
  { label: '农场巡查', value: '农场循环' },
  { label: '土地提醒', value: '土地推送通知' },
  { label: '收获作物', value: '收获作物' },
  { label: '清理枯枝', value: '铲除植物' },
  { label: '种植种子', value: '种植种子' },
  { label: '选择种子', value: '选择种子' },
  { label: '施加化肥', value: '施肥,fertilize' },
  { label: '催熟', value: '催熟' },
  { label: '购买种子', value: '购买种子' },
  { label: '购买化肥', value: '购买化肥,fertilizer_buy' },
  { label: '开启礼盒', value: '开启化肥礼包,fertilizer_gift_open' },
  { label: '升级土地', value: '升级土地' },
  { label: '解锁土地', value: '解锁土地' },
  { label: '获取任务', value: '扫描任务' },
  { label: '完成任务', value: '领取任务,task_claim' },
  { label: '免费礼包', value: 'mall_free_gifts' },
  { label: '分享奖励', value: 'daily_share' },
  { label: '会员礼包', value: 'vip_daily_gift' },
  { label: '月卡礼包', value: 'month_card_gift' },
  { label: '邮箱领取', value: 'email_rewards' },
  { label: '图鉴奖励', value: '图鉴奖励' },
  { label: '同气礼包', value: '同气连枝礼包' },
  { label: '收获后出售', value: '收获后出售' },
  { label: '偷菜后出售', value: '偷菜后出售' },
  { label: '出售成功', value: 'sell_success,sell_done' },
]

const logLevels = [
  { label: '全部级别', value: '' },
  { label: '普通', value: 'info' },
  { label: '警告', value: 'warn' },
]

const eventLabelMap: Record<string, string> = Object.fromEntries(
  events
    .filter(event => event.value)
    .flatMap(event => event.value.split(',').map(v => [v.trim(), event.label])),
)

const displayName = computed(() => {
  const account = accountStore.currentAccount
  const gameName = status.value?.status?.name

  if (gameName) {
    if (account?.name)
      return `${gameName} (${account.name})`
    return gameName
  }

  if (currentAccountDisconnected.value) {
    if (account) {
      if (account.name && account.nick)
        return `${account.nick} (${account.name})`
      return account.name || account.nick || '未登录'
    }
    return '未登录'
  }

  if (account) {
    if (account.name && account.nick)
      return `${account.nick} (${account.name})`
    return account.name || account.nick || '未命名'
  }

  return '未命名'
})

const plantedExpPerHour = computed(() => Number(status.value?.plantedExpPerHour) || 0)
const plantedCropCount = computed(() => Math.max(0, Number(status.value?.plantedCropCount) || 0))
const hasLevelProgress = computed(() => Number(status.value?.levelProgress?.needed || 0) > 0)
const expGap = computed(() => computeExpGap(status.value?.levelProgress))
const expGapText = computed(() => expGap.value.toLocaleString('en-US'))

const ranchLevel = computed(() => Number(status.value?.status?.ranchLevel) || 0)
const ranchExp = computed(() => Number(status.value?.status?.ranchExp) || 0)
const ranchLevelProgress = computed(() => status.value?.ranchLevelProgress || null)
const hasRanchLevelProgress = computed(() => Number(ranchLevelProgress.value?.needed || 0) > 0)
const ranchExpGapText = computed(() => computeExpGap(ranchLevelProgress.value).toLocaleString('en-US'))

const expRate = computed(() => formatExpRate(plantedExpPerHour.value))

const timeToLevel = computed(() => formatUpgradeEta(
  expGap.value,
  plantedExpPerHour.value,
  hasLevelProgress.value,
))

const fertilizerNormal = computed(() => dashboardItems.value.find((item: any) => Number(item.id) === 1011))
const fertilizerOrganic = computed(() => dashboardItems.value.find((item: any) => Number(item.id) === 1012))
const collectionNormal = computed(() => dashboardItems.value.find((item: any) => Number(item.id) === 3001))
const collectionRare = computed(() => dashboardItems.value.find((item: any) => Number(item.id) === 3002))

// ── 牧场概览 ──
const {
  summary: pastureSummary,
  taskSummary: pastureTaskSummary,
} = storeToRefs(pastureStore)

const pastureCards = computed(() => {
  const s = pastureSummary.value
  return [
    { key: 'animals', label: '栏位', value: `${s.animals}/${s.capacity}`, icon: 'i-carbon-home', iconTone: 'text-[var(--accent-ink)]', valueTone: 'text-[var(--theme-text)]' },
    { key: 'harvestable', label: '可收获', value: String(s.harvestable), icon: 'i-carbon-crop-growth', iconTone: s.harvestable > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--muted-text)]', valueTone: s.harvestable > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--theme-text)]' },
    { key: 'feed', label: '待投喂', value: String(s.needFeed), icon: 'i-carbon-wheat', iconTone: s.needFeed > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-[var(--muted-text)]', valueTone: s.needFeed > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-[var(--theme-text)]' },
    { key: 'shelves', label: '货架', value: String(s.collectableShelves), icon: 'i-carbon-catalog', iconTone: s.collectableShelves > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--muted-text)]', valueTone: s.collectableShelves > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--theme-text)]' },
    { key: 'grass', label: '牧草', value: String(s.grassAmount), icon: 'i-carbon-sprout', iconTone: s.grassLow ? 'text-rose-600 dark:text-rose-400' : 'text-[var(--muted-text)]', valueTone: s.grassLow ? 'text-rose-600 dark:text-rose-400' : 'text-[var(--theme-text)]' },
    { key: 'tasks', label: '可领任务', value: String(pastureTaskSummary.value.claimable), icon: 'i-carbon-task', iconTone: pastureTaskSummary.value.claimable > 0 ? 'text-[var(--accent-ink)]' : 'text-[var(--muted-text)]', valueTone: pastureTaskSummary.value.claimable > 0 ? 'text-[var(--accent-ink)]' : 'text-[var(--theme-text)]' },
  ]
})

/** 牧场状态比农场变化慢，60 秒拉一次就够，避免和 bot 抢请求预算 */
const PASTURE_POLL_MS = 60_000
async function refreshPasture() {
  // 不依赖 WS：/api/pasture 是普通 HTTP 接口，WS 未连时后端照样能答。
  // 之前这里卡了 realtimeConnected，导致首屏永远是 0/0。
  if (!currentAccountId.value)
    return
  await pastureStore.fetchPasture(currentAccountId.value)
  await pastureStore.fetchTasks(currentAccountId.value)
}
useIntervalFn(refreshPasture, PASTURE_POLL_MS, { immediate: false })

// ── 餐厅概览 ──
const { data: restaurantData, bag: restaurantBag } = storeToRefs(restaurantStore)

const restaurantLevel = computed(() => Number(restaurantData.value?.profile?.level || 0))
const restaurantCoinCount = computed(() => {
  if (typeof restaurantData.value?.coin === 'number' && Number.isFinite(restaurantData.value.coin))
    return restaurantData.value.coin
  const bagLists = [
    restaurantBag.value?.virtualItems,
    restaurantBag.value?.physicalItems,
    bagAllItems.value,
  ]
  for (const list of bagLists) {
    const found = (list || []).find((i: any) => Number(i.id) === 1034)
    if (found)
      return Number(found.count || 0)
  }
  return null
})
const nextRestaurantOrderCheck = ref('—')
const nextRestaurantSellOut = ref('—')
const restaurantPendingCount = computed(() => {
  const d = restaurantData.value
  if (!d?.created)
    return 0
  return Number(d.orders?.readyCount || 0)
    + Number(d.social?.trashCount || 0)
    + Number(d.social?.socialItemCount || 0)
    + Number(d.employment?.unclaimedWageCount || 0)
    + Number(d.employment?.unclaimedRewardCount || 0)
    + Number(d.tasks?.claimableCount || 0)
    + Number(d.pendingTrustCheckCount || 0)
})

const restaurantCards = computed(() => {
  const d = restaurantData.value
  const remaining = Number(d?.dishSlots?.totalRemaining || 0)
  const capacity = Number(d?.dishSlots?.totalCapacity || 0)
  const soldOut = Number(d?.dishSlots?.soldOutCount || 0)
  const cleanCount = Number(d?.social?.trashCount || 0) + Number(d?.social?.socialItemCount || 0)
  const wageCount = Number(d?.employment?.unclaimedWageCount || 0) + Number(d?.employment?.unclaimedRewardCount || 0)
  const readyOrders = Number(d?.orders?.readyCount || 0)
  const claimableTasks = Number(d?.tasks?.claimableCount || 0)
  return [
    {
      key: 'stock',
      label: '备菜库存',
      value: `${remaining}/${capacity}`,
      icon: 'i-carbon-restaurant',
      iconTone: soldOut > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-[var(--muted-text)]',
      valueTone: soldOut > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-[var(--theme-text)]',
    },
    {
      key: 'orders',
      label: '待结订单',
      value: `${readyOrders}/${d?.orders?.openCount || 0}`,
      icon: 'i-carbon-receipt',
      iconTone: readyOrders > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--muted-text)]',
      valueTone: readyOrders > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--theme-text)]',
    },
    {
      key: 'clean',
      label: '待清理',
      value: String(cleanCount),
      icon: 'i-carbon-clean',
      iconTone: cleanCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-[var(--muted-text)]',
      valueTone: cleanCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-[var(--theme-text)]',
    },
    {
      key: 'wage',
      label: '待领薪/奖',
      value: String(wageCount),
      icon: 'i-carbon-currency',
      iconTone: wageCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-[var(--muted-text)]',
      valueTone: wageCount > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-[var(--theme-text)]',
    },
    {
      key: 'tasks',
      label: '可领任务',
      value: `${claimableTasks}/${d?.tasks?.total || 0}`,
      icon: 'i-carbon-task',
      iconTone: claimableTasks > 0 ? 'text-[var(--accent-ink)]' : 'text-[var(--muted-text)]',
      valueTone: claimableTasks > 0 ? 'text-[var(--accent-ink)]' : 'text-[var(--theme-text)]',
    },
    {
      key: 'forecast',
      label: '预计收益/时',
      value: `${d?.forecast?.coinPerHour || 0}币`,
      icon: 'i-carbon-chart-line',
      iconTone: 'text-[var(--muted-text)]',
      valueTone: 'text-[var(--theme-text)]',
    },
  ]
})

const restaurantAllSlots = computed(() => {
  const slots = restaurantData.value?.dishSlots
  if (!slots)
    return []
  return [...(slots.main || []), ...(slots.side || [])]
})

const RESTAURANT_POLL_MS = 60_000
async function refreshRestaurant() {
  if (!currentAccountId.value)
    return
  await restaurantStore.fetchRestaurant(currentAccountId.value)
  if (restaurantData.value?.created)
    await restaurantStore.fetchSubPanel(currentAccountId.value, 'bag')
}
useIntervalFn(refreshRestaurant, RESTAURANT_POLL_MS, { immediate: false })

const nextFarmCheck = ref('--:--:--')
const nextPastureCheck = ref('--:--:--')
const nextHelpCheck = ref('--:--:--')
const nextStealCheck = ref('--:--:--')
const nextStealKnown = ref('')
const localUptime = ref(0)

let localNextFarmRemainSec = 0
let localNextPastureRemainSec = 0
let localNextHelpRemainSec = 0
let localNextStealKnownRemainSec = 0
// 倒计时解耦：服务端的 nextChecks 是调度变量，每次 tick 都会重排（偷菜跑完
// 重排、降速地板、观察窗切换等十几处赋值点）。本地记绝对到期时刻，服务端
// 新值只在「更早」或「旧时刻已过期」时接受——显示单调递减，不再来回跳。
let localFarmDeadlineMs = 0
let localPastureDeadlineMs = 0
let localHelpDeadlineMs = 0
let localStealDeadlineMs = 0
function mergeDeadlineMs(prevMs: number, remainSec: number) {
  if (remainSec <= 0)
    return 0
  const nextMs = Date.now() + remainSec * 1000
  if (prevMs <= Date.now() || nextMs < prevMs)
    return nextMs
  return prevMs
}
function remainFromDeadlineMs(deadlineMs: number) {
  return deadlineMs > 0 ? Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000)) : 0
}
const helpExpCapped = ref(false)
const slowdownActive = ref(false)
const slowdownRemainSec = ref(0)
const slowdownDelaySec = ref(0)
const slowdownClearing = ref(false)
const stealPending = ref(false)
const stealTimePartial = ref(false)

interface WatchlistRipe {
  gid: number
  name: string
  ripeAt: number
  remainSec: number
  inWindow: boolean
  matured?: boolean
}
const watchlistRipe = ref<WatchlistRipe[]>([])
let watchlistTicker = 0
// 盯梢窗口分钟数（重点好友可配，默认 122）；inWindow 判断用它而不是写死
const watchlistWindowMinutes = ref(122)

// 服务端快照按 30s 推一次，这里本地每秒衰减 remainSec 保持平滑。
// ripeAt 每次巡田会重估：未成熟期间后移的新估计不接受（保持倒计时单调
// 递减），更早的（催熟/精确化）接受；成熟后新一轮照单收。
const lastRipeAtByGid = new Map<number, number>()
watch(watchlistRipe, (list) => {
  const now = Date.now()
  for (const item of list) {
    const prevRipeAt = lastRipeAtByGid.get(item.gid) || 0
    if (!item.matured && prevRipeAt > now && item.ripeAt > prevRipeAt)
      item.ripeAt = prevRipeAt
    else
      lastRipeAtByGid.set(item.gid, item.ripeAt)
    item.remainSec = item.ripeAt > 0 ? Math.max(0, Math.ceil((item.ripeAt - now) / 1000)) : 0
  }
  clearInterval(watchlistTicker)
  watchlistTicker = window.setInterval(() => {
    for (const item of watchlistRipe.value) {
      if (item.ripeAt > 0) {
        item.remainSec = Math.max(0, Math.ceil((item.ripeAt - Date.now()) / 1000))
        item.inWindow = item.remainSec <= watchlistWindowMinutes.value * 60
        if (item.remainSec <= 0)
          item.matured = true
      }
    }
  }, 1000)
})

async function clearSlowdown() {
  if (!currentAccountId.value || slowdownClearing.value)
    return
  slowdownClearing.value = true
  try {
    const { data } = await api.post('/api/breaker/clear', {}, {
      headers: { 'x-account-id': currentAccountId.value },
    })
    if (data?.ok) {
      if (data.data?.cleared) {
        toastStore.success('异常降速已取消，恢复正常巡查节奏')
        slowdownActive.value = false
      }
      else {
        toastStore.info('当前没有生效中的异常降速')
      }
    }
  }
  catch (err: any) {
    toastStore.warning(err?.response?.data?.error || err.message || '取消失败')
  }
  finally {
    slowdownClearing.value = false
  }
}
let localNextStealRemainSec = 0

function resetDashboardState() {
  lastBagFetchAt.value = 0
  localUptime.value = 0
  localNextFarmRemainSec = 0
  localNextHelpRemainSec = 0
  localNextStealRemainSec = 0
  localNextStealKnownRemainSec = 0
  localFarmDeadlineMs = 0
  localPastureDeadlineMs = 0
  localHelpDeadlineMs = 0
  localStealDeadlineMs = 0
  lastRipeAtByGid.clear()
  stealPending.value = false
  stealTimePartial.value = false
  helpExpCapped.value = false
  slowdownActive.value = false
  slowdownRemainSec.value = 0
  slowdownDelaySec.value = 0
  watchlistRipe.value = []
  nextFarmCheck.value = '--:--:--'
  nextPastureCheck.value = '--:--:--'
  nextHelpCheck.value = '--:--:--'
  nextStealCheck.value = '--:--:--'
  nextStealKnown.value = ''
}

const OP_META: Record<string, { label: string, icon: string, color: string }> = {
  harvest: { label: '收获', icon: 'i-carbon-crop-growth', color: 'text-green-500' },
  water: { label: '浇水', icon: 'i-carbon-rain-drop', color: 'text-blue-400' },
  weed: { label: '除草', icon: 'i-carbon-cut', color: 'text-yellow-500' },
  bug: { label: '除虫', icon: 'i-carbon-pest', color: 'text-red-400' },
  farming: { label: '一键务农', icon: 'i-carbon-clean', color: 'text-teal-500' },
  fertilize: { label: '施肥', icon: 'i-carbon-chemistry', color: 'text-emerald-500' },
  plant: { label: '种植', icon: 'i-carbon-tree', color: 'text-lime-500' },
  remove: { label: '铲除', icon: 'i-carbon-trash-can', color: 'text-stone-500' },
  steal: { label: '偷菜', icon: 'i-carbon-run', color: 'text-orange-500' },
  helpWater: { label: '帮浇水', icon: 'i-carbon-rain-drop', color: 'text-blue-300' },
  goldenBugClear: { label: '清黄金虫', icon: 'i-carbon-clean', color: 'text-amber-500' },
  goldenBugPut: { label: '放黄金虫', icon: 'i-carbon-pest', color: 'text-yellow-500' },
  helpWeed: { label: '帮除草', icon: 'i-carbon-cut', color: 'text-yellow-400' },
  helpBug: { label: '帮除虫', icon: 'i-carbon-pest', color: 'text-red-300' },
  taskClaim: { label: '任务', icon: 'i-carbon-task-complete', color: 'text-indigo-500' },
  sell: { label: '出售', icon: 'i-carbon-shopping-cart', color: 'text-pink-500' },
  tongQiGift: { label: '同气礼包', icon: 'i-carbon-gift', color: 'text-rose-500' },
  // 牧场
  pastureHarvest: { label: '牧场收获', icon: 'i-carbon-home', color: 'text-teal-500' },
  pastureCollect: { label: '牧场捡蛋', icon: 'i-carbon-restaurant', color: 'text-amber-400' },
  pastureFeed: { label: '牧场投喂', icon: 'i-carbon-wheat', color: 'text-amber-500' },
  pastureClean: { label: '牧场清理', icon: 'i-carbon-clean', color: 'text-rose-400' },
  pastureStroke: { label: '牧场抚摸', icon: 'i-carbon-touch-1', color: 'text-violet-500' },
  pastureRefill: { label: '牧场补栏', icon: 'i-carbon-add-alt', color: 'text-sky-500' },
  pastureGrass: { label: '牧场补草', icon: 'i-carbon-sprout', color: 'text-emerald-500' },
  pastureSteal: { label: '牧场偷取', icon: 'i-carbon-run', color: 'text-orange-500' },
}

/** 牧场操作计数统一以 pasture 开头，据此分组 */
function isPastureOp(key: string) {
  return key.startsWith('pasture')
}

/** 农场统计：除去升级类噪音和全部牧场项 */
const farmOperations = computed(() => {
  const operations = status.value?.operations || {}
  const result: Record<string, number> = {}
  for (const key of Object.keys(operations)) {
    if (key === 'upgrade' || key === 'levelUp' || isPastureOp(key))
      continue
    result[key] = operations[key]
  }
  return result
})

/** 牧场统计 */
const pastureOperations = computed(() => {
  const operations = status.value?.operations || {}
  const result: Record<string, number> = {}
  for (const key of Object.keys(operations)) {
    if (!isPastureOp(key))
      continue
    result[key] = operations[key]
  }
  return result
})

/** 今日统计（保留旧名指向农场，模板仍在用） */
const filteredOperations = farmOperations

// ── 概览分区：全部 / 农场 / 牧场 / 餐厅 ──
const VIEW_TABS = [
  { key: 'all', label: '全部', icon: 'i-carbon-grid' },
  { key: 'farm', label: '农场', icon: 'i-carbon-sprout' },
  { key: 'pasture', label: '牧场', icon: 'i-carbon-home' },
  { key: 'restaurant', label: '餐厅', icon: 'i-carbon-restaurant' },
] as const
const viewTab = ref<'all' | 'farm' | 'pasture' | 'restaurant'>('all')
const showFarm = computed(() => viewTab.value === 'all' || viewTab.value === 'farm')
const showPasture = computed(() => viewTab.value === 'all' || viewTab.value === 'pasture')
const showRestaurant = computed(() => viewTab.value === 'all' || viewTab.value === 'restaurant')
/** 牧场分区主体的动物实现 */
const pastureAnimals = computed(() => pastureStore.animals)

function getEventLabel(event: string) {
  return eventLabelMap[event] || event
}

function formatBucketTime(item: any) {
  if (!item)
    return '0.0h'
  if (item.hoursText)
    return item.hoursText.replace('小时', 'h')
  return `${(Number(item.count || 0) / 3600).toFixed(1)}h`
}

function updateRestaurantCountdowns() {
  const d = restaurantData.value
  if (!d?.created) {
    nextRestaurantOrderCheck.value = currentAccountDisconnected.value ? '账号未登录' : '未开通'
    nextRestaurantSellOut.value = '—'
    return
  }
  const readyCount = Number(d.orders?.readyCount || 0)
  const nextCheckoutAtMs = Number(d.orders?.nextCheckoutAtMs || 0)
  if (readyCount > 0) {
    nextRestaurantOrderCheck.value = `可结算 (${readyCount})`
  }
  else if (nextCheckoutAtMs > Date.now()) {
    nextRestaurantOrderCheck.value = formatDuration(Math.ceil((nextCheckoutAtMs - Date.now()) / 1000))
  }
  else {
    nextRestaurantOrderCheck.value = '暂无订单'
  }

  const totalRemaining = Number(d.dishSlots?.totalRemaining || 0)
  const sellOutAtMs = Number(d.forecast?.sellOutAtMs || 0)
  if (totalRemaining <= 0) {
    nextRestaurantSellOut.value = '已售罄'
  }
  else if (sellOutAtMs > Date.now()) {
    nextRestaurantSellOut.value = formatDuration(Math.ceil((sellOutAtMs - Date.now()) / 1000))
  }
  else {
    nextRestaurantSellOut.value = '—'
  }
}

watch(restaurantData, () => {
  updateRestaurantCountdowns()
}, { immediate: true })

function updateCountdowns() {
  updateRestaurantCountdowns()
  if (currentAccountDisconnected.value) {
    nextFarmCheck.value = '账号未登录'
    nextPastureCheck.value = '账号未登录'
    nextHelpCheck.value = '账号未登录'
    nextStealCheck.value = '账号未登录'
    return
  }

  localUptime.value++

  if (slowdownActive.value && slowdownRemainSec.value > 0) {
    slowdownRemainSec.value--
    if (slowdownRemainSec.value <= 0)
      slowdownActive.value = false
  }

  localNextFarmRemainSec = remainFromDeadlineMs(localFarmDeadlineMs)
  if (localNextFarmRemainSec > 0) {
    nextFarmCheck.value = formatDuration(localNextFarmRemainSec)
  }
  else {
    nextFarmCheck.value = '检查中...'
  }

  localNextPastureRemainSec = remainFromDeadlineMs(localPastureDeadlineMs)
  if (localNextPastureRemainSec > 0) {
    nextPastureCheck.value = formatDuration(localNextPastureRemainSec)
  }
  else {
    nextPastureCheck.value = '检查中...'
  }

  localNextHelpRemainSec = remainFromDeadlineMs(localHelpDeadlineMs)
  if (localNextHelpRemainSec > 0) {
    nextHelpCheck.value = formatDuration(localNextHelpRemainSec)
  }
  else {
    nextHelpCheck.value = '检查中...'
  }

  localNextStealRemainSec = remainFromDeadlineMs(localStealDeadlineMs)
  if (stealPending.value && localNextStealRemainSec > 0) {
    nextStealCheck.value = `抢收重试 ${formatDuration(localNextStealRemainSec)}`
  }
  else if (stealPending.value) {
    nextStealCheck.value = '正在抢收...'
  }
  else if (localNextStealRemainSec > 0) {
    nextStealCheck.value = formatDuration(localNextStealRemainSec)
  }
  else {
    nextStealCheck.value = '检查中...'
  }

  if (localNextStealKnownRemainSec > 0)
    localNextStealKnownRemainSec--

  const knownIsScheduledCheck = localNextStealRemainSec > 0
    && Math.abs(localNextStealKnownRemainSec - localNextStealRemainSec) <= 2
  if (!stealPending.value && localNextStealKnownRemainSec > 0 && !knownIsScheduledCheck) {
    nextStealKnown.value = `全局已知最早成熟 ${formatDuration(localNextStealKnownRemainSec)}`
  }
  else if (!stealPending.value && stealTimePartial.value) {
    nextStealKnown.value = '部分好友成熟时刻不可见'
  }
  else {
    nextStealKnown.value = ''
  }
}

watch(status, (newVal) => {
  if (newVal?.nextChecks) {
    stealTimePartial.value = String((newVal as any).status?.platform || '').toLowerCase() === 'wx'
    // stealPending 语义切换（正常 <-> 抢收重试）时重置到期时刻，其余情况单调合并
    const pendingSwitched = stealPending.value !== (newVal.nextChecks.stealPending === true)
    stealPending.value = newVal.nextChecks.stealPending === true
    if (pendingSwitched)
      localStealDeadlineMs = 0
    localFarmDeadlineMs = mergeDeadlineMs(localFarmDeadlineMs, newVal.nextChecks.farmRemainSec || 0)
    localPastureDeadlineMs = mergeDeadlineMs(localPastureDeadlineMs, newVal.nextChecks.pastureRemainSec || 0)
    localHelpDeadlineMs = mergeDeadlineMs(localHelpDeadlineMs, newVal.nextChecks.helpRemainSec || 0)
    localNextFarmRemainSec = remainFromDeadlineMs(localFarmDeadlineMs)
    localNextPastureRemainSec = remainFromDeadlineMs(localPastureDeadlineMs)
    localNextHelpRemainSec = remainFromDeadlineMs(localHelpDeadlineMs)
    localStealDeadlineMs = mergeDeadlineMs(
      localStealDeadlineMs,
      stealPending.value
        ? (newVal.nextChecks.stealRetryRemainSec || 0)
        : (newVal.nextChecks.stealRemainSec || 0),
    )
    localNextStealRemainSec = remainFromDeadlineMs(localStealDeadlineMs)
    // 全局已知最早成熟是信息参考（非调度承诺），照单更新
    localNextStealKnownRemainSec = newVal.nextChecks.stealKnownRemainSec || 0
    helpExpCapped.value = newVal.nextChecks.helpExpCapped === true
    slowdownActive.value = newVal.slowdown?.active === true
    slowdownRemainSec.value = newVal.slowdown?.remainSec || 0
    slowdownDelaySec.value = newVal.slowdown?.recommendedDelaySec || 0
    const wakeMin = Number((newVal as any).watchlistWakeBeforeMinutes)
    if (wakeMin > 0)
      watchlistWindowMinutes.value = wakeMin
    if (Array.isArray(newVal.watchlistRipe))
      watchlistRipe.value = newVal.watchlistRipe
    updateCountdowns()
  }

  if (newVal?.uptime !== undefined)
    localUptime.value = newVal.uptime
}, { deep: true })

function formatDuration(seconds: number) {
  if (seconds <= 0)
    return '00:00:00'

  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainSeconds = Math.floor(seconds % 60)
  const pad = (value: number) => value.toString().padStart(2, '0')

  if (days > 0)
    return `${days}天 ${pad(hours)}:${pad(minutes)}:${pad(remainSeconds)}`
  return `${pad(hours)}:${pad(minutes)}:${pad(remainSeconds)}`
}

function getLogTagClass(tag: string) {
  if (tag === '错误')
    return 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300'
  if (tag === '系统')
    return 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300'
  if (tag === '活动')
    return 'bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300'
  if (tag === '警告')
    return 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300'
  return 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300'
}

function getLogMsgClass(tag: string) {
  if (tag === '错误')
    return 'text-red-600 dark:text-red-400'
  return 'text-gray-700 dark:text-gray-300'
}

function formatLogTime(timeStr: string, ts?: number) {
  // 优先用数字时间戳在浏览器本地时区格式化；服务端格式化的 time 字符串是服务器时区，
  // 与今日事件（浏览器时区）相差一个时区偏移，会让运行日志看起来"时间不对"。
  if (ts && Number.isFinite(ts) && ts > 0) {
    const d = new Date(ts)
    const pad = (v: number) => String(v).padStart(2, '0')
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  }
  if (!timeStr)
    return ''
  const parts = timeStr.split(' ')
  return parts.length > 1 ? parts[1] : timeStr
}

function getOpName(key: string | number) {
  return OP_META[String(key)]?.label || String(key)
}

function getOpIcon(key: string | number) {
  return OP_META[String(key)]?.icon || 'i-carbon-circle-dash'
}

function getOpColor(key: string | number) {
  return OP_META[String(key)]?.color || 'text-gray-400'
}

function getExpPercent(progress: any) {
  if (!progress || !progress.needed)
    return 0
  return Math.min(100, Math.max(0, (progress.current / progress.needed) * 100))
}

interface DailyEvent {
  at: number
  level: 'info' | 'warn' | 'error'
  type: string
  message: string
  count?: number
}

const dailyEvents = ref<DailyEvent[]>([])
const downloadingDailyEvents = ref(false)
const downloadingStealEvents = ref(false)
let dailyEventsRequestId = 0

async function fetchDailyEvents() {
  if (!currentAccountId.value)
    return
  const requestedId = String(currentAccountId.value)
  const requestId = ++dailyEventsRequestId
  try {
    const { data } = await api.get('/api/daily-events', { headers: { 'x-account-id': requestedId } })
    if (requestId === dailyEventsRequestId && String(currentAccountId.value) === requestedId && data?.ok)
      dailyEvents.value = data.data?.events || []
  }
  catch { /* 事件日志拉取失败不影响面板 */ }
}

async function downloadDailyEventFile(endpoint: string, fallbackName: string, successMessage: string) {
  const requestedId = String(currentAccountId.value)
  const response = await api.get(endpoint, {
    headers: { 'x-account-id': requestedId },
    responseType: 'blob',
  })
  const disposition = String(response.headers?.['content-disposition'] || '')
  const matchedName = disposition.match(/filename="?([\w.-]+)"?/i)?.[1]
  const blob = response.data instanceof Blob
    ? response.data
    : new Blob([response.data], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = matchedName || fallbackName
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
  toastStore.success(successMessage)
}

async function downloadDailyEventLog() {
  if (!currentAccountId.value || downloadingDailyEvents.value)
    return

  downloadingDailyEvents.value = true
  try {
    await downloadDailyEventFile(
      '/api/daily-events/download',
      `farm-events-${new Date().toISOString().slice(0, 10)}.txt`,
      '今日事件日志已下载（内容已脱敏）',
    )
  }
  catch (error: any) {
    const message = error?.response?.data?.error || error?.message || '请求失败'
    toastStore.error(`下载失败: ${message}`)
  }
  finally {
    downloadingDailyEvents.value = false
  }
}

async function downloadStealEventLog() {
  if (!currentAccountId.value || downloadingStealEvents.value)
    return

  downloadingStealEvents.value = true
  try {
    await downloadDailyEventFile(
      '/api/daily-events/steal-download',
      `farm-steal-events-${new Date().toISOString().slice(0, 10)}.txt`,
      '偷菜/被偷日志已下载（保留好友昵称）',
    )
  }
  catch (error: any) {
    const message = error?.response?.data?.error || error?.message || '请求失败'
    toastStore.error(`下载失败: ${message}`)
  }
  finally {
    downloadingStealEvents.value = false
  }
}

const EVENT_LEVEL_STYLE: Record<string, string> = {
  info: 'text-gray-600 dark:text-gray-300',
  warn: 'text-amber-600 dark:text-amber-400',
  error: 'text-red-600 dark:text-red-400',
}
const EVENT_TYPE_LABELS: Record<string, string> = {
  harvest: '收菜',
  plant: '播种',
  steal: '偷菜',
  farming: '务农',
  kickout: '被踢',
  breaker: '熔断',
  slowdown: '安全降速',
  harvest_failed: '收菜异常',
  plant_failed: '播种异常',
  farming_failed: '务农异常',
  friend_online: '好友上线',
}

function formatEventTime(ts: number) {
  const d = new Date(ts)
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

async function refreshBag(force = false) {
  if (!currentAccountId.value || !currentAccount.value?.running || !currentStatusReady.value || !status.value?.connection?.connected)
    return
  const now = Date.now()
  if (!force && now - lastBagFetchAt.value < 2500)
    return

  lastBagFetchAt.value = now
  await bagStore.fetchBag(currentAccountId.value)
}

async function refresh(forceReloadLogs = false) {
  if (!currentAccountId.value)
    return

  const account = currentAccount.value
  if (!account)
    return

  // 首次加载、断线回退时走 HTTP；实时连接正常时优先依赖 WS 推送。
  if (!realtimeConnected.value) {
    await statusStore.fetchStatus(currentAccountId.value)
    await statusStore.fetchAccountLogs(currentAccountId.value)
  }

  if (forceReloadLogs || hasActiveLogFilter.value || !realtimeConnected.value) {
    await statusStore.fetchLogs(currentAccountId.value, {
      module: filter.module || undefined,
      event: filter.event || undefined,
      keyword: filter.keyword || undefined,
      isWarn: filter.isWarn === 'warn' ? true : filter.isWarn === 'info' ? false : undefined,
    })
  }

  // 仅在账号运行且连接稳定后再拉背包，避免启动阶段出现 500。
  await refreshBag()
  await fetchDailyEvents()
}

function syncRealtimeAccount() {
  if (currentAccountId.value)
    statusStore.connectRealtime(currentAccountId.value)
}

function onLogFilterChange() {
  refresh(true)
}

function onLogSearchTrigger() {
  refresh(true)
}

watch(currentAccountId, async (newId, oldId) => {
  if (oldId !== undefined && newId !== oldId) {
    statusStore.clearAccountScopedData()
    bagStore.clearBag()
    resetDashboardState()
  }
  syncRealtimeAccount()
  await refresh(true)
  scrollToNewest()
})

watch(() => status.value?.connection?.connected, (connected) => {
  if (connected)
    refreshBag(true)
})

watch(() => JSON.stringify(status.value?.operations || {}), (next, prev) => {
  if (!realtimeConnected.value || next === prev)
    return
  refreshBag()
})

watch(hasActiveLogFilter, (enabled) => {
  statusStore.setRealtimeLogsEnabled(!enabled)
  refresh()
})

function onLogScroll(event: Event) {
  const element = event.target as HTMLElement
  if (!element)
    return
  // 新日志在顶部：停留在顶部附近才自动跟随
  autoScroll.value = element.scrollTop < 50
}

async function clearLogs() {
  if (!currentAccountId.value)
    return

  clearingLogs.value = true
  try {
    const { data } = await api.delete('/api/logs')
    if (data?.ok) {
      toastStore.success('日志已清空')
      await refresh(true)
    }
    else {
      toastStore.error(`清空失败: ${data?.error || '未知错误'}`)
    }
  }
  catch (error: any) {
    const message = error?.response?.data?.error || error?.message || '请求失败'
    toastStore.error(`清空失败: ${message}`)
  }
  finally {
    clearingLogs.value = false
  }
}

watch(allLogs, () => {
  nextTick(() => {
    if (logContainer.value && autoScroll.value)
      logContainer.value.scrollTop = 0
  })
}, { deep: true })

function scrollToNewest() {
  nextTick(() => {
    if (logContainer.value)
      logContainer.value.scrollTop = 0
  })
}

onMounted(async () => {
  statusStore.setRealtimeLogsEnabled(!hasActiveLogFilter.value)
  syncRealtimeAccount()
  await refresh()
  void refreshPasture()
  void refreshRestaurant()
  scrollToNewest()
})

// Auto refresh fallback every 10s (WS 断开或启用筛选时回退 HTTP)
useIntervalFn(refresh, 10000)
// Countdown timer (every 1s)
useIntervalFn(updateCountdowns, 1000)
// 牧场与餐厅状态：切账号后立刻重拉；WS 连上后也补一次（首屏可能早于登录就绪）
watch(currentAccountId, () => {
  pastureStore.clearPastureData()
  restaurantStore.clearRestaurantData()
  void refreshPasture()
  void refreshRestaurant()
})
watch(realtimeConnected, (v) => {
  if (v) {
    void refreshPasture()
    void refreshRestaurant()
  }
})
</script>

<template>
  <div class="dashboard page-stack">
    <!-- 分区切换：农场与牧场的信息、统计各自独立 -->
    <div class="page-heading-row">
      <h1>运行概览</h1>
      <div class="segmented">
        <button
          v-for="tab in VIEW_TABS"
          :key="tab.key"
          class="flex items-center gap-2"
          :aria-pressed="viewTab === tab.key"
          @click="viewTab = tab.key"
        >
          <div :class="tab.icon" />
          {{ tab.label }}
        </button>
      </div>
    </div>

    <div
      v-if="slowdownActive && showFarm"
      class="flex flex-wrap items-center justify-between gap-3 border border-amber-300 rounded-lg bg-amber-50 px-4 py-3 dark:border-amber-700 dark:bg-amber-900/20"
    >
      <div class="flex items-center gap-2 text-sm text-amber-800 dark:text-amber-200">
        <div class="i-carbon-warning-alt text-lg" />
        <span>
          请求异常降速中：普通巡查放缓到约 {{ slowdownDelaySec }} 秒级，自己收获、成熟抢收和施肥抢收监控保持运行；约
          <span class="font-bold font-mono">{{ formatDuration(slowdownRemainSec) }}</span>
          后恢复常规节奏
        </span>
      </div>
      <button
        class="rounded-lg bg-amber-700 px-3 py-1.5 text-xs text-white font-medium transition hover:bg-amber-800 disabled:opacity-50"
        :disabled="slowdownClearing"
        @click="clearSlowdown"
      >
        {{ slowdownClearing ? '取消中…' : '取消降速' }}
      </button>
    </div>
    <div class="dashboard-metrics grid">
      <div class="ui-card metric-card farm-profile">
        <div class="profile-scene">
          <FarmLandscape />
          <div class="profile-content">
            <div class="flex flex-wrap items-center gap-2.5">
              <div class="flex items-center gap-2 text-sm text-gray-500">
                <div class="i-carbon-user-avatar" />
                账号
              </div>
              <div
                v-if="showFarm"
                class="rounded-lg bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-700 dark:bg-blue-900/30 dark:text-blue-300"
              >
                {{ showPasture ? '农场 ' : '' }}Lv.{{ status?.status?.level || 0 }}
              </div>
              <div
                v-if="showPasture"
                class="rounded-lg bg-teal-100 px-2 py-0.5 text-xs font-medium text-teal-700 dark:bg-teal-900/30 dark:text-teal-300"
              >
                牧场 Lv.{{ ranchLevel }}
              </div>
              <div
                v-if="showRestaurant && restaurantData?.created"
                class="rounded-lg bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-900/30 dark:text-amber-300"
              >
                餐厅 Lv.{{ restaurantLevel }}
              </div>
              <div class="flex items-center gap-2">
                <div class="h-2.5 w-2.5 rounded-full" :class="status?.connection?.connected ? 'bg-green-500' : currentStatusReady ? 'bg-red-500' : 'bg-gray-300'" />
                <span class="text-xs font-bold">{{ status?.connection?.connected ? '在线' : currentStatusReady ? '离线' : '检查中' }}</span>
              </div>
              <div class="flex items-center gap-2 text-xs text-gray-400">
                <div class="i-carbon-time text-purple-400" />
                {{ formatDuration(localUptime) }}
              </div>
            </div>
            <div class="truncate text-xl font-bold" :title="displayName">
              {{ displayName }}
            </div>
            <div v-if="showFarm" class="experience">
              <div class="mb-1 flex justify-between text-xs text-gray-500">
                <div class="flex items-center gap-1">
                  <div class="i-carbon-flash text-blue-400" />
                  <span>{{ showPasture ? '农场 EXP' : 'EXP' }}</span>
                </div>
                <span>{{ status?.levelProgress?.current || 0 }} / {{ status?.levelProgress?.needed || '?' }}</span>
              </div>
              <div class="h-2 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700">
                <div
                  class="h-full rounded-full bg-blue-500 transition-all duration-200"
                  :style="{ width: `${getExpPercent(status?.levelProgress)}%` }"
                />
              </div>
              <div class="mt-2 flex items-center justify-between gap-2 text-xs text-gray-400">
                <span>效率: {{ expRate }}</span>
                <span v-if="hasLevelProgress">经验缺口: {{ expGapText }}</span>
              </div>
              <div v-if="timeToLevel || plantedCropCount > 0" class="mt-1 flex items-center justify-between gap-2 text-xs text-gray-400">
                <span>{{ plantedCropCount > 0 ? `已种 ${plantedCropCount} 株` : '' }}</span>
                <span>{{ timeToLevel }}</span>
              </div>
            </div>
            <div v-if="showPasture" class="experience experience-ranch">
              <div class="mb-1 flex justify-between text-xs text-gray-500">
                <div class="flex items-center gap-1">
                  <div class="i-carbon-home text-teal-500" />
                  <span>牧场 EXP</span>
                </div>
                <span v-if="ranchLevelProgress?.maxLevel">已满级</span>
                <span v-else-if="hasRanchLevelProgress">{{ ranchLevelProgress.current }} / {{ ranchLevelProgress.needed }}</span>
                <span v-else>{{ ranchExp > 0 ? `总经验 ${ranchExp.toLocaleString('en-US')}` : '—' }}</span>
              </div>
              <div class="h-2 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700">
                <div
                  class="ranch-exp-bar h-full rounded-full transition-all duration-200"
                  :style="{ width: `${ranchLevelProgress?.maxLevel ? 100 : getExpPercent(ranchLevelProgress)}%` }"
                />
              </div>
              <div class="mt-1.5 flex items-center justify-between gap-2 text-xs text-gray-400">
                <span>
                  <template v-if="pastureSummary.expectedHarvestExp > 0">待收经验 +{{ pastureSummary.expectedHarvestExp }}</template>
                  <template v-else-if="ranchLevel > 0">牧场 Lv.{{ ranchLevel }}</template>
                  <template v-else>等待同步牧场数据</template>
                </span>
                <span v-if="hasRanchLevelProgress">经验缺口: {{ ranchExpGapText }}</span>
              </div>
            </div>
            <div v-if="showRestaurant && restaurantData?.created" class="experience experience-restaurant">
              <div class="mb-1 flex justify-between text-xs text-gray-500">
                <div class="flex items-center gap-1">
                  <div class="i-carbon-restaurant text-amber-500" />
                  <span>餐厅 · {{ restaurantData.profile?.name || '我的餐厅' }}（{{ restaurantData.cuisine?.name || '未选菜系' }}）</span>
                </div>
                <span v-if="restaurantData.profile?.progress" :title="'累计经验 ' + restaurantData.profile.exp.toLocaleString()">
                  本级经验 {{ restaurantData.profile.progress.current.toLocaleString() }} / {{ restaurantData.profile.progress.max ? 'MAX' : restaurantData.profile.progress.needed.toLocaleString() }}
                </span>
                <span v-else>总经验 {{ Number(restaurantData.profile?.exp || 0).toLocaleString('en-US') }}</span>
              </div>
              <div v-if="restaurantData.profile?.progress" class="h-2 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700" role="progressbar" :aria-valuenow="restaurantData.profile.progress.percent" aria-valuemin="0" aria-valuemax="100" aria-label="餐厅升级进度">
                <div
                  class="restaurant-exp-bar h-full rounded-full transition-[width] duration-200"
                  :style="{ width: `${Math.min(100, Math.max(0, restaurantData.profile.progress.percent || 0))}%` }"
                />
              </div>
              <div class="mt-1 flex items-center justify-between gap-2 text-xs text-gray-400">
                <span>预计收益：+{{ restaurantData.forecast?.coinPerHour || 0 }} 美食金币/时 · +{{ restaurantData.forecast?.expPerHour || 0 }} 经验/时</span>
                <span>装扮 Lv.{{ restaurantData.score?.decorLevel || 0 }}</span>
              </div>
            </div>
            <div v-if="currentAccount?.platform === 'wx' || currentAccountNeedsRescan" class="flex flex-wrap gap-2">
              <button
                v-if="currentAccount?.platform === 'wx'"
                class="rounded bg-emerald-500 px-2 py-1 text-xs text-white transition hover:bg-emerald-600 disabled:opacity-50"
                :disabled="reloginBusy"
                title="先走免扫码直接登录，失败自动弹扫码"
                @click="reloginFromHome"
              >
                {{ reloginBusy ? '登录中…' : '重新登录' }}
              </button>
              <button
                v-if="currentAccount?.platform === 'wx'"
                class="rounded bg-blue-500 px-2 py-1 text-xs text-white transition hover:bg-blue-600"
                title="跳过旧凭据，直接用微信扫码为当前账号更换授权"
                @click="rescanFromHome"
              >
                重新扫码授权
              </button>
              <button
                v-if="currentAccountNeedsRescan"
                class="rounded bg-amber-700 px-2 py-1 text-xs text-white transition hover:bg-amber-800"
                title="微信登录已被系统确认失效：打开自助页面，可把新二维码推送到手机"
                @click="openWxLoginHelp"
              >
                需重新扫码·发到手机
              </button>
            </div>
          </div>
        </div>
        <div
          class="asset-grid grid gap-4"
          :class="{ 'asset-grid-6': showFarm && showPasture }"
        >
          <div v-if="showFarm" class="min-w-0">
            <div class="flex items-center gap-2 text-xs text-gray-500">
              <div class="i-carbon-money text-yellow-500" />
              金币
            </div>
            <div class="text-2xl text-yellow-600 font-bold dark:text-yellow-500">
              {{ formatGoldAmount(status?.status?.gold || 0) }}
            </div>
            <div
              v-if="(status?.sessionGoldGained || 0) !== 0"
              class="text-[10px]"
              :class="(status?.sessionGoldGained || 0) > 0 ? 'text-green-500' : 'text-red-500'"
            >
              {{ (status?.sessionGoldGained || 0) > 0 ? '+' : '' }}{{ formatGoldAmount(status?.sessionGoldGained || 0) }}
            </div>
          </div>
          <div v-if="showFarm" class="min-w-0">
            <div class="flex items-center gap-2 text-xs text-gray-500">
              <div class="i-carbon-ticket text-emerald-400" />
              点券
            </div>
            <div class="text-2xl text-emerald-500 font-bold dark:text-emerald-400">
              {{ formatCouponAmount(status?.status?.coupon || 0) }}
            </div>
            <div
              v-if="(status?.sessionCouponGained || 0) !== 0"
              class="text-[10px]"
              :class="(status?.sessionCouponGained || 0) > 0 ? 'text-green-500' : 'text-red-500'"
            >
              {{ (status?.sessionCouponGained || 0) > 0 ? '+' : '' }}{{ formatCouponAmount(status?.sessionCouponGained || 0) }}
            </div>
          </div>
          <div v-if="showPasture" class="min-w-0">
            <div class="flex items-center gap-2 text-xs text-gray-500">
              <div class="i-carbon-purchase text-teal-500" />
              金券
            </div>
            <div class="text-2xl text-teal-600 font-bold dark:text-teal-400">
              {{ formatGoldAmount(status?.status?.ranchGold || 0) }}
            </div>
            <div
              v-if="(status?.sessionRanchGoldGained || 0) !== 0"
              class="text-[10px]"
              :class="(status?.sessionRanchGoldGained || 0) > 0 ? 'text-green-500' : 'text-red-500'"
            >
              {{ (status?.sessionRanchGoldGained || 0) > 0 ? '+' : '' }}{{ formatGoldAmount(status?.sessionRanchGoldGained || 0) }}
            </div>
          </div>
          <div v-if="showPasture" class="min-w-0">
            <div class="flex items-center gap-2 text-xs text-gray-500">
              <div class="i-carbon-tree text-orange-500" />
              松果
            </div>
            <div class="text-2xl text-orange-600 font-bold dark:text-orange-400">
              {{ formatCouponAmount(status?.status?.pinecone || 0) }}
            </div>
            <div
              v-if="(status?.sessionPineconeGained || 0) !== 0"
              class="text-[10px]"
              :class="(status?.sessionPineconeGained || 0) > 0 ? 'text-green-500' : 'text-red-500'"
            >
              {{ (status?.sessionPineconeGained || 0) > 0 ? '+' : '' }}{{ formatCouponAmount(status?.sessionPineconeGained || 0) }}
            </div>
          </div>
          <div v-if="viewTab === 'restaurant' || (showRestaurant && restaurantData?.created)" class="min-w-0">
            <div class="flex items-center gap-2 text-xs text-gray-500">
              <div class="i-carbon-restaurant text-amber-500" />
              美食金币
            </div>
            <div class="text-2xl text-amber-600 font-bold dark:text-amber-400">
              {{ restaurantCoinCount == null ? '—' : formatGoldAmount(restaurantCoinCount) }}
            </div>
            <div v-if="restaurantData?.created" class="text-[10px] text-emerald-500">
              +{{ restaurantData.forecast?.coinPerHour || 0 }}/时
            </div>
          </div>
          <div v-if="viewTab === 'restaurant'" class="min-w-0">
            <div class="flex items-center gap-2 text-xs text-gray-500">
              <div class="i-carbon-star text-amber-500" />
              装扮总分
            </div>
            <div class="text-2xl text-amber-500 font-bold dark:text-amber-400">
              {{ restaurantData?.score?.totalScore || 0 }}
            </div>
            <div v-if="restaurantData?.created" class="text-[10px] text-gray-400">
              Lv.{{ restaurantData.score?.decorLevel || 0 }}
            </div>
          </div>
          <div v-if="viewTab === 'restaurant'" class="min-w-0">
            <div class="flex items-center gap-2 text-xs text-gray-500">
              <div class="i-carbon-catalog text-emerald-500" />
              备菜库存
            </div>
            <div class="text-2xl text-emerald-600 font-bold dark:text-emerald-400">
              {{ restaurantData?.dishSlots?.totalRemaining || 0 }}/{{ restaurantData?.dishSlots?.totalCapacity || 0 }}
            </div>
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-2 text-xs text-gray-500">
              <div class="i-carbon-diamond-outline text-cyan-500" />
              钻石
            </div>
            <div class="text-2xl text-cyan-600 font-bold dark:text-cyan-400">
              {{ status?.status?.diamond == null ? '—' : formatCouponAmount(status.status.diamond) }}
            </div>
          </div>
          <div v-if="showFarm || showPasture" class="min-w-0">
            <div class="flex items-center gap-2 text-xs text-gray-500">
              <div class="i-carbon-currency text-amber-500" />
              金豆
            </div>
            <div class="text-2xl text-amber-500 font-bold dark:text-amber-400">
              {{ formatGoldBeanAmount(status?.status?.goldBean || 0) }}
            </div>
            <div
              v-if="(status?.sessionGoldBeanGained || 0) !== 0"
              class="text-[10px]"
              :class="(status?.sessionGoldBeanGained || 0) > 0 ? 'text-green-500' : 'text-red-500'"
            >
              {{ (status?.sessionGoldBeanGained || 0) > 0 ? '+' : '' }}{{ formatGoldBeanAmount(status?.sessionGoldBeanGained || 0) }}
            </div>
          </div>
        </div>
      </div>
      <div class="ui-card timer-card flex flex-col">
        <h3 class="mb-4 flex items-center gap-2 text-lg font-medium">
          <div class="i-carbon-hourglass" />
          <span>下次检查倒计时</span>
        </h3>
        <div class="timer-grid">
          <div v-if="showFarm" class="timer-cell">
            <div class="flex items-center gap-2 text-gray-700 dark:text-gray-300">
              <div class="i-carbon-sprout text-lg text-green-500" />
              <span>农场</span>
            </div>
            <div class="text-lg font-bold font-mono">
              {{ nextFarmCheck }}
            </div>
          </div>
          <div v-if="showPasture" class="timer-cell">
            <div class="flex items-center gap-2 text-gray-700 dark:text-gray-300">
              <div class="i-carbon-home text-lg text-teal-500" />
              <span>牧场</span>
            </div>
            <div class="text-lg font-bold font-mono">
              {{ nextPastureCheck }}
            </div>
          </div>
          <div v-if="showRestaurant" class="timer-cell">
            <div class="flex items-center gap-2 text-gray-700 dark:text-gray-300">
              <div class="i-carbon-restaurant text-lg text-amber-500" />
              <span>餐厅订单结算</span>
            </div>
            <div class="text-lg font-bold font-mono" :class="(restaurantData?.orders?.readyCount || 0) > 0 ? 'text-emerald-600 dark:text-emerald-400' : ''">
              {{ nextRestaurantOrderCheck }}
            </div>
          </div>
          <div v-if="showRestaurant" class="timer-cell">
            <div class="flex items-center gap-2 text-gray-700 dark:text-gray-300">
              <div class="i-carbon-time text-lg text-amber-500" />
              <span>餐厅预计售罄</span>
            </div>
            <div class="text-lg font-bold font-mono" :class="(restaurantData?.dishSlots?.totalRemaining || 0) <= 0 && restaurantData?.created ? 'text-rose-500' : ''">
              {{ nextRestaurantSellOut }}
            </div>
          </div>
          <div v-if="showFarm" class="timer-cell">
            <div class="flex items-center gap-2 text-gray-700 dark:text-gray-300">
              <div class="i-carbon-user-multiple text-lg text-blue-500" />
              <span>帮助</span>
              <span
                v-if="helpExpCapped"
                class="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-700 dark:bg-amber-900/30 dark:text-amber-300"
                title="今日帮助经验已达上限，帮忙全停，跨日（北京时间 0 点）自动恢复"
              >经验上限</span>
            </div>
            <div class="text-lg font-bold font-mono" :class="helpExpCapped ? 'text-amber-500' : ''">
              {{ nextHelpCheck }}
            </div>
          </div>
          <div v-if="showFarm" class="timer-cell">
            <div class="flex items-center gap-2 text-gray-700 dark:text-gray-300">
              <div class="i-carbon-run text-lg text-orange-500" />
              <span>偷菜</span>
            </div>
            <div class="flex flex-col items-start">
              <div class="text-lg font-bold font-mono">
                {{ nextStealCheck }}
              </div>
              <div
                v-if="nextStealKnown"
                class="max-w-36 text-left text-[11px] text-gray-400"
                title="这是所有已获取好友中的最早成熟预计时刻，不代表刚刚偷取的好友，也不是下次检查时间"
              >
                {{ nextStealKnown }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="resource-row grid">
      <div v-if="showFarm" class="ui-card metric-card inventory">
        <div>
          <div class="mb-2 flex items-center gap-2 text-sm text-gray-500">
            <div class="i-carbon-chemistry text-emerald-400" />
            化肥容器
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <div class="flex items-center gap-1 text-xs text-gray-400">
                <div class="i-carbon-chemistry text-emerald-400" />
                普通
              </div>
              <div class="font-bold">
                {{ formatBucketTime(fertilizerNormal) }}
              </div>
            </div>
            <div>
              <div class="flex items-center gap-1 text-xs text-gray-400">
                <div class="i-carbon-rain-drop text-emerald-400" />
                有机
              </div>
              <div class="font-bold">
                {{ formatBucketTime(fertilizerOrganic) }}
              </div>
            </div>
          </div>
        </div>
        <div>
          <div class="mb-1 flex items-center gap-2 text-sm text-gray-500">
            <div class="i-carbon-star text-emerald-400" />
            收藏点
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <div class="flex items-center gap-1 text-xs text-gray-400">
                <div class="i-carbon-bookmark text-emerald-400" />
                普通
              </div>
              <div class="font-bold">
                {{ collectionNormal?.count || 0 }}
              </div>
            </div>
            <div>
              <div class="flex items-center gap-1 text-xs text-gray-400">
                <div class="i-carbon-gem text-emerald-400" />
                典藏
              </div>
              <div class="font-bold">
                {{ collectionRare?.count || 0 }}
              </div>
            </div>
          </div>
        </div>
      </div>
      <!-- 牧场概览 -->
      <div v-if="showPasture" class="ui-card pasture-overview">
        <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 class="flex items-center gap-2 text-lg font-medium">
            <div class="i-carbon-home" />
            <span>牧场</span>
            <span
              v-if="ranchLevel > 0"
              class="rounded-lg bg-teal-100 px-2 py-0.5 text-xs font-medium text-teal-700 dark:bg-teal-900/30 dark:text-teal-300"
            >
              Lv.{{ ranchLevel }}
            </span>
            <span
              v-if="pastureSummary.hasWork"
              class="rounded bg-teal-100 px-2 py-0.5 text-xs text-teal-700 dark:bg-teal-900/30 dark:text-teal-300"
            >
              {{ pastureSummary.label }}
            </span>
          </h3>
          <router-link
            to="/pasture"
            class="flex items-center gap-1 rounded bg-gray-100 px-2.5 py-1 text-xs text-gray-600 transition dark:bg-gray-700 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-600"
          >
            <div class="i-carbon-arrow-right" />
            我的牧场
          </router-link>
        </div>
        <div class="pasture-grid grid grid-cols-2 gap-2">
          <div
            v-for="card in pastureCards"
            :key="card.key"
            class="ui-subtle-panel flex items-center justify-between rounded-lg px-3 py-2"
          >
            <div class="flex items-center gap-2">
              <div class="text-base" :class="[card.icon, card.iconTone]" />
              <div class="text-xs text-[var(--muted-text)]">
                {{ card.label }}
              </div>
            </div>
            <div class="text-sm font-bold tabular-nums" :class="card.valueTone">
              {{ card.value }}
            </div>
          </div>
        </div>
        <div v-if="pastureSummary.capacity === 0" class="mt-2 text-xs text-gray-400">
          还没有牧场数据。进一次游戏里的牧场，或到「牧场」板块点刷新。
        </div>
      </div>

      <!-- 餐厅概览 -->
      <div v-if="showRestaurant" class="ui-card restaurant-overview">
        <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 class="flex items-center gap-2 text-lg font-medium">
            <div class="i-carbon-restaurant text-amber-500" />
            <span>餐厅</span>
            <span
              v-if="restaurantData?.created"
              class="rounded-lg bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-900/30 dark:text-amber-300"
            >
              Lv.{{ restaurantLevel }} · {{ restaurantData.cuisine?.name || '未选菜系' }}
            </span>
            <span
              v-if="restaurantPendingCount > 0"
              class="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-700 dark:bg-amber-900/30 dark:text-amber-300"
            >
              待处理 {{ restaurantPendingCount }} 项
            </span>
          </h3>
          <router-link
            to="/restaurant"
            class="flex items-center gap-1 rounded bg-gray-100 px-2.5 py-1 text-xs text-gray-600 transition dark:bg-gray-700 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-600"
          >
            <div class="i-carbon-arrow-right" />
            我的餐厅
          </router-link>
        </div>
        <div v-if="restaurantData?.created" class="grid grid-cols-2 gap-2">
          <div
            v-for="card in restaurantCards"
            :key="card.key"
            class="ui-subtle-panel flex items-center justify-between rounded-lg px-3 py-2"
          >
            <div class="flex items-center gap-2">
              <div class="text-base" :class="[card.icon, card.iconTone]" />
              <div class="text-xs text-[var(--muted-text)]">
                {{ card.label }}
              </div>
            </div>
            <div class="text-sm font-bold tabular-nums" :class="card.valueTone">
              {{ card.value }}
            </div>
          </div>
        </div>
        <div v-else class="mt-2 text-xs text-gray-400">
          {{ restaurantData && !restaurantData.created ? '当前账号尚未开通餐厅，可前往「餐厅」板块一键开店。' : '还没有餐厅数据，请等待登录就绪或前往「餐厅」板块点刷新。' }}
        </div>
      </div>
    </div>

    <div class="dashboard-columns grid items-stretch">
      <div class="page-stack">
        <div v-if="showFarm" class="ui-card-elevated flex flex-1 flex-col  md:overflow-hidden">
          <div class="mb-4 flex flex-col gap-4">
            <h3 class="flex items-center gap-2 text-lg font-medium">
              <div class="i-carbon-document" />
              <span>运行日志</span>
            </h3>

            <div class="log-filters">
              <BaseSelect
                v-model="filter.module"
                :options="modules"
                class="w-32"
                @change="onLogFilterChange"
              />

              <BaseSelect
                v-model="filter.event"
                :options="events"
                class="w-32"
                @change="onLogFilterChange"
              />

              <BaseSelect
                v-model="filter.isWarn"
                :options="logLevels"
                class="w-32"
                @change="onLogFilterChange"
              />

              <BaseInput
                v-model="filter.keyword"
                placeholder="关键词..."
                class="w-32"
                clearable
                @keyup.enter="onLogSearchTrigger"
                @clear="onLogSearchTrigger"
              />

              <BaseButton
                variant="primary"
                size="sm"
                aria-label="搜索日志"
                @click="onLogSearchTrigger"
              >
                <div class="i-carbon-search" />
              </BaseButton>

              <BaseButton
                variant="secondary"
                size="sm"
                :loading="clearingLogs"
                @click="clearLogs"
              >
                <div class="i-carbon-trash-can mr-1" />
                清空
              </BaseButton>
            </div>
          </div>

          <div ref="logContainer" class="ui-subtle-panel max-h-[50vh] min-h-0 flex-1 overflow-y-auto rounded-lg p-4 text-sm leading-relaxed font-mono" @scroll="onLogScroll">
            <div v-if="!allLogs.length" class="empty-state">
              <div class="i-carbon-document-blank mx-auto mb-3 text-3xl text-gray-300" />
              <div class="text-sm text-gray-500 dark:text-gray-400">
                暂无日志
              </div>
              <div class="mt-1 text-xs text-gray-400">
                运行账号后，这里会持续追加巡查、种植、任务和出售记录。
              </div>
            </div>
            <div v-for="log in allLogs" :key="log.ts + log.msg" class="mb-1 break-all">
              <span class="mr-2 select-none text-gray-400">[{{ formatLogTime(log.time, log.ts) }}]</span>
              <span class="mr-2 rounded px-1.5 py-0.5 text-xs font-bold" :class="getLogTagClass(log.tag)">{{ log.tag }}</span>
              <span v-if="log.meta?.event" class="mr-2 rounded bg-blue-50 px-1.5 py-0.5 text-xs text-blue-500 dark:bg-blue-900/20 dark:text-blue-400">{{ getEventLabel(log.meta.event) }}</span>
              <span :class="getLogMsgClass(log.tag)">{{ log.msg }}</span>
            </div>
          </div>
        </div>

        <!-- 牧场分区主体：动物栏位 -->
        <div v-if="showPasture" class="ui-card flex flex-1 flex-col">
          <h3 class="mb-3 flex items-center gap-2 text-lg font-medium">
            <div class="i-carbon-catalog" />
            <span>动物栏位</span>
            <span class="ml-auto text-xs text-gray-400 font-normal">
              {{ pastureSummary.animals }} / {{ pastureSummary.capacity }}
            </span>
          </h3>
          <div v-if="pastureAnimals.length" class="max-h-[460px] overflow-y-auto pr-1 space-y-1.5">
            <div
              v-for="a in pastureAnimals"
              :key="a.animalInstId"
              class="ui-subtle-panel flex items-center gap-3 rounded-lg px-3 py-2"
            >
              <span class="w-10 shrink-0 text-xs text-gray-400 font-mono">#{{ a.slotIndex }}</span>
              <span class="min-w-0 flex-1 truncate text-sm text-gray-700 dark:text-gray-200">{{ a.name }}</span>
              <span class="shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-300">{{ a.stageName }}</span>
              <span class="w-20 shrink-0 text-right text-xs" :class="a.canHarvest ? 'text-teal-500' : 'text-gray-400'">
                {{ a.canHarvest ? '可收获' : a.canFeed ? '待投喂' : a.readyInSec > 0 ? formatDuration(a.readyInSec) : '—' }}
              </span>
            </div>
          </div>
          <div v-else class="ui-subtle-panel flex flex-col items-center justify-center gap-2 rounded-lg p-10 text-center">
            <div class="i-carbon-catalog text-3xl text-gray-300" />
            <div class="text-sm text-gray-500">
              {{ pastureSummary.capacity === 0 ? '还没有牧场数据，进一次游戏里的牧场或到「牧场」板块刷新' : '栏位里还没有动物' }}
            </div>
          </div>
        </div>

        <!-- 餐厅分区主体：菜品槽位库存 -->
        <div v-if="showRestaurant" class="ui-card flex flex-1 flex-col">
          <h3 class="mb-3 flex items-center gap-2 text-lg font-medium">
            <div class="i-carbon-restaurant text-amber-500" />
            <span>餐厅菜品槽位</span>
            <span v-if="restaurantData?.created" class="ml-auto text-xs text-gray-400 font-normal">
              总库存 {{ restaurantData.dishSlots?.totalRemaining || 0 }} / {{ restaurantData.dishSlots?.totalCapacity || 0 }}
            </span>
          </h3>
          <div v-if="restaurantData?.created && restaurantAllSlots.length" class="max-h-[420px] overflow-y-auto pr-1 space-y-1.5">
            <div
              v-for="slot in restaurantAllSlots"
              :key="`${slot.slotType}-${slot.slotId}`"
              class="ui-subtle-panel flex items-center gap-3 rounded-lg px-3 py-2"
            >
              <span class="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">{{ slot.slotTypeLabel }} #{{ slot.slotId }}</span>
              <span class="min-w-0 flex-1 truncate text-sm text-gray-700 dark:text-gray-200">
                {{ !slot.unlocked ? '未解锁' : (slot.dishId > 0 ? (slot.dishName || `菜品 #${slot.dishId}`) : '未上架') }}
              </span>
              <span v-if="slot.soldOut" class="shrink-0 text-xs text-rose-500 font-medium">已售罄</span>
              <span v-else-if="slot.lowStock" class="shrink-0 text-xs text-amber-500 font-medium">低库存</span>
              <span class="w-16 shrink-0 text-right text-xs text-gray-500 font-mono">
                {{ slot.remaining }}/{{ slot.capacity }}
              </span>
            </div>
          </div>
          <div v-else class="ui-subtle-panel flex flex-col items-center justify-center gap-2 rounded-lg p-10 text-center">
            <div class="i-carbon-restaurant text-3xl text-gray-300" />
            <div class="text-sm text-gray-500">
              {{ restaurantData && !restaurantData.created ? '尚未开通餐厅，可前往「餐厅」板块开店' : '暂无餐厅菜品槽位数据' }}
            </div>
          </div>
        </div>
      </div>

      <div class="page-stack">
        <div v-if="showFarm" class="ui-card flex-1">
          <h3 class="mb-3 flex items-center gap-2 text-lg font-medium">
            <div class="i-carbon-sprout text-green-500" />
            <span>今日统计 · 农场</span>
          </h3>
          <div v-if="currentAccountDisconnected" class="ui-subtle-panel flex flex-col items-center justify-center gap-4 rounded-lg p-10 text-center text-gray-500">
            <div class="i-carbon-connection-signal-off text-4xl text-gray-400" />
            <div class="flex flex-col">
              <div class="text-lg text-gray-700 font-medium dark:text-gray-300">
                账号未登录
              </div>
              <div class="mt-1 text-sm text-gray-400">
                请先运行账号或检查网络连接。
              </div>
            </div>
          </div>
          <div v-else-if="!Object.keys(filteredOperations).length" class="ui-subtle-panel flex flex-col items-center justify-center gap-3 rounded-lg p-8 text-center">
            <div class="i-carbon-chart-column text-3xl text-gray-300" />
            <div class="text-sm text-gray-600 font-medium dark:text-gray-300">
              暂无主动作统计
            </div>
            <div class="text-xs text-gray-400">
              通常是刚启动、刚切换账号，或本轮巡查尚未完成。
            </div>
          </div>
          <div v-else class="grid grid-cols-2 gap-2 2xl:gap-3">
            <div
              v-for="(val, key) in farmOperations"
              :key="key"
              class="ui-subtle-panel flex items-center justify-between rounded-lg px-3 py-2"
            >
              <div class="flex items-center gap-2">
                <div class="text-base 2xl:text-lg" :class="[getOpIcon(key), getOpColor(key)]" />
                <div class="text-xs text-gray-500 2xl:text-sm">
                  {{ getOpName(key) }}
                </div>
              </div>
              <div class="text-sm font-bold 2xl:text-base">
                {{ val }}
              </div>
            </div>
          </div>
        </div>

        <!-- 今日摘要 · 餐厅 -->
        <div v-if="showRestaurant" class="ui-card flex-1">
          <h3 class="mb-3 flex items-center gap-2 text-lg font-medium">
            <div class="i-carbon-restaurant text-amber-500" />
            <span>经营摘要 · 餐厅</span>
          </h3>
          <div v-if="!restaurantData?.created" class="ui-subtle-panel flex flex-col items-center justify-center gap-3 rounded-lg p-8 text-center">
            <div class="i-carbon-restaurant text-3xl text-gray-300" />
            <div class="text-sm text-gray-600 font-medium dark:text-gray-300">
              {{ restaurantData ? '当前账号尚未开通餐厅' : '正在等待餐厅数据' }}
            </div>
            <router-link to="/restaurant" class="text-xs text-amber-600 underline dark:text-amber-400">
              前往餐厅板块 →
            </router-link>
          </div>
          <div v-else class="grid grid-cols-2 gap-2 2xl:gap-3">
            <div class="ui-subtle-panel flex items-center justify-between rounded-lg px-3 py-2">
              <span class="text-xs text-gray-500">装扮等级 / 总分</span>
              <span class="text-sm font-bold text-amber-600 dark:text-amber-400">Lv.{{ restaurantData.score?.decorLevel || 0 }} · {{ restaurantData.score?.totalScore || 0 }}</span>
            </div>
            <div class="ui-subtle-panel flex items-center justify-between rounded-lg px-3 py-2">
              <span class="text-xs text-gray-500">每小时经验</span>
              <span class="text-sm font-bold text-emerald-600 dark:text-emerald-400">{{ restaurantData.forecast?.expPerHour || 0 }}</span>
            </div>
            <div class="ui-subtle-panel flex items-center justify-between rounded-lg px-3 py-2">
              <span class="text-xs text-gray-500">菜谱掌握 / 可研</span>
              <span class="text-sm font-bold">{{ restaurantData.cuisine?.masteredCount || 0 }} / {{ restaurantData.cuisine?.researchableCount || 0 }}</span>
            </div>
            <div class="ui-subtle-panel flex items-center justify-between rounded-lg px-3 py-2">
              <span class="text-xs text-gray-500">在岗员工</span>
              <span class="text-sm font-bold">{{ restaurantData.staffs?.length || 0 }}/{{ restaurantData.maxStaffs || 0 }}</span>
            </div>
            <div class="ui-subtle-panel flex items-center justify-between rounded-lg px-3 py-2">
              <span class="text-xs text-gray-500">外派学艺 / 偷师</span>
              <span class="text-sm font-bold">{{ restaurantData.study?.activeCount || 0 }} / {{ restaurantData.learners?.length || 0 }}</span>
            </div>
            <div class="ui-subtle-panel flex items-center justify-between rounded-lg px-3 py-2">
              <span class="text-xs text-gray-500">每日礼包 / 分享</span>
              <span class="text-sm font-bold">{{ restaurantData.daily?.benefit?.done ? '已领' : '待领' }} / {{ restaurantData.daily?.share?.done ? '已领' : '待领' }}</span>
            </div>
          </div>
        </div>

        <!-- 今日统计 · 牧场 -->
        <div v-if="showPasture" class="ui-card flex-1">
          <h3 class="mb-3 flex items-center gap-2 text-lg font-medium">
            <div class="i-carbon-home text-teal-500" />
            <span>今日统计 · 牧场</span>
          </h3>
          <div v-if="currentAccountDisconnected" class="ui-subtle-panel flex flex-col items-center justify-center gap-4 rounded-lg p-10 text-center text-gray-500">
            <div class="i-carbon-connection-signal-off text-4xl text-gray-400" />
            <div class="flex flex-col">
              <div class="text-lg text-gray-700 font-medium dark:text-gray-300">
                账号未登录
              </div>
              <div class="mt-1 text-sm text-gray-400">
                请先运行账号或检查网络连接。
              </div>
            </div>
          </div>
          <div v-else-if="!Object.keys(pastureOperations).length" class="ui-subtle-panel flex flex-col items-center justify-center gap-3 rounded-lg p-8 text-center">
            <div class="i-carbon-chart-column text-3xl text-gray-300" />
            <div class="text-sm text-gray-600 font-medium dark:text-gray-300">
              今天牧场还没有动作
            </div>
            <div class="text-xs text-gray-400">
              收获、投喂、清理、抚摸、补栏、补草、偷取都会记在这里。
            </div>
          </div>
          <div v-else class="grid grid-cols-2 gap-2 2xl:gap-3">
            <div
              v-for="(val, key) in pastureOperations"
              :key="key"
              class="ui-subtle-panel flex items-center justify-between rounded-lg px-3 py-2"
            >
              <div class="flex items-center gap-2">
                <div class="text-base 2xl:text-lg" :class="[getOpIcon(key), getOpColor(key)]" />
                <div class="text-xs text-gray-500 2xl:text-sm">
                  {{ getOpName(key) }}
                </div>
              </div>
              <div class="text-sm font-bold 2xl:text-base">
                {{ val }}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div v-if="showFarm && watchlistRipe.length" class="ui-card w-full">
        <h3 class="mb-3 flex items-center gap-2 text-lg font-medium">
          <div class="i-carbon-star-filled text-yellow-500" />
          <span>重点监控</span>
          <span class="ml-auto text-xs text-gray-400 font-normal">常态低频；确认施肥后自动进入抢收监控</span>
        </h3>
        <div class="space-y-1.5">
          <div
            v-for="item in watchlistRipe"
            :key="item.gid"
            class="ui-subtle-panel flex items-center justify-between rounded-lg px-3 py-2"
          >
            <div class="min-w-0 flex items-center gap-2">
              <span class="truncate text-sm text-gray-700 dark:text-gray-200">{{ item.name }}</span>
              <span
                v-if="item.inWindow"
                class="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 text-xs text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"
                :title="`已进入 ${watchlistWindowMinutes} 分钟成熟观察窗口；仅确认施肥后切换抢收监控并放宽门限`"
              >成熟观察</span>
            </div>
            <div class="text-sm font-bold font-mono" :class="item.inWindow ? 'text-emerald-500' : 'text-gray-500'">
              {{ item.remainSec > 0 ? formatDuration(item.remainSec) : '已成熟，抢收中' }}
            </div>
          </div>
        </div>
      </div>

      <div class="ui-card w-full">
        <h3 class="mb-3 flex items-center gap-2 text-lg font-medium">
          <div class="i-carbon-list-checked" />
          <span>今日事件</span>
          <div class="ml-auto flex flex-wrap items-center justify-end gap-2">
            <span class="text-xs text-gray-400 font-normal">仅保留当天</span>
            <BaseButton
              variant="secondary"
              size="sm"
              :loading="downloadingDailyEvents"
              :disabled="!currentAccountId"
              title="下载可分享的脱敏日志"
              @click="downloadDailyEventLog"
            >
              <div class="i-carbon-download mr-1" />
              下载日志
            </BaseButton>
            <BaseButton
              variant="secondary"
              size="sm"
              :loading="downloadingStealEvents"
              :disabled="!currentAccountId"
              title="仅导出偷菜和被偷事件，并保留好友昵称"
              @click="downloadStealEventLog"
            >
              <div class="i-carbon-download mr-1" />
              偷菜/被偷日志
            </BaseButton>
          </div>
        </h3>
        <div v-if="!dailyEvents.length" class="ui-subtle-panel rounded-lg p-6 text-center text-sm text-gray-400">
          今天还没有记录到事件
        </div>
        <div v-else class="max-h-80 overflow-y-auto pr-1 space-y-1.5">
          <div
            v-for="ev in [...dailyEvents].reverse()"
            :key="`${ev.at}-${ev.type}`"
            class="ui-subtle-panel flex items-start gap-2 rounded-lg px-3 py-1.5"
          >
            <span class="shrink-0 text-xs text-gray-400 font-mono">{{ formatEventTime(ev.at) }}</span>
            <span
              v-if="EVENT_TYPE_LABELS[ev.type] || ev.level !== 'info'"
              class="shrink-0 rounded px-1.5 py-0.5 text-xs"
              :class="ev.level === 'error' ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300' : ev.level === 'warn' ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300' : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'"
            >{{ EVENT_TYPE_LABELS[ev.type] || ev.type }}</span>
            <span class="min-w-0 flex-1 break-all text-xs" :class="EVENT_LEVEL_STYLE[ev.level] || EVENT_LEVEL_STYLE.info">
              {{ ev.message }}<span v-if="ev.count && ev.count > 1" class="ml-1 text-gray-400">×{{ ev.count }}</span>
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>

  <AccountModal
    :show="showReloginModal"
    :edit-data="currentAccount"
    initial-tab="wx"
    @close="showReloginModal = false"
    @saved="onAccountSaved"
  />
</template>

<style scoped>
.dashboard-metrics, .dashboard-columns, .resource-row {
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space);
}
.dashboard-columns > *, .log-filters > *, .timer-cell { min-width: 0; }
.dashboard-columns > :nth-child(n+3), .timer-card:only-child { grid-column: 1 / -1; }
.dashboard .farm-profile {
  padding: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.profile-scene { position: relative; isolation: isolate; flex: 1; display: grid; align-items: center; overflow: hidden; }
.profile-scene .farm-landscape {
  position: absolute;
  inset: 0 0 0 auto;
  height: 100%;
  width: auto;
  max-width: none;
  z-index: -2;
  mask-image: linear-gradient(90deg, transparent, black 56%);
}

.profile-content {
  min-width: 0;
  width: 62%;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  padding: var(--space);
}
.profile-content .text-xl { font-size: var(--title); line-height: 1.3; letter-spacing: -.025em; }
.profile-content .text-xs { color: var(--text-secondary); }
.profile-content button { border-radius: 8px; color: var(--accent-ink); background: var(--accent-soft); padding: 4px 8px; }
.profile-content button:hover { background: var(--surface-1); }
.experience { max-width: 320px; }
.experience .h-full { background: var(--theme-primary); }
.experience-ranch .ranch-exp-bar { background: #14b8a6; }
.experience-restaurant .restaurant-exp-bar { background: #d97706; }
.asset-grid {
  grid-template-columns: repeat(4, minmax(0,1fr));
  padding: 16px var(--space);
  border-top: 1px solid var(--surface-border);
}
.asset-grid > div + div { border-left: 1px solid var(--surface-border); padding-left: 16px; }
.asset-grid.asset-grid-6 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  row-gap: 14px;
}
.asset-grid.asset-grid-6 > div:nth-child(3n + 1) { border-left: 0; padding-left: 0; }
.asset-grid.asset-grid-6 > div:nth-child(n + 4) {
  border-top: 1px solid var(--surface-border);
  padding-top: 12px;
}
.asset-grid [class^="i-"] { font-size: 16px; }
.asset-grid .text-2xl {
  color: var(--theme-text);
  font-size: var(--section);
  line-height: 1.4;
  overflow-wrap: anywhere;
  margin-top: 4px;
}
.timer-grid { flex: 1; display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 12px; }
.timer-cell {
  background: var(--glass-inset);
  box-shadow: inset 0 1px 4px var(--surface-border), 0 1px var(--glass-shine);
  border-radius: 12px;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  font-size: .875rem;
}
.timer-cell > div:first-child { flex-wrap: wrap; }
.timer-cell .font-mono { font-family: inherit; font-size: var(--section); letter-spacing: -.02em; overflow-wrap: anywhere; }
.timer-cell:only-child, .timer-cell:nth-child(3):last-child { grid-column: 1 / -1; flex-direction: row; align-items: center; justify-content: space-between; }
@media (min-width: 540px) {
  .pasture-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
.inventory { display: flex; align-items: center; gap: var(--space); }
.inventory > div { flex: 1; }
.inventory > div + div { padding-left: var(--space); border-left: 1px solid var(--surface-border); }
.inventory .text-sm { font-size: var(--label); font-weight: 600; color: var(--theme-text); margin-bottom: 16px; }
.inventory .font-bold { font-size: var(--label); margin-top: 4px; overflow-wrap: anywhere; }
.inventory .text-sm [class^="i-"] { color: var(--accent-ink); }
.inventory .text-xs, .asset-grid .text-xs { color: var(--muted-text); font-size: .8125rem; }
.resource-row { grid-template-columns: repeat(auto-fit, minmax(min(100%, 456px), 1fr)); }
@media (min-width: 960px) {
  .pasture-overview:only-child .pasture-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); }
}
.log-filters {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  align-items: stretch;
}
.log-filters > * { width: auto; }
@media (min-width: 768px) {
  .log-filters { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .dashboard-columns { grid-template-columns: minmax(0, 1fr) minmax(288px, 33%); }
}
@media (min-width: 960px) {
  .dashboard-metrics { grid-template-columns: minmax(0, 1fr) minmax(340px, 33%); }
}
@media (min-width: 1200px) {
  .log-filters { grid-template-columns: repeat(4, minmax(0, 1fr)) 44px auto; }
}
@media (max-width: 767px) {
  .dashboard > .page-heading-row { align-items: flex-start; }
  .profile-scene {
    --scene-height: clamp(180px, 40vw, 236px);
    align-items: start;
    padding-bottom: calc(var(--scene-height) * .8);
  }
  .profile-content { width: 100%; }
  .profile-content button { min-height: 36px; }
  .profile-scene .farm-landscape {
    inset: auto 0 0 auto;
    height: var(--scene-height);
    mask-image: linear-gradient(180deg, transparent, black 32%), linear-gradient(90deg, transparent, black 48px);
    mask-composite: intersect;
  }

  .asset-grid,
  .asset-grid.asset-grid-6 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .asset-grid > div:nth-child(odd),
  .asset-grid.asset-grid-6 > div:nth-child(odd) { border-left: 0; padding-left: 0; }
  .asset-grid > div:nth-child(even),
  .asset-grid.asset-grid-6 > div:nth-child(even) { border-left: 1px solid var(--surface-border); padding-left: 16px; }
  .asset-grid > div:nth-child(n + 3),
  .asset-grid.asset-grid-6 > div:nth-child(n + 3) { border-top: 1px solid var(--surface-border); padding-top: 12px; }
  .inventory { flex-direction: column; align-items: stretch; }
  .inventory > div + div { padding: 16px 0 0; border: 0; border-top: 1px solid var(--surface-border); }
  .timer-cell { padding: 12px; }
}
</style>
