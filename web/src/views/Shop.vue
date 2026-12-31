<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import DecorationGoodsCard from '@/components/shop/DecorationGoodsCard.vue'
import MallGoodsCard from '@/components/shop/MallGoodsCard.vue'
import MysteryGoodsCard from '@/components/shop/MysteryGoodsCard.vue'
import PetGoodsCard from '@/components/shop/PetGoodsCard.vue'
import PurchaseQuantityModal from '@/components/shop/PurchaseQuantityModal.vue'
import SeedGoodsCard from '@/components/shop/SeedGoodsCard.vue'
import ShopAccountHeader from '@/components/shop/ShopAccountHeader.vue'
import ShopEmptyState from '@/components/shop/ShopEmptyState.vue'
import ShopTabToolbar from '@/components/shop/ShopTabToolbar.vue'
import { createShopAvailability } from '@/composables/shop/useShopAvailability'
import { useAccountStore } from '@/stores/account'
import { useShopStore } from '@/stores/shop'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { formatCouponAmount, formatCurrencyAmountByLabel } from '@/utils/number-format'

const props = defineProps<{
  embedded?: boolean
}>()

const accountStore = useAccountStore()
const shopStore = useShopStore()
const statusStore = useStatusStore()
const toast = useToastStore()
const route = useRoute()
const router = useRouter()

const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { status } = storeToRefs(statusStore)
const {
  seeds,
  pets,
  decorations,
  mallGoods,
  mysteryOffer,
  rareShop,
  loading,
  petLoading,
  decorationLoading,
  mallLoading,
  mysteryLoading,
  rareLoading,
  error,
  petError,
  decorationError,
  mallError,
  mysteryError,
  rareError,
  userGoldBean,
  userDiamond,
} = storeToRefs(shopStore)

const tab = ref<'seed' | 'rare' | 'pet' | 'decoration' | 'mall' | 'mystery'>('seed')
const ascending = ref(true)
const FERTILIZER_MALL_GOODS_IDS = new Set([1002, 1003])
const SHOP_TABS = new Set(['seed', 'rare', 'pet', 'decoration', 'mall', 'mystery'])
const mysteryAutoBuyEnabled = ref(false)
const rareAutoBuyEnabled = ref(true)
const rareAllowGold = ref(true)
const rareAllowDiamond = ref(false)
const rareAutoRunning = ref(false)
const rareAdRefreshing = ref(false)
const nowSeconds = ref(Math.floor(Date.now() / 1000))
let mallExpiryTimer: ReturnType<typeof setInterval> | undefined

const showConfirm = ref(false)
const confirmTitle = ref('确认购买')
const confirmMessage = ref('')
const confirmLoading = ref(false)
const pendingAction = ref<null | (() => Promise<void>)>(null)
const quantityModal = ref({
  show: false,
  item: null as any,
  mode: 'shop' as 'shop' | 'mall' | 'rare',
  currencyLabel: '',
  balance: 0,
  maxQuantity: 99,
})

const currentLevel = computed(() => status.value?.status?.level || 0)
const currentGold = computed(() => status.value?.status?.gold || 0)
const currentCoupon = computed(() => status.value?.status?.coupon || 0)
const currentDiamond = computed(() => statusStore.currentStatusReady
  ? status.value?.status?.diamond ?? userDiamond.value
  : userDiamond.value)
const isAnyLoading = computed(() => loading.value || rareLoading.value || petLoading.value || decorationLoading.value || mallLoading.value || mysteryLoading.value)
const activeMysteryOffers = computed(() => {
  const shop = mysteryOffer.value
  return shop ? (shop.offers ?? [shop]).filter(offer => offer.active) : []
})
const {
  canAffordGoods,
  canAffordDecoration,
  canAffordMall,
  getSeedHint,
  getPetHint,
  getDecorationHint,
  getMallHint,
  getSeedStatusLabel,
  getPetStatusLabel,
  getDecorationStatusLabel,
  getMallStatusLabel,
} = createShopAvailability({
  currentLevel: () => currentLevel.value,
  currentGold: () => currentGold.value,
  currentCoupon: () => currentCoupon.value,
  currentDiamond: () => currentDiamond.value ?? 0,
  userGoldBean: () => userGoldBean.value,
})

const sortedSeeds = computed(() => {
  return [...seeds.value].sort((a, b) => ascending.value ? a.seedLevel - b.seedLevel : b.seedLevel - a.seedLevel)
})
const visibleMallGoods = computed(() => mallGoods.value
  .filter(item => !item.endTime || nowSeconds.value <= item.endTime)
  .map((item) => {
    if (item.isFree)
      return item
    const cid = Number(item.currencyId)
    if (cid === 1002) {
      const balance = currentCoupon.value
      return {
        ...item,
        currencyBalance: balance,
        balanceKnown: true,
        canBuy: !item.isSoldOut && balance >= item.price,
      }
    }
    if (cid === 1004) {
      // 钻石推送可能晚于商品列表，余额和商品可负担状态同步刷新。
      const balance = currentDiamond.value
      return {
        ...item,
        currencyBalance: balance ?? 0,
        balanceKnown: balance != null,
        canBuy: !item.isSoldOut && balance != null && balance >= item.price,
      }
    }
    if (cid === 1005) {
      const balance = userGoldBean.value
      return {
        ...item,
        currencyBalance: balance ?? 0,
        balanceKnown: balance != null,
        canBuy: !item.isSoldOut && balance >= item.price,
      }
    }
    return item
  }))

const activeError = computed(() => {
  if (tab.value === 'seed')
    return error.value
  if (tab.value === 'rare')
    return rareError.value
  if (tab.value === 'pet')
    return petError.value
  if (tab.value === 'decoration')
    return decorationError.value
  if (tab.value === 'mall')
    return mallError.value
  return mysteryError.value
})
const activeIsEmpty = computed(() => {
  if (tab.value === 'seed')
    return sortedSeeds.value.length === 0
  if (tab.value === 'rare')
    return !rareShop.value || rareShop.value.slots.length === 0
  if (tab.value === 'pet')
    return pets.value.length === 0
  if (tab.value === 'decoration')
    return decorations.value.length === 0
  if (tab.value === 'mall')
    return visibleMallGoods.value.length === 0
  return !mysteryOffer.value?.active
})
const activeEmptyMessage = computed(() => {
  switch (tab.value) {
    case 'seed':
      return '暂无种子商品，先刷新商城数据。'
    case 'rare':
      return '暂无稀有商店商品，每周一和周五刷新，可点击右上角刷新试试。'
    case 'pet':
      return '暂无宠物商品。'
    case 'decoration':
      return '暂无装扮商品。'
    case 'mall':
      return '暂无道具商品。'
    case 'mystery':
      return '神秘商人暂未出现，请稍后刷新看看。'
  }
  return '暂无商品。'
})

function openConfirm(title: string, message: string, action: () => Promise<void>) {
  confirmTitle.value = title
  confirmMessage.value = message
  pendingAction.value = action
  showConfirm.value = true
}

async function runConfirmedAction() {
  if (!pendingAction.value)
    return
  confirmLoading.value = true
  try {
    await pendingAction.value()
    showConfirm.value = false
  }
  finally {
    confirmLoading.value = false
    pendingAction.value = null
  }
}

function closeConfirm() {
  if (confirmLoading.value)
    return
  showConfirm.value = false
  pendingAction.value = null
}

function closeQuantityModal() {
  if (confirmLoading.value)
    return
  quantityModal.value.show = false
  quantityModal.value.item = null
}

async function refreshAll() {
  if (!currentAccountId.value)
    return
  await shopStore.refreshAll(currentAccountId.value)
}

async function refreshMysteryAutoBuyStatus() {
  if (!currentAccountId.value) {
    mysteryAutoBuyEnabled.value = false
    rareAutoBuyEnabled.value = true
    rareAllowGold.value = true
    rareAllowDiamond.value = false
    return
  }
  const requestedAccountId = String(currentAccountId.value)
  try {
    const { data } = await api.get('/api/settings', {
      headers: { 'x-account-id': requestedAccountId },
    })
    if (String(currentAccountId.value || '') !== requestedAccountId)
      return
    const auto = data?.data?.automation || {}
    mysteryAutoBuyEnabled.value = auto.mystery_shop_auto_buy === true
    rareAutoBuyEnabled.value = auto.rare_shop_auto_buy !== false
    rareAllowGold.value = auto.rare_shop_allow_gold !== false
    rareAllowDiamond.value = auto.rare_shop_allow_diamond === true
  }
  catch {
    if (String(currentAccountId.value || '') === requestedAccountId) {
      mysteryAutoBuyEnabled.value = false
      rareAutoBuyEnabled.value = true
      rareAllowGold.value = true
      rareAllowDiamond.value = false
    }
  }
}

function openMysteryAutoBuySettings() {
  router.push({ path: '/farm', query: { tab: 'settings' } })
}

function syncTabFromRouteQuery() {
  const queryTab = String(route.query.shopTab || route.query.tab || '')
  if (SHOP_TABS.has(queryTab))
    tab.value = queryTab as typeof tab.value
}

async function buyGoods(item: any, quantity = 1) {
  if (!currentAccountId.value)
    return
  const result = await shopStore.buyGoods(currentAccountId.value, item.id, quantity, item.price)
  if (result?.ok) {
    toast.success(`已购买 ${item.name} x${quantity}`)
    await refreshAll()
  }
  else {
    toast.error(result?.error || '购买失败')
  }
}

async function buyMallGoods(item: any, quantity = 1) {
  if (!currentAccountId.value)
    return
  const result = await shopStore.buyMallGoods(currentAccountId.value, item.goodsId, quantity)
  if (result?.ok) {
    toast.success(`已购买 ${item.name} x${quantity}`)
    await refreshAll()
  }
  else {
    toast.error(result?.error || '购买失败')
  }
}

async function buyMysteryGoods(item: any) {
  if (!currentAccountId.value)
    return
  const result = await shopStore.buyMysteryShopGoods(currentAccountId.value, item.npcId)
  if (result?.ok) {
    const count = Number(result.data?.reward?.count || item.itemCount || 0)
    toast.success(`已从神秘商人处购买 ${item.itemName} x${count}`)
    await shopStore.fetchMysteryShop(currentAccountId.value)
  }
  else {
    toast.error(result?.error || '购买失败')
  }
}

function confirmBuyMysteryGoods(item: any) {
  openConfirm(
    '确认购买神秘商品',
    `确定购买 ${item.itemName} x${item.itemCount} 吗？
价格：${formatCurrencyAmountByLabel(item.price || 0, item.currencyName)} ${item.currencyName}
购买完成后神秘商人将离开。`,
    () => buyMysteryGoods(item),
  )
}

async function abandonMysteryMerchant() {
  if (!currentAccountId.value)
    return
  const result = await shopStore.abandonMysteryShop(currentAccountId.value)
  if (result?.ok) {
    toast.success('已请离神秘商人')
    await shopStore.fetchMysteryShop(currentAccountId.value)
  }
  else {
    toast.error(result?.error || '请离失败')
  }
}

function confirmAbandonMysteryMerchant() {
  openConfirm(
    '请离神秘商人',
    '确定请离当前神秘商人吗？请离后本次商品将无法购买。',
    abandonMysteryMerchant,
  )
}

function getShopMaxQuantity(item: any, balance: number) {
  const price = Number(item?.price ?? item?.unitPrice ?? 0)
  const byBalance = price > 0 ? Math.floor(Number(balance || 0) / price) : 99
  const limitCount = Number(item?.limitCount ?? item?.maxCount ?? 0)
  const boughtNum = Number(item?.boughtNum ?? item?.boughtCount ?? 0)
  const byLimit = limitCount > 0 ? Math.max(0, limitCount - boughtNum) : 99
  return Math.max(1, Math.min(99, byBalance, byLimit))
}

function openQuantityModal(item: any, mode: 'shop' | 'mall' | 'rare', currencyLabel: string, balance: number) {
  quantityModal.value = {
    show: true,
    item: {
      ...item,
      price: Number(item?.price ?? item?.unitPrice ?? 0),
    },
    mode,
    currencyLabel,
    balance,
    maxQuantity: getShopMaxQuantity(item, balance),
  }
}

async function buyRareSlot(slotItem: any, count = 1, confirmDiamond = false) {
  if (!currentAccountId.value)
    return
  try {
    const result = await shopStore.buyRareGoods(currentAccountId.value, {
      slot: slotItem.slot,
      count,
      version: rareShop.value?.version || 0,
      confirmDiamond,
    })
    if (result?.ok) {
      toast.success(`已购买 ${slotItem.name} ×${count}`)
      await shopStore.fetchRareShop(currentAccountId.value, true)
    }
    else {
      toast.error(result?.error || '购买稀有商品失败')
    }
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err.message || '购买稀有商品失败')
  }
}

async function runQuantityPurchase(quantity: number) {
  const target = quantityModal.value.item
  if (!target)
    return
  confirmLoading.value = true
  try {
    if (quantityModal.value.mode === 'mall')
      await buyMallGoods(target, quantity)
    else if (quantityModal.value.mode === 'rare')
      await buyRareSlot(target, quantity, !!target.isDiamond)
    else
      await buyGoods(target, quantity)
    closeQuantityModal()
  }
  finally {
    confirmLoading.value = false
  }
}

function confirmBuyRareSlot(slotItem: any, count = 1) {
  if (slotItem.soldOut)
    return
  if (!slotItem.isDiamond && slotItem.leftCount > 1 && count === 1) {
    openQuantityModal(slotItem, 'rare', slotItem.currencyName || '金币', currentGold.value)
    return
  }
  const actualCount = Math.min(Math.max(1, count), slotItem.leftCount || 1)
  const totalPrice = (slotItem.unitPrice || 0) * actualCount
  const diamondWarn = slotItem.isDiamond ? '\n注意：该商品将消耗珍贵的钻石资源，请再次确认！' : ''
  openConfirm(
    slotItem.isDiamond ? '确认消耗钻石购买' : '确认购买稀有商品',
    `确定购买 ${slotItem.name} ×${actualCount} 吗？\n花费：${formatCurrencyAmountByLabel(totalPrice, slotItem.currencyName)} ${slotItem.currencyName}${diamondWarn}`,
    () => buyRareSlot(slotItem, actualCount, !!slotItem.isDiamond),
  )
}

function confirmRefreshRareShop() {
  if (!currentAccountId.value || !rareShop.value)
    return
  const ch = rareShop.value.channels.diamond
  if (ch.left <= 0) {
    toast.warning('本周钻石刷新次数已用完')
    return
  }
  openConfirm(
    '确认消耗钻石刷新',
    `确定消耗 ${ch.costCount} 钻石立即刷新稀有商店货架吗？\n当前剩余刷新次数：${ch.left}/${ch.limit}`,
    async () => {
      try {
        const res = await shopStore.refreshRareShop(currentAccountId.value!, {
          version: rareShop.value?.version || 0,
          confirmDiamond: true,
        })
        if (res?.ok)
          toast.success('稀有商店货架已刷新')
        else
          toast.error(res?.error || '刷新失败')
      }
      catch (err: any) {
        toast.error(err?.response?.data?.error || err.message || '刷新失败')
      }
    },
  )
}

async function handleRunRareAutoBuy() {
  if (!currentAccountId.value || rareAutoRunning.value)
    return
  rareAutoRunning.value = true
  try {
    const res = await shopStore.runRareShopAutoBuy(currentAccountId.value)
    if (res?.ok) {
      const bought = res.data?.bought || []
      if (bought.length > 0)
        toast.success(`稀有商店自动购买完成（共 ${bought.length} 项）`)
      else if (res.data?.reason === 'disabled')
        toast.warning('当前账号未开启稀有商店自动购买')
      else
        toast.info('当前没有符合自动购买条件的稀有商品')
      await shopStore.fetchRareShop(currentAccountId.value, true)
    }
    else {
      toast.error(res?.error || '执行自动购买失败')
    }
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err.message || '执行自动购买失败')
  }
  finally {
    rareAutoRunning.value = false
  }
}

async function handleRefreshRareShopByAd() {
  if (!currentAccountId.value || !rareShop.value || rareAdRefreshing.value)
    return
  const adCh = rareShop.value.channels.ad
  if (adCh.left <= 0) {
    toast.warning('本周期广告刷新次数已用完')
    return
  }
  rareAdRefreshing.value = true
  try {
    const res = await shopStore.refreshRareShopByAd(currentAccountId.value)
    if (res?.ok && res.data) {
      if (res.data.refreshed) {
        toast.success(res.data.message || '稀有商店货架已刷新')
        await shopStore.fetchRareShop(currentAccountId.value, true)
      }
      else if (res.data.adWatchRequired) {
        toast.info(res.data.message || '当前账号无免广告特权，需在手机端微信/QQ小程序内观看广告刷新')
      }
      else {
        toast.warning(res.data.message || '当前无法使用广告刷新')
      }
    }
    else {
      toast.error(res?.error || '广告刷新请求失败')
    }
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err.message || '广告刷新请求失败')
  }
  finally {
    rareAdRefreshing.value = false
  }
}

const rareNextRefreshText = computed(() => {
  const ts = Number(rareShop.value?.refreshState?.nextRefreshTime || 0)
  if (!ts)
    return '每周一、周五刷新'
  return new Date(ts * 1000).toLocaleString('zh-CN', { hour12: false })
})

function confirmBuySeedGoods(item: any) {
  openQuantityModal(item, 'shop', '金币', currentGold.value)
}

function confirmBuyGoods(item: any, currencyLabel: string) {
  openConfirm(
    '确认购买',
    `确定购买 ${item.name} 吗？
价格：${formatCurrencyAmountByLabel(item.price || 0, currencyLabel)} ${currencyLabel}`,
    () => buyGoods(item),
  )
}

function getMallCurrencyBalance(item: any) {
  const cid = Number(item?.currencyId)
  if (cid === 1004)
    return Number(currentDiamond.value ?? item?.currencyBalance ?? 0)
  if (cid === 1005)
    return Number(userGoldBean.value ?? item?.currencyBalance ?? 0)
  if (cid === 1001)
    return Number(currentGold.value ?? item?.currencyBalance ?? 0)
  return Number(currentCoupon.value ?? item?.currencyBalance ?? 0)
}

function formatMallItemsSummary(item: any) {
  const list = Array.isArray(item?.items) ? item.items : []
  return list
    .map((entry: any) => `${entry?.name || `道具 #${entry?.itemId}`} ×${Math.max(1, Number(entry?.count || 1))}`)
    .join(' + ')
}

const quantityModalDisplayName = computed(() => {
  const item = quantityModal.value.item
  if (!item)
    return ''
  if (quantityModal.value.mode === 'mall' && item.isSeedPack) {
    const summary = formatMallItemsSummary(item)
    if (summary)
      return `${item.name}（每份含 ${summary}）`
  }
  return item.name || ''
})

function confirmBuyMallGoods(item: any) {
  const currencyName = item.currencyName || '点券'
  const limitCount = Number(item.limitCount || 0)
  if (FERTILIZER_MALL_GOODS_IDS.has(Number(item.goodsId)) || (!item.isFree && limitCount !== 1)) {
    openQuantityModal(item, 'mall', currencyName, getMallCurrencyBalance(item))
    return
  }

  const priceText = item.isFree ? '免费' : `${formatCouponAmount(item.price || 0)} ${currencyName}`
  const itemsSummary = formatMallItemsSummary(item)
  const itemsLine = itemsSummary ? `\n包含：${itemsSummary}` : ''
  const diamondWarn = !item.isFree && Number(item.currencyId) === 1004 ? '\n注意：该商品将消耗钻石，请再次确认。' : ''
  openConfirm(
    '确认购买',
    `确定购买 ${item.name} 吗？\n价格：${priceText}${itemsLine}${diamondWarn}`,
    () => buyMallGoods(item),
  )
}

watch(currentAccountId, () => {
  shopStore.clearShopData()
  refreshAll()
  refreshMysteryAutoBuyStatus()
})

watch(
  () => route.query.tab,
  () => syncTabFromRouteQuery(),
)

onMounted(() => {
  syncTabFromRouteQuery()
  refreshAll()
  refreshMysteryAutoBuyStatus()
  mallExpiryTimer = setInterval(() => {
    nowSeconds.value = Math.floor(Date.now() / 1000)
  }, 1000)
})

onUnmounted(() => {
  if (mallExpiryTimer)
    clearInterval(mallExpiryTimer)
})
</script>

<template>
  <section class="page-stack">
    <ShopAccountHeader
      :account-name="currentAccount?.name"
      :level="currentLevel"
      :gold="currentGold"
      :coupon="currentCoupon"
      :diamond="currentDiamond"
      :gold-bean="userGoldBean"
      :embedded="props.embedded"
    />

    <ShopTabToolbar
      v-model:tab="tab"
      :ascending="ascending"
      :loading="isAnyLoading"
      :disabled="!currentAccountId"
      @toggle-ascending="ascending = !ascending"
      @refresh="refreshAll"
    />

    <div class="module-card">

      <div v-if="!currentAccountId" class="empty-state rounded-lg bg-gray-50 p-8 text-center text-sm text-gray-500 dark:bg-gray-900/40 dark:text-gray-400">
        请先选择账号，再查看商城。
      </div>

      <div v-else-if="isAnyLoading && activeIsEmpty" role="status" class="loading-state rounded-lg bg-gray-50 p-8 text-center text-sm text-gray-500 dark:bg-gray-900/40 dark:text-gray-400">
        正在加载当前分区商品...
      </div>

      <div v-else-if="activeError && activeIsEmpty" role="alert" class="flex flex-col items-center gap-3 rounded-lg bg-rose-500/10 p-8 text-center text-sm text-rose-700 dark:text-rose-300">
        <span>{{ activeError }}</span>
        <button
          type="button"
          class="rounded-lg bg-[var(--theme-primary)] px-3 py-1.5 text-xs text-white font-medium transition hover:opacity-90"
          @click="refreshAll"
        >
          重新加载
        </button>
      </div>

      <div v-else-if="tab === 'seed'" class="space-y-4">
        <div v-if="error" class="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">
          {{ error }}
        </div>
        <ShopEmptyState v-if="!sortedSeeds.length" :message="activeEmptyMessage" />
        <div class="module-grid grid grid-cols-[repeat(auto-fill,minmax(156px,1fr))] gap-3">
          <SeedGoodsCard
            v-for="item in sortedSeeds"
            :key="item.id"
            :item="item"
            :current-level="currentLevel"
            :can-afford="canAffordGoods(item)"
            :status-label="getSeedStatusLabel(item)"
            :hint="getSeedHint(item)"
            @buy="confirmBuySeedGoods"
          />
        </div>
      </div>

      <div v-else-if="tab === 'rare'" class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3 border border-gray-200 rounded-xl bg-gray-50 px-4 py-3 dark:border-gray-700 dark:bg-gray-900/30">
          <div class="min-w-0 space-y-1">
            <div class="flex flex-wrap items-center gap-2 text-sm">
              <span :class="rareAutoBuyEnabled ? 'i-carbon-checkmark-filled text-green-500' : 'i-carbon-pause-filled text-gray-400'" />
              <span class="text-gray-800 font-medium dark:text-gray-100">
                自动购买：{{ rareAutoBuyEnabled ? '已开启' : '未开启' }}
              </span>
              <span class="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
                金币：{{ rareAllowGold ? '允许' : '关闭' }}
              </span>
              <span
                class="rounded px-2 py-0.5 text-xs"
                :class="rareAllowDiamond ? 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-300' : 'bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-300'"
              >
                钻石：{{ rareAllowDiamond ? '已开启' : '默认关闭' }}
              </span>
            </div>
            <div class="text-xs text-gray-500 dark:text-gray-400">
              每周一、周五自动刷新，下次刷新：{{ rareNextRefreshText }}
              <span v-if="rareShop && rareShop.channels.ad.limit > 0" class="ml-2 text-amber-600 dark:text-amber-400">
                · 广告免费刷新剩余 {{ rareShop.channels.ad.left }}/{{ rareShop.channels.ad.limit }}（免看特权可直接刷，普通账号需回手机小程序看广告）
              </span>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button
              class="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs text-white font-medium transition hover:bg-emerald-700 disabled:opacity-50"
              type="button"
              :disabled="rareAutoRunning || !rareAutoBuyEnabled"
              @click="handleRunRareAutoBuy"
            >
              {{ rareAutoRunning ? '执行中...' : '立即按策略购买' }}
            </button>
            <button
              v-if="rareShop && rareShop.channels.ad.limit > 0"
              class="rounded-lg bg-amber-700 px-3 py-1.5 text-xs text-white font-medium transition hover:bg-amber-800 disabled:opacity-50"
              type="button"
              :disabled="rareAdRefreshing || rareShop.channels.ad.left <= 0"
              @click="handleRefreshRareShopByAd"
            >
              {{ rareAdRefreshing ? '尝试中...' : `广告刷新 (${rareShop.channels.ad.left}/${rareShop.channels.ad.limit})` }}
            </button>
            <button
              v-if="rareShop && rareShop.channels.diamond.limit > 0"
              class="rounded-lg bg-cyan-600 px-3 py-1.5 text-xs text-white font-medium transition hover:bg-cyan-700 disabled:opacity-50"
              type="button"
              :disabled="confirmLoading || rareShop.channels.diamond.left <= 0"
              @click="confirmRefreshRareShop"
            >
              钻石刷新 ({{ rareShop.channels.diamond.left }}/{{ rareShop.channels.diamond.limit }} · {{ rareShop.channels.diamond.costCount }}钻)
            </button>
            <button class="shrink-0 text-sm text-blue-600 font-medium dark:text-blue-400 hover:underline" type="button" @click="openMysteryAutoBuySettings">
              前往设置
            </button>
          </div>
        </div>

        <div v-if="rareError" class="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">
          {{ rareError }}
        </div>
        <ShopEmptyState v-if="!rareShop || !rareShop.slots.length" :message="activeEmptyMessage" />
        <div v-else class="module-grid grid grid-cols-[repeat(auto-fill,minmax(175px,1fr))] gap-3">
          <div
            v-for="slotItem in rareShop.slots"
            :key="slotItem.slot"
            class="flex flex-col justify-between border border-gray-200 rounded-xl bg-white p-4 shadow-sm transition dark:border-gray-700 dark:bg-gray-800/80"
            :class="slotItem.soldOut ? 'opacity-65' : 'hover:border-amber-300 dark:hover:border-amber-600'"
          >
            <div>
              <div class="flex items-start justify-between gap-2">
                <div class="h-12 w-12 flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gray-100 dark:bg-gray-700">
                  <img v-if="slotItem.image" :src="slotItem.image" :alt="slotItem.name" class="h-10 w-10 object-contain">
                  <span v-else class="i-carbon-sprout text-xl text-emerald-500" />
                </div>
                <div class="flex flex-col items-end gap-1">
                  <span v-if="slotItem.discount" class="rounded bg-rose-100 px-1.5 py-0.5 text-[11px] text-rose-600 font-semibold dark:bg-rose-900/30 dark:text-rose-300">
                    {{ slotItem.discount }}
                  </span>
                  <span
                    class="rounded px-1.5 py-0.5 text-[11px] font-medium"
                    :class="slotItem.isDiamond ? 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-300' : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'"
                  >
                    {{ slotItem.currencyName }}
                  </span>
                </div>
              </div>
              <div class="mt-2 truncate text-sm text-gray-900 font-semibold dark:text-gray-100" :title="slotItem.name">
                {{ slotItem.name }}
              </div>
              <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
                <span>单价 {{ formatCurrencyAmountByLabel(slotItem.unitPrice, slotItem.currencyName) }}</span>
                <span>剩余 {{ slotItem.leftCount }}/{{ slotItem.maxCount }}</span>
              </div>
            </div>

            <div class="mt-3 flex gap-1.5">
              <button
                type="button"
                class="flex-1 rounded-lg px-2.5 py-1.5 text-xs text-white font-medium transition disabled:cursor-not-allowed disabled:opacity-50"
                :class="slotItem.isDiamond ? 'bg-cyan-600 hover:bg-cyan-700' : 'bg-amber-600 hover:bg-amber-700'"
                :disabled="slotItem.soldOut || confirmLoading"
                @click="confirmBuyRareSlot(slotItem, 1)"
              >
                {{ slotItem.soldOut ? '已售罄' : (slotItem.isDiamond ? '钻石购买' : '购买') }}
              </button>
              <button
                v-if="!slotItem.soldOut && slotItem.leftCount > 1 && slotItem.isDiamond"
                type="button"
                class="rounded-lg bg-cyan-50 px-2 py-1.5 text-xs text-cyan-700 font-medium transition dark:bg-cyan-900/30 hover:bg-cyan-100 dark:text-cyan-300"
                :disabled="confirmLoading"
                @click="confirmBuyRareSlot(slotItem, slotItem.leftCount)"
              >
                全买
              </button>
            </div>
          </div>
        </div>
      </div>

      <div v-else-if="tab === 'pet'" class="space-y-4">
        <div v-if="petError" class="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">
          {{ petError }}
        </div>
        <ShopEmptyState v-if="!pets.length" :message="activeEmptyMessage" />
        <div class="module-grid grid grid-cols-[repeat(auto-fill,minmax(156px,1fr))] gap-3">
          <PetGoodsCard
            v-for="item in pets"
            :key="item.id"
            :item="item"
            :current-level="currentLevel"
            :can-afford="canAffordGoods(item)"
            :status-label="getPetStatusLabel(item)"
            :hint="getPetHint(item)"
            @buy="confirmBuyGoods"
          />
        </div>
      </div>

      <div v-else-if="tab === 'decoration'" class="space-y-4">
        <div v-if="decorationError" class="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">
          {{ decorationError }}
        </div>
        <ShopEmptyState v-if="!decorations.length" :message="activeEmptyMessage" />
        <div class="module-grid grid grid-cols-[repeat(auto-fill,minmax(156px,1fr))] gap-3">
          <DecorationGoodsCard
            v-for="item in decorations"
            :key="item.id"
            :item="item"
            :can-afford="canAffordDecoration(item)"
            :status-label="getDecorationStatusLabel(item)"
            :hint="getDecorationHint(item)"
            @buy="confirmBuyGoods($event, '金豆豆')"
          />
        </div>
      </div>

      <div v-else-if="tab === 'mall'" class="space-y-4">
        <div v-if="mallError" class="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">
          {{ mallError }}
        </div>
        <ShopEmptyState v-if="!visibleMallGoods.length" :message="activeEmptyMessage" />
        <div class="module-grid grid grid-cols-[repeat(auto-fill,minmax(156px,1fr))] gap-3">
          <MallGoodsCard
            v-for="item in visibleMallGoods"
            :key="item.goodsId"
            :item="item"
            :can-afford="canAffordMall(item)"
            :status-label="getMallStatusLabel(item)"
            :hint="getMallHint(item)"
            @buy="confirmBuyMallGoods"
          />
        </div>
      </div>

      <div v-else class="space-y-4">
        <div class="flex items-center justify-between gap-3 border border-gray-200 rounded-xl bg-gray-50 px-4 py-3 dark:border-gray-700 dark:bg-gray-900/30">
          <div class="min-w-0 flex items-center gap-2 text-sm">
            <span :class="mysteryAutoBuyEnabled ? 'i-carbon-checkmark-filled text-green-500' : 'i-carbon-pause-filled text-gray-400'" />
            <span class="text-gray-700 dark:text-gray-200">
              神秘商人自动购买{{ mysteryAutoBuyEnabled ? '已开启' : '未开启' }}
            </span>
          </div>
          <button class="shrink-0 text-sm text-blue-600 font-medium dark:text-blue-400 hover:underline" type="button" @click="openMysteryAutoBuySettings">
            前往设置
          </button>
        </div>
        <div v-if="mysteryError" class="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">
          {{ mysteryError }}
        </div>
        <ShopEmptyState v-if="!mysteryOffer?.active" :message="activeEmptyMessage" />
        <MysteryGoodsCard
          v-for="offer in activeMysteryOffers"
          :key="offer.npcId"
          :offer="offer"
          :balance="[1001, 1002, 1004, 1005].includes(offer.currencyId) ? getMallCurrencyBalance(offer) : 0"
          :loading="confirmLoading"
          @buy="confirmBuyMysteryGoods"
          @abandon="confirmAbandonMysteryMerchant"
        />
      </div>
    </div>

    <ConfirmModal
      :show="showConfirm"
      :title="confirmTitle"
      :message="confirmMessage"
      :loading="confirmLoading"
      @confirm="runConfirmedAction"
      @close="closeConfirm"
      @cancel="closeConfirm"
    />
    <PurchaseQuantityModal
      :show="quantityModal.show"
      :item-name="quantityModalDisplayName"
      :unit-price="Number(quantityModal.item?.price || 0)"
      :currency-label="quantityModal.currencyLabel"
      :balance="quantityModal.balance"
      :max-quantity="quantityModal.maxQuantity"
      :loading="confirmLoading"
      :is-free="!!quantityModal.item?.isFree"
      @confirm="runQuantityPurchase"
      @close="closeQuantityModal"
      @cancel="closeQuantityModal"
    />
  </section>
</template>
