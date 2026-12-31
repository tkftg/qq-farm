<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import BagPanel from '@/components/BagPanel.vue'
import ExtraFeaturesPanel from '@/components/ExtraFeaturesPanel.vue'
import FarmPanel from '@/components/FarmPanel.vue'
import FarmModuleSettingsPanel from '@/components/modules/FarmModuleSettingsPanel.vue'
import TaskPanel from '@/components/TaskPanel.vue'
import { useAccountStore } from '@/stores/account'
import { useShopStore } from '@/stores/shop'
import Analytics from '@/views/Analytics.vue'
import Illustrated from '@/views/Illustrated.vue'
import Shop from '@/views/Shop.vue'

type FarmTabKey = 'farm' | 'settings' | 'shop' | 'illustrated' | 'analytics' | 'bag' | 'task' | 'extra'

const VALID_FARM_TABS = new Set<FarmTabKey>([
  'farm',
  'settings',
  'shop',
  'illustrated',
  'analytics',
  'bag',
  'task',
  'extra',
])

const route = useRoute()
const router = useRouter()
const accounts = useAccountStore()
const shopStore = useShopStore()
const { currentAccountId } = storeToRefs(accounts)
const { mysteryOffer, mysteryOfferAccountId } = storeToRefs(shopStore)

const currentTab = ref<FarmTabKey>('farm')

const hasActiveMysteryOffer = computed(() => {
  const offer = mysteryOffer.value
  if (!currentAccountId.value || mysteryOfferAccountId.value !== String(currentAccountId.value))
    return false
  if (!offer?.active || offer.purchased)
    return false
  const endTime = Number(offer.endTime || 0)
  const endMs = endTime > 10_000_000_000 ? endTime : endTime * 1000
  return !endMs || endMs > Date.now()
})

const tabs: Array<{ key: FarmTabKey, label: string, icon: string }> = [
  { key: 'farm', label: '我的农田', icon: 'i-carbon-sprout' },
  { key: 'settings', label: '开关与选种', icon: 'i-carbon-settings-adjust' },
  { key: 'shop', label: '农场商城', icon: 'i-carbon-shopping-cart' },
  { key: 'illustrated', label: '作物图鉴', icon: 'i-carbon-book' },
  { key: 'analytics', label: '种植分析', icon: 'i-carbon-analytics' },
  { key: 'bag', label: '农场背包', icon: 'i-carbon-box' },
  { key: 'task', label: '农场任务', icon: 'i-carbon-task' },
  { key: 'extra', label: '农场工具', icon: 'i-carbon-apps' },
]

watch(() => route.query.tab, (rawTab) => {
  const t = String(rawTab || '').trim()
  // 兼容旧版 /personal?tab=pasture|restaurant|petTravel 跳转至独立板块
  if (t === 'pasture') {
    router.replace('/pasture')
    return
  }
  if (t === 'restaurant') {
    router.replace('/restaurant')
    return
  }
  if (t === 'petTravel') {
    router.replace('/pet-travel')
    return
  }
  if (VALID_FARM_TABS.has(t as FarmTabKey))
    currentTab.value = t as FarmTabKey
}, { immediate: true })

function selectTab(key: FarmTabKey) {
  currentTab.value = key
  const nextQuery = { ...route.query }
  delete nextQuery.shopTab
  if (key === 'farm')
    delete nextQuery.tab
  else
    nextQuery.tab = key
  void router.replace({ path: '/farm', query: nextQuery })
}

const isEmbeddedSubView = computed(() =>
  currentTab.value === 'shop' || currentTab.value === 'illustrated' || currentTab.value === 'analytics',
)

const currentPanel = computed(() =>
  currentTab.value === 'settings'
    ? FarmModuleSettingsPanel
    : currentTab.value === 'shop'
      ? Shop
      : currentTab.value === 'illustrated'
        ? Illustrated
        : currentTab.value === 'analytics'
          ? Analytics
          : currentTab.value === 'bag'
            ? BagPanel
            : currentTab.value === 'task'
              ? TaskPanel
              : currentTab.value === 'extra'
                ? ExtraFeaturesPanel
                : FarmPanel,
)
</script>

<template>
  <div class="page-stack">
    <div class="page-heading-row">
      <div class="flex items-center gap-3">
        <div class="section-icon">
          <span class="i-carbon-sprout text-lg" />
        </div>
        <div>
          <h1>农场板块</h1>
          <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
            农田经营、农场自动开关与选种策略、种子道具商城、作物图鉴、种植效率分析及农场周边工具
          </p>
        </div>
      </div>
    </div>

    <div class="segmented segmented-accent farm-module-tabs">
      <button
        v-for="item in tabs"
        :key="item.key"
        type="button"
        :aria-pressed="currentTab === item.key"
        @click="selectTab(item.key)"
      >
        <div class="flex items-center justify-center gap-1.5">
          <div class="text-base" :class="item.icon" />
          <span>{{ item.label }}</span>
          <span
            v-if="item.key === 'shop' && hasActiveMysteryOffer"
            class="h-2 w-2 rounded-full bg-amber-400"
            title="神秘商人营业中"
          />
        </div>
      </button>
    </div>

    <div class="min-w-0">
      <component
        :is="currentPanel"
        :key="currentTab === 'extra' ? `${currentTab}-${accounts.currentAccountId}` : currentTab"
        v-bind="isEmbeddedSubView ? { embedded: true } : {}"
      />
    </div>
  </div>
</template>

<style scoped>
.farm-module-tabs {
  width: 100%;
  display: flex;
  flex-wrap: wrap;
}
.farm-module-tabs button {
  flex: 1 1 auto;
  min-height: 42px;
  padding: 6px 10px;
}
@media (max-width: 899px) {
  .farm-module-tabs {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 4px;
    padding: 4px;
  }
  .farm-module-tabs button {
    min-width: 0;
    padding: 6px 4px;
    font-size: 0.78rem;
  }
}
@media (max-width: 539px) {
  .farm-module-tabs {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
