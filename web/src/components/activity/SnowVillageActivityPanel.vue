<script setup lang="ts">
import type { SnowAutomationKey, SnowToolsResult, SnowVillageActivityData, SnowVillageShopGoods } from '@/stores/activity'
import type { AutomationConfig } from '@/stores/setting'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

const props = defineProps<{
  activity: SnowVillageActivityData | null
  loading?: boolean
  operating?: string
  autoClaimMilestones?: boolean
  autoSaving?: boolean
  automation?: Partial<AutomationConfig>
  request: (action: string, input: Record<string, unknown>) => Promise<SnowToolsResult | undefined>
  historyRecords?: Array<{
    timestamp: number
    source: number
    local?: boolean
    name?: string
    goodsId: number
    isNew: boolean
    items: Array<{ itemId: number, count: number, name: string, image?: string }>
  }>
  shareLogs?: Array<{
    seq: number
    kind: number
    actorName: string
    actorGid: number
    score: number
    createdAt: number
    rewards: Array<{ itemId: number, count: number, name: string }>
  }>
}>()

const emit = defineEmits<{
  refresh: []
  operate: [action: string, input: Record<string, unknown>]
  toggleAuto: [value: boolean]
  option: [value: boolean, key: SnowAutomationKey]
}>()

const showRules = ref(false)
const showPool = ref(false)
const showHistory = ref(false)
const showShareLogs = ref(false)

const wishOpen = computed(() => props.activity?.onlineFound && props.activity.wish.available && props.activity.timing.inWishWindow)
const shareOpen = computed(() => props.activity?.onlineFound && props.activity.shareReward?.available && props.activity.shareReward.open && props.activity.timing.inWishWindow)
const busy = computed(() => Boolean(props.loading || props.operating || !props.activity))
const wish = computed(() => props.activity?.wish || null)
const inventory = computed(() => props.activity?.inventory || null)
const farmCheck = computed(() => props.activity?.farmCheck || null)
const shop = computed(() => props.activity?.onlineFound && props.activity.timing.inExchangeWindow && props.activity.shop?.available ? props.activity.shop : null)
const shareReward = computed(() => props.activity?.shareReward || null)

const specialPercent = computed(() => {
  const w = wish.value
  if (!w || !w.specialThreshold)
    return 0
  return Math.min(100, Math.round((w.specialProgress / w.specialThreshold) * 100))
})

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

function rarityClass(rarity?: number) {
  if ((rarity || 0) >= 5)
    return 'border-rose-300/70 bg-rose-50/70 text-rose-700 dark:border-rose-700/60 dark:bg-rose-950/30 dark:text-rose-200'
  if ((rarity || 0) >= 4)
    return 'border-amber-300/70 bg-amber-50/70 text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200'
  if ((rarity || 0) >= 3)
    return 'border-purple-300/70 bg-purple-50/70 text-purple-700 dark:border-purple-700/60 dark:bg-purple-950/30 dark:text-purple-200'
  return 'border-slate-200/70 bg-white/60 text-slate-700 dark:border-slate-700/60 dark:bg-slate-900/40 dark:text-slate-200'
}

function handleToggleAuto(nextVal: boolean | undefined) {
  emit('toggleAuto', nextVal !== false)
}

function handleLoadHistory() {
  showHistory.value = true
  emit('operate', 'getHistory', { includeExchanges: true })
}

const ticket = ref<SnowToolsResult['offer']>()
const exchange = ref<SnowToolsResult>()
const giftInfo = ref<SnowToolsResult>()
const sharedGift = ref<SnowToolsResult>()
const incoming = ref('')
const copyLabel = ref('复制参数')
const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
async function shareToFriend() {
  if (!sharedGift.value?.query || !canShare)
    return
  try {
    await navigator.share({ title: '雪乡围炉 · 有福同享', text: sharedGift.value.query })
  }
  catch (err) {
    if ((err as Error).name !== 'AbortError')
      copyLabel.value = '请复制参数发送'
  }
}
const options = [
  { key: 'snow_village_prefer_rare', field: 'preferRare', title: '优先种植四品及以上作物', tip: '沿用现有种子来源和四格预留。没有合适种子时按原策略种植。' },
  { key: 'snow_village_auto_ticket', field: 'autoTicket', title: '自动领取商城助力券', tip: '好友助力成功后领取，仅处理可确认免费的商品。' },
  { key: 'snow_village_auto_wish', field: 'autoWish', title: '自动祈愿（消耗祈愿券）', tip: '每 10 分钟检查一次，满 100 券十连，否则满 10 券单抽。活动结束或达到当日上限时停止。' },
] as const

function setOption(key: SnowAutomationKey, value: boolean | undefined) {
  if (key === 'snow_village_auto_wish' && value && !window.confirm('开启后将按周期消耗永久祈愿券，直到不足 10 张或达到日上限。确认开启？'))
    return
  emit('option', !!value, key)
}

async function runTool(action: string, input: Record<string, unknown> = {}) {
  if (busy.value)
    return
  if (action === 'shareGift') {
    sharedGift.value = undefined
    copyLabel.value = '复制参数'
  }
  if (action === 'getGiftDetail')
    giftInfo.value = undefined
  if (action === 'getTicketOffer' || action === 'claimTicket')
    ticket.value = undefined
  if (action === 'getExchanges')
    exchange.value = undefined
  const result = await props.request(action, input)
  if (!result?.ok)
    return
  if (action === 'shareGift')
    sharedGift.value = result
  if (action === 'getGiftDetail')
    giftInfo.value = result
  if (action === 'getTicketOffer')
    ticket.value = result.offer ?? null
  if (action === 'getExchanges')
    exchange.value = result
  if (action === 'receiveGift')
    incoming.value = ''
}

async function copyGift() {
  if (!sharedGift.value?.query)
    return
  try {
    await navigator.clipboard.writeText(sharedGift.value.query)
    copyLabel.value = '已复制'
  }
  catch {
    copyLabel.value = '请手动选中复制'
  }
}

const clock = ref(Math.floor(Date.now() / 1000))
let tick: ReturnType<typeof setInterval> | undefined
const countdown = computed(() => {
  const timing = props.activity?.timing
  if (!timing || timing.phase === 'ended')
    return ''
  const target = timing.inWishWindow ? timing.settleStartTime : timing.endTime
  const left = Math.max(0, target - clock.value)
  const prefix = timing.inWishWindow ? '祈愿剩余' : '兑换剩余'
  return `${prefix} ${Math.floor(left / 86400)} 天 ${Math.floor(left / 3600) % 24} 时 ${Math.floor(left / 60) % 60} 分`
})
onMounted(() => {
  tick = setInterval(() => {
    clock.value = Math.floor(Date.now() / 1000)
    const data = props.activity
    if (!data || busy.value || document.hidden || Date.now() - data.updatedAt < 61000)
      return
    const { beginTime, endTime, settleStartTime, phase } = data.timing
    const now = clock.value
    const expected = now < beginTime ? 'upcoming' : now >= endTime ? 'ended' : now >= settleStartTime ? 'settling' : 'active'
    if (phase !== expected)
      emit('refresh')
  }, 30000)
})
onUnmounted(() => clearInterval(tick))

const ticketPack = computed(() => shop.value?.ticketGoods.find(g => g.bonusNeed > 0) ?? shop.value?.ticketGoods[0])
const packCount = ref(1)
const packSection = ref<HTMLElement>()
const packValid = computed(() => !!ticketPack.value && Number.isInteger(packCount.value)
  && packCount.value > 0 && packCount.value <= ticketPack.value.maxCount)
const nextTier = computed(() => shareReward.value?.milestones.find(t => t.threshold > (shareReward.value?.currentScore || 0)))
const shareable = computed(() => shareReward.value?.gifts.filter(g => g.claimed < g.limit).length || 0)
watch(() => [ticketPack.value?.id, ticketPack.value?.bonusProgress, ticketPack.value?.remaining], () => {
  const pack = ticketPack.value
  if (pack)
    packCount.value = Math.max(1, Math.min(pack.bonusRemaining || 1, pack.maxCount))
}, { immediate: true })

function selectShortage(cost: number) {
  const pack = ticketPack.value
  if (!pack)
    return
  const perPack = pack.awards.find(i => i.itemId === 1056)?.count || 1
  const missing = Math.max(0, cost - (inventory.value?.ticketCount || 0))
  packCount.value = Math.max(1, Math.min(Math.ceil(missing / perPack), pack.maxCount))
  packSection.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

function buyGoods(item: SnowVillageShopGoods) {
  const count = item.isTicketGoods
    ? packCount.value
    : item.maxCount > 1
      ? Number(window.prompt(`兑换数量（1 至 ${item.maxCount}）`, '1'))
      : 1
  if (!Number.isInteger(count) || count < 1 || count > item.maxCount || !item.costs.length)
    return
  const cost = item.costs.map(c => `${c.name} ×${c.count * count}`).join('、')
  const reward = item.awards.map(i => `${i.name} ×${i.count * count}`).join('、')
  if (!window.confirm(`确认消耗 ${cost} 换取 ${reward || `${item.name} ×${count}`}？`))
    return
  emit('operate', 'shopBuy', { goodsId: item.id, count, costs: item.costs.map(c => [c.itemId, c.count]) })
}

function handleLoadShareLogs(tab = 1) {
  showShareLogs.value = true
  emit('operate', 'getShareLogs', { tab })
}
</script>

<template>
  <div v-if="activity?.onlineFound && (activity.timing.inWishWindow || activity.timing.inExchangeWindow) && wish && inventory && farmCheck" class="space-y-4">
    <!-- 顶部活动概览 -->
    <div class="module-card">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-lg text-gray-900 font-bold dark:text-white">
              {{ activity.title }}
            </h2>
            <span
              class="rounded-full px-2.5 py-0.5 text-xs font-medium"
              :class="activity.timing.phase === 'active'
                ? 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200'
                : activity.timing.phase === 'settling'
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200'
                  : 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200'"
            >
              {{ activity.timing.phaseLabel }}
            </span>
            <span
              v-if="shareOpen && shareReward?.hasClaimableMilestone"
              class="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs text-emerald-700 font-medium dark:bg-emerald-900/40 dark:text-emerald-300"
            >
              福气奖励可领
            </span>
          </div>
          <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            活动时间：{{ formatTime(activity.timing.beginTime) }} — {{ formatTime(activity.timing.settleStartTime) }}
            <span v-if="activity.timing.endTime > activity.timing.settleStartTime"> · 兑换延期至 {{ formatTime(activity.timing.endTime) }}</span>
            <span v-if="countdown" class="ml-2 text-sky-600 dark:text-sky-300">{{ countdown }}</span>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <BaseButton variant="secondary" size="sm" @click="showRules = !showRules">
            {{ showRules ? '收起说明' : '活动规则' }}
          </BaseButton>
          <BaseButton variant="secondary" size="sm" :loading="loading" @click="emit('refresh')">
            刷新
          </BaseButton>
        </div>
      </div>

      <!-- 资产总览 -->
      <div class="grid grid-cols-2 mt-4 gap-3 lg:grid-cols-5 sm:grid-cols-3">
        <div class="rounded-xl bg-sky-50/80 p-3 dark:bg-sky-950/30">
          <div class="text-xs text-sky-700 dark:text-sky-300">
            祈愿券（永久保留）
          </div>
          <div class="mt-1 text-xl text-sky-900 font-bold dark:text-sky-100">
            {{ inventory.ticketCount }}
          </div>
          <div v-if="inventory.limitedTicketCount > 0" class="text-[11px] text-sky-600 dark:text-sky-300">
            另有限时券 {{ inventory.limitedTicketCount }} 张
          </div>
        </div>
        <div class="rounded-xl bg-indigo-50/80 p-3 dark:bg-indigo-950/30">
          <div class="text-xs text-indigo-700 dark:text-indigo-300">
            星尘（永久保留）
          </div>
          <div class="mt-1 text-xl text-indigo-900 font-bold dark:text-indigo-100">
            {{ inventory.stardustCount }}
          </div>
        </div>
        <div class="rounded-xl bg-amber-50/80 p-3 dark:bg-amber-950/30">
          <div class="text-xs text-amber-700 dark:text-amber-300">
            有福同享礼包
          </div>
          <div class="mt-1 text-xl text-amber-900 font-bold dark:text-amber-100">
            {{ inventory.shareGiftCount }}
          </div>
        </div>
        <div class="rounded-xl bg-emerald-50/80 p-3 dark:bg-emerald-950/30">
          <div class="text-xs text-emerald-700 dark:text-emerald-300">
            雪乡种子礼包
          </div>
          <div class="mt-1 text-xl text-emerald-900 font-bold dark:text-emerald-100">
            {{ inventory.seedPackCount }}
          </div>
        </div>
        <div class="rounded-xl bg-purple-50/80 p-3 dark:bg-purple-950/30">
          <div class="text-xs text-purple-700 dark:text-purple-300">
            珍品催化剂
          </div>
          <div class="mt-1 text-xl text-purple-900 font-bold dark:text-purple-100">
            {{ inventory.catalystCount }}
          </div>
        </div>
      </div>

      <div
        v-if="wishOpen"
        class="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs"
        :class="farmCheck.status === 'optimal'
          ? 'bg-emerald-50/80 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200'
          : farmCheck.status === 'warning'
            ? 'bg-amber-50/90 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200'
            : 'bg-sky-50/80 text-sky-800 dark:bg-sky-950/30 dark:text-sky-200'"
      >
        <div class="flex items-start gap-2">
          <span class="i-carbon-snow-scattered mt-0.5 shrink-0 text-base" />
          <div>
            <div class="font-semibold">
              雪乡变异掉券条件（四品及以上作物）
              <span v-if="farmCheck.snowMutatedCount > 0" class="ml-1.5 rounded-full bg-sky-500 px-2 py-0.5 text-[11px] text-white">
                当前已有 {{ farmCheck.snowMutatedCount }} 块地触发雪乡变异
              </span>
            </div>
            <div class="mt-0.5 opacity-90">
              {{ farmCheck.tip }}
            </div>
          </div>
        </div>
        <div v-if="farmCheck.plantedCount > 0" class="shrink-0 font-medium">
          达标地块：{{ farmCheck.qualifiedCount }} / {{ farmCheck.plantedCount }}
        </div>
      </div>

      <!-- 折叠规则说明 -->
      <div v-if="showRules && activity.ruleSections.length" class="mt-4 border-t border-gray-200/70 pt-3 text-xs text-gray-600 space-y-3 dark:border-gray-700/60 dark:text-gray-300">
        <div v-for="sec in activity.ruleSections" :key="sec.id">
          <div class="mb-1 text-gray-800 font-semibold dark:text-gray-100">
            {{ sec.title }}
          </div>
          <ul class="list-disc pl-4 space-y-1">
            <li v-for="(line, idx) in sec.lines" :key="idx">
              {{ line }}
            </li>
          </ul>
        </div>
      </div>
    </div>

    <div v-if="wishOpen" class="module-card space-y-3">
      <h3 class="text-base font-bold">
        活动自动化
      </h3>
      <div v-for="opt in options" :key="opt.key" class="flex items-center justify-between gap-4">
        <div>
          <div class="text-sm font-medium">
            {{ opt.title }}
          </div>
          <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {{ opt.tip }}
          </div>
        </div>
        <BaseSwitch
          :model-value="automation?.[opt.key] ?? activity.automation[opt.field]"
          :disabled="autoSaving || busy"
          @update:model-value="setOption(opt.key, $event)"
        />
      </div>
      <p v-if="activity.automation.status" class="text-xs text-sky-600 dark:text-sky-300">
        {{ activity.automation.status }}
      </p>
      <div v-for="drop in farmCheck.drops" :key="drop.id" class="text-xs text-emerald-600 dark:text-emerald-400">
        {{ drop.desc || drop.item?.name || '雪乡变异掉落' }} · 已掉落 {{ drop.count }}{{ drop.limit ? `/${drop.limit}` : '' }}
      </div>
      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200/60 pt-3 dark:border-gray-700">
        <div class="text-sm">
          免费祈愿券
          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            在 PC QQ「商城 → 礼包商城 → 雪乡分享有礼」分享，好友点击后可领取 1 张祈愿券，每日限 1 次。
          </p>
          <p v-if="ticket === null" class="mt-1 text-xs">
            当前商城未下发助力商品
          </p>
          <p v-else-if="ticket" class="mt-1 text-xs">
            {{ ticket.name }} <span v-if="ticket.remaining != null">· 剩余 {{ ticket.remaining }}/{{ ticket.limit }}</span> · {{ ticket.expired ? '已过期' : ticket.soldOut ? '今日已领完' : !ticket.ready ? '等待分享助力' : ticket.safe ? '可以领取' : '无法确认免费，请在游戏内核对' }}
          </p>
        </div>
        <div class="flex gap-2">
          <BaseButton size="sm" variant="secondary" :disabled="busy" @click="runTool('getTicketOffer')">
            查询助力
          </BaseButton>
          <BaseButton v-if="ticket?.canClaim" size="sm" :disabled="busy" @click="runTool('claimTicket', { id: ticket.id })">
            领免费券
          </BaseButton>
        </div>
      </div>
      <div class="flex items-center justify-between text-sm">
        跳过游戏内祈愿动画
        <BaseSwitch :model-value="wish.skipAnim" :disabled="busy" @update:model-value="emit('operate', 'setSkipAnim', { value: !!$event })" />
      </div>
    </div>
    <BaseButton v-if="wish.available && activity.timing.phase === 'settling' && !wish.settleShown" size="sm" :disabled="busy" @click="emit('operate', 'markSettlement', {})">
      确认已查看活动结算
    </BaseButton>

    <div v-if="activity.welcome && !activity.welcome.claimed && activity.timing.inWishWindow" class="module-card flex flex-wrap items-center justify-between gap-2 text-sm">
      <span>迎新赠券 · {{ activity.welcome.items.map(i => `${i.name} ×${i.count}`).join('、') }}</span>
      <BaseButton size="sm" :disabled="busy" @click="emit('operate', 'claimWelcome', {})">
        领取迎新奖励
      </BaseButton>
    </div>

    <!-- 雪乡祈愿区 -->
    <div v-if="wish.available" class="module-card space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="text-base text-gray-900 font-bold dark:text-white">
            雪乡祈愿召唤
          </h3>
          <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            累计祈愿 {{ wish.totalWishCount }} 次 · 今日 {{ wish.dailyWishCount }}/{{ wish.dailyWishLimit }} 次
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <BaseButton variant="secondary" size="sm" @click="showPool = !showPool">
            {{ showPool ? '隐藏奖池概率' : '查看奖池概率' }}
          </BaseButton>
          <BaseButton
            variant="secondary"
            size="sm"
            :loading="operating === 'getHistory'"
            @click="handleLoadHistory"
          >
            历史记录
          </BaseButton>
        </div>
      </div>

      <!-- 特殊祈愿保底进度 -->
      <div class="rounded-xl bg-slate-50/80 p-3 dark:bg-slate-900/40">
        <div class="flex items-center justify-between text-xs">
          <span class="text-gray-700 font-medium dark:text-gray-200">
            特殊祈愿进度（每累计 10 次额外赠 1 次特殊祈愿，不扣券）
          </span>
          <span class="text-sky-600 font-semibold dark:text-sky-300">
            {{ wish.specialProgress }} / {{ wish.specialThreshold }}（再召唤 {{ wish.specialRemaining }} 次触发）
          </span>
        </div>
        <div class="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
          <div
            class="h-full rounded-full from-sky-400 to-indigo-500 bg-gradient-to-r transition-all"
            :style="{ width: `${specialPercent}%` }"
          />
        </div>
      </div>

      <!-- 手动抽奖按钮 -->
      <div v-if="wishOpen" class="flex flex-wrap items-center gap-3">
        <BaseButton
          variant="primary"
          :disabled="busy || !wish.canWishSingle"
          :loading="operating === 'wish'"
          @click="emit('operate', 'wish', { count: 1 })"
        >
          单次祈愿（消耗 {{ wish.singleCost }} 祈愿券）
        </BaseButton>
        <BaseButton
          variant="primary"
          :disabled="busy || !wish.canWishTen"
          :loading="operating === 'wish'"
          @click="emit('operate', 'wish', { count: 10 })"
        >
          十连祈愿（消耗 {{ wish.tenCost }} 祈愿券）
        </BaseButton>
      </div>

      <div v-if="ticketPack && inventory.available && activity.timing.inWishWindow && wish.dailyRemaining > 0 && inventory.ticketCount < wish.tenCost" class="flex flex-wrap gap-2">
        <BaseButton v-if="inventory.ticketCount < wish.singleCost" size="sm" variant="secondary" @click="selectShortage(wish.singleCost)">
          单抽差 {{ wish.singleCost - inventory.ticketCount }} 券 · 查看购券
        </BaseButton>
        <BaseButton v-if="wish.dailyRemaining >= 10" size="sm" variant="secondary" @click="selectShortage(wish.tenCost)">
          十连差 {{ wish.tenCost - inventory.ticketCount }} 券 · 查看购券
        </BaseButton>
      </div>

      <!-- 奖池概率折叠表 -->
      <div v-if="showPool" class="border-t border-gray-200/70 pt-3 space-y-3 dark:border-gray-700/60">
        <div>
          <div class="mb-2 text-xs text-gray-700 font-semibold dark:text-gray-200">
            常规奖池（{{ wish.normalPool.length }} 项）
          </div>
          <div class="grid grid-cols-2 gap-2 lg:grid-cols-4 sm:grid-cols-3">
            <div
              v-for="item in wish.normalPool"
              :key="`normal-${item.goodsId}-${item.itemId}`"
              class="border rounded-lg px-2.5 py-2 text-xs"
              :class="rarityClass(item.rarity)"
            >
              <div class="flex items-center justify-between gap-1 font-medium">
                <span class="truncate">{{ item.name }} ×{{ item.count }}</span>
                <span v-if="item.owned" class="shrink-0 rounded bg-emerald-600/90 px-1 text-[10px] text-white">已拥有</span>
              </div>
              <div class="mt-0.5 opacity-80">
                概率 {{ item.probability }}
              </div>
            </div>
          </div>
        </div>
        <div>
          <div class="mb-2 text-xs text-gray-700 font-semibold dark:text-gray-200">
            特殊祈愿奖池（{{ wish.specialPool.length }} 项 · 套装概率 ×10 倍）
          </div>
          <div class="grid grid-cols-2 gap-2 lg:grid-cols-5 sm:grid-cols-3">
            <div
              v-for="item in wish.specialPool"
              :key="`special-${item.goodsId}-${item.itemId}`"
              class="border rounded-lg px-2.5 py-2 text-xs"
              :class="rarityClass(item.rarity)"
            >
              <div class="flex items-center justify-between gap-1 font-medium">
                <span class="truncate">{{ item.name }} ×{{ item.count }}</span>
                <span v-if="item.owned" class="shrink-0 rounded bg-emerald-600/90 px-1 text-[10px] text-white">已拥有</span>
              </div>
              <div class="mt-0.5 opacity-80">
                概率 {{ item.probability }}
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 祈愿历史 -->
      <div v-if="showHistory && historyRecords" class="border-t border-gray-200/70 pt-3 dark:border-gray-700/60">
        <div class="mb-2 flex items-center justify-between text-xs text-gray-700 font-semibold dark:text-gray-200">
          <span>活动历史（{{ historyRecords.length }} 条）</span>
          <button class="text-sky-600 underline dark:text-sky-400" @click="showHistory = false">
            收起
          </button>
        </div>
        <div v-if="historyRecords.length === 0" class="text-xs text-gray-500">
          暂无祈愿或已确认的兑换记录
        </div>
        <div v-else class="max-h-56 overflow-y-auto text-xs space-y-1.5">
          <div
            v-for="(rec, idx) in historyRecords"
            :key="idx"
            class="flex items-center justify-between rounded-lg bg-slate-50/80 px-3 py-1.5 dark:bg-slate-900/40"
          >
            <span>
              <span class="mr-1 rounded bg-indigo-500 px-1 py-0.5 text-[10px] text-white">{{ rec.source === 3 ? (rec.local ? '本次兑换' : '兑换') : rec.source === 2 ? '特殊' : '普通' }}</span>
              {{ rec.items.map(i => `${i.name}×${i.count}`).join('、') || rec.name || `奖品#${rec.goodsId}` }}
            </span>
            <span class="text-gray-400">{{ formatTime(rec.timestamp) }}</span>
          </div>
        </div>
      </div>
    </div>

    <section v-if="ticketPack && wishOpen" ref="packSection" class="module-card space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-base font-bold">
          祈愿券礼包
        </h3>
        <span class="text-xs text-sky-700 dark:text-sky-300">钻石余额 {{ inventory.diamondCount ?? '未同步' }}</span>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <label class="text-sm">
          购买份数
          <input v-model.number="packCount" type="number" min="1" :max="ticketPack.maxCount" step="1" class="ml-2 w-24 border rounded-lg bg-transparent px-2 py-1.5">
        </label>
        <BaseButton size="sm" variant="secondary" :disabled="busy || ticketPack.soldOut" @click="packCount = 1">
          1 份
        </BaseButton>
        <BaseButton v-if="ticketPack.bonusRemaining > 0" size="sm" variant="secondary" :disabled="busy || ticketPack.maxCount < ticketPack.bonusRemaining" @click="packCount = ticketPack.bonusRemaining">
          补到满赠 · {{ ticketPack.bonusRemaining }} 份
        </BaseButton>
      </div>
      <div v-if="ticketPack.bonusNeed" class="text-xs text-amber-700 dark:text-amber-300">
        已购 {{ ticketPack.bonusProgress }}/{{ ticketPack.bonusNeed }} 份 · 再购 {{ ticketPack.bonusRemaining }} 份可得同享礼包
      </div>
      <div v-if="packValid" class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-sky-50 p-3 dark:bg-sky-950/40">
        <div class="text-sm">
          <div>获得 {{ ticketPack.awards.map(a => `${a.name} ×${(a.count * packCount).toLocaleString()}`).join('、') }}</div>
          <div class="mt-1 text-xs">
            消耗 {{ ticketPack.costs.map(c => `${c.name} ×${(c.count * packCount).toLocaleString()}`).join('、') || '价格未同步' }}
          </div>
        </div>
        <BaseButton size="sm" :disabled="busy || !ticketPack.canBuy || packCount > ticketPack.maxAffordable" @click="buyGoods(ticketPack)">
          {{ ticketPack.soldOut ? '已售罄' : !ticketPack.costs.length ? '价格未同步' : packCount > ticketPack.maxAffordable ? '余额不足' : '确认购买' }}
        </BaseButton>
      </div>
      <p v-else class="text-xs text-amber-700">
        {{ ticketPack.soldOut ? '已售罄' : `请输入 1 至 ${ticketPack.maxCount} 的整数` }}
      </p>
    </section>

    <!-- 星尘兑换商店 -->
    <div v-if="shop && shop.exchangeGoods.length > 0" class="module-card space-y-3">
      <div class="flex items-center justify-between">
        <div>
          <h3 class="text-base text-gray-900 font-bold dark:text-white">
            雪乡兑换商店
          </h3>
          <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            共 {{ shop.exchangeGoods.length }} 件商品 · 延期期间仍可兑换
            <span v-if="shop.preview" class="ml-1 text-indigo-600 dark:text-indigo-300">
              {{ shop.preview.name }} 需 {{ shop.preview.price }} 星尘
              <span v-if="shop.preview.shortage !== null">{{ shop.preview.shortage ? ` · 还差 ${shop.preview.shortage}` : ' · 余额充足' }}</span>
            </span>
          </div>
        </div>
      </div>
      <div class="grid grid-cols-1 gap-3 lg:grid-cols-3 sm:grid-cols-2">
        <div
          v-for="item in shop.exchangeGoods"
          :key="item.id"
          class="flex flex-col justify-between border border-gray-200/70 rounded-xl bg-white/60 p-3 dark:border-gray-700/60 dark:bg-gray-900/40"
        >
          <div>
            <div class="flex items-center justify-between gap-2">
              <span class="text-sm text-gray-900 font-semibold dark:text-white">{{ item.name }}</span>
              <span
                v-if="item.blockedByOwnership"
                class="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
              >
                已拥有
              </span>
              <span
                v-else-if="item.purchaseLimit > 0"
                class="text-xs text-gray-500 dark:text-gray-400"
              >
                限购 {{ item.purchasedCount }}/{{ item.purchaseLimit }}
              </span>
            </div>
            <div v-if="item.awards.length" class="mt-1 text-xs text-gray-600 dark:text-gray-300">
              获得：{{ item.awards.map(a => `${a.name}×${a.count}`).join('、') }}
            </div>
            <div v-if="item.bonusNeed > 0" class="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
              满赠进度：{{ item.bonusProgress }}/{{ item.bonusNeed }}（满额赠有福同享礼包）
            </div>
          </div>
          <div class="mt-3 flex items-center justify-between gap-2">
            <span class="text-xs text-indigo-700 font-medium dark:text-indigo-300">
              {{ item.costs.map(c => `${c.name} ×${c.count}`).join('、') || '价格未同步' }}
            </span>
            <BaseButton
              size="sm"
              :variant="item.canBuy ? 'primary' : 'secondary'"
              :disabled="busy || !item.canBuy || !activity.timing.inExchangeWindow || (item.isTicketGoods && !activity.timing.inWishWindow)"
              :loading="operating === 'shopBuy'"
              @click="buyGoods(item)"
            >
              {{ item.blockedByOwnership ? '已拥有' : item.soldOut ? '已售罄' : !item.affordable ? '余额不足' : '兑换' }}
            </BaseButton>
          </div>
        </div>
      </div>
    </div>

    <div v-if="shop?.available" class="module-card text-xs space-y-2">
      <div class="flex items-center justify-between">
        <h3 class="text-base font-bold">
          兑换记录
        </h3>
        <BaseButton variant="secondary" size="sm" :disabled="busy" @click="runTool('getExchanges')">
          查询记录
        </BaseButton>
      </div>
      <template v-if="exchange">
        <p v-if="!exchange.remote" class="text-gray-500 dark:text-gray-400">
          官方明细不可用。下方列出商店累计数量和本次运行已确认的兑换。
        </p>
        <p v-for="(g, i) in exchange.totals" :key="i">
          {{ g.name }} · 累计 {{ g.count }} 次
        </p>
        <p v-for="(r, i) in exchange.records" :key="i">
          {{ formatTime(r.timestamp) }} · {{ r.name }} {{ r.awards.map(a => `${a.name} ×${a.count}`).join('、') }}
          <span v-if="r.costs?.length">（消耗 {{ r.costs.map(a => `${a.name} ×${a.count}`).join('、') }}）</span>
        </p>
        <p v-if="!exchange.records?.length && (exchange.remote || !exchange.totals?.length)">
          {{ exchange.remote ? '暂无兑换记录' : '本次运行暂无可核实的明细' }}
        </p>
      </template>
    </div>

    <!-- 有福同享礼包与福气里程碑 -->
    <div v-if="shareOpen && shareReward" class="module-card space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="text-base text-gray-900 font-bold dark:text-white">
            有福同享礼包 · 可分享 {{ shareable }} 个
          </h3>
          <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            福气值：{{ shareReward.currentScore }} · 今日已领好友礼包 {{ shareReward.dailyClaimedCount }}/{{ shareReward.dailyClaimLimit }} 次（每次随机得祈愿券 ×1～3）
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <BaseButton
            v-if="shareReward.available"
            variant="primary"
            size="sm"
            :disabled="busy || !shareReward.open || !shareReward.hasClaimableMilestone"
            :loading="operating === 'claimMilestones'"
            @click="emit('operate', 'claimMilestones', {})"
          >
            领取福气里程碑
          </BaseButton>
          <BaseButton
            v-if="shareReward.available"
            variant="secondary"
            size="sm"
            :disabled="busy"
            :loading="operating === 'getShareLogs'"
            @click="handleLoadShareLogs(1)"
          >
            发出记录
          </BaseButton>
          <BaseButton v-if="shareReward.available" size="sm" variant="secondary" :disabled="busy" @click="handleLoadShareLogs(0)">
            领取记录
          </BaseButton>
        </div>
      </div>

      <div v-if="shareReward.available" class="text-xs space-y-3">
        <div v-for="(gift, index) in shareReward.gifts" :key="gift.uid" class="rounded-xl bg-slate-50 p-3 dark:bg-slate-900/40">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span>礼包 {{ index + 1 }} · 已领取 {{ gift.claimed }}/{{ gift.limit }}</span>
            <div class="flex gap-2">
              <BaseButton size="sm" variant="secondary" :disabled="busy" @click="runTool('getGiftDetail', { uid: gift.uid })">
                领取详情
              </BaseButton>
              <BaseButton size="sm" :disabled="busy || gift.claimed >= gift.limit || !shareReward.open" @click="runTool('shareGift', { uid: gift.uid })">
                {{ gift.claimed >= gift.limit ? '已领完' : '生成分享参数' }}
              </BaseButton>
            </div>
          </div>
          <div v-if="giftInfo?.uid === gift.uid" class="mt-2 space-y-1">
            <p v-if="!giftInfo.claimers?.length">
              暂无领取记录
            </p>
            <p v-for="(person, i) in giftInfo.claimers" :key="i">
              {{ person.name }} · {{ person.rewards }} · {{ formatTime(person.time) }}
            </p>
          </div>
          <div v-if="sharedGift?.uid === gift.uid && sharedGift.query && shareReward.open" class="mt-3 space-y-2">
            <p>仅发给想邀请的好友。好友可粘贴到下方领取，原生 QQ 卡片请在游戏内发送。</p>
            <input aria-label="分享参数" readonly :value="sharedGift.query" class="w-full border border-gray-300 rounded bg-transparent p-2" @focus="($event.target as HTMLInputElement).select()">
            <BaseButton v-if="canShare" size="sm" @click="shareToFriend">
              分享给好友
            </BaseButton>
            <BaseButton size="sm" variant="secondary" @click="copyGift">
              {{ copyLabel }}
            </BaseButton>
            <BaseButton size="sm" variant="text" @click="sharedGift = undefined">
              收起
            </BaseButton>
          </div>
        </div>
        <div v-if="shareReward.open" class="flex flex-wrap items-center gap-2">
          <input v-model.trim="incoming" aria-label="好友礼包参数" placeholder="粘贴好友分享参数或含 ARK 参数的链接" autocomplete="off" maxlength="4096" class="min-w-0 flex-1 border border-gray-300 rounded-lg bg-transparent p-2.5">
          <BaseButton size="sm" :disabled="busy || !incoming || shareReward.dailyClaimedCount >= shareReward.dailyClaimLimit" @click="runTool('receiveGift', { query: incoming })">
            领取好友礼包
          </BaseButton>
        </div>
      </div>

      <div class="flex items-center justify-between rounded-xl bg-slate-50/80 px-4 py-2.5 dark:bg-slate-900/40">
        <div>
          <div class="text-xs text-gray-800 font-medium dark:text-gray-100">
            自动领取有福同享福气里程碑（零消耗）
          </div>
          <div class="text-[11px] text-gray-500 dark:text-gray-400">
            仅在有已达标未领取的福气档位时自动领取，绝不消耗祈愿券、钻石或星尘
          </div>
        </div>
        <BaseSwitch
          :model-value="autoClaimMilestones !== false"
          :disabled="autoSaving"
          @update:model-value="handleToggleAuto"
        />
      </div>

      <p v-if="nextTier && shareReward.open" class="text-xs text-gray-500 dark:text-gray-400">
        下一档 {{ nextTier.threshold }} 福气值 · 还差 {{ nextTier.threshold - shareReward.currentScore }} 点
      </p>
      <div v-if="shareReward.milestones.length" class="grid grid-cols-2 gap-2 lg:grid-cols-5 sm:grid-cols-3">
        <div
          v-for="tier in shareReward.milestones"
          :key="tier.tierId"
          class="border rounded-xl p-2.5 text-xs"
          :class="tier.claimed
            ? 'border-emerald-200/80 bg-emerald-50/50 text-emerald-700 dark:border-emerald-800/50 dark:bg-emerald-950/20 dark:text-emerald-300'
            : tier.claimable
              ? 'border-amber-300 bg-amber-50/80 text-amber-800 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-200'
              : 'border-gray-200/70 bg-white/50 text-gray-600 dark:border-gray-700/60 dark:bg-gray-900/30 dark:text-gray-400'"
        >
          <div class="flex items-center justify-between font-semibold">
            <span>福气 {{ tier.threshold }}</span>
            <span>{{ tier.claimed ? '已领' : tier.claimable ? '可领' : '未达成' }}</span>
          </div>
          <div class="mt-1 opacity-90">
            {{ tier.rewards.map(r => `${r.name}×${r.count}`).join('、') || '-' }}
          </div>
        </div>
      </div>

      <div v-if="showShareLogs && shareLogs" class="border-t border-gray-200/70 pt-3 dark:border-gray-700/60">
        <div class="mb-2 flex items-center justify-between text-xs text-gray-700 font-semibold dark:text-gray-200">
          <span>有福同享领取记录（{{ shareLogs.length }} 条）</span>
          <button class="text-sky-600 underline dark:text-sky-400" @click="showShareLogs = false">
            收起
          </button>
        </div>
        <div v-if="shareLogs.length === 0" class="text-xs text-gray-500">
          暂无领取记录
        </div>
        <div v-else class="max-h-48 overflow-y-auto text-xs space-y-1.5">
          <div
            v-for="item in shareLogs"
            :key="item.seq"
            class="flex items-center justify-between rounded-lg bg-slate-50/80 px-3 py-1.5 dark:bg-slate-900/40"
          >
            <span>
              {{ item.actorName }}
              <span v-if="item.score > 0" class="text-emerald-600 dark:text-emerald-300"> · 福气 +{{ item.score }}</span>
              <span v-if="item.rewards.length"> · {{ item.rewards.map(r => `${r.name}×${r.count}`).join('、') }}</span>
            </span>
            <span class="text-gray-400">{{ formatTime(item.createdAt) }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
