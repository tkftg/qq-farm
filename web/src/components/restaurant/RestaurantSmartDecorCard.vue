<script setup lang="ts">
import type { RestaurantBuildData, RestaurantPanelData, RestaurantPlacedFurnitureView } from '@/stores/restaurant'
import { computed, ref, watch } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import RestaurantScenePreview from '@/components/restaurant/RestaurantScenePreview.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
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
const showApplyConfirm = ref(false)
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

const targetLevelSelectOptions = computed(() => {
  const curLevel = props.buildData?.score?.decorLevel ?? props.panelData?.score?.decorLevel ?? 0
  const nextScore = props.buildData?.score?.nextDecorLevelScore || props.panelData?.score?.nextDecorLevelScore || 0
  return [
    { label: `下一装扮档位（Lv.${curLevel + 1} · ${nextScore}分）`, value: 0 },
    ...levelOptions.value.map(lv => ({
      label: `装扮 Lv.${lv.level}（需 ${lv.requiredScore} 分）`,
      value: lv.level,
    })),
  ]
})

const currentTemplateName = computed(() => {
  return templates.find(t => t.id === templateId.value)?.name || '官方模板'
})

const scoreProgress = computed(() => {
  const cur = props.buildData?.score?.totalScore ?? props.panelData?.score?.totalScore ?? 0
  const curLevel = props.buildData?.score?.decorLevel ?? props.panelData?.score?.decorLevel ?? 0
  const targetLv = targetDecorLevel.value > 0
    ? levelOptions.value.find(lv => lv.level === targetDecorLevel.value)
    : null
  const target = previewResult.value?.plan?.summary?.targetScore
    || targetLv?.requiredScore
    || props.buildData?.score?.nextDecorLevelScore
    || props.panelData?.score?.nextDecorLevelScore
    || 0
  const projected = previewResult.value?.plan?.summary?.projectedScore ?? cur
  const currentPct = target > 0 ? Math.min(100, Math.round((cur / target) * 100)) : 100
  const projectedPct = target > 0 ? Math.min(100, Math.round((projected / target) * 100)) : 100
  return {
    cur,
    curLevel,
    target,
    projected,
    currentPct,
    projectedPct,
    hasGain: projected > cur,
    reached: target > 0 && projected >= target,
  }
})

const applyConfirmMessage = computed(() => {
  const plan = previewResult.value?.plan
  if (plan) {
    const cost = plan.budget.totalCoinCost.toLocaleString()
    return `将按「${plan.template.name}」应用装扮布局：\n预计采购 ${plan.summary.buyCount} 件（消耗 ${cost} 美食金币），重排 ${plan.summary.movedCount} 件、新增摆放 ${plan.summary.addedFromInventoryCount} 件，装扮分 ${plan.summary.currentScore} → ${plan.summary.projectedScore}。\n确认立即保存生效吗？`
  }
  const spendLimit = Math.max(0, Math.floor(Number(maxCoinSpend.value) || 0))
  const reserve = Math.max(0, Math.floor(Number(reserveCoin.value) || 0))
  return `将按「${currentTemplateName.value}」自动规划并保存布局生效。\n单次金币上限：${spendLimit > 0 ? spendLimit.toLocaleString() : '不限'} · 保留金币底线：${reserve.toLocaleString()}（仅消耗美食金币，不花钻石）。\n建议先点击「生成方案并 2.5D 预览」查看采购明细，是否直接应用生效？`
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

function requestApply() {
  showApplyConfirm.value = true
}

async function handleApply() {
  showApplyConfirm.value = false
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
  <div class="ui-card space-y-5">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <div class="flex flex-wrap items-center gap-2">
          <h3 class="text-sm text-[var(--theme-text)] font-semibold">
            官方模板重排 &amp; 自动升档规划
          </h3>
          <span class="rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] text-emerald-700 font-medium dark:text-emerald-300">
            仅耗美食金币 · 严禁花钻石
          </span>
        </div>
        <p class="mt-1 text-xs text-[var(--text-secondary)]">
          优先把库存家具按官方整齐模板排布，不足分数再在你的预算上限内按「每金币最高装扮分」选购并服务端校验生效。
        </p>
      </div>
      <BaseSwitch
        :model-value="autoDecorEnabled"
        label="金币够时自动升档"
        @update:model-value="v => onToggleAuto(v)"
      />
    </div>

    <!-- 升档进度焦点条 -->
    <div class="ui-subtle-panel p-3.5 space-y-2">
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div class="flex items-center gap-2">
          <span class="font-semibold text-[var(--theme-text)]">当前装扮 Lv.{{ scoreProgress.curLevel }}</span>
          <span class="font-semibold tabular-nums text-[var(--accent-ink)]">
            {{ scoreProgress.cur.toLocaleString() }}
            <template v-if="scoreProgress.hasGain">
              → {{ scoreProgress.projected.toLocaleString() }}
            </template>
            <span v-if="scoreProgress.target > 0" class="font-normal text-[var(--muted-text)]">
              / {{ scoreProgress.target.toLocaleString() }} 分
            </span>
          </span>
        </div>
        <span
          class="rounded-full px-2 py-0.5 text-[11px] font-medium"
          :class="scoreProgress.reached
            ? 'bg-emerald-500/14 text-emerald-700 dark:text-emerald-300'
            : 'bg-[var(--accent-soft)] text-[var(--accent-ink)]'"
        >
          {{ scoreProgress.target > 0
            ? (scoreProgress.reached ? '方案可达成目标档位' : `距目标还差 ${Math.max(0, scoreProgress.target - scoreProgress.projected).toLocaleString()} 分`)
            : '已达当前最高已知档位' }}
        </span>
      </div>
      <div class="relative h-2 w-full overflow-hidden rounded-full bg-black/8 dark:bg-white/10">
        <div
          v-if="scoreProgress.hasGain"
          class="absolute inset-y-0 left-0 rounded-full bg-emerald-400/55 transition-[width] duration-300"
          :style="{ width: `${scoreProgress.projectedPct}%` }"
        />
        <div
          class="relative h-full rounded-full bg-[var(--theme-primary)] transition-[width] duration-300"
          :style="{ width: `${scoreProgress.currentPct}%` }"
        />
      </div>
    </div>

    <!-- 1. 四套官方模板选择 -->
    <div>
      <div class="mb-2 text-xs text-[var(--text-secondary)] font-medium">
        官方布局模板
      </div>
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <button
          v-for="tpl in templates"
          :key="tpl.id"
          type="button"
          class="border rounded-xl px-3 py-2.5 text-left transition-[border-color,background-color,box-shadow] duration-200"
          :class="templateId === tpl.id
            ? 'border-[var(--theme-primary)] bg-[var(--accent-soft)] text-[var(--accent-ink)] shadow-sm'
            : 'border-[var(--surface-border)] bg-[var(--glass-inset)] text-[var(--theme-text)] hover:border-[var(--surface-border-strong)]'"
          :aria-pressed="templateId === tpl.id"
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
    <div class="ui-subtle-panel grid grid-cols-1 gap-3 p-3.5 text-xs lg:grid-cols-4 sm:grid-cols-2">
      <BaseSelect
        v-model="targetDecorLevel"
        size="sm"
        label="目标装扮档位"
        :options="targetLevelSelectOptions"
      />

      <BaseInput
        v-model.number="maxCoinSpend"
        type="number"
        size="sm"
        label="单次金币上限（0=不限）"
        :min="0"
        :step="10000"
        placeholder="0 表示只要金币够"
      />

      <BaseInput
        v-model.number="reserveCoin"
        type="number"
        size="sm"
        label="保留美食金币底线"
        :min="0"
        :step="10000"
        placeholder="保留用于补菜周转"
      />

      <div class="flex flex-col justify-center gap-2.5 pt-1">
        <BaseSwitch
          v-model="buyFurnitures"
          label="允许购入金币家具"
        />
        <BaseSwitch
          v-model="buySkins"
          label="允许购入金币皮肤（0占位）"
        />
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
        @click="requestApply"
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
      role="status"
      aria-live="polite"
      class="border rounded-xl px-3.5 py-2.5 text-xs"
      :class="lastApplyTone === 'error'
        ? 'border-rose-300/70 bg-rose-500/10 text-rose-800 dark:border-rose-500/40 dark:text-rose-200'
        : 'border-emerald-300/70 bg-emerald-500/10 text-emerald-800 dark:border-emerald-500/40 dark:text-emerald-200'"
    >
      {{ lastApplyMessage }}
    </div>

    <!-- 4. 方案预演明细 + 2.5D 实景预览 -->
    <div v-if="previewResult" class="border-t border-[var(--surface-border)] pt-4 space-y-3.5">
      <div class="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
        <div class="ui-subtle-panel p-3">
          <div class="text-[var(--muted-text)]">
            装扮分变化
          </div>
          <div class="mt-0.5 text-sm text-[var(--theme-text)] font-semibold tabular-nums">
            {{ previewResult.plan.summary.currentScore }} → {{ previewResult.plan.summary.projectedScore }}
            <span class="text-xs font-normal" :class="previewResult.plan.summary.targetReached ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300'">
              (目标 {{ previewResult.plan.summary.targetScore }})
            </span>
          </div>
        </div>

        <div class="ui-subtle-panel p-3">
          <div class="text-[var(--muted-text)]">
            预计花费 / 当前金币
          </div>
          <div class="mt-0.5 text-sm text-[var(--theme-text)] font-semibold tabular-nums">
            {{ previewResult.plan.budget.totalCoinCost.toLocaleString() }} / {{ previewResult.plan.budget.availableCoin.toLocaleString() }}
          </div>
        </div>

        <div class="ui-subtle-panel p-3">
          <div class="text-[var(--muted-text)]">
            布局与库存变化
          </div>
          <div class="mt-0.5 text-sm text-[var(--theme-text)] font-semibold tabular-nums">
            重排 {{ previewResult.plan.summary.movedCount }} · 摆库存 {{ previewResult.plan.summary.addedFromInventoryCount }} · 买 {{ previewResult.plan.summary.buyCount }}
          </div>
        </div>

        <div class="ui-subtle-panel p-3">
          <div class="text-[var(--muted-text)]">
            官方预演校验
          </div>
          <div class="mt-0.5 text-sm font-semibold">
            <span v-if="previewResult.serverPreviewError" class="text-rose-600 dark:text-rose-400">未通过：{{ previewResult.serverPreviewError }}</span>
            <span v-else-if="previewResult.serverPreview?.verified" class="text-emerald-600 dark:text-emerald-400">
              通过（{{ previewResult.serverPreview.beforeTotal }}→{{ previewResult.serverPreview.afterTotal }}）
            </span>
            <span v-else class="text-[var(--text-secondary)]">
              {{ previewResult.plan.summary.targetReached ? '可达成升档' : `还差 ${previewResult.plan.summary.remainingGap} 分` }}
            </span>
          </div>
        </div>
      </div>

      <!-- 目标分与金币缺口测算提示 -->
      <div
        v-if="!previewResult.plan.summary.targetReached"
        class="border rounded-xl px-3.5 py-2.5 text-xs"
        :class="previewResult.plan.budget.canReachWithMoreCoins
          ? 'border-amber-300/70 bg-amber-500/10 text-amber-900 dark:border-amber-500/40 dark:text-amber-200'
          : 'border-sky-300/70 bg-sky-500/10 text-sky-900 dark:border-sky-500/40 dark:text-sky-200'"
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
      <div v-if="previewResult.plan.purchasePlan.length" class="ui-subtle-panel p-3.5 text-xs">
        <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-[var(--theme-text)] font-semibold">
          <span>
            按性价比规划采购清单（共 {{ previewResult.plan.summary.buyCount }} 件 · 净增 +{{ previewResult.plan.summary.purchaseScoreGain }} 分<template v-if="previewResult.plan.summary.replaceCount"> · 含买新换旧 {{ previewResult.plan.summary.replaceCount }} 件</template>）
          </span>
          <span class="tabular-nums text-[var(--accent-ink)]">合计 {{ previewResult.plan.budget.totalCoinCost.toLocaleString() }} 美食金币</span>
        </div>
        <div class="grid grid-cols-1 gap-2 lg:grid-cols-3 sm:grid-cols-2">
          <div
            v-for="item in previewResult.plan.purchasePlan"
            :key="item.goodsId"
            class="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--glass)] px-2.5 py-1.5"
          >
            <span class="truncate text-[var(--theme-text)]">
              {{ item.name }} ×{{ item.count }}
              <span class="text-[11px] text-emerald-600 dark:text-emerald-400">+{{ item.totalScoreGain }}分</span>
              <span v-if="item.replaceCount" class="ml-1 rounded bg-sky-500/14 px-1 text-[10px] text-sky-700 dark:text-sky-300">换旧</span>
            </span>
            <span class="ml-2 shrink-0 text-[var(--text-secondary)] font-medium tabular-nums">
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

    <ConfirmModal
      :show="showApplyConfirm"
      title="确认应用餐厅升档方案"
      :message="applyConfirmMessage"
      confirm-text="确认应用并保存"
      type="success"
      :loading="applying"
      @confirm="handleApply"
      @cancel="showApplyConfirm = false"
      @close="showApplyConfirm = false"
    />
  </div>
</template>
