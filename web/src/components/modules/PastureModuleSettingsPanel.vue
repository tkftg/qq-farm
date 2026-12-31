<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import PastureStrategyPanel from '@/components/settings/PastureStrategyPanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAutomationSettings } from '@/composables/settings/useAutomationSettings'
import { useStrategySettings } from '@/composables/settings/useStrategySettings'
import { useAccountStore } from '@/stores/account'
import { useSettingStore } from '@/stores/setting'
import { useToastStore } from '@/stores/toast'

const accountStore = useAccountStore()
const settingStore = useSettingStore()
const toast = useToastStore()

const { currentAccountId, currentAccount, accounts } = storeToRefs(accountStore)
const { loading: settingsLoading } = storeToRefs(settingStore)

const currentAccountRunning = computed(() => {
  const id = currentAccountId.value
  if (!id)
    return false
  const found = accounts.value.find((a: any) => String(a.id) === String(id))
  return Boolean(found?.running)
})

function showAlert(message: string, type: 'primary' | 'danger' = 'primary') {
  if (type === 'danger')
    toast.error(message)
  else
    toast.success(message)
}

const {
  localAutomationSettings,
  syncLocalAutomationSettings,
} = useAutomationSettings({
  currentAccountId,
  showAlert,
})

const {
  localStrategySettings,
  strategySaving,
  syncLocalStrategySettings,
  saveStrategySettings,
} = useStrategySettings({
  currentAccountId,
  currentAccountRunning,
  getAutomationSettings: () => localAutomationSettings.value,
  showAlert,
})

const togglingKey = ref('')
const savedStrategySnap = ref('')

function captureStrategySnap() {
  savedStrategySnap.value = JSON.stringify(localStrategySettings.value)
}

const strategyDirty = computed(() =>
  Boolean(savedStrategySnap.value) && JSON.stringify(localStrategySettings.value) !== savedStrategySnap.value,
)

async function handleSaveStrategy() {
  await saveStrategySettings()
  captureStrategySnap()
}

const dailySwitches = [
  { key: 'pasture', label: '牧场巡查（总开关）' },
  { key: 'pasture_harvest', label: '自动收获（货架与成熟出栏）' },
  { key: 'pasture_produce', label: '自动一键生产（不消耗罐头）' },
  { key: 'pasture_clean', label: '自动清理灾害' },
  { key: 'pasture_grass', label: '自动给牧草机补草' },
  { key: 'pasture_refill', label: '自动补栏（优先背包动物）' },
  { key: 'pasture_sell_produce', label: '自动出售牧场产物（换金券）' },
  { key: 'pasture_lab_free', label: '育种室自动免费培育' },
  { key: 'pasture_task', label: '自动领牧场任务' },
  { key: 'pasture_illustrated', label: '自动领图鉴奖励' },
  { key: 'pasture_share', label: '每日首次分享礼包' },
  { key: 'pasture_daily_benefit', label: '罐头商城每日福利' },
  { key: 'pasture_fill_cans', label: '自动把背包罐头搬进桶' },
] as const

const costSwitches = [
  { key: 'pasture_buy_animal', label: '自动买动物（花金券）' },
  { key: 'pasture_feed_normal', label: '普通罐头喂养（消耗道具）' },
  { key: 'pasture_feed_organic', label: '有机罐头喂养（消耗道具）' },
  { key: 'pasture_market_poop', label: '集市：便便换有机化肥' },
  { key: 'pasture_market_pinecone', label: '集市：松果换有机化肥' },
  { key: 'pasture_upgrade', label: '自动升级牧场设施（花金券）' },
] as const

const friendSwitches = [
  { key: 'pasture_stroke', label: '好友牧场抚摸' },
  { key: 'pasture_steal', label: '偷好友牧场产物' },
  { key: 'pasture_friend_mosquito', label: '给好友牧场放蚊子' },
  { key: 'pasture_friend_clean', label: '帮好友清理牧场' },
] as const

async function toggleSwitch(key: string, value?: boolean) {
  const next = Boolean(value)
  ;(localAutomationSettings.value.automation as any)[key] = next
  if (!currentAccountId.value)
    return
  togglingKey.value = key
  try {
    const res = await settingStore.updateAutomation(String(currentAccountId.value), { [key]: next })
    if (!res.ok)
      toast.error(res.error || '开关保存失败')
  }
  finally {
    togglingKey.value = ''
  }
}

watch(currentAccountId, async (id) => {
  if (!id)
    return
  await settingStore.fetchSettings(String(id))
  syncLocalAutomationSettings()
  syncLocalStrategySettings()
  captureStrategySnap()
}, { immediate: true })
</script>

<template>
  <div class="page-stack">
    <div v-if="!currentAccountId" class="panel-frame p-10 text-center text-sm text-[var(--muted-text)]">
      请先选择账号，再配置牧场开关与养殖策略。
    </div>

    <template v-else>
      <div class="module-card space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="flex items-center gap-2 text-base text-[var(--theme-text)] font-semibold">
              <span class="i-carbon-home text-[var(--theme-primary)]" />
              牧场自动化开关
              <span v-if="currentAccount?.name" class="text-xs text-[var(--muted-text)] font-normal">({{ currentAccount.name }})</span>
            </h3>
            <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
              点击开关立即生效；仅控制牧场功能。
            </p>
          </div>
          <span v-if="togglingKey" class="text-xs text-[var(--accent-ink)]">正在同步开关...</span>
        </div>

        <div>
          <div class="mb-2 text-xs text-[var(--muted-text)] font-semibold">
            日常经营（零货币消耗）
          </div>
          <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
            <BaseSwitch
              v-for="item in dailySwitches"
              :key="item.key"
              :model-value="!!(localAutomationSettings.automation as any)[item.key]"
              :label="item.label"
              @update:model-value="v => toggleSwitch(item.key, v)"
            />
          </div>
        </div>

        <div class="border-t border-[var(--surface-border)] pt-3">
          <div class="mb-2 text-xs text-amber-700 font-semibold dark:text-amber-300">
            消耗金券 / 道具与集市兑换
          </div>
          <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
            <BaseSwitch
              v-for="item in costSwitches"
              :key="item.key"
              :model-value="!!(localAutomationSettings.automation as any)[item.key]"
              :label="item.label"
              @update:model-value="v => toggleSwitch(item.key, v)"
            />
          </div>
        </div>

        <div class="border-t border-[var(--surface-border)] pt-3">
          <div class="mb-2 text-xs text-[var(--muted-text)] font-semibold">
            好友牧场互动
          </div>
          <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
            <BaseSwitch
              v-for="item in friendSwitches"
              :key="item.key"
              :model-value="!!(localAutomationSettings.automation as any)[item.key]"
              :label="item.label"
              @update:model-value="v => toggleSwitch(item.key, v)"
            />
          </div>
        </div>
      </div>

      <div class="module-card space-y-4">
        <div v-if="settingsLoading" class="loading-state py-6">
          <span>正在加载牧场策略...</span>
        </div>
        <template v-else>
          <PastureStrategyPanel :settings="localStrategySettings" />

          <div class="grid grid-cols-1 gap-3 border-t border-[var(--surface-border)] pt-3 sm:grid-cols-2">
            <BaseInput v-model.number="localStrategySettings.intervals.pastureMin" label="牧场巡检最短间隔 (秒)" type="number" min="5" max="3600" />
            <BaseInput v-model.number="localStrategySettings.intervals.pastureMax" label="牧场巡检最长间隔 (秒)" type="number" min="5" max="3600" />
          </div>

          <div class="flex items-center justify-end gap-2.5 border-t border-[var(--surface-border)] pt-3">
            <span v-if="strategyDirty" class="text-xs text-amber-700 font-medium dark:text-amber-300">有未保存修改</span>
            <BaseButton variant="primary" size="sm" :loading="strategySaving" @click="handleSaveStrategy">
              保存牧场策略
            </BaseButton>
          </div>
        </template>
      </div>
    </template>
  </div>
</template>
