<script setup lang="ts">
import type { PastureQuote } from '@/stores/pasture'
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { useAccountStore } from '@/stores/account'
import { usePastureStore } from '@/stores/pasture'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'

/**
 * 牧场面板。
 *
 * 结构和 FarmPanel 对齐：卡片头 + 药丸汇总 + 内容区，
 * 这样「我的农场 / 我的牧场」两个 tab 看起来是一套东西。
 */

const accountStore = useAccountStore()
const pastureStore = usePastureStore()
const statusStore = useStatusStore()
const toast = useToastStore()

const { currentAccountId } = storeToRefs(accountStore)
const { realtimeConnected } = storeToRefs(statusStore)
const {
  summary,
  animals,
  shelves,
  hazards,
  emptySlots,
  updatedAt,
  loading,
  operating,
  error,
  lastActions,
  tasks,
  taskSummary,
  taskLoading,
  ledger,
  lab,
  labLoading,
  labResearching,
} = storeToRefs(pastureStore)

const selectedLabAnimalId = ref<number>(60001)
const labAnimalOptions = computed(() =>
  (lab.value?.animals || []).map(item => ({
    value: item.id,
    label: item.name,
    group: item.categoryLabel || (item.id >= 70000 ? '棚类' : '窝类'),
    hint: `#${item.id}`,
  })),
)
const lastLabReward = ref<{ animalName: string, rewardName: string, count: number } | null>(null)
const pendingPaidLabConfirm = ref(false)

/** 牧场变化慢，20 秒轮询足够，也不会和 bot 抢请求预算 */
const POLL_MS = 20_000

const connected = computed(() => !!realtimeConnected.value)
const hasData = computed(() => summary.value.capacity > 0)

const pills = computed(() => [
  {
    key: 'animals',
    icon: 'i-carbon-home',
    label: `栏位 ${summary.value.animals}/${summary.value.capacity}`,
    cls: 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300',
  },
  {
    key: 'harvest',
    icon: 'i-carbon-crop-growth',
    label: `可收 ${summary.value.harvestable}`,
    cls: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400',
  },
  {
    key: 'feed',
    icon: 'i-carbon-wheat',
    label: `待喂 ${summary.value.needFeed}`,
    cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  },
  {
    key: 'clean',
    icon: 'i-carbon-warning',
    label: `灾害 ${summary.value.needClean}`,
    cls: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
  },
  {
    key: 'grass',
    icon: 'i-carbon-sprout',
    label: `牧草 ${summary.value.grassAmount}`,
    cls: summary.value.grassLow
      ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400'
      : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
  },
  {
    key: 'task',
    icon: 'i-carbon-task',
    label: `任务 ${taskSummary.value.claimable}/${taskSummary.value.total}`,
    cls: taskSummary.value.claimable > 0
      ? 'bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300'
      : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300',
  },
])

const ops = [
  { op: 'harvest', icon: 'i-carbon-crop-growth', label: '收获', hint: '收取货架副产品与成熟出栏动物' },
  { op: 'clean', icon: 'i-carbon-clean', label: '清理', hint: '清除虫与杂草' },
  { op: 'stroke', icon: 'i-carbon-touch-1', label: '抚摸', hint: '抚摸推进动物产出' },
  { op: 'refill', icon: 'i-carbon-add-alt', label: '补栏', hint: '把背包里的动物放进空栏' },
  { op: 'grass', icon: 'i-carbon-sprout', label: '补草', hint: '给牧草机加料' },
]

function hazardTypeLabel(hazardType?: number) {
  if (hazardType === 1)
    return '杂草'
  if (hazardType === 2)
    return '害虫'
  return '牧场灾害'
}

function animalCardAccent(animal: any) {
  if (animal.canHarvest)
    return 'border-emerald-400/50 bg-emerald-500/8'
  if (animal.grassBlocked)
    return 'border-rose-400/50 bg-rose-500/8'
  if (animal.canDeliver)
    return 'border-[var(--theme-primary)]/40 bg-[var(--accent-soft)]'
  return ''
}

/**
 * 直接动作：全部走「报价 → 确认 → 执行」两段式。
 * 后端会重新报价并比对签名，所以这里看到的费用就是实际要付的费用；
 * 状态变了会报「牧场状态、商品或费用已变化」，不会闷头扣钱。
 */
const directOps = [
  { action: 'harvest', input: { all: true }, icon: 'i-carbon-crop-growth', label: '一键收获' },
  { action: 'produce', input: { all: true }, icon: 'i-carbon-play-outline', label: '一键生产' },
  { action: 'clean', input: {}, icon: 'i-carbon-clean', label: '一键清理' },
  { action: 'sell', input: { all: true }, icon: 'i-carbon-currency-yen', label: '出售产物' },
  { action: 'claimTasks', input: { all: true }, icon: 'i-carbon-task-complete', label: '领任务' },
  { action: 'claimIllustrated', input: { kind: 'normal' }, icon: 'i-carbon-book', label: '图鉴奖励' },
  { action: 'claimDailyShare', input: {}, icon: 'i-carbon-share', label: '每日分享' },
]

/** 待确认的报价（非空时显示确认弹层） */
const pendingQuote = ref<PastureQuote | null>(null)
const pendingInput = ref<Record<string, unknown>>({})
const quoting = ref(false)

/** 角标优先级：可出栏 > 待生产 > 缺草 > 生产中 > 阶段名 */
function animalTone(animal: any) {
  if (animal.canHarvest)
    return { label: '可出栏', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' }
  if (animal.canDeliver)
    return { label: '待生产', cls: 'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300' }
  if (animal.grassBlocked)
    return { label: '缺草', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300' }
  if (animal.producing)
    return { label: '生产中', cls: 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300' }
  if (animal.canFeed)
    return { label: '待投喂', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300' }
  return { label: animal.stageName, cls: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300' }
}

const TASK_CATEGORY_LABEL: Record<string, string> = {
  pasture_growth: '成长',
  pasture_daily: '每日',
  pasture_side: '支线',
}

function formatRemain(sec: number) {
  if (!sec || sec <= 0)
    return ''
  if (sec < 60)
    return `${sec} 秒`
  if (sec < 3600)
    return `${Math.floor(sec / 60)} 分`
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  return m > 0 ? `${h} 时 ${m} 分` : `${h} 时`
}

function formatTime(ms: number) {
  if (!ms)
    return '—'
  return new Date(ms).toLocaleTimeString('zh-CN', { hour12: false })
}

async function refresh(showError = true) {
  if (!currentAccountId.value || !connected.value)
    return
  await pastureStore.fetchPasture(currentAccountId.value)
  if (showError && error.value)
    toast.add(error.value, 'error')
}

async function refreshTasks() {
  if (!currentAccountId.value || !connected.value)
    return
  await pastureStore.fetchTasks(currentAccountId.value)
}

async function refreshLab() {
  if (!currentAccountId.value || !connected.value)
    return
  await pastureStore.fetchLab(currentAccountId.value)
  const list = lab.value?.animals || []
  const firstAnimal = list[0]
  if (firstAnimal && !list.some(a => a.id === selectedLabAnimalId.value))
    selectedLabAnimalId.value = firstAnimal.id
}

async function executeLabResearch() {
  if (!currentAccountId.value || labResearching.value || !selectedLabAnimalId.value)
    return
  pendingPaidLabConfirm.value = false
  const result = await pastureStore.researchAnimal(currentAccountId.value, selectedLabAnimalId.value)
  if (!result) {
    toast.add(error.value || '育种室培育失败', 'error')
    return
  }
  if (result.reward) {
    lastLabReward.value = {
      animalName: result.animalName,
      rewardName: result.reward.name,
      count: result.reward.count,
    }
    toast.add(`育种室获得：${result.reward.name} ×${result.reward.count}`, 'success')
  }
  else {
    toast.add(`已完成「${result.animalName}」培育`, 'success')
  }
}

function handleLabResearchClick() {
  if (!lab.value || !lab.value.available)
    return
  if ((lab.value.freeRemain || 0) > 0) {
    void executeLabResearch()
    return
  }
  if ((lab.value.buyRemain || 0) > 0) {
    pendingPaidLabConfirm.value = true
  }
}

async function runOp(op: string) {
  if (!currentAccountId.value || operating.value)
    return
  const result = await pastureStore.operate(currentAccountId.value, op)
  if (!result) {
    if (error.value)
      toast.add(error.value, 'error')
    return
  }
  if (result.actions && result.actions.length > 0)
    toast.add(`牧场执行：${result.actions.join(' → ')}`, 'success')
  else
    toast.add('牧场当前没有需要做的操作', 'info')
  // 收获/投喂会推进任务进度，顺手刷一次
  void refreshTasks()
}

async function claimTasks() {
  if (!currentAccountId.value || taskLoading.value)
    return
  const claimed = await pastureStore.claimTasks(currentAccountId.value)
  toast.add(claimed > 0 ? `已领取 ${claimed} 个牧场任务` : '没有可领取的牧场任务', claimed > 0 ? 'success' : 'info')
}

/** 第一段：报价。skipped 直接提示，不弹确认。 */
async function requestAction(action: string, input: Record<string, unknown> = {}) {
  if (!currentAccountId.value || operating.value || quoting.value)
    return
  quoting.value = true
  try {
    const quote = await pastureStore.quoteAction(currentAccountId.value, action, input)
    if (!quote) {
      if (error.value)
        toast.add(error.value, 'error')
      return
    }
    if (quote.skipped) {
      toast.add(quote.message || '当前没有可执行的操作', 'info')
      return
    }
    pendingInput.value = input
    pendingQuote.value = quote
  }
  finally {
    quoting.value = false
  }
}

/** 第二段：带签名执行 */
async function confirmAction() {
  const quote = pendingQuote.value
  if (!quote || !currentAccountId.value)
    return
  const result = await pastureStore.operateAction(
    currentAccountId.value,
    quote.action,
    pendingInput.value,
    quote.expected.signature,
  )
  pendingQuote.value = null
  if (!result) {
    if (error.value)
      toast.add(error.value, 'error')
    return
  }
  if (result.status === 'skipped') {
    toast.add(quote.message || '当前没有可执行的操作', 'info')
    return
  }
  const gained = (result.rewards || []).map(r => `${r.name}×${r.count}`).join('、')
  toast.add(gained ? `${quote.label}完成：${gained}` : `${quote.label}完成`, 'success')
  void refreshTasks()
}

function cancelQuote() {
  pendingQuote.value = null
}

function handleQuoteEsc(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && pendingQuote.value)
    cancelQuote()
}

/** 待核对操作：人工核对后解除保护，否则同一目标不允许再次提交 */
async function ackOne(id: string) {
  if (!currentAccountId.value)
    return
  const ok = await pastureStore.acknowledge(currentAccountId.value, id)
  toast.add(ok ? '已解除该操作的保护' : (error.value || '解除失败'), ok ? 'success' : 'error')
}

const { pause, resume } = useIntervalFn(() => refresh(false), POLL_MS, { immediate: false })

onMounted(() => {
  window.addEventListener('keydown', handleQuoteEsc)
  void refresh()
  void refreshTasks()
  void refreshLab()
  void pastureStore.fetchLedger(currentAccountId.value)
  resume()
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleQuoteEsc)
})

watch(currentAccountId, () => {
  pastureStore.clearPastureData()
  lastLabReward.value = null
  pendingPaidLabConfirm.value = false
  void refresh()
  void refreshTasks()
  void refreshLab()
  void pastureStore.fetchLedger(currentAccountId.value)
})

watch(connected, (value) => {
  if (value) {
    void refresh()
    void refreshTasks()
    void refreshLab()
  }
  else {
    pause()
  }
})
</script>

<template>
  <div class="page-stack pasture-panel">
    <!-- 卡片头 -->
    <div class="page-heading-row">
      <div>
        <h3 class="flex items-center gap-2 text-lg font-bold">
          <div class="i-carbon-home text-xl" />
          牧场详情
        </h3>
        <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
          动物、货架、灾害与牧草，和农场共用同一条连接。
          <span v-if="updatedAt">更新于 {{ formatTime(updatedAt) }}</span>
        </p>
      </div>
      <div class="action-row grid grid-cols-2 gap-2 md:flex md:flex-wrap">
        <BaseButton
          size="sm"
          variant="primary"
          :loading="operating"
          :disabled="!connected || operating"
          @click="runOp('all')"
        >
          <span class="i-carbon-play mr-1" />
          一键执行
        </BaseButton>
        <BaseButton
          size="sm"
          variant="secondary"
          :loading="loading"
          :disabled="loading"
          @click="refresh()"
        >
          <span class="i-carbon-renew mr-1" />
          刷新
        </BaseButton>
      </div>
    </div>

    <!-- 药丸汇总 -->
    <div class="pasture-counts">
      <div
        v-for="pill in pills"
        :key="pill.key"
        class="flex items-center gap-1.5 rounded-full px-3 py-1"
        :class="pill.cls"
      >
        <div :class="pill.icon" />
        <span class="font-medium">{{ pill.label }}</span>
      </div>
    </div>

    <!-- 未连接 -->
    <div
      v-if="!connected"
      class="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-200"
    >
      账号未连接，牧场数据不可用。等登录恢复后会自动刷新。
    </div>

    <div class="module-card">
      <!-- 空态 -->
      <div
        v-if="!hasData && !loading"
        class="border border-gray-300 rounded-lg border-dashed px-6 py-10 text-center text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400"
      >
        还没有牧场数据。进一次游戏里的牧场，或点上面的「刷新」。
      </div>

      <template v-else>
        <!-- 待核对操作：结果未知的写操作，必须先人工核对 -->
        <div
          v-if="ledger.length"
          class="mb-4 border border-amber-300 rounded-lg bg-amber-50 p-3 text-xs dark:border-amber-700 dark:bg-amber-900/20"
        >
          <div class="mb-2 flex items-center gap-1.5 text-amber-800 font-semibold dark:text-amber-200">
            <div class="i-carbon-warning-alt" />
            有 {{ ledger.length }} 个操作结果未确认
          </div>
          <div
            v-for="entry in ledger"
            :key="entry.id"
            class="mb-1.5 flex flex-wrap items-center justify-between gap-2 rounded bg-white/60 px-2 py-1.5 dark:bg-gray-800/60"
          >
            <span class="text-amber-900 dark:text-amber-100">
              {{ entry.label }} · {{ entry.message }}
            </span>
            <button
              class="rounded bg-amber-600 px-2 py-1 text-white transition hover:bg-amber-700"
              @click="ackOne(entry.id)"
            >
              核对完成
            </button>
          </div>
        </div>

        <!-- 直接动作（报价 → 确认 → 执行）与单项操作（统一克制的次级按钮，主操作仅留顶部「一键执行」） -->
        <div class="mb-4 space-y-2.5">
          <div class="flex flex-wrap gap-2">
            <BaseButton
              v-for="item in directOps"
              :key="item.action"
              size="sm"
              variant="secondary"
              :disabled="!connected || operating || quoting"
              @click="requestAction(item.action, item.input)"
            >
              <span :class="item.icon" class="mr-1" />
              <span>{{ item.label }}</span>
            </BaseButton>
          </div>

          <div class="flex flex-wrap items-center gap-2 border-t border-[var(--surface-border)] pt-2.5">
            <span class="text-xs text-[var(--muted-text)]">单项快捷：</span>
            <BaseButton
              v-for="item in ops"
              :key="item.op"
              size="sm"
              variant="secondary"
              :disabled="!connected || operating"
              :title="item.hint"
              @click="runOp(item.op)"
            >
              <span :class="item.icon" class="mr-1 text-[var(--accent-ink)]" />
              <span>{{ item.label }}</span>
            </BaseButton>
          </div>
        </div>
        <p v-if="lastActions.length" class="mb-4 text-xs text-[var(--text-secondary)]">
          上次：{{ lastActions.join(' → ') }}
        </p>

        <!-- 动物 -->
        <section v-if="animals.length" class="mb-4">
          <h4 class="mb-2.5 flex items-center gap-2 text-sm text-[var(--theme-text)] font-semibold">
            <div class="i-carbon-home text-[var(--accent-ink)]" />
            动物 <span class="text-[var(--muted-text)] font-normal">({{ animals.length }})</span>
          </h4>
          <div class="grid grid-cols-1 gap-3 lg:grid-cols-3 sm:grid-cols-2 xl:grid-cols-4">
            <div
              v-for="animal in animals"
              :key="`${animal.ranchInstId}-${animal.animalInstId}`"
              class="ui-subtle-panel border border-transparent p-3.5 transition-colors"
              :class="animalCardAccent(animal)"
            >
              <div class="flex items-start justify-between gap-2">
                <div>
                  <div class="text-[var(--theme-text)] font-semibold">
                    {{ animal.name }}
                  </div>
                  <div class="text-xs text-[var(--muted-text)] tabular-nums">
                    栏位 {{ animal.slotIndex }}
                    <span v-if="animal.mutation && animal.mutation.tier">
                      · 品阶 {{ animal.mutation.tier }}
                    </span>
                  </div>
                </div>
                <span
                  class="rounded-full px-2 py-0.5 text-[11px] font-medium"
                  :class="animalTone(animal).cls"
                >
                  {{ animalTone(animal).label }}
                </span>
              </div>
              <div class="mt-2.5 text-xs text-[var(--text-secondary)] space-y-1 tabular-nums">
                <div v-if="animal.readyInSec">
                  产物成熟 {{ formatRemain(animal.readyInSec) }}后
                </div>
                <div v-if="animal.canHarvest && animal.expectedHarvestExp" class="text-emerald-600 font-medium dark:text-emerald-400">
                  预计 +{{ animal.expectedHarvestExp }} 经验
                </div>
                <div v-if="animal.produceCount > 0">
                  待收产物 ×{{ animal.produceCount }}
                </div>
                <div v-if="animal.mutation && animal.mutation.weightFinalX10">
                  体重 {{ (animal.mutation.weightFinalX10 / 10).toFixed(1) }}
                </div>
              </div>
              <div v-if="animal.canHarvest || animal.producing || animal.canDeliver" class="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-black/8 dark:bg-white/10">
                <div
                  class="h-full rounded-full transition-[width] duration-300"
                  :class="animal.canHarvest ? 'bg-emerald-500 w-full' : animal.canDeliver ? 'bg-[var(--theme-primary)] w-4/5' : 'bg-sky-500 w-1/2'"
                />
              </div>
            </div>
          </div>
        </section>

        <!-- 货架 / 灾害 / 空栏 -->
        <div class="grid grid-cols-1 mb-4 gap-4 lg:grid-cols-3">
          <section class="ui-subtle-panel p-4">
            <h4 class="mb-2 text-sm text-[var(--theme-text)] font-semibold">
              货架 <span class="text-[var(--muted-text)] font-normal">({{ shelves.length }})</span>
            </h4>
            <p v-if="!shelves.length" class="text-xs text-[var(--muted-text)]">
              没有待处理货架
            </p>
            <ul v-else class="text-xs text-[var(--text-secondary)] space-y-1 tabular-nums">
              <li v-for="shelf in shelves" :key="`${shelf.ranchInstId}-${shelf.slotIndex}`">
                槽位 {{ shelf.slotIndex }}：剩余 {{ shelf.totalRemain }}
                <span v-if="shelf.canCollect" class="ml-1 text-emerald-600 dark:text-emerald-400">可收</span>
                <span v-if="shelf.canSteal" class="ml-1 text-amber-700 dark:text-amber-300">可偷</span>
              </li>
            </ul>
          </section>

          <section class="ui-subtle-panel p-4">
            <h4 class="mb-2 text-sm text-[var(--theme-text)] font-semibold">
              灾害 <span class="text-[var(--muted-text)] font-normal">({{ hazards.length }})</span>
            </h4>
            <p v-if="!hazards.length" class="text-xs text-[var(--muted-text)]">
              没有虫或杂草
            </p>
            <ul v-else class="text-xs text-[var(--text-secondary)] space-y-1">
              <li v-for="hazard in hazards" :key="hazard.hazardId">
                {{ hazardTypeLabel(hazard.hazardType) }}（待清理）
              </li>
            </ul>
          </section>

          <section class="ui-subtle-panel p-4">
            <h4 class="mb-2 text-sm text-[var(--theme-text)] font-semibold">
              空栏 <span class="text-[var(--muted-text)] font-normal">({{ emptySlots.length }})</span>
            </h4>
            <p v-if="!emptySlots.length" class="text-xs text-[var(--muted-text)]">
              栏位已满
            </p>
            <p v-else class="text-xs text-[var(--text-secondary)] tabular-nums">
              {{ emptySlots.map(s => s.slotIndex).join(', ') }}
            </p>
            <p class="mt-2 text-[11px] text-[var(--muted-text)]">
              自动补栏只放背包里的动物；要不要花钱买，取决于「自动买动物」开关。
            </p>
          </section>
        </div>

        <!-- 育种室（动物研究所） -->
        <section class="ui-subtle-panel mb-4 p-4">
          <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h4 class="flex items-center gap-2 text-sm text-gray-700 font-medium dark:text-gray-300">
              <div class="i-carbon-chemistry text-indigo-500" />
              育种室（动物研究所）
              <span v-if="lab?.available" class="text-xs text-gray-400">
                免费 {{ lab.freeRemain ?? 0 }}/{{ lab.freeLimit ?? 0 }} · 可购 {{ lab.buyRemain ?? 0 }}/{{ lab.buyLimit ?? 0 }}
              </span>
            </h4>
            <button
              class="flex items-center gap-1 rounded bg-gray-200 px-2.5 py-1 text-xs text-gray-700 transition disabled:cursor-not-allowed dark:bg-gray-700 hover:bg-gray-300 dark:text-gray-200 disabled:opacity-50"
              :disabled="!connected || labLoading"
              @click="refreshLab"
            >
              <div class="i-carbon-renew" />
              刷新
            </button>
          </div>

          <p v-if="labLoading && !lab" class="text-xs text-gray-400">
            正在读取育种室状态...
          </p>
          <p v-else-if="!lab || !lab.available" class="text-xs text-gray-400">
            {{ lab?.error || '育种室未建造或暂不可用（在游戏内牧场解锁育种室后可用）' }}
          </p>
          <div v-else class="space-y-2.5">
            <div class="flex flex-wrap items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
              <span class="rounded bg-emerald-100 px-2 py-0.5 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                本周期免费剩余：{{ lab.freeRemain ?? 0 }} / {{ lab.freeLimit ?? 0 }}
              </span>
              <span class="rounded bg-amber-100 px-2 py-0.5 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                可购剩余：{{ lab.buyRemain ?? 0 }} / {{ lab.buyLimit ?? 0 }}
                <template v-if="(lab.nextBuyPrice || 0) > 0">
                  （下次 {{ lab.nextBuyPrice }} {{ lab.currencyLabel || (lab.useDiamond ? '钻石' : '金券') }}）
                </template>
              </span>
              <span v-if="lab.nextResetInSec" class="text-gray-400">
                约 {{ formatRemain(lab.nextResetInSec) }} 后重置
              </span>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <BaseSelect
                v-model="selectedLabAnimalId"
                size="sm"
                class="min-w-48"
                :options="labAnimalOptions"
                :disabled="labResearching"
                :page-size="8"
                placeholder="选择培育目标动物"
                search-placeholder="搜索动物名称 / 窝类 / 棚类 / ID..."
              />
              <button
                class="flex items-center gap-1.5 rounded px-3 py-1.5 text-xs text-white transition disabled:cursor-not-allowed disabled:opacity-50"
                :class="(lab.freeRemain || 0) > 0 ? 'bg-indigo-600 hover:bg-indigo-700' : 'bg-amber-600 hover:bg-amber-700'"
                :disabled="!connected || labResearching || ((lab.freeRemain || 0) <= 0 && (lab.buyRemain || 0) <= 0)"
                @click="handleLabResearchClick"
              >
                <div class="i-carbon-chemistry" />
                <span v-if="(lab.freeRemain || 0) > 0">免费培育</span>
                <span v-else-if="(lab.buyRemain || 0) > 0">
                  付费培育（{{ lab.nextBuyPrice || 0 }} {{ lab.currencyLabel || (lab.useDiamond ? '钻石' : '金券') }}）
                </span>
                <span v-else>本周期次数已用完</span>
              </button>
              <span v-if="lastLabReward" class="text-xs text-emerald-600 dark:text-emerald-400">
                上次获得：{{ lastLabReward.rewardName }} ×{{ lastLabReward.count }}
              </span>
            </div>

            <div
              v-if="pendingPaidLabConfirm"
              class="flex flex-wrap items-center justify-between gap-2 border border-amber-300 rounded bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200"
            >
              <span>
                免费次数已用完，本次培育将消耗
                <strong>{{ lab.nextBuyPrice || 0 }} {{ lab.currencyLabel || (lab.useDiamond ? '钻石' : '金券') }}</strong>，确认继续？
              </span>
              <div class="flex items-center gap-2">
                <button
                  class="rounded bg-gray-200 px-2.5 py-1 text-gray-700 dark:bg-gray-700 hover:bg-gray-300 dark:text-gray-200"
                  @click="pendingPaidLabConfirm = false"
                >
                  取消
                </button>
                <button
                  class="rounded bg-amber-600 px-2.5 py-1 text-white hover:bg-amber-700"
                  :disabled="labResearching"
                  @click="executeLabResearch"
                >
                  确认付费培育
                </button>
              </div>
            </div>
          </div>
        </section>

        <!-- 牧场任务 -->
        <section class="ui-subtle-panel p-4">
          <div class="mb-2 flex items-center justify-between gap-2">
            <h4 class="flex items-center gap-2 text-sm text-gray-700 font-medium dark:text-gray-300">
              <div class="i-carbon-task" />
              牧场任务
              <span class="text-gray-400">({{ taskSummary.claimable }}/{{ taskSummary.total }} 可领)</span>
            </h4>
            <button
              class="flex items-center gap-1 rounded bg-violet-600 px-2.5 py-1 text-xs text-white transition disabled:cursor-not-allowed hover:bg-violet-700 disabled:opacity-50"
              :disabled="!connected || taskLoading || taskSummary.claimable === 0"
              @click="claimTasks"
            >
              <div class="i-carbon-download" />
              领取
            </button>
          </div>
          <p v-if="!tasks.length" class="text-xs text-gray-400">
            没有进行中的牧场任务（自动化开启时会自己领）
          </p>
          <ul v-else class="text-xs text-gray-600 space-y-1 dark:text-gray-300">
            <li
              v-for="task in tasks"
              :key="task.id"
              class="flex items-center justify-between gap-2 rounded bg-white px-2 py-1 dark:bg-gray-800"
            >
              <div class="min-w-0 flex items-center gap-1.5">
                <span class="shrink-0 rounded bg-gray-100 px-1 text-[10px] text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                  {{ TASK_CATEGORY_LABEL[task.category] || task.category }}
                </span>
                <span class="truncate" :title="task.desc">{{ task.desc }}</span>
              </div>
              <div class="flex shrink-0 items-center gap-1.5">
                <span class="text-gray-400 tabular-nums">
                  {{ task.progress }}/{{ task.totalProgress }}
                </span>
                <span v-if="task.canClaim" class="rounded bg-emerald-100 px-1 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                  可领
                </span>
                <span v-else-if="task.isClaimed" class="text-gray-400">
                  已领
                </span>
              </div>
            </li>
          </ul>
        </section>
      </template>
    </div>

    <!-- 报价确认弹层 -->
    <div
      v-if="pendingQuote"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pasture-quote-title"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs"
      @click.self="cancelQuote"
    >
      <div class="glass-dialog max-w-sm w-full p-5">
        <h4 id="pasture-quote-title" class="mb-2 text-base text-[var(--theme-text)] font-bold">
          {{ pendingQuote.label }}
        </h4>
        <p v-if="pendingQuote.message" class="mb-2 text-xs text-amber-700 dark:text-amber-300">
          {{ pendingQuote.message }}
        </p>
        <div v-if="pendingQuote.count > 1" class="mb-2 text-xs text-[var(--text-secondary)]">
          数量：{{ pendingQuote.count }}
        </div>
        <div v-if="pendingQuote.costItems.length" class="mb-2 text-xs">
          <div class="mb-1 text-[var(--theme-text)] font-medium">
            消耗
          </div>
          <div v-for="item in pendingQuote.costItems" :key="item.id" class="text-rose-600 dark:text-rose-400">
            {{ item.name }} ×{{ item.count }}
          </div>
        </div>
        <div v-if="pendingQuote.rewards.length" class="mb-2 text-xs">
          <div class="mb-1 text-[var(--theme-text)] font-medium">
            预计获得
          </div>
          <div v-for="item in pendingQuote.rewards" :key="item.id" class="text-emerald-600 dark:text-emerald-400">
            {{ item.name }} ×{{ item.count }}
          </div>
        </div>
        <div class="mt-4 flex justify-end gap-2">
          <BaseButton size="sm" variant="secondary" @click="cancelQuote">
            取消
          </BaseButton>
          <BaseButton size="sm" variant="primary" :loading="operating" :disabled="operating" @click="confirmAction">
            确认执行
          </BaseButton>
        </div>
      </div>
    </div>
  </div>
</template>
