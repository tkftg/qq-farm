<script setup lang="ts">
import { ref } from 'vue'
import BagSeedPriorityPanel from '@/components/settings/BagSeedPriorityPanel.vue'
import PastureStrategyPanel from '@/components/settings/PastureStrategyPanel.vue'
import PetTravelStrategyPanel from '@/components/settings/PetTravelStrategyPanel.vue'
import StealWhitelistPanel from '@/components/settings/StealWhitelistPanel.vue'
import StrategyTimingPanel from '@/components/settings/StrategyTimingPanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

interface SelectOption<T = string | number> {
  label: string
  value: T
  disabled?: boolean
}

interface BagSeedItem {
  seedId: number
  name: string
  count: number
  requiredLevel: number
  plantSize: number
}

interface StrategySettings {
  plantingStrategy: string
  preferredSeedId: number
  pastureBuyStrategy: string
  pasturePreferredAnimal: number
  pastureGrassThreshold: number
  pastureStealWhitelist: number[]
  petTravelDogStrategy: string
  petTravelPreferredDog: number
  petTravelFoodStrategy: string
  petTravelPreferredFood: number
  petTravelPreferredFoodLevel: number
  petTravelAcceptInviteGids: number[]
  petTravelSendInviteGids: number[]
  prioritize2x2Crops: boolean
  bagSeedPriority: number[]
  bagSeedFallbackStrategy: string
  stealDelaySeconds: number
  stealDelayMaxSeconds: number
  plantOrderRandom: boolean
  plantDelaySeconds: number
  intervals: {
    farmMin: number
    farmMax: number
    helpMin: number
    helpMax: number
    stealMin: number
    stealMax: number
    pastureMin: number
    pastureMax: number
  }
  friendQuietHours: {
    enabled: boolean
    start: string
    end: string
    minSleepMinutes: number
    maxSleepMinutes: number
    wakeBeforeMinutes: number
    watchlistWakeBeforeMinutes: number
    pauseUntil: string
    idleProtectionEnabled: boolean
  }
}

withDefaults(defineProps<{
  currentAccountName: string | null
  currentAccountId: string | number | null | undefined
  loading: boolean
  saving: boolean
  plantingStrategyOptions: SelectOption[]
  preferredSeedOptions: SelectOption<number>[]
  bagFallbackStrategyOptions: SelectOption[]
  strategyPreviewLabel: string | null
  bagSeeds: BagSeedItem[]
  sortedBagSeeds: BagSeedItem[]
  unplannedBagSeeds: BagSeedItem[]
  bagSeedsLoading: boolean
  bagSeedsError: string | null
  title?: string
  saveLabel?: string
}>(), {
  title: '策略设置',
  saveLabel: '保存策略设置',
})

const emit = defineEmits<{
  resetBagSeedPriority: []
  moveBagSeed: [seedId: number, direction: -1 | 1]
  reorderBagSeed: [sourceSeedId: number, targetSeedId: number]
  pinBagSeedToTop: [seedId: number]
  removeBagSeed: [seedId: number]
  addBagSeed: [seedId: number]
  addAllBagSeeds: []
  startBagSeedDrag: [seedId: number, event: DragEvent]
  dragOverBagSeed: [seedId: number, event: DragEvent]
  dropBagSeed: [seedId: number, event: DragEvent]
  save: []
}>()

const settings = defineModel<StrategySettings>('settings', { required: true })

type StrategyModuleSection = 'farm' | 'pasture' | 'petTravel' | 'social'
const activeSection = ref<StrategyModuleSection>('farm')
const moduleSections: Array<{ key: StrategyModuleSection, label: string, icon: string }> = [
  { key: 'farm', label: '农场选种', icon: 'i-carbon-sprout' },
  { key: 'pasture', label: '牧场策略', icon: 'i-carbon-home' },
  { key: 'petTravel', label: '宠物旅行策略', icon: 'i-carbon-compass' },
  { key: 'social', label: '好友与巡检时间', icon: 'i-carbon-time' },
]
</script>

<template>
  <div class="space-y-4">
    <div class="flex items-center justify-between">
      <h3 class="flex items-center gap-2 text-lg text-gray-900 font-bold dark:text-gray-100">
        <div class="i-fas-cog text-lg" />
        {{ title }}
        <span v-if="currentAccountName" class="ml-2 text-sm text-gray-500 font-normal dark:text-gray-400">
          ({{ currentAccountName }})
        </span>
      </h3>
    </div>

    <div v-if="loading" class="py-4 text-center text-gray-500">
      <div class="i-svg-spinners-ring-resize mx-auto mb-2 text-2xl" />
      <p>加载中...</p>
    </div>

    <div v-else-if="!currentAccountId" class="py-8 text-center text-gray-500">
      <div class="i-carbon-settings-adjust mx-auto mb-2 text-3xl text-gray-400" />
      <p>请先选择账号</p>
    </div>

    <div v-else class="space-y-4">
      <div class="flex flex-wrap gap-2 border-b border-gray-100 pb-3 dark:border-gray-700">
        <button
          v-for="sec in moduleSections"
          :key="sec.key"
          type="button"
          class="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors"
          :class="activeSection === sec.key
            ? 'text-white shadow-sm'
            : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600'"
          :style="activeSection === sec.key ? { background: 'var(--theme-gradient)' } : {}"
          @click="activeSection = sec.key"
        >
          <span :class="sec.icon" />
          <span>{{ sec.label }}</span>
        </button>
      </div>

      <div v-show="activeSection === 'farm'" class="space-y-4">
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <BaseSelect
            v-model="settings.plantingStrategy"
            label="种植策略"
            :options="plantingStrategyOptions"
          />
          <BaseSelect
            v-if="settings.plantingStrategy === 'preferred'"
            v-model="settings.preferredSeedId"
            label="优先种植种子"
            :options="preferredSeedOptions"
          />
          <BaseSelect
            v-else-if="settings.plantingStrategy === 'bag_priority' && settings.bagSeedFallbackStrategy === 'preferred'"
            v-model="settings.preferredSeedId"
            label="优先种植种子"
            :options="preferredSeedOptions"
          />
          <div v-else class="flex flex-col gap-1.5">
            <label class="text-sm text-gray-700 font-medium dark:text-gray-300">
              {{ settings.plantingStrategy === 'bag_priority' ? '第二优先策略预览' : '策略选种预览' }}
            </label>
            <div
              class="ui-subtle-panel w-full flex items-center justify-between rounded-xl px-3 py-2 text-sm text-gray-500 dark:text-gray-400"
            >
              <span class="truncate">{{ strategyPreviewLabel ?? '加载中...' }}</span>
              <div class="i-carbon-chevron-down shrink-0 text-base text-gray-400 opacity-60" />
            </div>
          </div>
        </div>

        <div class="border border-emerald-200 rounded-lg bg-emerald-50/70 p-3 dark:border-emerald-800/50 dark:bg-emerald-900/20">
          <BaseSwitch
            v-model="settings.prioritize2x2Crops"
            label="优先种植 2×2 作物"
          />
          <p class="mt-2 text-xs text-emerald-700/90 leading-5 dark:text-emerald-300/90">
            开启后会根据背包中的四格种子优先种植完整 2×2 区域；残株预计 60 秒内清空时最多预留一个方块等待（等待上限 60 秒），超时或无法在 60 秒内清空的空地立即回到普通种植。四格种子不会从商城购买。
          </p>
        </div>

        <div v-if="settings.plantingStrategy === 'bag_priority'" class="space-y-3">
          <BaseSelect
            v-model="settings.bagSeedFallbackStrategy"
            label="第二优先策略"
            :options="bagFallbackStrategyOptions"
          />
          <BagSeedPriorityPanel
            :seeds="bagSeeds"
            :sorted-seeds="sortedBagSeeds"
            :unplanned-seeds="unplannedBagSeeds"
            :loading="bagSeedsLoading"
            :error="bagSeedsError"
            @reset="emit('resetBagSeedPriority')"
            @move="(seedId, direction) => emit('moveBagSeed', seedId, direction)"
            @reorder="(sourceSeedId, targetSeedId) => emit('reorderBagSeed', sourceSeedId, targetSeedId)"
            @pin-top="seedId => emit('pinBagSeedToTop', seedId)"
            @remove="seedId => emit('removeBagSeed', seedId)"
            @add="seedId => emit('addBagSeed', seedId)"
            @add-all="emit('addAllBagSeeds')"
            @drag-start="(seedId, event) => emit('startBagSeedDrag', seedId, event)"
            @drag-over="(seedId, event) => emit('dragOverBagSeed', seedId, event)"
            @drop="(seedId, event) => emit('dropBagSeed', seedId, event)"
          />
        </div>
      </div>

      <div v-show="activeSection === 'pasture'">
        <PastureStrategyPanel :settings="settings" />
      </div>

      <div v-show="activeSection === 'petTravel'">
        <PetTravelStrategyPanel v-model:settings="settings" />
      </div>

      <div v-show="activeSection === 'social'" class="space-y-4">
        <StealWhitelistPanel />
        <StrategyTimingPanel v-model:settings="settings" />
      </div>

      <div class="flex justify-end gap-2 border-t pt-3 dark:border-gray-700">
        <BaseButton
          variant="primary"
          size="sm"
          :loading="saving"
          @click="emit('save')"
        >
          {{ saveLabel }}
        </BaseButton>
      </div>
    </div>
  </div>
</template>
