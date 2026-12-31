<script setup lang="ts">
import type { RestaurantSubSection } from '@/stores/restaurant'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import RestaurantScenePreview from '@/components/restaurant/RestaurantScenePreview.vue'
import RestaurantSmartDecorCard from '@/components/restaurant/RestaurantSmartDecorCard.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountStore } from '@/stores/account'
import { useRestaurantStore } from '@/stores/restaurant'
import { useSettingStore } from '@/stores/setting'
import { useToastStore } from '@/stores/toast'

type SubTabKey = 'overview' | 'automation' | Exclude<RestaurantSubSection, 'activities'>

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

// 学艺好友候选菜谱
const studyCandidatesHost = ref<{ gid: number, name: string, candidates: Array<{ dishId: number, dishName: string, totalProficiency: number, proficiencyCap: number, isMyCuisine: boolean, planStudySec: number }> } | null>(null)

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

const masteredDishes = computed(() => {
  return (recipes.value?.recipes || [])
    .filter(r => r.state === 2)
    .slice()
    .sort((a, b) => (Number(b.unlockLevel || 0) - Number(a.unlockLevel || 0)) || (b.proficiency - a.proficiency) || (b.dishId - a.dishId))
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

async function switchTab(tab: SubTabKey) {
  activeTab.value = tab
  await loadTab(tab)
}

async function refreshCurrent() {
  await loadTab(activeTab.value)
}

async function runOp(op: string, label: string) {
  if (!currentAccountId.value)
    return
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
  const result = await restaurantStore.callPost(currentAccountId.value, '/api/restaurant/build/action', {
    action: 'upgrade_furniture',
    instanceId,
  })
  if (result) {
    toast.success(`${name} 升级完成`)
    await restaurantStore.fetchRestaurant(currentAccountId.value)
  }
}

async function runAction(
  section: RestaurantSubSection,
  endpoint: string,
  body: Record<string, any>,
  label: string,
) {
  if (!currentAccountId.value)
    return
  const refreshParams = section === 'bag' && selectedBagTabId.value > 0 ? { tabId: selectedBagTabId.value } : {}
  const res = await restaurantStore.runSubAction(currentAccountId.value, section, endpoint, body, refreshParams)
  if (!res) {
    toast.error(error.value || `${label}失败`)
    return
  }
  toast.success(`${label}已执行`)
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

async function loadStudyCandidates(f: { gid: number, name: string }) {
  if (!currentAccountId.value)
    return
  const res = await restaurantStore.callPost(currentAccountId.value, '/api/restaurant/study/action', {
    action: 'candidates',
    hostGid: f.gid,
  })
  if (!res) {
    toast.error(error.value || '查询可学菜谱失败')
    return
  }
  studyCandidatesHost.value = { gid: f.gid, name: f.name, candidates: res.candidates || [] }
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
  activeTab.value = 'overview'
  selectedBagTabId.value = 0
  dismissPreview.value = null
  resignPreview.value = null
  studyCandidatesHost.value = null
  if (id) {
    void restaurantStore.fetchRestaurant(id)
    void settingStore.fetchSettings(id)
  }
})

onMounted(() => {
  if (currentAccountId.value) {
    void restaurantStore.fetchRestaurant(currentAccountId.value)
    void settingStore.fetchSettings(currentAccountId.value)
  }
})
</script>

<template>
  <div class="space-y-4">
    <!-- 顶部主卡片与子标签栏 -->
    <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <div class="i-carbon-restaurant text-xl text-amber-500" />
          <div>
            <h2 class="text-base text-gray-900 font-semibold dark:text-gray-100">
              {{ data?.profile?.name || '我的餐厅' }}
            </h2>
            <p class="text-xs text-gray-500 dark:text-gray-400">
              {{ data?.label || '支持总览、三大活动、任务、菜谱、工作、装修与仓库管理' }}
            </p>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <div class="mr-1 rounded-lg bg-amber-50 px-2.5 py-1 dark:bg-amber-900/20">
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
            <span class="i-carbon-gift mr-1 text-amber-500" />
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
          <BaseButton size="sm" variant="primary" :loading="operating" :disabled="!data?.created" @click="runOp('all', '餐厅一键日常')">
            一键日常
          </BaseButton>
        </div>
      </div>

      <!-- 已开店：改店名 / 切主角形象 -->
      <div v-if="data?.created && showProfileTools" class="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-gray-50 p-3 text-xs dark:bg-gray-700/50">
        <input v-model.trim="renameInput" type="text" maxlength="7" placeholder="新店名(2-7字)" class="w-36 rounded border border-gray-200 px-2 py-1 dark:border-gray-600 dark:bg-gray-800">
        <BaseButton size="sm" variant="secondary" :loading="operating" :disabled="renameInput.length < 2" @click="submitProfileAction('rename')">
          修改店名
        </BaseButton>
        <select v-model.number="characterInput" class="ml-2 rounded border border-gray-200 px-2 py-1 dark:border-gray-600 dark:bg-gray-800">
          <option :value="1">主角形象 1</option>
          <option :value="2">主角形象 2</option>
        </select>
        <BaseButton size="sm" variant="secondary" :loading="operating" @click="submitProfileAction('set_character')">
          切换形象
        </BaseButton>
      </div>

      <!-- 子标签页导航 -->
      <div v-if="data && data.created" class="mt-3 flex flex-wrap gap-1.5 border-t border-gray-100 pt-3 dark:border-gray-700">
        <button
          v-for="tab in subTabs"
          :key="tab.key"
          type="button"
          class="rounded-lg px-3 py-1.5 text-xs font-medium transition-colors"
          :class="activeTab === tab.key
            ? 'bg-amber-500 text-white shadow-sm'
            : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600'"
          @click="switchTab(tab.key)"
        >
          {{ tab.label }}
        </button>
      </div>

      <div v-if="error" class="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600 dark:bg-red-900/20 dark:text-red-300">
        {{ error }}
      </div>

      <div v-else-if="!loading && data && !data.created" class="mt-4 space-y-3 rounded-lg bg-amber-50 p-4 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
        <div>{{ data.error || '当前账号尚未开通餐厅，可以直接在此创建开店或进入游戏内开通。' }}</div>
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <input v-model.trim="createName" type="text" maxlength="7" placeholder="餐厅名称(2-7字)" class="w-36 rounded border border-amber-300 bg-white px-2 py-1 text-gray-800 dark:border-amber-700 dark:bg-gray-800 dark:text-gray-100">
          <select v-model.number="createCuisineId" class="rounded border border-amber-300 bg-white px-2 py-1 text-gray-800 dark:border-amber-700 dark:bg-gray-800 dark:text-gray-100">
            <option v-for="c in cuisineOptions" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
          <select v-model.number="createCharacterId" class="rounded border border-amber-300 bg-white px-2 py-1 text-gray-800 dark:border-amber-700 dark:bg-gray-800 dark:text-gray-100">
            <option :value="1">主角形象 1</option>
            <option :value="2">主角形象 2</option>
          </select>
          <BaseButton size="sm" variant="primary" :loading="operating" :disabled="createName.length < 2" @click="submitProfileAction('create')">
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

      <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
        <div class="grid grid-cols-2 gap-3 lg:grid-cols-5 sm:grid-cols-3">
          <div class="rounded-lg bg-amber-50/70 p-3 dark:bg-amber-900/20">
            <div class="text-xs text-amber-700 dark:text-amber-300">
              美食金币
            </div>
            <div class="mt-1 text-base text-amber-600 font-bold dark:text-amber-400">
              {{ typeof data.coin === 'number' ? data.coin.toLocaleString() : '—' }}
              <span class="block text-xs text-emerald-600 font-normal dark:text-emerald-400">
                +{{ (data.forecast?.coinPerHour || 0).toLocaleString() }} / 时
              </span>
            </div>
          </div>
          <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-700/50">
            <div class="text-xs text-gray-500 dark:text-gray-400">
              餐厅等级 / 菜系
            </div>
            <div class="mt-1 text-base text-gray-900 font-semibold dark:text-gray-100">
              Lv.{{ data.profile?.level || 0 }} · {{ data.cuisine?.name || '未选' }}
              <span v-if="data.profile?.progress" class="block text-xs text-gray-500 font-normal">
                经验 {{ data.profile.progress.current.toLocaleString() }} / {{ data.profile.progress.max ? 'MAX' : data.profile.progress.needed.toLocaleString() }}
              </span>
            </div>
          </div>
          <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-700/50">
            <div class="text-xs text-gray-500 dark:text-gray-400">
              装扮等级 / 总分
            </div>
            <div class="mt-1 text-base text-gray-900 font-semibold dark:text-gray-100">
              Lv.{{ data.score?.decorLevel || 0 }} · {{ data.score?.totalScore || 0 }}
            </div>
          </div>
          <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-700/50">
            <div class="text-xs text-gray-500 dark:text-gray-400">
              预计收益（每小时）
            </div>
            <div class="mt-1 text-base text-gray-900 font-semibold dark:text-gray-100">
              {{ data.forecast?.coinPerHour || 0 }} 币 / {{ data.forecast?.expPerHour || 0 }} 经验
            </div>
          </div>
          <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-700/50">
            <div class="text-xs text-gray-500 dark:text-gray-400">
              总备菜库存
            </div>
            <div class="mt-1 text-base text-gray-900 font-semibold dark:text-gray-100">
              {{ data.dishSlots?.totalRemaining || 0 }} / {{ data.dishSlots?.totalCapacity || 0 }}
            </div>
          </div>
        </div>

        <!-- 分组操作与内联自动开关（一眼分清哪些开着自动、哪些仅手动，即点即改） -->
        <div class="mt-4 space-y-3">
          <!-- 分组 1：日常零消耗经营 -->
          <div class="border border-gray-100 rounded-xl p-3 dark:border-gray-700">
            <div class="mb-2.5 flex items-center justify-between">
              <span class="text-xs text-gray-600 font-semibold dark:text-gray-300">日常经营（零货币消耗 · 右侧开关即点即存，左边可随时手动执行）</span>
              <span v-if="!isAutoOn('restaurant', true)" class="text-xs text-amber-600 font-medium">总开关已关闭（当前全部仅手动）</span>
            </div>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <div class="flex items-center justify-between gap-2 border border-gray-100 rounded-lg bg-gray-50/70 px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-900/30">
                <BaseButton size="sm" variant="secondary" :loading="operating" @click="runOp('orders', '订单结算')">
                  结算订单 ({{ data.orders?.readyCount || 0 }}/{{ data.orders?.openCount || 0 }})
                </BaseButton>
                <BaseSwitch :model-value="isAutoOn('restaurant_orders', true)" label="自动" @update:model-value="v => toggleRestaurantAuto('restaurant_orders', v)" />
              </div>

              <div class="flex items-center justify-between gap-2 border border-gray-100 rounded-lg bg-gray-50/70 px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-900/30">
                <BaseButton size="sm" variant="secondary" :loading="operating" @click="runOp('clean', '清理垃圾与道具')">
                  清理 ({{ (data.social?.trashCount || 0) + (data.social?.socialItemCount || 0) }})
                </BaseButton>
                <BaseSwitch :model-value="isAutoOn('restaurant_clean', true)" label="自动" @update:model-value="v => toggleRestaurantAuto('restaurant_clean', v)" />
              </div>

              <div class="flex items-center justify-between gap-2 border border-gray-100 rounded-lg bg-gray-50/70 px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-900/30">
                <BaseButton size="sm" variant="secondary" :loading="operating" @click="runOp('wage', '领取薪水与雇佣奖励')">
                  领薪/奖励 ({{ (data.employment?.unclaimedWageCount || 0) + (data.employment?.unclaimedRewardCount || 0) }})
                </BaseButton>
                <BaseSwitch :model-value="isAutoOn('restaurant_wage', true)" label="自动" @update:model-value="v => toggleRestaurantAuto('restaurant_wage', v)" />
              </div>

              <div class="flex items-center justify-between gap-2 border border-gray-100 rounded-lg bg-gray-50/70 px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-900/30">
                <BaseButton size="sm" variant="secondary" :loading="operating" @click="runOp('benefit', '领取餐厅每日福利')">
                  免费礼包 ({{ dailyStatusText(data.daily?.benefit) }})
                </BaseButton>
                <BaseSwitch :model-value="isAutoOn('restaurant_daily_benefit', true)" label="自动" @update:model-value="v => toggleRestaurantAuto('restaurant_daily_benefit', v)" />
              </div>

              <div class="flex items-center justify-between gap-2 border border-gray-100 rounded-lg bg-gray-50/70 px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-900/30">
                <BaseButton size="sm" variant="secondary" :loading="operating" @click="runOp('share', '领取餐厅每日分享')">
                  每日分享 ({{ dailyStatusText(data.daily?.share) }})
                </BaseButton>
                <BaseSwitch :model-value="isAutoOn('restaurant_share', true)" label="自动" @update:model-value="v => toggleRestaurantAuto('restaurant_share', v)" />
              </div>

              <div class="flex items-center justify-between gap-2 border border-gray-100 rounded-lg bg-gray-50/70 px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-900/30">
                <BaseButton size="sm" variant="secondary" :loading="operating" @click="runOp('task', '领取餐厅任务')">
                  餐厅任务 ({{ data.tasks?.claimableCount || 0 }}/{{ data.tasks?.total || 0 }})
                </BaseButton>
                <BaseSwitch :model-value="isAutoOn('restaurant_task', true)" label="自动" @update:model-value="v => toggleRestaurantAuto('restaurant_task', v)" />
              </div>

              <div class="flex items-center justify-between gap-2 border border-gray-100 rounded-lg bg-gray-50/70 px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-900/30">
                <BaseButton size="sm" variant="secondary" :loading="operating" @click="runOp('trust_check', '处理信任抽检')">
                  信任抽检 ({{ data.pendingTrustCheckCount || 0 }})
                </BaseButton>
                <BaseSwitch :model-value="isAutoOn('restaurant_trust_check', true)" label="自动" @update:model-value="v => toggleRestaurantAuto('restaurant_trust_check', v)" />
              </div>

              <div class="flex items-center justify-between gap-2 border border-gray-100 rounded-lg bg-gray-50/70 px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-900/30">
                <BaseButton size="sm" variant="secondary" :loading="operating" @click="runOp('study', '召回已学满学艺')">
                  学艺召回 ({{ data.study?.recallableDispatchIds?.length || 0 }})
                </BaseButton>
                <BaseSwitch :model-value="isAutoOn('restaurant_study_recall', true)" label="自动" @update:model-value="v => toggleRestaurantAuto('restaurant_study_recall', v)" />
              </div>
            </div>
          </div>

          <!-- 分组 2：消耗餐厅币经营 & 社交学艺 -->
          <div class="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <div class="border border-amber-200/70 rounded-xl bg-amber-50/30 p-3 dark:border-amber-800/50 dark:bg-amber-900/10">
              <div class="mb-2 text-xs text-amber-800 font-semibold dark:text-amber-300">
                经营补菜与研发（消耗餐厅币 · 默认关闭自动）
              </div>
              <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div class="flex items-center justify-between gap-2 border border-amber-200/60 rounded-lg bg-white/80 px-3 py-2 text-xs dark:border-amber-800/40 dark:bg-gray-800/80">
                  <BaseButton size="sm" variant="secondary" :loading="operating" @click="runOp('restock', '一键补菜（消耗餐厅币）')">
                    一键补菜 ({{ data.dishSlots?.restockNeededCount || 0 }})
                  </BaseButton>
                  <BaseSwitch :model-value="isAutoOn('restaurant_restock', false)" label="自动" @update:model-value="v => toggleRestaurantAuto('restaurant_restock', v)" />
                </div>

                <div class="flex items-center justify-between gap-2 border border-amber-200/60 rounded-lg bg-white/80 px-3 py-2 text-xs dark:border-amber-800/40 dark:bg-gray-800/80">
                  <BaseButton size="sm" variant="secondary" :loading="operating" @click="runOp('research', '菜谱研发')">
                    菜谱研发 ({{ data.cuisine?.researchableCount || 0 }})
                  </BaseButton>
                  <BaseSwitch :model-value="isAutoOn('restaurant_research', false)" label="自动" @update:model-value="v => toggleRestaurantAuto('restaurant_research', v)" />
                </div>
              </div>
            </div>

            <div class="border border-gray-100 rounded-xl p-3 dark:border-gray-700">
              <div class="mb-2 flex items-center justify-between">
                <span class="text-xs text-gray-600 font-semibold dark:text-gray-300">社交偷师与好友餐厅互动</span>
                <button type="button" class="text-xs text-amber-600 underline dark:text-amber-400" @click="switchTab('automation')">
                  更多好友餐厅开关 →
                </button>
              </div>
              <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div class="flex items-center justify-between gap-2 border border-gray-100 rounded-lg bg-gray-50/70 px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-900/30">
                  <BaseButton size="sm" variant="secondary" :loading="operating" @click="runOp('evict', '驱逐保护期外偷师者')">
                    驱逐偷师 ({{ data.study?.evictableLearners?.length || 0 }})
                  </BaseButton>
                  <BaseSwitch :model-value="isAutoOn('restaurant_evict_learner', false)" label="自动" @update:model-value="v => toggleRestaurantAuto('restaurant_evict_learner', v)" />
                </div>

                <div class="flex items-center justify-between gap-2 border border-gray-100 rounded-lg bg-gray-50/70 px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-900/30">
                  <BaseButton size="sm" variant="secondary" :loading="operating" @click="runOp('visit', '好友餐厅互动')">
                    好友餐厅互动
                  </BaseButton>
                  <span class="text-[11px] text-gray-500">
                    {{ (isAutoOn('restaurant_friend_clean', false) || isAutoOn('restaurant_friend_mooch', false) || isAutoOn('restaurant_study_dispatch', false)) ? '自动开启中' : '仅手动' }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
          <div class="mb-3 flex items-center justify-between">
            <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
              菜品槽位库存
            </h3>
            <span class="text-xs text-gray-500 dark:text-gray-400">
              已掌握 {{ data.cuisine?.masteredCount || 0 }} · 研发中 {{ data.cuisine?.researchingCount || 0 }}
            </span>
          </div>
          <div v-if="!allSlots.length" class="text-xs text-gray-500 dark:text-gray-400">
            暂无菜品槽位信息
          </div>
          <div v-else class="space-y-2">
            <div
              v-for="slot in allSlots"
              :key="`${slot.slotType}-${slot.slotId}`"
              class="flex items-center justify-between rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
            >
              <div class="flex items-center gap-2">
                <img
                  v-if="slot.dishImage"
                  :src="slot.dishImage"
                  :alt="slot.dishName || '菜品'"
                  class="h-6 w-6 rounded-full object-contain"
                >
                <span class="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                  {{ slot.slotTypeLabel }} #{{ slot.slotId }}
                </span>
                <span class="text-gray-800 dark:text-gray-200">
                  {{ !slot.unlocked ? '未解锁' : (slot.dishId > 0 ? (slot.dishName || `菜品 #${slot.dishId}`) : '未上架') }}
                </span>
              </div>
              <div class="flex items-center gap-2">
                <span v-if="slot.soldOut" class="text-red-500 font-medium">已售罄</span>
                <span v-else-if="slot.lowStock" class="text-amber-500 font-medium">低库存</span>
                <span class="text-gray-600 dark:text-gray-300">{{ slot.remaining }} / {{ slot.capacity }}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
          <div class="mb-3 flex items-center justify-between">
            <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
              在岗员工与来访学艺
            </h3>
            <span class="text-xs text-gray-500 dark:text-gray-400">
              员工 {{ data.staffs?.length || 0 }}/{{ data.maxStaffs || 0 }} · 访客 {{ data.learners?.length || 0 }}
            </span>
          </div>
          <div v-if="!(data.staffs && data.staffs.length)" class="text-xs text-gray-500 dark:text-gray-400">
            当前暂无在岗员工
          </div>
          <div v-else class="space-y-2">
            <div
              v-for="member in data.staffs"
              :key="`${member.staffId}-${member.employmentId}`"
              class="flex items-center justify-between rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
            >
              <span class="text-gray-800 font-medium dark:text-gray-200">{{ member.name }}</span>
              <span class="rounded bg-sky-100 px-1.5 py-0.5 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200">
                {{ member.jobLabel }}
              </span>
            </div>
          </div>
          <div v-if="data.learners && data.learners.length" class="mt-3 border-t border-gray-100 pt-3 dark:border-gray-700">
            <div class="mb-1.5 text-xs text-gray-500 font-medium dark:text-gray-400">
              正在本店学艺的好友
            </div>
            <div class="space-y-1.5">
              <div
                v-for="learner in data.learners"
                :key="learner.dispatchId"
                class="flex items-center justify-between text-xs text-gray-700 dark:text-gray-300"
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
      <div class="rounded-xl bg-white p-4 shadow-sm space-y-4 dark:bg-gray-800">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
              餐厅自动化开关总览
            </h3>
            <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              点击开关立即保存并同步；餐厅旗下的限时活动自动领奖开关也可在「活动中心 → 餐厅活动」中查看。
            </p>
          </div>
          <span v-if="togglingAutoKey" class="text-xs text-amber-600 dark:text-amber-400">正在同步...</span>
        </div>

        <div>
          <div class="mb-2 text-xs text-gray-500 font-semibold dark:text-gray-400">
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

        <div class="border-t border-gray-100 pt-3 dark:border-gray-700">
          <div class="mb-2 text-xs text-amber-600 font-semibold dark:text-amber-400">
            消耗餐厅币经营（默认关闭）
          </div>
          <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
            <BaseSwitch :model-value="isAutoOn('restaurant_restock', false)" label="自动一键补菜（花餐厅币）" @update:model-value="v => toggleRestaurantAuto('restaurant_restock', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_research', false)" label="自动菜谱研发（花餐厅币）" @update:model-value="v => toggleRestaurantAuto('restaurant_research', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_auto_decor', false)" label="金币足够时自动按模板升档重排" @update:model-value="v => toggleRestaurantAuto('restaurant_auto_decor', v)" />
          </div>

          <!-- 自动上菜与补菜策略控制 -->
          <div class="mt-3 rounded-lg border border-amber-200/70 bg-amber-50/40 p-3 text-xs space-y-3 dark:border-amber-800/40 dark:bg-amber-900/10">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-amber-800 font-semibold dark:text-amber-300">
                自动上菜与补菜策略（仅限制后台自动执行，手动点击「一键补菜」不受限）
              </span>
              <span class="text-[11px] text-gray-500 dark:text-gray-400">
                当前规则：{{ restockRuleSummary }}
              </span>
            </div>

            <!-- 补菜份数与阈值 -->
            <div class="flex flex-wrap items-center gap-3">
              <label class="inline-flex items-center gap-1.5 text-gray-700 dark:text-gray-200">
                <span>少于</span>
                <input
                  v-model.number="restockMinStockThreshold"
                  type="number"
                  min="0"
                  max="9999"
                  step="10"
                  class="w-20 border border-gray-200 rounded bg-white px-2 py-1 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                >
                <span class="text-gray-500">份时自动补菜（0 = 官方默认 25%）</span>
              </label>

              <label class="inline-flex items-center gap-1.5 text-gray-700 dark:text-gray-200">
                <span>主餐补菜数量</span>
                <input
                  v-model.number="restockMainAmount"
                  type="number"
                  min="0"
                  max="9999"
                  step="10"
                  class="w-20 border border-gray-200 rounded bg-white px-2 py-1 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                >
                <span class="text-gray-500">份（0 = 补满）</span>
              </label>

              <label class="inline-flex items-center gap-1.5 text-gray-700 dark:text-gray-200">
                <span>配餐补菜数量</span>
                <input
                  v-model.number="restockSideAmount"
                  type="number"
                  min="0"
                  max="9999"
                  step="10"
                  class="w-20 border border-gray-200 rounded bg-white px-2 py-1 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                >
                <span class="text-gray-500">份（0 = 补满）</span>
              </label>
            </div>

            <!-- 空槽位自动上菜（按最高等级优先） -->
            <div class="flex flex-wrap items-center gap-3 border-t border-amber-200/50 pt-2.5 dark:border-amber-800/30">
              <label class="inline-flex cursor-pointer items-center gap-1.5 text-gray-700 font-medium dark:text-gray-200">
                <input v-model="restockAutoFillEmpty" type="checkbox" class="rounded">
                <span>空槽位自动上菜（按已掌握菜谱最高等级优先）</span>
              </label>

              <template v-if="restockAutoFillEmpty">
                <label class="inline-flex items-center gap-1.5 text-gray-700 dark:text-gray-200">
                  <span>主餐最多上</span>
                  <input
                    v-model.number="restockMainSlotLimit"
                    type="number"
                    min="0"
                    max="10"
                    step="1"
                    class="w-16 border border-gray-200 rounded bg-white px-2 py-1 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                  >
                  <span class="text-gray-500">个槽位</span>
                </label>

                <label class="inline-flex items-center gap-1.5 text-gray-700 dark:text-gray-200">
                  <span>配餐最多上</span>
                  <input
                    v-model.number="restockSideSlotLimit"
                    type="number"
                    min="0"
                    max="10"
                    step="1"
                    class="w-16 border border-gray-200 rounded bg-white px-2 py-1 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                  >
                  <span class="text-gray-500">个槽位</span>
                </label>
              </template>
            </div>
            <div v-if="restockAutoFillEmpty" class="text-[11px] text-gray-500 dark:text-gray-400">
              例：有 3 个主餐槽位但只填 1，则只自动保持 1 个主餐有菜（挑解锁等级最高的未上架菜品），其余空槽留空；不会自动回收已有菜槽。
            </div>

            <!-- 巡查间隔与北京时间时段 -->
            <div class="flex flex-wrap items-center gap-3 border-t border-amber-200/50 pt-2.5 dark:border-amber-800/30">
              <label class="inline-flex items-center gap-1.5 text-gray-700 dark:text-gray-200">
                <span>巡查补菜间隔</span>
                <input
                  v-model.number="restockIntervalMinutes"
                  type="number"
                  min="0"
                  max="1440"
                  step="5"
                  class="w-20 border border-gray-200 rounded bg-white px-2 py-1 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                >
                <span class="text-gray-500">分钟（0 = 每轮按阈值实时补）</span>
              </label>

              <label class="inline-flex cursor-pointer items-center gap-1.5 text-gray-700 dark:text-gray-200">
                <input v-model="restockWindowEnabled" type="checkbox" class="rounded">
                <span>限定补菜时段（北京时间）</span>
              </label>

              <div v-if="restockWindowEnabled" class="inline-flex items-center gap-1.5">
                <input
                  v-model="restockWindowStart"
                  type="time"
                  class="border border-gray-200 rounded bg-white px-2 py-1 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                >
                <span class="text-gray-400">至</span>
                <input
                  v-model="restockWindowEnd"
                  type="time"
                  class="border border-gray-200 rounded bg-white px-2 py-1 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                >
              </div>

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

        <div class="border-t border-gray-100 pt-3 dark:border-gray-700">
          <div class="mb-2 text-xs text-gray-500 font-semibold dark:text-gray-400">
            好友餐厅互动与偷师管理
          </div>
          <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
            <BaseSwitch :model-value="isAutoOn('restaurant_evict_learner', false)" label="保护期后驱逐偷师收学费" @update:model-value="v => toggleRestaurantAuto('restaurant_evict_learner', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_friend_clean', false)" label="帮好友清理餐厅垃圾" @update:model-value="v => toggleRestaurantAuto('restaurant_friend_clean', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_friend_mooch', false)" label="去好友餐厅蹭饭" @update:model-value="v => toggleRestaurantAuto('restaurant_friend_mooch', v)" />
            <BaseSwitch :model-value="isAutoOn('restaurant_study_dispatch', false)" label="自动派驻好友餐厅学艺" @update:model-value="v => toggleRestaurantAuto('restaurant_study_dispatch', v)" />
          </div>
        </div>

        <div class="border-t border-gray-100 pt-3 dark:border-gray-700">
          <div class="mb-2 flex items-center justify-between">
            <span class="text-xs text-gray-500 font-semibold dark:text-gray-400">餐厅活动自动领奖</span>
            <button type="button" class="text-xs text-amber-600 underline dark:text-amber-400" @click="goToRestaurantActivities">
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
      <div class="space-y-4">
        <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
          <div class="flex items-center justify-between">
            <div>
              <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
                餐厅任务与活跃宝箱
              </h3>
              <p class="text-xs text-gray-500 dark:text-gray-400">
                共 {{ tasksDetail?.total || 0 }} 项任务 · 可领任务 {{ tasksDetail?.taskClaimableCount || 0 }} · 可领宝箱 {{ tasksDetail?.activeClaimableCount || 0 }}
              </p>
            </div>
            <BaseButton
              size="sm"
              variant="primary"
              :loading="operating"
              :disabled="!(tasksDetail?.claimableCount)"
              @click="runAction('tasks', '/api/restaurant/tasks/claim', { action: 'claim_all' }, '一键领取餐厅任务与活跃宝箱')"
            >
              一键全领
            </BaseButton>
          </div>

          <div v-if="tasksDetail?.actives?.length" class="mt-3 space-y-2 border-t border-gray-100 pt-3 dark:border-gray-700">
            <div v-for="act in tasksDetail.actives" :key="act.type" class="space-y-1.5">
              <div class="text-xs text-gray-600 font-medium dark:text-gray-300">
                {{ act.typeLabel }}：当前 {{ act.progress }}
              </div>
              <div class="flex flex-wrap gap-2">
                <div
                  v-for="rew in act.rewards"
                  :key="rew.pointId"
                  class="flex items-center gap-2 rounded-lg border border-gray-100 px-2.5 py-1.5 text-xs dark:border-gray-700"
                >
                  <span>{{ rew.needProgress }}点：{{ formatRewards(rew.items) }}</span>
                  <BaseButton
                    v-if="rew.claimable"
                    size="sm"
                    variant="secondary"
                    :loading="operating"
                    @click="runAction('tasks', '/api/restaurant/tasks/claim', { action: 'claim_active', type: act.type, pointId: rew.pointId }, '领取活跃宝箱')"
                  >
                    领取
                  </BaseButton>
                  <span v-else class="text-gray-400">{{ rew.claimed ? '已领' : '未达' }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <h4 class="mb-2 text-sm text-gray-900 font-semibold dark:text-gray-100">
              每日任务 ({{ tasksDetail?.dailyTasks?.length || 0 }})
            </h4>
            <div class="space-y-2">
              <div
                v-for="task in (tasksDetail?.dailyTasks || [])"
                :key="task.id"
                class="flex items-center justify-between gap-2 rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
              >
                <div>
                  <div class="text-gray-800 dark:text-gray-200">{{ task.desc }}</div>
                  <div class="text-gray-500 dark:text-gray-400">
                    进度 {{ task.progress }}/{{ task.total }} · {{ formatRewards(task.rewards) }}
                  </div>
                </div>
                <BaseButton
                  v-if="task.canClaim"
                  size="sm"
                  variant="primary"
                  :loading="operating"
                  @click="runAction('tasks', '/api/restaurant/tasks/claim', { action: 'claim_task', taskId: task.id }, '领取每日任务')"
                >
                  领取
                </BaseButton>
                <span v-else class="text-gray-400">{{ task.claimed ? '已领' : '进行中' }}</span>
              </div>
              <div v-if="!(tasksDetail?.dailyTasks?.length)" class="text-xs text-gray-400">
                暂无每日任务
              </div>
            </div>
          </div>

          <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <h4 class="mb-2 text-sm text-gray-900 font-semibold dark:text-gray-100">
              成长任务 ({{ tasksDetail?.growthTasks?.length || 0 }})
            </h4>
            <div class="space-y-2">
              <div
                v-for="task in (tasksDetail?.growthTasks || [])"
                :key="task.id"
                class="flex items-center justify-between gap-2 rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
              >
                <div>
                  <div class="text-gray-800 dark:text-gray-200">{{ task.desc }}</div>
                  <div class="text-gray-500 dark:text-gray-400">
                    进度 {{ task.progress }}/{{ task.total }} · {{ formatRewards(task.rewards) }}
                  </div>
                </div>
                <BaseButton
                  v-if="task.canClaim"
                  size="sm"
                  variant="primary"
                  :loading="operating"
                  @click="runAction('tasks', '/api/restaurant/tasks/claim', { action: 'claim_task', taskId: task.id }, '领取成长任务')"
                >
                  领取
                </BaseButton>
                <span v-else class="text-gray-400">{{ task.claimed ? '已领' : '进行中' }}</span>
              </div>
              <div v-if="!(tasksDetail?.growthTasks?.length)" class="text-xs text-gray-400">
                暂无成长任务
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 4. 菜谱系统页 -->
    <template v-else-if="data && data.created && activeTab === 'recipes'">
      <div class="space-y-4">
        <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
                当前菜系：{{ recipes?.cuisineName || '未选' }}
              </h3>
              <p class="text-xs text-gray-500 dark:text-gray-400">
                已掌握 {{ recipes?.summary?.mastered || 0 }} / 可研发 {{ recipes?.summary?.researchable || 0 }} / 研发中 {{ recipes?.summary?.researching || 0 }} / 锁定 {{ recipes?.summary?.locked || 0 }}
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <BaseButton
                size="sm"
                variant="secondary"
                :loading="operating"
                @click="runAction('recipes', '/api/restaurant/recipes/action', { action: 'restock' }, '一键补菜')"
              >
                一键补菜
              </BaseButton>
              <select
                class="rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-700"
                :value="recipes?.cuisineId || 0"
                @change="runAction('recipes', '/api/restaurant/recipes/action', { action: 'select_cuisine', cuisineId: Number(($event.target as HTMLSelectElement).value) }, '切换菜系')"
              >
                <option disabled value="0">切换菜系</option>
                <option v-for="c in (recipes?.availableCuisines || [])" :key="c.id" :value="c.id">
                  {{ c.name }}
                </option>
              </select>
            </div>
          </div>

          <!-- 自动上菜与补菜策略快捷配置（与「自动开关」页实时同步） -->
          <div class="mt-3 rounded-lg border border-amber-200/70 bg-amber-50/40 p-3 text-xs space-y-2.5 dark:border-amber-800/40 dark:bg-amber-900/10">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-3">
                <span class="text-amber-800 font-semibold dark:text-amber-300">自动上菜与补菜控制</span>
                <BaseSwitch
                  :model-value="isAutoOn('restaurant_restock', false)"
                  label="自动补菜"
                  @update:model-value="v => toggleRestaurantAuto('restaurant_restock', v)"
                />
                <label class="inline-flex cursor-pointer items-center gap-1.5 text-gray-700 font-medium dark:text-gray-200">
                  <input v-model="restockAutoFillEmpty" type="checkbox" class="rounded">
                  <span>空槽自动上最高等级菜</span>
                </label>
              </div>
              <span class="text-[11px] text-gray-500 dark:text-gray-400">{{ restockRuleSummary }}</span>
            </div>
            <div class="flex flex-wrap items-center gap-3">
              <label class="inline-flex items-center gap-1.5 text-gray-700 dark:text-gray-200">
                <span>主餐槽位上限</span>
                <input
                  v-model.number="restockMainSlotLimit"
                  type="number"
                  min="0"
                  max="10"
                  step="1"
                  class="w-14 border border-gray-200 rounded bg-white px-2 py-1 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                >
                <span class="text-gray-500">个</span>
              </label>
              <label class="inline-flex items-center gap-1.5 text-gray-700 dark:text-gray-200">
                <span>配餐槽位上限</span>
                <input
                  v-model.number="restockSideSlotLimit"
                  type="number"
                  min="0"
                  max="10"
                  step="1"
                  class="w-14 border border-gray-200 rounded bg-white px-2 py-1 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                >
                <span class="text-gray-500">个</span>
              </label>
              <label class="inline-flex items-center gap-1.5 text-gray-700 dark:text-gray-200">
                <span>少于</span>
                <input
                  v-model.number="restockMinStockThreshold"
                  type="number"
                  min="0"
                  max="9999"
                  step="10"
                  class="w-16 border border-gray-200 rounded bg-white px-2 py-1 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                >
                <span class="text-gray-500">份补</span>
              </label>
              <label class="inline-flex items-center gap-1.5 text-gray-700 dark:text-gray-200">
                <span>主餐补</span>
                <input
                  v-model.number="restockMainAmount"
                  type="number"
                  min="0"
                  max="9999"
                  step="10"
                  class="w-16 border border-gray-200 rounded bg-white px-2 py-1 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                >
                <span class="text-gray-500">份</span>
              </label>
              <label class="inline-flex items-center gap-1.5 text-gray-700 dark:text-gray-200">
                <span>配餐补</span>
                <input
                  v-model.number="restockSideAmount"
                  type="number"
                  min="0"
                  max="9999"
                  step="10"
                  class="w-16 border border-gray-200 rounded bg-white px-2 py-1 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                >
                <span class="text-gray-500">份（0=满）</span>
              </label>
              <BaseButton
                size="sm"
                variant="primary"
                :loading="savingRestockConfig"
                @click="handleSaveRestockConfig"
              >
                保存策略
              </BaseButton>
            </div>
          </div>

          <!-- 菜槽换菜 / 回收 -->
          <div v-if="recipeAllSlots.length" class="mt-3 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3 text-xs dark:border-gray-700">
            <span class="text-gray-500">换菜上架：</span>
            <select v-model.number="selectedReplaceSlotId" class="border border-gray-200 rounded px-2 py-1 dark:border-gray-600 dark:bg-gray-700">
              <option :value="0">选择菜槽</option>
              <option v-for="s in recipeAllSlots.filter(x => x.unlocked)" :key="s.slotId" :value="s.slotId">
                {{ s.slotTypeLabel }} #{{ s.slotId }} (当前：{{ s.dishId > 0 ? (s.dishName || `#${s.dishId}`) : '空' }})
              </option>
            </select>
            <select v-model.number="selectedReplaceDishId" class="border border-gray-200 rounded px-2 py-1 dark:border-gray-600 dark:bg-gray-700">
              <option :value="0">选择已掌握菜品</option>
              <option v-for="d in masteredDishes" :key="d.dishId" :value="d.dishId">
                {{ d.dishName || `菜品 #${d.dishId}` }} ({{ d.dishType || '菜品' }}{{ d.unlockLevel ? ` · Lv.${d.unlockLevel}` : '' }} · 熟练度 {{ d.proficiency }})
              </option>
            </select>
            <BaseButton
              size="sm"
              variant="secondary"
              :loading="operating"
              :disabled="!selectedReplaceSlotId || !selectedReplaceDishId"
              @click="runAction('recipes', '/api/restaurant/recipes/action', { action: 'replace', slotId: selectedReplaceSlotId, dishId: selectedReplaceDishId }, '菜槽换菜')"
            >
              确认换菜
            </BaseButton>
          </div>

          <!-- 当前菜槽回收 -->
          <div v-if="recipeAllSlots.some(s => s.unlocked && s.dishId > 0 && s.remaining > 0)" class="mt-3 grid grid-cols-1 gap-2 border-t border-gray-100 pt-3 sm:grid-cols-2 dark:border-gray-700">
            <div
              v-for="slot in recipeAllSlots.filter(s => s.unlocked && s.dishId > 0 && s.remaining > 0)"
              :key="`rec-${slot.slotType}-${slot.slotId}`"
              class="flex items-center justify-between rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
            >
              <span>{{ slot.slotTypeLabel }} #{{ slot.slotId }} · {{ slot.dishName || `菜品 #${slot.dishId}` }}（库存 {{ slot.remaining }}）</span>
              <BaseButton
                size="sm"
                variant="secondary"
                :loading="operating"
                @click="runAction('recipes', '/api/restaurant/recipes/action', { action: 'recycle', slotId: slot.slotId, dishId: slot.dishId, count: slot.remaining }, `回收 ${slot.dishName || `#${slot.dishId}`}`)"
              >
                回收全部
              </BaseButton>
            </div>
          </div>
        </div>

        <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
          <h4 class="mb-3 text-sm text-gray-900 font-semibold dark:text-gray-100">
            菜谱列表 ({{ recipes?.recipes?.length || 0 }})
          </h4>
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div
              v-for="r in (recipes?.recipes || [])"
              :key="r.dishId"
              class="flex items-center justify-between gap-2 rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
            >
              <div>
                <div class="font-medium text-gray-800 dark:text-gray-200">
                  {{ r.dishName || `菜品 #${r.dishId}` }}
                  <span v-if="r.dishType" class="ml-1 rounded bg-gray-100 px-1 py-0.5 text-[11px] text-gray-600 dark:bg-gray-700 dark:text-gray-300">{{ r.dishType }}</span>
                  · <span class="text-amber-600 dark:text-amber-300">{{ r.stateLabel }}</span>
                </div>
                <div class="text-gray-500 dark:text-gray-400">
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
                  :loading="operating"
                  @click="runAction('recipes', '/api/restaurant/recipes/action', { action: 'research', dishId: r.dishId, knownIngredientIds: r.trial?.ingredientIds || [] }, `试配并研发 ${r.dishName || `#${r.dishId}`}`)"
                >
                  {{ r.ingredientCount ? '试配研发' : '研发' }}
                </BaseButton>
                <BaseButton
                  v-if="r.state === 4"
                  size="sm"
                  variant="secondary"
                  :loading="operating"
                  @click="runAction('recipes', '/api/restaurant/recipes/action', { action: 'speed_up', dishId: r.dishId, count: 1 }, `加速研发 ${r.dishName || `#${r.dishId}`}`)"
                >
                  加速×1
                </BaseButton>
                <BaseButton
                  v-if="r.trial?.canReveal"
                  size="sm"
                  variant="secondary"
                  :loading="operating"
                  @click="runAction('recipes', '/api/restaurant/recipes/action', { action: 'reveal', dishId: r.dishId }, `揭示配方 ${r.dishName || `#${r.dishId}`}`)"
                >
                  揭示配方
                </BaseButton>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 5. 工作与雇佣页 -->
    <template v-else-if="data && data.created && activeTab === 'staff'">
      <div class="space-y-4">
        <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
                在岗员工 ({{ staff?.staffs?.length || 0 }}/{{ staff?.maxStaffs || 0 }})
              </h3>
              <p class="text-xs text-gray-500 dark:text-gray-400">
                <span v-for="q in (staff?.quotas || [])" :key="q.job" class="mr-3">
                  {{ q.jobLabel }} {{ q.count }}/{{ q.max }}
                </span>
              </p>
            </div>
            <div class="flex gap-2">
              <BaseButton
                size="sm"
                variant="secondary"
                :loading="operating"
                @click="runAction('staff', '/api/restaurant/staff/action', { action: 'claim_wage' }, '领取打工薪水')"
              >
                领薪 ({{ staff?.unclaimedWageIds?.length || 0 }})
              </BaseButton>
              <BaseButton
                size="sm"
                variant="secondary"
                :loading="operating"
                @click="runAction('staff', '/api/restaurant/staff/action', { action: 'claim_reward' }, '领取雇佣奖励')"
              >
                领雇佣奖 ({{ staff?.unclaimedRewardIds?.length || 0 }})
              </BaseButton>
            </div>
          </div>

          <div v-if="staff?.staffs?.length" class="mt-3 space-y-2">
            <div
              v-for="s in staff.staffs"
              :key="s.employmentId"
              class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
            >
              <div>
                <span class="font-medium text-gray-800 dark:text-gray-200">{{ s.name }}</span>
                <span class="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200">{{ s.jobLabel }}</span>
              </div>
              <div class="flex items-center gap-1.5">
                <select
                  v-if="s.canChangeJob"
                  class="rounded border border-gray-200 px-1.5 py-1 text-xs dark:border-gray-600 dark:bg-gray-700"
                  :value="s.job"
                  @change="runAction('staff', '/api/restaurant/staff/action', { action: 'change_job', employmentId: s.employmentId, job: Number(($event.target as HTMLSelectElement).value) }, `调整 ${s.name} 岗位`)"
                >
                  <option :value="1">厨师</option>
                  <option :value="2">服务员</option>
                  <option :value="3">保安</option>
                </select>
                <BaseButton
                  size="sm"
                  variant="secondary"
                  :loading="operating"
                  @click="runAction('staff', '/api/restaurant/staff/action', { action: 'trust_check_start', employmentId: s.employmentId, option: 1 }, `对 ${s.name} 发起抽检`)"
                >
                  发起抽检
                </BaseButton>
                <BaseButton
                  size="sm"
                  variant="secondary"
                  :loading="operating"
                  @click="previewDismiss(s)"
                >
                  解雇
                </BaseButton>
              </div>
            </div>
          </div>
          <div v-else class="mt-3 text-xs text-gray-400">
            当前无在岗员工
          </div>
          <!-- 解雇预览二次确认条 -->
          <div v-if="dismissPreview" class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-200">
            <span>确认解雇 <strong>{{ dismissPreview.name }}</strong>？预计退还美食金币 {{ dismissPreview.refundCount }}（违约比例 {{ (dismissPreview.penaltyBp / 100).toFixed(0) }}%）</span>
            <div class="flex gap-1.5">
              <BaseButton size="sm" variant="primary" :loading="operating" @click="confirmDismiss">确认解雇</BaseButton>
              <BaseButton size="sm" variant="secondary" @click="dismissPreview = null">取消</BaseButton>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <!-- 我的打工 -->
          <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <h4 class="mb-2 text-sm text-gray-900 font-semibold dark:text-gray-100">
              我的打工中 ({{ staff?.activeEmployments?.length || 0 }})
            </h4>
            <div v-if="staff?.activeEmployments?.length" class="space-y-2">
              <div
                v-for="emp in staff.activeEmployments"
                :key="emp.employmentId"
                class="flex items-center justify-between rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
              >
                <div>
                  <div class="font-medium text-gray-800 dark:text-gray-200">{{ emp.shopName || emp.employerName }} · {{ emp.jobLabel }}</div>
                  <div class="text-gray-500 dark:text-gray-400">预计薪水 {{ emp.expectWage }}</div>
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
            <div v-else class="text-xs text-gray-400">
              当前未在好友餐厅打工
            </div>
            <!-- 辞职预览二次确认条 -->
            <div v-if="resignPreview" class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
              <span>确认辞去「{{ resignPreview.shopName }}」打工？预计损失薪水 {{ resignPreview.lostWage }}</span>
              <div class="flex gap-1.5">
                <BaseButton size="sm" variant="primary" :loading="operating" @click="confirmResign">确认辞职</BaseButton>
                <BaseButton size="sm" variant="secondary" @click="resignPreview = null">取消</BaseButton>
              </div>
            </div>
          </div>

          <!-- 候选员工招募 -->
          <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <div class="mb-2 flex items-center justify-between">
              <h4 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
                可雇佣候选人 ({{ staff?.candidates?.length || 0 }})
              </h4>
              <select v-model.number="selectedHireJob" class="rounded border border-gray-200 px-2 py-0.5 text-xs dark:border-gray-600 dark:bg-gray-700">
                <option :value="1">雇为厨师</option>
                <option :value="2">雇为服务员</option>
                <option :value="3">雇为保安</option>
              </select>
            </div>
            <div class="max-h-60 space-y-2 overflow-y-auto pr-1">
              <div
                v-for="c in (staff?.candidates || [])"
                :key="`${c.source}-${c.gid}-${c.cfgId}`"
                class="flex items-center justify-between rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
              >
                <div>
                  <div class="font-medium text-gray-800 dark:text-gray-200">{{ c.name }}</div>
                  <div class="text-gray-500 dark:text-gray-400">
                    {{ c.state === 1 ? '空闲可雇' : (c.state === 2 ? '工作中' : '冷却中') }}
                    <span v-if="c.hireCosts?.[0]"> · {{ c.hireCosts[0].tierName || `${Math.round(c.hireCosts[0].hireSec / 3600)}小时` }} · 起薪 {{ c.hireCosts[0].wage }}</span>
                  </div>
                </div>
                <BaseButton
                  size="sm"
                  variant="secondary"
                  :loading="operating"
                  :disabled="c.state !== 1"
                  @click="runAction('staff', '/api/restaurant/staff/action', {
                    action: 'hire',
                    source: c.source,
                    targetId: c.gid,
                    tierId: c.hireCosts?.[0]?.tierId || 1,
                    job: selectedHireJob,
                    cfgId: c.cfgId,
                  }, `雇佣 ${c.name}`)"
                >
                  雇佣
                </BaseButton>
              </div>
              <div v-if="!(staff?.candidates?.length)" class="text-xs text-gray-400">
                暂无候选员工
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 6. 装修与布局页 -->
    <template v-else-if="data && data.created && activeTab === 'build'">
      <div class="space-y-4">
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

        <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
          <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-700/50">
              <div class="text-xs text-gray-500 dark:text-gray-400">装扮等级 / 总分</div>
              <div class="mt-1 text-base font-semibold text-gray-900 dark:text-gray-100">
                Lv.{{ build?.score?.decorLevel || 0 }} · {{ build?.score?.totalScore || 0 }}
              </div>
            </div>
            <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-700/50">
              <div class="text-xs text-gray-500 dark:text-gray-400">家具分 / 扩建分 / 皮肤分</div>
              <div class="mt-1 text-sm font-semibold text-gray-900 dark:text-gray-100">
                {{ build?.score?.furnitureScore || 0 }} / {{ build?.score?.expansionScore || 0 }} / {{ build?.score?.skinScore || 0 }}
              </div>
            </div>
            <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-700/50">
              <div class="text-xs text-gray-500 dark:text-gray-400">当前餐厅面积</div>
              <div class="mt-1 text-base font-semibold text-gray-900 dark:text-gray-100">
                {{ Math.max(12, ((build?.expansion?.x || 14) >= 14 ? (build?.expansion?.x || 14) - 2 : 12 + (build?.expansion?.x || 0))) }} × {{ Math.max(12, ((build?.expansion?.y || 14) >= 14 ? (build?.expansion?.y || 14) - 2 : 12 + (build?.expansion?.y || 0))) }} 格（扩建 {{ build?.expansion?.count || 0 }} 次）
              </div>
            </div>
            <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-700/50">
              <div class="text-xs text-gray-500 dark:text-gray-400">已摆放 / 库存家具</div>
              <div class="mt-1 text-base font-semibold text-gray-900 dark:text-gray-100">
                {{ build?.placedFurnitures?.length || 0 }} / {{ build?.inventoryFurnitures?.length || 0 }}
              </div>
            </div>
          </div>

          <!-- 布局方案切换、重命名、购买与餐厅扩建 -->
          <div class="mt-3 space-y-2 border-t border-gray-100 pt-3 text-xs dark:border-gray-700">
            <div v-if="build?.layouts?.length" class="flex flex-wrap items-center gap-2">
              <span class="text-gray-500">布局方案：</span>
              <BaseButton
                v-for="ly in build.layouts"
                :key="ly.layoutId"
                size="sm"
                :variant="ly.active ? 'primary' : 'secondary'"
                :loading="operating"
                :disabled="ly.active"
                @click="runAction('build', '/api/restaurant/build/action', { action: 'switch_layout', layoutId: ly.layoutId }, `切换至 ${ly.name}`)"
              >
                {{ ly.name }}{{ ly.active ? ' (当前)' : '' }}
              </BaseButton>
              <select v-model.number="renameLayoutId" class="ml-2 rounded border border-gray-200 px-2 py-1 dark:border-gray-600 dark:bg-gray-700">
                <option :value="0">重命名方案</option>
                <option v-for="ly in build.layouts" :key="`rn-${ly.layoutId}`" :value="ly.layoutId">{{ ly.name }}</option>
              </select>
              <input v-if="renameLayoutId" v-model.trim="renameLayoutName" type="text" maxlength="10" placeholder="新方案名" class="w-28 rounded border border-gray-200 px-2 py-1 dark:border-gray-600 dark:bg-gray-700">
              <BaseButton v-if="renameLayoutId" size="sm" variant="secondary" :loading="operating" :disabled="!renameLayoutName" @click="submitRenameLayout">
                保存名称
              </BaseButton>
            </div>

            <!-- 待购买解锁布局方案 -->
            <div v-if="build?.layoutProducts?.some(p => !p.unlocked)" class="flex flex-wrap items-center gap-2">
              <span class="text-gray-500">解锁新方案：</span>
              <BaseButton
                v-for="prod in build.layoutProducts.filter(p => !p.unlocked)"
                :key="prod.layoutId"
                size="sm"
                variant="secondary"
                :loading="operating"
                @click="runAction('build', '/api/restaurant/build/action', { action: 'buy_layout', layoutId: prod.layoutId, expectedCosts: prod.buyCosts.map(c => ({ id: c.id, count: c.count })) }, `购买方案 #${prod.layoutId}`)"
              >
                购买方案 #{{ prod.layoutId }}（{{ formatRewards(prod.buyCosts) }}）
              </BaseButton>
            </div>

            <!-- 餐厅扩建 -->
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-gray-500">餐厅扩建：</span>
              <label class="flex items-center gap-1">X格<input v-model.number="expandX" type="number" min="0" max="10" class="w-14 rounded border border-gray-200 px-1.5 py-0.5 dark:border-gray-600 dark:bg-gray-700"></label>
              <label class="flex items-center gap-1">Y格<input v-model.number="expandY" type="number" min="0" max="10" class="w-14 rounded border border-gray-200 px-1.5 py-0.5 dark:border-gray-600 dark:bg-gray-700"></label>
              <BaseButton
                size="sm"
                variant="secondary"
                :loading="operating"
                :disabled="expandX <= 0 && expandY <= 0"
                @click="runAction('build', '/api/restaurant/build/action', { action: 'expand', xCells: expandX, yCells: expandY }, `餐厅扩建(+${expandX}x${expandY})`)"
              >
                确认扩建
              </BaseButton>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <!-- 已摆放家具升级 + 库存家具 -->
          <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <h4 class="mb-2 text-sm text-gray-900 font-semibold dark:text-gray-100">
              已摆放家具 ({{ build?.placedFurnitures?.length || 0 }})
            </h4>
            <div class="max-h-56 space-y-2 overflow-y-auto pr-1">
              <div
                v-for="f in (build?.placedFurnitures || [])"
                :key="f.instanceId"
                class="flex items-center justify-between rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
              >
                <div>
                  <span class="font-medium text-gray-800 dark:text-gray-200">{{ f.name }}</span>
                  <span class="ml-2 text-gray-500 dark:text-gray-400">Lv.{{ f.level }}</span>
                  <span v-if="f.zoneName" class="ml-2 rounded bg-gray-100 px-1 py-0.5 text-[11px] text-gray-600 dark:bg-gray-700 dark:text-gray-300">{{ f.zoneName }}</span>
                </div>
                <BaseButton
                  size="sm"
                  variant="secondary"
                  :loading="operating"
                  @click="runAction('build', '/api/restaurant/build/action', { action: 'upgrade_furniture', instanceId: f.instanceId }, `升级 ${f.name}`)"
                >
                  升级
                </BaseButton>
              </div>
              <div v-if="!(build?.placedFurnitures?.length)" class="text-xs text-gray-400">
                暂无已摆放家具
              </div>
            </div>
            <div v-if="build?.inventoryFurnitures?.length" class="mt-3 border-t border-gray-100 pt-3 dark:border-gray-700">
              <h5 class="mb-1.5 text-xs text-gray-500 font-medium dark:text-gray-400">
                库存家具 ({{ build.inventoryFurnitures.length }})
              </h5>
              <div class="max-h-36 flex flex-wrap gap-1.5 overflow-y-auto text-xs">
                <span v-for="inv in build.inventoryFurnitures" :key="inv.instanceId" class="rounded bg-gray-100 px-2 py-1 dark:bg-gray-700">
                  {{ inv.name }} Lv.{{ inv.level }}
                </span>
              </div>
            </div>
          </div>

          <!-- 家具/皮肤购买商店 -->
          <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <h4 class="mb-2 text-sm text-gray-900 font-semibold dark:text-gray-100">
              装修商店 · 家具 ({{ build?.furnitureGoods?.length || 0 }}) / 皮肤 ({{ build?.skinGoods?.length || 0 }})
            </h4>
            <div class="max-h-72 space-y-2 overflow-y-auto pr-1">
              <div
                v-for="g in [...(build?.furnitureGoods || []), ...(build?.skinGoods || [])]"
                :key="`${g.kind}-${g.goodsId}`"
                class="flex items-center justify-between gap-2 rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
              >
                <div>
                  <span class="font-medium text-gray-800 dark:text-gray-200">{{ g.name }}</span>
                  <span class="ml-1 rounded bg-gray-100 px-1 py-0.5 text-[11px] text-gray-500 dark:bg-gray-700 dark:text-gray-300">{{ g.kind === 'skin' ? '皮肤' : '家具' }}</span>
                  <div class="text-gray-500 dark:text-gray-400">
                    价格 {{ g.price }} · 已购 {{ g.boughtNum }}{{ g.limitCount > 0 ? `/${g.limitCount}` : '' }}
                  </div>
                </div>
                <BaseButton
                  v-if="g.canBuy"
                  size="sm"
                  variant="secondary"
                  :loading="operating"
                  @click="runAction('build', '/api/restaurant/build/action', { action: 'buy_furniture_good', goodsId: g.goodsId, itemId: g.itemId, kind: g.kind, num: 1, price: g.price }, `购买 ${g.name}`)"
                >
                  购买
                </BaseButton>
                <span v-else class="text-gray-400">{{ g.owned ? '已拥有' : (g.soldOut ? '已售罄' : '未解锁') }}</span>
              </div>
              <div v-if="!((build?.furnitureGoods?.length || 0) + (build?.skinGoods?.length || 0))" class="text-xs text-gray-400">
                暂无可售装修商品
              </div>
            </div>
          </div>
        </div>

        <!-- 装扮等级加成 -->
        <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
          <h4 class="mb-2 text-sm text-gray-900 font-semibold dark:text-gray-100">
            装扮等级加成 ({{ build?.levelRewards?.length || 0 }})
          </h4>
          <div class="max-h-56 grid grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
            <div
              v-for="lv in (build?.levelRewards || [])"
              :key="lv.level"
              class="flex items-center justify-between rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
            >
              <div>
                <span class="font-medium text-gray-800 dark:text-gray-200">Lv.{{ lv.level }}（{{ lv.requiredScore }}分）</span>
                <span class="ml-2 text-gray-500 dark:text-gray-400">
                  {{ lv.buffs.map(b => `${b.typeLabel}+${b.effectValue}`).join('，') || '无' }}
                </span>
              </div>
              <span :class="lv.reached ? 'text-green-600' : 'text-gray-400'">
                {{ lv.reached ? '已生效' : '未达到' }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 7. 学艺/偷师独立页 -->
    <template v-else-if="data && data.created && activeTab === 'study'">
      <div class="space-y-4">
        <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <!-- 我的外派学艺 -->
          <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <h3 class="mb-2 text-sm text-gray-900 font-semibold dark:text-gray-100">
              我的外派学艺 ({{ study?.dispatches?.length || 0 }})
            </h3>
            <div v-if="study?.dispatches?.length" class="space-y-2">
              <div
                v-for="d in study.dispatches"
                :key="d.dispatchId"
                class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
              >
                <div>
                  <div class="font-medium text-gray-800 dark:text-gray-200">
                    {{ d.dishName }} · <span class="text-amber-600 dark:text-amber-300">{{ d.stateLabel }}</span>
                  </div>
                  <div class="text-gray-500 dark:text-gray-400">
                    好友 #{{ d.hostGid }} · 已学 {{ Math.floor(d.learnedSec / 60) }}/{{ Math.floor(d.planStudySec / 60) }} 分钟 · 熟练度 +{{ d.pendingProficiency || d.gainedProficiency || d.expectedProficiency }}
                  </div>
                </div>
                <div class="flex gap-1.5">
                  <BaseButton
                    v-if="d.canRecall"
                    size="sm"
                    variant="secondary"
                    :loading="operating"
                    @click="runAction('study', '/api/restaurant/study/action', { action: 'recall', dispatchId: d.dispatchId }, `召回学艺 ${d.dishName}`)"
                  >
                    召回
                  </BaseButton>
                  <BaseButton
                    v-if="d.canPayTuition"
                    size="sm"
                    variant="primary"
                    :loading="operating"
                    @click="runAction('study', '/api/restaurant/study/action', { action: 'pay_tuition', dispatchId: d.dispatchId }, `交学费保熟练度 ${d.dishName}`)"
                  >
                    交学费({{ d.tuition ? `${d.tuition.name}×${d.tuition.count}` : '' }})
                  </BaseButton>
                </div>
              </div>
            </div>
            <div v-else class="text-xs text-gray-400">
              暂无外派学艺记录
            </div>
          </div>

          <!-- 本店来访偷师者 -->
          <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <div class="mb-2 flex items-center justify-between">
              <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
                来访偷师访客 ({{ study?.hostLearners?.length || 0 }})
              </h3>
              <span v-if="study?.dailyTuitionCap?.count" class="text-xs text-gray-500 dark:text-gray-400">
                今日学费 {{ study.dailyTuitionEarned?.count || 0 }} / {{ study.dailyTuitionCap.count }}
              </span>
            </div>
            <div v-if="study?.hostLearners?.length" class="space-y-2">
              <div
                v-for="lr in study.hostLearners"
                :key="lr.dispatchId"
                class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
              >
                <div>
                  <div class="font-medium text-gray-800 dark:text-gray-200">{{ lr.name }} · {{ lr.dishName }}</div>
                  <div class="text-gray-500 dark:text-gray-400">
                    {{ lr.inProtection ? '保护期内' : '可驱逐收学费' }}
                    <span v-if="lr.payableTuition"> · 学费 {{ lr.payableTuition.name }}×{{ lr.payableTuition.count }}</span>
                  </div>
                </div>
                <div class="flex gap-1.5">
                  <BaseButton
                    v-if="lr.canEvict"
                    size="sm"
                    variant="primary"
                    :loading="operating"
                    @click="runAction('study', '/api/restaurant/study/action', { action: 'evict', learnerGid: lr.learnerGid, dispatchId: lr.dispatchId }, `驱逐 ${lr.name}`)"
                  >
                    驱逐收学费
                  </BaseButton>
                  <BaseButton
                    v-if="lr.canExpose"
                    size="sm"
                    variant="secondary"
                    :loading="operating"
                    @click="runAction('study', '/api/restaurant/study/action', { action: 'expose', learnerGid: lr.learnerGid, dispatchId: lr.dispatchId }, `揭发 ${lr.name}`)"
                  >
                    揭发
                  </BaseButton>
                </div>
              </div>
            </div>
            <div v-else class="text-xs text-gray-400">
              当前无偷师访客
            </div>
          </div>
        </div>

        <!-- 好友餐厅学艺候选 -->
        <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
          <h3 class="mb-2 text-sm text-gray-900 font-semibold dark:text-gray-100">
            可学艺/互动好友餐厅 ({{ study?.studyFriends?.length || 0 }})
          </h3>
          <div v-if="study?.studyFriends?.length" class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div
              v-for="f in study.studyFriends"
              :key="f.gid"
              class="flex items-center justify-between rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
            >
              <div>
                <div class="font-medium text-gray-800 dark:text-gray-200">{{ f.name }}（Lv.{{ f.restaurantLevel }}）</div>
                <div class="text-gray-500 dark:text-gray-400">
                  {{ f.canStudy ? '可学艺' : '' }} {{ f.canMooch ? '可蹭饭' : '' }} {{ f.canCleanTrash ? '可清垃圾' : '' }}
                </div>
              </div>
              <BaseButton
                v-if="f.canStudy"
                size="sm"
                variant="secondary"
                :loading="operating"
                @click="loadStudyCandidates(f)"
              >
                查可学菜品
              </BaseButton>
            </div>
          </div>
          <div v-else class="text-xs text-gray-400">
            暂无可学艺好友餐厅
          </div>

          <div v-if="studyCandidatesHost" class="mt-3 space-y-2 border-t border-gray-100 pt-3 dark:border-gray-700">
            <div class="flex items-center justify-between text-xs">
              <span class="font-medium text-gray-800 dark:text-gray-200">{{ studyCandidatesHost.name }} 餐厅可学菜谱 ({{ studyCandidatesHost.candidates.length }})</span>
              <BaseButton size="sm" variant="secondary" @click="studyCandidatesHost = null">关闭</BaseButton>
            </div>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div
                v-for="c in studyCandidatesHost.candidates"
                :key="c.dishId"
                class="flex items-center justify-between rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
              >
                <div>
                  <span class="font-medium text-gray-800 dark:text-gray-200">{{ c.dishName }}</span>
                  <span v-if="c.isMyCuisine" class="ml-1 rounded bg-emerald-100 px-1 py-0.5 text-[11px] text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">本菜系</span>
                  <div class="text-gray-500 dark:text-gray-400">熟练度 {{ c.totalProficiency }}/{{ c.proficiencyCap }} · 预计 {{ Math.round(c.planStudySec / 60) }} 分钟</div>
                </div>
                <BaseButton
                  size="sm"
                  variant="primary"
                  :loading="operating"
                  @click="runAction('study', '/api/restaurant/study/action', { action: 'dispatch', hostGid: studyCandidatesHost.gid, dishId: c.dishId }, `派驻学艺 ${c.dishName}`)"
                >
                  派驻学艺
                </BaseButton>
              </div>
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
          class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800"
        >
          <h3 class="mb-3 text-sm text-gray-900 font-semibold dark:text-gray-100">
            {{ section.title }} ({{ section.list.length }})
          </h3>
          <div v-if="section.list.length" class="space-y-2">
            <div
              v-for="g in section.list"
              :key="`${g.slotType}-${g.goodsId}`"
              class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
            >
              <div>
                <div class="font-medium text-gray-800 dark:text-gray-200">
                  {{ g.name }}
                  <span v-if="g.isFree && !g.isAd" class="ml-1 rounded bg-emerald-100 px-1 py-0.5 text-[11px] text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">免费</span>
                  <span v-else-if="g.isAd" class="ml-1 rounded bg-gray-100 px-1 py-0.5 text-[11px] text-gray-500 dark:bg-gray-700 dark:text-gray-300">广告</span>
                </div>
                <div class="text-gray-500 dark:text-gray-400">
                  内容：{{ formatRewards(g.rewards) }}
                  <span v-if="g.price"> · 价格：{{ g.price.name }}×{{ g.price.count }}</span>
                  <span v-if="g.limitCount > 0"> · 限购 {{ g.boughtCount }}/{{ g.limitCount }}</span>
                </div>
              </div>
              <BaseButton
                v-if="g.canBuy"
                size="sm"
                :variant="g.isFree ? 'primary' : 'secondary'"
                :loading="operating"
                @click="runAction('mall', '/api/restaurant/mall/buy', { goodsId: g.goodsId, count: 1 }, `${g.isFree ? '领取' : '购买'} ${g.name}`)"
              >
                {{ g.isFree ? '免费领取' : '购买' }}
              </BaseButton>
              <span v-else class="text-gray-400">{{ g.isAd ? '需游戏内看广告' : '已售罄' }}</span>
            </div>
          </div>
          <div v-else class="text-xs text-gray-400">
            暂无在售商品
          </div>
        </div>
      </div>
    </template>

    <!-- 7. 餐厅独立仓库与外卖页 -->
    <template v-else-if="data && data.created && activeTab === 'bag'">
      <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
              餐厅仓库（格位 {{ bag?.currGridNum || 0 }} / {{ bag?.maxGridNum || 0 }}）
            </h3>
            <div v-if="bag?.virtualItems?.length" class="mt-1 flex flex-wrap gap-3 text-xs text-gray-500 dark:text-gray-400">
              <span v-for="v in bag.virtualItems" :key="v.id">{{ v.name }}：{{ v.count }}</span>
            </div>
          </div>
          <div v-if="bag?.tabs?.length" class="flex flex-wrap gap-1.5">
            <button
              type="button"
              class="rounded px-2.5 py-1 text-xs"
              :class="selectedBagTabId === 0 ? 'bg-amber-500 text-white' : 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200'"
              @click="selectBagTab(0)"
            >
              全部
            </button>
            <button
              v-for="t in bag.tabs"
              :key="t.tabId"
              type="button"
              class="rounded px-2.5 py-1 text-xs"
              :class="selectedBagTabId === t.tabId ? 'bg-amber-500 text-white' : 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200'"
              @click="selectBagTab(t.tabId)"
            >
              {{ t.tabName }} ({{ t.itemCount }})
            </button>
          </div>
        </div>

        <div v-if="bag?.physicalItems?.length" class="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div
            v-for="item in bag.physicalItems"
            :key="`${item.id}-${item.uid}`"
            class="flex items-center justify-between gap-2 rounded-lg border border-gray-100 px-3 py-2 text-xs dark:border-gray-700"
          >
            <div>
              <div class="font-medium text-gray-800 dark:text-gray-200">
                {{ item.name }} × {{ item.count }}
                <span v-if="item.isTakeout" class="ml-1 rounded bg-emerald-100 px-1 py-0.5 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">外卖</span>
              </div>
              <div v-if="item.desc" class="text-gray-500 dark:text-gray-400">{{ item.desc }}</div>
            </div>
            <div class="flex gap-1.5">
              <BaseButton
                v-if="item.canUse"
                size="sm"
                variant="secondary"
                :loading="operating"
                @click="runAction('bag', '/api/restaurant/bag/use', { itemId: item.id, count: 1 }, `使用 ${item.name}`)"
              >
                {{ item.isTakeout ? '发外卖' : '使用' }}
              </BaseButton>
              <BaseButton
                v-if="item.canSell"
                size="sm"
                variant="secondary"
                :loading="operating"
                @click="runAction('bag', '/api/restaurant/bag/sell', { itemId: item.id, count: 1, uid: item.uid }, `出售 ${item.name}`)"
              >
                售×1
              </BaseButton>
            </div>
          </div>
        </div>
        <div v-else class="mt-4 text-xs text-gray-400">
          餐厅仓库暂无实体道具
        </div>
      </div>
    </template>
  </div>
</template>
