import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '@/api'
import { useAccountStore } from '@/stores/account'

export interface ShopSeedItem {
  id: number
  itemId: number
  name: string
  image?: string
  price: number
  seedLevel: number
  requiredLevel: number
  seasons?: number
  incomePerSeason?: number
  expPerSeason?: number
  unlocked?: boolean
  isSoldOut?: boolean
  limitCount?: number
  boughtNum?: number
}

export interface ShopPetItem {
  id: number
  itemId: number
  name: string
  image?: string
  desc?: string
  price: number
  requiredLevel: number
  unlocked?: boolean
  isSoldOut?: boolean
  isGoldenBean?: boolean
}

export interface ShopDecorationItem {
  id: number
  itemId: number
  name: string
  image?: string
  desc?: string
  effectDesc?: string
  price: number
  canBuy?: boolean
}

export interface ShopMallRewardItem {
  itemId: number
  count: number
  name: string
  image?: string
  isSeed?: boolean
}

export interface ShopMallItem {
  goodsId: number
  slotType?: number
  name: string
  itemIds?: number[]
  items?: ShopMallRewardItem[]
  images?: string[]
  price: number
  currencyId?: number
  currencyName?: string
  currencyBalance?: number
  balanceKnown?: boolean
  isFree?: boolean
  canBuy?: boolean
  isSoldOut?: boolean
  discount?: string
  limitType?: number
  limitCount?: number
  boughtNum?: number
  isActivity?: boolean
  isSeedPack?: boolean
  isTimeLimited?: boolean
  isLimitedShop?: boolean
  endTime?: number
  displayEndTime?: number
}

export interface MysteryShopOffer {
  offers?: MysteryShopOffer[]
  unitPrice?: number
  active: boolean
  npcId: number
  itemId: number
  itemName: string
  itemImage?: string
  itemCount: number
  currencyId: number
  currencyName: string
  price: number
  originalPrice: number
  discount: number
  purchased: boolean
  startTime: number
  endTime: number
}

export interface RareShopSlot {
  slot: number
  itemId: number
  name: string
  image?: string
  leftCount: number
  maxCount: number
  boughtCount: number
  currencyId: number
  currencyName: string
  unitPrice: number
  discount: string
  need: boolean
  soldOut: boolean
  isGold: boolean
  isDiamond: boolean
}

export interface RareShopData {
  shopId: number
  version: number
  slots: RareShopSlot[]
  channels: {
    ad: { channel: number, used: number, limit: number, left: number }
    diamond: { channel: number, used: number, limit: number, left: number, costItemId: number, costCount: number }
  }
  refreshState: {
    periodNew: boolean
    remindUnsold: boolean
    remindAd: boolean
    nextRefreshTime: number
    remindBefore: boolean
  }
  showIntro: boolean
  adId: number
  fetchedAt: number
}

export const useShopStore = defineStore('shop', () => {
  const seeds = ref<ShopSeedItem[]>([])
  const pets = ref<ShopPetItem[]>([])
  const decorations = ref<ShopDecorationItem[]>([])
  const mallGoods = ref<ShopMallItem[]>([])
  const mysteryOffer = ref<MysteryShopOffer | null>(null)
  const mysteryOfferAccountId = ref('')
  const rareShop = ref<RareShopData | null>(null)

  const loading = ref(false)
  const petLoading = ref(false)
  const decorationLoading = ref(false)
  const mallLoading = ref(false)
  const mysteryLoading = ref(false)
  const rareLoading = ref(false)

  const error = ref('')
  const petError = ref('')
  const decorationError = ref('')
  const mallError = ref('')
  const mysteryError = ref('')
  const rareError = ref('')

  const userGold = ref(0)
  const userGoldBean = ref(0)
  const userTicket = ref(0)
  const userDiamond = ref<number | null>(null)

  let seedRequestId = 0
  let petRequestId = 0
  let decorationRequestId = 0
  let mallRequestId = 0
  let mysteryRequestId = 0
  let rareRequestId = 0

  function clearShopData() {
    seeds.value = []
    pets.value = []
    decorations.value = []
    mallGoods.value = []
    mysteryOffer.value = null
    mysteryOfferAccountId.value = ''
    rareShop.value = null
    loading.value = false
    petLoading.value = false
    decorationLoading.value = false
    mallLoading.value = false
    mysteryLoading.value = false
    rareLoading.value = false
    error.value = ''
    petError.value = ''
    decorationError.value = ''
    mallError.value = ''
    mysteryError.value = ''
    rareError.value = ''
    userGold.value = 0
    userGoldBean.value = 0
    userTicket.value = 0
    userDiamond.value = null
  }

  function isCurrentAccount(accountId: string) {
    const accountStore = useAccountStore()
    const currentId = String((accountStore.currentAccountId as { value?: string })?.value ?? accountStore.currentAccountId ?? '')
    return currentId === String(accountId)
  }

  async function fetchSeeds(accountId: string) {
    if (!accountId)
      return
    const requestedId = String(accountId)
    const requestId = ++seedRequestId
    loading.value = true
    error.value = ''
    try {
      const { data } = await api.get('/api/shop/seed', {
        headers: { 'x-account-id': accountId },
      })
      if (requestId !== seedRequestId || !isCurrentAccount(requestedId))
        return
      if (data.ok)
        seeds.value = data.data || []
      else
        error.value = data.error || '获取种子商店失败'
    }
    catch (err: any) {
      if (requestId === seedRequestId && isCurrentAccount(requestedId))
        error.value = err.message || '获取种子商店失败'
    }
    finally {
      if (requestId === seedRequestId)
        loading.value = false
    }
  }

  async function fetchPets(accountId: string) {
    if (!accountId)
      return
    const requestedId = String(accountId)
    const requestId = ++petRequestId
    petLoading.value = true
    petError.value = ''
    try {
      const { data } = await api.get('/api/shop/pet', {
        headers: { 'x-account-id': accountId },
      })
      if (requestId !== petRequestId || !isCurrentAccount(requestedId))
        return
      if (data.ok) {
        pets.value = data.data || []
        userGold.value = data.userGold || 0
        userGoldBean.value = data.userGoldBean || 0
      }
      else {
        petError.value = data.error || '获取宠物商店失败'
      }
    }
    catch (err: any) {
      if (requestId === petRequestId && isCurrentAccount(requestedId))
        petError.value = err.message || '获取宠物商店失败'
    }
    finally {
      if (requestId === petRequestId)
        petLoading.value = false
    }
  }

  async function fetchDecorations(accountId: string) {
    if (!accountId)
      return
    const requestedId = String(accountId)
    const requestId = ++decorationRequestId
    decorationLoading.value = true
    decorationError.value = ''
    try {
      const { data } = await api.get('/api/shop/decoration', {
        headers: { 'x-account-id': accountId },
      })
      if (requestId !== decorationRequestId || !isCurrentAccount(requestedId))
        return
      if (data.ok) {
        decorations.value = data.data || []
        userGoldBean.value = data.userGoldBean || 0
      }
      else {
        decorationError.value = data.error || '获取装扮商城失败'
      }
    }
    catch (err: any) {
      if (requestId === decorationRequestId && isCurrentAccount(requestedId))
        decorationError.value = err.message || '获取装扮商城失败'
    }
    finally {
      if (requestId === decorationRequestId)
        decorationLoading.value = false
    }
  }

  async function fetchMall(accountId: string) {
    if (!accountId)
      return
    const requestedId = String(accountId)
    const requestId = ++mallRequestId
    mallLoading.value = true
    mallError.value = ''
    try {
      const { data } = await api.get('/api/shop/mall', {
        headers: { 'x-account-id': accountId },
      })
      if (requestId !== mallRequestId || !isCurrentAccount(requestedId))
        return
      if (data.ok) {
        mallGoods.value = data.data || []
        userTicket.value = data.userTicket || 0
        userDiamond.value = data.userDiamond ?? null
      }
      else {
        mallError.value = data.error || '获取道具商城失败'
      }
    }
    catch (err: any) {
      if (requestId === mallRequestId && isCurrentAccount(requestedId))
        mallError.value = err.message || '获取道具商城失败'
    }
    finally {
      if (requestId === mallRequestId)
        mallLoading.value = false
    }
  }

  async function fetchMysteryShop(accountId: string) {
    if (!accountId)
      return
    const requestedId = String(accountId)
    const requestId = ++mysteryRequestId
    mysteryLoading.value = true
    mysteryError.value = ''
    try {
      const { data } = await api.get('/api/shop/mystery', {
        headers: { 'x-account-id': accountId },
      })
      if (requestId !== mysteryRequestId || !isCurrentAccount(requestedId))
        return
      if (data.ok) {
        mysteryOffer.value = data.data || null
        mysteryOfferAccountId.value = requestedId
      }
      else {
        mysteryError.value = data.error || '获取神秘商人失败'
      }
    }
    catch (err: any) {
      if (requestId === mysteryRequestId && isCurrentAccount(requestedId))
        mysteryError.value = err.message || '获取神秘商人失败'
    }
    finally {
      if (requestId === mysteryRequestId)
        mysteryLoading.value = false
    }
  }

  async function buyGoods(accountId: string, goodsId: number, num: number, price: number) {
    const { data } = await api.post('/api/shop/buy', {
      goodsId,
      num,
      price,
    }, {
      headers: { 'x-account-id': accountId },
    })
    return data
  }

  async function buyMallGoods(accountId: string, goodsId: number, count: number) {
    const { data } = await api.post('/api/shop/mall/buy', {
      goodsId,
      count,
    }, {
      headers: { 'x-account-id': accountId },
    })
    return data
  }

  async function buyMysteryShopGoods(accountId: string, npcId: number) {
    const { data } = await api.post('/api/shop/mystery/buy', {
      npcId,
    }, {
      headers: { 'x-account-id': accountId },
    })
    return data
  }

  async function abandonMysteryShop(accountId: string) {
    const { data } = await api.post('/api/shop/mystery/abandon', {}, {
      headers: { 'x-account-id': accountId },
    })
    return data
  }

  async function fetchRareShop(accountId: string, force = false) {
    if (!accountId)
      return
    const requestedId = String(accountId)
    const requestId = ++rareRequestId
    rareLoading.value = true
    rareError.value = ''
    try {
      const { data } = await api.get('/api/shop/rare', {
        headers: { 'x-account-id': accountId },
        params: force ? { force: '1' } : {},
      })
      if (requestId !== rareRequestId || !isCurrentAccount(requestedId))
        return
      if (data.ok)
        rareShop.value = data.data || null
      else
        rareError.value = data.error || '获取稀有商店失败'
    }
    catch (err: any) {
      if (requestId === rareRequestId && isCurrentAccount(requestedId))
        rareError.value = err?.response?.data?.error || err.message || '获取稀有商店失败'
    }
    finally {
      if (requestId === rareRequestId)
        rareLoading.value = false
    }
  }

  async function buyRareGoods(accountId: string, payload: { slot: number, count?: number, version?: number, confirmDiamond?: boolean }) {
    const { data } = await api.post('/api/shop/rare/buy', payload, {
      headers: { 'x-account-id': accountId },
    })
    return data
  }

  async function refreshRareShop(accountId: string, payload: { version?: number, confirmDiamond?: boolean }) {
    const { data } = await api.post('/api/shop/rare/refresh', payload, {
      headers: { 'x-account-id': accountId },
    })
    if (data?.ok && data.data && isCurrentAccount(accountId))
      rareShop.value = data.data
    return data
  }

  async function refreshRareShopByAd(accountId: string) {
    const { data } = await api.post('/api/shop/rare/refresh-ad', {}, {
      headers: { 'x-account-id': accountId },
    })
    if (data?.ok && data.data?.shop && isCurrentAccount(accountId))
      rareShop.value = data.data.shop
    return data
  }

  async function runRareShopAutoBuy(accountId: string) {
    const { data } = await api.post('/api/shop/rare/run-auto', {}, {
      headers: { 'x-account-id': accountId },
    })
    return data
  }

  async function refreshAll(accountId: string) {
    await Promise.all([
      fetchSeeds(accountId),
      fetchPets(accountId),
      fetchDecorations(accountId),
      fetchMall(accountId),
      fetchMysteryShop(accountId),
      fetchRareShop(accountId),
    ])
  }

  return {
    seeds,
    pets,
    decorations,
    mallGoods,
    mysteryOffer,
    mysteryOfferAccountId,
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
    userGold,
    userGoldBean,
    userTicket,
    userDiamond,
    clearShopData,
    fetchSeeds,
    fetchPets,
    fetchDecorations,
    fetchMall,
    fetchMysteryShop,
    fetchRareShop,
    refreshAll,
    buyGoods,
    buyMallGoods,
    buyMysteryShopGoods,
    abandonMysteryShop,
    buyRareGoods,
    refreshRareShop,
    refreshRareShopByAd,
    runRareShopAutoBuy,
  }
})
