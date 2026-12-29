<script setup lang="ts">
import { computed, ref } from 'vue'
import PetTravelModuleSettingsPanel from '@/components/modules/PetTravelModuleSettingsPanel.vue'
import PetTravelPanel from '@/components/PetTravelPanel.vue'

const currentTab = ref<'overview' | 'settings'>('overview')

const currentPanel = computed(() =>
  currentTab.value === 'settings' ? PetTravelModuleSettingsPanel : PetTravelPanel,
)
</script>

<template>
  <div class="page-stack">
    <div>
      <h1 class="flex items-center gap-2">
        <span class="i-carbon-compass text-amber-500" />
        宠物旅行板块
      </h1>
      <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
        宠物出行、结伴邀请、明信片纪念册、旅行商店、地图游记以及旅行专属自动开关与派遣策略
      </p>
    </div>

    <div class="segmented travel-tabs">
      <button
        type="button"
        :aria-pressed="currentTab === 'overview'"
        @click="currentTab = 'overview'"
      >
        <div class="flex items-center justify-center gap-2">
          <div class="i-carbon-compass text-base" />
          <span>旅行经营</span>
        </div>
      </button>
      <button
        type="button"
        :aria-pressed="currentTab === 'settings'"
        @click="currentTab = 'settings'"
      >
        <div class="flex items-center justify-center gap-2">
          <div class="i-carbon-settings-adjust text-base" />
          <span>开关与策略</span>
        </div>
      </button>
    </div>

    <div class="min-w-0">
      <component :is="currentPanel" :key="currentTab" />
    </div>
  </div>
</template>

<style scoped>
.travel-tabs {
  max-width: 420px;
  padding: 6px;
  gap: 6px;
}
.travel-tabs button {
  flex: 1;
  min-height: 40px;
}
.travel-tabs button[aria-pressed='true'] {
  color: white;
  background: var(--theme-gradient);
  box-shadow: var(--button-shadow);
}
</style>
