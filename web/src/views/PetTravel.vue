<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PetTravelModuleSettingsPanel from '@/components/modules/PetTravelModuleSettingsPanel.vue'
import PetTravelPanel from '@/components/PetTravelPanel.vue'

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
  currentTab.value === 'settings' ? PetTravelModuleSettingsPanel : PetTravelPanel,
)
</script>

<template>
  <div class="page-stack">
    <div class="page-heading-row">
      <div class="flex items-center gap-3">
        <div class="section-icon">
          <span class="i-carbon-compass text-lg" />
        </div>
        <div>
          <h1>宠物旅行板块</h1>
          <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
            宠物出行、结伴邀请、明信片纪念册、旅行商店、地图游记以及旅行专属自动开关与派遣策略
          </p>
        </div>
      </div>
    </div>

    <div class="segmented segmented-accent travel-tabs">
      <button
        type="button"
        :aria-pressed="currentTab === 'overview'"
        @click="switchTab('overview')"
      >
        <div class="flex items-center justify-center gap-2">
          <div class="i-carbon-compass text-base" />
          <span>旅行经营</span>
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
.travel-tabs {
  max-width: 420px;
}
.travel-tabs button {
  flex: 1;
  min-height: 40px;
}
</style>
