<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PastureModuleSettingsPanel from '@/components/modules/PastureModuleSettingsPanel.vue'
import PasturePanel from '@/components/PasturePanel.vue'

const route = useRoute()
const router = useRouter()

function resolveTab(): 'overview' | 'settings' {
  return route.query.tab === 'settings' ? 'settings' : 'overview'
}

const currentTab = ref<'overview' | 'settings'>(resolveTab())

watch(() => route.query.tab, () => {
  currentTab.value = resolveTab()
})

function switchTab(tab: 'overview' | 'settings') {
  currentTab.value = tab
  const nextQuery = { ...route.query }
  if (tab === 'overview')
    delete nextQuery.tab
  else
    nextQuery.tab = tab
  void router.replace({ query: nextQuery })
}

const currentPanel = computed(() =>
  currentTab.value === 'settings' ? PastureModuleSettingsPanel : PasturePanel,
)
</script>

<template>
  <div class="page-stack">
    <div class="page-heading-row">
      <div class="flex items-center gap-3">
        <div class="section-icon">
          <span class="i-carbon-home text-lg" />
        </div>
        <div>
          <h1>牧场板块</h1>
          <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
            牧场动物养殖、货架与灾害处理、育种室、牧场任务以及牧场专属自动开关与买动物策略
          </p>
        </div>
      </div>
    </div>

    <div class="segmented segmented-accent pasture-tabs">
      <button
        type="button"
        :aria-pressed="currentTab === 'overview'"
        @click="switchTab('overview')"
      >
        <div class="flex items-center justify-center gap-2">
          <div class="i-carbon-home text-base" />
          <span>牧场经营</span>
        </div>
      </button>
      <button
        type="button"
        :aria-pressed="currentTab === 'settings'"
        @click="switchTab('settings')"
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
}
.pasture-tabs button {
  flex: 1;
  min-height: 40px;
}
</style>
