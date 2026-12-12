<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import MysteryMerchantBanner from '@/components/shop/MysteryMerchantBanner.vue'
import Sidebar from '@/components/Sidebar.vue'
import TopAccountMenu from '@/components/TopAccountMenu.vue'
import { menuRoutes } from '@/router/menu'
import { useAppStore } from '@/stores/app'

const appStore = useAppStore()
const { loginPageConfig, sidebarOpen } = storeToRefs(appStore)
const headerLogoFailed = ref(false)

onMounted(() => {
  appStore.fetchLoginPageConfig()
})

onUnmounted(() => {
  // 清理逻辑
})

watch(() => loginPageConfig.value.logoUrl, () => {
  headerLogoFailed.value = false
})
</script>

<template>
  <div class="workspace w-full flex overflow-hidden">
    <!-- Mobile Sidebar Overlay -->
    <div
      v-if="sidebarOpen"
      class="fixed inset-0 z-40 bg-gray-950/55 backdrop-blur-md transition-opacity lg:hidden"
      @click="appStore.closeSidebar"
    />

    <Sidebar />

    <main class="relative h-full min-h-0 min-w-0 flex flex-1 flex-col overflow-hidden">
      <header class="workspace-header relative z-30 shrink-0">
        <div class="page-width flex items-center justify-between gap-3">
          <div class="min-w-0 flex items-center gap-3">
            <button
              aria-label="展开导航"
              :aria-expanded="sidebarOpen"
              class="h-9 w-9 flex items-center justify-center rounded-lg text-gray-500 transition lg:hidden hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
              @click="appStore.toggleSidebar"
            >
              <div class="i-carbon-menu text-xl" />
            </button>
            <div class="h-8 w-8 flex flex-none items-center justify-center overflow-hidden rounded-lg lg:hidden" :style="{ background: 'var(--theme-gradient)' }">
              <img
                v-if="loginPageConfig.logoUrl && !headerLogoFailed"
                :src="loginPageConfig.logoUrl"
                :alt="`${loginPageConfig.title || 'QQ农场智能助手'}图标`"
                class="h-full w-full object-cover"
                @error="headerLogoFailed = true"
              >
              <div v-else class="i-carbon-sprout text-base text-white" />
            </div>
            <div class="mobile-brand truncate text-sm font-semibold lg:hidden">
              {{ loginPageConfig.title || 'QQ农场智能助手' }}
            </div>
            <div class="workspace-path hidden items-center gap-3 text-sm lg:flex">
              <span class="i-carbon-home text-lg" aria-hidden="true" />
              <span aria-hidden="true">/</span>
              <span aria-current="page">{{ menuRoutes.find(item => item.name === $route.name)?.label }}</span>
            </div>
          </div>
          <TopAccountMenu />
        </div>
      </header>

      <!-- Main Content Area -->
      <div class="min-h-0 flex flex-1 flex-col overflow-hidden">
        <MysteryMerchantBanner />
        <div class="workspace-scroll min-h-0 flex flex-1 flex-col overflow-y-auto">
          <RouterView v-slot="{ Component, route }">
            <Transition name="page-fade" mode="out-in" appear>
              <div :key="route.path" class="page-width page-content min-w-0 flex-1">
                <component :is="Component" />
              </div>
            </Transition>
          </RouterView>
        </div>
      </div>
    </main>
  </div>
</template>

