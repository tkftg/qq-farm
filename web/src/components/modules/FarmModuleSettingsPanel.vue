<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import BagSeedPriorityPanel from '@/components/settings/BagSeedPriorityPanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAutomationSettings } from '@/composables/settings/useAutomationSettings'
import { useStrategySettings } from '@/composables/settings/useStrategySettings'
import { useAccountStore } from '@/stores/account'
import { useFarmStore } from '@/stores/farm'
import { useSettingStore } from '@/stores/setting'
import { useToastStore } from '@/stores/toast'

const accountStore = useAccountStore()
const settingStore = useSettingStore()
const farmStore = useFarmStore()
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
  automationSaving,
  fertilizerLandTypeOptions,
  fertilizerOptions,
  syncLocalAutomationSettings,
  saveAutomationSettings,
} = useAutomationSettings({
  currentAccountId,
  showAlert,
})

const {
  localStrategySettings,
  strategySaving,
  plantingStrategyOptions,
  preferredSeedOptions,
  bagFallbackStrategyOptions,
  strategyPreviewLabel,
  bagSeeds,
  sortedBagSeeds,
  unplannedBagSeeds,
  bagSeedsLoading,
  bagSeedsError,
  syncLocalStrategySettings,
  saveStrategySettings,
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
} = useStrategySettings({
  currentAccountId,
  currentAccountRunning,
  getAutomationSettings: () => localAutomationSettings.value,
  showAlert,
})

const mysteryShopSettingsVisible = ref(false)
const togglingKey = ref('')

function isFastMatureFertilizerMode(mode?: string) {
  return mode === 'smart' || mode === 'smart_only' || mode === 'smart_normal'
}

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
  await Promise.all([
    settingStore.fetchSettings(String(id)),
    farmStore.fetchSeeds(String(id)),
  ])
  syncLocalAutomationSettings()
  syncLocalStrategySettings()
}, { immediate: true })
</script>

<template>
  <div class="space-y-4">
    <div v-if="!currentAccountId" class="panel-frame p-10 text-center text-sm text-gray-500">
      请先选择账号，再配置农场开关与种植策略。
    </div>

    <template v-else>
      <!-- 1. 农场日常自动化开关（即点即存） -->
      <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
        <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="flex items-center gap-2 text-base text-gray-900 font-semibold dark:text-gray-100">
              <span class="i-carbon-sprout text-emerald-500" />
              农场自动化开关
              <span v-if="currentAccount?.name" class="text-xs text-gray-500 font-normal">({{ currentAccount.name }})</span>
            </h3>
            <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              点击开关立即生效；仅控制农场本板块功能，不影响牧场、餐厅与宠物旅行。
            </p>
          </div>
          <span v-if="togglingKey" class="text-xs text-emerald-600 dark:text-emerald-400">正在同步开关...</span>
        </div>

        <div class="space-y-4">
          <div>
            <div class="mb-2 text-xs text-gray-500 font-semibold dark:text-gray-400">
              农田日常巡查与周边守护
            </div>
            <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
              <BaseSwitch :model-value="!!localAutomationSettings.automation.farm" label="农场巡查（浇水/除草/除虫）" @update:model-value="v => toggleSwitch('farm', v)" />
              <BaseSwitch :model-value="!!localAutomationSettings.automation.harvest" label="自动收菜" @update:model-value="v => toggleSwitch('harvest', v)" />
              <BaseSwitch :model-value="!!localAutomationSettings.automation.plant" label="自动种菜" @update:model-value="v => toggleSwitch('plant', v)" />
              <BaseSwitch :model-value="!!localAutomationSettings.automation.task" label="自动做农场任务" @update:model-value="v => toggleSwitch('task', v)" />
              <BaseSwitch :model-value="!!localAutomationSettings.automation.sell" label="自动卖果实" @update:model-value="v => toggleSwitch('sell', v)" />
              <BaseSwitch :model-value="!!localAutomationSettings.automation.farm_push" label="推送触发巡田" @update:model-value="v => toggleSwitch('farm_push', v)" />
              <BaseSwitch :model-value="!!localAutomationSettings.automation.land_upgrade" label="自动升级土地" @update:model-value="v => toggleSwitch('land_upgrade', v)" />
              <BaseSwitch :model-value="!!localAutomationSettings.automation.skip_own_weed_bug" label="不除自己草虫" @update:model-value="v => toggleSwitch('skip_own_weed_bug', v)" />
              <BaseSwitch :model-value="!!localAutomationSettings.automation.golden_bug_clear" label="自动清除黄金虫" @update:model-value="v => toggleSwitch('golden_bug_clear', v)" />
              <BaseSwitch :model-value="!!localAutomationSettings.automation.clean_social_items_auto" label="自动清理地块雪球与社交道具" @update:model-value="v => toggleSwitch('clean_social_items_auto', v)" />
              <BaseSwitch :model-value="!!localAutomationSettings.automation.solar_terms_v2_auto_claim" label="自动领取节气 V2 礼包与答题" @update:model-value="v => toggleSwitch('solar_terms_v2_auto_claim', v)" />
              <BaseSwitch :model-value="!!localAutomationSettings.automation.dog_auto_feed" label="自家看家犬自动续粮（仅用背包）" @update:model-value="v => toggleSwitch('dog_auto_feed', v)" />
            </div>
          </div>

          <div class="border-t border-gray-100 pt-3 dark:border-gray-700">
            <div class="mb-2 text-xs text-gray-500 font-semibold dark:text-gray-400">
              化肥与农场商店自动购买
            </div>
            <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
              <BaseSwitch :model-value="!!localAutomationSettings.automation.fertilizer_gift" label="自动填充化肥礼包" @update:model-value="v => toggleSwitch('fertilizer_gift', v)" />
              <BaseSwitch :model-value="!!localAutomationSettings.automation.fertilizer_buy_organic" label="自动购买有机化肥" @update:model-value="v => toggleSwitch('fertilizer_buy_organic', v)" />
              <BaseSwitch :model-value="!!localAutomationSettings.automation.fertilizer_buy_normal" label="自动购买无机化肥" @update:model-value="v => toggleSwitch('fertilizer_buy_normal', v)" />
              <BaseSwitch :model-value="!!localAutomationSettings.automation.rare_shop_auto_buy" label="启用稀有商店自动购买" @update:model-value="v => toggleSwitch('rare_shop_auto_buy', v)" />
              <BaseSwitch :model-value="!!localAutomationSettings.automation.rare_shop_allow_gold" label="稀有商店允许金币购买" @update:model-value="v => toggleSwitch('rare_shop_allow_gold', v)" />
              <BaseSwitch :model-value="!!localAutomationSettings.automation.rare_shop_allow_diamond" label="稀有商店允许钻石购买（谨慎）" @update:model-value="v => toggleSwitch('rare_shop_allow_diamond', v)" />
              <div class="inline-flex items-center gap-1.5">
                <BaseSwitch :model-value="!!localAutomationSettings.automation.mystery_shop_auto_buy" label="自动购买神秘商人商品" @update:model-value="v => toggleSwitch('mystery_shop_auto_buy', v)" />
                <button
                  class="inline-grid h-7 w-7 shrink-0 place-items-center rounded-md text-gray-400 transition hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700 dark:hover:text-gray-200"
                  type="button"
                  title="设置神秘商人允许使用的货币"
                  @click="mysteryShopSettingsVisible = true"
                >
                  <span class="i-carbon-settings text-base" />
                </button>
              </div>
            </div>
          </div>

          <!-- 化肥详细参数与施肥策略 -->
          <div class="border-t border-gray-100 pt-3 space-y-3 dark:border-gray-700">
            <div v-if="localAutomationSettings.automation.fertilizer_buy_organic || localAutomationSettings.automation.fertilizer_buy_normal" class="rounded-lg bg-green-50 p-3 text-sm space-y-3 dark:bg-green-900/20">
              <div v-if="localAutomationSettings.automation.fertilizer_buy_organic" class="flex flex-wrap gap-4">
                <BaseInput v-model.number="localAutomationSettings.fertilizerBuyOrganicCount" label="有机肥购买数量" type="number" min="1" max="10000" />
                <BaseInput v-model.number="localAutomationSettings.fertilizerBuyOrganicThresholdHours" label="有机肥触发阈值 (小时)" type="number" min="1" max="990" />
              </div>
              <div v-if="localAutomationSettings.automation.fertilizer_buy_normal" class="flex flex-wrap gap-4">
                <BaseInput v-model.number="localAutomationSettings.fertilizerBuyNormalCount" label="无机肥购买数量" type="number" min="1" max="10000" />
                <BaseInput v-model.number="localAutomationSettings.fertilizerBuyNormalThresholdHours" label="无机肥触发阈值 (小时)" type="number" min="1" max="990" />
              </div>
              <div class="flex flex-wrap gap-4">
                <BaseInput v-model.number="localAutomationSettings.fertilizerBuyCheckIntervalMinutes" label="购肥检测间隔 (分钟)" type="number" min="1" max="1440" />
              </div>
            </div>

            <div class="border border-amber-200 rounded-lg bg-amber-50/60 p-3 dark:border-amber-800/60 dark:bg-amber-900/10">
              <div class="mb-2 text-xs text-amber-800 font-medium dark:text-amber-300">
                施肥土地范围
              </div>
              <div class="grid grid-cols-2 gap-2 md:grid-cols-6">
                <label
                  v-for="option in fertilizerLandTypeOptions"
                  :key="option.value"
                  class="flex cursor-pointer items-center gap-1.5 rounded bg-white px-2 py-1 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300"
                >
                  <input
                    v-model="localAutomationSettings.automation.fertilizer_land_types"
                    :value="option.value"
                    type="checkbox"
                    class="h-3.5 w-3.5"
                  >
                  <span>{{ option.label }}</span>
                </label>
              </div>
            </div>

            <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
              <BaseSelect
                v-model="localAutomationSettings.automation.fertilizer"
                label="施肥策略"
                :options="fertilizerOptions"
              />
              <div class="flex items-end pb-1">
                <BaseSwitch
                  v-model="localAutomationSettings.automation.fertilizer_multi_season"
                  label="多季作物补肥"
                />
              </div>
            </div>

            <div v-if="isFastMatureFertilizerMode(localAutomationSettings.automation.fertilizer)" class="flex flex-wrap items-end gap-3 rounded-lg bg-amber-50 p-3 text-sm dark:bg-amber-900/20">
              <BaseInput
                v-model.number="localAutomationSettings.automation.fertilizer_smart_seconds"
                label="快成熟判定秒数"
                type="number"
                min="30"
                max="3600"
                class="w-40"
              />
              <span class="pb-2 text-xs text-gray-500 dark:text-gray-400">
                距离成熟 ≤ 此秒数时触发施肥（默认 300 秒）
              </span>
            </div>

            <div class="flex justify-end">
              <BaseButton variant="primary" size="sm" :loading="automationSaving" @click="saveAutomationSettings">
                保存施肥与购肥参数
              </BaseButton>
            </div>
          </div>
        </div>
      </div>

      <!-- 2. 农场选种策略与巡田间隔 -->
      <div class="rounded-xl bg-white p-4 shadow-sm space-y-4 dark:bg-gray-800">
        <div>
          <h3 class="flex items-center gap-2 text-base text-gray-900 font-semibold dark:text-gray-100">
            <span class="i-carbon-crop-growth text-emerald-500" />
            农场种植策略与巡田节奏
          </h3>
          <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            配置选种规则、2×2 大作物优先级、背包种子顺序与农田巡检间隔。
          </p>
        </div>

        <div v-if="settingsLoading" class="py-6 text-center text-sm text-gray-500">
          正在加载农场策略...
        </div>

        <template v-else>
          <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
            <BaseSelect
              v-model="localStrategySettings.plantingStrategy"
              label="种植策略"
              :options="plantingStrategyOptions"
            />
            <BaseSelect
              v-if="localStrategySettings.plantingStrategy === 'preferred'"
              v-model="localStrategySettings.preferredSeedId"
              label="优先种植种子"
              :options="preferredSeedOptions"
            />
            <BaseSelect
              v-else-if="localStrategySettings.plantingStrategy === 'bag_priority' && localStrategySettings.bagSeedFallbackStrategy === 'preferred'"
              v-model="localStrategySettings.preferredSeedId"
              label="优先种植种子"
              :options="preferredSeedOptions"
            />
            <div v-else class="flex flex-col gap-1.5">
              <label class="text-sm text-gray-700 font-medium dark:text-gray-300">
                {{ localStrategySettings.plantingStrategy === 'bag_priority' ? '第二优先策略预览' : '策略选种预览' }}
              </label>
              <div class="ui-subtle-panel w-full flex items-center justify-between rounded-xl px-3 py-2 text-sm text-gray-500 dark:text-gray-400">
                <span class="truncate">{{ strategyPreviewLabel ?? '加载中...' }}</span>
              </div>
            </div>
          </div>

          <div class="border border-emerald-200 rounded-lg bg-emerald-50/70 p-3 dark:border-emerald-800/50 dark:bg-emerald-900/20">
            <BaseSwitch
              v-model="localStrategySettings.prioritize2x2Crops"
              label="优先种植 2×2 四格作物"
            />
            <p class="mt-1.5 text-xs text-emerald-700/90 leading-5 dark:text-emerald-300/90">
              开启后根据背包四格种子优先种植 2×2 区域；残株预计 60 秒内清空时最多预留一个方块等待，超时自动回退普通单格种植。
            </p>
          </div>

          <div v-if="localStrategySettings.plantingStrategy === 'bag_priority'" class="space-y-3">
            <BaseSelect
              v-model="localStrategySettings.bagSeedFallbackStrategy"
              label="背包无种子时回退策略"
              :options="bagFallbackStrategyOptions"
            />
            <BagSeedPriorityPanel
              :seeds="bagSeeds"
              :sorted-seeds="sortedBagSeeds"
              :unplanned-seeds="unplannedBagSeeds"
              :loading="bagSeedsLoading"
              :error="bagSeedsError"
              @reset="resetBagSeedPriority"
              @move="moveBagSeed"
              @reorder="reorderBagSeed"
              @pin-top="pinBagSeedToTop"
              @remove="removeBagSeedPriority"
              @add="addBagSeedToPriority"
              @add-all="addAllBagSeedsToPriority"
              @drag-start="startBagSeedDrag"
              @drag-over="dragOverBagSeed"
              @drop="dropBagSeed"
            />
          </div>

          <div class="grid grid-cols-1 gap-3 border-t border-gray-100 pt-3 sm:grid-cols-4 dark:border-gray-700">
            <BaseInput v-model.number="localStrategySettings.intervals.farmMin" label="农田巡检最短 (秒)" type="number" min="2" max="3600" />
            <BaseInput v-model.number="localStrategySettings.intervals.farmMax" label="农田巡检最长 (秒)" type="number" min="2" max="3600" />
            <BaseInput v-model.number="localStrategySettings.plantDelaySeconds" label="种植单块延迟 (秒)" type="number" min="0" max="60" />
            <div class="flex items-end pb-1">
              <BaseSwitch v-model="localStrategySettings.plantOrderRandom" label="随机地块顺序种植" />
            </div>
          </div>

          <div class="flex justify-end border-t border-gray-100 pt-3 dark:border-gray-700">
            <BaseButton variant="primary" size="sm" :loading="strategySaving" @click="saveStrategySettings">
              保存农场种植策略
            </BaseButton>
          </div>
        </template>
      </div>

      <!-- 神秘商人货币选择弹窗 -->
      <div v-if="mysteryShopSettingsVisible" class="fixed inset-0 z-50 grid place-items-center bg-gray-950/45 p-4 backdrop-blur-[2px]" @click.self="mysteryShopSettingsVisible = false">
        <div class="max-w-md w-full overflow-hidden border border-gray-200 rounded-2xl bg-white p-5 shadow-2xl space-y-3 dark:border-gray-700 dark:bg-gray-800">
          <div class="flex items-center justify-between">
            <h4 class="text-base text-gray-900 font-semibold dark:text-gray-100">
              神秘商人允许使用的货币
            </h4>
            <button type="button" class="text-gray-400 hover:text-gray-700" @click="mysteryShopSettingsVisible = false">
              <span class="i-carbon-close text-xl" />
            </button>
          </div>
          <div class="space-y-2">
            <BaseSwitch :model-value="!!localAutomationSettings.automation.mystery_shop_allow_gold" label="允许金币购买" @update:model-value="v => toggleSwitch('mystery_shop_allow_gold', v)" />
            <BaseSwitch :model-value="!!localAutomationSettings.automation.mystery_shop_allow_coupon" label="允许点券购买" @update:model-value="v => toggleSwitch('mystery_shop_allow_coupon', v)" />
            <BaseSwitch :model-value="!!localAutomationSettings.automation.mystery_shop_allow_gold_bean" label="允许金豆豆购买" @update:model-value="v => toggleSwitch('mystery_shop_allow_gold_bean', v)" />
          </div>
          <div class="flex justify-end pt-2">
            <BaseButton size="sm" @click="mysteryShopSettingsVisible = false">
              完成
            </BaseButton>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
