<script setup lang="ts">
import type {
  TravelBattlePassActivityData,
  TravelBattlePassRewardItem,
  TravelBattlePassTier,
} from '@/stores/activity'
import { computed, nextTick, ref, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useStatusStore } from '@/stores/status'

const props = defineProps<{
  activity: TravelBattlePassActivityData | null
  loading?: boolean
  operating?: string
  autoClaim?: boolean
  autoSaving?: boolean
}>()

const emit = defineEmits<{
  refresh: []
  operate: [action: string, input: Record<string, unknown>]
  toggleAuto: [value: boolean]
}>()

const tierFilter = ref<'all' | 'claimable' | 'unreached'>('all')
const buyLevels = ref<number>(1)
const showRules = ref(false)
const dialogRef = ref<HTMLElement | null>(null)
const pendingConfirm = ref<{ action: string, input: Record<string, unknown>, text: string } | null>(null)

const busy = computed(() => Boolean(props.loading || props.operating || !props.activity))
const fund = computed(() => props.activity?.fund || null)
const inventory = computed(() => props.activity?.inventory || null)
const statusStore = useStatusStore()
const diamondBalance = computed(() => {
  if (inventory.value?.diamondItemId === 1004 && statusStore.currentStatusReady)
    return statusStore.status?.status?.diamond ?? inventory.value.diamondCount
  return inventory.value?.diamondCount
})

watch(() => fund.value?.buyableLevelCount, (maxLevels) => {
  const max = Number(maxLevels) || 0
  if (max <= 0)
    buyLevels.value = 1
  else if (buyLevels.value > max)
    buyLevels.value = max
  else if (buyLevels.value < 1)
    buyLevels.value = 1
}, { immediate: true })

const parsedBuyLevels = computed(() => {
  const max = fund.value?.buyableLevelCount || 0
  if (max <= 0)
    return 0
  const n = Math.floor(Number(buyLevels.value) || 1)
  return Math.max(1, Math.min(max, n))
})

const futureBuyableTiers = computed<TravelBattlePassTier[]>(() => {
  if (!fund.value || parsedBuyLevels.value <= 0)
    return []
  return fund.value.tiers
    .filter(t => t.tierId > fund.value!.level)
    .slice(0, parsedBuyLevels.value)
})

const targetBuyLevel = computed(() => {
  if (!fund.value)
    return 0
  const list = futureBuyableTiers.value
  return list.length > 0 ? list[list.length - 1]!.tierId : fund.value.level
})

const calcBuyDiamond = computed(() => {
  const f = fund.value
  if (!f || !f.canBuyExp || parsedBuyLevels.value <= 0)
    return 0
  const targetTier = futureBuyableTiers.value[futureBuyableTiers.value.length - 1]
  if (!targetTier)
    return 0
  const diff = Math.max(0, targetTier.targetValue - f.score)
  if (diff <= 0)
    return 0
  const denom = f.expPerDiamond * f.convertFactorBp
  if (denom <= 0)
    return 0
  return Math.ceil((10000 * diff) / denom)
})

function mergeRewards(items: TravelBattlePassRewardItem[]) {
  const map = new Map<number, TravelBattlePassRewardItem>()
  for (const item of items) {
    const prev = map.get(item.itemId)
    if (prev)
      prev.count += item.count
    else
      map.set(item.itemId, { ...item })
  }
  return [...map.values()]
}

const previewFreeRewards = computed(() =>
  mergeRewards(futureBuyableTiers.value.flatMap(t => t.freeRewards)),
)

const previewPaidRewards = computed(() =>
  mergeRewards(futureBuyableTiers.value.flatMap(t => t.paidRewards)),
)

const filteredTiers = computed(() => {
  const tiers = fund.value?.tiers || []
  if (tierFilter.value === 'claimable')
    return tiers.filter(t => t.claimable)
  if (tierFilter.value === 'unreached')
    return tiers.filter(t => !t.isReached)
  return tiers
})

const progressPercent = computed(() => {
  const p = Number(fund.value?.progress ?? 0)
  return Math.round(Math.max(0, Math.min(1, p)) * 100)
})

function formatTime(sec?: number) {
  if (!sec || sec <= 0)
    return '待确认'
  return new Date(sec * 1000).toLocaleString('zh-CN', { hour12: false })
}

function formatRewardList(rewards: TravelBattlePassRewardItem[]) {
  if (!rewards.length)
    return '无'
  return rewards.map(r => `${r.itemName}×${r.count}`).join('、')
}

function openConfirm(action: string, input: Record<string, unknown>, text: string) {
  pendingConfirm.value = { action, input, text }
  void nextTick(() => {
    dialogRef.value?.querySelector<HTMLButtonElement>('button')?.focus()
  })
}

function closeConfirm() {
  pendingConfirm.value = null
}

function submitConfirm() {
  if (!pendingConfirm.value)
    return
  const { action, input } = pendingConfirm.value
  pendingConfirm.value = null
  emit('operate', action, input)
}

function handleClaimAll() {
  if (!fund.value?.hasClaimable || busy.value)
    return
  emit('operate', 'claimAll', {})
}

function handleClaimTier(tierId: number) {
  if (busy.value)
    return
  emit('operate', 'claimTier', { tierId })
}

function requestUnlock() {
  if (!fund.value || fund.value.unlocked || busy.value)
    return
  const costItem = fund.value.unlockCost[0]
  const costText = costItem ? `${costItem.itemName} × ${costItem.count}` : `${fund.value.unlockCostCount} 钻石`
  openConfirm(
    'unlock',
    { confirmDiamond: true },
    `确认手动消耗 ${costText} 解锁「川蜀纪行」进阶战令吗？解锁后可领取全部已达标档位的进阶奖励。`,
  )
}

function requestBuyExp() {
  if (!fund.value || !fund.value.canBuyExp || parsedBuyLevels.value <= 0 || calcBuyDiamond.value <= 0 || busy.value)
    return
  const diamondName = inventory.value?.diamondItemName || '钻石'
  openConfirm(
    'buyExp',
    {
      levelCount: parsedBuyLevels.value,
      expectedDiamond: calcBuyDiamond.value,
      confirmDiamond: true,
    },
    `确认手动消耗 ${calcBuyDiamond.value} ${diamondName}购买 ${parsedBuyLevels.value} 级战令经验（升至 Lv.${targetBuyLevel.value}）吗？`,
  )
}

function handleToggleAuto(nextVal: boolean | undefined) {
  emit('toggleAuto', Boolean(nextVal))
}
</script>

<template>
  <div v-if="activity && fund" class="space-y-4">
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
              :class="fund.unlocked
                ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                : 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200'"
            >
              {{ fund.unlocked ? '进阶战令已解锁' : '普通版（进阶未解锁）' }}
            </span>
            <span
              v-if="fund.hasClaimable"
              class="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs text-emerald-700 font-medium dark:bg-emerald-900/40 dark:text-emerald-300"
            >
              可领取 {{ fund.claimableTierCount }} 档
            </span>
          </div>
          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            活动时间：{{ formatTime(activity.timing.startTime) }} ~ {{ formatTime(activity.timing.endTime) }}
            · {{ fund.scoreItemName }}通过宠物旅行获取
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
            variant="primary"
            size="sm"
            :disabled="!fund.hasClaimable || busy"
            :loading="operating === 'claimAll'"
            @click="handleClaimAll"
          >
            一键领取{{ fund.hasClaimable ? ` (${fund.claimableTierCount})` : '' }}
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

      <!-- 等级与进度条 -->
      <div class="grid grid-cols-1 mt-4 gap-3 sm:grid-cols-4">
        <div class="rounded-lg bg-emerald-50/70 p-3 dark:bg-emerald-900/20">
          <div class="text-xs text-emerald-700 dark:text-emerald-300">
            当前纪行等级
          </div>
          <div class="mt-1 text-xl text-emerald-900 font-bold dark:text-emerald-100">
            Lv.{{ fund.level }} <span class="text-xs font-normal opacity-75">/ {{ fund.maxLevel }}</span>
          </div>
        </div>
        <div class="rounded-lg bg-sky-50/70 p-3 sm:col-span-2 dark:bg-sky-900/20">
          <div class="flex items-center justify-between text-xs text-sky-700 dark:text-sky-300">
            <span>{{ fund.scoreItemName }}（累计 {{ fund.score }}）</span>
            <span class="font-medium">
              {{ fund.isMaxLevel ? '已满级' : `${fund.currentInTier} / ${fund.needInTier}` }}
            </span>
          </div>
          <div class="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-sky-200/80 dark:bg-sky-950">
            <div
              class="h-full rounded-full bg-sky-500 transition-all duration-300"
              :style="{ width: `${progressPercent}%` }"
            />
          </div>
        </div>
        <div class="rounded-lg bg-slate-50 p-3 dark:bg-slate-700/40">
          <div class="text-xs text-gray-500 dark:text-gray-400">
            当前持有 {{ inventory?.diamondItemName || '钻石' }}
          </div>
          <div class="mt-1 text-xl text-gray-900 font-bold dark:text-white">
            {{ diamondBalance ?? '未知' }}
          </div>
        </div>
      </div>

      <!-- 自动领奖开关（仅零消耗） -->
      <div class="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-gray-50 px-3.5 py-2.5 dark:bg-gray-900/40">
        <div>
          <div class="text-sm text-gray-900 font-medium dark:text-white">
            每日自动领取已达标奖励
          </div>
          <div class="text-xs text-gray-500 dark:text-gray-400">
            仅在日常巡查时自动领取免费轨或已解锁进阶轨的达标奖励，绝不自动消耗钻石解锁战令或购买等级
          </div>
        </div>
        <BaseSwitch
          :model-value="autoClaim === true"
          :disabled="autoSaving"
          @update:model-value="handleToggleAuto"
        />
      </div>

      <div v-if="showRules && activity.rules.length" class="mt-3 border-t border-gray-100 pt-3 text-xs text-gray-600 space-y-1 dark:border-gray-700 dark:text-gray-300">
        <div class="font-semibold">
          {{ activity.rulesTitle }}
        </div>
        <p v-for="(line, i) in activity.rules" :key="i">
          {{ line }}
        </p>
      </div>
    </div>

    <!-- 手动付费区（仅用户手动点击并二次确认） -->
    <div v-if="!fund.unlocked || (fund.canBuyExp && fund.buyableLevelCount > 0)" class="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div v-if="!fund.unlocked" class="border border-amber-200 rounded-xl bg-amber-50/40 p-4 shadow-sm dark:border-amber-800/60 dark:bg-amber-900/15">
        <div class="flex items-start justify-between gap-3">
          <div>
            <h3 class="text-sm text-amber-900 font-semibold dark:text-amber-200">
              解锁进阶战令（需手动确认）
            </h3>
            <p class="mt-1 text-xs text-amber-800/80 dark:text-amber-300/80">
              解锁后可额外领取全部 40 档进阶奖励（含「川蜀远山」「熊有成竹」展台等）。系统不会自动购买。
            </p>
          </div>
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="busy"
            :loading="operating === 'unlock'"
            @click="requestUnlock"
          >
            {{ fund.unlockCostCount > 0 ? `${fund.unlockCostCount} 钻石解锁` : '解锁进阶' }}
          </BaseButton>
        </div>
      </div>

      <div v-if="fund.canBuyExp && fund.buyableLevelCount > 0" class="module-card">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-sm text-gray-900 font-semibold dark:text-white">
              购买纪行等级（需手动确认）
            </h3>
            <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              1 钻石 = {{ fund.expPerDiamond }} {{ fund.scoreItemName }} · 可提升 1 ~ {{ fund.buyableLevelCount }} 级
            </p>
          </div>
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="busy || calcBuyDiamond <= 0"
            :loading="operating === 'buyExp'"
            @click="requestBuyExp"
          >
            消耗 {{ calcBuyDiamond }} 钻石升至 Lv.{{ targetBuyLevel }}
          </BaseButton>
        </div>

        <div class="mt-3 flex flex-wrap items-center gap-3">
          <div class="flex items-center gap-1.5">
            <BaseButton
              variant="secondary"
              size="sm"
              :disabled="parsedBuyLevels <= 1 || busy"
              @click="buyLevels = Math.max(1, parsedBuyLevels - 1)"
            >
              -1
            </BaseButton>
            <input
              v-model.number="buyLevels"
              type="number"
              min="1"
              :max="fund.buyableLevelCount"
              class="w-16 border border-gray-300 rounded-md bg-white px-2 py-1 text-center text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
            >
            <BaseButton
              variant="secondary"
              size="sm"
              :disabled="parsedBuyLevels >= fund.buyableLevelCount || busy"
              @click="buyLevels = Math.min(fund.buyableLevelCount, parsedBuyLevels + 1)"
            >
              +1
            </BaseButton>
            <BaseButton
              variant="secondary"
              size="sm"
              :disabled="parsedBuyLevels >= fund.buyableLevelCount || busy"
              @click="buyLevels = fund.buyableLevelCount"
            >
              满级
            </BaseButton>
          </div>
          <span class="text-xs text-gray-600 dark:text-gray-300">
            预计花费 <strong class="text-amber-600 dark:text-amber-400">{{ calcBuyDiamond }}</strong> 钻石
          </span>
        </div>

        <div v-if="previewFreeRewards.length || previewPaidRewards.length" class="mt-3 text-xs text-gray-600 space-y-1 dark:text-gray-300">
          <div v-if="previewFreeRewards.length">
            <span class="text-emerald-700 font-medium dark:text-emerald-300">可解锁免费奖励：</span>
            {{ formatRewardList(previewFreeRewards) }}
          </div>
          <div v-if="previewPaidRewards.length">
            <span class="text-amber-700 font-medium dark:text-amber-300">
              {{ fund.unlocked ? '可解锁进阶奖励：' : '进阶奖励（需先解锁进阶）：' }}
            </span>
            {{ formatRewardList(previewPaidRewards) }}
          </div>
        </div>
      </div>
    </div>

    <!-- 档位列表 -->
    <div class="module-card">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3 dark:border-gray-700">
        <h3 class="text-sm text-gray-900 font-semibold dark:text-white">
          战令档位（共 {{ fund.tiers.length }} 档）
        </h3>
        <div class="flex items-center gap-1.5">
          <BaseButton
            :variant="tierFilter === 'all' ? 'primary' : 'secondary'"
            size="sm"
            @click="tierFilter = 'all'"
          >
            全部 ({{ fund.tiers.length }})
          </BaseButton>
          <BaseButton
            :variant="tierFilter === 'claimable' ? 'primary' : 'secondary'"
            size="sm"
            @click="tierFilter = 'claimable'"
          >
            可领取 ({{ fund.claimableTierCount }})
          </BaseButton>
          <BaseButton
            :variant="tierFilter === 'unreached' ? 'primary' : 'secondary'"
            size="sm"
            @click="tierFilter = 'unreached'"
          >
            未达标
          </BaseButton>
        </div>
      </div>

      <p v-if="!filteredTiers.length" class="py-6 text-center text-xs text-gray-500 dark:text-gray-400">
        当前筛选下暂无档位。
      </p>

      <div v-else class="mt-3 overflow-x-auto">
        <table class="w-full text-left text-xs">
          <thead class="border-b border-gray-200 text-gray-500 dark:border-gray-700 dark:text-gray-400">
            <tr>
              <th class="whitespace-nowrap py-2 pr-3">
                档位
              </th>
              <th class="whitespace-nowrap py-2 pr-3">
                所需{{ fund.scoreItemName }}
              </th>
              <th class="py-2 pr-3">
                免费奖励
              </th>
              <th class="py-2 pr-3">
                进阶奖励
              </th>
              <th class="whitespace-nowrap py-2 text-right">
                操作
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="tier in filteredTiers"
              :key="tier.tierId"
              class="border-b border-gray-100 dark:border-gray-800"
              :class="tier.claimable ? 'bg-emerald-50/40 dark:bg-emerald-900/10' : ''"
            >
              <td class="whitespace-nowrap py-2.5 pr-3 text-gray-900 font-semibold dark:text-white">
                Lv.{{ tier.tierId }}
                <span
                  v-if="tier.isReached"
                  class="ml-1 rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] text-emerald-700 font-normal dark:bg-emerald-900/40 dark:text-emerald-300"
                >
                  已达标
                </span>
              </td>
              <td class="whitespace-nowrap py-2.5 pr-3 text-gray-600 dark:text-gray-300">
                {{ tier.targetValue }}
              </td>
              <td class="py-2.5 pr-3">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="text-gray-800 dark:text-gray-200">
                    {{ formatRewardList(tier.freeRewards) }}
                  </span>
                  <span
                    v-if="tier.freeRewards.length && tier.freeClaimed"
                    class="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-500 dark:bg-gray-700 dark:text-gray-400"
                  >
                    已领
                  </span>
                  <span
                    v-else-if="tier.canClaimFree"
                    class="rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
                  >
                    可领
                  </span>
                </div>
              </td>
              <td class="py-2.5 pr-3">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="text-gray-800 dark:text-gray-200">
                    {{ formatRewardList(tier.paidRewards) }}
                  </span>
                  <span
                    v-if="tier.paidRewards.length && !fund.unlocked"
                    class="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
                  >
                    未解锁进阶
                  </span>
                  <span
                    v-else-if="tier.paidRewards.length && tier.paidClaimed"
                    class="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-500 dark:bg-gray-700 dark:text-gray-400"
                  >
                    已领
                  </span>
                  <span
                    v-else-if="tier.canClaimPaid"
                    class="rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
                  >
                    可领
                  </span>
                </div>
              </td>
              <td class="whitespace-nowrap py-2.5 text-right">
                <BaseButton
                  v-if="tier.claimable"
                  variant="primary"
                  size="sm"
                  :disabled="busy"
                  :loading="operating === 'claimTier'"
                  @click="handleClaimTier(tier.tierId)"
                >
                  领取
                </BaseButton>
                <span v-else class="text-gray-400">
                  {{ tier.isReached ? '已领完' : '未达标' }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- 二次确认弹窗 -->
    <Teleport to="body">
      <div
        v-if="pendingConfirm"
        class="fixed inset-0 z-70 flex items-center justify-center bg-black/55 p-4"
        role="dialog"
        aria-modal="true"
        @click.self="closeConfirm"
      >
        <div ref="dialogRef" class="max-w-md w-full rounded-xl bg-white p-5 shadow-xl dark:bg-gray-800">
          <h4 class="text-base text-gray-900 font-semibold dark:text-white">
            确认消耗钻石
          </h4>
          <p class="mt-2 text-sm text-gray-600 dark:text-gray-300">
            {{ pendingConfirm.text }}
          </p>
          <div class="mt-4 flex justify-end gap-2">
            <BaseButton variant="secondary" size="sm" @click="closeConfirm">
              取消
            </BaseButton>
            <BaseButton variant="primary" size="sm" @click="submitConfirm">
              确认支付
            </BaseButton>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
