<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api from '@/api'
import AccountSettingsTab from '@/components/settings/AccountSettingsTab.vue'
import AutomationSettingsTab from '@/components/settings/AutomationSettingsTab.vue'
import DefaultPlanSettingsTab from '@/components/settings/DefaultPlanSettingsTab.vue'
import GameSettingsTab from '@/components/settings/GameSettingsTab.vue'
import StrategySettingsTab from '@/components/settings/StrategySettingsTab.vue'
import UserSettingsTab from '@/components/settings/UserSettingsTab.vue'
import { useAccountSettings } from '@/composables/settings/useAccountSettings'
import { useAutomationSettings } from '@/composables/settings/useAutomationSettings'
import { useStrategySettings } from '@/composables/settings/useStrategySettings'
import { useUserSettings } from '@/composables/settings/useUserSettings'
import { useWxLoginReminder } from '@/composables/settings/useWxLoginReminder'
import { useSettingStore } from '@/stores/setting'
import { useToastStore } from '@/stores/toast'

const settingStore = useSettingStore()
const toast = useToastStore()
const route = useRoute()
const router = useRouter()

type SettingsTabKey = 'account' | 'game' | 'strategy' | 'automation' | 'default-plan' | 'user'

function getInitialSettingsTab(): SettingsTabKey {
  const requested = String(route.query.tab || '')
  if (requested === 'account' || requested === 'game' || requested === 'strategy' || requested === 'automation' || requested === 'default-plan' || requested === 'user')
    return requested
  const saved = localStorage.getItem('settings-active-tab')
  return saved === 'game' || saved === 'strategy' || saved === 'automation' || saved === 'default-plan' || saved === 'user'
    ? saved
    : 'account'
}

const activeTab = ref<SettingsTabKey>(getInitialSettingsTab())
const settingsTabsNav = ref<HTMLElement | null>(null)

async function scrollActiveTabIntoView() {
  await nextTick()
  const button = settingsTabsNav.value?.querySelector<HTMLElement>(`[data-settings-tab="${activeTab.value}"]`)
  button?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
}

watch(activeTab, (newTab) => {
  localStorage.setItem('settings-active-tab', newTab)
  if (route.query.tab !== newTab)
    void router.replace({ query: { ...route.query, tab: newTab } })
  void scrollActiveTabIntoView()
})

const tabs = [
  { key: 'account', label: '账号管理', icon: 'i-carbon-user-settings' },
  { key: 'game', label: '游戏设置', icon: 'i-carbon-game-console' },
  { key: 'strategy', label: '策略设置', icon: 'i-carbon-flow' },
  { key: 'automation', label: '自动控制', icon: 'i-carbon-toggle-on' },
  { key: 'default-plan', label: '默认方案', icon: 'i-carbon-settings-adjust' },
  { key: 'user', label: '用户管理', icon: 'i-carbon-user' },
] as const

const defaultPlanApplyingId = ref('')

function showAlert(message: string, type: 'primary' | 'danger' = 'primary') {
  if (type === 'danger')
    toast.error(message)
  else
    toast.success(message)
}

const {
  passwordSaving,
  offlineSaving,
  offlineTesting,
  deviceProtocolLoading,
  deviceProtocolSaving,
  passwordForm,
  deviceProtocolPresetOptions,
  selectedDevicePreset,
  deviceProtocolForm,
  localOffline,
  channelOptions,
  currentChannelDocUrl,
  openChannelDocs,
  fillRandomDeviceMac,
  fillRandomDeviceId,
  fillRandomImei,
  applyDevicePreset,
  fetchDeviceProtocol,
  syncLocalOfflineSettings,
  handleSaveDeviceProtocol,
  handleChangePassword,
  handleSaveOffline,
  handleTestOffline,
} = useUserSettings(showAlert)

const {
  accounts,
  accountsLoading,
  currentAccountId,
  currentAccountName,
  userIsAdmin,
  showModal,
  showDeleteConfirm,
  deleteLoading,
  editingAccount,
  accountToDelete,
  showClearStoppedConfirm,
  clearStoppedLoading,
  refreshWxCodesLoading,
  stoppedAccountsCount,
  isAddAccountDisabled,
  addAccountDisabledReason,
  isAccountOpsDisabled,
  fetchAccounts,
  selectFirstAccountIfNeeded,
  openSettings,
  openAddModal,
  openEditModal,
  handleDelete,
  confirmDelete,
  toggleAccount,
  holdAccountOffline,
  refreshWxCodesNow,
  handleSaved,
  selectAccount,
  openClearStoppedConfirm,
  confirmClearStopped,
} = useAccountSettings(showAlert)

const {
  configSaving: wxReminderSaving,
  testing: wxReminderTesting,
  reminderConfig: wxReminderConfig,
  needsRescanAccounts,
  fetchReminderConfig,
  handleSaveReminder,
  handleTestReminder,
  syncNeedsRescanAccounts,
} = useWxLoginReminder(showAlert, () => accounts.value)

// 从既有账号列表派生当前账号严格运行态：账号缺失、未运行或未选择都暂停背包种子读取。
// 复用 accounts 已有的轮询刷新，不新增状态请求；列表对象整体替换不影响该布尔值。
const currentAccountRunning = computed(() => {
  const current = accounts.value.find(item => String(item.id) === String(currentAccountId.value ?? ''))
  return current?.running === true
})

const {
  localAutomationSettings,
  localAutoCodeRefresh,
  automationSaving,
  autoCodeRefreshing,
  fertilizerLandTypeOptions,
  fertilizerOptions,
  syncLocalAutomationSettings,
  saveAutomationSettings,
  runAutoCodeRefreshNow,
} = useAutomationSettings({
  currentAccountId,
  showAlert,
})

const {
  settingsLoading,
  strategySaving,
  localStrategySettings,
  plantingStrategyOptions,
  bagFallbackStrategyOptions,
  bagSeeds,
  bagSeedsLoading,
  bagSeedsError,
  sortedBagSeeds,
  unplannedBagSeeds,
  preferredSeedOptions,
  strategyPreviewLabel,
  resetBagSeedPriority,
  moveBagSeed,
  reorderBagSeed,
  pinBagSeedToTop,
  removeBagSeedPriority,
  addBagSeedToPriority,
  addAllBagSeedsToPriority,
  startBagSeedDrag,
  dragOverBagSeed,
  dropBagSeed,
  loadStrategyData,
  saveStrategySettings,
  resetStrategyState,
} = useStrategySettings({
  currentAccountId,
  currentAccountRunning,
  getAutomationSettings: () => localAutomationSettings.value,
  showAlert,
})

async function applyDefaultPlan(account: any) {
  if (!account?.id || defaultPlanApplyingId.value)
    return
  const accountId = String(account.id)
  defaultPlanApplyingId.value = accountId
  try {
    const { data } = await api.post('/api/settings/default-plan/apply', {}, {
      headers: { 'x-account-id': accountId },
    })
    if (!data?.ok)
      throw new Error(data?.error || '应用失败')
    if (String(currentAccountId.value || '') === accountId) {
      settingStore.clearSettingsState()
      resetStrategyState()
      await loadStrategyData()
      syncLocalAutomationSettings()
    }
    showAlert(`已将默认方案应用到 ${account.name || account.id}`)
  }
  catch (error: any) {
    showAlert(error.response?.data?.error || error.message || '应用默认方案失败', 'danger')
  }
  finally {
    defaultPlanApplyingId.value = ''
  }
}

// 字符串/数字形式的同一选择按统一标识观察：类型变化不触发重置、
// 配置重载或种子重新读取（与 composable 内的 String() 归一化一致）。
watch(
  () => (currentAccountId.value == null ? '' : String(currentAccountId.value)),
  async () => {
    settingStore.clearSettingsState()
    resetStrategyState()
    if (currentAccountId.value) {
      await loadStrategyData()
      syncLocalAutomationSettings()
      syncLocalOfflineSettings()
    }
  },
)

onMounted(async () => {
  await fetchAccounts()
  await fetchDeviceProtocol()
  await fetchReminderConfig()
  syncNeedsRescanAccounts()
  selectFirstAccountIfNeeded()
  if (currentAccountId.value) {
    await loadStrategyData()
    syncLocalAutomationSettings()
    syncLocalOfflineSettings()
  }
  await scrollActiveTabIntoView()
})
</script>

<template>
  <div class="settings-page page-stack">
    <div class="page-heading-row">
      <div class="flex items-center gap-3">
        <div class="section-icon">
          <div class="i-carbon-settings text-lg" />
        </div>
        <div>
          <h1>设置中心</h1>
          <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
            统一管理账号、游戏参数、策略方案、自动化开关与通知提醒
          </p>
        </div>
      </div>
      <div v-if="currentAccountId" class="ui-subtle-panel inline-flex items-center gap-2 px-3 py-1.5 text-xs">
        <span
          class="inline-block h-2 w-2 rounded-full"
          :class="currentAccountRunning ? 'bg-emerald-500' : 'bg-gray-400'"
        />
        <span class="font-medium text-[var(--theme-text)]">{{ currentAccountName || `账号 #${currentAccountId}` }}</span>
        <span class="text-[var(--muted-text)]">{{ currentAccountRunning ? '运行中' : '已停止' }}</span>
      </div>
    </div>

    <div class="panel-frame index-layout">
      <div class="panel-tabs section-index">
        <nav ref="settingsTabsNav" class="flex gap-1 overflow-x-auto p-2">
          <button
            v-for="tab in tabs"
            :key="tab.key"
            :data-settings-tab="tab.key"
            class="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium transition-colors"
            :aria-pressed="activeTab === tab.key"
            @click="activeTab = tab.key"
          >
            <div :class="tab.icon" />
            {{ tab.label }}
          </button>
        </nav>
      </div>

      <div class="panel-body panel-frame">
        <!-- 账号管理 -->
        <AccountSettingsTab
          v-if="activeTab === 'account'"
          :accounts="accounts"
          :accounts-loading="accountsLoading"
          :current-account-id="currentAccountId"
          :user-is-admin="userIsAdmin"
          :stopped-accounts-count="stoppedAccountsCount"
          :is-add-account-disabled="isAddAccountDisabled"
          :add-account-disabled-reason="addAccountDisabledReason"
          :is-account-ops-disabled="isAccountOpsDisabled"
          :show-modal="showModal"
          :editing-account="editingAccount"
          :show-delete-confirm="showDeleteConfirm"
          :delete-loading="deleteLoading"
          :account-to-delete="accountToDelete"
          :show-clear-stopped-confirm="showClearStoppedConfirm"
          :clear-stopped-loading="clearStoppedLoading"
          :refresh-wx-codes-loading="refreshWxCodesLoading"
          :default-plan-applying-id="defaultPlanApplyingId"
          @add="openAddModal"
          @clear-stopped="openClearStoppedConfirm"
          @refresh-wx-codes="refreshWxCodesNow"
          @select="selectAccount"
          @toggle="toggleAccount"
          @hold-offline="holdAccountOffline"
          @settings="openSettings"
          @apply-default-plan="applyDefaultPlan"
          @edit="openEditModal"
          @delete="handleDelete"
          @saved="handleSaved"
          @close-modal="showModal = false"
          @close-delete-confirm="showDeleteConfirm = false"
          @confirm-delete="confirmDelete"
          @close-clear-stopped-confirm="showClearStoppedConfirm = false"
          @confirm-clear-stopped="confirmClearStopped"
        />

        <template v-else-if="activeTab === 'game'">
          <GameSettingsTab v-if="currentAccountId && currentAccountRunning" :key="String(currentAccountId)" :name="currentAccountName || String(currentAccountId)" />
          <p v-else class="p-6 text-center text-sm text-gray-500">请选择已启动的账号，读取游戏内设置。</p>
        </template>
        <StrategySettingsTab
          v-else-if="activeTab === 'strategy'"
          v-model:settings="localStrategySettings"
          :current-account-name="currentAccountName"
          :current-account-id="currentAccountId"
          :loading="settingsLoading"
          :saving="strategySaving"
          :planting-strategy-options="plantingStrategyOptions"
          :preferred-seed-options="preferredSeedOptions"
          :bag-fallback-strategy-options="bagFallbackStrategyOptions"
          :strategy-preview-label="strategyPreviewLabel"
          :bag-seeds="bagSeeds"
          :sorted-bag-seeds="sortedBagSeeds"
          :unplanned-bag-seeds="unplannedBagSeeds"
          :bag-seeds-loading="bagSeedsLoading"
          :bag-seeds-error="bagSeedsError"
          @reset-bag-seed-priority="resetBagSeedPriority"
          @move-bag-seed="moveBagSeed"
          @reorder-bag-seed="reorderBagSeed"
          @pin-bag-seed-top="pinBagSeedToTop"
          @remove-bag-seed="removeBagSeedPriority"
          @add-bag-seed="addBagSeedToPriority"
          @add-all-bag-seeds="addAllBagSeedsToPriority"
          @start-bag-seed-drag="startBagSeedDrag"
          @drag-over-bag-seed="dragOverBagSeed"
          @drop-bag-seed="dropBagSeed"
          @save="saveStrategySettings"
        />

        <!-- 自动控制 -->
        <AutomationSettingsTab
          v-else-if="activeTab === 'automation'"
          v-model:settings="localAutomationSettings"
          v-model:auto-code-refresh="localAutoCodeRefresh"
          :current-account-name="currentAccountName"
          :current-account-id="currentAccountId"
          :loading="settingsLoading"
          :saving="automationSaving"
          :auto-code-refreshing="autoCodeRefreshing"
          :fertilizer-land-type-options="fertilizerLandTypeOptions"
          :fertilizer-options="fertilizerOptions"
          @run-auto-code-refresh="runAutoCodeRefreshNow"
          @save="saveAutomationSettings"
        />

        <DefaultPlanSettingsTab
          v-else-if="activeTab === 'default-plan'"
          :current-account-id="currentAccountId"
          :current-account-name="currentAccountName"
          :planting-strategy-options="plantingStrategyOptions"
          :preferred-seed-options="preferredSeedOptions"
          :bag-fallback-strategy-options="bagFallbackStrategyOptions"
          :bag-seeds="bagSeeds"
          :bag-seeds-loading="bagSeedsLoading"
          :bag-seeds-error="bagSeedsError"
          :fertilizer-land-type-options="fertilizerLandTypeOptions"
          :fertilizer-options="fertilizerOptions"
          @notify="showAlert"
        />

        <UserSettingsTab
          v-else-if="activeTab === 'user'"
          v-model:device-protocol-form="deviceProtocolForm"
          v-model:selected-device-preset="selectedDevicePreset"
          v-model:password-form="passwordForm"
          v-model:offline-config="localOffline"
          v-model:wx-reminder-config="wxReminderConfig"
          :device-protocol-loading="deviceProtocolLoading"
          :device-protocol-saving="deviceProtocolSaving"
          :device-protocol-preset-options="deviceProtocolPresetOptions"
          :password-saving="passwordSaving"
          :channel-options="channelOptions"
          :current-channel-doc-url="currentChannelDocUrl"
          :offline-saving="offlineSaving"
          :offline-testing="offlineTesting"
          :wx-reminder-saving="wxReminderSaving"
          :wx-reminder-testing="wxReminderTesting"
          :needs-rescan-accounts="needsRescanAccounts"
          @apply-device-preset="applyDevicePreset"
          @random-mac="fillRandomDeviceMac"
          @random-device-id="fillRandomDeviceId"
          @random-imei="fillRandomImei"
          @save-device-protocol="handleSaveDeviceProtocol"
          @change-password="handleChangePassword"
          @open-docs="openChannelDocs"
          @test-offline="handleTestOffline"
          @save-offline="handleSaveOffline"
          @save-wx-reminder="handleSaveReminder"
          @test-wx-reminder="handleTestReminder"
        />
      </div>
    </div>
  </div>
</template>
