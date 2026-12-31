<script setup lang="ts">
import type { IllustratedItem } from '@/stores/illustrated'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import api from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import IllustratedItemCard from '@/components/illustrated/IllustratedItemCard.vue'
import LevelDetails from '@/components/tools/LevelDetails.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountStore } from '@/stores/account'
import { useIllustratedStore } from '@/stores/illustrated'
import { useToastStore } from '@/stores/toast'
import { formatGoldAmount } from '@/utils/number-format'

const props = defineProps<{
  embedded?: boolean
}>()

const accountStore = useAccountStore()
const illustratedStore = useIllustratedStore()
const toast = useToastStore()

const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { items, summary, loading, buying, error, userLevel } = storeToRefs(illustratedStore)

const filter = ref<'all' | 'unlocked' | 'locked'>('all')
const illustratedType = ref(1)

const confirmTitle = ref('确认购买')
const confirmMessage = ref('')
const confirmLoading = ref(false)
const purchase = ref<{
  accountId: string
  type: number
  item?: { goodsId: number, price: number, name: string }
} | null>(null)

const filteredItems = computed(() => {
  if (filter.value === 'unlocked')
    return items.value.filter(item => item.unlocked)
  if (filter.value === 'locked')
    return items.value.filter(item => !item.unlocked)
  return items.value
})

const lockedCount = computed(() => Math.max(0, summary.value.total - summary.value.unlocked))

function formatBuffEffect(effect: { effectType: number, value: number }) {
  const val = Number(effect.value) || 0
  switch (Number(effect.effectType)) {
    case 1001:
    case 1:
      return `收获经验 +${(val / 100).toFixed(val % 100 === 0 ? 0 : 2)}%`
    case 2:
      return `${(val / 100).toFixed(val % 100 === 0 ? 0 : 2)}% 概率省10%肥料`
    case 3:
      return `黄金变异产量 +${val}`
    case 4:
      return `${(val / 100).toFixed(val % 100 === 0 ? 0 : 2)}% 概率偷菜×2`
    default:
      return `图鉴加成#${effect.effectType} +${val / 100}%`
  }
}

const buffLabels = computed(() =>
  (summary.value.buffEffects || []).filter(b => b && b.value > 0).map(formatBuffEffect),
)

const typeTabs = [
  { value: 1, label: '作物图鉴' },
  { value: 2, label: '变异图鉴' },
]

const filterTabs: Array<{ value: 'all' | 'unlocked' | 'locked', label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'unlocked', label: '已解锁' },
  { value: 'locked', label: '未解锁' },
]

function segmentedButtonClasses(active: boolean) {
  return active
    ? 'text-white shadow-sm dark:text-[#101622]'
    : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700'
}

function getUnlockHint(item: any) {
  if (item.unlocked)
    return '已收录'
  const diff = Math.max(0, Number(item.level || 0) - Number(userLevel.value || 0))
  if (diff > 0)
    return `差 ${diff} 级`
  return '等级已满足'
}

function getProgressHint(item: any) {
  if (item.unlocked)
    return '已解锁'
  if (item.canBuy && item.goodsId)
    return '可购买补录'
  if (Number(item.level || 0) > Number(userLevel.value || 0))
    return '等级不足'
  return '待种植或收获'
}

function getItemStatusLabel(item: any) {
  if (item.unlocked)
    return '已解锁'
  if (item.canBuy && item.goodsId)
    return '可购买补录'
  return '待解锁'
}

async function refreshList(force = true) {
  if (currentAccountId.value)
    await illustratedStore.fetchList(currentAccountId.value, force, illustratedType.value)
}

function openPurchase(item?: IllustratedItem) {
  const accountId = currentAccountId.value
  if (!accountId || buying.value || loading.value || confirmLoading.value)
    return
  const account = `${currentAccount.value?.name || '农场'}（账号 ${accountId}）`
  const type = illustratedType.value
  if (item) {
    if (!item.canBuy || !item.goodsId)
      return
    const price = item.price || 0
    confirmTitle.value = '确认购买'
    confirmMessage.value = `${account}\n购买 ${item.name} × 1\n价格 ${formatGoldAmount(price)} 金币`
    purchase.value = { accountId, type, item: { goodsId: item.goodsId, price, name: item.name } }
  }
  else {
    const list = items.value.filter(row => row.canBuy && row.goodsId)
    if (!list.length)
      return
    const total = list.reduce((sum, row) => sum + (row.price || 0), 0)
    const label = typeTabs.find(tab => tab.value === type)?.label
    confirmTitle.value = '确认一键购买'
    confirmMessage.value = `${account}\n${label}全部可购买项目，共 ${list.length} 项\n预计合计 ${formatGoldAmount(total)} 金币`
    purchase.value = { accountId, type }
  }
}

async function runConfirmedAction() {
  const order = purchase.value
  if (!order || confirmLoading.value)
    return
  const { accountId, type, item } = order
  if (accountId !== currentAccountId.value || type !== illustratedType.value) {
    purchase.value = null
    return
  }
  confirmLoading.value = true
  try {
    const result = item
      ? await illustratedStore.buySeed(accountId, item.goodsId, item.price)
      : await illustratedStore.buyAllSeeds(accountId, type)
    if (purchase.value !== order)
      return
    if (!result?.ok) {
      toast.error(result?.error || '购买失败')
      return
    }
    if (item)
      toast.success(`已购买 ${item.name}`)
    else
      toast.success(`一键购买完成：成功 ${result.data?.successCount || 0}，失败 ${result.data?.failCount || 0}`)
    await refreshList()
  }
  catch (e: any) {
    if (purchase.value === order)
      toast.error(e?.response?.data?.error || '购买结果未确认，请刷新图鉴核实')
  }
  finally {
    if (purchase.value === order)
      purchase.value = null
    confirmLoading.value = false
  }
}

const reading = new Set<number>()
async function markRead(item: { seedId: number, isNew?: boolean }) {
  const account = currentAccountId.value
  if (!account || !item.isNew || loading.value || reading.has(item.seedId))
    return
  reading.add(item.seedId)
  try {
    const { data } = await api.post('/api/panel/illustratedRead', { fruitId: item.seedId }, {
      headers: { 'x-account-id': String(account) },
    })
    if (account !== currentAccountId.value)
      return
    if (!data.ok)
      throw new Error(data.error || '标记已读失败')
    item.isNew = false
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e.message)
  }
  finally {
    reading.delete(item.seedId)
  }
}

async function claimRewards() {
  if (!currentAccountId.value)
    return
  const result = await illustratedStore.claimRewards(currentAccountId.value, illustratedType.value)
  if (result?.ok) {
    const count = result.data?.items?.length || 0
    toast.success(count > 0 ? `已领取图鉴奖励（${count} 项）` : '已领取图鉴奖励')
    await refreshList(true)
  }
  else {
    toast.error(result?.error || '领取图鉴奖励失败')
  }
}

// 跨标签页的账号切换也必须立即作废旧订单，首次进入时清除上次账号的缓存。
watch([currentAccountId, illustratedType], () => {
  purchase.value = null
  illustratedStore.clearIllustratedData()
  void refreshList(false)
}, { immediate: true, flush: 'sync' })
</script>

<template>
  <section class="page-stack">
    <div class="page-stack">
      <div class="flex items-center gap-2">
        <div class="i-carbon-book text-2xl text-[var(--theme-primary)]" />
        <component :is="props.embedded ? 'h2' : 'h1'" class="text-xl font-bold">
          图鉴
        </component>
      </div>
      <div class="catalog-summary">
        <span class="h-8 flex items-center rounded-lg bg-emerald-50 px-3 text-xs text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300">
          {{ summary.unlocked }}/{{ summary.total }} 已解锁
        </span>
        <span class="h-8 flex items-center rounded-lg bg-gray-50 px-3 text-xs text-gray-600 dark:bg-gray-900/40 dark:text-gray-300">
          {{ lockedCount }}/{{ summary.total }} 未解锁
        </span>
        <span class="h-8 flex items-center rounded-lg bg-blue-50 px-3 text-xs text-blue-700 dark:bg-blue-900/20 dark:text-blue-300">
          {{ summary.canBuy }} 可购买
        </span>
        <span class="h-8 flex items-center rounded-lg bg-amber-50 px-3 text-xs text-amber-700 dark:bg-amber-900/20 dark:text-amber-300">
          Lv.{{ userLevel }}
        </span>
        <span
          v-if="summary.currentLevel || summary.nextScore"
          class="h-8 flex items-center rounded-lg bg-purple-50 px-3 text-xs text-purple-700 dark:bg-purple-900/20 dark:text-purple-300"
        >
          图鉴 Lv.{{ summary.currentLevel || 0 }}<template v-if="summary.nextScore">（{{ summary.currentScore || 0 }}/{{ summary.nextScore }}）</template>
        </span>
        <span
          v-for="label in buffLabels"
          :key="label"
          class="h-8 flex items-center rounded-lg bg-cyan-50 px-3 text-xs text-cyan-700 dark:bg-cyan-900/20 dark:text-cyan-300"
        >
          {{ label }}
        </span>
      </div>
    </div>

    <LevelDetails
      v-if="currentAccountId && summary.total && !loading"
      :key="`${currentAccountId}-${illustratedType}-${summary.hasClaimableReward}`"
      :type="illustratedType"
      :format-effect="formatBuffEffect"
    />
    <div class="catalog-controls flex flex-wrap items-center gap-2">
      <div class="h-9 inline-flex overflow-hidden border border-gray-200 rounded-lg bg-white p-0.5 dark:border-gray-700 dark:bg-gray-800">
        <button
          v-for="item in typeTabs"
          :key="item.value"
          class="min-w-20 rounded-md px-3 text-sm font-medium transition"
          :aria-pressed="illustratedType === item.value"
          :class="segmentedButtonClasses(illustratedType === item.value)"
          :style="illustratedType === item.value ? { backgroundColor: 'var(--theme-primary)' } : {}"
          @click="illustratedType = item.value"
        >
          {{ item.label }}
        </button>
      </div>
      <div class="h-9 inline-flex overflow-hidden border border-gray-200 rounded-lg bg-white p-0.5 dark:border-gray-700 dark:bg-gray-800">
        <button
          v-for="item in filterTabs"
          :key="item.value"
          class="min-w-16 rounded-md px-3 text-sm font-medium transition"
          :aria-pressed="filter === item.value"
          :class="segmentedButtonClasses(filter === item.value)"
          :style="filter === item.value ? { backgroundColor: 'var(--theme-primary)' } : {}"
          @click="filter = item.value"
        >
          {{ item.label }}
        </button>
      </div>
      <BaseButton
        v-if="summary.hasClaimableReward"
        class="w-32"
        variant="primary"
        :loading="buying"
        @click="claimRewards"
      >
        领取图鉴奖励
      </BaseButton>
      <BaseButton class="w-28" variant="primary" :loading="buying" :disabled="loading || summary.canBuy <= 0" @click="openPurchase()">
        一键购买
      </BaseButton>
      <BaseButton class="w-24" variant="primary" :loading="loading" @click="refreshList(true)">
        刷新
      </BaseButton>
    </div>

    <div class="module-card">
      <div v-if="error" class="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">
        {{ error }}
      </div>

      <div v-if="!currentAccountId" class="empty-state rounded-lg bg-gray-50 p-8 text-center text-sm text-gray-500 dark:bg-gray-900/40 dark:text-gray-400">
        请先选择账号，再查看图鉴。
      </div>

      <div v-else-if="loading && filteredItems.length === 0" role="status" class="loading-state rounded-lg bg-gray-50 p-8 text-center text-sm text-gray-500 dark:bg-gray-900/40 dark:text-gray-400">
        正在加载图鉴数据...
      </div>

      <div v-else class="space-y-4">
        <div v-if="filteredItems.length === 0" class="empty-state border border-gray-200 rounded-lg border-dashed bg-white px-6 py-10 text-center text-sm text-gray-500 dark:border-gray-700 dark:bg-gray-900/30 dark:text-gray-400">
          暂无图鉴项目
        </div>

        <div class="module-grid grid grid-cols-[repeat(auto-fill,minmax(156px,1fr))] gap-3">
          <IllustratedItemCard
            v-for="item in filteredItems"
            :key="item.seedId"
            :item="item"
            :buying="buying"
            :status-label="getItemStatusLabel(item)"
            :progress-hint="getProgressHint(item)"
            :unlock-hint="getUnlockHint(item)"
            @read="markRead"
            @buy="openPurchase"
          />
        </div>
      </div>
    </div>

    <ConfirmModal
      :show="!!purchase"
      :title="confirmTitle"
      :message="confirmMessage"
      :loading="confirmLoading"
      @confirm="runConfirmedAction"
      @close="purchase = null"
      @cancel="purchase = null"
    />
  </section>
</template>
