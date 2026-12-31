<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import PetTravelStrategyPanel from '@/components/settings/PetTravelStrategyPanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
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

const travelSwitches = [
  { key: 'pet_travel', label: '启用宠物旅行巡查（总开关）' },
  { key: 'pet_travel_auto_settle', label: '自动领归来结算奖励' },
  { key: 'pet_travel_auto_letter', label: '自动领旅行信件奖励' },
  { key: 'pet_travel_auto_depart', label: '空闲自动派狗出发' },
  { key: 'pet_travel_auto_swap_guard', label: '自动换狗看家（优先换疲劳狗）' },
  { key: 'pet_travel_auto_buy_food', label: '缺食物自动金币购买（绝不花钻石）' },
  { key: 'pet_travel_auto_toy', label: '自动附带背包普通玩具' },
  { key: 'pet_travel_auto_accept_invite', label: '自动接受好友结伴邀请' },
  { key: 'pet_travel_auto_send_invite', label: '出发后自动邀请好友结伴' },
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
      请先选择账号，再配置宠物旅行开关与派遣策略。
    </div>

    <template v-else>
      <div class="module-card space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="flex items-center gap-2 text-base text-[var(--theme-text)] font-semibold">
              <span class="i-carbon-compass text-[var(--theme-primary)]" />
              宠物旅行自动化开关
              <span v-if="currentAccount?.name" class="text-xs text-[var(--muted-text)] font-normal">({{ currentAccount.name }})</span>
            </h3>
            <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
              点击开关立即生效；缺食物自动购买仅限金币基础食物，绝不会自动花钻石。
            </p>
          </div>
          <span v-if="togglingKey" class="text-xs text-[var(--accent-ink)]">正在同步开关...</span>
        </div>

        <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
          <BaseSwitch
            v-for="item in travelSwitches"
            :key="item.key"
            :model-value="!!(localAutomationSettings.automation as any)[item.key]"
            :label="item.label"
            @update:model-value="v => toggleSwitch(item.key, v)"
          />
        </div>
      </div>

      <div class="module-card space-y-4">
        <div v-if="settingsLoading" class="loading-state py-6">
          <span>正在加载旅行策略...</span>
        </div>
        <template v-else>
          <PetTravelStrategyPanel v-model:settings="localStrategySettings" />

          <div class="flex items-center justify-end gap-2.5 border-t border-[var(--surface-border)] pt-3">
            <span v-if="strategyDirty" class="text-xs text-amber-700 font-medium dark:text-amber-300">有未保存修改</span>
            <BaseButton variant="primary" size="sm" :loading="strategySaving" @click="handleSaveStrategy">
              保存旅行策略
            </BaseButton>
          </div>
        </template>
      </div>
    </template>
  </div>
</template>
