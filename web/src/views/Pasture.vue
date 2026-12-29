<script setup lang="ts">
import { computed, ref } from 'vue'
import PastureModuleSettingsPanel from '@/components/modules/PastureModuleSettingsPanel.vue'
import PasturePanel from '@/components/PasturePanel.vue'

const currentTab = ref<'overview' | 'settings'>('overview')

const currentPanel = computed(() =>
  currentTab.value === 'settings' ? PastureModuleSettingsPanel : PasturePanel,
)
</script>

<template>
  <div class="page-stack">
    <div>
      <h1 class="flex items-center gap-2">
        <span class="i-carbon-home text-sky-600 dark:text-sky-400" />
        牧场板块
      </h1>
      <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
        牧场动物养殖、货架与灾害处理、育种室、牧场任务以及牧场专属自动开关与买动物策略
      </p>
    </div>

    <div class="segmented pasture-tabs">
      <button
        type="button"
        :aria-pressed="currentTab === 'overview'"
        @click="currentTab = 'overview'"
      >
        <div class="flex items-center justify-center gap-2">
          <div class="i-carbon-home text-base" />
          <span>牧场经营</span>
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
.pasture-tabs {
  max-width: 420px;
  padding: 6px;
  gap: 6px;
}
.pasture-tabs button {
  flex: 1;
  min-height: 40px;
}
.pasture-tabs button[aria-pressed='true'] {
  color: white;
  background: var(--theme-gradient);
  box-shadow: var(--button-shadow);
}
</style>
