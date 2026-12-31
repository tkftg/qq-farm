import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '@/api'

export interface RestaurantItemBrief {
  id: number
  count: number
  name?: string
  image?: string
  uid?: number
}

export interface RestaurantDishSlotView {
  slotId: number
  slotType: number
  slotTypeLabel: string
  unlocked: boolean
  dishId: number
  dishName?: string
  dishImage?: string
  remaining: number
  capacity: number
  ratio: number
  soldOut: boolean
  lowStock: boolean
}

export interface RestaurantPlacedFurnitureView {
  instanceId: number
  itemId: number
  name: string
  image?: string
  level: number
  placed?: boolean
  zoneId: number
  zoneName?: string
  positionX: number
  positionY: number
  direction: number
  skinId?: string
  furnitureType?: string
  placeLayer?: number
  width?: number
  height?: number
  isPlannedPurchase?: boolean
  buffs?: Array<{
    type: number
    typeLabel: string
    effectValue: number
  }>
}

export interface RestaurantCoverView {
  itemId: number
  cellIds: number[]
}

export interface RestaurantTrashView {
  trashId: number
  placerGid: number
  appearanceId: number
}

export interface RestaurantSocialItemView {
  instanceId: number
  itemId: number
  name?: string
  placerGid: number
  expiresAtMs: number
  x: number
  y: number
  placerAvatarUrl?: string
}

export interface RestaurantTaskView {
  id: number
  desc: string
  progress: number
  total: number
  unlocked: boolean
  claimed: boolean
  canClaim: boolean
  taskType: number
  category?: string
  rewards: RestaurantItemBrief[]
}

export interface RestaurantPanelData {
  available: boolean
  created: boolean
  status?: number
  label: string
  coin?: number | null
  error?: string
  profile?: {
    name: string
    level: number
    exp: number
    progress?: { current: number, needed: number, max: boolean, percent: number } | null
    createdAtMs: number
    characterId: number
  }
  cuisine?: {
    id: number
    name: string
    totalRecipes: number
    masteredCount: number
    researchableCount?: number
    researchingCount: number
  }
  score?: {
    totalScore: number
    furnitureScore: number
    expansionScore: number
    skinScore: number
    decorLevel: number
    nextDecorLevelScore: number
  }
  expansion?: {
    x: number
    y: number
    count: number
  }
  layout?: {
    layoutId: number
    name: string
    active: boolean
    furnitures: RestaurantPlacedFurnitureView[]
    covers: RestaurantCoverView[]
  }
  forecast?: {
    sellOutAtMs: number
    coinPerHour: number
    expPerHour: number
    ordersPerHour: number
  }
  offlineSettlement?: {
    offlineSeconds: number
    mainSoldCount: number
    sideSoldCount: number
    coin: number
    exp: number
  }
  dishSlots?: {
    main: RestaurantDishSlotView[]
    side: RestaurantDishSlotView[]
    totalRemaining: number
    totalCapacity: number
    soldOutCount: number
    lowStockCount: number
    restockNeededCount?: number
  }
  orders?: {
    openCount: number
    readyCount: number
    nextCheckoutAtMs: number
  }
  social?: {
    trashCount: number
    socialItemCount: number
    canCleanTrash: boolean
    trashes?: RestaurantTrashView[]
    socialItems?: RestaurantSocialItemView[]
  }
  staffs?: Array<{
    staffId: number
    employmentId: number
    name: string
    gid: number
    job: number
    jobLabel: string
    endAtMs: number
  }>
  maxStaffs?: number
  learners?: Array<{
    dispatchId: number
    gid: number
    name: string
    dishId: number
    dishName?: string
    learnedSec: number
    planStudySec: number
    canExpose: boolean
  }>
  employment?: {
    hireState: number
    activeCount: number
    unclaimedWageCount: number
    unclaimedRewardCount: number
  }
  tasks?: {
    total: number
    claimableCount: number
    claimableIds: number[]
    tasks: RestaurantTaskView[]
  } | null
  pendingTrustCheckCount?: number
  study?: {
    activeCount: number
    recallableDispatchIds: number[]
    evictableLearners: Array<{
      dispatchId: number
      learnerGid: number
      name: string
      dishId: number
      payableTuition: number
    }>
    dailyTuitionEarned: number
    dailyTuitionCap: number
  } | null
  daily?: {
    dateKey: string
    benefit: { done: boolean, result: string, lastAt: number }
    share: { done: boolean, result: string, lastAt: number }
  } | null
  fetchedAt?: number
}

export interface RestaurantActivitiesData {
  openingSignin: {
    found: boolean
    open: boolean
    mode?: string
    activityId?: number
    name: string
    claimedToday?: boolean
    claimableCount: number
    days: Array<{
      day: number
      rewardId?: number
      desc?: string
      state: number
      claimable: boolean
      claimed: boolean
      rewards: RestaurantItemBrief[]
    }>
  }
  boomPlan: {
    found: boolean
    open: boolean
    activityId?: number
    name: string
    unlocked?: boolean
    level?: number
    score?: number
    claimableCount: number
    freeClaimableTierIds: number[]
    claimableTierIds: number[]
    pendingGifts?: Array<{
      giftId: string
      senderGid: number
      senderName: string
      confirmDeadlineAt: number
      grantGroupIds: number[]
      state: number
    }>
    pendingGiftsCount?: number
    tiers: Array<{
      tierId: number
      groupId?: number
      reached: boolean
      claimable: boolean
      canClaimFree: boolean
      canClaimPaid: boolean
      freeClaimed: boolean
      paidClaimed: boolean
      freeRewards: RestaurantItemBrief[]
      paidRewards: RestaurantItemBrief[]
    }>
  }
  reunion: {
    found: boolean
    open: boolean
    activityId?: number
    name: string
    validInvites?: number
    myInviteeType?: number
    canClaimSelf: boolean
    claimableCount: number
    claimableTierIds: number[]
    tiers: Array<{
      tierId: number
      requiredInvites: number
      progress: number
      status: number
      claimable: boolean
      claimed: boolean
      rewards: RestaurantItemBrief[]
    }>
  }
  newbieRedpack?: {
    found: boolean
    open: boolean
    activityId?: number
    name: string
    claimableCount: number
    claimableTaskIds: number[]
    tasks: Array<{
      taskId: number
      progress: number
      target: number
      status: number
      claimable: boolean
      claimed: boolean
      desc: string
      rewards: RestaurantItemBrief[]
    }>
  }
  totalClaimableCount: number
}

export interface RestaurantTasksDetailData {
  total: number
  claimableCount: number
  taskClaimableCount: number
  activeClaimableCount: number
  growthTasks: RestaurantTaskView[]
  dailyTasks: RestaurantTaskView[]
  otherTasks: RestaurantTaskView[]
  actives: Array<{
    type: number
    typeLabel: string
    progress: number
    claimablePointIds: number[]
    rewards: Array<{
      pointId: number
      needProgress: number
      status: number
      claimable: boolean
      claimed: boolean
      items: RestaurantItemBrief[]
    }>
  }>
}

export interface RestaurantBagData {
  tabs: Array<{ tabId: number, tabName: string, itemCount: number, hasRedDot: boolean }>
  physicalItems: Array<{
    id: number
    uid: number
    count: number
    name: string
    image: string
    isNew: boolean
    isLocked: boolean
    canUse: boolean
    canSell: boolean
    isTakeout: boolean
    desc: string
  }>
  virtualItems: Array<{
    id: number
    count: number
    name: string
    image: string
  }>
  currGridNum: number
  maxGridNum: number
}

export interface RestaurantRecipesData {
  cuisineId: number
  cuisineName: string
  cuisineChangesUsed: number
  availableCuisines: Array<{ id: number, name: string }>
  summary: { total: number, mastered: number, researchable: number, researching: number, locked: number }
  recipes: Array<{
    dishId: number
    dishName?: string
    dishType?: string
    cuisineId?: number
    cond?: string
    unlockLevel?: number
    researchCost?: string
    hintCost?: string
    ingredientCount?: number
    candidateIngredients?: Array<{ id: number, name: string }>
    state: number
    stateLabel: string
    proficiency: number
    research: { remainingMs: number, endAtMs: number, popupUnshown: boolean } | null
    trial: {
      failCount: number
      canReveal: boolean
      ingredientIds: number[]
      ingredients?: Array<{ id: number, name: string }>
    } | null
  }>
  dishSlots: { main: RestaurantDishSlotView[], side: RestaurantDishSlotView[] }
}

export interface RestaurantStaffBuff {
  cfgId: number
  type: number
  typeLabel: string
  attrType?: string
  name: string
  desc?: string
  grade?: number
  effectValue: number
  scopeRole?: number
  scopeRoleLabel?: string
}

export interface RestaurantStaffData {
  maxStaffs: number
  quotas: Array<{ job: number, jobLabel: string, count: number, max: number }>
  staffs: Array<{
    staffId: number
    employmentId: number
    gid: number
    name: string
    source?: number
    job: number
    jobLabel: string
    canChangeJob: boolean
    endAtMs: number
    buffs?: RestaurantStaffBuff[]
  }>
  activeBuffs?: RestaurantStaffBuff[]
  todayBuffs?: RestaurantStaffBuff[]
  activeEmployments: Array<{
    employmentId: number
    employerName: string
    shopName: string
    jobLabel: string
    expectWage: number
    workSec: number
    buffs?: RestaurantStaffBuff[]
  }>
  historyEmployments: Array<{
    employmentId: number
    shopName: string
    jobLabel: string
    status: number
    settledWage: number
  }>
  unclaimedWageIds: number[]
  unclaimedRewardIds: number[]
  candidates: Array<{
    gid: number
    name: string
    source: number
    cfgId: number
    state: number
    shopName: string
    shopLevel: number
    buffs?: RestaurantStaffBuff[]
    hireCosts: Array<{ tierId: number, tierName?: string, wage: number, hireSec: number }>
  }>
}

export interface RestaurantBuildData {
  score: {
    totalScore: number
    furnitureScore: number
    expansionScore: number
    skinScore: number
    decorLevel: number
    nextDecorLevelScore: number
    buffs: Array<{ type: number, typeLabel: string, effectValue: number }>
  }
  expansion: { x: number, y: number, count: number }
  activeLayoutId: number
  layouts: Array<{ layoutId: number, name: string, active: boolean, hasSavedLayout: boolean }>
  layoutProducts: Array<{ layoutId: number, unlocked: boolean, buyCosts: RestaurantItemBrief[] }>
  placedFurnitures: RestaurantPlacedFurnitureView[]
  inventoryFurnitures: Array<{ instanceId: number, itemId: number, name: string, level: number }>
  furnitureGoods?: Array<{
    goodsId: number
    itemId: number
    kind: string
    name: string
    itemCount: number
    price: number
    originalPrice: number
    boughtNum: number
    limitCount: number
    unlocked: boolean
    owned: boolean
    soldOut: boolean
    canBuy: boolean
  }>
  skinGoods?: Array<{
    goodsId: number
    itemId: number
    kind: string
    name: string
    itemCount: number
    price: number
    originalPrice: number
    boughtNum: number
    limitCount: number
    unlocked: boolean
    owned: boolean
    soldOut: boolean
    canBuy: boolean
  }>
  skinCount: number
  levelRewards: Array<{ level: number, requiredScore: number, reached: boolean, buffs: Array<{ typeLabel: string, effectValue: number }> }>
}

export interface RestaurantStudyData {
  dispatches: Array<{
    dispatchId: number
    state: number
    stateLabel: string
    hostGid: number
    hostName?: string
    hostType: number
    dishId: number
    dishName: string
    learnedSec: number
    planStudySec: number
    expectedProficiency: number
    pendingProficiency: number
    gainedProficiency: number
    protectionEndAtMs?: number
    recallReadyAtMs?: number
    tuition: RestaurantItemBrief | null
    canRecall: boolean
    canPayTuition: boolean
  }>
  hostLearners: Array<{
    dispatchId: number
    learnerGid: number
    name: string
    dishId: number
    dishName: string
    learnedSec: number
    planStudySec: number
    inProtection: boolean
    canEvict: boolean
    canExpose: boolean
    payableTuition: RestaurantItemBrief | null
  }>
  studyFriends: Array<{
    gid: number
    hostType?: number
    isNpc?: boolean
    name: string
    restaurantName?: string
    restaurantLevel: number
    canStudy: boolean
    receptionFree: number
    canMooch: boolean
    canCleanTrash: boolean
  }>
  dailyTuitionEarned?: RestaurantItemBrief
  dailyTuitionCap?: RestaurantItemBrief
}

export interface RestaurantMallGood {
  goodsId: number
  slotType: number
  slotLabel: string
  name: string
  isFree: boolean
  isAd: boolean
  price: RestaurantItemBrief | null
  rewards: RestaurantItemBrief[]
  boughtCount: number
  limitCount: number
  soldOut: boolean
  canBuy: boolean
}

export interface RestaurantMallData {
  giftGoods: RestaurantMallGood[]
  limitedGoods: RestaurantMallGood[]
}

export type RestaurantSubSection = 'activities' | 'tasks' | 'bag' | 'recipes' | 'staff' | 'build' | 'study' | 'mall'

export const useRestaurantStore = defineStore('restaurant', () => {
  const data = ref<RestaurantPanelData | null>(null)
  const activities = ref<RestaurantActivitiesData | null>(null)
  const tasksDetail = ref<RestaurantTasksDetailData | null>(null)
  const bag = ref<RestaurantBagData | null>(null)
  const recipes = ref<RestaurantRecipesData | null>(null)
  const staff = ref<RestaurantStaffData | null>(null)
  const build = ref<RestaurantBuildData | null>(null)
  const study = ref<RestaurantStudyData | null>(null)
  const mall = ref<RestaurantMallData | null>(null)

  const loading = ref(false)
  const subLoading = ref(false)
  const operating = ref(false)
  const error = ref('')

  async function fetchRestaurant(accountId: string) {
    if (!accountId)
      return null
    loading.value = true
    error.value = ''
    try {
      const res = await api.get('/api/restaurant', {
        headers: { 'x-account-id': accountId },
      })
      if (res.data?.ok) {
        data.value = res.data.data || null
        return data.value
      }
      error.value = res.data?.error || '读取餐厅状态失败'
      return null
    }
    catch (err: any) {
      error.value = err?.response?.data?.error || err?.message || '读取餐厅状态失败'
      return null
    }
    finally {
      loading.value = false
    }
  }

  async function fetchSubPanel(accountId: string, section: RestaurantSubSection, params: Record<string, any> = {}) {
    if (!accountId)
      return null
    subLoading.value = true
    error.value = ''
    try {
      const res = await api.get(`/api/restaurant/${section}`, {
        headers: { 'x-account-id': accountId },
        params,
      })
      if (!res.data?.ok) {
        error.value = res.data?.error || '读取餐厅子模块失败'
        return null
      }
      const payload = res.data.data || null
      if (section === 'activities')
        activities.value = payload
      else if (section === 'tasks')
        tasksDetail.value = payload
      else if (section === 'bag')
        bag.value = payload
      else if (section === 'recipes')
        recipes.value = payload
      else if (section === 'staff')
        staff.value = payload
      else if (section === 'build')
        build.value = payload
      else if (section === 'study')
        study.value = payload
      else if (section === 'mall')
        mall.value = payload
      return payload
    }
    catch (err: any) {
      error.value = err?.response?.data?.error || err?.message || '读取餐厅子模块失败'
      return null
    }
    finally {
      subLoading.value = false
    }
  }

  async function operate(accountId: string, op: string = 'all') {
    if (!accountId)
      return null
    operating.value = true
    error.value = ''
    try {
      const res = await api.post('/api/restaurant/operate', { op }, {
        headers: { 'x-account-id': accountId },
      })
      if (res.data?.ok) {
        await fetchRestaurant(accountId)
        return res.data.data
      }
      error.value = res.data?.error || '餐厅操作失败'
      return null
    }
    catch (err: any) {
      error.value = err?.response?.data?.error || err?.message || '餐厅操作失败'
      return null
    }
    finally {
      operating.value = false
    }
  }

  async function runSubAction(
    accountId: string,
    section: RestaurantSubSection,
    endpointPath: string,
    body: Record<string, any> = {},
    refreshParams: Record<string, any> = {},
  ) {
    if (!accountId)
      return null
    operating.value = true
    error.value = ''
    try {
      const res = await api.post(endpointPath, body, {
        headers: { 'x-account-id': accountId },
      })
      if (res.data?.ok) {
        await fetchSubPanel(accountId, section, refreshParams)
        return res.data.data
      }
      error.value = res.data?.error || '餐厅操作失败'
      return null
    }
    catch (err: any) {
      error.value = err?.response?.data?.error || err?.message || '餐厅操作失败'
      return null
    }
    finally {
      operating.value = false
    }
  }

  async function callPost(accountId: string, endpointPath: string, body: Record<string, any> = {}) {
    if (!accountId)
      return null
    operating.value = true
    error.value = ''
    try {
      const res = await api.post(endpointPath, body, {
        headers: { 'x-account-id': accountId },
      })
      if (res.data?.ok)
        return res.data.data
      error.value = res.data?.error || '餐厅操作失败'
      return null
    }
    catch (err: any) {
      error.value = err?.response?.data?.error || err?.message || '餐厅操作失败'
      return null
    }
    finally {
      operating.value = false
    }
  }

  function clearRestaurantData() {
    data.value = null
    activities.value = null
    tasksDetail.value = null
    bag.value = null
    recipes.value = null
    staff.value = null
    build.value = null
    study.value = null
    mall.value = null
    error.value = ''
  }

  return {
    data,
    activities,
    tasksDetail,
    bag,
    recipes,
    staff,
    build,
    study,
    mall,
    loading,
    subLoading,
    operating,
    error,
    fetchRestaurant,
    fetchSubPanel,
    operate,
    runSubAction,
    callPost,
    clearRestaurantData,
  }
})
