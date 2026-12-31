<script setup lang="ts">
import type { Card } from '@/stores/user'
import { useDateFormat, useIntervalFn, useNow } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'

import { menuRoutes } from '@/router/menu'
import { useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { useShopStore } from '@/stores/shop'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { formatTimeDuration, getCardQuotaValue, useUserStore } from '@/stores/user'

const accountStore = useAccountStore()
const statusStore = useStatusStore()
const appStore = useAppStore()
const userStore = useUserStore()
const shopStore = useShopStore()
const toast = useToastStore()
const route = useRoute()
const router = useRouter()
const { currentAccount, currentAccountId } = storeToRefs(accountStore)
const { status, realtimeConnected } = storeToRefs(statusStore)
const { mysteryOffer, mysteryOfferAccountId } = storeToRefs(shopStore)
const { loginPageConfig, sidebarOpen } = storeToRefs(appStore)

const UNADAPTED_ACTIVITY_NOTIFIED_STORAGE_KEY = 'qq_farm_notified_unadapted_activity_sig'
function loadNotifiedActivitySignature() {
  try {
    return localStorage.getItem(UNADAPTED_ACTIVITY_NOTIFIED_STORAGE_KEY) || ''
  }
  catch {
    return ''
  }
}
function saveNotifiedActivitySignature(sig: string) {
  try {
    if (sig)
      localStorage.setItem(UNADAPTED_ACTIVITY_NOTIFIED_STORAGE_KEY, sig)
    else
      localStorage.removeItem(UNADAPTED_ACTIVITY_NOTIFIED_STORAGE_KEY)
  }
  catch { /* ignore */ }
}

const wsErrorNotifiedAt = ref<Record<string, number>>({})
const hasUnadaptedActivities = ref(false)
const unadaptedActivityIds = ref<number[]>([])
const notifiedActivitySignature = ref(loadNotifiedActivitySignature())
const brandLogoFailed = ref(false)

const systemConnected = ref(true)
const serverUptimeBase = ref(0)
const lastPingTime = ref(Date.now())
const now = useNow()
const formattedTime = useDateFormat(now, 'YYYY-MM-DD HH:mm:ss')
const fallbackAvatar = computed(() => userStore.isAdmin
  ? '/admin-default-avatar.jpg'
  : 'https://free.picui.cn/free/2026/03/10/69affe5755149.jpg')

function handleAvatarError(event: Event) {
  const image = event.target as HTMLImageElement
  if (image.src.endsWith(fallbackAvatar.value))
    return
  image.src = fallbackAvatar.value
}

async function checkConnection() {
  try {
    const res = await api.get('/api/ping')
    systemConnected.value = true
    if (res.data.ok && res.data.data) {
      if (res.data.data.uptime) {
        serverUptimeBase.value = res.data.data.uptime
        lastPingTime.value = Date.now()
      }
    }
    const accountRef = currentAccount.value?.id || currentAccount.value?.uin
    if (accountRef) {
      statusStore.connectRealtime(String(accountRef))
    }
  }
  catch {
    systemConnected.value = false
  }
}

async function refreshStatusFallback() {
  if (realtimeConnected.value)
    return

  const accountRef = currentAccount.value?.id || currentAccount.value?.uin
  if (accountRef) {
    await statusStore.fetchStatus(String(accountRef))
  }
}

async function refreshActivityUpdateReminder() {
  if (!userStore.isAdmin) {
    hasUnadaptedActivities.value = false
    return
  }
  try {
    const { data } = await api.get('/api/activity/update/status')
    const ids = Array.isArray(data?.report?.unknownActivityIds)
      ? data.report.unknownActivityIds.map(Number).filter((id: number) => id > 0).sort((a: number, b: number) => a - b)
      : []
    unadaptedActivityIds.value = ids
    hasUnadaptedActivities.value = ids.length > 0
    const signature = ids.join(',')
    if (!signature && notifiedActivitySignature.value) {
      notifiedActivitySignature.value = ''
      saveNotifiedActivitySignature('')
    }
    if (signature && signature !== notifiedActivitySignature.value) {
      notifiedActivitySignature.value = signature
      saveNotifiedActivitySignature(signature)
      const idSet = new Set(ids)
      const groups = Array.isArray(data?.report?.online?.groups) ? data.report.online.groups : []
      // 仅提取真正未适配的 candidate 活动标题，不把 known-active 复核活动混入弹窗
      const candidateGroups = groups.filter((item: any) => item?.reviewKind === 'candidate' || idSet.has(Number(item?.id)))
      const titles = [...new Set(candidateGroups.map((item: any) => String(item?.title || '').trim()).filter(Boolean))]
      toast.warning(`发现未适配活动：${titles.join('、') || `${ids.length} 个活动组`}`, 8000)
    }
  }
  catch {
    // 提醒查询失败不影响侧边栏及其他后台功能。
  }
}

onMounted(() => {
  appStore.fetchLoginPageConfig()
  accountStore.fetchAccounts()
  checkConnection()
  // 获取当前用户信息
  userStore.fetchUserInfo()
  // 获取公告（普通用户）
  fetchAnnouncement()
  refreshActivityUpdateReminder()
})

watch(() => loginPageConfig.value.logoUrl, () => {
  brandLogoFailed.value = false
})

onBeforeUnmount(() => {
  statusStore.disconnectRealtime()
})

useIntervalFn(checkConnection, 30000)
useIntervalFn(refreshActivityUpdateReminder, 60000)
useIntervalFn(() => {
  refreshStatusFallback()
  accountStore.fetchAccounts()
}, 10000)

watch(() => currentAccount.value?.id || currentAccount.value?.uin || '', () => {
  const accountRef = currentAccount.value?.id || currentAccount.value?.uin
  statusStore.connectRealtime(String(accountRef || ''))
  refreshStatusFallback()
}, { immediate: true })

watch(() => status.value?.wsError, (wsError: any) => {
  if (!wsError || Number(wsError.code) !== 400 || !currentAccount.value)
    return

  const errAt = Number(wsError.at) || 0
  const accId = String(currentAccount.value.id || currentAccount.value.uin || '')
  const lastNotified = wsErrorNotifiedAt.value[accId] || 0
  if (errAt <= lastNotified)
    return

  wsErrorNotifiedAt.value[accId] = errAt
  router.push('/settings')
}, { deep: true })

const uptime = computed(() => {
  const diff = Math.floor(serverUptimeBase.value + (now.value.getTime() - lastPingTime.value) / 1000)
  const h = Math.floor(diff / 3600)
  const m = Math.floor((diff % 3600) / 60)
  const s = diff % 60
  return `${h}h ${m}m ${s}s`
})

const connectionStatus = computed(() => {
  if (!systemConnected.value) {
    return {
      text: '系统离线',
      color: 'bg-red-500',
      pulse: false,
    }
  }

  if (!currentAccount.value?.id) {
    return {
      text: '请添加账号',
      color: 'bg-gray-400',
      pulse: false,
    }
  }

  const isConnected = status.value?.connection?.connected
  if (isConnected) {
    return {
      text: '运行中',
      color: 'bg-green-500',
      pulse: true,
    }
  }

  return {
    text: '未连接',
    color: 'bg-gray-400', // Or red? Old version uses gray/offline class which is gray usually
    pulse: false,
  }
})

// 根据用户角色过滤导航菜单
const navItems = computed(() => {
  const isAdmin = userStore.isAdmin
  return menuRoutes
    .filter(item => item.showInNav !== false && (!item.adminOnly || isAdmin))
    .map(item => ({
      path: item.path ? `/${item.path}` : '/',
      label: item.label,
      icon: item.icon,
    }))
})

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

watch(
  () => route.path,
  () => {
    // Close sidebar on route change (mobile only)
    if (window.innerWidth < 1024)
      appStore.closeSidebar()
  },
)

// 用户相关
const showUserDropdown = ref(false)
const showRenewModal = ref(false)
const renewCardCode = ref('')
const renewLoading = ref(false)
const renewError = ref('')
const renewSuccess = ref(false)
const renewCardInfo = ref<(Partial<Card> & { type: string, days: number, description: string }) | null>(null)
const renewChecking = ref(false)

// 公告相关
const showAnnouncementModal = ref(false)
const showAnnouncementViewModal = ref(false)
const announcementContent = ref('')
const announcementShowOnce = ref(true)
const announcementSaving = ref(false)
const announcementLoading = ref(false)
const showSaveAnnouncementConfirm = ref(false)
const currentAnnouncement = ref<{ content: string, showOnce: boolean, updatedAt: number, shouldShow?: boolean } | null>(null)
const showThemeDropdown = ref(false)
const showTokenDropdown = ref(false)
const tokenVisible = ref(false)
const tokenCopied = ref(false)

async function handleLogout() {
  await userStore.logout()
  router.push('/login')
}

async function checkCardInfo() {
  if (!renewCardCode.value.trim()) {
    renewError.value = '请输入卡密'
    return
  }
  renewChecking.value = true
  renewError.value = ''
  renewCardInfo.value = null
  try {
    const res = await api.get(`/api/card/info/${renewCardCode.value.trim()}`)
    if (res.data.ok) {
      renewCardInfo.value = res.data.data
    }
    else {
      renewError.value = res.data.error || '卡密不存在或已使用'
    }
  }
  catch (e: any) {
    renewError.value = e?.response?.data?.error || e?.message || '查询卡密失败'
  }
  finally {
    renewChecking.value = false
  }
}

async function handleRenew() {
  if (!renewCardCode.value.trim()) {
    renewError.value = '请输入卡密'
    return
  }
  renewLoading.value = true
  renewError.value = ''
  renewSuccess.value = false
  try {
    const res = await userStore.renew(renewCardCode.value.trim())
    if (res.ok) {
      renewSuccess.value = true
      renewCardCode.value = ''
      renewCardInfo.value = null
      setTimeout(() => {
        showRenewModal.value = false
        renewSuccess.value = false
      }, 1500)
    }
    else {
      renewError.value = res.error || '续费失败'
    }
  }
  catch (e: any) {
    renewError.value = e?.response?.data?.error || e?.message || '续费失败'
  }
  finally {
    renewLoading.value = false
  }
}

function openRenewModal() {
  renewCardCode.value = ''
  renewError.value = ''
  renewSuccess.value = false
  renewCardInfo.value = null
  showRenewModal.value = true
  showUserDropdown.value = false
}

function getDurationLabel(card: Parameters<typeof formatTimeDuration>[0]) {
  return formatTimeDuration(card)
}

// 公告相关函数
async function openAnnouncementModal() {
  showUserDropdown.value = false
  announcementLoading.value = true
  showAnnouncementModal.value = true
  try {
    const res = await api.get('/api/announcement')
    if (res.data?.ok && res.data?.data) {
      announcementContent.value = res.data.data.content || ''
      announcementShowOnce.value = res.data.data.showOnce !== false
    }
  }
  catch (e) {
    console.error('获取公告失败', e)
  }
  finally {
    announcementLoading.value = false
  }
}

function openSaveAnnouncementConfirm() {
  showSaveAnnouncementConfirm.value = true
}

async function saveAnnouncement() {
  showSaveAnnouncementConfirm.value = false
  announcementSaving.value = true
  try {
    const res = await api.post('/api/admin/announcement', {
      content: announcementContent.value,
      showOnce: announcementShowOnce.value,
      confirmed: true,
    })
    if (res.data?.ok) {
      showAnnouncementModal.value = false
    }
    else {
      console.error('保存公告失败', res.data?.error)
    }
  }
  catch (e) {
    console.error('保存公告失败', e)
  }
  finally {
    announcementSaving.value = false
  }
}

async function fetchAnnouncement() {
  if (userStore.isAdmin)
    return
  try {
    const res = await api.get('/api/announcement')
    if (res.data?.ok && res.data?.data) {
      currentAnnouncement.value = res.data.data
      if (res.data.data.shouldShow && res.data.data.content) {
        showAnnouncementViewModal.value = true
      }
    }
  }
  catch (e) {
    console.error('获取公告失败', e)
  }
}

async function markAnnouncementRead() {
  try {
    await api.post('/api/announcement/read')
    showAnnouncementViewModal.value = false
  }
  catch (e) {
    console.error('标记公告已读失败', e)
  }
}

async function copyToken() {
  const tokenValue = userStore.token
  if (!tokenValue)
    return

  try {
    await navigator.clipboard.writeText(tokenValue)
    tokenCopied.value = true
    setTimeout(() => {
      tokenCopied.value = false
    }, 2000)
  }
  catch (e) {
    console.error('复制失败', e)
  }
}
function handleSidebarModalEsc(ev: KeyboardEvent) {
  if (ev.key !== 'Escape')
    return
  if (showRenewModal.value)
    showRenewModal.value = false
  else if (showAnnouncementModal.value)
    showAnnouncementModal.value = false
  else if (showAnnouncementViewModal.value)
    showAnnouncementViewModal.value = false
  else if (showUserDropdown.value)
    showUserDropdown.value = false
}

onMounted(() => {
  window.addEventListener('keydown', handleSidebarModalEsc)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleSidebarModalEsc)
})
</script>

<template>
  <aside
    id="workspace-navigation"
    class="workspace-sidebar fixed inset-y-0 left-0 z-50 h-full w-64 flex flex-col border-r border-gray-200/60 p-3 transition-transform duration-300 lg:static lg:translate-x-0 dark:border-gray-700/60"
    :class="sidebarOpen ? 'translate-x-0' : '-translate-x-full'"
    :style="{ background: 'var(--surface-1)', color: 'var(--theme-text)' }"
  >
    <!-- Brand -->
    <div class="app-identity relative h-16 flex flex-none items-center justify-between px-2">
      <div class="min-w-0 flex items-center gap-3">
        <div :title="loginPageConfig.title || 'QQ农场智能助手'" class="brand-mark h-10 w-10 flex flex-none items-center justify-center overflow-hidden rounded-xl">
          <img
            v-if="loginPageConfig.logoUrl && !brandLogoFailed"
            :src="loginPageConfig.logoUrl"
            :alt="`${loginPageConfig.title || 'QQ农场智能助手'}图标`"
            class="h-full w-full object-cover"
            @error="brandLogoFailed = true"
          >
          <div v-else class="i-carbon-sprout text-2xl text-white" />
        </div>
        <div class="brand-name min-w-0">
          <div class="truncate text-[15px] font-bold tracking-tight" style="color: var(--theme-text);">
            {{ loginPageConfig.title || 'QQ农场智能助手' }}
          </div>
          <div class="truncate text-[10px] font-semibold tracking-[0.13em] opacity-65" style="color: var(--theme-text);">
            QQ FARM ASSISTANT
          </div>
        </div>
      </div>
      <!-- Mobile Close Button -->
      <button
        aria-label="收起导航"
        class="h-8 w-8 flex flex-none items-center justify-center rounded-lg text-gray-500 transition lg:hidden hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
        @click="appStore.closeSidebar"
      >
        <div class="i-carbon-close text-xl" />
      </button>
    </div>

    <!-- 分隔线 -->
    <div class="mx-1 mb-3 h-px flex-none lg:hidden" style="background: var(--surface-border);" />

    <!-- Navigation -->
    <nav aria-label="主导航" class="app-nav custom-scrollbar flex-1 overflow-y-auto px-1 py-1 space-y-1">
      <router-link
        v-for="item in navItems"
        :key="item.path"
        :to="item.path"
        :active-class="item.path === '/' ? '' : 'router-link-active'"
        :exact-active-class="item.path === '/' ? 'router-link-active' : 'router-link-exact-active'"
        class="nav-item group relative flex items-center gap-3 rounded-xl px-2 py-1.5 transition-colors duration-200"
      >
        <span class="nav-icon h-7 w-7 flex flex-none items-center justify-center rounded-lg text-[20px] transition-colors duration-200">
          <div :class="[item.icon]" />
        </span>
        <span class="min-w-0 flex-1 truncate text-sm font-medium">{{ item.label }}</span>
        <span
          v-if="item.path === '/farm' && hasActiveMysteryOffer"
          class="h-2 w-2 shrink-0 rounded-full bg-red-500 shadow-[0_0_0_3px_rgba(239,68,68,0.15)]"
          title="农场商城：神秘商人已出现"
        />
        <span
          v-if="item.path === '/activity' && hasUnadaptedActivities"
          class="h-2 w-2 shrink-0 rounded-full bg-red-500 shadow-[0_0_0_3px_rgba(239,68,68,0.15)]"
          :title="`发现 ${unadaptedActivityIds.length} 个未适配活动`"
        />
      </router-link>
    </nav>

    <!-- User Info -->
    <div class="operator-menu px-1 py-4">
      <div class="group relative">
        <button
          aria-label="用户菜单"
          :aria-expanded="showUserDropdown"
          class="operator-trigger ui-card w-full flex items-center justify-between rounded-lg px-3.5 py-3 outline-none transition-all duration-200 hover:border-gray-300 hover:-translate-y-0.5 dark:hover:border-gray-600"
          style="--focus-ring: var(--theme-primary)"
          @click="showUserDropdown = !showUserDropdown"
        >
          <div class="flex items-center gap-3 overflow-hidden">
            <div class="h-9 w-9 flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gray-200 ring-2 ring-white dark:bg-gray-600 dark:ring-gray-700">
              <img
                :src="userStore.avatar || fallbackAvatar"
                class="h-full w-full object-cover"
                @error="handleAvatarError"
              >
            </div>
            <div class="min-w-0 flex flex-col items-start">
              <span class="w-full truncate text-left text-sm font-medium">
                {{ userStore.username || '未登录' }}
              </span>
              <div class="mt-0.5 flex items-center gap-1.5">
                <span
                  class="rounded px-1 py-0.2 text-[10px] font-medium leading-tight"
                  :class="userStore.isAdmin ? 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200' : 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200'"
                >
                  {{ userStore.isAdmin ? '管理员' : '用户' }}
                </span>
                <span v-if="userStore.userCard" class="truncate text-xs text-gray-400">
                  {{ getDurationLabel(userStore.userCard) }} {{ userStore.accountLimit }}额度
                </span>
              </div>
            </div>
          </div>
          <div
            class="i-carbon-chevron-down text-gray-400 transition-transform duration-200"
            :class="{ 'rotate-180': showUserDropdown }"
          />
        </button>

        <!-- User Dropdown Menu -->
        <div
          v-if="showUserDropdown"
          class="operator-popover glass-panel absolute left-0 right-0 top-full z-50 mt-2 overflow-hidden rounded-lg py-1"
        >
          <div class="border-b border-gray-100 px-4 py-2 dark:border-gray-700">
            <div class="text-sm text-gray-900 font-medium dark:text-white">
              {{ userStore.username }}
            </div>
            <div class="text-xs text-gray-500 dark:text-gray-400">
              {{ userStore.isAdmin ? '管理员' : '普通用户' }}
            </div>
            <div v-if="userStore.userCard" class="mt-1 text-xs">
              <span class="text-gray-500">时长:</span>
              <span class="ml-1" :style="{ color: 'var(--theme-primary)' }">{{ getDurationLabel(userStore.userCard) }}</span>
              <span class="ml-3 text-gray-500">剩余额度:</span>
              <span class="ml-1" :style="{ color: 'var(--theme-primary)' }">{{ userStore.accountLimit }}</span>
            </div>
            <div v-if="userStore.userCard" class="text-xs">
              <span class="text-gray-500">过期时间:</span>
              <span class="ml-1" :class="userStore.isExpired ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'">
                {{ userStore.expireTimeText }}
              </span>
            </div>
          </div>
          <div class="py-1">
            <button
              v-if="userStore.isAdmin"
              class="w-full flex items-center gap-2 px-4 py-2 text-sm transition-colors hover:bg-gray-100/50 dark:hover:bg-gray-700/50"
              :style="{ color: 'var(--theme-primary)' }"
              @click="openAnnouncementModal"
            >
              <div class="i-carbon-notification" />
              <span>设置公告</span>
            </button>
            <button
              v-if="!userStore.isAdmin"
              class="w-full flex items-center gap-2 px-4 py-2 text-sm transition-colors hover:bg-gray-100/50 dark:hover:bg-gray-700/50"
              :style="{ color: 'var(--theme-primary)' }"
              @click="openRenewModal"
            >
              <div class="i-carbon-renew" />
              <span>续费卡密/额度</span>
            </button>
            <button
              class="w-full flex items-center gap-2 px-4 py-2 text-sm text-red-600 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
              @click="handleLogout"
            >
              <div class="i-carbon-logout" />
              <span>退出登录</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <div class="utility-dock">
      <!-- Token Display (All Users) -->
      <div v-if="userStore.token" class="token-control ui-subtle-panel mb-3 rounded-lg px-2 py-2">
        <button
          class="w-full flex items-center justify-between rounded-lg px-3 py-2 transition-colors hover:bg-gray-100/50 dark:hover:bg-gray-700/50"
          @click="showTokenDropdown = !showTokenDropdown"
        >
          <div class="flex items-center gap-2">
            <div class="i-carbon-password text-base" :style="{ color: 'var(--theme-primary)' }" />
            <span class="text-xs text-gray-500 font-medium dark:text-gray-400">我的 Token</span>
          </div>
          <div
            class="i-carbon-chevron-down text-gray-400 transition-transform duration-200"
            :class="{ 'rotate-180': showTokenDropdown }"
          />
        </button>
        <div
          v-show="showTokenDropdown"
          class="token-popover px-1 pt-2 transition-all"
        >
          <div class="mb-1 flex items-center justify-between">
            <button
              class="flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors hover:bg-gray-100 dark:hover:bg-gray-700"
              :class="tokenVisible ? 'text-blue-500' : 'text-gray-500 dark:text-gray-400'"
              @click="tokenVisible = !tokenVisible"
            >
              <div :class="tokenVisible ? 'i-carbon-view-off' : 'i-carbon-view'" />
              <span>{{ tokenVisible ? '隐藏' : '显示' }}</span>
            </button>
            <button
              class="flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors hover:bg-gray-100 dark:hover:bg-gray-700"
              :class="tokenCopied ? 'text-green-500' : 'text-gray-500 dark:text-gray-400'"
              @click="copyToken"
            >
              <div v-if="tokenCopied" class="i-carbon-checkmark" />
              <div v-else class="i-carbon-copy" />
              <span>{{ tokenCopied ? '已复制' : '复制' }}</span>
            </button>
          </div>
          <div class="break-all rounded bg-gray-100/50 px-2 py-1.5 text-[10px] text-gray-600 font-mono dark:bg-gray-700/50 dark:text-gray-400">
            {{ tokenVisible ? userStore.token : '••••••••••••••••' }}
          </div>
        </div>
      </div>

      <!-- Footer Status -->
      <div class="service-bar relative mt-4 flex-none rounded-xl px-3 py-2.5">
        <div class="flex items-center justify-between text-xs">
          <div class="flex items-center gap-1.5 font-medium" style="color: var(--theme-text);">
            <span
              class="h-2 w-2 rounded-full"
              :class="[connectionStatus.color, { 'animate-pulse': connectionStatus.pulse }]"
            />
            <span>{{ connectionStatus.text }}</span>
          </div>
          <span class="font-mono opacity-60" style="color: var(--theme-text);">{{ uptime }}</span>
        </div>

        <div class="mt-2 flex items-center justify-between border-t pt-2 text-xs opacity-80" style="border-color: color-mix(in srgb, var(--theme-text) 10%, transparent); color: var(--theme-text);">
          <span class="font-mono">{{ formattedTime }}</span>
          <!-- 主题调色盘按钮 -->
          <button
            class="h-7 w-7 flex items-center justify-center rounded-lg transition-colors hover:bg-gray-200/60 dark:hover:bg-gray-700/60"
            title="主题设置"
            aria-label="主题设置"
            :aria-expanded="showThemeDropdown"
            @click="showThemeDropdown = !showThemeDropdown"
          >
            <div class="i-carbon-color-palette text-base" :style="{ color: 'var(--theme-primary)' }" />
            <span class="hidden lg:inline">外观</span>
          </button>
        </div>

        <!-- 主题选择弹出面板 -->
        <div
          v-show="showThemeDropdown"
          class="palette-popover glass-panel absolute bottom-full left-0 right-0 z-50 grid grid-cols-4 mb-2 gap-2 rounded-lg p-2"
        >
          <button
            class="col-span-4 flex items-center justify-center gap-2 rounded-lg p-2 text-sm"
            :class="{ 'text-primary': appStore.followSystem }"
            :aria-pressed="appStore.followSystem"
            @click="appStore.applyTheme('system'); showThemeDropdown = false"
          >
            <span class="i-carbon-screen" />
            跟随系统
            <span v-if="appStore.followSystem" class="i-carbon-checkmark" />
          </button>
          <button
            v-for="(t, theme) in appStore.themes"
            :key="theme"
            class="group relative flex flex-col items-center justify-center gap-1 rounded-lg px-1 py-2 transition-colors"
            :class="{
              'ring-2 ring-offset-1': !appStore.followSystem && appStore.currentTheme === theme,
            }"
            :style="{
              'background': t.gradient,
              '--tw-ring-color': t.primary,
              '--tw-ring-offset-color': 'var(--theme-bg)',
            }"
            :title="t.name"
            @click="appStore.applyTheme(theme as any); showThemeDropdown = false"
          >
            <div :class="t.icon" class="text-base text-white" />
            <span class="text-[10px] text-white font-medium leading-tight">{{ t.name }}</span>
            <div
              v-if="!appStore.followSystem && appStore.currentTheme === theme"
              class="absolute right-1 top-1 h-3 w-3 flex items-center justify-center rounded-full bg-white shadow"
            >
              <div class="i-carbon-checkmark text-xs" :style="{ color: t.primary }" />
            </div>
          </button>
        </div>
      </div>
    </div>
  </aside>

  <!-- Overlay for mobile when sidebar is open -->
  <div
    v-if="showUserDropdown"
    class="fixed inset-0 z-40 bg-transparent"
    @click="showUserDropdown = false"
  />

  <!-- 续费卡密弹窗 -->
  <div
    v-if="showRenewModal"
    role="dialog"
    aria-modal="true"
    aria-label="卡密续费"
    class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
    @click.self="showRenewModal = false"
  >
    <div class="glass-dialog w-96 p-5" @click.stop>
      <h3 class="mb-4 text-lg text-gray-900 font-bold dark:text-gray-100">
        续费卡密
      </h3>

      <div v-if="userStore.userCard" class="mb-4 rounded-lg bg-gray-50 p-3 dark:bg-gray-700/50">
        <div class="text-xs text-gray-500 dark:text-gray-400">
          当前状态
        </div>
        <div class="mt-1 flex items-center justify-between">
          <span class="text-sm text-gray-700 font-medium dark:text-gray-300">
            时长: {{ getDurationLabel(userStore.userCard) }}
          </span>
          <span class="text-sm text-gray-700 font-medium dark:text-gray-300">
            额度: {{ userStore.accountLimit }}个账号
          </span>
        </div>
        <div class="mt-1 text-xs">
          <span class="text-gray-500">过期时间:</span>
          <span class="ml-1" :class="userStore.isExpired ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'">
            {{ userStore.expireTimeText }}
          </span>
        </div>
      </div>

      <div class="mb-4">
        <label class="mb-1.5 block text-sm text-gray-600 dark:text-gray-400">
          卡密
        </label>
        <div class="flex gap-2">
          <input
            v-model="renewCardCode"
            type="text"
            placeholder="请输入卡密"
            class="flex-1 border border-gray-200 rounded-lg bg-white px-3 py-2 text-sm dark:border-gray-600 focus:border-blue-500 dark:bg-gray-700 dark:text-white focus:outline-none focus:ring-1 focus:ring-blue-500"
            :disabled="renewLoading || renewChecking"
          >
          <button
            class="border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-600 transition dark:border-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
            :disabled="renewLoading || renewChecking || !renewCardCode.trim()"
            @click="checkCardInfo"
          >
            <div v-if="renewChecking" class="i-svg-spinners-90-ring-with-bg" />
            <span v-else>查询</span>
          </button>
        </div>
      </div>

      <!-- 卡密信息预览 -->
      <div v-if="renewCardInfo" class="mb-4 border border-blue-200 rounded-lg bg-blue-50 p-3 dark:border-blue-800 dark:bg-blue-900/20">
        <div class="text-xs text-gray-500 dark:text-gray-400">
          卡密信息
        </div>
        <div class="mt-2 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-sm text-gray-600 dark:text-gray-400">描述:</span>
            <span class="text-sm text-gray-900 font-medium dark:text-white">{{ renewCardInfo.description }}</span>
          </div>
          <div class="flex items-center justify-between">
            <span class="text-sm text-gray-600 dark:text-gray-400">类型:</span>
            <span
              class="inline-flex rounded-full px-2 text-xs font-semibold leading-5"
              :class="renewCardInfo.type === 'quota' ? 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200' : 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200'"
            >
              {{ renewCardInfo.type === 'quota' ? '额度卡' : '时间卡' }}
            </span>
          </div>
          <div class="flex items-center justify-between">
            <span class="text-sm text-gray-600 dark:text-gray-400">
              {{ renewCardInfo.type === 'quota' ? '额度数量:' : '时长:' }}
            </span>
            <span class="text-sm text-gray-900 font-medium dark:text-white">
              {{ renewCardInfo.type === 'quota' ? `+${getCardQuotaValue(renewCardInfo)}个账号额度` : getDurationLabel(renewCardInfo) }}
            </span>
          </div>
        </div>
        <div class="mt-3 rounded bg-white/50 p-2 text-xs text-gray-600 dark:bg-gray-800/50 dark:text-gray-400">
          <template v-if="renewCardInfo.type === 'quota'">
            使用后将增加 <span class="text-orange-600 font-medium">{{ getCardQuotaValue(renewCardInfo) }}</span> 个账号额度
          </template>
          <template v-else>
            使用后将增加 <span class="text-blue-600 font-medium">{{ getDurationLabel(renewCardInfo) }}</span> 使用时长
          </template>
        </div>
      </div>

      <div v-if="renewError" class="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">
        {{ renewError }}
      </div>

      <div v-if="renewSuccess" class="mb-3 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-600 dark:bg-green-900/20 dark:text-green-400">
        续费成功！
      </div>

      <div class="flex justify-end gap-2">
        <button
          class="border border-gray-200 rounded-lg px-4 py-1.5 text-sm text-gray-600 transition dark:border-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
          :disabled="renewLoading"
          @click="showRenewModal = false"
        >
          取消
        </button>
        <button
          v-if="!renewCardInfo"
          class="rounded-lg px-4 py-1.5 text-sm text-white font-medium shadow transition disabled:cursor-not-allowed disabled:opacity-50 hover:opacity-90"
          :style="{ backgroundColor: 'var(--theme-primary)' }"
          :disabled="renewLoading || renewChecking || !renewCardCode.trim()"
          @click="checkCardInfo"
        >
          查询卡密
        </button>
        <button
          v-else
          class="rounded-lg px-4 py-1.5 text-sm text-white font-medium shadow transition disabled:cursor-not-allowed disabled:opacity-50 hover:opacity-90"
          :style="{ backgroundColor: 'var(--theme-primary)' }"
          :disabled="renewLoading"
          @click="handleRenew"
        >
          <div v-if="renewLoading" class="i-svg-spinners-90-ring-with-bg mr-1 inline-block align-text-bottom" />
          确认使用
        </button>
      </div>
    </div>
  </div>

  <!-- 管理员设置公告弹窗 -->
  <div
    v-if="showAnnouncementModal"
    role="dialog"
    aria-modal="true"
    aria-label="公告设置"
    class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
    @click.self="showAnnouncementModal = false"
  >
    <div class="glass-dialog max-w-[500px] w-full p-5" @click.stop>
      <h3 class="mb-4 text-lg text-gray-900 font-bold dark:text-gray-100">
        设置公告
      </h3>

      <div v-if="announcementLoading" class="flex justify-center py-8">
        <div class="i-svg-spinners-90-ring-with-bg text-2xl text-blue-500" />
      </div>

      <template v-else>
        <div class="mb-4">
          <label class="mb-1.5 block text-sm text-gray-600 dark:text-gray-400">
            公告内容
          </label>
          <textarea
            v-model="announcementContent"
            rows="6"
            placeholder="请输入公告内容（留空则不显示公告）"
            class="w-full border border-gray-200 rounded-lg bg-white px-3 py-2 text-sm dark:border-gray-600 focus:border-blue-500 dark:bg-gray-700 dark:text-white focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>

        <div class="mb-4 flex items-center gap-2">
          <input
            id="announcementShowOnce"
            v-model="announcementShowOnce"
            type="checkbox"
            class="h-4 w-4 border-gray-300 rounded text-blue-600 dark:border-gray-600 focus:ring-blue-500"
          >
          <label for="announcementShowOnce" class="text-sm text-gray-600 dark:text-gray-400">
            只显示一次（公告变动时再显示）
          </label>
        </div>

        <div class="flex justify-end gap-2">
          <button
            class="border border-gray-200 rounded-lg px-4 py-1.5 text-sm text-gray-600 transition dark:border-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
            @click="showAnnouncementModal = false"
          >
            取消
          </button>
          <button
            class="rounded-lg px-4 py-1.5 text-sm text-white font-medium shadow transition disabled:cursor-not-allowed disabled:opacity-50 hover:opacity-90"
            :style="{ backgroundColor: 'var(--theme-primary)' }"
            :disabled="announcementSaving"
            @click="openSaveAnnouncementConfirm"
          >
            <div v-if="announcementSaving" class="i-svg-spinners-90-ring-with-bg mr-1 inline-block align-text-bottom" />
            保存
          </button>
        </div>
      </template>
    </div>
  </div>

  <ConfirmModal
    :show="showSaveAnnouncementConfirm"
    title="确认保存系统公告"
    message="确定要保存当前系统公告吗？保存后会立刻影响普通用户看到的公告内容与展示策略。"
    type="danger"
    :loading="announcementSaving"
    confirm-text="确认保存"
    cancel-text="取消"
    @confirm="saveAnnouncement"
    @close="!announcementSaving && (showSaveAnnouncementConfirm = false)"
    @cancel="!announcementSaving && (showSaveAnnouncementConfirm = false)"
  />

  <!-- 普通用户查看公告弹窗 -->
  <div
    v-if="showAnnouncementViewModal && currentAnnouncement?.content"
    role="dialog"
    aria-modal="true"
    aria-label="系统公告"
    class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
  >
    <div
      class="announcement-view-modal glass-dialog"
      @click.stop
    >
      <div class="p-5">
        <div class="mb-4 flex items-center gap-2">
          <div class="i-carbon-notification text-xl" :style="{ color: 'var(--theme-primary)' }" />
          <h3 class="text-lg text-gray-900 font-bold dark:text-gray-100">
            系统公告
          </h3>
        </div>

        <div class="announcement-content mb-4 overflow-y-auto whitespace-pre-wrap rounded-lg bg-gray-50 p-4 text-sm text-gray-700 dark:bg-gray-700/50 dark:text-gray-300">
          {{ currentAnnouncement.content }}
        </div>

        <div class="flex justify-end">
          <button
            class="rounded-lg px-4 py-1.5 text-sm text-white font-medium shadow transition hover:opacity-90"
            :style="{ backgroundColor: 'var(--theme-primary)' }"
            @click="markAnnouncementRead"
          >
            我知道了
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.custom-scrollbar::-webkit-scrollbar {
  width: 4px;
}
.custom-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}
.custom-scrollbar::-webkit-scrollbar-thumb {
  background-color: rgba(156, 163, 175, 0.3);
  border-radius: 2px;
}
.custom-scrollbar:hover::-webkit-scrollbar-thumb {
  background-color: rgba(156, 163, 175, 0.5);
}

.workspace-sidebar {
  max-width: 90vw;
  border-color: var(--surface-border);
  padding-inline: 16px;
}

.brand-mark {
  background: var(--theme-gradient);
  box-shadow: var(--button-shadow);
}

.nav-item {
  min-height: 44px;
  color: var(--text-secondary);
  gap: 12px;
  padding-inline: 12px;
  border-radius: 10px;
}

.nav-item:hover {
  background: var(--surface-2);
  color: var(--theme-text);
}

.nav-item:is(.router-link-active, .router-link-exact-active) {
  color: var(--accent-ink);
  background: var(--accent-soft);
}

.nav-item[aria-current] span {
  font-weight: 600;
}




.utility-dock { display: contents; }
.service-bar { background: var(--surface-2); }

@media (min-width: 1024px) {
  .workspace-sidebar {
    position: static;
    transform: none;
    transition: none;
    flex: 1;
    flex-direction: row;
    align-items: center;
    min-width: 0;
    width: auto;
    max-width: none;
    height: auto;
    padding: 0;
    border: 0;
    background: transparent !important;
    gap: 16px;
  }
  .app-identity { padding: 0; max-width: 200px; }
  .app-nav {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 0;
    overflow: visible;
  }
  .app-nav .nav-item {
    flex: none;
    margin: 0;
    padding: 8px 12px;
    min-height: 40px;
    gap: 8px;
    border-radius: 12px;
  }
  .nav-icon { width: 20px; height: 20px; font-size: 18px; }
  .nav-item[aria-current] {
    box-shadow: inset 0 1px 0 var(--glass-shine), 0 2px 4px var(--panel-glow);
    background: var(--theme-gradient);
    color: white;
  }
  .nav-item > [title] { position: absolute; top: 4px; right: 4px; }
  .operator-menu { padding: 0 16px 0 0; border-right: 1px solid var(--surface-border); }
  .operator-trigger { padding: 0; border: none; box-shadow: none; background: transparent; gap: 4px; }
  .operator-trigger .min-w-0 { display: none; }
  .operator-popover { width: 256px; left: auto; }
  /* The existing token and theme controls form a single, low-profile status bar. */
  .utility-dock {
    position: fixed;
    bottom: 0;
    left: 0;
    right: 0;
    display: flex;
    align-items: center;
    gap: 20px;
    height: var(--dock-height);
    padding-inline: max(var(--gutter), calc((100vw - var(--content-width)) / 2));
    background: var(--glass);
    backdrop-filter: blur(24px);
    border-top: 1px solid var(--surface-border);
    color: var(--muted-text);
  }
  .token-control {
    order: 2;
    position: relative;
    border: 0;
    margin: 0;
    padding: 0;
    background: transparent;
  }
  .token-control > button { gap: 8px; padding: 4px; }
  .token-control > button > :last-child { display: none; }
  .token-popover {
    position: absolute;
    bottom: calc(100% + 12px);
    right: 0;
    width: 256px;
    padding: 16px;
    border-radius: 16px;
    background: var(--surface-1);
    border: 1px solid var(--surface-border);
    box-shadow: var(--surface-shadow);
  }
  .service-bar, .service-bar > div:nth-child(2) { display: contents; }
  .service-bar > div:first-child {
    gap: 12px;
    opacity: 1;
    margin: 0;
  }
  .service-bar > div:nth-child(2) > span {
    margin-right: auto;
  }
  .service-bar .font-mono { font-family: inherit; opacity: 1; }
  .service-bar button[title="主题设置"] {
    order: 3;
    width: auto;
    gap: 8px;
    padding-inline: 8px;
    font-size: 12px;
  }
  .palette-popover {
    bottom: 100%;
    width: 288px;
    right: max(var(--gutter), calc((100vw - var(--content-width)) / 2));
    left: auto;
  }
}
@media (min-width: 1024px) and (max-width: 1255px) {
  .app-nav .nav-item { padding-inline: 8px; gap: 4px; }
  .app-identity { max-width: 168px; }
  .workspace-sidebar { gap: 8px; }
  .operator-menu { padding-right: 8px; }
  .nav-icon { width: 16px; font-size: 16px; }
}
@media (min-width: 1024px) and (max-width: 1120px) {
  .app-identity .brand-name { display: none; }
}
@media (max-width: 1023px) {
  .workspace-sidebar { padding: 16px; }
  .workspace-sidebar.-translate-x-full { visibility: hidden; }
  .app-nav { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; align-content: start; }
  .app-nav .nav-item { margin: 0; flex-direction: column; padding: 12px 4px; gap: 4px; }
  .app-nav .nav-item[aria-current]::after { display: none; }
  .app-nav .nav-item > [title] { position: absolute; top: 8px; right: 8px; }
  .operator-menu { padding: 12px 0; }
  .service-bar { margin-top: 0; }
  .operator-popover { top: auto; bottom: calc(100% + 8px); }
}

/* 公告查看弹窗可调整大小 */
.announcement-view-modal {
  min-width: 320px;
  min-height: 200px;
  width: 500px;
  height: auto;
  max-width: 90vw;
  max-height: 90vh;
  resize: both;
  overflow: hidden;
  position: relative;
  display: flex;
  flex-direction: column;
}

.announcement-view-modal > div {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.announcement-content {
  flex: 1;
  min-height: 80px;
}

/* 自定义调整大小手柄样式 */
.announcement-view-modal::-webkit-resizer {
  background: linear-gradient(
    -45deg,
    transparent 50%,
    var(--theme-primary) 50%,
    var(--theme-primary) 60%,
    transparent 60%,
    transparent 70%,
    var(--theme-primary) 70%,
    var(--theme-primary) 80%,
    transparent 80%
  );
  border-radius: 0 0 12px 0;
}
</style>
