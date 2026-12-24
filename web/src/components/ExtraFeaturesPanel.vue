<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, defineAsyncComponent, onMounted, ref, watch } from 'vue'
import api from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { useAccountStore } from '@/stores/account'
import { useFriendStore } from '@/stores/friend'
import { useToastStore } from '@/stores/toast'

const extraPanels = {
  mailbox: defineAsyncComponent(() => import('./tools/Mailbox.vue')),
  inventory: defineAsyncComponent(() => import('./tools/Inventory.vue')),
  homestead: defineAsyncComponent(() => import('./tools/Homestead.vue')),
  collection: defineAsyncComponent(() => import('./tools/Collections.vue')),
  wardrobe: defineAsyncComponent(() => import('./tools/Wardrobe.vue')),
  friends: defineAsyncComponent(() => import('./tools/Social.vue')),
  community: defineAsyncComponent(() => import('./tools/Community.vue')),
  benefits: defineAsyncComponent(() => import('./tools/Benefits.vue')),
  ranchDecor: defineAsyncComponent(() => import('./tools/RanchDecor.vue')),
  landSocial: defineAsyncComponent(() => import('./tools/LandSocialClean.vue')),
  mutantBook: defineAsyncComponent(() => import('./tools/MutantBook.vue')),
  weakGuide: defineAsyncComponent(() => import('./tools/WeakGuide.vue')),
}
const DogCare = defineAsyncComponent(() => import('./tools/DogCare.vue'))
type SubTabKey = keyof typeof extraPanels | 'achieve' | 'solar' | 'weather' | 'orders' | 'giftcode' | 'dog'

const SUB_TABS: Array<{ key: SubTabKey, label: string, icon: string }> = [
  { key: 'achieve', label: '成就奖励', icon: 'i-carbon-trophy' },
  { key: 'solar', label: '节气 V2', icon: 'i-carbon-sun' },
  { key: 'weather', label: '天气采集瓶', icon: 'i-carbon-partly-cloudy' },
  { key: 'orders', label: '订单系统', icon: 'i-carbon-document-tasks' },
  { key: 'giftcode', label: '兑换码', icon: 'i-carbon-gift' },
  { key: 'dog', label: '看家犬', icon: 'i-carbon-security' },
  { key: 'mailbox', label: '邮箱', icon: 'i-carbon-email' },
  { key: 'inventory', label: '物品管理', icon: 'i-carbon-box' },
  { key: 'homestead', label: '牧场家园', icon: 'i-carbon-home' },
  { key: 'collection', label: '旅行藏品', icon: 'i-carbon-catalog' },
  { key: 'wardrobe', label: '装扮', icon: 'i-carbon-color-palette' },
  { key: 'friends', label: '游戏好友', icon: 'i-carbon-user-multiple' },
  { key: 'community', label: '社区', icon: 'i-carbon-group' },
  { key: 'benefits', label: '福利中心', icon: 'i-carbon-gift' },
  { key: 'ranchDecor', label: '牧场装饰', icon: 'i-carbon-star' },
  { key: 'landSocial', label: '地块扫雪', icon: 'i-carbon-snow-scattered' },
  { key: 'mutantBook', label: '变异图鉴', icon: 'i-carbon-book' },
  { key: 'weakGuide', label: '弱引导领奖', icon: 'i-carbon-checkmark-outline' },
]

const accountStore = useAccountStore()
const panelAccount = accountStore.currentAccountId
const friendStore = useFriendStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)
const { friends } = storeToRefs(friendStore)

const activeSubTab = ref<SubTabKey>('achieve')
const activePanel = computed(() => extraPanels[activeSubTab.value as keyof typeof extraPanels])
const loading = ref(false)
const busyKey = ref('')

// ① 成就
const achieveData = ref<any>(null)
// ② 节气 V2
const solarData = ref<any>(null)
const quizOptionByEvent = ref<Record<number, number>>({})
// ③ 天气
const weatherData = ref<any>(null)
// ④ 订单
const orderData = ref<any>(null)
// ⑤ 兑换码
const giftCodeInput = ref('')
const giftCodeHistory = ref<any[]>([])
// ⑥ 看家犬 & 喂好友狗
const selectedFriendGid = ref<number>(0)
const friendFeedInfo = ref<any>(null)
const dogProtectLogs = ref<any[]>([])
const dogPage = ref(0)
const logTotal = ref(0)
let logSequence = 0
const selectedFoodId = ref<number>(0)
const selectedFoodCount = ref<number>(1)

function reqHeaders() {
  if (!panelAccount || panelAccount !== currentAccountId.value)
    throw new Error('账号已切换，请重试')
  return { 'x-account-id': String(panelAccount) }
}

function formatTs(ts: number) {
  const n = Number(ts) || 0
  if (n <= 0)
    return '-'
  const ms = n > 1e12 ? n : n * 1000
  const d = new Date(ms)
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function formatDuration(sec: number) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  if (s <= 0)
    return '已耗尽'
  const days = Math.floor(s / 86400)
  const hours = Math.floor((s % 86400) / 3600)
  const mins = Math.floor((s % 3600) / 60)
  if (days > 0)
    return `${days}天${hours}小时`
  if (hours > 0)
    return `${hours}小时${mins}分`
  return `${mins}分钟`
}

const friendSelectOptions = computed(() =>
  (friends.value || []).map((f: any) => ({
    label: `${f.name || f.remark || `GID:${f.gid}`} (${f.gid})`,
    value: Number(f.gid),
  })),
)

const friendFoodSelectOptions = computed(() => {
  const list = friendFeedInfo.value?.foodList || []
  return list.map((f: any) => ({
    label: `${f.name} (库存 ${f.count}，+${formatDuration(f.duration)})`,
    value: Number(f.id),
  }))
})

function getQuizOptionsForEvent(ev: any) {
  const wrongSet = new Set((ev?.wrongOptions || []).map(Number))
  const recommended = typeof ev?.recommendedAnswerIndex === 'number' ? ev.recommendedAnswerIndex : -1
  if (Array.isArray(ev?.options) && ev.options.length > 0) {
    return ev.options.map((opt: any) => {
      const idx = Number(opt.index)
      const tags: string[] = []
      if (idx === recommended)
        tags.push('推荐')
      if (wrongSet.has(idx))
        tags.push('已排除')
      const suffix = tags.length ? `（${tags.join(' / ')}）` : ''
      return {
        label: `${opt.label}${suffix}`,
        value: idx,
        disabled: wrongSet.has(idx),
      }
    })
  }
  return []
}

function getSelectedQuizOption(ev: any) {
  const selected = quizOptionByEvent.value[ev.id] ?? ev.recommendedAnswerIndex
  return ev.options?.some((opt: any) => opt.index === selected && !opt.isWrong) ? selected : -1
}

async function runAction(key: string, fn: () => Promise<void>) {
  if (!currentAccountId.value) {
    toast.warning('请先选择运行中的账号')
    return
  }
  busyKey.value = key
  try {
    await fn()
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '操作失败')
  }
  finally {
    busyKey.value = ''
  }
}

// ===== 数据拉取 =====
async function loadAchieve(force = false) {
  if (!currentAccountId.value)
    return
  loading.value = true
  try {
    const res = await api.get('/api/achieve', { headers: reqHeaders(), params: force ? { force: 1 } : {} })
    if (res.data?.ok)
      achieveData.value = res.data.data
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '读取成就失败')
  }
  finally {
    loading.value = false
  }
}

async function loadSolar(force = false) {
  if (!currentAccountId.value)
    return
  loading.value = true
  try {
    const res = await api.get('/api/solar-terms-v2', { headers: reqHeaders(), params: force ? { force: 1 } : {} })
    if (res.data?.ok) {
      solarData.value = res.data.data
      for (const ev of solarData.value?.events || []) {
        if (quizOptionByEvent.value[ev.id] == null && typeof ev.recommendedAnswerIndex === 'number' && ev.recommendedAnswerIndex >= 0) {
          quizOptionByEvent.value[ev.id] = ev.recommendedAnswerIndex
        }
      }
    }
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '读取节气 V2 失败')
  }
  finally {
    loading.value = false
  }
}

async function loadWeather(force = false) {
  if (!currentAccountId.value)
    return
  loading.value = true
  try {
    const res = await api.get('/api/weather', { headers: reqHeaders(), params: force ? { force: 1 } : {} })
    if (res.data?.ok)
      weatherData.value = res.data.data
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '读取天气状态失败')
  }
  finally {
    loading.value = false
  }
}

async function loadOrders(force = false) {
  if (!currentAccountId.value)
    return
  loading.value = true
  try {
    const res = await api.get('/api/orders', { headers: reqHeaders(), params: force ? { force: 1 } : {} })
    if (res.data?.ok)
      orderData.value = res.data.data
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '读取订单面板失败')
  }
  finally {
    loading.value = false
  }
}

async function loadGiftCodeHistory() {
  if (!currentAccountId.value)
    return
  loading.value = true
  try {
    const res = await api.get('/api/giftcode/history', { headers: reqHeaders() })
    if (res.data?.ok)
      giftCodeHistory.value = res.data.data || []
  }
  catch {
    giftCodeHistory.value = []
  }
  finally {
    loading.value = false
  }
}

async function loadDogTab(page = dogPage.value) {
  const sequence = ++logSequence
  if (!currentAccountId.value)
    return
  loading.value = true
  try {
    if (!friends.value.length) {
      await friendStore.fetchFriends(currentAccountId.value).catch(() => null)
    }
    const res = await api.get('/api/dog/protect-logs', { headers: reqHeaders(), params: { from: page * 20, count: 20 } })
    if (sequence !== logSequence)
      return
    if (res.data?.ok) {
      dogProtectLogs.value = res.data.data?.logs || []
      dogPage.value = page
      logTotal.value = Number(res.data.data?.totalCount) || 0
    }
  }
  catch {
    if (sequence === logSequence)
      dogProtectLogs.value = []
  }
  finally {
    if (sequence === logSequence)
      loading.value = false
  }
}

async function loadActiveTab(force = false) {
  if (activeSubTab.value === 'achieve')
    return loadAchieve(force)
  if (activeSubTab.value === 'solar')
    return loadSolar(force)
  if (activeSubTab.value === 'weather')
    return loadWeather(force)
  if (activeSubTab.value === 'orders')
    return loadOrders(force)
  if (activeSubTab.value === 'giftcode')
    return loadGiftCodeHistory()
  if (activeSubTab.value === 'dog')
    return loadDogTab()
}

// ===== 业务操作 =====
function claimAchieveAll() {
  return runAction('achieve_all', async () => {
    const res = await api.post('/api/achieve/claim-all', {}, { headers: reqHeaders() })
    const d = res.data?.data
    achieveData.value = d?.overview || achieveData.value
    toast.success(`已领取目标 ${d?.claimedGoals || 0} 项、等级奖励 ${d?.claimedLevels || 0} 档`)
  })
}

function claimSingleAchieveGoal(goalId: number) {
  return runAction(`achieve_goal_${goalId}`, async () => {
    const res = await api.post('/api/achieve/claim-goal', { goalId }, { headers: reqHeaders() })
    if (res.data?.data?.scope)
      achieveData.value = res.data.data.scope
    else await loadAchieve(true)
    toast.success('已领取成就目标奖励')
  })
}

function claimAchieveLevels() {
  return runAction('achieve_level', async () => {
    await api.post('/api/achieve/claim-level', {}, { headers: reqHeaders() })
    await loadAchieve(true)
    toast.success('已领取成就等级奖励')
  })
}

function claimSolarAll() {
  return runAction('solar_all', async () => {
    const res = await api.post('/api/solar-terms-v2/claim-all', {}, { headers: reqHeaders() })
    const d = res.data?.data
    if (d?.overview)
      solarData.value = d.overview
    toast.success(`已完成：节气礼包 ${d?.claimedEvents || 0} 份、自动答题 ${d?.answeredQuizzes || 0} 题、季奖励 ${d?.claimedSeasons || 0} 份`)
  })
}

function claimSolarEvent(id: number) {
  return runAction(`solar_ev_${id}`, async () => {
    await api.post('/api/solar-terms-v2/claim', { id }, { headers: reqHeaders() })
    await loadSolar(true)
    toast.success('节气礼包领取成功')
  })
}

function answerSolarEvent(ev: any) {
  const optionIndex = getSelectedQuizOption(ev)
  if (optionIndex < 0)
    return
  return runAction(`solar_quiz_${ev.id}`, async () => {
    const res = await api.post('/api/solar-terms-v2/answer', { id: ev.id, optionIndex }, { headers: reqHeaders() })
    const correct = res.data?.data?.correct
    await loadSolar(true)
    if (correct)
      toast.success('回答正确！已发放节气问答奖励')
    else toast.warning(ev.errorTips ? `回答错误，提示：${ev.errorTips}` : '回答错误，该选项已标记，明天或换其他选项再试')
  })
}

function claimSolarSeason(id: number) {
  return runAction(`solar_season_${id}`, async () => {
    await api.post('/api/solar-terms-v2/claim-season', { id }, { headers: reqHeaders() })
    await loadSolar(true)
    toast.success('节气季奖励领取成功')
  })
}

function drawWeather(freeCount: number, paidCount: number) {
  return runAction(`weather_draw_${freeCount}_${paidCount}`, async () => {
    const res = await api.post('/api/weather/draw', { freeCount, paidCount, activityId: weatherData.value?.activityId }, { headers: reqHeaders() })
    const rewards = res.data?.data?.rewards || []
    const summary = rewards.map((r: any) => `${r.name}×${r.count}`).join('、')
    toast.success(summary ? `采集获得：${summary}` : '天气采集完成')
    await loadWeather(true)
  })
}

function submitSingleOrder(slotIndex: number, instanceId: string) {
  return runAction(`order_sub_${slotIndex}`, async () => {
    const res = await api.post('/api/orders/submit', { slotIndex, instanceId }, { headers: reqHeaders() })
    const rewards = res.data?.data?.rewards || []
    const summary = rewards.map((r: any) => `${r.name}×${r.count}`).join('、')
    toast.success(summary ? `订单提交成功，获得：${summary}` : '订单提交成功')
    await loadOrders(true)
  })
}

function refreshSingleOrder(slotIndex: number) {
  return runAction(`order_ref_${slotIndex}`, async () => {
    await api.post('/api/orders/refresh', { slotIndex }, { headers: reqHeaders() })
    toast.success(`槽位 #${slotIndex} 已刷新`)
    await loadOrders(true)
  })
}

function submitAllOrders() {
  return runAction('order_all', async () => {
    const res = await api.post('/api/orders/submit-all', {}, { headers: reqHeaders() })
    const d = res.data?.data
    if (d?.panel)
      orderData.value = d.panel
    toast.success(`批量提交完成，共提交 ${d?.submitted || 0} 个订单`)
  })
}

function redeemCode() {
  const code = giftCodeInput.value.trim()
  if (!code) {
    toast.warning('请输入兑换码')
    return
  }
  return runAction('redeem_code', async () => {
    try {
      const res = await api.post('/api/giftcode/redeem', { code }, { headers: reqHeaders() })
      if (!res.data?.ok)
        throw new Error(res.data?.error || '兑换失败')
      toast.success(res.data?.data?.message || '兑换成功')
      giftCodeInput.value = ''
    }
    finally {
      if (currentAccountId.value === panelAccount)
        await loadGiftCodeHistory()
    }
  })
}

let dogRevision = 0
watch([selectedFriendGid, currentAccountId], () => {
  dogRevision++
  friendFeedInfo.value = null
  selectedFoodId.value = 0
  selectedFoodCount.value = 1
}, { flush: 'sync' })

function queryFriendDog() {
  const revision = ++dogRevision
  const gid = Number(selectedFriendGid.value) || 0
  if (gid <= 0) {
    toast.warning('请先选择一位好友')
    return
  }
  return runAction('query_friend_dog', async () => {
    const res = await api.get('/api/dog/friend-feed-info', { headers: reqHeaders(), params: { gid } })
    if (revision !== dogRevision || gid !== Number(selectedFriendGid.value))
      return
    friendFeedInfo.value = res.data?.data || null
    const firstFood = friendFeedInfo.value?.foodList?.find((f: any) => f.count > 0) || friendFeedInfo.value?.foodList?.[0]
    selectedFoodId.value = firstFood ? Number(firstFood.id) : 0
    selectedFoodCount.value = 1
  })
}

function feedFriendDogAction(fill: boolean) {
  const gid = Number(selectedFriendGid.value)
  if (!gid || gid !== Number(friendFeedInfo.value?.hostGid) || busyKey.value)
    return
  const revision = dogRevision
  return runAction(fill ? 'feed_friend_fill' : 'feed_friend_one', async () => {
    const payload = fill
      ? { gid, fill: true, foods: [] }
      : { gid, fill: false, foods: [{ id: Number(selectedFoodId.value), count: Math.max(1, Number(selectedFoodCount.value) || 1) }] }
    const res = await api.post('/api/dog/feed-friend', payload, { headers: reqHeaders() })
    if (revision !== dogRevision || currentAccountId.value !== panelAccount)
      return
    if (!res.data?.ok)
      throw new Error(res.data?.error || '喂狗失败')
    const d = res.data?.data
    const granted = (d?.grantedItems || []).map((r: any) => `${r.name}×${r.count}`).join('、')
    toast.success(`喂狗成功（+${d?.feedDays || 0}天）${granted ? `，获得：${granted}` : ''}`)
    if (revision === dogRevision)
      await queryFriendDog()
  })
}

watch([activeSubTab, currentAccountId], () => {
  if (panelAccount === currentAccountId.value)
    loadActiveTab(false)
})

onMounted(() => {
  loadActiveTab(false)
})
</script>

<template>
  <div class="space-y-4">
    <!-- 顶部子标签页 -->
    <div class="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3">
      <div class="flex flex-wrap gap-2">
        <button
          v-for="tab in SUB_TABS"
          :key="tab.key"
          class="flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium transition-all"
          :class="activeSubTab === tab.key
            ? 'text-white shadow-sm'
            : 'text-gray-600 hover:bg-black/5 dark:text-gray-300 dark:hover:bg-white/10'"
          :style="activeSubTab === tab.key ? { background: 'var(--theme-gradient)' } : undefined"
          @click="activeSubTab = tab.key"
        >
          <span :class="tab.icon" class="text-base" />
          <span>{{ tab.label }}</span>
        </button>
      </div>
      <BaseButton v-if="!activePanel" variant="secondary" size="sm" :loading="loading" @click="loadActiveTab(true)">
        刷新
      </BaseButton>
    </div>

    <component :is="activePanel" v-if="activePanel" :key="activeSubTab" />
    <!-- ① 成就奖励 -->
    <div v-if="activeSubTab === 'achieve'" class="space-y-4">
      <div class="glass-panel rounded-2xl p-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 class="text-base text-gray-900 font-semibold dark:text-gray-100">
              赛季成就总览
            </h3>
            <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
              当前等级 Lv.{{ achieveData?.currentLevel ?? 0 }} · 经验 {{ achieveData?.currentExp ?? 0 }} / {{ achieveData?.nextLevelNeed ?? 0 }} ·
              可领目标 {{ achieveData?.claimableGoalCount ?? 0 }} 项 · 可领等级奖励 {{ achieveData?.claimableLevelCount ?? 0 }} 档
            </p>
          </div>
          <div class="flex gap-2">
            <BaseButton
              variant="secondary"
              size="sm"
              :disabled="!achieveData?.claimableLevelCount"
              :loading="busyKey === 'achieve_level'"
              @click="claimAchieveLevels"
            >
              领取等级奖励
            </BaseButton>
            <BaseButton
              variant="primary"
              size="sm"
              :disabled="!achieveData?.claimableGoalCount && !achieveData?.claimableLevelCount"
              :loading="busyKey === 'achieve_all'"
              @click="claimAchieveAll"
            >
              一键全部领取
            </BaseButton>
          </div>
        </div>

        <div v-if="achieveData?.levels?.length" class="mt-4 flex gap-2 overflow-x-auto pb-1">
          <div
            v-for="lv in achieveData.levels"
            :key="lv.level"
            class="min-w-[130px] border rounded-xl p-2.5 text-xs"
            :class="lv.canClaim
              ? 'border-amber-400/70 bg-amber-50/70 dark:bg-amber-900/20'
              : lv.claimed
                ? 'border-emerald-300/50 bg-emerald-50/40 dark:bg-emerald-900/10'
                : 'border-gray-200/70 bg-white/50 dark:border-gray-700/60 dark:bg-gray-800/40'"
          >
            <div class="flex items-center justify-between font-semibold">
              <span>Lv.{{ lv.level }}</span>
              <span v-if="lv.claimed" class="text-emerald-600">已领</span>
              <span v-else-if="lv.canClaim" class="text-amber-600">可领</span>
              <span v-else class="text-gray-400">{{ lv.needExp }} EXP</span>
            </div>
            <div class="mt-1 text-gray-600 dark:text-gray-300">
              {{ lv.rewards.map((r: any) => `${r.name}×${r.count}`).join('、') || '暂无奖励' }}
            </div>
          </div>
        </div>
      </div>

      <div class="glass-panel rounded-2xl p-5">
        <h4 class="mb-3 text-sm text-gray-900 font-semibold dark:text-gray-100">
          成就目标列表 ({{ achieveData?.completedGoalCount ?? 0 }}/{{ achieveData?.totalGoalCount ?? 0 }})
        </h4>
        <div v-if="achieveData?.unavailableReason" class="py-8 text-center text-sm text-amber-600 dark:text-amber-300">
          {{ achieveData.unavailableReason }}
        </div>
        <div v-else-if="!achieveData?.goals?.length" class="py-8 text-center text-sm text-gray-400">
          暂无成就目标数据（请确保账号在线并已开启当前赛季）
        </div>
        <div v-else class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div
            v-for="g in achieveData.goals"
            :key="g.goalId"
            class="flex items-center justify-between gap-3 border border-gray-200/70 rounded-xl bg-white/60 p-3 dark:border-gray-700/60 dark:bg-gray-800/40"
          >
            <div class="min-w-0 flex-1">
              <div class="truncate text-sm text-gray-900 font-medium dark:text-gray-100">
                {{ g.desc }}
              </div>
              <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                进度 {{ g.progress }} / {{ g.totalProgress }} · 奖励 +{{ g.scopeExp }} 成就经验
              </div>
            </div>
            <BaseButton
              v-if="g.canClaim"
              variant="primary"
              size="sm"
              :loading="busyKey === `achieve_goal_${g.goalId}`"
              @click="claimSingleAchieveGoal(g.goalId)"
            >
              领取
            </BaseButton>
            <span v-else-if="g.claimed" class="rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs text-emerald-600 dark:text-emerald-300">
              已领取
            </span>
            <span v-else class="rounded-lg bg-gray-500/10 px-2.5 py-1 text-xs text-gray-500">
              进行中
            </span>
          </div>
        </div>
      </div>
    </div>

    <!-- ② 节气 V2 -->
    <div v-else-if="activeSubTab === 'solar'" class="space-y-4">
      <div class="glass-panel rounded-2xl p-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 class="text-base text-gray-900 font-semibold dark:text-gray-100">
              二十四节气 V2
            </h3>
            <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
              可领节气礼包 {{ solarData?.claimableDirectCount ?? 0 }} 份 · 可答题 {{ solarData?.answerableQuizCount ?? 0 }} 项 ·
              可领节气季奖励 {{ solarData?.claimableSeasonCount ?? 0 }} 份
            </p>
          </div>
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="!solarData?.claimableDirectCount && !solarData?.answerableQuizCount && !solarData?.claimableSeasonCount"
            :loading="busyKey === 'solar_all'"
            @click="claimSolarAll"
          >
            一键领取并答题
          </BaseButton>
        </div>

        <div v-if="solarData?.seasons?.length" class="grid grid-cols-1 mt-4 gap-3 lg:grid-cols-4 sm:grid-cols-2">
          <div
            v-for="s in solarData.seasons"
            :key="s.id"
            class="border border-gray-200/70 rounded-xl bg-white/60 p-3 dark:border-gray-700/60 dark:bg-gray-800/40"
          >
            <div class="flex items-center justify-between">
              <span class="text-sm font-semibold">{{ s.name }}</span>
              <span class="text-xs text-gray-500">点亮 {{ s.litCount }}/{{ s.totalCount }}</span>
            </div>
            <div class="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
              {{ s.rewards.map((r: any) => `${r.name}×${r.count}`).join('、') || '合集奖励' }}
            </div>
            <div class="mt-2">
              <BaseButton
                v-if="s.rewardClaimable && !s.rewardClaimed"
                variant="primary"
                size="sm"
                :loading="busyKey === `solar_season_${s.id}`"
                @click="claimSolarSeason(s.id)"
              >
                领取季奖励
              </BaseButton>
              <span v-else-if="s.rewardClaimed" class="text-xs text-emerald-600">已领取</span>
              <span v-else class="text-xs text-gray-400">未达点亮条件</span>
            </div>
          </div>
        </div>
      </div>

      <div class="glass-panel rounded-2xl p-5">
        <h4 class="mb-3 text-sm text-gray-900 font-semibold dark:text-gray-100">
          节气活动列表
        </h4>
        <div v-if="!solarData?.events?.length" class="py-8 text-center text-sm text-gray-400">
          暂无节气 V2 活动数据
        </div>
        <div v-else class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div
            v-for="ev in solarData.events"
            :key="ev.id"
            class="border border-gray-200/70 rounded-xl bg-white/60 p-3.5 dark:border-gray-700/60 dark:bg-gray-800/40"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-gray-900 font-semibold dark:text-gray-100">{{ ev.name }}</span>
              <span
                class="rounded-full px-2 py-0.5 text-xs"
                :class="ev.windowStatus === 2
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                  : 'bg-gray-500/10 text-gray-500'"
              >
                {{ ev.windowStatusLabel }}
              </span>
            </div>
            <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">
              时间：{{ formatTs(ev.openStartTime) }} ~ {{ formatTs(ev.openEndTime) }}
            </div>
            <div class="mt-1.5 text-xs text-gray-600 dark:text-gray-300">
              直接礼包：{{ ev.rewards.map((r: any) => `${r.name}×${r.count}`).join('、') || '-' }}
            </div>
            <div v-if="ev.hasQuiz" class="mt-1 text-xs text-gray-600 dark:text-gray-300">
              问答奖励：{{ ev.questionRewards.map((r: any) => `${r.name}×${r.count}`).join('、') || '-' }}
            </div>
            <div
              v-if="ev.question"
              class="mt-2 rounded-lg bg-amber-50/70 px-2.5 py-2 text-xs text-amber-900 dark:bg-amber-900/20 dark:text-amber-200"
            >
              <div class="font-medium">
                题目：{{ ev.question }}
              </div>
              <div v-if="ev.options?.length" class="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] opacity-90">
                <span
                  v-for="opt in ev.options"
                  :key="opt.index"
                  :class="opt.index === ev.recommendedAnswerIndex ? 'font-semibold text-emerald-700 dark:text-emerald-300' : opt.isWrong ? 'line-through opacity-50' : ''"
                >
                  {{ opt.label }}{{ opt.index === ev.recommendedAnswerIndex ? ' ✓' : '' }}
                </span>
              </div>
            </div>
            <div class="mt-3 flex flex-wrap items-center gap-2">
              <BaseButton
                v-if="ev.canClaimDirect"
                variant="primary"
                size="sm"
                :loading="busyKey === `solar_ev_${ev.id}`"
                @click="claimSolarEvent(ev.id)"
              >
                领取直接礼包
              </BaseButton>
              <span v-else-if="ev.directClaimed" class="text-xs text-emerald-600">直接礼包已领</span>

              <template v-if="ev.canAnswerQuiz && ev.options?.length">
                <template v-if="ev.recommendedAnswerIndex >= 0">
                  <BaseButton
                    variant="primary"
                    size="sm"
                    :loading="busyKey === `solar_quiz_${ev.id}`"
                    @click="answerSolarEvent(ev)"
                  >
                    一键答题领奖
                  </BaseButton>
                </template>
                <template v-else>
                  <div class="min-w-[200px] flex-1">
                    <BaseSelect
                      :model-value="getSelectedQuizOption(ev)"
                      :options="getQuizOptionsForEvent(ev)"
                      @update:model-value="val => quizOptionByEvent[ev.id] = Number(val)"
                    />
                  </div>
                  <BaseButton
                    variant="secondary"
                    size="sm"
                    :disabled="getSelectedQuizOption(ev) < 0"
                    :loading="busyKey === `solar_quiz_${ev.id}`"
                    @click="answerSolarEvent(ev)"
                  >
                    提交答案
                  </BaseButton>
                </template>
              </template>
              <span v-else-if="ev.hasQuiz && !ev.quizClaimed && !ev.options?.length" class="text-xs opacity-75">题库暂未收录，已跳过答题</span>
              <span v-else-if="ev.quizClaimed" class="text-xs text-emerald-600">问答已领</span>
              <span v-else-if="ev.quizWrongToday" class="text-xs text-amber-600">今日已答错（已排除：{{ ev.wrongOptions.map((i: number) => ev.options?.[i]?.label || `选项${i}`).join('、') }}）</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ③ 天气 & 采集瓶 -->
    <div v-else-if="activeSubTab === 'weather'" class="space-y-4">
      <div class="glass-panel rounded-2xl p-5">
        <div class="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div class="flex items-center gap-2">
              <h3 class="text-lg text-gray-900 font-semibold dark:text-gray-100">
                当前天气：{{ weatherData?.status?.weatherName || '晴天' }}
              </h3>
              <span
                class="rounded-full px-2.5 py-0.5 text-xs font-medium"
                :class="weatherData?.status?.canCollect
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                  : 'bg-gray-500/10 text-gray-500'"
              >
                {{ weatherData?.status?.canCollect ? '当前可采集' : '暂不可采集' }}
              </span>
            </div>
            <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {{ weatherData?.status?.weatherDesc }}
            </p>
            <p v-if="weatherData?.status?.beginTime" class="mt-1 text-xs text-gray-500">
              生效时段：{{ formatTs(weatherData.status.beginTime) }} ~ {{ formatTs(weatherData.status.endTime) }}
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <div class="rounded-xl bg-black/5 px-3 py-2 text-xs dark:bg-white/10">
              {{ weatherData?.bag?.bottleName || '天气采集瓶' }}：<b>{{ weatherData?.bag?.bottleCount ?? 0 }}</b>
            </div>
            <BaseButton
              variant="primary"
              size="sm"
              :disabled="!weatherData?.activityId || !weatherData?.status?.canCollect || !!busyKey"
              :loading="busyKey === 'weather_draw_1_0'"
              @click="drawWeather(1, 0)"
            >
              免费采集 1 次
            </BaseButton>
            <BaseButton
              variant="secondary"
              size="sm"
              :disabled="!weatherData?.activityId || (weatherData?.bag?.bottleCount ?? 0) <= 0 || !!busyKey"
              :loading="busyKey === 'weather_draw_0_1'"
              @click="drawWeather(0, 1)"
            >
              使用采集瓶 ×1
            </BaseButton>
          </div>
        </div>
      </div>

      <div class="glass-panel rounded-2xl p-5">
        <h4 class="mb-3 text-sm text-gray-900 font-semibold dark:text-gray-100">
          最近采集记录
        </h4>
        <div v-if="!weatherData?.history?.length" class="py-6 text-center text-sm text-gray-400">
          暂无采集记录
        </div>
        <div v-else class="space-y-2">
          <div
            v-for="(rec, idx) in weatherData.history"
            :key="idx"
            class="flex items-center justify-between border border-gray-200/70 rounded-xl bg-white/60 px-3.5 py-2.5 text-xs dark:border-gray-700/60 dark:bg-gray-800/40"
          >
            <span class="text-gray-500">{{ formatTs(rec.timestamp) }}</span>
            <span class="text-gray-800 font-medium dark:text-gray-200">
              {{ (rec.results || []).flatMap((r: any) => (r.items || []).map((i: any) => `${i.name}×${i.count}`)).join('、') || '-' }}
            </span>
          </div>
        </div>
      </div>
    </div>

    <!-- ④ 订单系统 -->
    <div v-else-if="activeSubTab === 'orders'" class="space-y-4">
      <div class="glass-panel rounded-2xl p-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 class="text-base text-gray-900 font-semibold dark:text-gray-100">
              订单板 Lv.{{ orderData?.boardLevel ?? 0 }}
            </h3>
            <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
              剩余提交：{{ orderData?.submitQuota ?? 0 }} / {{ orderData?.submitLimit ?? 0 }} ·
              剩余刷新：{{ orderData?.refreshQuota ?? 0 }} / {{ orderData?.refreshLimit ?? 0 }} ·
              稀有保底：{{ orderData?.rarePity ?? 0 }} / {{ orderData?.pityCount ?? 0 }}
            </p>
          </div>
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="!orderData?.submittableCount || !orderData?.submitQuota"
            :loading="busyKey === 'order_all'"
            @click="submitAllOrders"
          >
            一键提交可完成订单 ({{ orderData?.submittableCount ?? 0 }})
          </BaseButton>
        </div>

        <div v-if="!orderData?.slots?.length" class="py-8 text-center text-sm text-gray-400">
          暂无订单槽位数据（请确认账号已解锁订单建筑）
        </div>
        <div v-else class="grid grid-cols-1 mt-4 gap-3 lg:grid-cols-3 md:grid-cols-2">
          <div
            v-for="slot in orderData.slots"
            :key="slot.slotIndex"
            class="flex flex-col justify-between border rounded-xl p-4"
            :class="slot.canSubmit
              ? 'border-emerald-400/60 bg-emerald-50/40 dark:bg-emerald-900/15'
              : 'border-gray-200/70 bg-white/60 dark:border-gray-700/60 dark:bg-gray-800/40'"
          >
            <div>
              <div class="flex items-center justify-between">
                <span class="text-sm font-semibold">槽位 #{{ slot.slotIndex }}</span>
                <span class="rounded-full bg-indigo-500/15 px-2 py-0.5 text-xs text-indigo-600 dark:text-indigo-300">
                  {{ slot.qualityLabel }}
                </span>
              </div>
              <div class="mt-2 text-xs text-gray-600 dark:text-gray-300">
                <b>需求：</b>{{ slot.reqItems.map((i: any) => `${i.name}×${i.count}`).join('、') || '-' }}
              </div>
              <div class="mt-1 text-xs text-emerald-700 dark:text-emerald-300">
                <b>奖励：</b>{{ slot.rewardItems.map((i: any) => `${i.name}×${i.count}`).join('、') || '-' }}
              </div>
            </div>
            <div class="mt-3 flex gap-2">
              <BaseButton
                variant="primary"
                size="sm"
                :disabled="!slot.canSubmit"
                :loading="busyKey === `order_sub_${slot.slotIndex}`"
                @click="submitSingleOrder(slot.slotIndex, slot.instanceId)"
              >
                {{ slot.canSubmit ? '提交订单' : '材料不足' }}
              </BaseButton>
              <BaseButton
                variant="secondary"
                size="sm"
                :disabled="!orderData?.refreshQuota"
                :loading="busyKey === `order_ref_${slot.slotIndex}`"
                @click="refreshSingleOrder(slot.slotIndex)"
              >
                刷新
              </BaseButton>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ⑤ 兑换码 -->
    <div v-else-if="activeSubTab === 'giftcode'" class="space-y-4">
      <div class="glass-panel rounded-2xl p-5">
        <h3 class="text-base text-gray-900 font-semibold dark:text-gray-100">
          官方礼包码 / 兑换码兑换
        </h3>
        <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
          通过官方 `GiftCodeService.RedeemGiftCode` 实时兑换，成功后奖励会发送到游戏邮箱或背包。
        </p>
        <div class="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
          <div class="flex-1">
            <BaseInput
              v-model="giftCodeInput"
              label="输入兑换码"
              placeholder="例如：QQFARM2026"
              @keyup.enter="redeemCode"
            />
          </div>
          <BaseButton variant="primary" :loading="busyKey === 'redeem_code'" @click="redeemCode">
            立即兑换
          </BaseButton>
        </div>

        <div class="mt-5">
          <h4 class="mb-2 text-xs text-gray-500 font-semibold tracking-wide uppercase">
            最近 20 条兑换记录（重启后仅保留尾号）
          </h4>
          <div v-if="!giftCodeHistory.length" class="py-4 text-xs text-gray-400">
            暂无兑换记录
          </div>
          <div v-else class="space-y-2">
            <div
              v-for="(item, idx) in giftCodeHistory"
              :key="idx"
              class="flex flex-wrap items-center justify-between gap-2 border border-gray-200/70 rounded-xl bg-white/60 px-3 py-2 text-xs dark:border-gray-700/60 dark:bg-gray-800/40"
            >
              <div class="flex items-center gap-2">
                <span class="font-semibold font-mono">{{ item.code }}</span>
                <span :class="item.ok ? 'text-emerald-600' : 'text-red-500'">{{ item.message }}</span>
              </div>
              <span class="text-gray-400">{{ formatTs(item.at) }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ⑥ 看家犬（喂好友狗 & 守护日志） -->
    <div v-else-if="activeSubTab === 'dog'" class="space-y-4">
      <DogCare />
      <div class="glass-panel rounded-2xl p-5">
        <h3 class="text-base text-gray-900 font-semibold dark:text-gray-100">
          帮好友喂看家犬
        </h3>
        <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
          选择好友查询其看家犬狗粮剩余时间与今日喂狗奖励，支持指定狗粮投喂或一键喂满。
        </p>

        <div class="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
          <div class="flex-1">
            <BaseSelect
              v-model="selectedFriendGid"
              label="选择好友"
              placeholder="请选择好友"
              :options="friendSelectOptions"
            />
          </div>
          <BaseButton variant="primary" :loading="busyKey === 'query_friend_dog'" @click="queryFriendDog">
            查询好友看家犬
          </BaseButton>
        </div>

        <div v-if="friendFeedInfo" class="mt-4 border border-gray-200/70 rounded-xl bg-white/60 p-4 dark:border-gray-700/60 dark:bg-gray-800/40">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-gray-900 font-semibold dark:text-gray-100">
              {{ friendFeedInfo.friendName }} 的看家犬
              <span v-if="friendFeedInfo.dogCustomName" class="text-xs text-gray-500">({{ friendFeedInfo.dogCustomName }})</span>
            </div>
            <div class="text-xs text-gray-500">
              今日已喂：{{ friendFeedInfo.dailyFeedDays }} / {{ friendFeedInfo.dailyLimitDays }} 天
            </div>
          </div>
          <div class="mt-2 text-xs text-gray-600 dark:text-gray-300">
            剩余狗粮：<b>{{ formatDuration(friendFeedInfo.foodLastSec) }}</b> / 上限 {{ formatDuration(friendFeedInfo.maxFoodLastSec) }}
          </div>
          <div v-if="friendFeedInfo.dayRewards?.length" class="mt-1 text-xs text-emerald-700 dark:text-emerald-300">
            每日喂狗奖励：{{ friendFeedInfo.dayRewards.map((r: any) => `${r.name}×${r.count}`).join('、') }}
          </div>

          <div class="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
            <div class="flex-1">
              <BaseSelect
                v-model="selectedFoodId"
                label="选择投喂狗粮"
                :options="friendFoodSelectOptions"
              />
            </div>
            <div class="w-28">
              <BaseInput v-model.number="selectedFoodCount" label="数量" type="number" min="1" max="99" />
            </div>
            <BaseButton
              variant="primary"
              size="sm"
              :disabled="!selectedFoodId || !!busyKey"
              :loading="busyKey === 'feed_friend_one'"
              @click="feedFriendDogAction(false)"
            >
              投喂狗粮
            </BaseButton>
            <BaseButton
              variant="secondary"
              size="sm"
              :disabled="!friendFeedInfo.canFill || !!busyKey"
              :loading="busyKey === 'feed_friend_fill'"
              @click="feedFriendDogAction(true)"
            >
              一键喂满
            </BaseButton>
          </div>
        </div>
      </div>

      <div class="glass-panel rounded-2xl p-5">
        <h4 class="mb-3 text-sm text-gray-900 font-semibold dark:text-gray-100">
          看家犬守护日志 · 第 {{ dogPage + 1 }} 页
        </h4>
        <div class="mb-4 flex gap-2">
          <BaseButton size="sm" variant="secondary" :disabled="loading || !dogPage" @click="loadDogTab(dogPage - 1)">
            上一页
          </BaseButton>
          <BaseButton size="sm" variant="secondary" :disabled="loading || (dogPage + 1) * 20 >= logTotal" @click="loadDogTab(dogPage + 1)">
            下一页
          </BaseButton>
        </div>
        <div v-if="!dogProtectLogs.length" class="py-6 text-center text-sm text-gray-400">
          暂无守护日志
        </div>
        <div v-else class="space-y-2">
          <div
            v-for="(item, idx) in dogProtectLogs"
            :key="idx"
            class="flex flex-wrap items-center justify-between gap-2 border border-gray-200/70 rounded-xl bg-white/60 px-3.5 py-2.5 text-xs dark:border-gray-700/60 dark:bg-gray-800/40"
          >
            <div>
              <span class="text-gray-900 font-semibold dark:text-gray-100">{{ item.roleName || `GID:${item.gid}` }}</span>
              <span class="mx-1.5 text-gray-400">·</span>
              <span class="text-gray-600 dark:text-gray-300">
                {{ item.dogName || '看家犬' }}{{ item.skillName ? `（${item.skillName}）` : '' }}
                {{ item.rewardGold > 0 ? ` 追回 ${item.rewardGold} 金币` : '' }}
              </span>
            </div>
            <span class="text-gray-400">{{ formatTs(item.protectTimestamp) }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
