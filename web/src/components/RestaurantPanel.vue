<script setup lang="ts">
import type { RestaurantStaffBuff, RestaurantSubSection } from '@/stores/restaurant'
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ConfirmModal from '@/components/ConfirmModal.vue'
import RestaurantScenePreview from '@/components/restaurant/RestaurantScenePreview.vue'
import RestaurantSmartDecorCard from '@/components/restaurant/RestaurantSmartDecorCard.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountStore } from '@/stores/account'
import { useRestaurantStore } from '@/stores/restaurant'
import { useSettingStore } from '@/stores/setting'
import { useToastStore } from '@/stores/toast'

type SubTabKey = 'overview' | 'automation' | Exclude<RestaurantSubSection, 'activities'>

const route = useRoute()
const router = useRouter()
const accountStore = useAccountStore()
const restaurantStore = useRestaurantStore()
const settingStore = useSettingStore()
const toast = useToastStore()

const { currentAccountId } = storeToRefs(accountStore)
const { settings } = storeToRefs(settingStore)
const {
  data,
  tasksDetail,
  bag,
  recipes,
  staff,
  build,
  study,
  mall,
  loading,
  subLoading,
  operating,
  error,
} = storeToRefs(restaurantStore)

const activeTab = ref<SubTabKey>('overview')
const selectedBagTabId = ref(0)
const selectedReplaceSlotId = ref(0)
const selectedReplaceDishId = ref(0)
const selectedHireJob = ref(1)
const operatingKey = ref('')
const nowMs = ref(Date.now())

useIntervalFn(() => {
  nowMs.value = Date.now()
}, 1000)

function staffBuffBadgeClass(grade?: number) {
  if ((grade || 0) >= 3)
    return 'border-amber-400/45 bg-amber-500/14 text-amber-800 dark:text-amber-200'
  if (grade === 2)
    return 'border-violet-400/40 bg-violet-500/14 text-violet-800 dark:text-violet-200'
  return 'border-sky-400/35 bg-sky-500/12 text-sky-800 dark:text-sky-200'
}

function formatStaffBuffText(b: RestaurantStaffBuff) {
  const detail = b.desc || b.typeLabel
  const scope = b.scopeRoleLabel ? `·仅${b.scopeRoleLabel}` : ''
  return detail && detail !== b.name ? `${b.name}（${detail}${scope}）` : `${b.name}${scope}`
}

function canRecallDispatch(d: { state: number, recallReadyAtMs?: number, canRecall?: boolean, canPayTuition?: boolean, tuition?: { count?: number } | null }) {
  if (d.canPayTuition || (d.tuition && (d.tuition.count || 0) > 0))
    return false
  if (d.state === 2)
    return true
  if (d.state !== 1)
    return false
  if (d.recallReadyAtMs && d.recallReadyAtMs > 0)
    return d.recallReadyAtMs <= nowMs.value
  return Boolean(d.canRecall)
}

function formatRecallCooldown(d: { state: number, recallReadyAtMs?: number }) {
  if (d.state !== 1 || !d.recallReadyAtMs || d.recallReadyAtMs <= nowMs.value)
    return ''
  const sec = Math.max(1, Math.ceil((d.recallReadyAtMs - nowMs.value) / 1000))
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  if (h > 0)
    return `${h}时${m}分后可召回`
  if (m > 0)
    return `${m}分${String(s).padStart(2, '0')}秒后可召回`
  return `${s}秒后可召回`
}

function formatClockTime(ms?: number) {
  if (!ms || ms <= 0)
    return ''
  const dt = new Date(ms)
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`
}

// 通用高风险/消耗确认弹窗状态
const confirmModal = ref<{
  show: boolean
  title: string
  message: string
  confirmText: string
  type: 'primary' | 'danger' | 'success' | 'secondary'
  action: (() => Promise<void>) | null
}>({
  show: false,
  title: '确认操作',
  message: '',
  confirmText: '确认',
  type: 'primary',
  action: null,
})

function openConfirm(opts: {
  title: string
  message: string
  confirmText?: string
  type?: 'primary' | 'danger' | 'success' | 'secondary'
  action: () => Promise<void>
}) {
  confirmModal.value = {
    show: true,
    title: opts.title,
    message: opts.message,
    confirmText: opts.confirmText || '确认执行',
    type: opts.type || 'primary',
    action: opts.action,
  }
}

function closeConfirm() {
  confirmModal.value.show = false
  confirmModal.value.action = null
}

async function handleConfirmSubmit() {
  const fn = confirmModal.value.action
  closeConfirm()
  if (fn)
    await fn()
}

function isBusy(key: string) {
  return operating.value && operatingKey.value === key
}

const VALID_TABS = new Set<SubTabKey>(['overview', 'automation', 'recipes', 'staff', 'build', 'study', 'tasks', 'mall', 'bag'])

function resolveTabFromQuery(): SubTabKey {
  const raw = String(route.query.tab || '').trim() as SubTabKey
  return VALID_TABS.has(raw) ? raw : 'overview'
}

// 开店 / 改名 / 形象表单状态
const createName = ref('我的小馆')
const createCuisineId = ref(1)
const createCharacterId = ref(1)
const showProfileTools = ref(false)
const renameInput = ref('')
const characterInput = ref(1)

// 扩建 / 方案改名状态
const expandX = ref(1)
const expandY = ref(0)
const renameLayoutId = ref(0)
const renameLayoutName = ref('')

// 工作解雇/辞职预览确认状态
const dismissPreview = ref<{ employmentId: number, name: string, refundCount: number, penaltyBp: number } | null>(null)
const resignPreview = ref<{ employmentId: number, shopName: string, lostWage: number } | null>(null)

// 学艺好友候选菜谱与筛选
const studyFriendFilter = ref<'all' | 'study' | 'npc' | 'interact'>('all')
const studyCandidatesHost = ref<{ gid: number, hostType: number, name: string, candidates: Array<{ dishId: number, dishName: string, unlockLevel?: number, cond?: string, dishType?: string, cuisineName?: string, totalProficiency: number, proficiencyCap: number, isMyCuisine: boolean, planStudySec: number, expectedProficiency?: number }> } | null>(null)
const filteredStudyFriends = computed(() => {
  const list = study.value?.studyFriends || []
  if (studyFriendFilter.value === 'study')
    return list.filter(f => f.canStudy || f.receptionFree > 0)
  if (studyFriendFilter.value === 'npc')
    return list.filter(f => f.isNpc || f.hostType === 1 || f.hostType === 3)
  if (studyFriendFilter.value === 'interact')
    return list.filter(f => f.canMooch || f.canCleanTrash)
  return list
})

const cuisineOptions = [
  { id: 1, name: '川菜' },
  { id: 2, name: '鲁菜' },
  { id: 3, name: '粤菜' },
  { id: 4, name: '湘菜' },
  { id: 5, name: '闽菜' },
  { id: 6, name: '苏菜' },
  { id: 7, name: '浙菜' },
  { id: 8, name: '徽菜' },
]

const subTabs: Array<{ key: SubTabKey, label: string }> = [
  { key: 'overview', label: '经营总览' },
  { key: 'automation', label: '自动开关' },
  { key: 'recipes', label: '菜谱' },
  { key: 'staff', label: '工作' },
  { key: 'build', label: '装修' },
  { key: 'study', label: '学艺' },
  { key: 'tasks', label: '任务' },
  { key: 'mall', label: '商城' },
  { key: 'bag', label: '仓库' },
]

const togglingAutoKey = ref('')

function isAutoOn(key: string, defaultOn = true) {
  const auto = (settings.value?.automation || {}) as Record<string, any>
  return defaultOn ? auto[key] !== false : auto[key] === true
}

async function toggleRestaurantAuto(key: string, value?: boolean) {
  if (!currentAccountId.value)
    return
  const next = Boolean(value)
  togglingAutoKey.value = key
  try {
    const res = await settingStore.updateAutomation(String(currentAccountId.value), { [key]: next })
    if (!res.ok)
      toast.error(res.error || '自动开关保存失败')
  }
  finally {
    togglingAutoKey.value = ''
  }
}

function goToRestaurantActivities() {
  router.push({ path: '/activity', query: { module: 'restaurant' } })
}

const allSlots = computed(() => {
  const slots = data.value?.dishSlots
  if (!slots)
    return []
  return [...(slots.main || []), ...(slots.side || [])]
})

const recipeAllSlots = computed(() => {
  const slots = recipes.value?.dishSlots
  if (!slots)
    return allSlots.value
  return [...(slots.main || []), ...(slots.side || [])]
})

function resolveRecipeUnlockLevel(r: { unlockLevel?: number, cond?: string }) {
  const lv = Number(r.unlockLevel || 0)
  if (lv > 0)
    return lv
  const m = String(r.cond || '').match(/(\d+)/)
  return m ? (Number.parseInt(m[1]!, 10) || 0) : 0
}

const sortedRecipes = computed(() => {
  return (recipes.value?.recipes || [])
    .slice()
    .sort((a, b) => (resolveRecipeUnlockLevel(b) - resolveRecipeUnlockLevel(a)) || (b.proficiency - a.proficiency) || (b.dishId - a.dishId))
})

const masteredDishes = computed(() => {
  return sortedRecipes.value.filter(r => r.state === 2)
})

// 菜谱列表筛选与分页状态
const recipeSearch = ref('')
const recipeCuisineFilter = ref<string>('all')
const recipeTypeFilter = ref<'all' | '主餐' | '配餐'>('all')
const recipePage = ref(1)
const recipePageSize = ref(12)

const cuisineNameMap = computed(() => {
  const map = new Map<number, string>()
  for (const c of cuisineOptions)
    map.set(c.id, c.name)
  for (const c of (recipes.value?.availableCuisines || []))
    map.set(c.id, c.name)
  return map
})

function getRecipeCuisineLabel(cuisineId?: number) {
  const id = Number(cuisineId || 0)
  if (id <= 0)
    return '通用'
  return cuisineNameMap.value.get(id) || `菜系#${id}`
}

const recipeCuisineFilterOptions = computed(() => {
  const list = recipes.value?.availableCuisines?.length ? recipes.value.availableCuisines : cuisineOptions
  return [
    { label: '全部菜系', value: 'all' },
    { label: '通用', value: '0' },
    ...list.map(c => ({ label: c.name, value: String(c.id) })),
  ]
})

const recipeTypeFilterOptions = [
  { label: '全部类型', value: 'all' },
  { label: '主餐', value: '主餐' },
  { label: '配餐', value: '配餐' },
]

const recipePageSizeOptions = [
  { label: '12 条/页', value: 12 },
  { label: '24 条/页', value: 24 },
  { label: '48 条/页', value: 48 },
]

const hasActiveRecipeFilter = computed(() =>
  Boolean(recipeSearch.value.trim())
  || recipeCuisineFilter.value !== 'all'
  || recipeTypeFilter.value !== 'all',
)

const filteredRecipes = computed(() => {
  const kw = recipeSearch.value.trim().toLowerCase()
  const cuisineVal = recipeCuisineFilter.value
  const typeVal = recipeTypeFilter.value
  return sortedRecipes.value.filter((r) => {
    if (cuisineVal !== 'all' && String(Number(r.cuisineId || 0)) !== cuisineVal)
      return false
    if (typeVal !== 'all' && (r.dishType || '') !== typeVal)
      return false
    if (kw) {
      const name = String(r.dishName || '').toLowerCase()
      const idStr = String(r.dishId || '')
      const cond = String(r.cond || '').toLowerCase()
      if (!name.includes(kw) && !idStr.includes(kw) && !cond.includes(kw))
        return false
    }
    return true
  })
})

const recipeTotalPages = computed(() =>
  Math.max(1, Math.ceil(filteredRecipes.value.length / Math.max(1, recipePageSize.value))),
)

const pagedRecipes = computed(() => {
  const safePage = Math.min(Math.max(1, recipePage.value), recipeTotalPages.value)
  const start = (safePage - 1) * recipePageSize.value
  return filteredRecipes.value.slice(start, start + recipePageSize.value)
})

const recipePageRangeText = computed(() => {
  const total = filteredRecipes.value.length
  if (total === 0)
    return '共 0 条'
  const safePage = Math.min(Math.max(1, recipePage.value), recipeTotalPages.value)
  const start = (safePage - 1) * recipePageSize.value + 1
  const end = Math.min(total, safePage * recipePageSize.value)
  return `第 ${start}–${end} 条，共 ${total} 条`
})

function resetRecipeFilters() {
  recipeSearch.value = ''
  recipeCuisineFilter.value = 'all'
  recipeTypeFilter.value = 'all'
  recipePage.value = 1
}

function goRecipePage(page: number) {
  recipePage.value = Math.min(Math.max(1, page), recipeTotalPages.value)
}

watch([recipeSearch, recipeCuisineFilter, recipeTypeFilter, recipePageSize], () => {
  recipePage.value = 1
})

watch(recipeTotalPages, (total) => {
  if (recipePage.value > total)
    recipePage.value = total
})

async function loadTab(tab: SubTabKey) {
  const accId = currentAccountId.value
  if (!accId)
    return
  if (tab === 'overview') {
    await restaurantStore.fetchRestaurant(accId)
    return
  }
  if (tab === 'automation') {
    await settingStore.fetchSettings(accId)
    return
  }
  const params = tab === 'bag' && selectedBagTabId.value > 0 ? { tabId: selectedBagTabId.value } : {}
  await restaurantStore.fetchSubPanel(accId, tab, params)
}

const cuisineSelectOptions = computed(() =>
  cuisineOptions.map(c => ({ label: c.name, value: c.id })),
)

const characterSelectOptions = [
  { label: '主角形象 1', value: 1 },
  { label: '主角形象 2', value: 2 },
]

const hireJobSelectOptions = [
  { label: '雇为厨师', value: 1 },
  { label: '雇为服务员', value: 2 },
  { label: '雇为保安', value: 3 },
]

const jobSelectOptions = [
  { label: '厨师', value: 1 },
  { label: '服务员', value: 2 },
  { label: '保安', value: 3 },
]

const availableCuisineSelectOptions = computed(() =>
  (recipes.value?.availableCuisines || []).map(c => ({ label: c.name, value: c.id })),
)

const replaceSlotSelectOptions = computed(() => [
  { label: '选择菜槽', value: 0 },
  ...recipeAllSlots.value
    .filter(x => x.unlocked)
    .map(s => ({
      label: `${s.slotTypeLabel} #${s.slotId} (当前：${s.dishId > 0 ? (s.dishName || `#${s.dishId}`) : '空'})`,
      value: s.slotId,
    })),
])

const masteredDishSelectOptions = computed(() => [
  { label: '选择已掌握菜品', value: 0 },
  ...masteredDishes.value.map(d => ({
    label: `${d.dishName || `菜品 #${d.dishId}`} (${d.dishType || '菜品'}${d.unlockLevel ? ` · Lv.${d.unlockLevel}` : ''} · 熟练度 ${d.proficiency})`,
    value: d.dishId,
  })),
])

const renameLayoutSelectOptions = computed(() => [
  { label: '重命名方案', value: 0 },
  ...(build.value?.layouts || []).map(ly => ({ label: ly.name, value: ly.layoutId })),
])

const autoEnabledSummary = computed(() => {
  const keys: Array<[string, boolean]> = [
    ['restaurant_orders', true],
    ['restaurant_clean', true],
    ['restaurant_wage', true],
    ['restaurant_daily_benefit', true],
    ['restaurant_share', true],
    ['restaurant_task', true],
    ['restaurant_trust_check', true],
    ['restaurant_study_recall', true],
    ['restaurant_restock', false],
    ['restaurant_research', false],
    ['restaurant_auto_decor', false],
    ['restaurant_evict_learner', false],
    ['restaurant_friend_clean', false],
    ['restaurant_friend_mooch', false],
    ['restaurant_study_dispatch', false],
  ]
  const enabledCount = keys.filter(([k, def]) => isAutoOn(k, def)).length
  return { enabledCount, totalCount: keys.length }
})

const overviewActionItems = computed(() => {
  const d = data.value
  if (!d)
    return []
  const orderPending = d.orders?.readyCount || 0
  const cleanPending = (d.social?.trashCount || 0) + (d.social?.socialItemCount || 0)
  const wagePending = (d.employment?.unclaimedWageCount || 0) + (d.employment?.unclaimedRewardCount || 0)
  const taskPending = d.tasks?.claimableCount || 0
  const trustPending = d.pendingTrustCheckCount || 0
  const recallPending = d.study?.recallableDispatchIds?.length || 0
  const restockPending = d.dishSlots?.restockNeededCount || 0
  const researchPending = d.cuisine?.researchableCount || 0
  const evictPending = d.study?.evictableLearners?.length || 0
  const benefitPending = d.daily?.benefit && !d.daily.benefit.done ? 1 : 0
  const sharePending = d.daily?.share && !d.daily.share.done ? 1 : 0

  return [
    { op: 'orders', label: '结算订单', badge: `${orderPending}/${d.orders?.openCount || 0}`, pending: orderPending > 0, opLabel: '订单结算' },
    { op: 'clean', label: '清理卫生', badge: String(cleanPending), pending: cleanPending > 0, opLabel: '清理垃圾与道具' },
    { op: 'wage', label: '领薪/奖励', badge: String(wagePending), pending: wagePending > 0, opLabel: '领取薪水与雇佣奖励' },
    { op: 'benefit', label: '免费礼包', badge: dailyStatusText(d.daily?.benefit), pending: benefitPending > 0, opLabel: '领取餐厅每日福利' },
    { op: 'share', label: '每日分享', badge: dailyStatusText(d.daily?.share), pending: sharePending > 0, opLabel: '领取餐厅每日分享' },
    { op: 'task', label: '餐厅任务', badge: `${taskPending}/${d.tasks?.total || 0}`, pending: taskPending > 0, opLabel: '领取餐厅任务' },
    { op: 'trust_check', label: '信任抽检', badge: String(trustPending), pending: trustPending > 0, opLabel: '处理信任抽检' },
    { op: 'study', label: '学艺召回', badge: String(recallPending), pending: recallPending > 0, opLabel: '召回已学满学艺' },
    { op: 'restock', label: '一键补菜', badge: String(restockPending), pending: restockPending > 0, opLabel: '一键补菜（消耗餐厅币）' },
    { op: 'research', label: '菜谱研发', badge: String(researchPending), pending: researchPending > 0, opLabel: '菜谱研发' },
    { op: 'evict', label: '驱逐偷师', badge: String(evictPending), pending: evictPending > 0, opLabel: '驱逐保护期外偷师者' },
    { op: 'visit', label: '好友互动', badge: '', pending: false, opLabel: '好友餐厅互动' },
  ]
})

async function switchTab(tab: SubTabKey) {
  activeTab.value = tab
  if (route.query.tab !== (tab === 'overview' ? undefined : tab)) {
    const nextQuery = { ...route.query }
    if (tab === 'overview')
      delete nextQuery.tab
    else
      nextQuery.tab = tab
    void router.replace({ query: nextQuery })
  }
  await loadTab(tab)
}

async function refreshCurrent() {
  await loadTab(activeTab.value)
}

async function runOp(op: string, label: string) {
  if (!currentAccountId.value)
    return
  operatingKey.value = `op:${op}`
  try {
    const result = await restaurantStore.operate(currentAccountId.value, op)
    if (!result) {
      toast.error(error.value || `${label}失败`)
      return
    }
    const actions: string[] = Array.isArray(result.actions) ? result.actions : []
    if (actions.length > 0) {
      toast.success(`${label}完成（执行 ${actions.length} 项）`)
    }
    else {
      toast.info(`${label}：当前无可处理项目`)
    }
  }
  finally {
    operatingKey.value = ''
  }
}

const currentDecorConfig = computed(() => {
  const cfg = settings.value?.restaurantDecorConfig
  return {
    templateId: cfg?.templateId || 2,
    maxCoinSpend: cfg?.maxCoinSpend || 0,
    reserveCoin: cfg?.reserveCoin || 0,
    buySkins: cfg?.buySkins !== false,
    buyFurnitures: cfg?.buyFurnitures !== false,
  }
})

// 自动补菜节奏、份数阈值与空槽自动上菜配置
const restockIntervalMinutes = ref(0)
const restockWindowEnabled = ref(false)
const restockWindowStart = ref('08:00')
const restockWindowEnd = ref('23:00')
const restockMinStockThreshold = ref(0)
const restockMainAmount = ref(0)
const restockSideAmount = ref(0)
const restockAutoFillEmpty = ref(false)
const restockMainSlotLimit = ref(1)
const restockSideSlotLimit = ref(1)
const savingRestockConfig = ref(false)

watch(
  () => settings.value?.restaurantRestockConfig,
  (cfg) => {
    if (!cfg)
      return
    restockIntervalMinutes.value = Math.max(0, Math.min(1440, Number(cfg.intervalMinutes) || 0))
    restockWindowEnabled.value = cfg.windowEnabled === true
    restockWindowStart.value = cfg.windowStart || '08:00'
    restockWindowEnd.value = cfg.windowEnd || '23:00'
    restockMinStockThreshold.value = Math.max(0, Math.min(9999, Number(cfg.minStockThreshold) || 0))
    restockMainAmount.value = Math.max(0, Math.min(9999, Number(cfg.mainRestockAmount) || 0))
    restockSideAmount.value = Math.max(0, Math.min(9999, Number(cfg.sideRestockAmount) || 0))
    restockAutoFillEmpty.value = cfg.autoFillEmptySlots === true
    restockMainSlotLimit.value = Math.max(0, Math.min(10, Number(cfg.mainSlotLimit ?? 1)))
    restockSideSlotLimit.value = Math.max(0, Math.min(10, Number(cfg.sideSlotLimit ?? 1)))
  },
  { immediate: true, deep: true },
)

const restockDirty = computed(() => {
  const cfg = (settings.value?.restaurantRestockConfig || {}) as Record<string, any>
  return (
    Math.floor(Number(restockIntervalMinutes.value) || 0) !== Math.max(0, Math.min(1440, Number(cfg.intervalMinutes) || 0))
    || restockWindowEnabled.value !== (cfg.windowEnabled === true)
    || (restockWindowStart.value || '08:00') !== (cfg.windowStart || '08:00')
    || (restockWindowEnd.value || '23:00') !== (cfg.windowEnd || '23:00')
    || Math.floor(Number(restockMinStockThreshold.value) || 0) !== Math.max(0, Math.min(9999, Number(cfg.minStockThreshold) || 0))
    || Math.floor(Number(restockMainAmount.value) || 0) !== Math.max(0, Math.min(9999, Number(cfg.mainRestockAmount) || 0))
    || Math.floor(Number(restockSideAmount.value) || 0) !== Math.max(0, Math.min(9999, Number(cfg.sideRestockAmount) || 0))
    || restockAutoFillEmpty.value !== (cfg.autoFillEmptySlots === true)
    || Math.floor(Number(restockMainSlotLimit.value) || 0) !== Math.max(0, Math.min(10, Number(cfg.mainSlotLimit ?? 1)))
    || Math.floor(Number(restockSideSlotLimit.value) || 0) !== Math.max(0, Math.min(10, Number(cfg.sideSlotLimit ?? 1)))
  )
})

const restockRuleSummary = computed(() => {
  const parts: string[] = []
  if (restockMinStockThreshold.value > 0)
    parts.push(`少于 ${restockMinStockThreshold.value} 份补`)
  else
    parts.push('官方默认 25% 阈值')
  if (restockMainAmount.value > 0 || restockSideAmount.value > 0)
    parts.push(`主${restockMainAmount.value > 0 ? `${restockMainAmount.value}份` : '补满'}/配${restockSideAmount.value > 0 ? `${restockSideAmount.value}份` : '补满'}`)
  if (restockAutoFillEmpty.value)
    parts.push(`空槽自动上(主${restockMainSlotLimit.value}/配${restockSideSlotLimit.value})`)
  if (restockIntervalMinutes.value > 0)
    parts.push(`每 ${restockIntervalMinutes.value} 分钟`)
  if (restockWindowEnabled.value)
    parts.push(`${restockWindowStart.value}-${restockWindowEnd.value}`)
  return parts.join(' · ')
})

async function handleSaveRestockConfig() {
  if (!currentAccountId.value)
    return
  savingRestockConfig.value = true
  try {
    const res = await settingStore.saveSettings(String(currentAccountId.value), {
      ...settings.value,
      restaurantRestockConfig: {
        intervalMinutes: Math.max(0, Math.min(1440, Math.floor(Number(restockIntervalMinutes.value) || 0))),
        windowEnabled: restockWindowEnabled.value,
        windowStart: restockWindowStart.value || '08:00',
        windowEnd: restockWindowEnd.value || '23:00',
        minStockThreshold: Math.max(0, Math.min(9999, Math.floor(Number(restockMinStockThreshold.value) || 0))),
        mainRestockAmount: Math.max(0, Math.min(9999, Math.floor(Number(restockMainAmount.value) || 0))),
        sideRestockAmount: Math.max(0, Math.min(9999, Math.floor(Number(restockSideAmount.value) || 0))),
        autoFillEmptySlots: restockAutoFillEmpty.value,
        mainSlotLimit: Math.max(0, Math.min(10, Math.floor(Number(restockMainSlotLimit.value) || 0))),
        sideSlotLimit: Math.max(0, Math.min(10, Math.floor(Number(restockSideSlotLimit.value) || 0))),
      },
    })
    if (res.ok)
      toast.success('自动上菜与补菜策略已保存')
    else
      toast.error(res.error || '保存补菜设置失败')
  }
  finally {
    savingRestockConfig.value = false
  }
}

async function handlePreviewSmartDecor(payload: Record<string, any>) {
  if (!currentAccountId.value)
    return null
  return restaurantStore.callPost(currentAccountId.value, '/api/restaurant/build/action', {
    action: 'preview_smart_decor',
    ...payload,
  })
}

async function handleApplySmartDecor(payload: Record<string, any>) {
  if (!currentAccountId.value)
    return null
  const result = await restaurantStore.callPost(currentAccountId.value, '/api/restaurant/build/action', {
    action: 'apply_smart_decor',
    ...payload,
  })
  if (result) {
    if (result.applied) {
      toast.success(`升档布局已按「${result.templateName || '官方模板'}」应用生效`)
    }
    else {
      const errMsg = result.reason
        || (Array.isArray(result.buyErrors) && result.buyErrors.length ? `采购失败：${result.buyErrors[0]}` : '')
        || result.saveError
      if (errMsg)
        toast.error(errMsg)
    }
    await Promise.all([
      restaurantStore.fetchRestaurant(currentAccountId.value),
      restaurantStore.fetchSubPanel(currentAccountId.value, 'build'),
    ])
  }
  return result
}

async function handleSaveDecorConfig(config: {
  templateId: number
  maxCoinSpend: number
  reserveCoin: number
  buySkins: boolean
  buyFurnitures: boolean
}) {
  if (!currentAccountId.value)
    return false
  const res = await settingStore.saveSettings(String(currentAccountId.value), {
    ...settings.value,
    restaurantDecorConfig: config,
  })
  if (res.ok) {
    toast.success('餐厅升档模板与金币预算上限已保存')
    return true
  }
  toast.error(res.error || '保存餐厅升档配置失败')
  return false
}

async function handleSceneUpgradeFurniture(instanceId: number, name: string) {
  if (!currentAccountId.value || !instanceId)
    return
  openConfirm({
    title: '确认升级家具',
    message: `确定要升级「${name}」吗？升级将消耗美食金币或对应升级材料。`,
    confirmText: '确认升级',
    type: 'primary',
    action: async () => {
      if (!currentAccountId.value)
        return
      operatingKey.value = `scene-upgrade:${instanceId}`
      try {
        const result = await restaurantStore.callPost(currentAccountId.value, '/api/restaurant/build/action', {
          action: 'upgrade_furniture',
          instanceId,
        })
        if (result) {
          toast.success(`${name} 升级完成`)
          await restaurantStore.fetchRestaurant(currentAccountId.value)
        }
      }
      finally {
        operatingKey.value = ''
      }
    },
  })
}

async function runAction(
  section: RestaurantSubSection,
  endpoint: string,
  body: Record<string, any>,
  label: string,
  busyKey = '',
) {
  if (!currentAccountId.value)
    return
  operatingKey.value = busyKey || `${section}:${body.action || endpoint}`
  try {
    const refreshParams = section === 'bag' && selectedBagTabId.value > 0 ? { tabId: selectedBagTabId.value } : {}
    const res = await restaurantStore.runSubAction(currentAccountId.value, section, endpoint, body, refreshParams)
    if (!res) {
      toast.error(error.value || `${label}失败`)
      return
    }
    toast.success(`${label}已执行`)
  }
  finally {
    operatingKey.value = ''
  }
}

function dailyStatusText(entry?: { done: boolean, result: string }) {
  if (!entry)
    return '未检查'
  if (entry.done) {
    if (entry.result === 'ok')
      return '已领取'
    if (entry.result === 'already_claimed')
      return '今日已领'
    if (entry.result === 'unavailable')
      return '今日无项'
    return '已完成'
  }
  return entry.result === 'error' ? '待重试' : '待领取'
}

function formatRewards(items?: Array<{ id: number, count: number, name?: string }>) {
  if (!items || !items.length)
    return '无'
  return items.map(i => `${i.name || `#${i.id}`}×${i.count}`).join('、')
}

async function selectBagTab(tabId: number) {
  selectedBagTabId.value = tabId
  await loadTab('bag')
}

async function submitProfileAction(action: 'create' | 'rename' | 'set_character') {
  if (!currentAccountId.value)
    return
  const body: Record<string, any> = { action }
  if (action === 'create') {
    body.name = createName.value.trim()
    body.cuisineId = createCuisineId.value
    body.characterId = createCharacterId.value
  }
  else if (action === 'rename') {
    body.name = renameInput.value.trim()
  }
  else {
    body.characterId = characterInput.value
  }
  const res = await restaurantStore.callPost(currentAccountId.value, '/api/restaurant/profile/action', body)
  if (!res) {
    toast.error(error.value || '操作失败')
    return
  }
  toast.success(action === 'create' ? '餐厅开通成功' : (action === 'rename' ? '餐厅改名成功' : '主角形象已更新'))
  showProfileTools.value = false
  await restaurantStore.fetchRestaurant(currentAccountId.value)
}

async function previewDismiss(s: { employmentId: number, name: string }) {
  if (!currentAccountId.value)
    return
  const res = await restaurantStore.callPost(currentAccountId.value, '/api/restaurant/staff/action', {
    action: 'preview_dismiss',
    employmentId: s.employmentId,
  })
  if (!res) {
    toast.error(error.value || '获取解雇预览失败')
    return
  }
  dismissPreview.value = {
    employmentId: s.employmentId,
    name: s.name,
    refundCount: Number(res.refund?.count || 0),
    penaltyBp: Number(res.penaltyBp || 0),
  }
}

async function confirmDismiss() {
  if (!dismissPreview.value)
    return
  const target = dismissPreview.value
  dismissPreview.value = null
  await runAction('staff', '/api/restaurant/staff/action', { action: 'dismiss', employmentId: target.employmentId }, `解雇 ${target.name}`)
}

async function previewResign(emp: { employmentId: number, shopName: string, employerName: string }) {
  if (!currentAccountId.value)
    return
  const res = await restaurantStore.callPost(currentAccountId.value, '/api/restaurant/staff/action', {
    action: 'preview_resign',
    employmentId: emp.employmentId,
  })
  if (!res) {
    toast.error(error.value || '获取辞职预览失败')
    return
  }
  resignPreview.value = {
    employmentId: emp.employmentId,
    shopName: emp.shopName || emp.employerName || `#${emp.employmentId}`,
    lostWage: Number(res.lostWage || 0),
  }
}

async function confirmResign() {
  if (!resignPreview.value)
    return
  const target = resignPreview.value
  resignPreview.value = null
  await runAction('staff', '/api/restaurant/staff/action', { action: 'resign', employmentId: target.employmentId }, '辞去打工')
}

async function loadStudyCandidates(f: { gid: number, hostType?: number, name: string }) {
  if (!currentAccountId.value)
    return
  const hostType = f.hostType || 0
  const res = await restaurantStore.callPost(currentAccountId.value, '/api/restaurant/study/action', {
    action: 'candidates',
    hostGid: f.gid,
    hostType,
  })
  if (!res) {
    toast.error(error.value || '查询可学菜谱失败')
    return
  }
  studyCandidatesHost.value = { gid: f.gid, hostType, name: f.name, candidates: res.candidates || [] }
}

async function submitRenameLayout() {
  if (!renameLayoutId.value || !renameLayoutName.value.trim())
    return
  await runAction('build', '/api/restaurant/build/action', {
    action: 'rename_layout',
    layoutId: renameLayoutId.value,
    name: renameLayoutName.value.trim(),
  }, '重命名布局方案')
  renameLayoutId.value = 0
  renameLayoutName.value = ''
}

watch(currentAccountId, (id) => {
  restaurantStore.clearRestaurantData()
  activeTab.value = resolveTabFromQuery()
  selectedBagTabId.value = 0
  recipePage.value = 1
  dismissPreview.value = null
  resignPreview.value = null
  studyCandidatesHost.value = null
  if (id) {
    void restaurantStore.fetchRestaurant(id)
    void settingStore.fetchSettings(id)
    if (activeTab.value !== 'overview' && activeTab.value !== 'automation')
      void loadTab(activeTab.value)
  }
})

watch(() => route.query.tab, () => {
  const nextTab = resolveTabFromQuery()
  if (nextTab !== activeTab.value) {
    activeTab.value = nextTab
    void loadTab(nextTab)
  }
})

onMounted(() => {
  activeTab.value = resolveTabFromQuery()
  if (currentAccountId.value) {
    void restaurantStore.fetchRestaurant(currentAccountId.value)
    void settingStore.fetchSettings(currentAccountId.value)
    if (activeTab.value !== 'overview' && activeTab.value !== 'automation')
      void loadTab(activeTab.value)
  }
})
</script>

<template>
  <div class="page-stack">
    <!-- 顶部主卡片与子标签栏 -->
    <div class="ui-card">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <div class="section-icon">
            <div class="i-carbon-restaurant text-lg" />
          </div>
          <div>
            <h2 class="text-base text-[var(--theme-text)] font-semibold">
              {{ data?.profile?.name || '我的餐厅' }}
            </h2>
            <p class="text-xs text-[var(--text-secondary)]">
              {{ data?.label || '支持总览、菜谱、工作、装修、学艺、任务、商城与仓库管理' }}
            </p>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <div class="ui-subtle-panel mr-1 px-3 py-1.5">
            <BaseSwitch
              :model-value="isAutoOn('restaurant', true)"
              :disabled="togglingAutoKey === 'restaurant'"
              label="餐厅自动巡查"
              @update:model-value="v => toggleRestaurantAuto('restaurant', v)"
            />
          </div>
          <BaseButton
            size="sm"
            variant="secondary"
            @click="goToRestaurantActivities"
          >
            <span class="i-carbon-gift mr-1 text-[var(--theme-primary)]" />
            餐厅限时活动
          </BaseButton>
          <BaseButton
            v-if="data?.created"
            size="sm"
            variant="secondary"
            @click="showProfileTools = !showProfileTools; renameInput = data?.profile?.name || ''; characterInput = data?.profile?.characterId || 1"
          >
            改名/形象
          </BaseButton>
          <BaseButton size="sm" variant="secondary" :loading="loading || subLoading" @click="refreshCurrent">
            刷新
          </BaseButton>
          <BaseButton size="sm" variant="primary" :loading="isBusy('op:all')" :disabled="!data?.created" @click="runOp('all', '餐厅一键日常')">
            一键日常
          </BaseButton>
        </div>
      </div>

      <!-- 已开店：改店名 / 切主角形象 -->
      <div v-if="data?.created && showProfileTools" class="ui-subtle-panel mt-3.5 flex flex-wrap items-end gap-3 p-3 text-xs">
        <div class="w-44">
          <BaseInput
            v-model.trim="renameInput"
            size="sm"
            label="新店名（2-7字）"
            placeholder="输入 2-7 个字"
          />
          <p v-if="renameInput.length > 0 && renameInput.length < 2" class="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
            店名至少需要 2 个字
          </p>
        </div>
        <BaseButton size="sm" variant="secondary" :loading="operating" :disabled="renameInput.length < 2 || renameInput.length > 7" @click="submitProfileAction('rename')">
          修改店名
        </BaseButton>
        <div class="w-36">
          <BaseSelect
            v-model="characterInput"
            size="sm"
            label="主角形象"
            :options="characterSelectOptions"
          />
        </div>
        <BaseButton size="sm" variant="secondary" :loading="operating" @click="submitProfileAction('set_character')">
          切换形象
        </BaseButton>
      </div>

      <!-- 子标签页导航 -->
      <div v-if="data && data.created" class="mt-3.5 border-t border-[var(--surface-border)] pt-3">
        <div class="segmented segmented-accent inline-flex flex-wrap gap-1">
          <button
            v-for="tab in subTabs"
            :key="tab.key"
            type="button"
            class="segmented-btn"
            :class="{ 'is-active': activeTab === tab.key }"
            :aria-pressed="activeTab === tab.key"
            @click="switchTab(tab.key)"
          >
            {{ tab.label }}
          </button>
        </div>
      </div>

      <div v-if="error" role="alert" class="mt-3 flex flex-wrap items-center justify-between gap-2 border border-rose-300/70 rounded-xl bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-500/40 dark:text-rose-200">
        <span>{{ error }}</span>
        <BaseButton size="sm" variant="secondary" :loading="loading || subLoading" @click="refreshCurrent">
          重试
        </BaseButton>
      </div>

      <div v-else-if="!loading && data && !data.created" class="ui-subtle-panel mt-4 p-4 text-sm space-y-3">
        <div class="text-[var(--theme-text)]">
          {{ data.error || '当前账号尚未开通餐厅，可以直接在此创建开店或进入游戏内开通。' }}
        </div>
        <div class="flex flex-wrap items-end gap-3 text-xs">
          <div class="w-44">
            <BaseInput
              v-model.trim="createName"
              size="sm"
              label="餐厅名称（2-7字）"
              placeholder="输入 2-7 个字"
            />
            <p v-if="createName.length > 0 && createName.length < 2" class="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
              餐厅名称至少需要 2 个字
            </p>
          </div>
          <div class="w-32">
            <BaseSelect
              v-model="createCuisineId"
              size="sm"
              label="初始菜系"
              :options="cuisineSelectOptions"
            />
          </div>
          <div class="w-36">
            <BaseSelect
              v-model="createCharacterId"
              size="sm"
              label="主角形象"
              :options="characterSelectOptions"
            />
          </div>
          <BaseButton size="sm" variant="primary" :loading="operating" :disabled="createName.length < 2 || createName.length > 7" @click="submitProfileAction('create')">
            立即开店
          </BaseButton>
        </div>
      </div>
    </div>

    <!-- 1. 总览页 -->
    <template v-if="data && data.created && activeTab === 'overview'">
      <!-- 2.5D 官方原版贴图餐厅实时互动预览 -->
      <RestaurantScenePreview
        :data="data"
        :operating="operating"
        @clean="runOp('clean', '清理垃圾与道具')"
        @restock="runOp('restock', '一键补菜')"
        @evict="runOp('evict', '驱逐偷师')"
        @upgrade-furniture="handleSceneUpgradeFurniture"
        @open-tab="tab => switchTab(tab)"
      />

      <div class="ui-card space-y-4">
        <div class="kpi-grid grid grid-cols-2 gap-3 lg:grid-cols-5 sm:grid-cols-3">
          <div class="ui-subtle-panel p-3.5">
            <div class="text-xs text-[var(--muted-text)]">
              美食金币
            </div>
            <div class="mt-1 text-base text-[var(--theme-text)] font-bold tabular-nums">
              {{ typeof data.coin === 'number' ? data.coin.toLocaleString() : '—' }}
              <span class="block text-xs text-emerald-600 font-normal dark:text-emerald-400">
                +{{ (data.forecast?.coinPerHour || 0).toLocaleString() }} / 时
              </span>
            </div>
          </div>
          <div class="ui-subtle-panel p-3.5">
            <div class="text-xs text-[var(--muted-text)]">
              餐厅等级 / 菜系
            </div>
            <div class="mt-1 text-base text-[var(--theme-text)] font-semibold tabular-nums">
              Lv.{{ data.profile?.level || 0 }} · {{ data.cuisine?.name || '未选' }}
              <span v-if="data.profile?.progress" class="block text-xs text-[var(--muted-text)] font-normal">
                经验 {{ data.profile.progress.current.toLocaleString() }} / {{ data.profile.progress.max ? 'MAX' : data.profile.progress.needed.toLocaleString() }}
              </span>
            </div>
          </div>
          <div class="ui-subtle-panel p-3.5">
            <div class="text-xs text-[var(--muted-text)]">
              装扮等级 / 总分
            </div>
            <div class="mt-1 text-base text-[var(--theme-text)] font-semibold tabular-nums">
              Lv.{{ data.score?.decorLevel || 0 }} · {{ (data.score?.totalScore || 0).toLocaleString() }}
            </div>
          </div>
          <div class="ui-subtle-panel p-3.5">
            <div class="text-xs text-[var(--muted-text)]">
              预计收益（每小时）
            </div>
            <div class="mt-1 text-base text-[var(--theme-text)] font-semibold tabular-nums">
              {{ (data.forecast?.coinPerHour || 0).toLocaleString() }} 币 / {{ (data.forecast?.expPerHour || 0).toLocaleString() }} 经验
            </div>
          </div>
          <div class="ui-subtle-panel p-3.5">
            <div class="text-xs text-[var(--muted-text)]">
              总备菜库存
            </div>
            <div class="mt-1 text-base text-[var(--theme-text)] font-semibold tabular-nums">
              {{ data.dishSlots?.totalRemaining || 0 }} / {{ data.dishSlots?.totalCapacity || 0 }}
            </div>
          </div>
        </div>

        <!-- 自动化状态摘要条 + 精简手动快捷操作（详细开关集中在「自动开关」子页，大幅降噪） -->
        <div class="ui-subtle-panel flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="inline-flex h-2 w-2 rounded-full"
              :class="isAutoOn('restaurant', true) ? 'bg-emerald-500' : 'bg-amber-500'"
            />
            <span class="font-medium text-[var(--theme-text)]">
              {{ isAutoOn('restaurant', true) ? `后台自动巡查运行中（已开启 ${autoEnabledSummary.enabledCount}/${autoEnabledSummary.totalCount} 项策略）` : '餐厅总自动开关已关闭（当前全部仅手动执行）' }}
            </span>
          </div>
          <button
            type="button"
            class="text-xs text-[var(--accent-ink)] font-medium hover:underline"
            @click="switchTab('automation')"
          >
            管理全部自动开关与补菜策略 →
          </button>
        </div>

        <div class="flex flex-wrap gap-2">
          <BaseButton
            v-for="item in overviewActionItems"
            :key="item.op"
            size="sm"
            variant="secondary"
            :loading="isBusy(`op:${item.op}`)"
            :class="item.pending ? 'border-[var(--theme-primary)]/50 bg-[var(--accent-soft)] text-[var(--accent-ink)]' : ''"
            @click="runOp(item.op, item.opLabel)"
          >
            <span>{{ item.label }}</span>
            <span v-if="item.badge" class="ml-1 tabular-nums opacity-80">({{ item.badge }})</span>
          </BaseButton>
        </div>
      </div>

      <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div class="module-card">
          <div class="mb-3 flex items-center justify-between">
            <h3 class="text-sm text-[var(--theme-text)] font-semibold">
              菜品槽位库存
            </h3>
            <span class="text-xs text-[var(--muted-text)] tabular-nums">
              已掌握 {{ data.cuisine?.masteredCount || 0 }} · 研发中 {{ data.cuisine?.researchingCount || 0 }}
            </span>
          </div>
          <div v-if="!allSlots.length" class="text-xs text-[var(--muted-text)]">
            暂无菜品槽位信息
          </div>
          <div v-else class="space-y-2">
            <div
              v-for="slot in allSlots"
              :key="`${slot.slotType}-${slot.slotId}`"
              class="ui-subtle-panel flex items-center justify-between px-3 py-2 text-xs"
            >
              <div class="flex items-center gap-2">
                <img
                  v-if="slot.dishImage"
                  :src="slot.dishImage"
                  :alt="slot.dishName || '菜品'"
                  class="h-6 w-6 rounded-full object-contain"
                >
                <span class="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[var(--accent-ink)] font-medium">
                  {{ slot.slotTypeLabel }} #{{ slot.slotId }}
                </span>
                <span class="text-[var(--theme-text)]">
                  {{ !slot.unlocked ? '未解锁' : (slot.dishId > 0 ? (slot.dishName || `菜品 #${slot.dishId}`) : '未上架') }}
                </span>
              </div>
              <div class="flex items-center gap-2 tabular-nums">
                <span v-if="slot.soldOut" class="text-rose-600 font-medium dark:text-rose-400">已售罄</span>
                <span v-else-if="slot.lowStock" class="text-amber-700 font-medium dark:text-amber-300">低库存</span>
                <span class="text-[var(--text-secondary)]">{{ slot.remaining }} / {{ slot.capacity }}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="module-card">
          <div class="mb-3 flex items-center justify-between">
            <h3 class="text-sm text-[var(--theme-text)] font-semibold">
              在岗员工与来访学艺
            </h3>
            <span class="text-xs text-[var(--muted-text)] tabular-nums">
              员工 {{ data.staffs?.length || 0 }}/{{ data.maxStaffs || 0 }} · 访客 {{ data.learners?.length || 0 }}
            </span>
          </div>
          <div v-if="!(data.staffs && data.staffs.length)" class="text-xs text-[var(--muted-text)]">
            当前暂无在岗员工
          </div>
          <div v-else class="space-y-2">
            <div
              v-for="member in data.staffs"
              :key="`${member.staffId}-${member.employmentId}`"
              class="ui-subtle-panel flex items-center justify-between px-3 py-2 text-xs"
            >
              <span class="text-[var(--theme-text)] font-medium">{{ member.name }}</span>
              <span class="rounded bg-sky-500/14 px-1.5 py-0.5 text-sky-800 dark:text-sky-200">
                {{ member.jobLabel }}
              </span>
            </div>
          </div>
          <div v-if="data.learners && data.learners.length" class="mt-3 border-t border-[var(--surface-border)] pt-3">
            <div class="mb-1.5 text-xs text-[var(--muted-text)] font-medium">
              正在本店学艺的好友
            </div>
            <div class="space-y-1.5">
              <div
                v-for="learner in data.learners"
                :key="learner.dispatchId"
                class="flex items-center justify-between text-xs text-[var(--text-secondary)] tabular-nums"
              >
                <span>{{ learner.name }}（{{ learner.dishName || `菜品 #${learner.dishId}` }}）</span>
                <span>{{ Math.floor(learner.learnedSec / 60) }} / {{ Math.floor(learner.planStudySec / 60) }} 分钟</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 2. 餐厅自动开关独立子页（集中查看并控制餐厅全部自动化） -->
    <template v-else-if="data && data.created && activeTab === 'automation'">
      <div class="ui-card space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-sm text-[var(--theme-text)] font-semibold">
              餐厅自动化开关总览
            </h3>
            <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
              点击开关立即保存并同步；餐厅旗下的限时活动自动领奖开关也可在「活动中心 → 餐厅活动」中查看。
            </p>
          </div>
          <span v-if="togglingAutoKey" class="text-xs text-[var(--accent-ink)]">正在同步...</span>
        </div>

        <div>
          <div class="mb-2.5 text-xs text-[var(--muted-text)] font-semibold">
            总开关与零消耗日常经营
          </div>
          <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
            <BaseSwitch :model-value="isAutoOn('restaurant', true)" label="餐厅自动巡查（总开关）" @update:model-value="v => toggleRestaurantAuto('restaurant', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_orders', true)" label="自动订单结算" @update:model-value="v => toggleRestaurantAuto('restaurant_orders', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_clean', true)" label="自动清理垃圾与社交道具" @update:model-value="v => toggleRestaurantAuto('restaurant_clean', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_wage', true)" label="自动领打工薪水与雇佣奖励" @update:model-value="v => toggleRestaurantAuto('restaurant_wage', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_daily_benefit', true)" label="餐厅商城每日免费礼包" @update:model-value="v => toggleRestaurantAuto('restaurant_daily_benefit', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_share', true)" label="餐厅每日首次分享礼包" @update:model-value="v => toggleRestaurantAuto('restaurant_share', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_task', true)" label="自动领餐厅任务" @update:model-value="v => toggleRestaurantAuto('restaurant_task', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_trust_check', true)" label="自动处理信任抽检" @update:model-value="v => toggleRestaurantAuto('restaurant_trust_check', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_study_recall', true)" label="学艺学满自动召回" @update:model-value="v => toggleRestaurantAuto('restaurant_study_recall', v)" />
          </div>
        </div>

        <div class="border-t border-[var(--surface-border)] pt-4">
          <div class="mb-2.5 text-xs text-amber-700 font-semibold dark:text-amber-300">
            消耗餐厅币经营（默认关闭）
          </div>
          <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
            <BaseSwitch :model-value="isAutoOn('restaurant_restock', false)" label="自动一键补菜（花餐厅币）" @update:model-value="v => toggleRestaurantAuto('restaurant_restock', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_research', false)" label="自动菜谱研发（花餐厅币）" @update:model-value="v => toggleRestaurantAuto('restaurant_research', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_auto_decor', false)" label="金币足够时自动按模板升档重排" @update:model-value="v => toggleRestaurantAuto('restaurant_auto_decor', v)" />
          </div>

          <!-- 自动上菜与补菜策略控制 -->
          <div class="ui-subtle-panel mt-3.5 p-3.5 text-xs space-y-3.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-[var(--theme-text)] font-semibold">
                自动上菜与补菜策略（仅限制后台自动执行，手动点击「一键补菜」不受限）
              </span>
              <span class="text-[11px] text-[var(--muted-text)]">
                当前规则：{{ restockRuleSummary }}
              </span>
            </div>

            <!-- 补菜份数与阈值 -->
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <BaseInput
                v-model.number="restockMinStockThreshold"
                type="number"
                size="sm"
                label="低于多少份补菜（0 = 官方 25%）"
                :min="0"
                :max="9999"
                :step="10"
              />
              <BaseInput
                v-model.number="restockMainAmount"
                type="number"
                size="sm"
                label="主餐每次补菜份数（0 = 补满）"
                :min="0"
                :max="9999"
                :step="10"
              />
              <BaseInput
                v-model.number="restockSideAmount"
                type="number"
                size="sm"
                label="配餐每次补菜份数（0 = 补满）"
                :min="0"
                :max="9999"
                :step="10"
              />
            </div>

            <!-- 空槽位自动上菜（按最高等级优先） -->
            <div class="flex flex-wrap items-end gap-4 border-t border-[var(--surface-border)] pt-3">
              <div class="pb-1">
                <BaseSwitch
                  v-model="restockAutoFillEmpty"
                  label="空槽位自动上菜（按已掌握菜谱最高等级优先）"
                />
              </div>

              <template v-if="restockAutoFillEmpty">
                <div class="w-32">
                  <BaseInput
                    v-model.number="restockMainSlotLimit"
                    type="number"
                    size="sm"
                    label="主餐最多槽位数"
                    :min="0"
                    :max="10"
                    :step="1"
                  />
                </div>

                <div class="w-32">
                  <BaseInput
                    v-model.number="restockSideSlotLimit"
                    type="number"
                    size="sm"
                    label="配餐最多槽位数"
                    :min="0"
                    :max="10"
                    :step="1"
                  />
                </div>
              </template>
            </div>
            <div v-if="restockAutoFillEmpty" class="text-[11px] text-[var(--muted-text)]">
              例：有 3 个主餐槽位但只填 1，则只自动保持 1 个主餐有菜（挑解锁等级最高的未上架菜品），其余空槽留空；不会自动回收已有菜槽。
            </div>

            <!-- 巡查间隔与北京时间时段 -->
            <div class="flex flex-wrap items-end gap-3 border-t border-[var(--surface-border)] pt-3">
              <div class="w-48">
                <BaseInput
                  v-model.number="restockIntervalMinutes"
                  type="number"
                  size="sm"
                  label="巡查补菜间隔（分钟，0=实时）"
                  :min="0"
                  :max="1440"
                  :step="5"
                />
              </div>

              <div class="pb-1">
                <BaseSwitch
                  v-model="restockWindowEnabled"
                  label="限定补菜时段（北京时间）"
                />
              </div>

              <div v-if="restockWindowEnabled" class="flex items-end gap-2">
                <div class="w-28">
                  <BaseInput
                    v-model="restockWindowStart"
                    type="time"
                    size="sm"
                    label="开始时间"
                  />
                </div>
                <span class="pb-2 text-[var(--muted-text)]">至</span>
                <div class="w-28">
                  <BaseInput
                    v-model="restockWindowEnd"
                    type="time"
                    size="sm"
                    label="结束时间"
                  />
                </div>
              </div>

              <div class="ml-auto flex items-center gap-2">
                <span v-if="restockDirty" class="text-[11px] text-amber-700 font-medium dark:text-amber-300">
                  有未保存修改
                </span>
                <BaseButton
                  size="sm"
                  variant="primary"
                  :loading="savingRestockConfig"
                  @click="handleSaveRestockConfig"
                >
                  保存上菜与补菜策略
                </BaseButton>
              </div>
            </div>
          </div>
        </div>

        <div class="border-t border-[var(--surface-border)] pt-4">
          <div class="mb-2.5 text-xs text-[var(--muted-text)] font-semibold">
            好友餐厅互动与偷师管理
          </div>
          <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
            <BaseSwitch :model-value="isAutoOn('restaurant_evict_learner', false)" label="保护期后驱逐偷师收学费" @update:model-value="v => toggleRestaurantAuto('restaurant_evict_learner', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_friend_clean', false)" label="帮好友清理餐厅垃圾" @update:model-value="v => toggleRestaurantAuto('restaurant_friend_clean', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_friend_mooch', false)" label="去好友餐厅蹭饭" @update:model-value="v => toggleRestaurantAuto('restaurant_friend_mooch', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_study_dispatch', false)" label="自动派驻好友餐厅学艺" @update:model-value="v => toggleRestaurantAuto('restaurant_study_dispatch', v)" />
          </div>
        </div>

        <div class="border-t border-[var(--surface-border)] pt-4">
          <div class="mb-2.5 flex items-center justify-between">
            <span class="text-xs text-[var(--muted-text)] font-semibold">餐厅活动自动领奖</span>
            <button type="button" class="text-xs text-[var(--accent-ink)] hover:underline" @click="goToRestaurantActivities">
              前往活动中心查看餐厅活动详情 →
            </button>
          </div>
          <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
            <BaseSwitch :model-value="isAutoOn('restaurant_activity_signin', true)" label="自动开业大吉七日签到" @update:model-value="v => toggleRestaurantAuto('restaurant_activity_signin', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_activity_boom_plan', true)" label="自动领爆单计划免费奖励" @update:model-value="v => toggleRestaurantAuto('restaurant_activity_boom_plan', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_activity_reunion', true)" label="自动领餐厅相聚福利" @update:model-value="v => toggleRestaurantAuto('restaurant_activity_reunion', v)" />
          </div>
        </div>
      </div>
    </template>

    <!-- 3. 任务系统页（成长 / 每日 / 活跃度宝箱） -->
    <template v-else-if="data && data.created && activeTab === 'tasks'">
      <div class="page-stack">
        <div class="ui-card">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-sm text-[var(--theme-text)] font-semibold">
                餐厅任务与活跃宝箱
              </h3>
              <p class="text-xs text-[var(--text-secondary)] tabular-nums">
                共 {{ tasksDetail?.total || 0 }} 项任务 · 可领任务 {{ tasksDetail?.taskClaimableCount || 0 }} · 可领宝箱 {{ tasksDetail?.activeClaimableCount || 0 }}
              </p>
            </div>
            <BaseButton
              size="sm"
              variant="primary"
              :loading="isBusy('tasks:claim_all')"
              :disabled="!(tasksDetail?.claimableCount)"
              @click="runAction('tasks', '/api/restaurant/tasks/claim', { action: 'claim_all' }, '一键领取餐厅任务与活跃宝箱', 'tasks:claim_all')"
            >
              一键全领
            </BaseButton>
          </div>

          <div v-if="tasksDetail?.actives?.length" class="mt-3.5 space-y-2.5 border-t border-[var(--surface-border)] pt-3.5">
            <div v-for="act in tasksDetail.actives" :key="act.type" class="space-y-1.5">
              <div class="text-xs text-[var(--text-secondary)] font-medium tabular-nums">
                {{ act.typeLabel }}：当前 {{ act.progress }}
              </div>
              <div class="flex flex-wrap gap-2">
                <div
                  v-for="rew in act.rewards"
                  :key="rew.pointId"
                  class="ui-subtle-panel flex items-center gap-2 px-2.5 py-1.5 text-xs"
                >
                  <span class="text-[var(--theme-text)]">{{ rew.needProgress }}点：{{ formatRewards(rew.items) }}</span>
                  <BaseButton
                    v-if="rew.claimable"
                    size="sm"
                    variant="secondary"
                    :loading="isBusy(`tasks:active:${act.type}:${rew.pointId}`)"
                    @click="runAction('tasks', '/api/restaurant/tasks/claim', { action: 'claim_active', type: act.type, pointId: rew.pointId }, '领取活跃宝箱', `tasks:active:${act.type}:${rew.pointId}`)"
                  >
                    领取
                  </BaseButton>
                  <span v-else class="text-[var(--muted-text)]">{{ rew.claimed ? '已领' : '未达' }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div class="module-card">
            <h4 class="mb-3 text-sm text-[var(--theme-text)] font-semibold">
              每日任务 ({{ tasksDetail?.dailyTasks?.length || 0 }})
            </h4>
            <div class="space-y-2">
              <div
                v-for="task in (tasksDetail?.dailyTasks || [])"
                :key="task.id"
                class="ui-subtle-panel flex items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div>
                  <div class="text-[var(--theme-text)]">{{ task.desc }}</div>
                  <div class="text-[var(--text-secondary)] tabular-nums">
                    进度 {{ task.progress }}/{{ task.total }} · {{ formatRewards(task.rewards) }}
                  </div>
                </div>
                <BaseButton
                  v-if="task.canClaim"
                  size="sm"
                  variant="primary"
                  :loading="isBusy(`tasks:claim:${task.id}`)"
                  @click="runAction('tasks', '/api/restaurant/tasks/claim', { action: 'claim_task', taskId: task.id }, '领取每日任务', `tasks:claim:${task.id}`)"
                >
                  领取
                </BaseButton>
                <span v-else class="text-[var(--muted-text)]">{{ task.claimed ? '已领' : '进行中' }}</span>
              </div>
              <div v-if="!(tasksDetail?.dailyTasks?.length)" class="text-xs text-[var(--muted-text)]">
                暂无每日任务
              </div>
            </div>
          </div>

          <div class="module-card">
            <h4 class="mb-3 text-sm text-[var(--theme-text)] font-semibold">
              成长任务 ({{ tasksDetail?.growthTasks?.length || 0 }})
            </h4>
            <div class="space-y-2">
              <div
                v-for="task in (tasksDetail?.growthTasks || [])"
                :key="task.id"
                class="ui-subtle-panel flex items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div>
                  <div class="text-[var(--theme-text)]">{{ task.desc }}</div>
                  <div class="text-[var(--text-secondary)] tabular-nums">
                    进度 {{ task.progress }}/{{ task.total }} · {{ formatRewards(task.rewards) }}
                  </div>
                </div>
                <BaseButton
                  v-if="task.canClaim"
                  size="sm"
                  variant="primary"
                  :loading="isBusy(`tasks:claim:${task.id}`)"
                  @click="runAction('tasks', '/api/restaurant/tasks/claim', { action: 'claim_task', taskId: task.id }, '领取成长任务', `tasks:claim:${task.id}`)"
                >
                  领取
                </BaseButton>
                <span v-else class="text-[var(--muted-text)]">{{ task.claimed ? '已领' : '进行中' }}</span>
              </div>
              <div v-if="!(tasksDetail?.growthTasks?.length)" class="text-xs text-[var(--muted-text)]">
                暂无成长任务
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 4. 菜谱系统页 -->
    <template v-else-if="data && data.created && activeTab === 'recipes'">
      <div class="page-stack">
        <div class="ui-card space-y-3.5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 class="text-sm text-[var(--theme-text)] font-semibold">
                当前菜系：{{ recipes?.cuisineName || '未选' }}
              </h3>
              <p class="text-xs text-[var(--text-secondary)] tabular-nums">
                已掌握 {{ recipes?.summary?.mastered || 0 }} / 可研发 {{ recipes?.summary?.researchable || 0 }} / 研发中 {{ recipes?.summary?.researching || 0 }} / 锁定 {{ recipes?.summary?.locked || 0 }}
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <BaseButton
                size="sm"
                variant="secondary"
                :loading="isBusy('recipes:restock')"
                @click="runAction('recipes', '/api/restaurant/recipes/action', { action: 'restock' }, '一键补菜', 'recipes:restock')"
              >
                一键补菜
              </BaseButton>
              <div class="w-32">
                <BaseSelect
                  size="sm"
                  :model-value="recipes?.cuisineId || 0"
                  placeholder="切换菜系"
                  :options="availableCuisineSelectOptions"
                  @change="val => runAction('recipes', '/api/restaurant/recipes/action', { action: 'select_cuisine', cuisineId: Number(val) }, '切换菜系', 'recipes:cuisine')"
                />
              </div>
            </div>
          </div>

          <!-- 自动上菜与补菜策略精简摘要（统一在「自动开关」页编辑，避免重复表单） -->
          <div class="ui-subtle-panel flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
            <div class="flex flex-wrap items-center gap-2.5">
              <BaseSwitch
                :model-value="isAutoOn('restaurant_restock', false)"
                label="自动补菜"
                @update:model-value="v => toggleRestaurantAuto('restaurant_restock', v)"
              />
              <span class="text-[var(--text-secondary)]">当前策略：{{ restockRuleSummary }}</span>
            </div>
            <button
              type="button"
              class="text-xs text-[var(--accent-ink)] font-medium hover:underline"
              @click="switchTab('automation')"
            >
              调整上菜与补菜策略 →
            </button>
          </div>

          <!-- 菜槽换菜 / 回收 -->
          <div v-if="recipeAllSlots.length" class="flex flex-wrap items-center gap-2 border-t border-[var(--surface-border)] pt-3 text-xs">
            <span class="text-[var(--muted-text)]">换菜上架：</span>
            <div class="w-52">
              <BaseSelect
                v-model="selectedReplaceSlotId"
                size="sm"
                :options="replaceSlotSelectOptions"
              />
            </div>
            <div class="w-64">
              <BaseSelect
                v-model="selectedReplaceDishId"
                size="sm"
                :options="masteredDishSelectOptions"
                :searchable="true"
                search-placeholder="搜索已掌握菜品..."
              />
            </div>
            <BaseButton
              size="sm"
              variant="secondary"
              :loading="isBusy('recipes:replace')"
              :disabled="!selectedReplaceSlotId || !selectedReplaceDishId"
              @click="runAction('recipes', '/api/restaurant/recipes/action', { action: 'replace', slotId: selectedReplaceSlotId, dishId: selectedReplaceDishId }, '菜槽换菜', 'recipes:replace')"
            >
              确认换菜
            </BaseButton>
          </div>

          <!-- 当前菜槽回收 -->
          <div v-if="recipeAllSlots.some(s => s.unlocked && s.dishId > 0 && s.remaining > 0)" class="grid grid-cols-1 gap-2 border-t border-[var(--surface-border)] pt-3 sm:grid-cols-2">
            <div
              v-for="slot in recipeAllSlots.filter(s => s.unlocked && s.dishId > 0 && s.remaining > 0)"
              :key="`rec-${slot.slotType}-${slot.slotId}`"
              class="ui-subtle-panel flex items-center justify-between px-3 py-2 text-xs"
            >
              <span class="text-[var(--theme-text)]">{{ slot.slotTypeLabel }} #{{ slot.slotId }} · {{ slot.dishName || `菜品 #${slot.dishId}` }}（库存 {{ slot.remaining }}）</span>
              <BaseButton
                size="sm"
                variant="secondary"
                :loading="isBusy(`recipes:recycle:${slot.slotId}`)"
                @click="openConfirm({
                  title: '确认回收菜品库存',
                  message: `确定回收「${slot.dishName || `菜品 #${slot.dishId}`}」的全部剩余库存（${slot.remaining} 份）吗？回收后该槽位将清空。`,
                  confirmText: '确认回收',
                  type: 'danger',
                  action: () => runAction('recipes', '/api/restaurant/recipes/action', { action: 'recycle', slotId: slot.slotId, dishId: slot.dishId, count: slot.remaining }, `回收 ${slot.dishName || `#${slot.dishId}`}`, `recipes:recycle:${slot.slotId}`),
                })"
              >
                回收全部
              </BaseButton>
            </div>
          </div>
        </div>

        <div class="module-card space-y-3.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h4 class="text-sm text-[var(--theme-text)] font-semibold tabular-nums">
              菜谱列表 ({{ filteredRecipes.length }}<template v-if="hasActiveRecipeFilter"> / {{ sortedRecipes.length }}</template>)
            </h4>
            <span class="text-xs text-[var(--muted-text)] tabular-nums">
              已按解锁等级倒序 · {{ recipePageRangeText }}
            </span>
          </div>

          <!-- 菜谱查询栏：名称 / 菜系 / 主配餐 -->
          <div class="ui-subtle-panel flex flex-wrap items-center gap-2.5 p-3">
            <div class="min-w-44 flex-1 sm:max-w-60">
              <BaseInput
                v-model="recipeSearch"
                size="sm"
                placeholder="按菜品名称搜索..."
                clearable
              />
            </div>
            <div class="w-32">
              <BaseSelect
                v-model="recipeCuisineFilter"
                size="sm"
                :options="recipeCuisineFilterOptions"
                :searchable="false"
                :page-size="0"
              />
            </div>
            <div class="w-28">
              <BaseSelect
                v-model="recipeTypeFilter"
                size="sm"
                :options="recipeTypeFilterOptions"
                :searchable="false"
                :page-size="0"
              />
            </div>
            <div class="w-28">
              <BaseSelect
                v-model="recipePageSize"
                size="sm"
                :options="recipePageSizeOptions"
                :searchable="false"
                :page-size="0"
              />
            </div>
            <BaseButton
              v-if="hasActiveRecipeFilter"
              size="sm"
              variant="secondary"
              @click="resetRecipeFilters"
            >
              清空筛选
            </BaseButton>
          </div>

          <div v-if="!pagedRecipes.length" class="ui-subtle-panel flex flex-col items-center justify-center gap-2 py-8 text-center text-xs text-[var(--muted-text)]">
            <span>{{ hasActiveRecipeFilter ? '没有符合筛选条件的菜谱' : '暂无菜谱数据' }}</span>
            <BaseButton v-if="hasActiveRecipeFilter" size="sm" variant="secondary" @click="resetRecipeFilters">
              重置查询条件
            </BaseButton>
          </div>

          <div v-else class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div
              v-for="r in pagedRecipes"
              :key="r.dishId"
              class="ui-subtle-panel flex items-center justify-between gap-2 px-3 py-2 text-xs"
            >
              <div>
                <div class="flex flex-wrap items-center gap-1 font-medium text-[var(--theme-text)]">
                  <span>{{ r.dishName || `菜品 #${r.dishId}` }}</span>
                  <span v-if="r.dishType" class="rounded bg-[var(--glass)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">{{ r.dishType }}</span>
                  <span class="rounded bg-[var(--glass)] px-1.5 py-0.5 text-[11px] text-[var(--muted-text)]">{{ getRecipeCuisineLabel(r.cuisineId) }}</span>
                  <span>·</span>
                  <span class="text-[var(--accent-ink)]">{{ r.stateLabel }}</span>
                </div>
                <div class="mt-0.5 text-[var(--text-secondary)] tabular-nums">
                  熟练度 {{ r.proficiency }}
                  <span v-if="r.cond"> · {{ r.cond }}</span>
                  <span v-if="r.ingredientCount"> · 需试配{{ r.ingredientCount }}种食材</span>
                  <span v-if="r.research"> · 剩余 {{ Math.ceil(r.research.remainingMs / 60000) }} 分钟</span>
                </div>
                <div v-if="r.trial?.ingredients?.length" class="mt-0.5 text-[11px] text-emerald-600 dark:text-emerald-300">
                  已知配方：{{ r.trial.ingredients.map(i => i.name).join(' + ') }}
                </div>
              </div>
              <div class="flex shrink-0 gap-1.5">
                <BaseButton
                  v-if="r.state === 1"
                  size="sm"
                  variant="secondary"
                  :loading="isBusy(`recipes:research:${r.dishId}`)"
                  @click="runAction('recipes', '/api/restaurant/recipes/action', { action: 'research', dishId: r.dishId, knownIngredientIds: r.trial?.ingredientIds || [] }, `试配并研发 ${r.dishName || `#${r.dishId}`}`, `recipes:research:${r.dishId}`)"
                >
                  {{ r.ingredientCount ? '试配研发' : '研发' }}
                </BaseButton>
                <BaseButton
                  v-if="r.state === 4"
                  size="sm"
                  variant="secondary"
                  :loading="isBusy(`recipes:speed:${r.dishId}`)"
                  @click="runAction('recipes', '/api/restaurant/recipes/action', { action: 'speed_up', dishId: r.dishId, count: 1 }, `加速研发 ${r.dishName || `#${r.dishId}`}`, `recipes:speed:${r.dishId}`)"
                >
                  加速×1
                </BaseButton>
                <BaseButton
                  v-if="r.trial?.canReveal"
                  size="sm"
                  variant="secondary"
                  :loading="isBusy(`recipes:reveal:${r.dishId}`)"
                  @click="runAction('recipes', '/api/restaurant/recipes/action', { action: 'reveal', dishId: r.dishId }, `揭示配方 ${r.dishName || `#${r.dishId}`}`, `recipes:reveal:${r.dishId}`)"
                >
                  揭示配方
                </BaseButton>
              </div>
            </div>
          </div>

          <!-- 分页控件 -->
          <div v-if="recipeTotalPages > 1" class="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--surface-border)] pt-3 text-xs">
            <span class="text-[var(--muted-text)] tabular-nums">
              {{ recipePageRangeText }} · 第 {{ recipePage }} / {{ recipeTotalPages }} 页
            </span>
            <div class="flex items-center gap-1.5">
              <BaseButton
                size="sm"
                variant="secondary"
                :disabled="recipePage <= 1"
                @click="goRecipePage(1)"
              >
                首页
              </BaseButton>
              <BaseButton
                size="sm"
                variant="secondary"
                :disabled="recipePage <= 1"
                @click="goRecipePage(recipePage - 1)"
              >
                上一页
              </BaseButton>
              <BaseButton
                size="sm"
                variant="secondary"
                :disabled="recipePage >= recipeTotalPages"
                @click="goRecipePage(recipePage + 1)"
              >
                下一页
              </BaseButton>
              <BaseButton
                size="sm"
                variant="secondary"
                :disabled="recipePage >= recipeTotalPages"
                @click="goRecipePage(recipeTotalPages)"
              >
                末页
              </BaseButton>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 5. 工作与雇佣页 -->
    <template v-else-if="data && data.created && activeTab === 'staff'">
      <div class="page-stack">
        <div class="ui-card">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-sm text-[var(--theme-text)] font-semibold">
                在岗员工 ({{ staff?.staffs?.length || 0 }}/{{ staff?.maxStaffs || 0 }})
              </h3>
              <p class="text-xs text-[var(--text-secondary)] tabular-nums">
                <span v-for="q in (staff?.quotas || [])" :key="q.job" class="mr-3">
                  {{ q.jobLabel }} {{ q.count }}/{{ q.max }}
                </span>
              </p>
            </div>
            <div class="flex gap-2">
              <BaseButton
                size="sm"
                variant="secondary"
                :loading="isBusy('staff:wage')"
                @click="runAction('staff', '/api/restaurant/staff/action', { action: 'claim_wage' }, '领取打工薪水', 'staff:wage')"
              >
                领薪 ({{ staff?.unclaimedWageIds?.length || 0 }})
              </BaseButton>
              <BaseButton
                size="sm"
                variant="secondary"
                :loading="isBusy('staff:reward')"
                @click="runAction('staff', '/api/restaurant/staff/action', { action: 'claim_reward' }, '领取雇佣奖励', 'staff:reward')"
              >
                领雇佣奖 ({{ staff?.unclaimedRewardIds?.length || 0 }})
              </BaseButton>
            </div>
          </div>

          <div v-if="staff?.activeBuffs?.length" class="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[var(--surface-border)] pt-2.5 text-xs">
            <span class="text-[var(--muted-text)]">当前生效员工词条：</span>
            <span
              v-for="(b, idx) in staff.activeBuffs"
              :key="`ab-${idx}-${b.cfgId}-${b.type}`"
              class="rounded-md border px-2 py-0.5 text-[11px] font-medium"
              :class="staffBuffBadgeClass(b.grade)"
            >
              {{ formatStaffBuffText(b) }}
            </span>
          </div>

          <div v-if="staff?.staffs?.length" class="mt-3.5 space-y-2">
            <div
              v-for="s in staff.staffs"
              :key="s.employmentId"
              class="ui-subtle-panel flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
            >
              <div class="min-w-0 space-y-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="font-medium text-[var(--theme-text)]">{{ s.name }}</span>
                  <span class="rounded bg-sky-500/14 px-1.5 py-0.5 text-sky-800 dark:text-sky-200">{{ s.jobLabel }}</span>
                </div>
                <div v-if="s.buffs?.length" class="flex flex-wrap gap-1">
                  <span
                    v-for="(b, idx) in s.buffs"
                    :key="`sb-${s.employmentId}-${idx}-${b.cfgId}`"
                    class="rounded border px-1.5 py-0.5 text-[11px] font-medium"
                    :class="staffBuffBadgeClass(b.grade)"
                  >
                    {{ formatStaffBuffText(b) }}
                  </span>
                </div>
              </div>
              <div class="flex items-center gap-1.5">
                <div v-if="s.canChangeJob" class="w-24">
                  <BaseSelect
                    size="sm"
                    :model-value="s.job"
                    :options="jobSelectOptions"
                    @change="val => runAction('staff', '/api/restaurant/staff/action', { action: 'change_job', employmentId: s.employmentId, job: Number(val) }, `调整 ${s.name} 岗位`, `staff:job:${s.employmentId}`)"
                  />
                </div>
                <BaseButton
                  size="sm"
                  variant="secondary"
                  :loading="isBusy(`staff:trust:${s.employmentId}`)"
                  @click="runAction('staff', '/api/restaurant/staff/action', { action: 'trust_check_start', employmentId: s.employmentId, option: 1 }, `对 ${s.name} 发起抽检`, `staff:trust:${s.employmentId}`)"
                >
                  发起抽检
                </BaseButton>
                <BaseButton
                  size="sm"
                  variant="secondary"
                  :loading="isBusy(`staff:dismiss:${s.employmentId}`)"
                  @click="previewDismiss(s)"
                >
                  解雇
                </BaseButton>
              </div>
            </div>
          </div>
          <div v-else class="mt-3 text-xs text-[var(--muted-text)]">
            当前无在岗员工
          </div>
          <!-- 解雇预览二次确认条 -->
          <div v-if="dismissPreview" class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300/70 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-500/40 dark:text-rose-200">
            <span>确认解雇 <strong>{{ dismissPreview.name }}</strong>？预计退还美食金币 {{ dismissPreview.refundCount }}（违约比例 {{ (dismissPreview.penaltyBp / 100).toFixed(0) }}%）</span>
            <div class="flex gap-1.5">
              <BaseButton size="sm" variant="danger" :loading="operating" @click="confirmDismiss">确认解雇</BaseButton>
              <BaseButton size="sm" variant="secondary" @click="dismissPreview = null">取消</BaseButton>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <!-- 我的打工 -->
          <div class="module-card">
            <h4 class="mb-3 text-sm text-[var(--theme-text)] font-semibold">
              我的打工中 ({{ staff?.activeEmployments?.length || 0 }})
            </h4>
            <div v-if="staff?.activeEmployments?.length" class="space-y-2">
              <div
                v-for="emp in staff.activeEmployments"
                :key="emp.employmentId"
                class="ui-subtle-panel flex items-center justify-between px-3 py-2 text-xs"
              >
                <div>
                  <div class="font-medium text-[var(--theme-text)]">{{ emp.shopName || emp.employerName }} · {{ emp.jobLabel }}</div>
                  <div class="text-[var(--text-secondary)] tabular-nums">预计薪水 {{ emp.expectWage }}</div>
                </div>
                <BaseButton
                  size="sm"
                  variant="secondary"
                  :loading="operating"
                  @click="previewResign(emp)"
                >
                  辞职
                </BaseButton>
              </div>
            </div>
            <div v-else class="text-xs text-[var(--muted-text)]">
              当前未在好友餐厅打工
            </div>
            <!-- 辞职预览二次确认条 -->
            <div v-if="resignPreview" class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300/70 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-500/40 dark:text-rose-200">
              <span>确认辞去「{{ resignPreview.shopName }}」打工？预计损失薪水 {{ resignPreview.lostWage }}</span>
              <div class="flex gap-1.5">
                <BaseButton size="sm" variant="danger" :loading="operating" @click="confirmResign">确认辞职</BaseButton>
                <BaseButton size="sm" variant="secondary" @click="resignPreview = null">取消</BaseButton>
              </div>
            </div>
          </div>

          <!-- 候选员工招募 -->
          <div class="module-card">
            <div class="mb-3 flex items-center justify-between gap-2">
              <h4 class="text-sm text-[var(--theme-text)] font-semibold">
                可雇佣候选人 ({{ staff?.candidates?.length || 0 }})
              </h4>
              <div class="w-32">
                <BaseSelect
                  v-model="selectedHireJob"
                  size="sm"
                  :options="hireJobSelectOptions"
                />
              </div>
            </div>
            <div class="max-h-96 space-y-2 overflow-y-auto pr-1">
              <div
                v-for="c in (staff?.candidates || [])"
                :key="`${c.source}-${c.gid}-${c.cfgId}`"
                class="ui-subtle-panel flex items-start justify-between gap-2 px-3 py-2.5 text-xs"
              >
                <div class="min-w-0 space-y-1">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="font-medium text-[var(--theme-text)]">{{ c.name }}</span>
                    <span class="rounded bg-[var(--glass)] px-1.5 py-0.5 text-[10px] text-[var(--muted-text)]">
                      {{ c.source === 1 ? 'NPC' : '好友' }}
                    </span>
                    <span v-if="c.shopLevel > 0" class="text-[11px] text-[var(--muted-text)] tabular-nums">
                      Lv.{{ c.shopLevel }}
                    </span>
                  </div>
                  <div v-if="c.buffs?.length" class="flex flex-wrap gap-1">
                    <span
                      v-for="(b, idx) in c.buffs"
                      :key="`cb-${c.gid}-${c.cfgId}-${idx}-${b.cfgId}`"
                      class="rounded border px-1.5 py-0.5 text-[11px] font-medium"
                      :class="staffBuffBadgeClass(b.grade)"
                    >
                      {{ formatStaffBuffText(b) }}
                    </span>
                  </div>
                  <div v-else class="text-[11px] text-[var(--muted-text)]">
                    无特殊词条
                  </div>
                  <div class="text-[var(--text-secondary)]">
                    {{ c.state === 1 ? '空闲可雇' : (c.state === 2 ? '工作中' : '冷却中') }}
                    <span v-if="c.hireCosts?.[0]"> · {{ c.hireCosts[0].tierName || `${Math.round(c.hireCosts[0].hireSec / 3600)}小时` }} · 起薪 {{ c.hireCosts[0].wage }}</span>
                  </div>
                </div>
                <BaseButton
                  size="sm"
                  variant="secondary"
                  class="shrink-0"
                  :loading="isBusy(`staff:hire:${c.gid}:${c.cfgId}`)"
                  :disabled="c.state !== 1"
                  @click="runAction('staff', '/api/restaurant/staff/action', {
                    action: 'hire',
                    source: c.source,
                    targetId: c.gid,
                    tierId: c.hireCosts?.[0]?.tierId || 1,
                    job: selectedHireJob,
                    cfgId: c.cfgId,
                  }, `雇佣 ${c.name}`, `staff:hire:${c.gid}:${c.cfgId}`)"
                >
                  雇佣
                </BaseButton>
              </div>
              <div v-if="!(staff?.candidates?.length)" class="text-xs text-[var(--muted-text)]">
                暂无候选员工
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 6. 装修与布局页 -->
    <template v-else-if="data && data.created && activeTab === 'build'">
      <div class="page-stack">
        <RestaurantSmartDecorCard
          :panel-data="data"
          :build-data="build"
          :decor-config="currentDecorConfig"
          :auto-decor-enabled="isAutoOn('restaurant_auto_decor', false)"
          :operating="operating"
          :on-preview="handlePreviewSmartDecor"
          :on-apply="handleApplySmartDecor"
          :on-save-config="handleSaveDecorConfig"
          :on-toggle-auto="v => toggleRestaurantAuto('restaurant_auto_decor', v)"
        />

        <div class="ui-card">
          <div class="kpi-grid grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div class="ui-subtle-panel p-3">
              <div class="text-xs text-[var(--muted-text)]">装扮等级 / 总分</div>
              <div class="mt-1 text-base font-semibold text-[var(--theme-text)] tabular-nums">
                Lv.{{ build?.score?.decorLevel || 0 }} · {{ (build?.score?.totalScore || 0).toLocaleString() }}
              </div>
            </div>
            <div class="ui-subtle-panel p-3">
              <div class="text-xs text-[var(--muted-text)]">家具分 / 扩建分 / 皮肤分</div>
              <div class="mt-1 text-sm font-semibold text-[var(--theme-text)] tabular-nums">
                {{ build?.score?.furnitureScore || 0 }} / {{ build?.score?.expansionScore || 0 }} / {{ build?.score?.skinScore || 0 }}
              </div>
            </div>
            <div class="ui-subtle-panel p-3">
              <div class="text-xs text-[var(--muted-text)]">当前餐厅面积</div>
              <div class="mt-1 text-base font-semibold text-[var(--theme-text)] tabular-nums">
                {{ Math.max(12, ((build?.expansion?.x || 14) >= 14 ? (build?.expansion?.x || 14) - 2 : 12 + (build?.expansion?.x || 0))) }} × {{ Math.max(12, ((build?.expansion?.y || 14) >= 14 ? (build?.expansion?.y || 14) - 2 : 12 + (build?.expansion?.y || 0))) }} 格（扩建 {{ build?.expansion?.count || 0 }} 次）
              </div>
            </div>
            <div class="ui-subtle-panel p-3">
              <div class="text-xs text-[var(--muted-text)]">已摆放 / 库存家具</div>
              <div class="mt-1 text-base font-semibold text-[var(--theme-text)] tabular-nums">
                {{ build?.placedFurnitures?.length || 0 }} / {{ build?.inventoryFurnitures?.length || 0 }}
              </div>
            </div>
          </div>

          <!-- 布局方案切换、重命名、购买与餐厅扩建 -->
          <div class="mt-3.5 space-y-3 border-t border-[var(--surface-border)] pt-3.5 text-xs">
            <div v-if="build?.layouts?.length" class="flex flex-wrap items-center gap-2">
              <span class="text-[var(--muted-text)]">布局方案：</span>
              <BaseButton
                v-for="ly in build.layouts"
                :key="ly.layoutId"
                size="sm"
                :variant="ly.active ? 'primary' : 'secondary'"
                :loading="isBusy(`build:switch:${ly.layoutId}`)"
                :disabled="ly.active"
                @click="runAction('build', '/api/restaurant/build/action', { action: 'switch_layout', layoutId: ly.layoutId }, `切换至 ${ly.name}`, `build:switch:${ly.layoutId}`)"
              >
                {{ ly.name }}{{ ly.active ? ' (当前)' : '' }}
              </BaseButton>
              <div class="ml-2 w-36">
                <BaseSelect
                  v-model="renameLayoutId"
                  size="sm"
                  :options="renameLayoutSelectOptions"
                />
              </div>
              <div v-if="renameLayoutId" class="w-32">
                <BaseInput
                  v-model.trim="renameLayoutName"
                  size="sm"
                  placeholder="新方案名"
                />
              </div>
              <BaseButton v-if="renameLayoutId" size="sm" variant="secondary" :loading="operating" :disabled="!renameLayoutName" @click="submitRenameLayout">
                保存名称
              </BaseButton>
            </div>

            <!-- 待购买解锁布局方案 -->
            <div v-if="build?.layoutProducts?.some(p => !p.unlocked)" class="flex flex-wrap items-center gap-2">
              <span class="text-[var(--muted-text)]">解锁新方案：</span>
              <BaseButton
                v-for="prod in build.layoutProducts.filter(p => !p.unlocked)"
                :key="prod.layoutId"
                size="sm"
                variant="secondary"
                :loading="isBusy(`build:buy_layout:${prod.layoutId}`)"
                @click="openConfirm({
                  title: '确认购买布局方案',
                  message: `确定消耗 ${formatRewards(prod.buyCosts)} 解锁布局方案 #${prod.layoutId} 吗？`,
                  confirmText: '确认购买',
                  type: 'primary',
                  action: () => runAction('build', '/api/restaurant/build/action', { action: 'buy_layout', layoutId: prod.layoutId, expectedCosts: prod.buyCosts.map(c => ({ id: c.id, count: c.count })) }, `购买方案 #${prod.layoutId}`, `build:buy_layout:${prod.layoutId}`),
                })"
              >
                购买方案 #{{ prod.layoutId }}（{{ formatRewards(prod.buyCosts) }}）
              </BaseButton>
            </div>

            <!-- 餐厅扩建 -->
            <div class="flex flex-wrap items-end gap-2.5">
              <span class="pb-1.5 text-[var(--muted-text)]">餐厅扩建：</span>
              <div class="w-24">
                <BaseInput v-model.number="expandX" type="number" size="sm" label="X 方向格数" :min="0" :max="10" />
              </div>
              <div class="w-24">
                <BaseInput v-model.number="expandY" type="number" size="sm" label="Y 方向格数" :min="0" :max="10" />
              </div>
              <BaseButton
                size="sm"
                variant="secondary"
                :loading="isBusy('build:expand')"
                :disabled="expandX <= 0 && expandY <= 0"
                @click="openConfirm({
                  title: '确认扩建餐厅面积',
                  message: `确定将餐厅扩建 +${expandX}×${expandY} 格吗？扩建将消耗美食金币或扩建凭证。`,
                  confirmText: '确认扩建',
                  type: 'primary',
                  action: () => runAction('build', '/api/restaurant/build/action', { action: 'expand', xCells: expandX, yCells: expandY }, `餐厅扩建(+${expandX}x${expandY})`, 'build:expand'),
                })"
              >
                确认扩建
              </BaseButton>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <!-- 已摆放家具升级 + 库存家具 -->
          <div class="module-card">
            <h4 class="mb-3 text-sm text-[var(--theme-text)] font-semibold">
              已摆放家具 ({{ build?.placedFurnitures?.length || 0 }})
            </h4>
            <div class="max-h-56 space-y-2 overflow-y-auto pr-1">
              <div
                v-for="f in (build?.placedFurnitures || [])"
                :key="f.instanceId"
                class="ui-subtle-panel flex items-center justify-between px-3 py-2 text-xs"
              >
                <div>
                  <span class="font-medium text-[var(--theme-text)]">{{ f.name }}</span>
                  <span class="ml-2 text-[var(--text-secondary)] tabular-nums">Lv.{{ f.level }}</span>
                  <span v-if="f.zoneName" class="ml-2 rounded bg-[var(--glass)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">{{ f.zoneName }}</span>
                </div>
                <BaseButton
                  size="sm"
                  variant="secondary"
                  :loading="isBusy(`build:upgrade:${f.instanceId}`)"
                  @click="openConfirm({
                    title: '确认升级家具',
                    message: `确定升级「${f.name}（Lv.${f.level}）」吗？`,
                    confirmText: '确认升级',
                    type: 'primary',
                    action: () => runAction('build', '/api/restaurant/build/action', { action: 'upgrade_furniture', instanceId: f.instanceId }, `升级 ${f.name}`, `build:upgrade:${f.instanceId}`),
                  })"
                >
                  升级
                </BaseButton>
              </div>
              <div v-if="!(build?.placedFurnitures?.length)" class="text-xs text-[var(--muted-text)]">
                暂无已摆放家具
              </div>
            </div>
            <div v-if="build?.inventoryFurnitures?.length" class="mt-3 border-t border-[var(--surface-border)] pt-3">
              <h5 class="mb-2 text-xs text-[var(--muted-text)] font-medium">
                库存家具 ({{ build.inventoryFurnitures.length }})
              </h5>
              <div class="max-h-36 flex flex-wrap gap-1.5 overflow-y-auto text-xs">
                <span v-for="inv in build.inventoryFurnitures" :key="inv.instanceId" class="rounded-lg bg-[var(--glass-inset)] px-2.5 py-1 text-[var(--theme-text)]">
                  {{ inv.name }} Lv.{{ inv.level }}
                </span>
              </div>
            </div>
          </div>

          <!-- 家具/皮肤购买商店 -->
          <div class="module-card">
            <h4 class="mb-3 text-sm text-[var(--theme-text)] font-semibold">
              装修商店 · 家具 ({{ build?.furnitureGoods?.length || 0 }}) / 皮肤 ({{ build?.skinGoods?.length || 0 }})
            </h4>
            <div class="max-h-72 space-y-2 overflow-y-auto pr-1">
              <div
                v-for="g in [...(build?.furnitureGoods || []), ...(build?.skinGoods || [])]"
                :key="`${g.kind}-${g.goodsId}`"
                class="ui-subtle-panel flex items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div>
                  <span class="font-medium text-[var(--theme-text)]">{{ g.name }}</span>
                  <span class="ml-1 rounded bg-[var(--glass)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">{{ g.kind === 'skin' ? '皮肤' : '家具' }}</span>
                  <div class="text-[var(--text-secondary)] tabular-nums">
                    价格 {{ g.price.toLocaleString() }} · 已购 {{ g.boughtNum }}{{ g.limitCount > 0 ? `/${g.limitCount}` : '' }}
                  </div>
                </div>
                <BaseButton
                  v-if="g.canBuy"
                  size="sm"
                  variant="secondary"
                  :loading="isBusy(`build:buy:${g.goodsId}`)"
                  @click="openConfirm({
                    title: '确认购买装修商品',
                    message: `确定消耗 ${g.price.toLocaleString()} 购买${g.kind === 'skin' ? '皮肤' : '家具'}「${g.name}」吗？`,
                    confirmText: '确认购买',
                    type: 'primary',
                    action: () => runAction('build', '/api/restaurant/build/action', { action: 'buy_furniture_good', goodsId: g.goodsId, itemId: g.itemId, kind: g.kind, num: 1, price: g.price }, `购买 ${g.name}`, `build:buy:${g.goodsId}`),
                  })"
                >
                  购买
                </BaseButton>
                <span v-else class="text-[var(--muted-text)]">{{ g.owned ? '已拥有' : (g.soldOut ? '已售罄' : '未解锁') }}</span>
              </div>
              <div v-if="!((build?.furnitureGoods?.length || 0) + (build?.skinGoods?.length || 0))" class="text-xs text-[var(--muted-text)]">
                暂无可售装修商品
              </div>
            </div>
          </div>
        </div>

        <!-- 装扮等级加成 -->
        <div class="module-card">
          <h4 class="mb-3 text-sm text-[var(--theme-text)] font-semibold">
            装扮等级加成 ({{ build?.levelRewards?.length || 0 }})
          </h4>
          <div class="max-h-56 grid grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
            <div
              v-for="lv in (build?.levelRewards || [])"
              :key="lv.level"
              class="ui-subtle-panel flex items-center justify-between px-3 py-2 text-xs"
            >
              <div>
                <span class="font-medium text-[var(--theme-text)] tabular-nums">Lv.{{ lv.level }}（{{ lv.requiredScore }}分）</span>
                <span class="ml-2 text-[var(--text-secondary)]">
                  {{ lv.buffs.map(b => `${b.typeLabel}+${b.effectValue}`).join('，') || '无' }}
                </span>
              </div>
              <span :class="lv.reached ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--muted-text)]'">
                {{ lv.reached ? '已生效' : '未达到' }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 7. 学艺/偷师独立页 -->
    <template v-else-if="data && data.created && activeTab === 'study'">
      <div class="page-stack">
        <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <!-- 我的外派学艺 -->
          <div class="module-card">
            <h3 class="mb-3 text-sm text-[var(--theme-text)] font-semibold">
              我的外派学艺 ({{ study?.dispatches?.length || 0 }})
            </h3>
            <div v-if="study?.dispatches?.length" class="space-y-2">
              <div
                v-for="d in study.dispatches"
                :key="d.dispatchId"
                class="ui-subtle-panel flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div>
                  <div class="font-medium text-[var(--theme-text)]">
                    {{ d.dishName }} · <span class="text-[var(--accent-ink)]">{{ d.stateLabel }}</span>
                  </div>
                  <div class="text-[var(--text-secondary)] tabular-nums">
                    {{ d.hostName ? `${d.hostName} 的餐厅` : (d.hostType === 1 || d.hostType === 3 ? `NPC 餐厅（ID ${d.hostGid}）` : `好友餐厅（ID ${d.hostGid}）`) }} · 已学 {{ Math.floor(d.learnedSec / 60) }}/{{ Math.floor(d.planStudySec / 60) }} 分钟 · 熟练度 +{{ d.pendingProficiency || d.gainedProficiency || d.expectedProficiency }}
                  </div>
                </div>
                <div class="flex items-center gap-1.5">
                  <BaseButton
                    v-if="canRecallDispatch(d)"
                    size="sm"
                    :variant="d.state === 2 || (d.planStudySec > 0 && d.learnedSec >= d.planStudySec) ? 'primary' : 'secondary'"
                    :loading="isBusy(`study:recall:${d.dispatchId}`)"
                    @click="runAction('study', '/api/restaurant/study/action', { action: 'recall', dispatchId: d.dispatchId }, `召回学艺 ${d.dishName}`, `study:recall:${d.dispatchId}`)"
                  >
                    {{ d.state === 2 || (d.planStudySec > 0 && d.learnedSec >= d.planStudySec) ? '召回结算' : '提前召回' }}
                  </BaseButton>
                  <BaseButton
                    v-else-if="d.state === 1 && formatRecallCooldown(d)"
                    size="sm"
                    variant="secondary"
                    disabled
                    :title="`官方最短学艺冷却中，预计 ${formatClockTime(d.recallReadyAtMs)} 后可提前召回`"
                  >
                    {{ formatRecallCooldown(d) }}
                  </BaseButton>
                  <BaseButton
                    v-if="d.canPayTuition"
                    size="sm"
                    variant="primary"
                    :loading="isBusy(`study:tuition:${d.dispatchId}`)"
                    @click="runAction('study', '/api/restaurant/study/action', { action: 'pay_tuition', dispatchId: d.dispatchId }, `交学费保熟练度 ${d.dishName}`, `study:tuition:${d.dispatchId}`)"
                  >
                    交学费({{ d.tuition ? `${d.tuition.name}×${d.tuition.count}` : '' }})
                  </BaseButton>
                </div>
              </div>
            </div>
            <div v-else class="text-xs text-[var(--muted-text)]">
              暂无外派学艺记录
            </div>
          </div>

          <!-- 本店来访偷师者 -->
          <div class="module-card">
            <div class="mb-3 flex items-center justify-between">
              <h3 class="text-sm text-[var(--theme-text)] font-semibold">
                来访偷师访客 ({{ study?.hostLearners?.length || 0 }})
              </h3>
              <span v-if="study?.dailyTuitionCap?.count" class="text-xs text-[var(--muted-text)] tabular-nums">
                今日学费 {{ study.dailyTuitionEarned?.count || 0 }} / {{ study.dailyTuitionCap.count }}
              </span>
            </div>
            <div v-if="study?.hostLearners?.length" class="space-y-2">
              <div
                v-for="lr in study.hostLearners"
                :key="lr.dispatchId"
                class="ui-subtle-panel flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div>
                  <div class="font-medium text-[var(--theme-text)]">{{ lr.name }} · {{ lr.dishName }}</div>
                  <div class="text-[var(--text-secondary)]">
                    {{ lr.inProtection ? '保护期内' : '可驱逐收学费' }}
                    <span v-if="lr.payableTuition"> · 学费 {{ lr.payableTuition.name }}×{{ lr.payableTuition.count }}</span>
                  </div>
                </div>
                <div class="flex gap-1.5">
                  <BaseButton
                    v-if="lr.canEvict"
                    size="sm"
                    variant="primary"
                    :loading="isBusy(`study:evict:${lr.dispatchId}`)"
                    @click="runAction('study', '/api/restaurant/study/action', { action: 'evict', learnerGid: lr.learnerGid, dispatchId: lr.dispatchId }, `驱逐 ${lr.name}`, `study:evict:${lr.dispatchId}`)"
                  >
                    驱逐收学费
                  </BaseButton>
                  <BaseButton
                    v-if="lr.canExpose"
                    size="sm"
                    variant="secondary"
                    :loading="isBusy(`study:expose:${lr.dispatchId}`)"
                    @click="runAction('study', '/api/restaurant/study/action', { action: 'expose', learnerGid: lr.learnerGid, dispatchId: lr.dispatchId }, `揭发 ${lr.name}`, `study:expose:${lr.dispatchId}`)"
                  >
                    揭发
                  </BaseButton>
                </div>
              </div>
            </div>
            <div v-else class="text-xs text-[var(--muted-text)]">
              当前无偷师访客
            </div>
          </div>
        </div>

        <!-- 好友/NPC 餐厅学艺候选 -->
        <div class="module-card">
          <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm text-[var(--theme-text)] font-semibold">
              可学艺/互动好友与 NPC 餐厅 ({{ filteredStudyFriends.length }}/{{ study?.studyFriends?.length || 0 }})
            </h3>
            <div v-if="study?.studyFriends?.length" class="flex flex-wrap items-center gap-1 text-xs">
              <button
                v-for="tab in ([
                  { key: 'all', label: '全部' },
                  { key: 'study', label: '可偷师' },
                  { key: 'npc', label: 'NPC' },
                  { key: 'interact', label: '蹭饭/清垃圾' },
                ] as const)"
                :key="tab.key"
                type="button"
                class="rounded-full px-2.5 py-1 transition-colors"
                :class="studyFriendFilter === tab.key
                  ? 'bg-emerald-600 text-white font-medium'
                  : 'bg-[var(--surface-soft)] text-[var(--text-secondary)] hover:text-[var(--theme-text)]'"
                @click="studyFriendFilter = tab.key"
              >
                {{ tab.label }}
              </button>
            </div>
          </div>
          <div v-if="filteredStudyFriends.length" class="max-h-96 grid grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
            <div
              v-for="f in filteredStudyFriends"
              :key="`${f.gid}:${f.hostType || 0}`"
              class="ui-subtle-panel flex items-center justify-between gap-2 px-3 py-2 text-xs"
            >
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5 font-medium text-[var(--theme-text)]">
                  <span class="truncate">{{ f.name }}</span>
                  <span
                    v-if="f.isNpc || f.hostType === 1 || f.hostType === 3"
                    class="rounded border border-amber-400/45 bg-amber-500/14 px-1.5 py-0.2 text-[10px] text-amber-800 dark:text-amber-200"
                  >
                    NPC
                  </span>
                  <span class="text-[var(--text-secondary)] font-normal tabular-nums">Lv.{{ f.restaurantLevel }}</span>
                </div>
                <div class="mt-0.5 flex flex-wrap items-center gap-1.5 text-[var(--text-secondary)]">
                  <span v-if="f.restaurantName" class="truncate text-[11px] opacity-85">{{ f.restaurantName }}</span>
                  <span v-if="f.canStudy" class="text-emerald-700 dark:text-emerald-300">
                    可偷师{{ f.receptionFree > 0 ? `（余${f.receptionFree}位）` : '' }}
                  </span>
                  <span v-else-if="f.receptionFree > 0">余{{ f.receptionFree }}学艺位</span>
                  <span v-if="f.canMooch">可蹭饭</span>
                  <span v-if="f.canCleanTrash">可清垃圾</span>
                </div>
              </div>
              <BaseButton
                v-if="f.canStudy || f.receptionFree > 0 || f.isNpc || f.hostType === 1 || f.hostType === 3"
                size="sm"
                :variant="f.canStudy ? 'primary' : 'secondary'"
                :loading="operating"
                @click="loadStudyCandidates(f)"
              >
                查可学菜品
              </BaseButton>
            </div>
          </div>
          <div v-else class="text-xs text-[var(--muted-text)]">
            {{ study?.studyFriends?.length ? '当前筛选条件下无匹配餐厅' : '暂无可学艺好友或 NPC 餐厅' }}
          </div>

          <div v-if="studyCandidatesHost" class="mt-3.5 space-y-2 border-t border-[var(--surface-border)] pt-3.5">
            <div class="flex items-center justify-between text-xs">
              <span class="font-medium text-[var(--theme-text)]">{{ studyCandidatesHost.name }} 餐厅可学菜谱 ({{ studyCandidatesHost.candidates.length }})</span>
              <BaseButton size="sm" variant="secondary" @click="studyCandidatesHost = null">关闭</BaseButton>
            </div>
            <div v-if="studyCandidatesHost.candidates.length" class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div
                v-for="c in studyCandidatesHost.candidates"
                :key="c.dishId"
                class="ui-subtle-panel flex items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="font-medium text-[var(--theme-text)]">{{ c.dishName }}</span>
                    <span
                      v-if="(c.unlockLevel || 0) > 0"
                      class="rounded bg-[var(--surface-soft)] px-1.5 py-0.5 text-[11px] text-[var(--theme-text)] tabular-nums"
                    >
                      Lv.{{ c.unlockLevel }}
                    </span>
                    <span
                      v-if="c.dishType"
                      class="rounded bg-[var(--surface-soft)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                    >
                      {{ c.dishType }}
                    </span>
                    <span
                      v-if="c.cuisineName"
                      class="text-[11px] text-[var(--text-secondary)]"
                    >
                      {{ c.cuisineName }}
                    </span>
                    <span v-if="c.isMyCuisine" class="rounded bg-emerald-500/14 px-1.5 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300">本菜系</span>
                  </div>
                  <div class="mt-0.5 text-[var(--text-secondary)] tabular-nums">
                    熟练度 {{ c.totalProficiency }}/{{ c.proficiencyCap }} · 预计 {{ Math.round(c.planStudySec / 60) }} 分钟<span v-if="c.expectedProficiency"> · 预期 +{{ c.expectedProficiency }}</span>
                  </div>
                </div>
                <BaseButton
                  size="sm"
                  variant="primary"
                  :loading="isBusy(`study:dispatch:${c.dishId}`)"
                  @click="runAction('study', '/api/restaurant/study/action', { action: 'dispatch', hostGid: studyCandidatesHost.gid, hostType: studyCandidatesHost.hostType, dishId: c.dishId }, `派驻学艺 ${c.dishName}`, `study:dispatch:${c.dishId}`)"
                >
                  派驻学艺
                </BaseButton>
              </div>
            </div>
            <div v-else class="text-xs text-[var(--muted-text)]">
              该餐厅暂无可偷师菜品（可能菜谱已全部满熟练度或对方暂无对应菜谱）
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 8. 餐厅商城页（礼包商店 slot=8 / 限时商店 slot=9） -->
    <template v-else-if="data && data.created && activeTab === 'mall'">
      <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div
          v-for="section in [
            { title: '餐厅礼包商店', list: mall?.giftGoods || [] },
            { title: '餐厅限时商店', list: mall?.limitedGoods || [] },
          ]"
          :key="section.title"
          class="module-card"
        >
          <h3 class="mb-3 text-sm text-[var(--theme-text)] font-semibold">
            {{ section.title }} ({{ section.list.length }})
          </h3>
          <div v-if="section.list.length" class="space-y-2">
            <div
              v-for="g in section.list"
              :key="`${g.slotType}-${g.goodsId}`"
              class="ui-subtle-panel flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
            >
              <div>
                <div class="font-medium text-[var(--theme-text)]">
                  {{ g.name }}
                  <span v-if="g.isFree && !g.isAd" class="ml-1 rounded bg-emerald-500/14 px-1.5 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300">免费</span>
                  <span v-else-if="g.isAd" class="ml-1 rounded bg-[var(--glass)] px-1.5 py-0.5 text-[11px] text-[var(--muted-text)]">广告</span>
                </div>
                <div class="text-[var(--text-secondary)]">
                  内容：{{ formatRewards(g.rewards) }}
                  <span v-if="g.price"> · 价格：{{ g.price.name }}×{{ g.price.count }}</span>
                  <span v-if="g.limitCount > 0"> · 限购 {{ g.boughtCount }}/{{ g.limitCount }}</span>
                </div>
              </div>
              <BaseButton
                v-if="g.canBuy"
                size="sm"
                :variant="g.isFree ? 'primary' : 'secondary'"
                :loading="isBusy(`mall:buy:${g.goodsId}`)"
                @click="g.isFree
                  ? runAction('mall', '/api/restaurant/mall/buy', { goodsId: g.goodsId, count: 1 }, `领取 ${g.name}`, `mall:buy:${g.goodsId}`)
                  : openConfirm({
                    title: '确认购买商城商品',
                    message: `确定消耗 ${g.price ? `${g.price.name}×${g.price.count}` : '对应货币'} 购买「${g.name}」吗？`,
                    confirmText: '确认购买',
                    type: 'primary',
                    action: () => runAction('mall', '/api/restaurant/mall/buy', { goodsId: g.goodsId, count: 1 }, `购买 ${g.name}`, `mall:buy:${g.goodsId}`),
                  })"
              >
                {{ g.isFree ? '免费领取' : '购买' }}
              </BaseButton>
              <span v-else class="text-[var(--muted-text)]">{{ g.isAd ? '需游戏内看广告' : '已售罄' }}</span>
            </div>
          </div>
          <div v-else class="text-xs text-[var(--muted-text)]">
            暂无在售商品
          </div>
        </div>
      </div>
    </template>

    <!-- 9. 餐厅独立仓库与外卖页 -->
    <template v-else-if="data && data.created && activeTab === 'bag'">
      <div class="ui-card">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-sm text-[var(--theme-text)] font-semibold tabular-nums">
              餐厅仓库（格位 {{ bag?.currGridNum || 0 }} / {{ bag?.maxGridNum || 0 }}）
            </h3>
            <div v-if="bag?.virtualItems?.length" class="mt-1 flex flex-wrap gap-3 text-xs text-[var(--text-secondary)] tabular-nums">
              <span v-for="v in bag.virtualItems" :key="v.id">{{ v.name }}：{{ v.count }}</span>
            </div>
          </div>
          <div v-if="bag?.tabs?.length" class="segmented segmented-accent inline-flex flex-wrap gap-1">
            <button
              type="button"
              class="segmented-btn"
              :class="{ 'is-active': selectedBagTabId === 0 }"
              :aria-pressed="selectedBagTabId === 0"
              @click="selectBagTab(0)"
            >
              全部
            </button>
            <button
              v-for="t in bag.tabs"
              :key="t.tabId"
              type="button"
              class="segmented-btn"
              :class="{ 'is-active': selectedBagTabId === t.tabId }"
              :aria-pressed="selectedBagTabId === t.tabId"
              @click="selectBagTab(t.tabId)"
            >
              {{ t.tabName }} ({{ t.itemCount }})
            </button>
          </div>
        </div>

        <div v-if="bag?.physicalItems?.length" class="mt-3.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div
            v-for="item in bag.physicalItems"
            :key="`${item.id}-${item.uid}`"
            class="ui-subtle-panel flex items-center justify-between gap-2 px-3 py-2 text-xs"
          >
            <div>
              <div class="font-medium text-[var(--theme-text)]">
                {{ item.name }} × {{ item.count }}
                <span v-if="item.isTakeout" class="ml-1 rounded bg-emerald-500/14 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">外卖</span>
              </div>
              <div v-if="item.desc" class="text-[var(--text-secondary)]">{{ item.desc }}</div>
            </div>
            <div class="flex gap-1.5">
              <BaseButton
                v-if="item.canUse"
                size="sm"
                variant="secondary"
                :loading="isBusy(`bag:use:${item.id}:${item.uid}`)"
                @click="runAction('bag', '/api/restaurant/bag/use', { itemId: item.id, count: 1 }, `使用 ${item.name}`, `bag:use:${item.id}:${item.uid}`)"
              >
                {{ item.isTakeout ? '发外卖' : '使用' }}
              </BaseButton>
              <BaseButton
                v-if="item.canSell"
                size="sm"
                variant="secondary"
                :loading="isBusy(`bag:sell:${item.id}:${item.uid}`)"
                @click="openConfirm({
                  title: '确认出售道具',
                  message: `确定出售 1 个「${item.name}」吗？`,
                  confirmText: '确认出售',
                  type: 'danger',
                  action: () => runAction('bag', '/api/restaurant/bag/sell', { itemId: item.id, count: 1, uid: item.uid }, `出售 ${item.name}`, `bag:sell:${item.id}:${item.uid}`),
                })"
              >
                售×1
              </BaseButton>
            </div>
          </div>
        </div>
        <div v-else class="mt-4 text-xs text-[var(--muted-text)]">
          餐厅仓库暂无实体道具
        </div>
      </div>
    </template>

    <ConfirmModal
      :show="confirmModal.show"
      :title="confirmModal.title"
      :message="confirmModal.message"
      :confirm-text="confirmModal.confirmText"
      :type="confirmModal.type"
      :loading="operating"
      @confirm="handleConfirmSubmit"
      @cancel="closeConfirm"
      @close="closeConfirm"
    />
  </div>
</template>
