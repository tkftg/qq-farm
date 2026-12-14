<script setup lang="ts">
import type {
  PetTravelCardFriendCountsData,
  PetTravelCardInboxItem,
  PetTravelCardItem,
} from '@/stores/pet-travel'
import { storeToRefs } from 'pinia'
import { computed, ref } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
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
const { cardBook, cardBookLoading, cardFriendCountsLoading, operating } = storeToRefs(travelStore)

const activeBookId = ref<number>(0)
const typeFilter = ref<'all' | '1' | '3' | '2'>('all')
const statusFilter = ref<'all' | 'owned' | 'missing' | 'giftable'>('all')
const keyword = ref('')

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
    const aReady = mode === 'gift' ? Number(a.canGiftTo) : Number(a.canRequestFrom)
    const bReady = mode === 'gift' ? Number(b.canGiftTo) : Number(b.canRequestFrom)
    if (bReady !== aReady)
      return bReady - aReady
    if (b.unlocked !== a.unlocked)
      return Number(b.unlocked) - Number(a.unlocked)
    return mode === 'gift' ? (a.cardCount - b.cardCount) : (b.cardCount - a.cardCount)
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

async function handleClaimProgress(rewardId: number) {
  if (!currentAccountId.value)
    return
  try {
    const res = await travelStore.claimCardProgress(rewardId, String(currentAccountId.value))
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
</script>

<template>
  <div class="module-card space-y-4">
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
        <h4 class="mb-2 text-xs text-gray-700 font-semibold dark:text-gray-300">
          图册收集进度奖励（自动领奖支持）
        </h4>
        <div class="grid grid-cols-2 gap-2 md:grid-cols-4">
          <div
            v-for="pr in currentBook.progressRewards"
            :key="pr.id"
            class="flex items-center justify-between gap-2 border rounded-lg px-3 py-2 text-xs"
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
            <BaseButton
              v-if="pr.claimable"
              size="sm"
              variant="primary"
              :loading="operating"
              :disabled="!props.connected"
              @click="handleClaimProgress(pr.id)"
            >
              领取
            </BaseButton>
            <span
              v-else
              class="rounded px-2 py-0.5 text-[11px]"
              :class="pr.claimed ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-gray-200 text-gray-500 dark:bg-gray-700 dark:text-gray-400'"
            >
              {{ pr.claimed ? '已领取' : '未达成' }}
            </span>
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
              <div class="mt-0.5 text-gray-600 dark:text-gray-300">
                明信片：{{ msg.cardName }} ({{ msg.cardTypeName }} · {{ '★'.repeat(msg.starLevel) }}) · {{ formatTs(msg.createdAt) }}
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
            <select v-model="statusFilter" class="border border-gray-300 rounded bg-white px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-700">
              <option value="all">
                全部状态
              </option>
              <option value="owned">
                已获得
              </option>
              <option value="missing">
                未获得
              </option>
              <option value="giftable">
                有多余可赠
              </option>
            </select>
            <input
              v-model="keyword"
              type="text"
              placeholder="搜索明信片名称/描述"
              class="w-44 border border-gray-300 rounded bg-white px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-700"
            >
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
                <span class="text-amber-500">{{ '★'.repeat(card.starLevel) }}</span>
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

    <!-- 好友选择弹窗：赠卡 / 索卡 -->
    <div
      v-if="friendModal.show && friendModal.card"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      @click.self="friendModal.show = false"
    >
      <div class="max-w-lg w-full border border-gray-200 rounded-xl bg-white p-4 shadow-xl dark:border-gray-700 dark:bg-gray-800" @click.stop>
        <div class="mb-3 flex items-center justify-between">
          <div>
            <h4 class="text-base text-gray-900 font-semibold dark:text-gray-100">
              {{ friendModal.mode === 'gift' ? '赠送明信片' : '向好友索要明信片' }} · {{ friendModal.card.name }}
            </h4>
            <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              {{ friendModal.mode === 'gift'
                ? `自己当前持有 ${friendModal.data?.selfCardCount ?? friendModal.card.count} 张（需保留至少 1 张）`
                : '优先显示已解锁纪念册且拥有多余张数的好友' }}
            </p>
          </div>
          <button type="button" class="text-gray-400 hover:text-gray-600" @click="friendModal.show = false">
            <span class="i-carbon-close text-xl" />
          </button>
        </div>

        <input
          v-model="friendModal.search"
          type="text"
          placeholder="搜索好友昵称或 GID"
          class="mb-3 w-full border border-gray-300 rounded-lg bg-white px-3 py-1.5 text-xs dark:border-gray-600 dark:bg-gray-700"
        >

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
              <div class="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">
                <span v-if="!f.unlocked">未解锁旅行纪念</span>
                <span v-else-if="f.cardCountValid">对方持有 ×{{ f.cardCount }}</span>
                <span v-else>对方已解锁（数量未知）</span>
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
                ? (f.canGiftTo ? '赠送' : !f.unlocked ? '未解锁' : '已拥有')
                : (f.canRequestFrom ? '索要' : !f.unlocked ? '未解锁' : '无多余卡') }}
            </BaseButton>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
