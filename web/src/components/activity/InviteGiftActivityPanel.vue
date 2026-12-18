<script setup lang="ts">
import type {
  InviteGiftActivityData,
  InviteGiftQueryKind,
  InviteGiftQueryState,
} from '@/stores/activity'
import { computed, ref } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{
  activity: InviteGiftActivityData | null
  loading?: boolean
  operating?: string
  queries?: Record<InviteGiftQueryKind, InviteGiftQueryState>
}>()

const emit = defineEmits<{
  refresh: []
  operate: [action: string, input: Record<string, unknown>]
  query: [kind: InviteGiftQueryKind]
}>()

const showRules = ref(false)
const activeShopTab = ref<'item' | 'gift'>('item')
const showRelations = ref(false)
const showRecords = ref(false)
const buyCounts = ref<Record<number, number>>({})

const busy = computed(() => Boolean(props.loading || props.operating || !props.activity))
const inviteGift = computed(() => props.activity?.inviteGift || null)
const itemShop = computed(() => props.activity?.itemShop || null)
const giftShop = computed(() => props.activity?.giftShop || null)
const relationsState = computed(() => props.queries?.relations || { data: null, loading: false, error: '' })
const recordsState = computed(() => props.queries?.records || { data: null, loading: false, error: '' })

function getBuyCount(goodsId: number, maxRemaining: number) {
  const raw = Number(buyCounts.value[goodsId]) || 1
  if (maxRemaining > 0)
    return Math.max(1, Math.min(maxRemaining, raw))
  return Math.max(1, Math.min(99, raw))
}

function setBuyCount(goodsId: number, val: string | number, maxRemaining: number) {
  const parsed = Math.floor(Number(val) || 1)
  const cap = maxRemaining > 0 ? Math.min(99, maxRemaining) : 99
  buyCounts.value = {
    ...buyCounts.value,
    [goodsId]: Math.max(1, Math.min(cap, parsed)),
  }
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

function handleToggleRelations() {
  showRelations.value = !showRelations.value
  if (showRelations.value && !relationsState.value.data && !relationsState.value.loading)
    emit('query', 'relations')
}

function handleToggleRecords() {
  showRecords.value = !showRecords.value
  if (showRecords.value && !recordsState.value.data && !recordsState.value.loading)
    emit('query', 'records')
}
</script>

<template>
  <div v-if="activity && inviteGift && itemShop && giftShop" class="space-y-4">
    <!-- 顶部总览卡 -->
    <div class="module-card">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-lg text-gray-900 font-bold dark:text-white">
              {{ activity.title }}
            </h2>
            <span
              v-if="inviteGift.hasClaimable"
              class="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs text-emerald-700 font-medium dark:bg-emerald-900/40 dark:text-emerald-300"
            >
              可领 {{ inviteGift.claimableTierCount }} 档加赠
            </span>
          </div>
          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            活动时间：{{ formatTime(activity.timing.startTime) }} ~ {{ formatTime(activity.timing.endTime) }}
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
            :disabled="!inviteGift.hasClaimable || busy"
            :loading="operating === 'claimAllTiers'"
            @click="emit('operate', 'claimAllTiers', {})"
          >
            一键领取加赠{{ inviteGift.hasClaimable ? ` (${inviteGift.claimableTierCount})` : '' }}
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

      <div class="grid grid-cols-1 mt-4 gap-3 sm:grid-cols-3">
        <div class="flex items-center gap-3 rounded-lg bg-amber-50/70 p-3 dark:bg-amber-900/20">
          <img
            v-if="activity.ticket.image"
            :src="activity.ticket.image"
            :alt="activity.ticket.itemName"
            class="h-10 w-10 shrink-0 rounded-lg bg-white/80 object-contain p-1 dark:bg-gray-800"
          >
          <div>
            <div class="text-xs text-amber-700 dark:text-amber-300">
              当前持有{{ activity.ticket.itemName }}
            </div>
            <div class="mt-0.5 text-xl text-amber-900 font-bold dark:text-amber-100">
              {{ activity.ticket.count }}
            </div>
          </div>
        </div>

        <div class="rounded-lg bg-sky-50/70 p-3 dark:bg-sky-900/20">
          <div class="text-xs text-sky-700 dark:text-sky-300">
            有效邀请人数
          </div>
          <div class="mt-1 text-xl text-sky-900 font-bold dark:text-sky-100">
            {{ inviteGift.validInvites }} 人
          </div>
        </div>

        <div class="rounded-lg bg-emerald-50/70 p-3 dark:bg-emerald-900/20">
          <div class="text-xs text-emerald-700 dark:text-emerald-300">
            可领取加赠档位
          </div>
          <div class="mt-1 text-xl text-emerald-900 font-bold dark:text-emerald-100">
            {{ inviteGift.claimableTierCount }} / {{ inviteGift.tiers.length }} 档
          </div>
        </div>
      </div>

      <div v-if="showRules && activity.rules.length" class="mt-3 border-t border-gray-100 pt-3 text-xs text-gray-600 space-y-1 dark:border-gray-700 dark:text-gray-300">
        <div v-for="(line, idx) in activity.rules" :key="idx">
          {{ line }}
        </div>
      </div>
    </div>

    <!-- 邀友加赠进度卡 -->
    <div class="module-card space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 class="text-base text-gray-900 font-semibold dark:text-white">
            邀友加赠进度
          </h3>
          <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            邀请新用户或回流好友可获活动兑换券，累计达到档位人数额外加赠券
          </p>
        </div>
        <div class="flex items-center gap-2">
          <BaseButton variant="secondary" size="sm" @click="handleToggleRelations">
            {{ showRelations ? '收起邀友记录' : '查看受邀好友' }}
          </BaseButton>
        </div>
      </div>

      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div
          v-for="tier in inviteGift.tiers"
          :key="tier.tierId"
          class="border rounded-xl p-3 transition"
          :class="tier.canClaim
            ? 'border-emerald-400 bg-emerald-50/50 dark:border-emerald-600 dark:bg-emerald-900/20'
            : tier.claimed
              ? 'border-gray-200 bg-gray-50/60 opacity-80 dark:border-gray-700 dark:bg-gray-900/30'
              : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800/40'"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-sm text-gray-900 font-semibold dark:text-white">
              累计邀请 {{ tier.requiredInvites }} 人
            </span>
            <span
              class="rounded-full px-2 py-0.5 text-xs font-medium"
              :class="tier.canClaim
                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                : tier.claimed
                  ? 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                  : 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'"
            >
              {{ tier.statusLabel }}
            </span>
          </div>
          <div class="mt-2 flex flex-wrap items-center gap-2">
            <div
              v-for="rw in tier.rewards"
              :key="rw.itemId"
              class="flex items-center gap-1.5 rounded-lg bg-white/80 px-2 py-1 text-xs dark:bg-gray-800"
            >
              <img v-if="rw.image" :src="rw.image" :alt="rw.itemName" class="h-5 w-5 object-contain">
              <span class="text-gray-800 dark:text-gray-200">{{ rw.itemName }} ×{{ rw.count }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 受邀好友记录抽屉区 -->
      <div v-if="showRelations" class="border-t border-gray-100 pt-3 dark:border-gray-700">
        <div class="mb-2 flex items-center justify-between">
          <span class="text-xs text-gray-600 font-medium dark:text-gray-300">受邀好友与绑定关系</span>
          <BaseButton
            variant="secondary"
            size="sm"
            :loading="relationsState.loading"
            @click="emit('query', 'relations')"
          >
            刷新列表
          </BaseButton>
        </div>
        <div v-if="relationsState.loading" class="text-xs text-gray-500">
          正在查询邀友记录...
        </div>
        <div v-else-if="relationsState.error" class="text-xs text-red-600 dark:text-red-400">
          {{ relationsState.error }}
        </div>
        <div v-else-if="relationsState.data" class="space-y-2 text-xs">
          <div v-if="relationsState.data.inviter" class="rounded-lg bg-sky-50/70 px-3 py-2 text-sky-900 dark:bg-sky-900/20 dark:text-sky-200">
            受邀来源：{{ relationsState.data.inviter.name }} (GID: {{ relationsState.data.inviter.gid }} · {{ relationsState.data.inviter.inviteeTypeLabel }})
          </div>
          <div v-if="!relationsState.data.invitees?.length" class="text-gray-500">
            暂无成功邀请的好友记录
          </div>
          <div v-else class="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <div
              v-for="f in relationsState.data.invitees"
              :key="f.gid"
              class="flex items-center justify-between rounded-lg bg-gray-50 px-3 py-2 dark:bg-gray-900/40"
            >
              <div>
                <div class="text-gray-900 font-medium dark:text-white">
                  {{ f.name }}
                </div>
                <div class="text-[11px] text-gray-500">
                  GID: {{ f.gid }} · Lv.{{ f.level }}
                </div>
              </div>
              <span class="rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                {{ f.inviteeTypeLabel }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 兑换商店卡（道具 / 实物） -->
    <div class="module-card space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <BaseButton
            :aria-pressed="activeShopTab === 'item'"
            variant="secondary"
            size="sm"
            :class="activeShopTab === 'item' ? 'border-emerald-500 bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200' : ''"
            @click="activeShopTab = 'item'"
          >
            道具商店 ({{ itemShop.goods.length }})
          </BaseButton>
          <BaseButton
            :aria-pressed="activeShopTab === 'gift'"
            variant="secondary"
            size="sm"
            :class="activeShopTab === 'gift' ? 'border-emerald-500 bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200' : ''"
            @click="activeShopTab = 'gift'"
          >
            实物商店 ({{ giftShop.goods.length }})
          </BaseButton>
        </div>
        <BaseButton
          v-if="activeShopTab === 'gift'"
          variant="secondary"
          size="sm"
          @click="handleToggleRecords"
        >
          {{ showRecords ? '收起兑换记录' : '查看实物兑换记录' }}
        </BaseButton>
      </div>

      <!-- 道具商店 -->
      <div v-if="activeShopTab === 'item'" class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div
          v-for="goods in itemShop.goods"
          :key="goods.id"
          class="flex flex-col justify-between border border-gray-200 rounded-xl p-3.5 dark:border-gray-700"
        >
          <div>
            <div class="flex items-start gap-3">
              <img
                v-if="goods.image"
                :src="goods.image"
                :alt="goods.name"
                class="h-11 w-11 shrink-0 rounded-lg bg-gray-50 object-contain p-1 dark:bg-gray-900"
              >
              <div class="min-w-0 flex-1">
                <div class="text-sm text-gray-900 font-semibold dark:text-white">
                  {{ goods.name }} <span class="text-xs text-gray-500">×{{ goods.itemCount }}</span>
                </div>
                <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                  {{ goods.desc }}
                </div>
              </div>
            </div>
            <div class="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span class="flex items-center gap-1 text-amber-700 font-medium dark:text-amber-300">
                <img v-if="goods.costItemImage" :src="goods.costItemImage" :alt="goods.costItemName" class="h-4 w-4 object-contain">
                {{ goods.costCount }} {{ goods.costItemName }}
              </span>
              <span class="text-gray-500">
                {{ goods.purchaseLimit > 0 ? `限兑 ${goods.purchasedCount}/${goods.purchaseLimit}` : `已兑 ${goods.purchasedCount}` }}
              </span>
            </div>
          </div>

          <div class="mt-3 flex items-center gap-2 border-t border-gray-100 pt-2.5 dark:border-gray-700">
            <input
              type="number"
              min="1"
              :max="goods.remaining > 0 ? goods.remaining : 99"
              :value="getBuyCount(goods.id, goods.remaining)"
              class="w-16 border border-gray-300 rounded-md bg-white px-2 py-1 text-center text-xs dark:border-gray-600 dark:bg-gray-900"
              @input="setBuyCount(goods.id, ($event.target as HTMLInputElement).value, goods.remaining)"
            >
            <BaseButton
              variant="primary"
              size="sm"
              class="flex-1"
              :disabled="!goods.canBuy || busy"
              :loading="operating === 'buyShopItem'"
              @click="emit('operate', 'buyShopItem', { goodsId: goods.id, count: getBuyCount(goods.id, goods.remaining) })"
            >
              {{ goods.soldOut ? '已兑完' : (!goods.affordable ? '兑换券不足' : '立即兑换') }}
            </BaseButton>
          </div>
        </div>
      </div>

      <!-- 实物商店 -->
      <div v-else class="space-y-4">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div
            v-for="goods in giftShop.goods"
            :key="goods.id"
            class="flex flex-col justify-between border border-gray-200 rounded-xl p-3.5 dark:border-gray-700"
          >
            <div>
              <div class="flex items-start gap-3">
                <img
                  v-if="goods.image"
                  :src="goods.image"
                  :alt="goods.name"
                  class="h-12 w-12 shrink-0 rounded-lg bg-amber-50/70 object-contain p-1 dark:bg-amber-950/30"
                >
                <div class="min-w-0 flex-1">
                  <div class="text-sm text-gray-900 font-semibold dark:text-white">
                    {{ goods.name }}
                  </div>
                  <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                    {{ goods.desc }}
                  </div>
                </div>
              </div>

              <div class="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span class="flex items-center gap-1 text-amber-700 font-medium dark:text-amber-300">
                  <img v-if="goods.costItemImage" :src="goods.costItemImage" :alt="goods.costItemName" class="h-4 w-4 object-contain">
                  {{ goods.costCount }} {{ goods.costItemName }}
                </span>
                <span :class="goods.stock > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'">
                  库存 {{ goods.stock }}
                </span>
              </div>

              <div v-if="goods.purchaseLimit > 0 || goods.nextRestockTime > 0" class="mt-1.5 text-[11px] text-gray-500 space-y-0.5">
                <div v-if="goods.purchaseLimit > 0">
                  限兑 {{ goods.purchasedCount }}/{{ goods.purchaseLimit }}
                </div>
                <div v-if="goods.nextRestockTime > 0">
                  下次补货：{{ formatTime(goods.nextRestockTime) }}
                </div>
              </div>
            </div>

            <div class="mt-3 border-t border-gray-100 pt-2.5 dark:border-gray-700">
              <BaseButton
                variant="primary"
                size="sm"
                class="w-full"
                :disabled="!goods.canBuy || busy"
                :loading="operating === 'buyGiftItem'"
                @click="emit('operate', 'buyGiftItem', { goodsId: goods.id })"
              >
                {{ goods.exchanged ? '已兑换' : (goods.soldOut ? '无库存' : (!goods.affordable ? '兑换券不足' : '立即兑换')) }}
              </BaseButton>
            </div>
          </div>
        </div>

        <!-- 实物兑换记录 -->
        <div v-if="showRecords" class="border-t border-gray-100 pt-3 dark:border-gray-700">
          <div class="mb-2 flex items-center justify-between">
            <span class="text-xs text-gray-600 font-medium dark:text-gray-300">实物兑换记录</span>
            <BaseButton
              variant="secondary"
              size="sm"
              :loading="recordsState.loading"
              @click="emit('query', 'records')"
            >
              刷新记录
            </BaseButton>
          </div>
          <div v-if="recordsState.loading" class="text-xs text-gray-500">
            正在读取兑换记录...
          </div>
          <div v-else-if="recordsState.error" class="text-xs text-red-600 dark:text-red-400">
            {{ recordsState.error }}
          </div>
          <div v-else-if="!recordsState.data?.records?.length" class="text-xs text-gray-500">
            暂无实物兑换记录
          </div>
          <div v-else class="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <div
              v-for="(rec, idx) in recordsState.data.records"
              :key="idx"
              class="flex items-center justify-between rounded-lg bg-gray-50 px-3 py-2 text-xs dark:bg-gray-900/40"
            >
              <div class="flex items-center gap-2">
                <img v-if="rec.image" :src="rec.image" :alt="rec.itemName" class="h-6 w-6 object-contain">
                <span class="text-gray-900 font-medium dark:text-white">{{ rec.itemName }}</span>
              </div>
              <span class="text-gray-600 dark:text-gray-300">×{{ rec.count }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
