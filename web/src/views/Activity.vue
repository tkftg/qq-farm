<script setup lang="ts">
// 历史退役记录（仅留定位，旧实现均已移除或归档）：
//   - 2026-10-09 星砂 / 七夕类旧活动页面停用（历史协议解析仍在 activity 服务里）
//   - 2026-10-15 S3 萌宠 / 秋祈良愿 / 快乐不独享 随 S4 轮换下架
//   - 2026-11-16 奶茶热销中（S4）结算期结束后退役（core/archive/milk-tea/）
import type { RestaurantActivitySubKey } from '@/components/activity/RestaurantActivitiesPanel.vue'
import type { InviteGiftQueryKind, MapleMarketQueryKind, SnowAutomationKey } from '@/stores/activity'
import { useNow } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import InviteGiftActivityPanel from '@/components/activity/InviteGiftActivityPanel.vue'
import MapleMarketActivityPanel from '@/components/activity/MapleMarketActivityPanel.vue'
import PlumWineActivityPanel from '@/components/activity/PlumWineActivityPanel.vue'
import RestaurantActivitiesPanel from '@/components/activity/RestaurantActivitiesPanel.vue'
import SnowVillageActivityPanel from '@/components/activity/SnowVillageActivityPanel.vue'
import TravelBattlePassPanel from '@/components/activity/TravelBattlePassPanel.vue'
import AdminActivityUpdatePanel from '@/components/admin/AdminActivityUpdatePanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountStore } from '@/stores/account'
import { useActivityStore } from '@/stores/activity'
import { useRestaurantStore } from '@/stores/restaurant'
import { useSettingStore } from '@/stores/setting'
import { useUserStore } from '@/stores/user'

const route = useRoute()
const accountStore = useAccountStore()
const activityStore = useActivityStore()
const restaurantStore = useRestaurantStore()
const settingStore = useSettingStore()
const userStore = useUserStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { settings } = storeToRefs(settingStore)
const { activities: restaurantActivities, subLoading: restaurantActLoading } = storeToRefs(restaurantStore)
const {
  mapleMarketActivity,
  mapleMarketLoading,
  mapleMarketError,
  mapleMarketRetired,
  mapleMarketOperating,
  mapleMarketQueries,
  travelBattlePassActivity,
  travelBattlePassLoading,
  travelBattlePassError,
  travelBattlePassRetired,
  travelBattlePassOperating,
  plumWineActivity,
  plumWineLoading,
  plumWineError,
  plumWineRetired,
  plumWineOperating,
  snowVillageActivity,
  snowVillageLoading,
  snowVillageError,
  snowVillageRetired,
  snowVillageOperating,
  inviteGiftActivity,
  inviteGiftLoading,
  inviteGiftError,
  inviteGiftRetired,
  inviteGiftOperating,
  inviteGiftQueries,
} = storeToRefs(activityStore)

type ActivityModuleKey = 'farm' | 'restaurant' | 'pet-travel'
type ActivityTabKey = 'snow-village' | 'plum-wine' | 'invite-gift' | 'travel-battle-pass' | 'maple-market'

const activeModule = ref<ActivityModuleKey>('farm')
const activeTab = ref<ActivityTabKey>('snow-village')
const activeRestaurantSubKey = ref<RestaurantActivitySubKey>('all')
const showExpiredActivities = ref(false)
const showActivityAnalysis = ref(false)
const actionFeedback = ref<{ ok: boolean, message: string } | null>(null)
const mapleAutoSaving = ref(false)
const travelAutoSaving = ref(false)
const plumWineAutoSaving = ref(false)
const snowVillageAutoSaving = ref(false)
const snowVillageHistory = ref<any[] | undefined>(undefined)
const snowVillageShareLogs = ref<any[] | undefined>(undefined)
let autoRefreshTimer: ReturnType<typeof setTimeout> | null = null
let isUnmounted = false

const now = useNow({ interval: 10000 })

// 未下发、未开始与已结束分开处理，避免将未开放的活动列入历史。
function activityState(activity: {
  onlineFound?: boolean
  timing: { phase: string, startTime?: number, beginTime?: number, endTime: number }
} | null, retired: { reason: string } | null) {
  if (retired)
    return retired.reason === 'expired' ? 'ended' : 'hidden'
  if (!activity?.timing)
    return 'hidden'
  const sec = Math.floor(now.value.getTime() / 1000)
  const { phase, startTime, beginTime, endTime } = activity.timing
  if (phase === 'ended' || (endTime > 0 && sec >= endTime))
    return 'ended'
  if (activity.onlineFound === false || sec < (beginTime || startTime || 0)
    || !['active', 'open', 'settling'].includes(phase)) {
    return 'hidden'
  }
  return 'open'
}

// 等待开场时面板未挂载，跨过开始时间后由活动中心重新读取一次。
watch(now, (current, previous) => {
  const begin = snowVillageActivity.value?.timing?.beginTime
  if (currentAccountId.value && begin && !snowVillageLoading.value
    && previous.getTime() < begin * 1000 && current.getTime() >= begin * 1000) {
    void activityStore.fetchSnowVillageActivity(currentAccountId.value, { force: true })
  }
})

const allTabs = computed(() => [
  {
    key: 'snow-village' as ActivityTabKey,
    module: 'farm' as ActivityModuleKey,
    moduleLabel: '农场',
    label: '雪乡围炉',
    icon: 'i-carbon-snow-scattered',
    badge: snowVillageActivity.value?.shareReward?.open && snowVillageActivity.value.shareReward.hasClaimableMilestone
      ? '可领'
      : (snowVillageActivity.value?.farmCheck?.snowMutatedCount || 0) > 0
          ? `变异${snowVillageActivity.value?.farmCheck?.snowMutatedCount}`
          : '',
    state: activityState(snowVillageActivity.value, snowVillageRetired.value),
    error: snowVillageError.value,
    loading: snowVillageLoading.value,
  },
  {
    key: 'plum-wine' as ActivityTabKey,
    module: 'farm' as ActivityModuleKey,
    moduleLabel: '农场',
    label: '琼酿换万金',
    icon: 'i-carbon-drink-02',
    badge: plumWineActivity.value?.dailySignin?.claimable ? '可领' : '',
    state: activityState(plumWineActivity.value, plumWineRetired.value),
    error: plumWineError.value,
    loading: plumWineLoading.value,
  },
  {
    key: 'invite-gift' as ActivityTabKey,
    module: 'farm' as ActivityModuleKey,
    moduleLabel: '农场',
    label: '邀友兑好礼',
    icon: 'i-carbon-user-follow',
    badge: inviteGiftActivity.value?.inviteGift?.hasClaimable
      ? String(inviteGiftActivity.value.inviteGift.claimableTierCount)
      : '',
    state: activityState(inviteGiftActivity.value, inviteGiftRetired.value),
    error: inviteGiftError.value,
    loading: inviteGiftLoading.value,
  },
  {
    key: 'maple-market' as ActivityTabKey,
    module: 'farm' as ActivityModuleKey,
    moduleLabel: '农场',
    label: '以薯换福',
    icon: 'i-carbon-gift',
    badge: '',
    state: activityState(mapleMarketActivity.value, mapleMarketRetired.value),
    error: mapleMarketError.value,
    loading: mapleMarketLoading.value,
  },
  {
    key: 'travel-battle-pass' as ActivityTabKey,
    module: 'pet-travel' as ActivityModuleKey,
    moduleLabel: '宠物旅行',
    label: '川蜀纪行',
    icon: 'i-carbon-compass',
    badge: travelBattlePassActivity.value?.fund?.hasClaimable
      ? String(travelBattlePassActivity.value.fund.claimableTierCount)
      : '',
    state: activityState(travelBattlePassActivity.value, travelBattlePassRetired.value),
    error: travelBattlePassError.value,
    loading: travelBattlePassLoading.value,
  },
])

const restaurantSubTabs = computed(() => [
  {
    key: 'all' as RestaurantActivitySubKey,
    label: '全部餐厅活动',
    claimable: 0,
  },
  {
    key: 'opening-signin' as RestaurantActivitySubKey,
    label: '开业大吉',
    claimable: Number(restaurantActivities.value?.openingSignin?.claimableCount || 0),
  },
  {
    key: 'boom-plan' as RestaurantActivitySubKey,
    label: '爆单计划',
    claimable: Number(restaurantActivities.value?.boomPlan?.claimableCount || 0)
      + Number(restaurantActivities.value?.boomPlan?.pendingGifts?.length || 0),
  },
  {
    key: 'reunion' as RestaurantActivitySubKey,
    label: '餐厅相聚',
    claimable: Number(restaurantActivities.value?.reunion?.claimableCount || 0),
  },
  {
    key: 'newbie-redpack' as RestaurantActivitySubKey,
    label: '新手红包',
    claimable: Number(restaurantActivities.value?.newbieRedpack?.claimableCount || 0),
  },
])

const restaurantClaimableTotal = computed(() =>
  restaurantSubTabs.value.reduce((acc, item) => acc + item.claimable, 0),
)

const moduleSections = computed(() => {
  const farmOpen = allTabs.value.filter(t => t.module === 'farm' && (t.state === 'open' || (showExpiredActivities.value && t.state === 'ended')))
  const travelOpen = allTabs.value.filter(t => t.module === 'pet-travel' && (t.state === 'open' || (showExpiredActivities.value && t.state === 'ended')))
  const farmHasClaim = farmOpen.some(t => Boolean(t.badge))
  const travelHasClaim = travelOpen.some(t => Boolean(t.badge))
  const rstActiveCount = [
    restaurantActivities.value?.openingSignin?.found,
    restaurantActivities.value?.boomPlan?.found,
    restaurantActivities.value?.reunion?.found,
    restaurantActivities.value?.newbieRedpack?.found,
  ].filter(Boolean).length

  return [
    {
      key: 'farm' as ActivityModuleKey,
      label: '农场活动',
      icon: 'i-carbon-sprout',
      count: farmOpen.length,
      badge: farmHasClaim ? '有可领' : '',
      tone: 'text-emerald-600 dark:text-emerald-400',
    },
    {
      key: 'restaurant' as ActivityModuleKey,
      label: '餐厅活动',
      icon: 'i-carbon-restaurant',
      count: rstActiveCount,
      badge: restaurantClaimableTotal.value > 0 ? `可领${restaurantClaimableTotal.value}` : '',
      tone: 'text-amber-600 dark:text-amber-400',
    },
    {
      key: 'pet-travel' as ActivityModuleKey,
      label: '宠物旅行活动',
      icon: 'i-carbon-compass',
      count: travelOpen.length,
      badge: travelHasClaim ? '有可领' : '',
      tone: 'text-sky-600 dark:text-sky-400',
    },
  ]
})

const hiddenExpiredCount = computed(() => allTabs.value.filter(t => t.module === activeModule.value && t.state === 'ended').length)
const failedTabs = computed(() => allTabs.value.filter(t => t.module === activeModule.value && t.error && !t.loading))
const visibleTabs = computed(() => allTabs.value.filter(t =>
  t.module === activeModule.value
  && (t.state === 'open' || (showExpiredActivities.value && t.state === 'ended')),
))
const selectedTab = computed(() => visibleTabs.value.find(t => t.key === activeTab.value))
const anyActivityLoading = computed(() => allTabs.value.some(t => t.loading) || restaurantActLoading.value)
const pickerGridClass = computed(() => {
  const count = visibleTabs.value.length
  if (count <= 1)
    return 'grid-cols-1 sm:max-w-xs'
  if (count === 2)
    return 'grid-cols-2 sm:max-w-xl'
  if (count === 3)
    return 'grid-cols-2 lg:grid-cols-3'
  return 'grid-cols-2 lg:grid-cols-4'
})

watch(() => route.query.module, (mod) => {
  const val = String(mod || '').trim()
  if (val === 'farm' || val === 'restaurant' || val === 'pet-travel')
    activeModule.value = val
}, { immediate: true })

watch([visibleTabs, activeModule], ([tabs]) => {
  if (!tabs.length)
    return
  if (!tabs.some(t => t.key === activeTab.value))
    activeTab.value = tabs[0]!.key
}, { immediate: true })

function clearAutoRefreshTimer() {
  if (autoRefreshTimer) {
    clearTimeout(autoRefreshTimer)
    autoRefreshTimer = null
  }
}

async function loadAllActivities(accountId: string, options: { force?: boolean } = {}) {
  await Promise.all([
    activityStore.fetchSnowVillageActivity(accountId, options),
    activityStore.fetchPlumWineActivity(accountId, options),
    activityStore.fetchInviteGiftActivity(accountId, options),
    activityStore.fetchTravelBattlePassActivity(accountId, options),
    activityStore.fetchMapleMarketActivity(accountId, options),
    restaurantStore.fetchSubPanel(accountId, 'activities'),
  ])
}

function refreshAll() {
  if (!currentAccountId.value || anyActivityLoading.value)
    return
  actionFeedback.value = null
  void loadAllActivities(currentAccountId.value, { force: true })
}

watch(userStore, () => {
  if (!userStore.isAdmin)
    showActivityAnalysis.value = false
}, { immediate: true })

watch(currentAccountId, (id) => {
  clearAutoRefreshTimer()
  actionFeedback.value = null
  showExpiredActivities.value = false
  snowVillageHistory.value = undefined
  snowVillageShareLogs.value = undefined
  activityStore.clearActivityData()
  if (id) {
    void loadAllActivities(id)
    void settingStore.fetchSettings(id)
  }
}, { immediate: true })

onBeforeUnmount(() => {
  isUnmounted = true
  clearAutoRefreshTimer()
  showActivityAnalysis.value = false
  activityStore.cancelActivityReads()
})

onMounted(() => {
  if (
    currentAccountId.value
    && !snowVillageActivity.value
    && !snowVillageLoading.value
    && !plumWineActivity.value
    && !plumWineLoading.value
    && !inviteGiftActivity.value
    && !inviteGiftLoading.value
    && !travelBattlePassActivity.value
    && !travelBattlePassLoading.value
    && !mapleMarketActivity.value
    && !mapleMarketLoading.value
  ) {
    void loadAllActivities(currentAccountId.value)
    void settingStore.fetchSettings(currentAccountId.value)
  }
})

function refreshActivity() {
  if (!currentAccountId.value)
    return
  actionFeedback.value = null
  if (activeModule.value === 'restaurant') {
    void restaurantStore.fetchSubPanel(currentAccountId.value, 'activities')
    return
  }
  if (!visibleTabs.value.length) {
    void loadAllActivities(currentAccountId.value, { force: true })
    return
  }
  if (activeTab.value === 'snow-village') {
    void activityStore.fetchSnowVillageActivity(currentAccountId.value, { force: true })
    return
  }
  if (activeTab.value === 'plum-wine') {
    void activityStore.fetchPlumWineActivity(currentAccountId.value, { force: true })
    return
  }
  if (activeTab.value === 'invite-gift') {
    void activityStore.fetchInviteGiftActivity(currentAccountId.value, { force: true })
    return
  }
  if (activeTab.value === 'travel-battle-pass') {
    void activityStore.fetchTravelBattlePassActivity(currentAccountId.value, { force: true })
    return
  }
  void activityStore.fetchMapleMarketActivity(currentAccountId.value, { force: true })
}

function handleQuery(kind: MapleMarketQueryKind, params: Record<string, unknown>) {
  if (!currentAccountId.value)
    return
  void activityStore.queryMapleMarket(currentAccountId.value, kind, params)
}

async function handleOperate(action: string, input: Record<string, unknown>) {
  if (!currentAccountId.value)
    return
  actionFeedback.value = null
  const result = await activityStore.operateMapleMarket(currentAccountId.value, action, input)
  if ((result as any)?.cancelled)
    return
  actionFeedback.value = {
    ok: result?.ok === true,
    message: String((result as any)?.message || (result as any)?.error || (result?.ok ? '操作成功' : '操作失败')),
  }
}

async function handleTravelOperate(action: string, input: Record<string, unknown>) {
  if (!currentAccountId.value)
    return
  actionFeedback.value = null
  const result = await activityStore.operateTravelBattlePass(currentAccountId.value, action, input)
  if ((result as any)?.cancelled)
    return
  actionFeedback.value = {
    ok: result?.ok === true,
    message: String((result as any)?.message || (result as any)?.error || (result?.ok ? '操作成功' : '操作失败')),
  }
}

async function handlePlumWineOperate(action: string, input: Record<string, unknown>) {
  if (!currentAccountId.value)
    return
  actionFeedback.value = null
  const result = await activityStore.operatePlumWine(currentAccountId.value, action, input)
  if ((result as any)?.cancelled)
    return
  actionFeedback.value = {
    ok: result?.ok === true,
    message: String((result as any)?.message || (result as any)?.error || (result?.ok ? '操作成功' : '操作失败')),
  }
}

async function handleSnowVillageOperate(action: string, input: Record<string, unknown>) {
  if (!currentAccountId.value)
    return
  actionFeedback.value = null
  const result = await activityStore.operateSnowVillage(currentAccountId.value, action, input)
  if ((result as any)?.cancelled)
    return
  if (result?.ok && action === 'getHistory') {
    snowVillageHistory.value = Array.isArray((result as any).records) ? (result as any).records : []
  }
  if (result?.ok && action === 'getShareLogs') {
    snowVillageShareLogs.value = Array.isArray((result as any).logs) ? (result as any).logs : []
  }
  actionFeedback.value = {
    ok: result?.ok === true,
    message: String((result as any)?.message || (result as any)?.error || (result?.ok ? '操作成功' : '操作失败')),
  }
  return result
}

async function handleToggleSnowVillageAuto(value: boolean, key: SnowAutomationKey | 'snow_village_auto_claim_milestones' = 'snow_village_auto_claim_milestones') {
  const accountId = currentAccountId.value
  if (!accountId || snowVillageAutoSaving.value)
    return
  snowVillageAutoSaving.value = true
  actionFeedback.value = null
  try {
    const res = await settingStore.updateAutomation(accountId, { [key]: value })
    if (currentAccountId.value !== accountId)
      return
    if (!res.ok) {
      actionFeedback.value = {
        ok: false,
        message: String(res.error || '保存雪乡自动化设置失败'),
      }
      return
    }
    actionFeedback.value = {
      ok: true,
      message: value ? '雪乡自动化选项已开启' : '雪乡自动化选项已关闭',
    }
    if (value) {
      clearAutoRefreshTimer()
      autoRefreshTimer = setTimeout(() => {
        autoRefreshTimer = null
        if (!isUnmounted && currentAccountId.value === accountId)
          void activityStore.fetchSnowVillageActivity(accountId, { force: true })
      }, 2500)
    }
  }
  finally {
    snowVillageAutoSaving.value = false
  }
}

async function handleTogglePlumWineAuto(value: boolean) {
  const accountId = currentAccountId.value
  if (!accountId || plumWineAutoSaving.value)
    return
  plumWineAutoSaving.value = true
  actionFeedback.value = null
  try {
    const res = await settingStore.updateAutomation(accountId, { plum_wine_auto_claim_seed: value })
    if (!res.ok) {
      actionFeedback.value = {
        ok: false,
        message: String(res.error || '保存每日自动领种开关失败'),
      }
      return
    }
    actionFeedback.value = {
      ok: true,
      message: value
        ? '已开启「每日自动领取黑布林种子」，若今日尚未领取将在数秒内自动处理'
        : '已关闭「每日自动领取黑布林种子」',
    }
    if (value) {
      clearAutoRefreshTimer()
      autoRefreshTimer = setTimeout(() => {
        autoRefreshTimer = null
        if (!isUnmounted && currentAccountId.value === accountId)
          void activityStore.fetchPlumWineActivity(accountId, { force: true })
      }, 2500)
    }
  }
  finally {
    plumWineAutoSaving.value = false
  }
}

function handleInviteGiftQuery(kind: InviteGiftQueryKind) {
  if (!currentAccountId.value)
    return
  void activityStore.queryInviteGift(currentAccountId.value, kind)
}

async function handleInviteGiftOperate(action: string, input: Record<string, unknown>) {
  if (!currentAccountId.value)
    return
  actionFeedback.value = null
  const result = await activityStore.operateInviteGift(currentAccountId.value, action, input)
  if ((result as any)?.cancelled)
    return
  actionFeedback.value = {
    ok: result?.ok === true,
    message: String((result as any)?.message || (result as any)?.error || (result?.ok ? '操作成功' : '操作失败')),
  }
}

async function handleToggleMapleAuto(
  key: 'maple_market_auto_claim_seed' | 'maple_market_auto_share_boost',
  value: boolean,
) {
  const accountId = currentAccountId.value
  if (!accountId || mapleAutoSaving.value)
    return
  mapleAutoSaving.value = true
  actionFeedback.value = null
  try {
    const res = await settingStore.updateAutomation(accountId, { [key]: value })
    if (!res.ok) {
      actionFeedback.value = {
        ok: false,
        message: String(res.error || '保存每日自动开关失败'),
      }
      return
    }
    const label = key === 'maple_market_auto_claim_seed' ? '每日自动领取红薯种子' : '每日自动分享暴击价格'
    actionFeedback.value = {
      ok: true,
      message: value
        ? `已开启「${label}」，若今日尚未完成将在数秒内自动处理`
        : `已关闭「${label}」`,
    }
    if (value) {
      clearAutoRefreshTimer()
      autoRefreshTimer = setTimeout(() => {
        autoRefreshTimer = null
        if (!isUnmounted && currentAccountId.value === accountId)
          void activityStore.fetchMapleMarketActivity(accountId, { force: true })
      }, 2500)
    }
  }
  finally {
    mapleAutoSaving.value = false
  }
}

async function handleToggleTravelAuto(value: boolean) {
  const accountId = currentAccountId.value
  if (!accountId || travelAutoSaving.value)
    return
  travelAutoSaving.value = true
  actionFeedback.value = null
  try {
    const res = await settingStore.updateAutomation(accountId, { travel_battle_pass_auto_claim: value })
    if (!res.ok) {
      actionFeedback.value = {
        ok: false,
        message: String(res.error || '保存川蜀纪行自动领奖开关失败'),
      }
      return
    }
    actionFeedback.value = {
      ok: true,
      message: value
        ? '已开启「川蜀纪行自动领奖」，仅自动领取免费或已解锁进阶的达标奖励'
        : '已关闭「川蜀纪行自动领奖」',
    }
    if (value) {
      clearAutoRefreshTimer()
      autoRefreshTimer = setTimeout(() => {
        autoRefreshTimer = null
        if (!isUnmounted && currentAccountId.value === accountId)
          void activityStore.fetchTravelBattlePassActivity(accountId, { force: true })
      }, 2500)
    }
  }
  finally {
    travelAutoSaving.value = false
  }
}
</script>

<template>
  <section class="activity-page page-stack">
    <header>
      <div class="page-heading-row">
        <div class="min-w-0 flex items-center gap-3">
          <span class="section-icon">
            <span class="i-carbon-events" />
          </span>
          <div>
            <h1 class="font-bold">
              活动中心
            </h1>
            <div class="mt-1 text-sm text-gray-500">
              当前账号 {{ currentAccount?.name || '未选择' }} · 按农场、餐厅、宠物旅行板块分类管理限时活动
            </div>
          </div>
        </div>
        <div class="min-w-0 flex flex-wrap items-center gap-2">
          <BaseButton
            v-if="currentAccountId"
            variant="secondary"
            :loading="anyActivityLoading"
            @click="refreshAll"
          >
            <span class="i-carbon-renew mr-1.5" />
            刷新活动
          </BaseButton>
          <BaseButton
            v-if="currentAccountId && hiddenExpiredCount > 0"
            variant="secondary"
            @click="showExpiredActivities = !showExpiredActivities"
          >
            <span v-if="showExpiredActivities" class="i-carbon-view-off mr-1.5" />
            <span v-else class="i-carbon-view mr-1.5" />
            {{ showExpiredActivities ? '隐藏已过期' : `已过期 (${hiddenExpiredCount})` }}
          </BaseButton>
          <BaseButton v-if="userStore.isAdmin" variant="secondary" @click="showActivityAnalysis = true">
            <span class="i-carbon-analytics mr-1.5" />
            活动分析
          </BaseButton>
        </div>
      </div>
    </header>

    <div
      v-if="actionFeedback"
      class="flex items-center justify-between gap-2 rounded-lg px-4 py-2.5 text-sm"
      :class="actionFeedback.ok
        ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200'
        : 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300'"
    >
      <span>{{ actionFeedback.message }}</span>
      <button class="text-xs underline" @click="actionFeedback = null">
        关闭
      </button>
    </div>

    <div v-if="!currentAccountId" class="empty-state panel-frame p-10 text-center text-sm text-gray-500">
      请先选择账号，再查看活动数据。
    </div>
    <template v-else>
      <!-- 一级模块分类栏：农场活动 / 餐厅活动 / 宠物旅行活动 -->
      <div class="segmented activity-module-tabs">
        <button
          v-for="mod in moduleSections"
          :key="mod.key"
          type="button"
          :aria-pressed="activeModule === mod.key"
          @click="activeModule = mod.key"
        >
          <div class="flex items-center justify-center gap-2">
            <span class="text-lg" :class="[mod.icon, activeModule === mod.key ? 'text-white' : mod.tone]" />
            <span class="font-semibold">{{ mod.label }}</span>
            <span
              class="rounded-full px-1.5 py-0.5 text-[11px]"
              :class="activeModule === mod.key
                ? 'bg-white/25 text-white'
                : 'bg-gray-200/80 text-gray-600 dark:bg-gray-700 dark:text-gray-300'"
            >
              {{ mod.count }}
            </span>
            <span
              v-if="mod.badge"
              class="rounded-full bg-emerald-500 px-1.5 py-0.5 text-[11px] text-white font-medium"
            >
              {{ mod.badge }}
            </span>
          </div>
        </button>
      </div>

      <!-- 餐厅模块活动视图 -->
      <template v-if="activeModule === 'restaurant'">
        <div class="flex flex-wrap gap-2">
          <BaseButton
            v-for="sub in restaurantSubTabs"
            :key="sub.key"
            :aria-pressed="activeRestaurantSubKey === sub.key"
            :variant="activeRestaurantSubKey === sub.key ? 'primary' : 'secondary'"
            size="sm"
            @click="activeRestaurantSubKey = sub.key"
          >
            <span>{{ sub.label }}</span>
            <span
              v-if="sub.claimable > 0"
              class="ml-1.5 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[11px] text-white"
            >
              {{ sub.claimable }}
            </span>
          </BaseButton>
        </div>

        <RestaurantActivitiesPanel :active-sub-key="activeRestaurantSubKey" />
      </template>

      <!-- 农场 / 宠物旅行模块活动视图 -->
      <template v-else>
        <div v-if="failedTabs.length" class="panel-frame flex flex-wrap items-center justify-between gap-3 p-4 text-sm" role="alert">
          <div>
            <p v-for="tab in failedTabs" :key="tab.key">
              {{ tab.label }} · {{ tab.error }}
            </p>
          </div>
          <BaseButton size="sm" variant="secondary" :loading="anyActivityLoading" @click="refreshAll">
            重新读取
          </BaseButton>
        </div>
        <div v-if="visibleTabs.length" class="activity-picker grid gap-4" :class="pickerGridClass">
          <BaseButton
            v-for="tab in visibleTabs"
            :key="tab.key"
            :aria-pressed="activeTab === tab.key"
            variant="secondary"
            size="sm"
            @click="activeTab = tab.key"
          >
            <span class="mr-1.5 text-lg" :class="tab.icon" />
            <span class="mr-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold" :class="tab.module === 'farm' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'">
              {{ tab.moduleLabel }}
            </span>
            {{ tab.label }}
            <span
              v-if="tab.state === 'ended'"
              class="ml-1.5 rounded-full bg-gray-200 px-1.5 py-0.5 text-[11px] text-gray-600 dark:bg-gray-700 dark:text-gray-300"
            >
              已结束
            </span>
            <span
              v-else-if="tab.badge"
              class="ml-1.5 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[11px] text-white"
            >
              {{ tab.badge }}
            </span>
          </BaseButton>
        </div>

        <div v-if="!visibleTabs.length">
          <div v-if="anyActivityLoading" role="status" class="loading-state rounded-lg bg-white p-10 text-center text-sm text-gray-500 shadow dark:bg-gray-800">
            正在读取{{ activeModule === 'farm' ? '农场' : '宠物旅行' }}限时活动数据...
          </div>
          <div v-else-if="!failedTabs.length" class="empty-state panel-frame p-10 text-center text-sm text-gray-500">
            <p>当前「{{ activeModule === 'farm' ? '农场' : '宠物旅行' }}」板块暂无进行中的限时活动。</p>
          </div>
        </div>

        <div v-else-if="selectedTab?.state === 'ended'" class="empty-state panel-frame p-8 text-center text-sm">
          {{ selectedTab.label }} 已结束
        </div>
        <SnowVillageActivityPanel
          v-else-if="activeTab === 'snow-village' && snowVillageActivity"
          :key="currentAccountId"
          :activity="snowVillageActivity"
          :automation="settings?.automation"
          :request="handleSnowVillageOperate"
          :loading="snowVillageLoading"
          :operating="snowVillageOperating"
          :auto-claim-milestones="settings?.automation?.snow_village_auto_claim_milestones !== false"
          :auto-saving="snowVillageAutoSaving"
          :history-records="snowVillageHistory"
          :share-logs="snowVillageShareLogs"
          @option="handleToggleSnowVillageAuto"
          @refresh="refreshActivity"
          @operate="handleSnowVillageOperate"
          @toggle-auto="handleToggleSnowVillageAuto"
        />
        <PlumWineActivityPanel
          v-else-if="activeTab === 'plum-wine' && plumWineActivity"
          :activity="plumWineActivity"
          :loading="plumWineLoading"
          :operating="plumWineOperating"
          :auto-claim-seed="settings.automation.plum_wine_auto_claim_seed !== false"
          :auto-saving="plumWineAutoSaving"
          @refresh="refreshActivity"
          @operate="handlePlumWineOperate"
          @toggle-auto="handleTogglePlumWineAuto"
        />
        <InviteGiftActivityPanel
          v-else-if="activeTab === 'invite-gift' && inviteGiftActivity"
          :activity="inviteGiftActivity"
          :loading="inviteGiftLoading"
          :operating="inviteGiftOperating"
          :queries="inviteGiftQueries"
          @refresh="refreshActivity"
          @operate="handleInviteGiftOperate"
          @query="handleInviteGiftQuery"
        />
        <TravelBattlePassPanel
          v-else-if="activeTab === 'travel-battle-pass' && travelBattlePassActivity"
          :activity="travelBattlePassActivity"
          :loading="travelBattlePassLoading"
          :operating="travelBattlePassOperating"
          :auto-claim="settings.automation.travel_battle_pass_auto_claim === true"
          :auto-saving="travelAutoSaving"
          @refresh="refreshActivity"
          @operate="handleTravelOperate"
          @toggle-auto="handleToggleTravelAuto"
        />
        <MapleMarketActivityPanel
          v-else-if="activeTab === 'maple-market' && mapleMarketActivity"
          :activity="mapleMarketActivity"
          :loading="mapleMarketLoading"
          :operating="mapleMarketOperating"
          :queries="mapleMarketQueries"
          :auto-claim-seed="settings.automation.maple_market_auto_claim_seed === true"
          :auto-share-boost="settings.automation.maple_market_auto_share_boost === true"
          :auto-saving="mapleAutoSaving"
          @refresh="refreshActivity"
          @query="handleQuery"
          @operate="handleOperate"
          @toggle-auto="handleToggleMapleAuto"
        />
      </template>
    </template>

    <Teleport to="body">
      <div
        v-if="showActivityAnalysis"
        class="fixed inset-0 z-60 flex items-center justify-center bg-black/55 p-3 sm:p-6"
        role="dialog"
        aria-modal="true"
        aria-label="活动分析"
        @click.self="showActivityAnalysis = false"
      >
        <div class="max-h-[92vh] max-w-7xl w-full flex flex-col overflow-hidden rounded-xl bg-white shadow-2xl dark:bg-gray-800">
          <header class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-4 py-3 dark:border-gray-700">
            <div>
              <h2 class="text-gray-900 font-semibold dark:text-white">
                活动分析
              </h2>
              <p class="mt-0.5 text-xs text-gray-500">
                在线发现未适配活动并读取只读活动树
              </p>
            </div>
            <div class="min-w-0 flex items-center gap-3">
              <button
                class="grid h-9 w-9 place-items-center rounded-lg text-gray-500 transition hover:bg-gray-100 dark:hover:bg-gray-700"
                aria-label="关闭活动分析"
                @click="showActivityAnalysis = false"
              >
                <span class="i-carbon-close text-xl" />
              </button>
            </div>
          </header>
          <div class="min-h-0 flex-1 overflow-y-auto p-4">
            <AdminActivityUpdatePanel />
          </div>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.activity-module-tabs {
  width: 100%;
  padding: 6px;
  gap: 6px;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.activity-module-tabs button {
  min-height: 44px;
  padding: 6px 10px;
}
.activity-module-tabs button[aria-pressed='true'] {
  color: white;
  background: var(--theme-gradient);
  box-shadow: var(--button-shadow);
}
@media (max-width: 639px) {
  .activity-module-tabs {
    grid-template-columns: 1fr;
  }
}
.activity-picker :deep(button) {
  min-height: 64px;
  justify-content: flex-start;
  padding-inline: var(--space);
  font-size: var(--label);
  border-radius: var(--radius);
  box-shadow: var(--surface-shadow-soft);
}
.activity-picker :deep(button[aria-pressed='true']) {
  color: var(--accent-ink);
  border-color: var(--theme-primary);
  background: var(--accent-soft);
}
.activity-page {
  min-width: 0;
}
.activity-page :deep(button) {
  min-height: 42px;
}
.activity-page .text-xs {
  overflow-wrap: anywhere;
}
</style>
