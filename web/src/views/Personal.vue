<script setup lang="ts">
import { computed, ref } from 'vue'
import BagPanel from '@/components/BagPanel.vue'
import ExtraFeaturesPanel from '@/components/ExtraFeaturesPanel.vue'
import FarmPanel from '@/components/FarmPanel.vue'
import PasturePanel from '@/components/PasturePanel.vue'
import PetTravelPanel from '@/components/PetTravelPanel.vue'
import RestaurantPanel from '@/components/RestaurantPanel.vue'
import TaskPanel from '@/components/TaskPanel.vue'
import { useAccountStore } from '@/stores/account'

const accounts = useAccountStore()
const currentTab = ref<'farm' | 'pasture' | 'restaurant' | 'petTravel' | 'bag' | 'task' | 'extra'>('farm')

// 用三元而不是查表：模板里对对象下标取动态 key 拿不稳组件引用，
// 实测切 tab 后高亮变了但面板还是旧的。三元表达式和原来 3 个 tab 时一致。
// 这里刻意不用 <Transition mode="out-in">：套一层过渡后，切 tab 时按钮高亮会变，
// 但面板一直停在旧组件上（实测加不加 :key 都一样）。去掉过渡后切换正常。
const currentPanel = computed(() =>
  currentTab.value === 'pasture'
    ? PasturePanel
    : currentTab.value === 'restaurant'
      ? RestaurantPanel
      : currentTab.value === 'petTravel'
        ? PetTravelPanel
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
    <h1>个人空间</h1>
    <div class="segmented personal-tabs">
      <button
        :aria-pressed="currentTab === 'farm'"
        @click="currentTab = 'farm'"
      >
        <div class="flex items-center space-x-2">
          <div class="i-carbon-sprout text-lg" />
          <span>我的农场</span>
        </div>
      </button>
      <button
        :aria-pressed="currentTab === 'pasture'"
        @click="currentTab = 'pasture'"
      >
        <div class="flex items-center space-x-2">
          <div class="i-carbon-home text-lg" />
          <span>我的牧场</span>
        </div>
      </button>
      <button
        :aria-pressed="currentTab === 'restaurant'"
        @click="currentTab = 'restaurant'"
      >
        <div class="flex items-center space-x-2">
          <div class="i-carbon-restaurant text-lg" />
          <span>我的餐厅</span>
        </div>
      </button>
      <button
        :aria-pressed="currentTab === 'petTravel'"
        @click="currentTab = 'petTravel'"
      >
        <div class="flex items-center space-x-2">
          <div class="i-carbon-compass text-lg" />
          <span>宠物旅行</span>
        </div>
      </button>
      <button
        :aria-pressed="currentTab === 'bag'"
        @click="currentTab = 'bag'"
      >
        <div class="flex items-center space-x-2">
          <div class="i-carbon-box text-lg" />
          <span>我的背包</span>
        </div>
      </button>
      <button
        :aria-pressed="currentTab === 'task'"
        @click="currentTab = 'task'"
      >
        <div class="flex items-center space-x-2">
          <div class="i-carbon-task text-lg" />
          <span>我的任务</span>
        </div>
      </button>
      <button
        :aria-pressed="currentTab === 'extra'"
        @click="currentTab = 'extra'"
      >
        <div class="flex items-center space-x-2">
          <div class="i-carbon-apps text-lg" />
          <span>扩展功能</span>
        </div>
      </button>
    </div>

    <div class="min-w-0">
      <component :is="currentPanel" :key="currentTab === 'extra' ? accounts.currentAccountId : currentTab" />
    </div>
  </div>
</template>

<style scoped>
.personal-tabs {
  width: 100%;
  padding: 8px;
  gap: 8px;
}
.personal-tabs button {
  flex: 1;
  min-height: 48px;
}
.personal-tabs button > div {
  justify-content: center;
}
.personal-tabs button[aria-pressed='true'] {
  color: white;
  background: var(--theme-gradient);
  box-shadow: var(--button-shadow);
}
@media (max-width: 899px) {
  .personal-tabs {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
    padding: 4px;
  }
  .personal-tabs button {
    min-width: 0;
    padding: 6px 0;
  }
}
@media (max-width: 479px) {
  .personal-tabs button {
    font-size: 0.75rem;
  }
  .personal-tabs button > div {
    flex-direction: column;
    gap: 4px;
  }
  .personal-tabs button span {
    margin: 0;
  }
}
</style>
