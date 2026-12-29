<script setup lang="ts">
import type {
  PlumWineActivityData,
  PlumWineMaterialItem,
} from '@/stores/activity'
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

const router = useRouter()

const props = defineProps<{
  activity: PlumWineActivityData | null
  loading?: boolean
  operating?: string
  autoClaimSeed?: boolean
  autoSaving?: boolean
}>()

const emit = defineEmits<{
  refresh: []
  operate: [action: string, input: Record<string, unknown>]
  toggleAuto: [value: boolean]
}>()

const showRules = ref(false)
const selectedUids = ref<number[]>([])

const busy = computed(() => Boolean(props.loading || props.operating || !props.activity))
const brew = computed(() => props.activity?.brew || null)
const signin = computed(() => props.activity?.dailySignin || null)
const materials = computed<PlumWineMaterialItem[]>(() => props.activity?.materials || [])

const totalStepSlots = computed(() => {
  const b = brew.value
  if (!b)
    return []
  const count = Math.max(b.stepCount || 3, b.steps?.length || 0)
  return Array.from({ length: count }, (_, idx) => {
    const index = idx + 1
    const result = b.steps.find(s => s.index === index) || b.steps[idx] || null
    return { index, result }
  })
})

const shareEstimateAmount = computed(() => {
  const b = brew.value
  if (!b)
    return 0
  if (typeof b.shareEstimateAmount === 'number' && b.shareEstimateAmount > 0)
    return b.shareEstimateAmount
  return Math.round((b.currentAmount || 0) * (b.shareMultiplierRatio || 2))
})

watch(
  materials,
  (list) => {
    const valid = new Set(list.map(m => m.uid))
    const preserved = selectedUids.value.filter(uid => valid.has(uid))
    selectedUids.value = preserved.length > 0 ? preserved : list.map(m => m.uid)
  },
  { immediate: true },
)

const selectedMaterials = computed(() => {
  const set = new Set(selectedUids.value)
  return materials.value.filter(m => set.has(m.uid))
})

const selectedCount = computed(() =>
  selectedMaterials.value.reduce((sum, item) => sum + item.count, 0),
)

const allSelected = computed(() =>
  materials.value.length > 0 && selectedMaterials.value.length === materials.value.length,
)

function toggleSelectAll() {
  if (allSelected.value)
    selectedUids.value = []
  else
    selectedUids.value = materials.value.map(m => m.uid)
}

function toggleUid(uid: number) {
  if (selectedUids.value.includes(uid))
    selectedUids.value = selectedUids.value.filter(id => id !== uid)
  else
    selectedUids.value = [...selectedUids.value, uid]
}

function formatTime(tsSec?: number) {
  if (!tsSec)
    return '-'
  return new Date(tsSec * 1000).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function buildSelectedInput(extra: Record<string, unknown> = {}) {
  return {
    items: selectedMaterials.value.map(item => ({ uid: item.uid, count: item.count })),
    ...extra,
  }
}

function handleToggleAuto(nextVal: boolean | undefined) {
  emit('toggleAuto', nextVal !== false)
}
</script>

<template>
  <div v-if="activity && brew && signin" class="space-y-4">
    <!-- 顶部总览卡 -->
    <div class="module-card">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-lg text-gray-900 font-bold dark:text-white">
              {{ activity.title }}
            </h2>
            <span
              class="rounded-full px-2.5 py-0.5 text-xs font-medium"
              :class="brew.inProgress
                ? 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-200'
                : 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200'"
            >
              {{ brew.inProgress ? (brew.canClaim ? '酿造完成待售' : `精酿中 ${brew.step}/${brew.stepCount}`) : '待开酿' }}
            </span>
            <span
              v-if="signin.claimable"
              class="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs text-emerald-700 font-medium dark:bg-emerald-900/40 dark:text-emerald-300"
            >
              今日种子可领
            </span>
          </div>
          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            活动时间：{{ formatTime(activity.timing.startTime) }} ~ {{ formatTime(activity.timing.endTime) }}
            · 领种截止：{{ formatTime(signin.endTime) }}
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <BaseButton
            v-if="activity.rules.length"
            variant="secondary"
            size="sm"
            @click="showRules = !showRules"
          >
            {{ showRules ? '收起规则' : '活动说明' }}
          </BaseButton>
          <BaseButton
            variant="secondary"
            size="sm"
            :loading="loading"
            @click="emit('refresh')"
          >
            刷新
          </BaseButton>
        </div>
      </div>

      <!-- 资源与酿造统计 -->
      <div class="grid grid-cols-1 mt-4 gap-3 sm:grid-cols-3">
        <div class="flex items-center gap-3 rounded-lg bg-emerald-50/70 p-3 dark:bg-emerald-900/20">
          <img
            v-if="activity.seedInfo.image"
            :src="activity.seedInfo.image"
            :alt="activity.seedInfo.itemName"
            class="h-10 w-10 shrink-0 rounded-lg bg-white/80 object-contain p-1 dark:bg-gray-800"
          >
          <div>
            <div class="text-xs text-emerald-700 dark:text-emerald-300">
              {{ activity.seedInfo.itemName }}库存
            </div>
            <div class="mt-0.5 text-xl text-emerald-900 font-bold dark:text-emerald-100">
              {{ activity.seedInfo.count }}
            </div>
          </div>
        </div>

        <div class="flex items-center gap-3 rounded-lg bg-purple-50/70 p-3 dark:bg-purple-900/20">
          <img
            v-if="activity.fruitInfo.image"
            :src="activity.fruitInfo.image"
            :alt="activity.fruitInfo.itemName"
            class="h-10 w-10 shrink-0 rounded-lg bg-white/80 object-contain p-1 dark:bg-gray-800"
          >
          <div>
            <div class="text-xs text-purple-700 dark:text-purple-300">
              可用{{ activity.fruitInfo.itemName }}果实
            </div>
            <div class="mt-0.5 text-xl text-purple-900 font-bold dark:text-purple-100">
              {{ activity.totalMaterialCount }}
            </div>
          </div>
        </div>

        <div class="rounded-lg bg-amber-50/70 p-3 dark:bg-amber-900/20">
          <div class="text-xs text-amber-700 dark:text-amber-300">
            本次售卖产出
          </div>
          <div class="mt-1 text-xl text-amber-900 font-bold dark:text-amber-100">
            {{ brew.rewardItemName }}
            <span v-if="brew.inProgress" class="ml-1 text-sm font-medium">
              (当前估值 {{ brew.currentAmount }})
            </span>
          </div>
        </div>
      </div>

      <div v-if="showRules && activity.rules.length" class="mt-3 border-t border-gray-100 pt-3 text-xs text-gray-600 space-y-1 dark:border-gray-700 dark:text-gray-300">
        <div v-for="(line, idx) in activity.rules" :key="idx">
          {{ line }}
        </div>
      </div>
    </div>

    <!-- 每日领取黑布林种子 + 自动开关 -->
    <div class="module-card">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <img
            v-if="signin.rewardItem.image"
            :src="signin.rewardItem.image"
            :alt="signin.rewardItem.itemName"
            class="h-12 w-12 shrink-0 rounded-xl bg-emerald-50 object-contain p-1.5 dark:bg-emerald-950/40"
          >
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="text-base text-gray-900 font-semibold dark:text-white">
                每日领取{{ signin.rewardItem.itemName }}
              </h3>
              <span
                class="rounded-full px-2 py-0.5 text-xs font-medium"
                :class="!signin.claimActive
                  ? 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'
                  : signin.claimedToday
                    ? 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                    : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'"
              >
                {{ !signin.claimActive ? '已过领种期' : signin.claimedToday ? '今日已领取' : `今日可领 ×${signin.rewardItem.count || 24}` }}
              </span>
            </div>
            <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              每日 0 点刷新；种植黑布林或偷取好友成熟黑布林可收集原料
            </p>
          </div>
        </div>
        <BaseButton
          variant="primary"
          size="sm"
          :disabled="!signin.claimable || busy"
          :loading="operating === 'claimSeed'"
          @click="emit('operate', 'claimSeed', { rewardId: signin.rewardId })"
        >
          {{ signin.claimedToday ? '今日已领' : '领取黑布林种子' }}
        </BaseButton>
      </div>

      <div class="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-gray-50 px-3.5 py-2.5 dark:bg-gray-900/40">
        <div>
          <div class="text-sm text-gray-900 font-medium dark:text-white">
            每日自动领取黑布林种子
          </div>
          <div class="text-xs text-gray-500 dark:text-gray-400">
            默认开启；每日日常巡查自动检查并零消耗领取今日黑布林种子
          </div>
        </div>
        <BaseSwitch
          :model-value="autoClaimSeed !== false"
          :disabled="autoSaving"
          @update:model-value="handleToggleAuto"
        />
      </div>

      <div class="mt-3 flex flex-wrap items-center justify-between gap-3 border border-emerald-200/70 rounded-lg bg-emerald-50/50 px-3.5 py-2.5 dark:border-emerald-800/60 dark:bg-emerald-950/20">
        <div>
          <div class="text-sm text-emerald-900 font-medium dark:text-emerald-100">
            商城限时礼包（黑布林种子）
          </div>
          <div class="text-xs text-emerald-700 dark:text-emerald-300">
            限时商店同步上架黑布林点券礼包（60点券 / 12颗，每日限1）与黑布林钻石礼包（60钻石 / 12颗，活动限6）
          </div>
        </div>
        <BaseButton
          variant="secondary"
          size="sm"
          @click="router.push({ path: '/farm', query: { tab: 'shop', shopTab: 'mall' } })"
        >
          前往道具商城
        </BaseButton>
      </div>
    </div>

    <!-- 紫琼酿酿酒工坊 -->
    <div class="module-card space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 class="text-base text-gray-900 font-semibold dark:text-white">
            紫琼酿酿酒工坊
          </h3>
          <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            投入黑布林后可连续精酿多次触发暴击倍率，满步后分享还可再暴击一次换取更多{{ brew.rewardItemName }}
          </p>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2 rounded-lg bg-purple-50/70 px-3 py-2 text-xs text-purple-900 dark:bg-purple-950/30 dark:text-purple-200">
        <span class="rounded bg-white/90 px-2 py-0.5 font-medium dark:bg-gray-800">① 投入黑布林</span>
        <span class="text-purple-400">→</span>
        <span class="rounded bg-white/90 px-2 py-0.5 font-medium dark:bg-gray-800">② 多次精酿暴击（共 {{ brew.stepCount || 3 }} 次）</span>
        <span class="text-purple-400">→</span>
        <span class="rounded bg-amber-100 px-2 py-0.5 text-amber-800 font-semibold dark:bg-amber-900/40 dark:text-amber-300">
          ③ 满步后分享再暴击（×{{ brew.shareMultiplierRatio }} 倍）
        </span>
      </div>

      <!-- 进行中的酿造 -->
      <div
        v-if="brew.inProgress"
        class="rounded-xl border border-purple-200 bg-purple-50/50 p-4 space-y-3 dark:border-purple-800/60 dark:bg-purple-950/20"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="text-sm text-purple-900 font-semibold dark:text-purple-100">
            进行中的酿造 · 基础价值 {{ brew.totalValue }} → 当前估值 {{ brew.currentAmount }} {{ brew.rewardItemName }}
            <span v-if="shareEstimateAmount > 0" class="ml-1 text-amber-600 dark:text-amber-400">
              （分享后预计 {{ shareEstimateAmount }} {{ brew.rewardItemName }}）
            </span>
          </div>
          <div class="text-xs text-purple-700 font-medium dark:text-purple-300">
            进度 {{ brew.step }} / {{ brew.stepCount }} · 累计倍率 ×{{ brew.totalMultiplierFactor }}
          </div>
        </div>

        <div v-if="totalStepSlots.length" class="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div
            v-for="slot in totalStepSlots"
            :key="slot.index"
            class="rounded-lg px-3 py-2 text-xs"
            :class="slot.result
              ? (slot.result.boosted
                ? 'border border-amber-300/80 bg-amber-50/80 dark:border-amber-700/60 dark:bg-amber-950/30'
                : 'bg-white/80 dark:bg-gray-800/80')
              : 'border border-dashed border-purple-200 bg-white/40 text-gray-400 dark:border-purple-800/60 dark:bg-gray-900/20 dark:text-gray-500'"
          >
            <div class="flex items-center justify-between">
              <span class="font-medium" :class="slot.result ? 'text-gray-700 dark:text-gray-200' : 'text-gray-500 dark:text-gray-400'">
                第 {{ slot.index }} 次精酿
              </span>
              <span
                v-if="slot.result"
                :class="slot.result.boosted ? 'text-amber-600 font-bold dark:text-amber-400' : 'text-gray-500'"
              >
                {{ slot.result.boosted ? `暴击 ×${slot.result.factor}` : `价格不变 (×${slot.result.factor})` }}
              </span>
              <span v-else class="text-purple-500 dark:text-purple-400">
                待精酿
              </span>
            </div>
            <div class="mt-1 font-semibold" :class="slot.result ? 'text-gray-900 dark:text-white' : 'text-gray-400 dark:text-gray-500'">
              {{ slot.result ? `估值：${slot.result.amount} ${brew.rewardItemName}` : '等待精酿暴击' }}
            </div>
          </div>
        </div>

        <div
          v-if="brew.canClaim"
          class="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200"
        >
          已完成全部 {{ brew.stepCount || brew.step }} 次精酿，现在分享可再触发一次 ×{{ brew.shareMultiplierRatio }} 暴击，预计可得
          <span class="font-bold">{{ shareEstimateAmount }} {{ brew.rewardItemName }}</span>
          （直接卖出为 {{ brew.currentAmount }} {{ brew.rewardItemName }}）
        </div>

        <div class="flex flex-wrap items-center gap-2 pt-1">
          <template v-if="brew.canStep">
            <BaseButton
              variant="secondary"
              size="sm"
              :disabled="busy"
              :loading="operating === 'stepBrew'"
              @click="emit('operate', 'stepBrew', {})"
            >
              精酿一次（冲击暴击）
            </BaseButton>
            <BaseButton
              variant="secondary"
              size="sm"
              :disabled="busy"
              :loading="operating === 'stepAllBrew'"
              @click="emit('operate', 'stepAllBrew', {})"
            >
              精酿多次（一键精酿至满步）
            </BaseButton>
            <BaseButton
              variant="primary"
              size="sm"
              :disabled="busy"
              :loading="operating === 'brewAndSell'"
              @click="emit('operate', 'brewAndSell', { share: true, fallbackToNormal: true })"
            >
              精酿满步 + 分享暴击售卖
            </BaseButton>
          </template>
          <template v-if="brew.canClaim">
            <BaseButton
              variant="primary"
              size="sm"
              :disabled="busy"
              :loading="operating === 'claimReward'"
              @click="emit('operate', 'claimReward', { share: true })"
            >
              分享再暴击售卖（×{{ brew.shareMultiplierRatio }} · 约 {{ shareEstimateAmount }} {{ brew.rewardItemName }}）
            </BaseButton>
            <BaseButton
              variant="secondary"
              size="sm"
              :disabled="busy"
              :loading="operating === 'claimReward'"
              @click="emit('operate', 'claimReward', { share: false })"
            >
              直接卖出（{{ brew.currentAmount }} {{ brew.rewardItemName }}）
            </BaseButton>
          </template>
        </div>
      </div>

      <!-- 尚未开酿：选择原料批次 -->
      <template v-else>
        <div v-if="materials.length === 0" class="rounded-lg bg-gray-50 p-6 text-center text-sm text-gray-500 dark:bg-gray-900/40 dark:text-gray-400">
          当前背包暂无可用黑布林果实，请先领取并种植黑布林种子，或去好友农场偷取黑布林。
        </div>
        <template v-else>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs text-gray-600 dark:text-gray-300">
              已选 {{ selectedMaterials.length }} / {{ materials.length }} 批，共 {{ selectedCount }} 颗黑布林
            </span>
            <button class="text-xs text-emerald-600 underline dark:text-emerald-400" @click="toggleSelectAll">
              {{ allSelected ? '取消全选' : '全选可用原料' }}
            </button>
          </div>

          <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            <label
              v-for="item in materials"
              :key="item.uid"
              class="flex cursor-pointer items-center justify-between gap-3 border rounded-lg p-3 transition"
              :class="selectedUids.includes(item.uid)
                ? 'border-emerald-400 bg-emerald-50/50 dark:border-emerald-600 dark:bg-emerald-900/20'
                : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800/50'"
            >
              <div class="flex items-center gap-2.5">
                <input
                  type="checkbox"
                  :checked="selectedUids.includes(item.uid)"
                  class="h-4 w-4 accent-emerald-600"
                  @change="toggleUid(item.uid)"
                >
                <img
                  v-if="item.image"
                  :src="item.image"
                  :alt="item.itemName"
                  class="h-9 w-9 shrink-0 rounded-md object-contain"
                >
                <div>
                  <div class="text-sm text-gray-900 font-medium dark:text-white">
                    {{ item.itemName }}
                  </div>
                  <div class="text-xs text-gray-500 dark:text-gray-400">
                    批次 #{{ item.uid }}{{ item.mutantTypes.length ? ` · 变异(${item.mutantTypes.join(',')})` : '' }}
                  </div>
                </div>
              </div>
              <span class="text-sm text-gray-800 font-semibold dark:text-gray-200">
                ×{{ item.count }}
              </span>
            </label>
          </div>

          <div class="flex flex-wrap items-center gap-2 pt-1">
            <BaseButton
              variant="primary"
              size="sm"
              :disabled="selectedCount <= 0 || busy"
              :loading="operating === 'brewAndSell'"
              @click="emit('operate', 'brewAndSell', buildSelectedInput({ share: true, fallbackToNormal: true }))"
            >
              一键多次精酿 + 分享暴击售卖
            </BaseButton>
            <BaseButton
              variant="secondary"
              size="sm"
              :disabled="selectedCount <= 0 || busy"
              :loading="operating === 'stepAllBrew'"
              @click="emit('operate', 'stepAllBrew', buildSelectedInput())"
            >
              投入并多次精酿（先看暴击结果）
            </BaseButton>
            <BaseButton
              variant="secondary"
              size="sm"
              :disabled="selectedCount <= 0 || busy"
              :loading="operating === 'startBrew'"
              @click="emit('operate', 'startBrew', buildSelectedInput())"
            >
              仅投入黑布林（手动逐步精酿）
            </BaseButton>
          </div>
        </template>
      </template>
    </div>
  </div>
</template>
