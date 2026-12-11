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
  canDepart: boolean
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
  profile: { level: number, exp: number, nextLevelExp: number }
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

export const usePetTravelStore = defineStore('pet-travel', () => {
  const view = ref<PetTravelView | null>(null)
  const cities = ref<PetTravelCity[]>([])
  const diaries = ref<PetTravelDiary[]>([])
  const diariesHasMore = ref(false)
  const invites = ref<PetTravelInvitesData | null>(null)
  const loading = ref(false)
  const mapLoading = ref(false)
  const diariesLoading = ref(false)
  const invitesLoading = ref(false)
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

  function reset() {
    view.value = null
    cities.value = []
    diaries.value = []
    diariesHasMore.value = false
    invites.value = null
    error.value = ''
    updatedAt.value = 0
  }

  return {
    view,
    cities,
    diaries,
    diariesHasMore,
    invites,
    loading,
    mapLoading,
    diariesLoading,
    invitesLoading,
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
    reset,
  }
})
