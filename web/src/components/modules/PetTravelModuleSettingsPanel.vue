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
}, { immediate: true })
</script>

<template>
  <div class="space-y-4">
    <div v-if="!currentAccountId" class="panel-frame p-10 text-center text-sm text-gray-500">
      请先选择账号，再配置宠物旅行开关与派遣策略。
    </div>

    <template v-else>
      <div class="rounded-xl bg-white p-4 shadow-sm space-y-3 dark:bg-gray-800">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="flex items-center gap-2 text-base text-gray-900 font-semibold dark:text-gray-100">
              <span class="i-carbon-compass text-amber-500" />
              宠物旅行自动化开关
              <span v-if="currentAccount?.name" class="text-xs text-gray-500 font-normal">({{ currentAccount.name }})</span>
            </h3>
            <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              点击开关立即生效；缺食物自动购买仅限金币基础食物，绝不会自动花钻石。
            </p>
          </div>
          <span v-if="togglingKey" class="text-xs text-amber-600 dark:text-amber-400">正在同步开关...</span>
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

      <div class="rounded-xl bg-white p-4 shadow-sm space-y-4 dark:bg-gray-800">
        <div v-if="settingsLoading" class="py-6 text-center text-sm text-gray-500">
          正在加载旅行策略...
        </div>
        <template v-else>
          <PetTravelStrategyPanel v-model:settings="localStrategySettings" />

          <div class="flex justify-end border-t border-gray-100 pt-3 dark:border-gray-700">
            <BaseButton variant="primary" size="sm" :loading="strategySaving" @click="saveStrategySettings">
              保存旅行策略
            </BaseButton>
          </div>
        </template>
      </div>
    </template>
  </div>
</template>
