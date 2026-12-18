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
  inviteGiftActivity,
  inviteGiftLoading,
  inviteGiftError,
  inviteGiftRetired,
  inviteGiftOperating,
  inviteGiftQueries,
} = storeToRefs(activityStore)

type ActivityTabKey = 'plum-wine' | 'invite-gift' | 'travel-battle-pass' | 'maple-market'

const activeTab = ref<ActivityTabKey>('plum-wine')
const showActivityAnalysis = ref(false)
const actionFeedback = ref<{ ok: boolean, message: string } | null>(null)
const mapleAutoSaving = ref(false)
const travelAutoSaving = ref(false)
const plumWineAutoSaving = ref(false)
let autoRefreshTimer: ReturnType<typeof setTimeout> | null = null
let isUnmounted = false

const activeLoading = computed(() => {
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
  const [plumWineRes, inviteGiftRes, travelRes, mapleRes] = await Promise.all([
    activityStore.fetchPlumWineActivity(accountId, options),
    activityStore.fetchInviteGiftActivity(accountId, options),
    activityStore.fetchTravelBattlePassActivity(accountId, options),
    activityStore.fetchMapleMarketActivity(accountId, options),
  ])
  if (isUnmounted || currentAccountId.value !== accountId)
    return
  const availability: Array<[ActivityTabKey, boolean]> = [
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
      <div class="activity-picker grid grid-cols-2 gap-4 lg:grid-cols-4">
        <BaseButton
          :aria-pressed="activeTab === 'plum-wine'"
          variant="secondary"
          size="sm"
          @click="activeTab = 'plum-wine'"
        >
          <span class="i-carbon-drink-02 mr-2 text-xl" />
          琼酿换万金
          <span
            v-if="plumWineActivity?.dailySignin?.claimable"
            class="ml-1.5 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[11px] text-white"
          >
            可领
          </span>
        </BaseButton>
        <BaseButton
          :aria-pressed="activeTab === 'invite-gift'"
          variant="secondary"
          size="sm"
          @click="activeTab = 'invite-gift'"
        >
          <span class="i-carbon-user-follow mr-2 text-xl" />
          邀友兑好礼
          <span
            v-if="inviteGiftActivity?.inviteGift?.hasClaimable"
            class="ml-1.5 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[11px] text-white"
          >
            {{ inviteGiftActivity.inviteGift.claimableTierCount }}
          </span>
        </BaseButton>
        <BaseButton
          :aria-pressed="activeTab === 'travel-battle-pass'"
          variant="secondary"
          size="sm"
          @click="activeTab = 'travel-battle-pass'"
        >
          <span class="i-carbon-compass mr-2 text-xl" />
          川蜀纪行
          <span
            v-if="travelBattlePassActivity?.fund?.hasClaimable"
            class="ml-1.5 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[11px] text-white"
          >
            {{ travelBattlePassActivity.fund.claimableTierCount }}
          </span>
        </BaseButton>
        <BaseButton
          :aria-pressed="activeTab === 'maple-market'"
          variant="secondary"
          size="sm"
          @click="activeTab = 'maple-market'"
        >
          <span class="i-carbon-gift mr-2 text-xl" />
          以薯换福
        </BaseButton>
      </div>

      <template v-if="activeTab === 'plum-wine'">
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
