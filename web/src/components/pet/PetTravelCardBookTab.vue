<script setup lang="ts">
import type {
  PetTravelCardFriendCountsData,
  PetTravelCardInboxItem,
  PetTravelCardItem,
  PetTravelRelicItem,
} from '@/stores/pet-travel'
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { useAccountStore } from '@/stores/account'
import { usePetTravelStore } from '@/stores/pet-travel'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{
  connected: boolean
}>()

const accountStore = useAccountStore()
const travelStore = usePetTravelStore()
const toast = useToastStore()

const { currentAccountId } = storeToRefs(accountStore)
const { cardBook, cardBookLoading, relics, relicsLoading, cardFriendCountsLoading, operating } = storeToRefs(travelStore)

const memorySubTab = ref<'cards' | 'relics'>('cards')
const activeBookId = ref<number>(0)
const typeFilter = ref<'all' | '1' | '3' | '2'>('all')
const statusFilter = ref<'all' | 'owned' | 'missing' | 'giftable'>('all')
const statusFilterOptions = [
  { value: 'all', label: '全部状态' },
  { value: 'owned', label: '已获得' },
  { value: 'missing', label: '未获得' },
  { value: 'giftable', label: '有多余可赠' },
]
const keyword = ref('')

const confirmUpgradeModal = ref<{
  show: boolean
  item: PetTravelRelicItem | null
}>({
  show: false,
  item: null,
})

const friendModal = ref<{
  show: boolean
  mode: 'gift' | 'request'
  card: PetTravelCardItem | null
  data: PetTravelCardFriendCountsData | null
  search: string
}>({
  show: false,
  mode: 'gift',
  card: null,
  data: null,
  search: '',
})

const books = computed(() => cardBook.value?.books || [])
const currentBook = computed(() => {
  if (books.value.length === 0)
    return null
  return books.value.find(b => b.bookId === activeBookId.value) || books.value[0]
})

const claimableCount = computed(() => currentBook.value?.progressRewards.filter(reward => reward.claimable).length || 0)

const filteredCards = computed(() => {
  const list = currentBook.value?.cards || []
  const kw = keyword.value.trim().toLowerCase()
  return list.filter((c) => {
    if (typeFilter.value !== 'all' && String(c.type) !== typeFilter.value)
      return false
    if (statusFilter.value === 'owned' && !c.owned)
      return false
    if (statusFilter.value === 'missing' && c.owned)
      return false
    if (statusFilter.value === 'giftable' && c.giftableCount <= 0)
      return false
    if (kw && !c.name.toLowerCase().includes(kw) && !c.desc.toLowerCase().includes(kw))
      return false
    return true
  })
})

const sortedModalFriends = computed(() => {
  const raw = friendModal.value.data?.friends || []
  const kw = friendModal.value.search.trim().toLowerCase()
  const filtered = kw
    ? raw.filter(f => f.name.toLowerCase().includes(kw) || String(f.gid).includes(kw))
    : raw
  const mode = friendModal.value.mode
  return [...filtered].sort((a, b) => {
    if (mode === 'gift') {
      if (b.canGiftTo !== a.canGiftTo)
        return Number(b.canGiftTo) - Number(a.canGiftTo)
      const rank = (f: typeof a) => {
        if (f.cardCountValid && f.cardCount === 0)
          return 0
        if (f.cardCountValid)
          return 1
        return 2
      }
      const ra = rank(a)
      const rb = rank(b)
      if (ra !== rb)
        return ra - rb
      return a.cardCount - b.cardCount
    }
    if (b.canRequestFrom !== a.canRequestFrom)
      return Number(b.canRequestFrom) - Number(a.canRequestFrom)
    return b.cardCount - a.cardCount
  })
})

function formatTs(sec: number) {
  if (!sec || sec <= 0)
    return '-'
  return new Date(sec * 1000).toLocaleString('zh-CN', { hour12: false })
}

async function handleRefresh(force = true) {
  if (!currentAccountId.value)
    return
  await travelStore.fetchCardBook(force, String(currentAccountId.value))
}

async function handleRefreshRelics(force = true) {
  if (!currentAccountId.value)
    return
  await travelStore.fetchRelics(force, String(currentAccountId.value))
}

function switchMemorySubTab(nextTab: 'cards' | 'relics') {
  memorySubTab.value = nextTab
  if (nextTab === 'relics' && !relics.value && currentAccountId.value) {
    void travelStore.fetchRelics(false, String(currentAccountId.value))
  }
}

function formatGold(gold: number) {
  const n = Number(gold) || 0
  if (n >= 100000000)
    return `${(n / 100000000).toFixed(2).replace(/\.00$/, '')}亿`
  if (n >= 10000)
    return `${Math.round(n / 10000)}万`
  return String(n)
}

async function executeUpgradeRelic(item: PetTravelRelicItem) {
  if (!currentAccountId.value)
    return
  try {
    const res = await travelStore.upgradeRelic(item.collectionId, String(currentAccountId.value))
    const nextStar = res?.starLevel || item.nextStarLevel || (item.starLevel + 1)
    toast.success(`${item.activated ? '升星' : '激活'}成功：「${item.name}」已达 ${nextStar}★`)
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '操作失败')
  }
}

function requestUpgradeRelic(item: PetTravelRelicItem) {
  if (!item.activated || item.nextGoldCost <= 0) {
    void executeUpgradeRelic(item)
    return
  }
  confirmUpgradeModal.value = { show: true, item }
}

async function confirmUpgradeRelic() {
  const item = confirmUpgradeModal.value.item
  confirmUpgradeModal.value.show = false
  if (!item)
    return
  await executeUpgradeRelic(item)
}

async function handleSwitchRelicDisplay(collectionId: number, name: string) {
  if (!currentAccountId.value)
    return
  try {
    await travelStore.switchRelicDisplay(collectionId, String(currentAccountId.value))
    toast.success(collectionId > 0 ? `已将「${name}」设为场景展示` : '已取消主场景藏品展示')
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '切换展示失败')
  }
}

async function handleClearRelicNew(collectionId = 0) {
  if (!currentAccountId.value)
    return
  try {
    const res = await travelStore.clearRelicNew(collectionId, String(currentAccountId.value))
    const count = Array.isArray(res?.clearedIds) ? res.clearedIds.length : 0
    toast.success(count > 0 ? `已清除 ${count} 个新藏品标记` : '当前没有新藏品标记')
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '清除标记失败')
  }
}

async function handleClaimRelicScoreReward() {
  if (!currentAccountId.value)
    return
  try {
    const res = await travelStore.claimRelicScoreReward(String(currentAccountId.value))
    const text = Array.isArray(res?.rewards) ? res.rewards.map((r: any) => `${r.name}×${r.count}`).join('、') : ''
    toast.success(text ? `已领取评分奖励：${text}` : '评分奖励已领取')
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '领取评分奖励失败')
  }
}

async function handleUnlockCard(card: PetTravelCardItem) {
  if (!currentAccountId.value)
    return
  try {
    await travelStore.unlockCard(card.cardId, String(currentAccountId.value))
    toast.success(`已解锁明信片「${card.name}」`)
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '解锁明信片失败')
  }
}

async function handleClaimProgress() {
  const bookId = currentBook.value?.bookId
  if (!currentAccountId.value || !bookId || !props.connected || operating.value || !claimableCount.value)
    return
  try {
    const res = await travelStore.claimCardProgress(bookId, String(currentAccountId.value))
    const text = Array.isArray(res?.rewards) ? res.rewards.map((r: any) => `${r.name}×${r.count}`).join('、') : ''
    toast.success(text ? `领取进度奖励成功：${text}` : '进度奖励已领取')
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '领取进度奖励失败')
  }
}

async function handleClearNew() {
  if (!currentAccountId.value)
    return
  try {
    const res = await travelStore.clearNewCards([], String(currentAccountId.value))
    const count = Array.isArray(res?.clearedCardIds) ? res.clearedCardIds.length : 0
    toast.success(count > 0 ? `已清除 ${count} 个新卡标记` : '当前没有新卡标记')
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '清除失败')
  }
}

async function handleClaimGift(msg: PetTravelCardInboxItem) {
  if (!currentAccountId.value)
    return
  try {
    await travelStore.claimCardGift(msg.messageId, String(currentAccountId.value))
    toast.success(`已领取好友赠卡「${msg.cardName}」`)
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '领取赠卡失败')
  }
}

async function handleAgreeRequest(msg: PetTravelCardInboxItem) {
  if (!currentAccountId.value)
    return
  try {
    await travelStore.agreeCardRequest(msg.messageId, String(currentAccountId.value))
    toast.success(`已同意并将「${msg.cardName}」送给 ${msg.senderName}`)
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '同意索卡失败')
  }
}

async function handleRejectRequest(msg: PetTravelCardInboxItem) {
  if (!currentAccountId.value)
    return
  try {
    await travelStore.rejectCardRequest(msg.messageId, String(currentAccountId.value))
    toast.success('已拒绝该条索卡请求')
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '操作失败')
  }
}

async function openFriendModal(card: PetTravelCardItem, mode: 'gift' | 'request') {
  if (!currentAccountId.value)
    return
  friendModal.value = {
    show: true,
    mode,
    card,
    data: null,
    search: '',
  }
  try {
    const data = await travelStore.fetchCardFriendCounts(card.cardId, String(currentAccountId.value))
    if (friendModal.value.show && friendModal.value.card?.cardId === card.cardId) {
      friendModal.value.data = data
    }
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '读取好友持有情况失败')
  }
}

async function submitFriendAction(targetGid: number, targetName: string) {
  const card = friendModal.value.card
  const mode = friendModal.value.mode
  if (!card || !currentAccountId.value)
    return
  try {
    if (mode === 'gift') {
      await travelStore.giftCard(card.cardId, targetGid, String(currentAccountId.value))
      toast.success(`已将「${card.name}」赠送给 ${targetName}`)
    }
    else {
      await travelStore.requestCard(card.cardId, targetGid, String(currentAccountId.value))
      toast.success(`已向 ${targetName} 发出「${card.name}」索要请求`)
    }
    friendModal.value.show = false
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '操作失败')
  }
}
function handleFriendModalEsc(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && friendModal.value.show)
    friendModal.value.show = false
}

onMounted(() => {
  window.addEventListener('keydown', handleFriendModalEsc)
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleFriendModalEsc)
})
</script>

<template>
  <div class="module-card space-y-4">
    <!-- 旅行纪念二级子页签：明信片册 / 文创藏品 -->
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--surface-border)] pb-3">
      <div class="segmented segmented-accent inline-flex flex-wrap gap-1">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-xs"
          :aria-pressed="memorySubTab === 'cards'"
          @click="switchMemorySubTab('cards')"
        >
          <span class="i-carbon-image" aria-hidden="true" />
          <span>明信片册</span>
          <span v-if="cardBook" class="opacity-85 tabular-nums">({{ cardBook.stats.collectedCards }}/{{ cardBook.stats.totalCards }})</span>
          <span
            v-if="(cardBook?.stats?.redDotCount || 0) > 0"
            class="rounded-full bg-rose-600 px-1.5 py-0.2 text-[10px] text-white font-bold"
          >
            {{ cardBook?.stats?.redDotCount }}
          </span>
        </button>

        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-xs"
          :aria-pressed="memorySubTab === 'relics'"
          @click="switchMemorySubTab('relics')"
        >
          <span class="i-carbon-trophy" aria-hidden="true" />
          <span>文创藏品</span>
          <span v-if="relics" class="opacity-85 tabular-nums">({{ relics.stats.activatedCount }}/{{ relics.stats.totalCount }})</span>
          <span
            v-if="(relics?.stats?.redDotCount || 0) > 0"
            class="rounded-full bg-rose-600 px-1.5 py-0.2 text-[10px] text-white font-bold"
          >
            {{ relics?.stats?.redDotCount }}
          </span>
        </button>
      </div>
      <span class="text-[11px] text-[var(--muted-text)]">
        明信片（各地游历获得） · 文创藏品（熊猫基地游历带回，严格仅手动升星）
      </span>
    </div>

    <template v-if="memorySubTab === 'cards'">
      <div v-if="cardBookLoading && !cardBook" class="py-10 text-center text-gray-500">
        <div class="i-svg-spinners-ring-resize mx-auto mb-2 text-2xl" />
        <p class="text-sm">
          正在读取旅行纪念图册...
        </p>
      </div>

      <div v-else-if="!cardBook" class="py-8 text-center text-xs text-gray-500 space-y-2 dark:text-gray-400">
        <p>尚未读取旅行纪念图册数据，请确认账号已登录且功能已解锁。</p>
        <BaseButton size="sm" variant="secondary" :loading="cardBookLoading" @click="handleRefresh(true)">
          加载图册
        </BaseButton>
      </div>

      <template v-else>
        <!-- 顶部进度与碎片额度摘要 -->
        <div class="flex flex-wrap items-center justify-between gap-3 border border-gray-200 rounded-lg bg-gray-50/70 p-3 dark:border-gray-700 dark:bg-gray-900/30">
          <div class="min-w-0 flex-1 space-y-1.5">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-sm text-gray-900 font-semibold dark:text-gray-100">
                {{ currentBook?.name || '旅行纪念图册' }}
              </span>
              <span class="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-700 font-medium dark:bg-amber-900/40 dark:text-amber-300">
                已收集 {{ currentBook?.collectedCount || 0 }} / {{ currentBook?.totalCount || 0 }} ({{ currentBook?.completionRate || 0 }}%)
              </span>
              <span class="rounded bg-blue-100 px-2 py-0.5 text-xs text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">
                {{ cardBook.fragmentItemName }}：{{ cardBook.fragmentCount }}
              </span>
              <span class="rounded bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                今日赠卡 {{ cardBook.quota.dailyGiftRemaining }}/{{ cardBook.quota.dailyGiftLimit }} · 索卡 {{ cardBook.quota.dailyRequestRemaining }}/{{ cardBook.quota.dailyRequestLimit }}
                <template v-if="cardBook.quota.dailyClaimRemaining != null">
                  · 今日可收 {{ cardBook.quota.dailyClaimRemaining }}
                </template>
              </span>
            </div>
            <div class="h-2 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
              <div
                class="h-full rounded-full from-amber-400 to-emerald-500 bg-gradient-to-r transition-all"
                :style="{ width: `${currentBook?.completionRate || 0}%` }"
              />
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <BaseButton
              v-if="(cardBook.stats.newCardCount || 0) > 0"
              size="sm"
              variant="secondary"
              :loading="operating"
              :disabled="!props.connected"
              @click="handleClearNew"
            >
              清除 NEW ({{ cardBook.stats.newCardCount }})
            </BaseButton>
            <BaseButton size="sm" variant="secondary" :loading="cardBookLoading" @click="handleRefresh(true)">
              <span class="i-carbon-renew mr-1" />
              刷新图册
            </BaseButton>
          </div>
        </div>

        <!-- 收集进度奖励 -->
        <div v-if="currentBook?.progressRewards?.length" class="border border-gray-200 rounded-lg p-3 dark:border-gray-700">
          <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h4 class="text-sm font-semibold">
              图册收集进度奖励
            </h4>
            <BaseButton
              v-if="claimableCount"
              size="sm"
              variant="primary"
              :loading="operating"
              :disabled="!props.connected || operating"
              @click="handleClaimProgress"
            >
              领取本册奖励（{{ claimableCount }} 档）
            </BaseButton>
          </div>
          <div class="grid grid-cols-2 gap-2 md:grid-cols-4">
            <div
              v-for="pr in currentBook.progressRewards"
              :key="pr.id"
              class="flex flex-wrap items-center justify-between gap-2 border rounded-lg px-3 py-2 text-xs"
              :class="pr.claimable
                ? 'border-amber-300 bg-amber-50/70 dark:border-amber-700 dark:bg-amber-900/20'
                : pr.claimed
                  ? 'border-emerald-200 bg-emerald-50/40 dark:border-emerald-800/40 dark:bg-emerald-900/10'
                  : 'border-gray-200 bg-gray-50/40 dark:border-gray-700 dark:bg-gray-900/20'"
            >
              <div>
                <div class="text-gray-900 font-medium dark:text-gray-100">
                  集齐 {{ pr.requiredUniqueCardCount }} 张
                </div>
                <div class="mt-0.5 text-[11px] text-amber-600 dark:text-amber-400">
                  {{ pr.rewards.map(r => `${r.name}×${r.count}`).join('、') }}
                </div>
              </div>
              <span v-if="pr.claimable" class="text-amber-800 font-medium dark:text-amber-300">可领取</span>
              <span v-else-if="pr.claimed" class="text-emerald-700 dark:text-emerald-300">已领取</span>
              <span v-else class="text-gray-600 dark:text-gray-400">未达成</span>
            </div>
          </div>
        </div>

        <!-- 卡册收件箱 -->
        <div v-if="cardBook.inbox.length > 0" class="border border-blue-200 rounded-lg bg-blue-50/40 p-3 dark:border-blue-800/50 dark:bg-blue-900/10">
          <h4 class="mb-2 text-xs text-blue-800 font-semibold dark:text-blue-300">
            明信片收件箱 ({{ cardBook.inbox.length }})
          </h4>
          <div class="space-y-2">
            <div
              v-for="msg in cardBook.inbox"
              :key="msg.messageId"
              class="flex flex-wrap items-center justify-between gap-2 border border-blue-200/80 rounded bg-white px-3 py-2 text-xs dark:border-blue-800/40 dark:bg-gray-800"
            >
              <div>
                <div class="flex items-center gap-2 text-gray-900 font-medium dark:text-gray-100">
                  <span
                    class="rounded px-1.5 py-0.5 text-[10px]"
                    :class="msg.type === 1 ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'"
                  >
                    {{ msg.typeName }}
                  </span>
                  <span>{{ msg.senderName }}</span>
                  <span class="text-gray-400 font-normal">({{ msg.fromGid }})</span>
                </div>
                <div class="mt-0.5 flex flex-wrap items-center gap-1 text-gray-600 dark:text-gray-300">
                  <span>明信片：{{ msg.cardName }} ({{ msg.cardTypeName }} · </span>
                  <span class="inline-flex items-center text-amber-500" :aria-label="`${msg.starLevel}星`">
                    <span v-for="n in msg.starLevel" :key="n" class="i-carbon-star-filled text-[11px]" aria-hidden="true" />
                  </span>
                  <span>) · {{ formatTs(msg.createdAt) }}</span>
                </div>
              </div>
              <div class="flex items-center gap-2">
                <BaseButton
                  v-if="msg.type === 1"
                  size="sm"
                  variant="primary"
                  :loading="operating"
                  :disabled="!props.connected"
                  @click="handleClaimGift(msg)"
                >
                  领取赠卡
                </BaseButton>
                <template v-else-if="msg.type === 2">
                  <BaseButton
                    size="sm"
                    variant="primary"
                    :loading="operating"
                    :disabled="!props.connected || !msg.canAgree"
                    @click="handleAgreeRequest(msg)"
                  >
                    {{ msg.canAgree ? '同意赠送' : msg.selfGiftableCount <= 0 ? '无多余卡' : '额度已满' }}
                  </BaseButton>
                  <BaseButton
                    size="sm"
                    variant="secondary"
                    :loading="operating"
                    :disabled="!props.connected"
                    @click="handleRejectRequest(msg)"
                  >
                    拒绝
                  </BaseButton>
                </template>
              </div>
            </div>
          </div>
        </div>

        <!-- 筛选与明信片网格 -->
        <div class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                v-for="opt in [
                  { key: 'all', label: '全部分类' },
                  { key: '1', label: '景点' },
                  { key: '3', label: '特产' },
                  { key: '2', label: '事件' },
                ]"
                :key="opt.key"
                type="button"
                class="border rounded px-2.5 py-1 transition"
                :class="typeFilter === opt.key
                  ? 'border-amber-400 bg-amber-50 text-amber-700 font-medium dark:border-amber-600 dark:bg-amber-900/30 dark:text-amber-300'
                  : 'border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300'"
                @click="typeFilter = opt.key as any"
              >
                {{ opt.label }}
              </button>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <BaseSelect
                :model-value="statusFilter"
                size="sm"
                class="w-32"
                :options="statusFilterOptions"
                @change="val => statusFilter = String(val) as 'all' | 'owned' | 'missing' | 'giftable'"
              />
              <div class="w-48">
                <BaseInput
                  v-model="keyword"
                  size="sm"
                  placeholder="搜索明信片名称/描述"
                  clearable
                />
              </div>
            </div>
          </div>

          <div v-if="filteredCards.length === 0" class="py-6 text-center text-xs text-gray-400">
            没有符合筛选条件的明信片。
          </div>

          <div v-else class="grid grid-cols-1 gap-2.5 lg:grid-cols-4 md:grid-cols-2">
            <div
              v-for="card in filteredCards"
              :key="card.cardId"
              class="flex flex-col justify-between border rounded-lg p-3 text-xs transition"
              :class="card.owned
                ? 'border-emerald-200 bg-emerald-50/30 dark:border-emerald-800/50 dark:bg-emerald-900/10'
                : 'border-gray-200 bg-gray-50/50 opacity-85 dark:border-gray-700 dark:bg-gray-900/20'"
            >
              <div>
                <div class="flex items-start justify-between gap-2">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="text-sm text-gray-900 font-semibold dark:text-gray-100">{{ card.name }}</span>
                    <span v-if="card.isNew" class="rounded bg-rose-500 px-1 py-0.2 text-[10px] text-white font-bold">NEW</span>
                  </div>
                  <span
                    class="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium"
                    :class="card.owned ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-gray-200 text-gray-500 dark:bg-gray-700 dark:text-gray-400'"
                  >
                    {{ card.owned ? `持有 ×${card.count}` : '未获得' }}
                  </span>
                </div>

                <div class="mt-1 flex items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400">
                  <span class="rounded bg-gray-100 px-1.5 py-0.2 dark:bg-gray-700">{{ card.typeName }}</span>
                  <span class="inline-flex items-center gap-0.5 text-amber-500" :aria-label="`${card.starLevel}星`">
                    <span v-for="n in card.starLevel" :key="n" class="i-carbon-star-filled text-xs" aria-hidden="true" />
                  </span>
                  <span v-if="card.giftableCount > 0" class="text-blue-600 dark:text-blue-400">可赠 {{ card.giftableCount }}</span>
                </div>

                <p class="mt-1.5 text-gray-600 leading-relaxed dark:text-gray-300">
                  {{ card.desc || '暂无描述' }}
                </p>

                <p v-if="card.owned && card.firstAcquiredSourceName" class="mt-1 text-[11px] text-gray-400">
                  首次来源：{{ card.firstAcquiredSourceName }}
                  <span v-if="card.firstAcquiredDogName">（{{ card.firstAcquiredDogName }}）</span>
                  <span v-else-if="card.firstGiftSenderName">（{{ card.firstGiftSenderName }}）</span>
                </p>
              </div>

              <div class="mt-3 flex flex-wrap items-center gap-1.5">
                <template v-if="!card.owned">
                  <BaseButton
                    v-if="card.unlockFragmentCost > 0"
                    size="sm"
                    :variant="card.canUnlockByFragment ? 'primary' : 'secondary'"
                    class="flex-1"
                    :loading="operating"
                    :disabled="!props.connected || !card.canUnlockByFragment"
                    @click="handleUnlockCard(card)"
                  >
                    碎片解锁 ({{ card.unlockFragmentCost }})
                  </BaseButton>
                  <BaseButton
                    v-if="card.canExchange"
                    size="sm"
                    variant="secondary"
                    :loading="operating"
                    :disabled="!props.connected || cardBook.quota.dailyRequestRemaining <= 0"
                    @click="openFriendModal(card, 'request')"
                  >
                    索卡
                  </BaseButton>
                </template>
                <template v-else-if="card.giftableCount > 0">
                  <BaseButton
                    size="sm"
                    variant="secondary"
                    class="w-full"
                    :loading="operating"
                    :disabled="!props.connected || !card.canGift"
                    @click="openFriendModal(card, 'gift')"
                  >
                    {{ card.canGift ? `赠送好友 (可赠 ${card.giftableCount})` : '今日赠卡额度已用完' }}
                  </BaseButton>
                </template>
              </div>
            </div>
          </div>
        </div>
      </template>
    </template>

    <!-- 文创藏品页签 -->
    <template v-else>
      <div v-if="relicsLoading && !relics" class="py-10 text-center text-gray-500">
        <div class="i-svg-spinners-ring-resize mx-auto mb-2 text-2xl" />
        <p class="text-sm">
          正在读取文创藏品...
        </p>
      </div>

      <div v-else-if="!relics" class="py-8 text-center text-xs text-gray-500 space-y-2 dark:text-gray-400">
        <p>尚未读取文创藏品数据，请确认账号已登录。</p>
        <BaseButton size="sm" variant="secondary" :loading="relicsLoading" @click="handleRefreshRelics(true)">
          加载文创藏品
        </BaseButton>
      </div>

      <template v-else>
        <!-- 文创藏品顶部评分与展示摘要 -->
        <div class="flex flex-wrap items-center justify-between gap-3 border border-gray-200 rounded-lg bg-gray-50/70 p-3 dark:border-gray-700 dark:bg-gray-900/30">
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <span class="text-sm text-gray-900 font-semibold dark:text-gray-100">
              文创藏品总览
            </span>
            <span class="rounded bg-amber-100 px-2 py-0.5 text-amber-700 font-medium dark:bg-amber-900/40 dark:text-amber-300">
              文创评分：{{ relics.relicScore }}
            </span>
            <span class="rounded bg-emerald-100 px-2 py-0.5 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
              已激活 {{ relics.stats.activatedCount }}/{{ relics.stats.totalCount }}
            </span>
            <span class="rounded bg-blue-100 px-2 py-0.5 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">
              场景陈列：{{ relics.displayedItemName || '暂未陈列' }}
            </span>
            <span class="rounded bg-gray-100 px-2 py-0.5 text-gray-600 dark:bg-gray-700 dark:text-gray-300">
              珍藏室总评分 {{ relics.globalCurrentScore }}{{ relics.nextScoreRewardTarget > 0 ? ` / 下一档 ${relics.nextScoreRewardTarget}` : '' }}
            </span>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <BaseButton
              v-if="relics.canClaimScoreReward"
              size="sm"
              variant="primary"
              :loading="operating"
              :disabled="!props.connected"
              @click="handleClaimRelicScoreReward"
            >
              领取评分奖励
            </BaseButton>
            <BaseButton
              v-if="relics.stats.newCount > 0"
              size="sm"
              variant="secondary"
              :loading="operating"
              :disabled="!props.connected"
              @click="handleClearRelicNew(0)"
            >
              清除 NEW ({{ relics.stats.newCount }})
            </BaseButton>
            <BaseButton size="sm" variant="secondary" :loading="relicsLoading" @click="handleRefreshRelics(true)">
              <span class="i-carbon-renew mr-1" />
              刷新藏品
            </BaseButton>
          </div>
        </div>

        <!-- 系列分组 -->
        <div
          v-for="series in relics.series"
          :key="series.seriesId"
          class="border border-gray-200 rounded-lg p-3 space-y-3 dark:border-gray-700"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-sm text-gray-900 font-semibold dark:text-gray-100">{{ series.name }}</span>
              <span class="rounded bg-purple-100 px-1.5 py-0.5 text-[11px] text-purple-700 dark:bg-purple-900/40 dark:text-purple-300">
                {{ series.rarityName }}
              </span>
              <span v-if="series.cityName" class="rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                {{ series.cityName }}产出
              </span>
            </div>
            <span class="text-xs text-gray-500 dark:text-gray-400">
              已激活 {{ series.activatedCount }}/{{ series.totalCount }} · 系列评分 {{ series.score }}
            </span>
          </div>

          <p v-if="series.desc" class="text-xs text-gray-500 dark:text-gray-400">
            {{ series.desc }}
          </p>

          <div class="grid grid-cols-1 gap-2.5 lg:grid-cols-3 md:grid-cols-2">
            <div
              v-for="item in series.items"
              :key="item.collectionId"
              class="flex flex-col justify-between border rounded-lg p-3 text-xs transition"
              :class="item.activated
                ? 'border-emerald-200 bg-emerald-50/30 dark:border-emerald-800/50 dark:bg-emerald-900/10'
                : item.canActivate
                  ? 'border-amber-300 bg-amber-50/50 dark:border-amber-700 dark:bg-amber-900/15'
                  : 'border-gray-200 bg-gray-50/50 opacity-85 dark:border-gray-700 dark:bg-gray-900/20'"
            >
              <div>
                <div class="flex items-start justify-between gap-2">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="text-sm text-gray-900 font-semibold dark:text-gray-100">{{ item.name }}</span>
                    <span v-if="item.isNew" class="rounded bg-rose-500 px-1 py-0.2 text-[10px] text-white font-bold">NEW</span>
                    <span v-if="item.isDisplayed" class="rounded bg-blue-500 px-1.5 py-0.2 text-[10px] text-white font-medium">展示中</span>
                  </div>
                  <span class="inline-flex shrink-0 items-center gap-0.5 text-amber-500" :aria-label="`${item.starLevel}/${item.maxStarLevel}星`">
                    <span v-for="n in item.starLevel" :key="`on-${n}`" class="i-carbon-star-filled text-xs" aria-hidden="true" />
                    <span v-for="n in Math.max(0, item.maxStarLevel - item.starLevel)" :key="`off-${n}`" class="i-carbon-star text-xs opacity-45" aria-hidden="true" />
                  </span>
                </div>

                <div class="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400">
                  <span>拥有本体：×{{ item.ownCount }}</span>
                  <span v-if="item.activated" class="text-amber-600 dark:text-amber-400">评分 {{ item.currentScore }}</span>
                  <span v-if="item.firstObtainedTime > 0">首次获得：{{ formatTs(item.firstObtainedTime) }}</span>
                </div>

                <p class="mt-1.5 text-gray-600 leading-relaxed dark:text-gray-300">
                  {{ item.desc }}
                </p>

                <div v-if="!item.isMaxStar" class="mt-2 rounded bg-gray-100/80 px-2 py-1 text-[11px] text-gray-600 dark:bg-gray-800/80 dark:text-gray-300">
                  <span>{{ item.activated ? `升至 ${item.nextStarLevel}★` : '激活 (1★)' }}需：</span>
                  <span>本体 ×{{ item.nextNeedCount }}</span>
                  <span v-if="item.nextGoldCost > 0">
                    + {{ formatGold(item.nextGoldCost) }}金币
                    <span v-if="!item.goldEnough" class="text-rose-500">(金币不足)</span>
                  </span>
                  <span v-else class="text-emerald-600 dark:text-emerald-400">(免费)</span>
                </div>
                <div v-else class="mt-2 text-[11px] text-emerald-600 font-medium dark:text-emerald-400">
                  已达最高 {{ item.maxStarLevel }}★ 满星
                </div>
              </div>

              <div class="mt-3 flex flex-wrap items-center gap-1.5">
                <template v-if="!item.activated">
                  <BaseButton
                    size="sm"
                    :variant="item.canActivate ? 'primary' : 'secondary'"
                    class="w-full"
                    :loading="operating"
                    :disabled="!props.connected || !item.canActivate"
                    @click="requestUpgradeRelic(item)"
                  >
                    {{ item.canActivate ? '激活藏品 (1★)' : '游历熊猫基地获取' }}
                  </BaseButton>
                </template>
                <template v-else>
                  <BaseButton
                    v-if="!item.isMaxStar"
                    size="sm"
                    :variant="item.canUpgrade ? 'primary' : 'secondary'"
                    class="flex-1"
                    :loading="operating"
                    :disabled="!props.connected || !item.canUpgrade"
                    @click="requestUpgradeRelic(item)"
                  >
                    {{ item.canUpgrade ? `升至 ${item.nextStarLevel}★` : '条件未满足' }}
                  </BaseButton>
                  <BaseButton
                    size="sm"
                    variant="secondary"
                    class="flex-1"
                    :loading="operating"
                    :disabled="!props.connected"
                    @click="handleSwitchRelicDisplay(item.isDisplayed ? 0 : item.collectionId, item.name)"
                  >
                    {{ item.isDisplayed ? '取消展示' : '场景展示' }}
                  </BaseButton>
                </template>
              </div>
            </div>
          </div>
        </div>
      </template>
    </template>

    <!-- 文创藏品消耗金币升星确认弹窗 -->
    <ConfirmModal
      :show="confirmUpgradeModal.show"
      title="确认消耗金币升星文创藏品"
      :message="confirmUpgradeModal.item
        ? `确定消耗 ${confirmUpgradeModal.item.nextNeedCount} 个「${confirmUpgradeModal.item.name}」本体与 ${formatGold(confirmUpgradeModal.item.nextGoldCost)} 金币，将其升至 ${confirmUpgradeModal.item.nextStarLevel}★（评分 ${confirmUpgradeModal.item.currentScore} → ${confirmUpgradeModal.item.nextStarScore}）吗？`
        : ''"
      confirm-text="确认升星"
      :loading="operating"
      @confirm="confirmUpgradeRelic"
      @cancel="confirmUpgradeModal.show = false"
      @close="confirmUpgradeModal.show = false"
    />

    <!-- 好友选择弹窗：赠卡 / 索卡 -->
    <div
      v-if="friendModal.show && friendModal.card"
      role="dialog"
      aria-modal="true"
      aria-labelledby="card-friend-modal-title"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
      @click.self="friendModal.show = false"
    >
      <div class="glass-dialog max-w-lg w-full p-5" @click.stop>
        <div class="mb-3 flex items-center justify-between">
          <div>
            <h4 id="card-friend-modal-title" class="text-base text-[var(--theme-text)] font-semibold">
              {{ friendModal.mode === 'gift' ? '赠送明信片' : '向好友索要明信片' }} · {{ friendModal.card.name }}
            </h4>
            <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
              {{ friendModal.mode === 'gift'
                ? `自己当前持有 ${friendModal.data?.selfCardCount ?? friendModal.card.count} 张（需保留至少 1 张）`
                : '优先显示拥有多余张数（持有 ≥ 2 张）的好友' }}
            </p>
          </div>
          <button
            type="button"
            class="min-h-8 min-w-8 flex items-center justify-center rounded-lg text-[var(--muted-text)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--theme-text)]"
            aria-label="关闭弹窗"
            @click="friendModal.show = false"
          >
            <span class="i-carbon-close text-xl" />
          </button>
        </div>

        <div class="mb-3">
          <BaseInput
            v-model="friendModal.search"
            size="sm"
            placeholder="搜索好友昵称或 GID"
            clearable
          />
        </div>

        <div v-if="cardFriendCountsLoading" class="py-8 text-center text-xs text-gray-400">
          正在查询好友明信片数量...
        </div>
        <div v-else-if="sortedModalFriends.length === 0" class="py-8 text-center text-xs text-gray-400">
          暂无可选好友。
        </div>
        <div v-else class="max-h-80 overflow-y-auto space-y-2">
          <div
            v-for="f in sortedModalFriends"
            :key="f.gid"
            class="flex items-center justify-between gap-2 border border-gray-200 rounded-lg px-3 py-2 text-xs dark:border-gray-700"
          >
            <div class="min-w-0">
              <div class="truncate text-sm text-gray-900 font-medium dark:text-gray-100">
                {{ f.name }} <span class="text-xs text-gray-400 font-normal">({{ f.gid }})</span>
              </div>
              <div class="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-gray-500 dark:text-gray-400">
                <template v-if="friendModal.mode === 'gift' && f.dailyClaimRemaining != null">
                  <span :class="f.dailyClaimRemaining > 0 ? 'text-sky-600 dark:text-sky-400' : 'text-rose-500 dark:text-rose-400'">
                    {{ f.dailyClaimRemaining > 0 ? `今日可收取次数：${f.dailyClaimRemaining}` : '今日收取次数已达上限' }}
                  </span>
                </template>
                <span v-if="f.cardCountValid && f.cardCount === 0" class="text-emerald-600 dark:text-emerald-400">对方未拥有（推荐赠送）</span>
                <span v-else-if="f.cardCountValid">对方持有 ×{{ f.cardCount }}</span>
                <span v-else>对方持有数量未公开</span>
              </div>
            </div>
            <BaseButton
              size="sm"
              :variant="(friendModal.mode === 'gift' ? f.canGiftTo : f.canRequestFrom) ? 'primary' : 'secondary'"
              :loading="operating"
              :disabled="!props.connected || !(friendModal.mode === 'gift' ? f.canGiftTo : f.canRequestFrom)"
              @click="submitFriendAction(f.gid, f.name)"
            >
              {{ friendModal.mode === 'gift'
                ? (f.canGiftTo ? '赠送' : (f.dailyClaimRemaining === 0 ? '收取已满' : '不可赠送'))
                : (f.canRequestFrom ? '索要' : '无多余卡') }}
            </BaseButton>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
