import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '@/api'
import { useAccountStore } from '@/stores/account'

export interface PetTravelDog {
  dogId: number
  name: string
  originName?: string
  customName?: string
  owned: boolean
  activated: boolean
  expired: boolean
  isDeployed: boolean
  speed: number
  skillIds: number[]
  phase: number
  phaseName: string
  fatigueUntil: number
  fatigueRemainSec: number
  canGuard?: boolean
  canDepart: boolean
  canSwapToDepart?: boolean
}

export interface PetTravelBagItem {
  id: number
  count: number
  name: string
  level?: number
  travelMinutes?: number
  placeMax?: number
  priceId?: number
  isGoldFood?: boolean
  toyType?: string
  isSpecial?: boolean
  tag?: string
  desc?: string
}

export interface PetTravelGoods {
  goodsId: number
  itemId: number
  name: string
  itemCount: number
  price: number
  effectivePrice: number
  isDiscount: boolean
  discountPrice: number
  priceId: number
  currencyType: 'gold' | 'diamond' | 'unknown'
  currencyName: string
  canAutoBuy: boolean
  requiresConfirm: boolean
  unlocked: boolean
  unlockTravelLevel: number
  limitCount: number
  boughtNum: number
  remaining: number | null
  soldOut: boolean
  foodLevel: number
  travelMinutes: number
  tag: string
  desc: string
}

export interface PetTravelLetter {
  uid: number
  letterCfgId: number
  createdAt: number
  travelStartAt: number
  dogId: number
  dogName: string
  items: { id: number, count: number, name: string }[]
}

export interface PetTravelRewardItem {
  id: number
  count: number
  name: string
  isNew: boolean
  rewardType: number
}

export interface PetTravelReceivedInvite {
  tripId: number
  hostGid: number
  name: string
  avatar: string
  totalSeconds: number
  elapsedSeconds: number
  remainSeconds: number
  standardMinutes: number
  state: number
  stateName: string
  inviteToken: string
  canAccept: boolean
}

export interface PetTravelSentInviteFriend {
  gid: number
  name: string
  avatar: string
  level: number
  inviteState: number
  inviteStateName: string
  busyState: number
  busyStateName: string
  travelStartSec: number
  travelEndSec: number
  canInviteNow: boolean
}

export interface PetTravelInvitesData {
  received: PetTravelReceivedInvite[]
  receivedError?: string
  sent: {
    canInvite: boolean
    total: number
    friends: PetTravelSentInviteFriend[]
  }
  sentError?: string
}

export interface PetTravelView {
  tripId: number
  profile: { available?: boolean, level: number, exp: number, nextLevelExp: number }
  activePhase: number
  activePhaseName: string
  activeDog: PetTravelDog | null
  remainSec: number
  prepareEndSec: number
  travelEndSec: number
  luggage: {
    food: { id: number, count: number, name: string } | null
    toy: { id: number, count: number, name: string } | null
  }
  dogs: PetTravelDog[]
  hasPendingInitial: boolean
  initialItems: { id: number, count: number, name: string }[]
  hasPendingSettle: boolean
  pendingSettle: {
    partnerGid: number
    cities: { cityId: number, name: string }[]
    rewards: PetTravelRewardItem[]
  } | null
  letters: PetTravelLetter[]
  foodItems: PetTravelBagItem[]
  toyItems: PetTravelBagItem[]
  goods: PetTravelGoods[]
  partner: { gid: number, name: string, avatar: string, role: number, roleName?: string } | null
  inviteToken?: string
  nextWakeAtMs: number
  catalog?: {
    foods: any[]
    toys: any[]
    cities: any[]
    dogs: any[]
  }
}

export interface PetTravelCity {
  cityId: number
  name: string
  desc: string
  isHidden: boolean
  unlocked: boolean
  visitedAt: number
  visitCount: number
  isNew: boolean
  activatedCardCount: number
}

export interface PetTravelDiary {
  tripId: number
  arrivedAt: number
  content: string
  cityName: string
  hiddenCityName: string
  dogName: string
  date: string
  weather: string
  companionName: string
  rewards: PetTravelRewardItem[]
}

export interface PetTravelCardItem {
  cardId: number
  bookId: number
  type: number
  typeName: string
  name: string
  desc: string
  starLevel: number
  unlockFragmentCost: number
  canExchange: boolean
  count: number
  owned: boolean
  isNew: boolean
  giftableCount: number
  canGift: boolean
  canRequest: boolean
  canUnlockByFragment: boolean
  firstAcquiredAt: number
  firstAcquiredSource: number
  firstAcquiredSourceName: string
  firstAcquiredDogId: number
  firstAcquiredDogName: string
  firstGiftSenderName: string
}

export interface PetTravelCardProgressReward {
  id: number
  bookId: number
  requiredUniqueCardCount: number
  rewards: { id: number, count: number, name: string }[]
  reached: boolean
  claimed: boolean
  claimable: boolean
}

export interface PetTravelCardBookItem {
  bookId: number
  name: string
  totalCount: number
  collectedCount: number
  completionRate: number
  newCardCount: number
  cards: PetTravelCardItem[]
  progressRewards: PetTravelCardProgressReward[]
}

export interface PetTravelCardInboxItem {
  messageId: string
  type: number
  typeName: string
  fromGid: number
  senderName: string
  cardId: number
  cardName: string
  cardType: number
  cardTypeName: string
  starLevel: number
  createdAt: number
  dogId: number
  canAgree: boolean
  selfGiftableCount: number
}

export interface PetTravelCardBookView {
  fragmentItemId: number
  fragmentItemName: string
  fragmentCount: number
  rule: {
    dailyGiftLimit: number
    dailyRequestLimit: number
  }
  quota: {
    dailyGiftRemaining: number
    dailyRequestRemaining: number
    dailyClaimRemaining?: number | null
    dailyGiftLimit: number
    dailyRequestLimit: number
  }
  books: PetTravelCardBookItem[]
  inbox: PetTravelCardInboxItem[]
  inboxError?: string
  quotaError?: string
  stats: {
    totalCards: number
    collectedCards: number
    claimableProgressCount: number
    inboxGiftCount: number
    inboxRequestCount: number
    newCardCount: number
    redDotCount: number
  }
}

export interface PetTravelCardFriendCount {
  gid: number
  name: string
  avatar: string
  level: number
  cardCount: number
  cardCountValid: boolean
  unlocked: boolean
  dailyClaimRemaining?: number | null
  canGiftTo: boolean
  canRequestFrom: boolean
}

export interface PetTravelCardFriendCountsData {
  cardId: number
  cardName: string
  selfCardCount: number
  friends: PetTravelCardFriendCount[]
}

export interface PetTravelRelicItem {
  collectionId: number
  seriesId: number
  name: string
  desc: string
  rarity: number
  rarityName: string
  starLevel: number
  maxStarLevel: number
  ownCount: number
  isNew: boolean
  firstObtainedTime: number
  activated: boolean
  isMaxStar: boolean
  currentScore: number
  nextStarLevel: number
  nextStarScore: number
  nextNeedCount: number
  nextGoldCost: number
  canActivate: boolean
  canUpgrade: boolean
  goldEnough: boolean
  hasRedDot: boolean
  isDisplayed: boolean
}

export interface PetTravelRelicSeries {
  seriesId: number
  bookId: number
  name: string
  desc: string
  cityId: number
  cityName: string
  rarity: number
  rarityName: string
  totalCount: number
  activatedCount: number
  score: number
  items: PetTravelRelicItem[]
}

export interface PetTravelRelicsData {
  category: number
  maxStarLevel: number
  relicScore: number
  globalCurrentScore: number
  globalClaimedRewardScore: number
  canClaimScoreReward: boolean
  nextScoreRewardTarget: number
  displayedItemId: number
  displayedItemName: string
  displayedPedestalId: number
  userGold: number
  series: PetTravelRelicSeries[]
  stats: {
    totalCount: number
    activatedCount: number
    totalOwnedCopies: number
    newCount: number
    activatableCount: number
    upgradableCount: number
    redDotCount: number
  }
}

export const usePetTravelStore = defineStore('pet-travel', () => {
  const view = ref<PetTravelView | null>(null)
  const cities = ref<PetTravelCity[]>([])
  const diaries = ref<PetTravelDiary[]>([])
  const diariesHasMore = ref(false)
  const invites = ref<PetTravelInvitesData | null>(null)
  const cardBook = ref<PetTravelCardBookView | null>(null)
  const relics = ref<PetTravelRelicsData | null>(null)
  const loading = ref(false)
  const mapLoading = ref(false)
  const diariesLoading = ref(false)
  const invitesLoading = ref(false)
  const cardBookLoading = ref(false)
  const relicsLoading = ref(false)
  const cardFriendCountsLoading = ref(false)
  const operating = ref(false)
  const error = ref('')
  const updatedAt = ref(0)

  function accountHeaders(accountId?: string) {
    const accountStore = useAccountStore()
    const id = String(accountId || accountStore.currentAccountId || '')
    return id ? { 'x-account-id': id } : {}
  }

  async function fetchOverview(force = false, accountId?: string) {
    const headers = accountHeaders(accountId)
    if (!headers['x-account-id'])
      return null
    loading.value = true
    error.value = ''
    try {
      const { data } = await api.get(`/api/pet-travel${force ? '?force=1' : ''}`, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '获取宠物旅行状态失败')
      view.value = data.data || null
      updatedAt.value = Date.now()
      return view.value
    }
    catch (err: any) {
      error.value = err?.response?.data?.error || err?.message || '获取宠物旅行状态失败'
      return null
    }
    finally {
      loading.value = false
    }
  }

  async function fetchMap(accountId?: string) {
    const headers = accountHeaders(accountId)
    if (!headers['x-account-id'])
      return []
    mapLoading.value = true
    try {
      const { data } = await api.get('/api/pet-travel/map', { headers })
      if (data?.ok && data.data) {
        cities.value = Array.isArray(data.data.cities) ? data.data.cities : []
      }
      return cities.value
    }
    catch (err: any) {
      error.value = err?.response?.data?.error || err?.message || '获取旅行地图失败'
      return []
    }
    finally {
      mapLoading.value = false
    }
  }

  async function fetchDiaries(beforeTripId = 0, limit = 20, accountId?: string) {
    const headers = accountHeaders(accountId)
    if (!headers['x-account-id'])
      return []
    diariesLoading.value = true
    try {
      const { data } = await api.get(`/api/pet-travel/diaries?beforeTripId=${beforeTripId}&limit=${limit}`, { headers })
      if (data?.ok && data.data) {
        const rows = Array.isArray(data.data.diaries) ? data.data.diaries : []
        diaries.value = beforeTripId > 0 ? [...diaries.value, ...rows] : rows
        diariesHasMore.value = !!data.data.hasMore
      }
      return diaries.value
    }
    catch (err: any) {
      error.value = err?.response?.data?.error || err?.message || '获取旅行游记失败'
      return []
    }
    finally {
      diariesLoading.value = false
    }
  }

  async function runOperateAuto(accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    error.value = ''
    try {
      const { data } = await api.post('/api/pet-travel/operate', {}, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '执行宠物旅行失败')
      if (data.data?.view) {
        view.value = data.data.view
        updatedAt.value = Date.now()
      }
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function claimInitial(accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/claim-initial', {}, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '领取初始物资失败')
      if (data.data?.view) {
        view.value = data.data.view
        updatedAt.value = Date.now()
      }
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function claimSettle(accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/claim-settle', {}, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '领取结算奖励失败')
      if (data.data?.view) {
        view.value = data.data.view
        updatedAt.value = Date.now()
      }
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function claimLetter(uid: number, accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/claim-letter', { uid }, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '领取信件奖励失败')
      if (data.data?.view) {
        view.value = data.data.view
        updatedAt.value = Date.now()
      }
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function depart(payload: {
    dogId: number
    foodId: number
    foodCount?: number
    toyId?: number
    toyCount?: number
    hostGid?: number
    tripId?: number
    inviteToken?: string
  }, accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/depart', payload, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '派遣出发失败')
      if (data.data?.view) {
        view.value = data.data.view
        updatedAt.value = Date.now()
      }
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function fetchInvites(accountId?: string) {
    const headers = accountHeaders(accountId)
    if (!headers['x-account-id'])
      return null
    invitesLoading.value = true
    try {
      const { data } = await api.get('/api/pet-travel/invites', { headers })
      if (!data?.ok)
        throw new Error(data?.error || '获取结伴邀请列表失败')
      invites.value = data.data || null
      return invites.value
    }
    catch (err: any) {
      error.value = err?.response?.data?.error || err?.message || '获取结伴邀请列表失败'
      return null
    }
    finally {
      invitesLoading.value = false
    }
  }

  async function sendInvite(gids: number[], accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/invite', { gids }, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '发送结伴邀请失败')
      if (data.data?.invites)
        invites.value = data.data.invites
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function deployDog(dogId: number, accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/deploy-dog', { dogId }, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '切换看家犬失败')
      if (data.data?.view) {
        view.value = data.data.view
        updatedAt.value = Date.now()
      }
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function withdrawDog(accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/withdraw-dog', {}, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '收回看家犬失败')
      if (data.data?.view) {
        view.value = data.data.view
        updatedAt.value = Date.now()
      }
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function buyGoods(payload: { goodsId: number, num: number, confirmDiamond?: boolean }, accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/buy', payload, { headers })
      if (!data?.ok) {
        const err: any = new Error(data?.error || '购买商品失败')
        err.code = data?.code || ''
        throw err
      }
      if (data.data?.view) {
        view.value = data.data.view
        updatedAt.value = Date.now()
      }
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function fetchCardBook(force = false, accountId?: string) {
    const headers = accountHeaders(accountId)
    if (!headers['x-account-id'])
      return null
    cardBookLoading.value = true
    try {
      const { data } = await api.get(`/api/pet-travel/card-book${force ? '?force=1' : ''}`, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '获取旅行纪念图册失败')
      cardBook.value = data.data || null
      return cardBook.value
    }
    catch (err: any) {
      error.value = err?.response?.data?.error || err?.message || '获取旅行纪念图册失败'
      return null
    }
    finally {
      cardBookLoading.value = false
    }
  }

  async function unlockCard(cardId: number, accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/card-book/unlock', { cardId }, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '解锁明信片失败')
      if (data.data?.view)
        cardBook.value = data.data.view
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function claimCardProgress(bookId: number, accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/card-book/claim-progress', { bookId }, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '领取图册进度奖励失败')
      if (data.data?.view)
        cardBook.value = data.data.view
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function clearNewCards(cardIds: number[] = [], accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/card-book/clear-new', { cardIds }, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '清除新卡标记失败')
      if (data.data?.view)
        cardBook.value = data.data.view
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function fetchCardFriendCounts(cardId: number, accountId?: string): Promise<PetTravelCardFriendCountsData | null> {
    const headers = accountHeaders(accountId)
    if (!headers['x-account-id'])
      return null
    cardFriendCountsLoading.value = true
    try {
      const { data } = await api.get(`/api/pet-travel/card-book/friend-counts?cardId=${cardId}`, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '读取好友图册统计失败')
      return data.data || null
    }
    finally {
      cardFriendCountsLoading.value = false
    }
  }

  async function giftCard(cardId: number, receiverGid: number, accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/card-book/gift', { cardId, receiverGid }, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '赠送明信片失败')
      if (data.data?.view)
        cardBook.value = data.data.view
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function requestCard(cardId: number, targetGid: number, accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/card-book/request', { cardId, targetGid }, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '索要明信片失败')
      if (data.data?.view)
        cardBook.value = data.data.view
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function claimCardGift(messageId: string, accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/card-book/claim-gift', { messageId }, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '领取赠卡失败')
      if (data.data?.view)
        cardBook.value = data.data.view
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function agreeCardRequest(messageId: string, accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/card-book/agree-request', { messageId }, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '同意索卡失败')
      if (data.data?.view)
        cardBook.value = data.data.view
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function rejectCardRequest(messageId: string, accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/card-book/reject-request', { messageId }, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '拒绝索卡失败')
      if (data.data?.view)
        cardBook.value = data.data.view
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function fetchRelics(force = false, accountId?: string) {
    const headers = accountHeaders(accountId)
    if (!headers['x-account-id'])
      return null
    relicsLoading.value = true
    try {
      const { data } = await api.get(`/api/pet-travel/relics${force ? '?force=1' : ''}`, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '读取文创藏品失败')
      relics.value = data.data || null
      return relics.value
    }
    catch (err: any) {
      error.value = err?.response?.data?.error || err?.message || '读取文创藏品失败'
      return null
    }
    finally {
      relicsLoading.value = false
    }
  }

  async function upgradeRelic(collectionId: number, accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/relics/upgrade', { collectionId }, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '文创藏品激活/升星失败')
      if (data.data?.view)
        relics.value = data.data.view
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function switchRelicDisplay(collectionId: number, accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/relics/display', { collectionId }, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '切换藏品展示失败')
      if (data.data?.view)
        relics.value = data.data.view
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function clearRelicNew(collectionId = 0, accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/relics/clear-new', { collectionId }, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '清除新藏品标记失败')
      if (data.data?.view)
        relics.value = data.data.view
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  async function claimRelicScoreReward(accountId?: string) {
    const headers = accountHeaders(accountId)
    operating.value = true
    try {
      const { data } = await api.post('/api/pet-travel/relics/claim-score-reward', {}, { headers })
      if (!data?.ok)
        throw new Error(data?.error || '领取评分奖励失败')
      if (data.data?.view)
        relics.value = data.data.view
      return data.data
    }
    finally {
      operating.value = false
    }
  }

  function reset() {
    view.value = null
    cities.value = []
    diaries.value = []
    diariesHasMore.value = false
    invites.value = null
    cardBook.value = null
    relics.value = null
    error.value = ''
    updatedAt.value = 0
  }

  return {
    view,
    cities,
    diaries,
    diariesHasMore,
    invites,
    cardBook,
    relics,
    loading,
    mapLoading,
    diariesLoading,
    invitesLoading,
    cardBookLoading,
    relicsLoading,
    cardFriendCountsLoading,
    operating,
    error,
    updatedAt,
    fetchOverview,
    fetchMap,
    fetchDiaries,
    fetchInvites,
    runOperateAuto,
    claimInitial,
    claimSettle,
    claimLetter,
    depart,
    sendInvite,
    deployDog,
    withdrawDog,
    buyGoods,
    fetchCardBook,
    unlockCard,
    claimCardProgress,
    clearNewCards,
    fetchCardFriendCounts,
    giftCard,
    requestCard,
    claimCardGift,
    agreeCardRequest,
    rejectCardRequest,
    fetchRelics,
    upgradeRelic,
    switchRelicDisplay,
    clearRelicNew,
    claimRelicScoreReward,
    reset,
  }
})
