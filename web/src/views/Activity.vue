<script setup lang="ts">
// 历史退役记录（仅留定位，旧实现均已移除或归档）：
//   - 2026-10-09 星砂 / 七夕类旧活动页面停用（历史协议解析仍在 activity 服务里）
//   - 2026-10-15 S3 萌宠 / 秋祈良愿 / 快乐不独享 随 S4 轮换下架
//   - 2026-11-16 奶茶热销中（S4）结算期结束后退役（core/archive/milk-tea/）
import type { InviteGiftQueryKind, MapleMarketQueryKind } from '@/stores/activity'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import InviteGiftActivityPanel from '@/components/activity/InviteGiftActivityPanel.vue'
import MapleMarketActivityPanel from '@/components/activity/MapleMarketActivityPanel.vue'
import PlumWineActivityPanel from '@/components/activity/PlumWineActivityPanel.vue'
import type { SnowAutomationKey } from '@/stores/activity'
import SnowVillageActivityPanel from '@/components/activity/SnowVillageActivityPanel.vue'
import TravelBattlePassPanel from '@/components/activity/TravelBattlePassPanel.vue'
import AdminActivityUpdatePanel from '@/components/admin/AdminActivityUpdatePanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountStore } from '@/stores/account'
import { useActivityStore } from '@/stores/activity'
import { useSettingStore } from '@/stores/setting'
import { useUserStore } from '@/stores/user'

const accountStore = useAccountStore()
const activityStore = useActivityStore()
const settingStore = useSettingStore()
const userStore = useUserStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { settings } = storeToRefs(settingStore)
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

type ActivityTabKey = 'snow-village' | 'plum-wine' | 'invite-gift' | 'travel-battle-pass' | 'maple-market'

const activeTab = ref<ActivityTabKey>('snow-village')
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

function isActivityExpiredOrRetired(activity: any, retired: { reason: string, message: string } | null) {
  if (retired)
    return true
  if (!activity)
    return false
  if (activity.timing?.phase === 'ended')
    return true
  const endSec = Number(activity.timing?.endTime || activity.endTime || 0)
  if (endSec > 0 && Math.floor(Date.now() / 1000) >= endSec)
    return true
  return false
}

const allTabs = computed(() => [
  {
    key: 'snow-village' as ActivityTabKey,
    label: '雪乡围炉',
    icon: 'i-carbon-snow-scattered',
    badge: snowVillageActivity.value?.shareReward?.hasClaimableMilestone
      ? '可领'
      : (snowVillageActivity.value?.farmCheck?.snowMutatedCount || 0) > 0
          ? `变异${snowVillageActivity.value?.farmCheck?.snowMutatedCount}`
          : '',
    hidden: isActivityExpiredOrRetired(snowVillageActivity.value, snowVillageRetired.value),
    loading: snowVillageLoading.value,
  },
  {
    key: 'plum-wine' as ActivityTabKey,
    label: '琼酿换万金',
    icon: 'i-carbon-drink-02',
    badge: plumWineActivity.value?.dailySignin?.claimable ? '可领' : '',
    hidden: isActivityExpiredOrRetired(plumWineActivity.value, plumWineRetired.value),
    loading: plumWineLoading.value,
  },
  {
    key: 'invite-gift' as ActivityTabKey,
    label: '邀友兑好礼',
    icon: 'i-carbon-user-follow',
    badge: inviteGiftActivity.value?.inviteGift?.hasClaimable
      ? String(inviteGiftActivity.value.inviteGift.claimableTierCount)
      : '',
    hidden: isActivityExpiredOrRetired(inviteGiftActivity.value, inviteGiftRetired.value),
    loading: inviteGiftLoading.value,
  },
  {
    key: 'travel-battle-pass' as ActivityTabKey,
    label: '川蜀纪行',
    icon: 'i-carbon-compass',
    badge: travelBattlePassActivity.value?.fund?.hasClaimable
      ? String(travelBattlePassActivity.value.fund.claimableTierCount)
      : '',
    hidden: isActivityExpiredOrRetired(travelBattlePassActivity.value, travelBattlePassRetired.value),
    loading: travelBattlePassLoading.value,
  },
  {
    key: 'maple-market' as ActivityTabKey,
    label: '以薯换福',
    icon: 'i-carbon-gift',
    badge: '',
    hidden: isActivityExpiredOrRetired(mapleMarketActivity.value, mapleMarketRetired.value),
    loading: mapleMarketLoading.value,
  },
])

const hiddenExpiredCount = computed(() => allTabs.value.filter(t => t.hidden).length)
const visibleTabs = computed(() => (
  showExpiredActivities.value ? allTabs.value : allTabs.value.filter(t => !t.hidden)
))
const anyActivityLoading = computed(() => allTabs.value.some(t => t.loading))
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

watch(visibleTabs, (tabs) => {
  if (!tabs.length)
    return
  if (!tabs.some(t => t.key === activeTab.value))
    activeTab.value = tabs[0]!.key
}, { immediate: true })

const activeLoading = computed(() => {
  if (!visibleTabs.value.length)
    return anyActivityLoading.value
  if (activeTab.value === 'snow-village')
    return snowVillageLoading.value
  if (activeTab.value === 'plum-wine')
    return plumWineLoading.value
  if (activeTab.value === 'invite-gift')
    return inviteGiftLoading.value
  if (activeTab.value === 'travel-battle-pass')
    return travelBattlePassLoading.value
  return mapleMarketLoading.value
})

function clearAutoRefreshTimer() {
  if (autoRefreshTimer) {
    clearTimeout(autoRefreshTimer)
    autoRefreshTimer = null
  }
}

async function loadAllActivities(accountId: string, options: { force?: boolean } = {}) {
  const [snowRes, plumWineRes, inviteGiftRes, travelRes, mapleRes] = await Promise.all([
    activityStore.fetchSnowVillageActivity(accountId, options),
    activityStore.fetchPlumWineActivity(accountId, options),
    activityStore.fetchInviteGiftActivity(accountId, options),
    activityStore.fetchTravelBattlePassActivity(accountId, options),
    activityStore.fetchMapleMarketActivity(accountId, options),
  ])
  if (isUnmounted || currentAccountId.value !== accountId)
    return
  const availability: Array<[ActivityTabKey, boolean]> = [
    ['snow-village', snowRes.ok],
    ['plum-wine', plumWineRes.ok],
    ['invite-gift', inviteGiftRes.ok],
    ['travel-battle-pass', travelRes.ok],
    ['maple-market', mapleRes.ok],
  ]
  const currentAvailable = availability.find(([k]) => k === activeTab.value)?.[1]
  if (!currentAvailable) {
    const firstOk = availability.find(([, ok]) => ok)
    if (firstOk)
      activeTab.value = firstOk[0]
  }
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
              当前账号 {{ currentAccount?.name || '未选择' }} · 查看与操作进行中的限时活动
            </div>
          </div>
        </div>
        <div class="min-w-0 flex flex-wrap items-center gap-2">
          <BaseButton
            v-if="currentAccountId"
            variant="secondary"
            :loading="activeLoading"
            @click="refreshActivity"
          >
            <span class="i-carbon-renew mr-1.5" />
            刷新活动
          </BaseButton>
          <BaseButton
            v-if="currentAccountId && hiddenExpiredCount > 0"
            variant="secondary"
            @click="showExpiredActivities = !showExpiredActivities"
          >
            <span class="mr-1.5" :class="showExpiredActivities ? 'i-carbon-view-off' : 'i-carbon-view'" />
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
      <div v-if="visibleTabs.length" class="activity-picker grid gap-4" :class="pickerGridClass">
        <BaseButton
          v-for="tab in visibleTabs"
          :key="tab.key"
          :aria-pressed="activeTab === tab.key"
          variant="secondary"
          size="sm"
          @click="activeTab = tab.key"
        >
          <span class="mr-2 text-xl" :class="tab.icon" />
          {{ tab.label }}
          <span
            v-if="tab.hidden"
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
          正在读取限时活动数据...
        </div>
        <div v-else class="empty-state panel-frame p-10 text-center text-sm text-gray-500">
          <p>当前暂无进行中的限时活动。</p>
        </div>
      </div>

      <template v-else-if="activeTab === 'snow-village'">
        <div v-if="snowVillageLoading && !snowVillageActivity" role="status" class="loading-state rounded-lg bg-white p-10 text-center text-sm text-gray-500 shadow dark:bg-gray-800">
          正在读取「雪乡围炉」活动数据...
        </div>
        <div v-else-if="snowVillageRetired" class="empty-state panel-frame p-8 text-center text-sm text-gray-500">
          {{ snowVillageRetired.message }}
        </div>
        <div v-else-if="snowVillageError && !snowVillageActivity" class="panel-frame p-8 text-center text-sm text-red-600 dark:text-red-400">
          <p>{{ snowVillageError }}</p>
          <div class="mt-3">
            <BaseButton variant="secondary" size="sm" @click="refreshActivity">
              重新读取
            </BaseButton>
          </div>
        </div>
        <SnowVillageActivityPanel
          v-else
          :key="currentAccountId"
          :activity="snowVillageActivity"
          :automation="settings?.automation"
          :request="handleSnowVillageOperate"
          @option="handleToggleSnowVillageAuto"
          :loading="snowVillageLoading"
          :operating="snowVillageOperating"
          :auto-claim-milestones="settings?.automation?.snow_village_auto_claim_milestones !== false"
          :auto-saving="snowVillageAutoSaving"
          :history-records="snowVillageHistory"
          :share-logs="snowVillageShareLogs"
          @refresh="refreshActivity"
          @operate="handleSnowVillageOperate"
          @toggle-auto="handleToggleSnowVillageAuto"
        />
      </template>

      <template v-else-if="activeTab === 'plum-wine'">
        <div v-if="plumWineLoading && !plumWineActivity" role="status" class="loading-state rounded-lg bg-white p-10 text-center text-sm text-gray-500 shadow dark:bg-gray-800">
          正在读取「琼酿换万金」活动数据...
        </div>
        <div v-else-if="plumWineRetired" class="empty-state panel-frame p-8 text-center text-sm text-gray-500">
          {{ plumWineRetired.message }}
        </div>
        <div v-else-if="plumWineError && !plumWineActivity" class="panel-frame p-8 text-center text-sm text-red-600 dark:text-red-400">
          <p>{{ plumWineError }}</p>
          <BaseButton class="mt-3" variant="secondary" size="sm" @click="refreshActivity">
            重试读取
          </BaseButton>
        </div>
        <PlumWineActivityPanel
          v-else-if="plumWineActivity"
          :activity="plumWineActivity"
          :loading="plumWineLoading"
          :operating="plumWineOperating"
          :auto-claim-seed="settings.automation.plum_wine_auto_claim_seed !== false"
          :auto-saving="plumWineAutoSaving"
          @refresh="refreshActivity"
          @operate="handlePlumWineOperate"
          @toggle-auto="handleTogglePlumWineAuto"
        />
        <p v-else class="empty-state panel-frame p-8 text-center text-sm text-gray-500 dark:bg-gray-800">
          暂无「琼酿换万金」活动数据。
        </p>
      </template>

      <template v-else-if="activeTab === 'invite-gift'">
        <div v-if="inviteGiftLoading && !inviteGiftActivity" role="status" class="loading-state rounded-lg bg-white p-10 text-center text-sm text-gray-500 shadow dark:bg-gray-800">
          正在读取「邀友兑好礼」活动数据...
        </div>
        <div v-else-if="inviteGiftRetired" class="empty-state panel-frame p-8 text-center text-sm text-gray-500">
          {{ inviteGiftRetired.message }}
        </div>
        <div v-else-if="inviteGiftError && !inviteGiftActivity" class="panel-frame p-8 text-center text-sm text-red-600 dark:text-red-400">
          <p>{{ inviteGiftError }}</p>
          <BaseButton class="mt-3" variant="secondary" size="sm" @click="refreshActivity">
            重试读取
          </BaseButton>
        </div>
        <InviteGiftActivityPanel
          v-else-if="inviteGiftActivity"
          :activity="inviteGiftActivity"
          :loading="inviteGiftLoading"
          :operating="inviteGiftOperating"
          :queries="inviteGiftQueries"
          @refresh="refreshActivity"
          @operate="handleInviteGiftOperate"
          @query="handleInviteGiftQuery"
        />
        <p v-else class="empty-state panel-frame p-8 text-center text-sm text-gray-500 dark:bg-gray-800">
          暂无「邀友兑好礼」活动数据。
        </p>
      </template>

      <template v-else-if="activeTab === 'travel-battle-pass'">
        <div v-if="travelBattlePassLoading && !travelBattlePassActivity" role="status" class="loading-state rounded-lg bg-white p-10 text-center text-sm text-gray-500 shadow dark:bg-gray-800">
          正在读取「川蜀纪行」活动数据...
        </div>
        <div v-else-if="travelBattlePassRetired" class="empty-state panel-frame p-8 text-center text-sm text-gray-500">
          {{ travelBattlePassRetired.message }}
        </div>
        <div v-else-if="travelBattlePassError && !travelBattlePassActivity" class="panel-frame p-8 text-center text-sm text-red-600 dark:text-red-400">
          <p>{{ travelBattlePassError }}</p>
          <BaseButton class="mt-3" variant="secondary" size="sm" @click="refreshActivity">
            重试读取
          </BaseButton>
        </div>
        <TravelBattlePassPanel
          v-else-if="travelBattlePassActivity"
          :activity="travelBattlePassActivity"
          :loading="travelBattlePassLoading"
          :operating="travelBattlePassOperating"
          :auto-claim="settings.automation.travel_battle_pass_auto_claim === true"
          :auto-saving="travelAutoSaving"
          @refresh="refreshActivity"
          @operate="handleTravelOperate"
          @toggle-auto="handleToggleTravelAuto"
        />
        <p v-else class="empty-state panel-frame p-8 text-center text-sm text-gray-500 dark:bg-gray-800">
          暂无「川蜀纪行」活动数据。
        </p>
      </template>

      <template v-else>
        <div v-if="mapleMarketLoading && !mapleMarketActivity" role="status" class="loading-state rounded-lg bg-white p-10 text-center text-sm text-gray-500 shadow dark:bg-gray-800">
          正在读取「以薯换福」活动数据...
        </div>
        <div v-else-if="mapleMarketRetired" class="empty-state panel-frame p-8 text-center text-sm text-gray-500">
          {{ mapleMarketRetired.message }}
        </div>
        <div v-else-if="mapleMarketError && !mapleMarketActivity" class="panel-frame p-8 text-center text-sm text-red-600 dark:text-red-400">
          <p>{{ mapleMarketError }}</p>
          <BaseButton class="mt-3" variant="secondary" size="sm" @click="refreshActivity">
            重试读取
          </BaseButton>
        </div>
        <MapleMarketActivityPanel
          v-else-if="mapleMarketActivity"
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
        <p v-else class="empty-state panel-frame p-8 text-center text-sm text-gray-500 dark:bg-gray-800">
          暂无进行中的活动。
        </p>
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
.activity-picker :deep(button) {
  min-height: 64px;
  justify-content: flex-start;
  padding-inline: var(--space);
  font-size: var(--label);
  border-radius: var(--radius);
  box-shadow: var(--surface-shadow-soft);
}
.activity-picker :deep(button[aria-pressed="true"]) {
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
