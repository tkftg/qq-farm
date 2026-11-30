<script setup lang="ts">
import type {
  MapleMarketActivityData,
  MapleMarketGoodsItem,
  MapleMarketQueryKind,
  MapleMarketQueryState,
  MapleMarketStallInfo,
} from '@/stores/activity'
import { computed, nextTick, ref, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

const props = defineProps<{
  activity: MapleMarketActivityData | null
  loading?: boolean
  operating?: string
  queries: Record<MapleMarketQueryKind, MapleMarketQueryState>
  autoClaimSeed?: boolean
  autoShareBoost?: boolean
  autoSaving?: boolean
}>()

const emit = defineEmits<{
  refresh: []
  query: [kind: MapleMarketQueryKind, params: Record<string, unknown>]
  operate: [action: string, input: Record<string, unknown>]
  toggleAuto: [key: 'maple_market_auto_claim_seed' | 'maple_market_auto_share_boost', value: boolean]
}>()

const stallMode = ref<'self' | 'friend'>('self')
const friendGid = ref('')
const sellCount = ref<number | string>(1)
const exchangeCounts = ref<Record<number, number | string>>({})
const showRules = ref(false)
const dialogRef = ref<HTMLElement | null>(null)
const pendingConfirm = ref<{ action: string, input: Record<string, unknown>, text: string } | null>(null)

const busy = computed(() => Boolean(props.loading || props.operating || !props.activity))
const market = computed(() => props.activity?.market || null)
const inventory = computed(() => props.activity?.inventory || null)
const shopItems = computed(() => props.activity?.exchangeShop?.items || [])

watch(() => shopItems.value.map(i => i.goodsId), (ids) => {
  const next: Record<number, number | string> = {}
  for (const id of ids) {
    next[id] = exchangeCounts.value[id] ?? 1
  }
  exchangeCounts.value = next
}, { immediate: true })

watch(() => inventory.value?.sweetPotatoCount, (cnt) => {
  const n = Number(cnt) || 0
  if (n > 0 && Number(sellCount.value) > n)
    sellCount.value = n
})

const activeStall = computed<MapleMarketStallInfo | null>(() => {
  const queried = props.queries.stall?.data as MapleMarketStallInfo | null
  if (stallMode.value === 'self')
    return queried?.isSelf ? queried : (props.activity?.selfStall || null)
  return queried && !queried.isSelf ? queried : null
})

const effectiveUnitPrice = computed(() => {
  if (stallMode.value === 'self')
    return activeStall.value?.finalPrice ?? market.value?.finalPrice ?? 0
  return activeStall.value?.finalPrice ?? 0
})

const parsedSellCount = computed(() => {
  const n = Number(sellCount.value)
  return Number.isInteger(n) && n >= 1 ? n : 0
})

const maxSellAllowed = computed(() => {
  const stock = inventory.value?.sweetPotatoCount || 0
  if (stallMode.value === 'self')
    return stock
  if (!activeStall.value)
    return 0
  return Math.min(stock, Math.max(0, activeStall.value.remainQuota || 0))
})

const canSubmitSell = computed(() => {
  if (busy.value || parsedSellCount.value <= 0)
    return false
  if (parsedSellCount.value > (inventory.value?.sweetPotatoCount || 0))
    return false
  if (stallMode.value === 'friend') {
    if (!/^[1-9]\d{0,19}$/.test(friendGid.value.trim()))
      return false
    if (activeStall.value && parsedSellCount.value > activeStall.value.remainQuota)
      return false
  }
  return true
})

function formatTime(sec?: number) {
  if (!sec || sec <= 0)
    return '待确认'
  return new Date(sec * 1000).toLocaleString('zh-CN', { hour12: false })
}

function tierBadgeClass(tierId?: number) {
  if (tierId === 3)
    return 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300'
  if (tierId === 2)
    return 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
  return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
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
  if (!pendingConfirm.value || busy.value)
    return
  const payload = pendingConfirm.value
  closeConfirm()
  emit('operate', payload.action, payload.input)
}

function queryFriendStall() {
  const gid = friendGid.value.trim()
  if (!/^[1-9]\d{0,19}$/.test(gid))
    return
  emit('query', 'stall', { targetGid: gid })
}

function fillMaxSell() {
  const stock = inventory.value?.sweetPotatoCount || 0
  if (stallMode.value === 'self') {
    sellCount.value = Math.max(1, stock)
    return
  }
  const max = maxSellAllowed.value
  sellCount.value = max > 0 ? max : 1
}

function handleSellClick() {
  if (!canSubmitSell.value)
    return
  const cnt = parsedSellCount.value
  const targetGid = stallMode.value === 'self'
    ? (props.activity?.selfGid || '')
    : friendGid.value.trim()
  const unit = effectiveUnitPrice.value
  const estimateText = unit > 0 ? `，预计获得 ${(cnt * unit).toLocaleString()} 福气币` : ''
  const targetLabel = stallMode.value === 'self'
    ? '自己铺子'
    : `好友铺子（GID ${targetGid}）`
  openConfirm(
    'sell',
    { targetGid, count: cnt },
    `确认向 ${targetLabel} 卖出 ${cnt} 个蜜薯？单价参考 ${unit || '待确认'} 福气币${estimateText}。`,
  )
}

function exchangeCountOf(goodsId: number) {
  const n = Number(exchangeCounts.value[goodsId])
  return Number.isInteger(n) && n >= 1 ? n : 1
}

function handleExchangeClick(item: MapleMarketGoodsItem) {
  if (busy.value || !item.canExchange)
    return
  const cnt = exchangeCountOf(item.goodsId)
  const cost = item.price * cnt
  openConfirm(
    'exchange',
    { goodsId: item.goodsId, count: cnt },
    `确认消耗 ${cost.toLocaleString()} 福气币兑换「${item.name}」× ${cnt}？`,
  )
}

function handleToggleAuto(
  key: 'maple_market_auto_claim_seed' | 'maple_market_auto_share_boost',
  value: boolean | undefined,
) {
  if (props.autoSaving)
    return
  emit('toggleAuto', key, value === true)
}
</script>

<template>
  <div v-if="activity" class="space-y-4">
    <!-- 顶部资产与今日状态 -->
    <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3 dark:border-gray-700">
        <div>
          <div class="flex items-center gap-2">
            <h2 class="text-lg text-gray-900 font-bold dark:text-white">
              {{ activity.title }}
            </h2>
            <span class="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs text-amber-800 font-medium dark:bg-amber-900/40 dark:text-amber-200">
              进行中
            </span>
          </div>
          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            活动时间：{{ formatTime(activity.timing.startTime) }} ~ {{ formatTime(activity.timing.endTime) }}
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="busy || market?.dailyState?.seedClaimed === true"
            :loading="operating === 'claimSeed'"
            @click="emit('operate', 'claimSeed', {})"
          >
            <span class="i-carbon-sprout mr-1" />
            {{ market?.dailyState?.seedClaimed ? '今日已领红薯种子' : `领取今日红薯种子 (${activity.config.baseSeedCount} 颗)` }}
          </BaseButton>
          <BaseButton
            variant="secondary"
            size="sm"
            :disabled="busy || market?.dailyState?.sharedToday === true || market?.shareBoost?.boosted === true"
            :loading="operating === 'shareBoost'"
            @click="emit('operate', 'shareBoost', {})"
          >
            <span class="i-carbon-share mr-1" />
            {{ (market?.dailyState?.sharedToday || market?.shareBoost?.boosted) ? '今日已分享暴击' : '分享暴击价格' }}
          </BaseButton>
          <BaseButton
            variant="success"
            size="sm"
            :disabled="busy || !market?.hasPendingReward"
            :loading="operating === 'claimReward'"
            @click="emit('operate', 'claimReward', {})"
          >
            <span class="i-carbon-gift mr-1" />
            {{ market?.hasPendingReward ? `领取待领奖励 (+${market.pendingCommissionCoin} 福气币)` : '暂无待领奖励' }}
          </BaseButton>
          <BaseButton variant="secondary" size="sm" :loading="loading" @click="emit('refresh')">
            <span class="i-carbon-renew mr-1" />
            刷新
          </BaseButton>
        </div>
      </div>

      <div class="grid grid-cols-2 mt-4 gap-3 lg:grid-cols-4">
        <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40">
          <div class="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
            <span>今日收购价</span>
            <span
              class="rounded px-1.5 py-0.5 text-[11px] font-medium"
              :class="tierBadgeClass(market?.finalPriceTier?.tierId)"
            >
              {{ market?.finalPriceTier?.tierName || '未知' }}
            </span>
          </div>
          <div class="mt-1 text-2xl text-gray-900 font-bold dark:text-white">
            {{ market?.finalPrice ?? 0 }}
            <span class="text-xs text-gray-500 font-normal">福气币/个</span>
          </div>
          <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            基础 {{ market?.basePrice ?? 0 }} + 暴击 {{ market?.bonusPrice ?? 0 }}
            <span v-if="market?.dailyState?.sharedToday" class="text-emerald-600 dark:text-emerald-400">（今日已分享暴击）</span>
          </div>
        </div>

        <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40">
          <div class="text-xs text-gray-500 dark:text-gray-400">
            红薯种子（ID {{ inventory?.seedItemId }}）
          </div>
          <div class="mt-1 text-2xl text-gray-900 font-bold dark:text-white">
            {{ (inventory?.seedCount ?? 0).toLocaleString() }}
            <span class="text-xs text-gray-500 font-normal">颗</span>
          </div>
          <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {{ market?.dailyState?.seedClaimed ? '今日已领取，可前往农田种植' : '今日尚未领取' }}
          </div>
        </div>

        <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40">
          <div class="text-xs text-gray-500 dark:text-gray-400">
            蜜薯库存（ID {{ inventory?.cropItemId }}）
          </div>
          <div class="mt-1 text-2xl text-gray-900 font-bold dark:text-white">
            {{ (inventory?.sweetPotatoCount ?? 0).toLocaleString() }}
            <span class="text-xs text-gray-500 font-normal">个</span>
          </div>
          <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            收获红薯时额外产出，可售往自己或好友铺子
          </div>
        </div>

        <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40">
          <div class="text-xs text-gray-500 dark:text-gray-400">
            福气币余额（ID {{ inventory?.coinItemId }}）
          </div>
          <div class="mt-1 text-2xl text-amber-600 font-bold dark:text-amber-400">
            {{ (inventory?.coinBalance ?? 0).toLocaleString() }}
          </div>
          <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            昨日自动结算：+{{ (market?.yesterdaySettledCoin ?? 0).toLocaleString() }}
          </div>
        </div>
      </div>

      <!-- 每日自动任务开关 -->
      <div class="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-gray-50 px-3.5 py-2.5 dark:bg-gray-900/40">
        <div class="text-xs text-gray-500 dark:text-gray-400">
          <span class="text-gray-700 font-medium dark:text-gray-200">每日自动任务</span>
          <span class="ml-1.5">按当前账号保存；开启后若今日尚未完成将自动补跑，后续跨零点自动执行</span>
        </div>
        <div
          class="flex flex-wrap items-center gap-5"
          :class="{ 'pointer-events-none opacity-60': autoSaving }"
        >
          <BaseSwitch
            :model-value="autoClaimSeed === true"
            label="每日自动领取红薯种子"
            @update:model-value="handleToggleAuto('maple_market_auto_claim_seed', $event)"
          />
          <BaseSwitch
            :model-value="autoShareBoost === true"
            label="每日自动分享暴击价格"
            @update:model-value="handleToggleAuto('maple_market_auto_share_boost', $event)"
          />
        </div>
      </div>
    </div>

    <!-- 蜜薯铺子（卖出蜜薯） -->
    <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3 dark:border-gray-700">
        <div>
          <h3 class="text-base text-gray-900 font-semibold dark:text-white">
            蜜薯铺子（卖出蜜薯）
          </h3>
          <p class="text-xs text-gray-500 dark:text-gray-400">
            自己铺子不限量；卖给好友铺子按对方当日价格结算，并占用对方当日剩余额度
          </p>
        </div>
        <div class="flex items-center gap-2">
          <BaseButton
            :variant="stallMode === 'self' ? 'primary' : 'secondary'"
            size="sm"
            @click="stallMode = 'self'"
          >
            自己铺子
          </BaseButton>
          <BaseButton
            :variant="stallMode === 'friend' ? 'primary' : 'secondary'"
            size="sm"
            @click="stallMode = 'friend'"
          >
            好友铺子（GID）
          </BaseButton>
        </div>
      </div>

      <div class="mt-3 space-y-3">
        <div v-if="stallMode === 'friend'" class="flex flex-wrap items-end gap-2">
          <div class="min-w-[200px] flex-1">
            <label class="mb-1 block text-xs text-gray-600 dark:text-gray-300">目标好友 GID</label>
            <input
              v-model="friendGid"
              type="text"
              inputmode="numeric"
              placeholder="输入好友 GID（如 1193450462）"
              class="w-full border border-gray-200 rounded-lg bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-white"
            >
          </div>
          <BaseButton
            variant="secondary"
            size="sm"
            :disabled="busy || !/^[1-9]\d{0,19}$/.test(friendGid.trim())"
            :loading="queries.stall.loading"
            @click="queryFriendStall"
          >
            <span class="i-carbon-search mr-1" />
            查询好友铺子
          </BaseButton>
        </div>

        <div v-if="queries.stall.error && stallMode === 'friend'" class="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-900/20 dark:text-red-300">
          {{ queries.stall.error }}
        </div>

        <div v-if="activeStall" class="flex flex-wrap items-center justify-between gap-3 border border-gray-100 rounded-lg bg-gray-50/70 px-3 py-2.5 text-sm dark:border-gray-700 dark:bg-gray-900/40">
          <div class="flex flex-wrap items-center gap-3">
            <span class="text-gray-900 font-medium dark:text-white">
              {{ activeStall.isSelf ? '我的铺子' : `${activeStall.owner?.name || '好友'} (GID ${activeStall.owner?.gid || ''})` }}
            </span>
            <span class="rounded px-2 py-0.5 text-xs font-medium" :class="tierBadgeClass(activeStall.finalPriceTier?.tierId)">
              {{ activeStall.finalPriceTier?.tierName || '' }} · {{ activeStall.finalPrice }} 福气币/个
            </span>
            <span class="text-xs text-gray-500 dark:text-gray-400">
              （基础 {{ activeStall.basePrice }} + 暴击 {{ activeStall.bonusPrice }}）
            </span>
          </div>
          <div class="text-xs text-gray-600 dark:text-gray-300">
            {{ activeStall.isSelf ? '剩余额度：不限量' : `今日剩余额度：${activeStall.remainQuota}` }}
          </div>
        </div>

        <div class="flex flex-wrap items-end gap-3">
          <div class="w-48">
            <label class="mb-1 block text-xs text-gray-600 dark:text-gray-300">卖出蜜薯数量</label>
            <input
              v-model="sellCount"
              type="number"
              min="1"
              step="1"
              class="w-full border border-gray-200 rounded-lg bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-white"
            >
          </div>
          <BaseButton variant="secondary" size="sm" :disabled="busy" @click="fillMaxSell">
            填入最大 ({{ stallMode === 'self' ? (inventory?.sweetPotatoCount || 0) : maxSellAllowed }})
          </BaseButton>
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="!canSubmitSell"
            :loading="operating === 'sell'"
            @click="handleSellClick"
          >
            <span class="i-carbon-currency-yen mr-1" />
            卖出蜜薯
            <span v-if="effectiveUnitPrice > 0 && parsedSellCount > 0" class="ml-1 opacity-90">
              (约 +{{ (parsedSellCount * effectiveUnitPrice).toLocaleString() }} 币)
            </span>
          </BaseButton>
        </div>
      </div>
    </div>

    <!-- 福气币兑换商店 -->
    <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3 dark:border-gray-700">
        <div>
          <h3 class="text-base text-gray-900 font-semibold dark:text-white">
            福气币兑换商店
          </h3>
          <p class="text-xs text-gray-500 dark:text-gray-400">
            当前余额 {{ (inventory?.coinBalance ?? 0).toLocaleString() }} 福气币
            <span v-if="!activity.exchangeShop.synced" class="ml-2 text-amber-600 dark:text-amber-400">（尚未同步实时限购，请点击右侧刷新商店）</span>
          </p>
        </div>
        <BaseButton
          variant="secondary"
          size="sm"
          :disabled="busy"
          :loading="queries.shop.loading"
          @click="emit('query', 'shop', {})"
        >
          <span class="i-carbon-store mr-1" />
          刷新商店
        </BaseButton>
      </div>

      <div class="grid grid-cols-1 mt-4 gap-3 md:grid-cols-2 xl:grid-cols-3">
        <div
          v-for="item in shopItems"
          :key="item.goodsId"
          class="flex flex-col justify-between border border-gray-100 rounded-lg bg-gray-50/50 p-3 dark:border-gray-700 dark:bg-gray-900/30"
        >
          <div class="flex items-start gap-3">
            <div class="grid h-12 w-12 shrink-0 place-items-center overflow-hidden border border-gray-200 rounded-lg bg-white dark:border-gray-700 dark:bg-gray-800">
              <img v-if="item.image" :src="item.image" :alt="item.name" class="h-10 w-10 object-contain">
              <span v-else class="i-carbon-gift text-2xl text-amber-500" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="truncate text-sm text-gray-900 font-semibold dark:text-white">
                {{ item.name }}
              </div>
              <div class="mt-0.5 text-xs text-amber-600 font-medium dark:text-amber-400">
                {{ item.price.toLocaleString() }} 福气币
              </div>
              <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                已兑 {{ item.usedCount }} / {{ item.restrictionTimes || '∞' }}
                <span v-if="item.remainingLimit != null">（剩余 {{ item.remainingLimit }}）</span>
              </div>
            </div>
          </div>

          <div class="mt-3 flex items-center gap-2">
            <input
              v-model="exchangeCounts[item.goodsId]"
              type="number"
              min="1"
              :max="Math.max(1, item.maxExchangeCount || 99)"
              step="1"
              :disabled="!item.canExchange || busy"
              class="w-20 border border-gray-200 rounded-lg bg-white px-2.5 py-1.5 text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-white"
            >
            <BaseButton
              variant="primary"
              size="sm"
              class="flex-1"
              :disabled="busy || !item.canExchange || exchangeCountOf(item.goodsId) > item.maxExchangeCount"
              :loading="operating === 'exchange'"
              @click="handleExchangeClick(item)"
            >
              {{ item.canExchange ? '兑换' : (item.blockReason || '不可兑换') }}
            </BaseButton>
          </div>
        </div>
      </div>
    </div>

    <!-- 交易/分红记录 & 活动说明 -->
    <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-base text-gray-900 font-semibold dark:text-white">
          交易与分红记录
        </h3>
        <div class="flex items-center gap-2">
          <BaseButton
            variant="secondary"
            size="sm"
            :disabled="busy"
            :loading="queries.records.loading"
            @click="emit('query', 'records', {})"
          >
            <span class="i-carbon-list mr-1" />
            加载交易记录
          </BaseButton>
          <BaseButton variant="ghost" size="sm" @click="showRules = !showRules">
            {{ showRules ? '收起说明' : '活动说明' }}
          </BaseButton>
        </div>
      </div>

      <div v-if="queries.records.error" class="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-900/20 dark:text-red-300">
        {{ queries.records.error }}
      </div>
      <div v-else-if="queries.records.data?.records" class="mt-3">
        <p v-if="!queries.records.data.records.length" class="text-xs text-gray-500 dark:text-gray-400">
          暂无交易/分红记录。
        </p>
        <div v-else class="overflow-x-auto">
          <table class="w-full text-left text-xs">
            <thead class="border-b border-gray-200 text-gray-500 dark:border-gray-700 dark:text-gray-400">
              <tr>
                <th class="py-2 pr-3">
                  卖方
                </th>
                <th class="py-2 pr-3">
                  数量
                </th>
                <th class="py-2 pr-3">
                  单价
                </th>
                <th class="py-2 pr-3">
                  分红福气币
                </th>
                <th class="py-2">
                  时间
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(rec, idx) in queries.records.data.records"
                :key="`${rec.sellerGid}-${rec.sellTime}-${idx}`"
                class="border-b border-gray-100 dark:border-gray-800"
              >
                <td class="py-2 pr-3 text-gray-800 dark:text-gray-200">
                  {{ rec.sellerName }} ({{ rec.sellerGid }})
                </td>
                <td class="py-2 pr-3">
                  {{ rec.sellCount }}
                </td>
                <td class="py-2 pr-3">
                  {{ rec.unitPrice }}
                </td>
                <td class="py-2 pr-3 text-amber-600 font-medium dark:text-amber-400">
                  +{{ rec.commissionCoin }}
                </td>
                <td class="py-2 text-gray-500">
                  {{ formatTime(rec.sellTime) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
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
            确认操作
          </h4>
          <p class="mt-2 text-sm text-gray-600 dark:text-gray-300">
            {{ pendingConfirm.text }}
          </p>
          <div class="mt-4 flex justify-end gap-2">
            <BaseButton variant="secondary" size="sm" @click="closeConfirm">
              取消
            </BaseButton>
            <BaseButton variant="primary" size="sm" @click="submitConfirm">
              确认执行
            </BaseButton>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
