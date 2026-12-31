<script setup lang="ts">
import type { RestaurantBuildData, RestaurantPanelData, RestaurantPlacedFurnitureView } from '@/stores/restaurant'
import { computed, ref, watch } from 'vue'
import RestaurantScenePreview from '@/components/restaurant/RestaurantScenePreview.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

interface SmartDecorPurchaseItem {
  goodsId: number
  itemId: number
  kind: 'furniture' | 'skin'
  name: string
  count: number
  unitPrice: number
  totalPrice: number
  scorePerUnit: number
  totalScoreGain: number
  replaceCount?: number
}

interface SmartDecorPreviewResponse {
  plan: {
    layoutId: number
    template: { id: number, name: string }
    availableTemplates: Array<{ id: number, name: string, slotCount: number }>
    budget: {
      availableCoin: number
      reserveCoin: number
      maxCoinSpend: number
      usableCoin: number
      totalCoinCost: number
      remainingCoinAfter: number
      estimatedExtraCoinNeeded?: number
      estimatedTotalCoinForTarget?: number
      canReachWithMoreCoins?: boolean
      maxAchievableScoreAtCurrentLevel?: number
    }
    summary: {
      currentLevel: number
      targetDecorLevel: number
      currentScore: number
      targetScore: number
      gapBefore: number
      inventoryScoreGain: number
      purchaseScoreGain: number
      replaceCount?: number
      projectedScore: number
      remainingGap: number
      targetReached: boolean
      placedCount: number
      addedFromInventoryCount: number
      movedCount: number
      removedCount: number
      buyCount: number
      hasLayoutDelta: boolean
      canApply: boolean
    }
    purchasePlan: SmartDecorPurchaseItem[]
    previewFurnitures: RestaurantPlacedFurnitureView[]
    unplacedOwnedCount: number
  }
  serverPreview: {
    verified: boolean
    beforeTotal: number
    afterTotal: number
    beforeBuildLevel: number
    afterBuildLevel: number
    costs: Array<{ id: number, count: number }>
  } | null
  serverPreviewError: string
}

const props = defineProps<{
  panelData: RestaurantPanelData
  buildData: RestaurantBuildData | null
  decorConfig: {
    templateId: number
    maxCoinSpend: number
    reserveCoin: number
    buySkins: boolean
    buyFurnitures: boolean
  }
  autoDecorEnabled: boolean
  operating: boolean
  onPreview: (payload: Record<string, any>) => Promise<SmartDecorPreviewResponse | null>
  onApply: (payload: Record<string, any>) => Promise<any>
  onSaveConfig: (config: {
    templateId: number
    maxCoinSpend: number
    reserveCoin: number
    buySkins: boolean
    buyFurnitures: boolean
  }) => Promise<boolean>
  onToggleAuto: (enabled?: boolean) => Promise<void>
}>()

const templates = [
  { id: 1, name: '单桌布局', desc: '单列排布 · 过道宽敞' },
  { id: 2, name: '对桌布局', desc: '两两对坐 · 经典整齐' },
  { id: 3, name: '双桌布局', desc: '双排紧凑 · 容量均衡' },
  { id: 4, name: '大桌布局', desc: '连排大桌 · 高密度高分' },
]

const templateId = ref(props.decorConfig.templateId || 2)
const maxCoinSpend = ref(props.decorConfig.maxCoinSpend || 0)
const reserveCoin = ref(props.decorConfig.reserveCoin || 0)
const buyFurnitures = ref(props.decorConfig.buyFurnitures !== false)
const buySkins = ref(props.decorConfig.buySkins !== false)
const targetDecorLevel = ref(0)

const previewing = ref(false)
const applying = ref(false)
const savingConfig = ref(false)
const previewResult = ref<SmartDecorPreviewResponse | null>(null)
const lastApplyMessage = ref('')
const lastApplyTone = ref<'success' | 'error'>('success')

watch(
  () => props.decorConfig,
  (cfg) => {
    if (!cfg)
      return
    templateId.value = cfg.templateId || 2
    maxCoinSpend.value = cfg.maxCoinSpend || 0
    reserveCoin.value = cfg.reserveCoin || 0
    buyFurnitures.value = cfg.buyFurnitures !== false
    buySkins.value = cfg.buySkins !== false
  },
  { deep: true },
)

const levelOptions = computed(() => {
  const curLevel = props.buildData?.score?.decorLevel ?? props.panelData?.score?.decorLevel ?? 0
  const rewards = props.buildData?.levelRewards || []
  return rewards.filter(lv => lv.level > curLevel)
})

function buildPayload() {
  return {
    templateId: templateId.value,
    targetDecorLevel: targetDecorLevel.value,
    maxCoinSpend: Math.max(0, Math.floor(Number(maxCoinSpend.value) || 0)),
    reserveCoin: Math.max(0, Math.floor(Number(reserveCoin.value) || 0)),
    buyFurnitures: buyFurnitures.value,
    buySkins: buySkins.value,
  }
}

async function handleSaveConfig() {
  savingConfig.value = true
  try {
    await props.onSaveConfig({
      templateId: templateId.value,
      maxCoinSpend: Math.max(0, Math.floor(Number(maxCoinSpend.value) || 0)),
      reserveCoin: Math.max(0, Math.floor(Number(reserveCoin.value) || 0)),
      buyFurnitures: buyFurnitures.value,
      buySkins: buySkins.value,
    })
  }
  finally {
    savingConfig.value = false
  }
}

async function handlePreview() {
  previewing.value = true
  lastApplyMessage.value = ''
  try {
    const res = await props.onPreview(buildPayload())
    if (res && res.plan)
      previewResult.value = res
  }
  finally {
    previewing.value = false
  }
}

async function handleApply() {
  applying.value = true
  lastApplyMessage.value = ''
  lastApplyTone.value = 'success'
  try {
    const res = await props.onApply(buildPayload())
    if (res) {
      const buyErrText = Array.isArray(res.buyErrors) && res.buyErrors.length
        ? `采购失败：${res.buyErrors.join('；')}`
        : ''
      if (res.applied) {
        const extraWarn = [buyErrText, res.saveError ? `保存布局异常：${res.saveError}` : ''].filter(Boolean).join('；')
        lastApplyTone.value = extraWarn ? 'error' : 'success'
        lastApplyMessage.value = `已按「${res.templateName || '官方模板'}」生效：采购 ${res.boughtCount || 0} 件（耗 ${res.totalCoinSpent || 0} 美食金币），新增摆放 ${res.addedFromInventoryCount || 0} 件、重排 ${res.movedCount || 0} 件，装扮分 ${res.beforeScore || 0} → ${res.afterScore || 0}（Lv.${res.afterDecorLevel || 0}）。${extraWarn ? `（${extraWarn}）` : ''}`
        previewResult.value = null
      }
      else {
        const errMsg = res.reason || buyErrText || (res.saveError ? `保存布局失败：${res.saveError}` : '')
        lastApplyTone.value = errMsg ? 'error' : 'success'
        lastApplyMessage.value = errMsg || '当前无需调整布局或未发生变更'
      }
    }
  }
  finally {
    applying.value = false
  }
}
</script>

<template>
  <div class="rounded-xl bg-white p-4 shadow-sm space-y-4 dark:bg-gray-800">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div>
        <div class="flex items-center gap-2">
          <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
            官方模板重排 &amp; 自动升档规划
          </h3>
          <span class="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700 font-medium dark:bg-emerald-900/30 dark:text-emerald-300">
            仅耗美食金币 · 严禁花钻石
          </span>
        </div>
        <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
          优先把库存家具按官方整齐模板排布，不足分数再在你的预算上限内按「每金币最高装扮分」选购并服务端校验生效。
        </p>
      </div>
      <BaseSwitch
        :model-value="autoDecorEnabled"
        label="金币够时自动升档"
        @update:model-value="v => onToggleAuto(v)"
      />
    </div>

    <!-- 1. 四套官方模板选择 -->
    <div>
      <div class="mb-1.5 text-xs text-gray-500 font-medium dark:text-gray-400">
        官方布局模板
      </div>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <button
          v-for="tpl in templates"
          :key="tpl.id"
          type="button"
          class="border rounded-lg px-3 py-2 text-left transition"
          :class="templateId === tpl.id
            ? 'border-amber-500 bg-amber-50/80 text-amber-900 shadow-sm dark:border-amber-500 dark:bg-amber-900/30 dark:text-amber-100'
            : 'border-gray-200 bg-gray-50/70 text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-900/30 dark:text-gray-200'"
          @click="templateId = tpl.id"
        >
          <div class="text-xs font-semibold">
            {{ tpl.name }}
          </div>
          <div class="mt-0.5 text-[11px] opacity-75">
            {{ tpl.desc }}
          </div>
        </button>
      </div>
    </div>

    <!-- 2. 目标档位与金币预算上限配置 -->
    <div class="grid grid-cols-1 gap-3 border border-gray-100 rounded-lg bg-gray-50/70 p-3 text-xs lg:grid-cols-4 sm:grid-cols-2 dark:border-gray-700 dark:bg-gray-900/30">
      <label class="block space-y-1">
        <span class="text-gray-600 dark:text-gray-300">目标装扮档位</span>
        <select
          v-model.number="targetDecorLevel"
          class="w-full border border-gray-200 rounded-md bg-white px-2 py-1.5 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
        >
          <option :value="0">下一装扮档位（Lv.{{ (buildData?.score?.decorLevel ?? panelData.score?.decorLevel ?? 0) + 1 }} · {{ buildData?.score?.nextDecorLevelScore || panelData.score?.nextDecorLevelScore || 0 }}分）</option>
          <option v-for="lv in levelOptions" :key="lv.level" :value="lv.level">
            装扮 Lv.{{ lv.level }}（需 {{ lv.requiredScore }} 分）
          </option>
        </select>
      </label>

      <label class="block space-y-1">
        <span class="text-gray-600 dark:text-gray-300">单次金币上限（0=不限）</span>
        <input
          v-model.number="maxCoinSpend"
          type="number"
          min="0"
          step="10000"
          placeholder="0 表示只要金币够"
          class="w-full border border-gray-200 rounded-md bg-white px-2 py-1.5 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
        >
      </label>

      <label class="block space-y-1">
        <span class="text-gray-600 dark:text-gray-300">保留美食金币底线</span>
        <input
          v-model.number="reserveCoin"
          type="number"
          min="0"
          step="10000"
          placeholder="保留用于补菜周转"
          class="w-full border border-gray-200 rounded-md bg-white px-2 py-1.5 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
        >
      </label>

      <div class="flex flex-col justify-center gap-1.5">
        <label class="inline-flex cursor-pointer items-center gap-1.5 text-gray-700 dark:text-gray-200">
          <input v-model="buyFurnitures" type="checkbox" class="rounded">
          <span>允许购入金币家具</span>
        </label>
        <label class="inline-flex cursor-pointer items-center gap-1.5 text-gray-700 dark:text-gray-200">
          <input v-model="buySkins" type="checkbox" class="rounded">
          <span>允许购入金币皮肤（0占位）</span>
        </label>
      </div>
    </div>

    <!-- 3. 操作按钮 -->
    <div class="flex flex-wrap items-center gap-2">
      <BaseButton
        size="sm"
        variant="primary"
        :loading="previewing"
        :disabled="operating || applying"
        @click="handlePreview"
      >
        生成方案并 2.5D 预览
      </BaseButton>
      <BaseButton
        size="sm"
        variant="success"
        :loading="applying"
        :disabled="operating || previewing || (previewResult !== null && !previewResult.plan.summary.canApply)"
        @click="handleApply"
      >
        一键应用并保存生效
      </BaseButton>
      <BaseButton
        size="sm"
        variant="secondary"
        :loading="savingConfig"
        :disabled="operating"
        @click="handleSaveConfig"
      >
        保存模板与预算上限
      </BaseButton>
    </div>

    <div
      v-if="lastApplyMessage"
      class="border rounded-lg px-3 py-2 text-xs"
      :class="lastApplyTone === 'error'
        ? 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/60 dark:bg-rose-900/20 dark:text-rose-200'
        : 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-900/20 dark:text-emerald-200'"
    >
      {{ lastApplyMessage }}
    </div>

    <!-- 4. 方案预演明细 + 2.5D 实景预览 -->
    <div v-if="previewResult" class="border-t border-gray-100 pt-3 space-y-3 dark:border-gray-700">
      <div class="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
        <div class="rounded-lg bg-gray-50 p-2.5 dark:bg-gray-700/50">
          <div class="text-gray-500 dark:text-gray-400">
            装扮分变化
          </div>
          <div class="mt-0.5 text-sm text-gray-900 font-semibold dark:text-gray-100">
            {{ previewResult.plan.summary.currentScore }} → {{ previewResult.plan.summary.projectedScore }}
            <span class="text-xs font-normal" :class="previewResult.plan.summary.targetReached ? 'text-emerald-600' : 'text-amber-600'">
              (目标 {{ previewResult.plan.summary.targetScore }})
            </span>
          </div>
        </div>

        <div class="rounded-lg bg-gray-50 p-2.5 dark:bg-gray-700/50">
          <div class="text-gray-500 dark:text-gray-400">
            预计花费 / 当前金币
          </div>
          <div class="mt-0.5 text-sm text-gray-900 font-semibold dark:text-gray-100">
            {{ previewResult.plan.budget.totalCoinCost.toLocaleString() }} / {{ previewResult.plan.budget.availableCoin.toLocaleString() }}
          </div>
        </div>

        <div class="rounded-lg bg-gray-50 p-2.5 dark:bg-gray-700/50">
          <div class="text-gray-500 dark:text-gray-400">
            布局与库存变化
          </div>
          <div class="mt-0.5 text-sm text-gray-900 font-semibold dark:text-gray-100">
            重排 {{ previewResult.plan.summary.movedCount }} · 摆库存 {{ previewResult.plan.summary.addedFromInventoryCount }} · 买 {{ previewResult.plan.summary.buyCount }}
          </div>
        </div>

        <div class="rounded-lg bg-gray-50 p-2.5 dark:bg-gray-700/50">
          <div class="text-gray-500 dark:text-gray-400">
            官方预演校验
          </div>
          <div class="mt-0.5 text-sm font-semibold">
            <span v-if="previewResult.serverPreviewError" class="text-red-600">未通过：{{ previewResult.serverPreviewError }}</span>
            <span v-else-if="previewResult.serverPreview?.verified" class="text-emerald-600">
              通过（{{ previewResult.serverPreview.beforeTotal }}→{{ previewResult.serverPreview.afterTotal }}）
            </span>
            <span v-else class="text-gray-600 dark:text-gray-300">
              {{ previewResult.plan.summary.targetReached ? '可达成升档' : `还差 ${previewResult.plan.summary.remainingGap} 分` }}
            </span>
          </div>
        </div>
      </div>

      <!-- 目标分与金币缺口测算提示 -->
      <div
        v-if="!previewResult.plan.summary.targetReached"
        class="border rounded-lg px-3 py-2 text-xs"
        :class="previewResult.plan.budget.canReachWithMoreCoins
          ? 'border-amber-200 bg-amber-50/70 text-amber-900 dark:border-amber-800/50 dark:bg-amber-900/20 dark:text-amber-200'
          : 'border-sky-200 bg-sky-50/70 text-sky-900 dark:border-sky-800/50 dark:bg-sky-900/20 dark:text-sky-200'"
      >
        <template v-if="previewResult.plan.budget.canReachWithMoreCoins">
          距目标 {{ previewResult.plan.summary.targetScore }} 分还差 <strong>{{ previewResult.plan.summary.remainingGap }}</strong> 分：
          按当前已解锁皮肤与高密度家具（支持买新换旧）测算，除本次花费外预计还需再攒约
          <strong>{{ (previewResult.plan.budget.estimatedExtraCoinNeeded || 0).toLocaleString() }}</strong> 美食金币
          （直达目标总计约 {{ (previewResult.plan.budget.estimatedTotalCoinForTarget || 0).toLocaleString() }} 美食金币）。
        </template>
        <template v-else>
          当前面积与餐厅等级下，买齐全部已解锁皮肤并替换为最高密度家具最高约达
          <strong>{{ (previewResult.plan.budget.maxAchievableScoreAtCurrentLevel || previewResult.plan.summary.projectedScore).toLocaleString() }}</strong> 分
          （距目标 {{ previewResult.plan.summary.targetScore }} 分仍有缺口）；建议结合「餐厅扩建」或提升餐厅等级解锁更高分装扮。
        </template>
      </div>

      <!-- 待购商品明细 -->
      <div v-if="previewResult.plan.purchasePlan.length" class="border border-amber-200/80 rounded-lg bg-amber-50/50 p-3 text-xs dark:border-amber-800/40 dark:bg-amber-900/10">
        <div class="mb-2 flex items-center justify-between text-amber-900 font-semibold dark:text-amber-200">
          <span>
            按性价比规划采购清单（共 {{ previewResult.plan.summary.buyCount }} 件 · 净增 +{{ previewResult.plan.summary.purchaseScoreGain }} 分<template v-if="previewResult.plan.summary.replaceCount"> · 含买新换旧 {{ previewResult.plan.summary.replaceCount }} 件</template>）
          </span>
          <span>合计 {{ previewResult.plan.budget.totalCoinCost.toLocaleString() }} 美食金币</span>
        </div>
        <div class="grid grid-cols-1 gap-1.5 lg:grid-cols-3 sm:grid-cols-2">
          <div
            v-for="item in previewResult.plan.purchasePlan"
            :key="item.goodsId"
            class="flex items-center justify-between rounded bg-white/90 px-2.5 py-1.5 dark:bg-gray-800/80"
          >
            <span class="truncate text-gray-800 dark:text-gray-100">
              {{ item.name }} ×{{ item.count }}
              <span class="text-[11px] text-emerald-600">+{{ item.totalScoreGain }}分</span>
              <span v-if="item.replaceCount" class="ml-1 rounded bg-sky-100 px-1 text-[10px] text-sky-700 dark:bg-sky-900/40 dark:text-sky-300">换旧</span>
            </span>
            <span class="ml-2 shrink-0 text-amber-700 font-medium dark:text-amber-300">
              {{ item.totalPrice.toLocaleString() }} 币
            </span>
          </div>
        </div>
      </div>

      <!-- 2.5D 方案实景预览画布 -->
      <RestaurantScenePreview
        :data="panelData"
        :operating="operating || applying"
        :preview-furnitures="previewResult.plan.previewFurnitures"
        :preview-label="`${previewResult.plan.template.name}（预计 ${previewResult.plan.summary.projectedScore} 分）`"
        @exit-preview="previewResult = null"
      />
    </div>
  </div>
</template>
