<script setup lang="ts">
import { computed } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { formatCouponAmount } from '@/utils/number-format'

const props = defineProps<{
  item: any
  canAfford: boolean
  statusLabel: string
  hint: string
}>()

const emit = defineEmits<{
  (e: 'buy', item: any): void
}>()

const L = {
  free: '\u514D\u8D39',
  coupon: '\u70B9\u5238',
  buy: '\u7ACB\u5373\u8D2D\u4E70',
  claim: '\u7ACB\u5373\u9886\u53D6',
  canBuy: '\u53EF\u8D2D\u4E70',
  canClaimFree: '\u53EF\u514D\u8D39\u9886',
}

function itemImage(item: any) {
  return Array.isArray(item.images) ? item.images[0] : ''
}

const itemsSummary = computed(() => {
  const list = Array.isArray(props.item?.items) ? props.item.items : []
  if (!list.length)
    return ''
  return list
    .map((entry: any) => `${entry?.name || `道具 #${entry?.itemId}`} ×${Math.max(1, Number(entry?.count || 1))}`)
    .join(' + ')
})

const endTimeText = computed(() => {
  const ts = Number(props.item?.displayEndTime || (props.item?.isTimeLimited ? props.item?.endTime : 0) || 0)
  if (ts <= 0)
    return ''
  const date = new Date(ts * 1000)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hour = String(date.getHours()).padStart(2, '0')
  const minute = String(date.getMinutes()).padStart(2, '0')
  return `至 ${month}/${day} ${hour}:${minute}`
})
</script>

<template>
  <article class="min-h-[216px] min-w-0 flex flex-col overflow-hidden border border-gray-200 rounded-lg bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800">
    <div class="relative grid h-24 place-items-center bg-gray-50 dark:bg-gray-900/40">
      <span class="absolute left-0 top-0 rounded-br-lg bg-gray-100 px-2 py-0.5 text-[10px] text-gray-600 font-semibold dark:bg-gray-700 dark:text-gray-300">
        #{{ item.goodsId }}
      </span>
      <span
        v-if="item.isSeedPack"
        class="absolute bottom-0 left-0 rounded-tr-lg bg-emerald-100 px-2 py-0.5 text-[10px] text-emerald-700 font-semibold dark:bg-emerald-900/40 dark:text-emerald-300"
      >
        活动种子
      </span>
      <span
        v-else-if="item.isTimeLimited || item.isActivity"
        class="absolute bottom-0 left-0 rounded-tr-lg bg-amber-100 px-2 py-0.5 text-[10px] text-amber-700 font-semibold dark:bg-amber-900/40 dark:text-amber-300"
      >
        限时
      </span>
      <span class="absolute right-0 top-0 rounded-bl-lg bg-blue-50 px-2 py-0.5 text-[10px] text-blue-700 font-semibold dark:bg-blue-900/20 dark:text-blue-300">
        {{ item.isFree ? L.free : (item.currencyName || L.coupon) }}
      </span>
      <img v-if="itemImage(item)" :src="itemImage(item)" :alt="item.name" class="max-h-14 max-w-14 object-contain">
      <div v-else class="grid h-14 w-14 place-items-center rounded-lg bg-white text-sm text-gray-500 font-semibold dark:bg-gray-800">
        {{ String(item.name || '?').slice(0, 1) }}
      </div>
    </div>

    <div class="min-h-[120px] flex flex-1 flex-col p-3">
      <div class="line-clamp-2 text-center text-sm text-gray-900 font-semibold dark:text-gray-100">
        {{ item.name }}
      </div>
      <div class="mt-1 text-center text-xs text-amber-600 font-semibold dark:text-amber-400">
        {{ item.isFree ? L.free : `${formatCouponAmount(item.price)} ${item.currencyName || L.coupon}` }}
      </div>
      <p
        v-if="itemsSummary"
        class="line-clamp-2 mt-1.5 text-center text-[11px] text-emerald-700 leading-4 font-medium dark:text-emerald-300"
        :title="itemsSummary"
      >
        {{ itemsSummary }}
      </p>
      <div v-if="item.discount || endTimeText" class="mt-1.5 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[11px] leading-4">
        <span v-if="item.discount" class="text-blue-500 font-medium dark:text-blue-400">
          {{ item.discount }}
        </span>
        <span v-if="endTimeText" class="text-amber-600 dark:text-amber-400">
          {{ endTimeText }}
        </span>
      </div>
      <p class="line-clamp-2 mt-1.5 text-[11px] text-gray-500 leading-5 dark:text-gray-400">
        {{ hint }}
      </p>
      <BaseButton
        class="mt-auto w-full"
        variant="primary"
        :disabled="!item.canBuy || item.isSoldOut || !canAfford"
        @click="emit('buy', item)"
      >
        {{ statusLabel === L.canBuy || statusLabel === L.canClaimFree ? (item.isFree ? L.claim : L.buy) : statusLabel }}
      </BaseButton>
    </div>
  </article>
</template>
