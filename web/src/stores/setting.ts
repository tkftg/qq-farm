import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '@/api'
import { useAccountStore } from '@/stores/account'

export interface AutomationConfig {
  farm?: boolean
  harvest?: boolean
  plant?: boolean
  farm_push?: boolean
  land_upgrade?: boolean
  friend?: boolean
  task?: boolean
  sell?: boolean
  fertilizer_gift?: boolean
  fertilizer_buy_organic?: boolean
  fertilizer_buy_normal?: boolean
  mystery_shop_auto_buy?: boolean
  mystery_shop_allow_gold?: boolean
  mystery_shop_allow_coupon?: boolean
  mystery_shop_allow_gold_bean?: boolean
  rare_shop_auto_buy?: boolean
  rare_shop_allow_gold?: boolean
  rare_shop_allow_diamond?: boolean
  close_friend_auto_claim_reward?: boolean
  close_friend_auto_accept_apply?: boolean
  close_friend_auto_help_plant?: boolean
  close_friend_auto_help_harvest?: boolean
  achieve_auto_claim?: boolean
  solar_terms_v2_auto_claim?: boolean
  weather_auto_collect?: boolean
  order_auto_submit?: boolean
  ranch_decor_auto_claim?: boolean
  clean_social_items_auto?: boolean
  weak_guide_auto_claim?: boolean
  fertilizer?: string
  fertilizer_multi_season?: boolean
  fertilizer_land_types?: string[]
  fertilizer_smart_seconds?: number
  friend_steal?: boolean
  friend_help?: boolean
  friend_bad?: boolean
  friend_golden_bug?: boolean
  friend_help_exp_limit?: boolean
  golden_bug_clear?: boolean
  skip_own_weed_bug?: boolean
  // 牧场（MC）
  pasture?: boolean
  pasture_harvest?: boolean
  pasture_produce?: boolean
  pasture_clean?: boolean
  pasture_stroke?: boolean
  pasture_refill?: boolean
  pasture_grass?: boolean
  pasture_sell_produce?: boolean
  pasture_buy_animal?: boolean
  pasture_steal?: boolean
  pasture_task?: boolean
  pasture_lab_free?: boolean
  pasture_market_poop?: boolean
  pasture_market_pinecone?: boolean
  pasture_upgrade?: boolean
  pasture_fill_cans?: boolean
  pasture_feed_normal?: boolean
  pasture_feed_organic?: boolean
  pasture_illustrated?: boolean
  pasture_share?: boolean
  pasture_daily_benefit?: boolean
  pasture_friend_mosquito?: boolean
  pasture_friend_clean?: boolean
  // 餐厅（RST）
  restaurant?: boolean
  restaurant_orders?: boolean
  restaurant_clean?: boolean
  restaurant_wage?: boolean
  restaurant_daily_benefit?: boolean
  restaurant_share?: boolean
  restaurant_task?: boolean
  restaurant_trust_check?: boolean
  restaurant_study_recall?: boolean
  restaurant_restock?: boolean
  restaurant_research?: boolean
  restaurant_auto_decor?: boolean
  restaurant_evict_learner?: boolean
  restaurant_friend_clean?: boolean
  restaurant_friend_mooch?: boolean
  restaurant_study_dispatch?: boolean
  restaurant_activity_signin?: boolean
  restaurant_activity_boom_plan?: boolean
  restaurant_activity_reunion?: boolean
  // 限时活动：以薯换福
  maple_market_auto_claim_seed?: boolean
  maple_market_auto_share_boost?: boolean
  // 限时活动：川蜀纪行
  travel_battle_pass_auto_claim?: boolean
  // 限时活动：琼酿换万金
  plum_wine_auto_claim_seed?: boolean
  // 限时活动：雪乡围炉
  snow_village_auto_claim_milestones?: boolean
  snow_village_auto_wish?: boolean
  snow_village_prefer_rare?: boolean
  snow_village_auto_ticket?: boolean
  // 常驻：宠物旅行
  pet_travel?: boolean
  pet_travel_auto_settle?: boolean
  pet_travel_auto_letter?: boolean
  pet_travel_auto_depart?: boolean
  pet_travel_auto_buy_food?: boolean
  pet_travel_auto_toy?: boolean
  pet_travel_auto_accept_invite?: boolean
  pet_travel_auto_send_invite?: boolean
}

export interface IntervalsConfig {
  farm?: number
  friend?: number
  farmMin?: number
  farmMax?: number
  friendMin?: number
  friendMax?: number
  helpMin?: number
  helpMax?: number
  stealMin?: number
  stealMax?: number
  pastureMin?: number
  pastureMax?: number
}

export interface FriendQuietHoursConfig {
  enabled?: boolean
  start?: string
  end?: string
  minSleepMinutes?: number
  maxSleepMinutes?: number
  wakeBeforeMinutes?: number
  watchlistWakeBeforeMinutes?: number
  pauseUntil?: string
  idleProtectionEnabled?: boolean
}

export interface KickoutReloginConfig {
  delayMinutes?: number
  validUntil?: string
}

export interface OfflineConfig {
  channel: string
  reloginUrlMode: string
  endpoint: string
  token: string
  title: string
  msg: string
  offlineDeleteSec: number
  smtpHost: string
  smtpPort: number
  smtpUser: string
  smtpPass: string
  senderName: string
  recipientEmail: string
  emailContent: string
}

export interface OfflineConfigSavePayload extends OfflineConfig {
  confirmed?: boolean
  confirmText?: string
}

export interface UIConfig {
  theme?: string
}

export interface AutoCodeRefreshConfig {
  enabled: boolean
  intervalMinutes: number
}

export interface RestaurantDecorConfig {
  templateId: number
  maxCoinSpend: number
  reserveCoin: number
  buySkins: boolean
  buyFurnitures: boolean
}

export interface RestaurantRestockConfig {
  intervalMinutes: number
  windowEnabled: boolean
  windowStart: string
  windowEnd: string
  minStockThreshold: number
  mainRestockAmount: number
  sideRestockAmount: number
  autoFillEmptySlots: boolean
  mainSlotLimit: number
  sideSlotLimit: number
}

export interface SettingsState {
  plantingStrategy: string
  preferredSeedId: number
  pastureBuyStrategy?: string
  pasturePreferredAnimal?: number
  pastureGrassThreshold?: number
  pastureStealWhitelist?: number[]
  petTravelDogStrategy?: string
  petTravelPreferredDog?: number
  petTravelFoodStrategy?: string
  petTravelPreferredFood?: number
  petTravelPreferredFoodLevel?: number
  petTravelAcceptInviteGids?: number[]
  petTravelSendInviteGids?: number[]
  closeFriendHelpPlantSeedId?: number
  prioritize2x2Crops: boolean
  bagSeedPriority: number[]
  bagSeedKnownIds: number[]
  bagSeedFallbackStrategy: string
  autoAcceptFriendMinLevel: number
  intervals: IntervalsConfig
  friendQuietHours: FriendQuietHoursConfig
  kickoutRelogin: KickoutReloginConfig
  automation: AutomationConfig
  autoCodeRefresh: AutoCodeRefreshConfig
  restaurantDecorConfig?: RestaurantDecorConfig
  restaurantRestockConfig?: RestaurantRestockConfig
  ui: UIConfig
  offlineReminder: OfflineConfig
  stealDelaySeconds: number
  stealDelayMaxSeconds?: number
  plantOrderRandom: boolean
  plantDelaySeconds: number
  fertilizerBuyOrganicCount: number
  fertilizerBuyOrganicThresholdHours: number
  fertilizerBuyNormalCount: number
  fertilizerBuyNormalThresholdHours: number
  fertilizerBuyCheckIntervalMinutes: number
  goldenBugKeepCount: number
  goldenBugRoundLimit: number
}

function createDefaultOfflineReminder(): OfflineConfig {
  return {
    channel: 'smtp',
    reloginUrlMode: 'none',
    endpoint: '',
    token: '',
    title: '账号下线提醒',
    msg: '账号下线',
    offlineDeleteSec: 0,
    smtpHost: '',
    smtpPort: 465,
    smtpUser: '',
    smtpPass: '',
    senderName: '',
    recipientEmail: '',
    emailContent: '',
  }
}

function createDefaultAutoCodeRefresh(): AutoCodeRefreshConfig {
  return {
    enabled: false,
    intervalMinutes: 60,
  }
}

function createDefaultRestaurantDecorConfig(): RestaurantDecorConfig {
  return {
    templateId: 2,
    maxCoinSpend: 0,
    reserveCoin: 0,
    buySkins: true,
    buyFurnitures: true,
  }
}

function createDefaultRestaurantRestockConfig(): RestaurantRestockConfig {
  return {
    intervalMinutes: 0,
    windowEnabled: false,
    windowStart: '08:00',
    windowEnd: '23:00',
    minStockThreshold: 0,
    mainRestockAmount: 0,
    sideRestockAmount: 0,
    autoFillEmptySlots: false,
    mainSlotLimit: 1,
    sideSlotLimit: 1,
  }
}

function createDefaultKickoutRelogin(): KickoutReloginConfig {
  return {
    delayMinutes: 0,
    validUntil: '',
  }
}

function normalizeOfflineReminder(input: Partial<OfflineConfig> | null | undefined): OfflineConfig {
  return {
    ...createDefaultOfflineReminder(),
    ...(input || {}),
  }
}

export const useSettingStore = defineStore('setting', () => {
  const settings = ref<SettingsState>({
    plantingStrategy: 'max_exp',
    preferredSeedId: 0,
    pastureBuyStrategy: 'cheapest',
    pasturePreferredAnimal: 0,
    pastureGrassThreshold: 30,
    pastureStealWhitelist: [],
    petTravelDogStrategy: 'fastest',
    petTravelPreferredDog: 0,
    petTravelFoodStrategy: 'highest_gold',
    petTravelPreferredFood: 0,
    petTravelPreferredFoodLevel: 0,
    petTravelAcceptInviteGids: [],
    petTravelSendInviteGids: [],
    prioritize2x2Crops: false,
    bagSeedPriority: [],
    bagSeedKnownIds: [],
    bagSeedFallbackStrategy: 'level',
    autoAcceptFriendMinLevel: 0,
    intervals: {},
    friendQuietHours: { enabled: false, start: '23:00', end: '07:00', minSleepMinutes: 1, maxSleepMinutes: 120, wakeBeforeMinutes: 66, watchlistWakeBeforeMinutes: 122, pauseUntil: '', idleProtectionEnabled: false },
    kickoutRelogin: createDefaultKickoutRelogin(),
    automation: {},
    autoCodeRefresh: createDefaultAutoCodeRefresh(),
    restaurantDecorConfig: createDefaultRestaurantDecorConfig(),
    restaurantRestockConfig: createDefaultRestaurantRestockConfig(),
    ui: {},
    offlineReminder: createDefaultOfflineReminder(),
    stealDelaySeconds: 0,
    stealDelayMaxSeconds: 0,
    plantOrderRandom: false,
    plantDelaySeconds: 0,
    fertilizerBuyOrganicCount: 10,
    fertilizerBuyOrganicThresholdHours: 10,
    fertilizerBuyNormalCount: 10,
    fertilizerBuyNormalThresholdHours: 10,
    fertilizerBuyCheckIntervalMinutes: 30,
    goldenBugKeepCount: 0,
    goldenBugRoundLimit: 24,
  })
  const loading = ref(false)
  let fetchRequestId = 0

  function isCurrentAccount(accountId: string) {
    const accountStore = useAccountStore()
    const currentId = String((accountStore.currentAccountId as { value?: string })?.value ?? accountStore.currentAccountId ?? '')
    return currentId === String(accountId)
  }

  function clearSettingsState() {
    settings.value = {
      plantingStrategy: 'max_exp',
      preferredSeedId: 0,
      pasturePreferredAnimal: 0,
      pastureGrassThreshold: 30,
      pastureStealWhitelist: [],
      petTravelDogStrategy: 'fastest',
      petTravelPreferredDog: 0,
      petTravelFoodStrategy: 'highest_gold',
      petTravelPreferredFood: 0,
      petTravelPreferredFoodLevel: 0,
      petTravelAcceptInviteGids: [],
      petTravelSendInviteGids: [],
      prioritize2x2Crops: false,
      bagSeedPriority: [],
      bagSeedKnownIds: [],
      bagSeedFallbackStrategy: 'level',
      autoAcceptFriendMinLevel: 0,
      intervals: {},
      friendQuietHours: { enabled: false, start: '23:00', end: '07:00', minSleepMinutes: 1, maxSleepMinutes: 120, wakeBeforeMinutes: 66, watchlistWakeBeforeMinutes: 122, pauseUntil: '', idleProtectionEnabled: false },
      kickoutRelogin: createDefaultKickoutRelogin(),
      automation: {},
      autoCodeRefresh: createDefaultAutoCodeRefresh(),
      ui: {},
      offlineReminder: createDefaultOfflineReminder(),
      stealDelaySeconds: 0,
      stealDelayMaxSeconds: 0,
      plantOrderRandom: false,
      plantDelaySeconds: 0,
      fertilizerBuyOrganicCount: 10,
      fertilizerBuyOrganicThresholdHours: 10,
      fertilizerBuyNormalCount: 10,
      fertilizerBuyNormalThresholdHours: 10,
      fertilizerBuyCheckIntervalMinutes: 30,
      goldenBugKeepCount: 0,
      goldenBugRoundLimit: 24,
    }
    loading.value = false
  }

  async function fetchSettings(accountId: string) {
    if (!accountId)
      return
    const requestedId = String(accountId)
    const requestId = ++fetchRequestId
    loading.value = true
    try {
      const { data } = await api.get('/api/settings', {
        headers: { 'x-account-id': accountId },
      })
      if (requestId !== fetchRequestId || !isCurrentAccount(requestedId))
        return
      if (data && data.ok && data.data) {
        const d = data.data
        settings.value.plantingStrategy = d.plantingStrategy || d.strategy || 'max_exp'
        settings.value.preferredSeedId = d.preferredSeedId || d.preferredSeed || 0
        settings.value.prioritize2x2Crops = d.prioritize2x2Crops === true
        settings.value.intervals = d.intervals || {}
        settings.value.friendQuietHours = {
          enabled: false,
          start: '23:00',
          end: '07:00',
          minSleepMinutes: 1,
          maxSleepMinutes: 120,
          wakeBeforeMinutes: 66,
          watchlistWakeBeforeMinutes: 122,
          pauseUntil: '',
          idleProtectionEnabled: false,
          ...(d.friendQuietHours || {}),
        }
        settings.value.kickoutRelogin = {
          ...createDefaultKickoutRelogin(),
          ...(d.kickoutRelogin || {}),
        }
        settings.value.automation = d.automation || {}
        settings.value.autoCodeRefresh = {
          ...createDefaultAutoCodeRefresh(),
          ...(d.autoCodeRefresh || {}),
        }
        settings.value.ui = d.ui || {}
        settings.value.autoAcceptFriendMinLevel = d.autoAcceptFriendMinLevel ?? 0
        settings.value.offlineReminder = normalizeOfflineReminder(d.offlineReminder)
        settings.value.stealDelaySeconds = d.stealDelaySeconds ?? 0
        settings.value.stealDelayMaxSeconds = d.stealDelayMaxSeconds ?? 0
        settings.value.plantOrderRandom = d.plantOrderRandom ?? false
        settings.value.plantDelaySeconds = d.plantDelaySeconds ?? 0
        settings.value.fertilizerBuyOrganicCount = d.fertilizerBuyOrganicCount ?? 10
        settings.value.fertilizerBuyOrganicThresholdHours = d.fertilizerBuyOrganicThresholdHours ?? 10
        settings.value.fertilizerBuyNormalCount = d.fertilizerBuyNormalCount ?? 10
        settings.value.fertilizerBuyNormalThresholdHours = d.fertilizerBuyNormalThresholdHours ?? 10
        settings.value.fertilizerBuyCheckIntervalMinutes = d.fertilizerBuyCheckIntervalMinutes ?? 30
        settings.value.goldenBugKeepCount = d.goldenBugKeepCount ?? 0
        settings.value.goldenBugRoundLimit = d.goldenBugRoundLimit ?? 24
        settings.value.bagSeedPriority = d.bagSeedPriority ?? []
        settings.value.bagSeedKnownIds = d.bagSeedKnownIds ?? []
        settings.value.bagSeedFallbackStrategy = d.bagSeedFallbackStrategy ?? 'level'
        settings.value.petTravelDogStrategy = d.petTravelDogStrategy || 'fastest'
        settings.value.petTravelPreferredDog = d.petTravelPreferredDog ?? 0
        settings.value.petTravelFoodStrategy = d.petTravelFoodStrategy || 'highest_gold'
        settings.value.petTravelPreferredFood = d.petTravelPreferredFood ?? 0
        settings.value.petTravelPreferredFoodLevel = d.petTravelPreferredFoodLevel ?? 0
        settings.value.petTravelAcceptInviteGids = Array.isArray(d.petTravelAcceptInviteGids) ? d.petTravelAcceptInviteGids : []
        settings.value.petTravelSendInviteGids = Array.isArray(d.petTravelSendInviteGids) ? d.petTravelSendInviteGids : []
        settings.value.closeFriendHelpPlantSeedId = d.closeFriendHelpPlantSeedId ?? 0
        settings.value.restaurantDecorConfig = {
          ...createDefaultRestaurantDecorConfig(),
          ...(d.restaurantDecorConfig || {}),
        }
        settings.value.restaurantRestockConfig = {
          ...createDefaultRestaurantRestockConfig(),
          ...(d.restaurantRestockConfig || {}),
        }
      }
    }
    finally {
      if (requestId === fetchRequestId)
        loading.value = false
    }
  }

  async function saveSettings(accountId: string, newSettings: any) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    loading.value = true
    try {
      const settingsPayload = {
        plantingStrategy: newSettings.plantingStrategy,
        preferredSeedId: newSettings.preferredSeedId,
        prioritize2x2Crops: newSettings.prioritize2x2Crops === true,
        bagSeedPriority: newSettings.bagSeedPriority ?? [],
        bagSeedKnownIds: newSettings.bagSeedKnownIds ?? [],
        bagSeedFallbackStrategy: newSettings.bagSeedFallbackStrategy ?? 'level',
        autoAcceptFriendMinLevel: newSettings.autoAcceptFriendMinLevel ?? 0,
        autoCodeRefresh: newSettings.autoCodeRefresh,
        ...(newSettings.restaurantDecorConfig ? { restaurantDecorConfig: newSettings.restaurantDecorConfig } : {}),
        ...(newSettings.restaurantRestockConfig ? { restaurantRestockConfig: newSettings.restaurantRestockConfig } : {}),
        intervals: newSettings.intervals,
        friendQuietHours: newSettings.friendQuietHours,
        kickoutRelogin: newSettings.kickoutRelogin,
        ...(newSettings.stealDelaySeconds !== undefined && newSettings.stealDelaySeconds !== null
          ? { stealDelaySeconds: newSettings.stealDelaySeconds }
          : {}),
        ...(newSettings.stealDelayMaxSeconds !== undefined && newSettings.stealDelayMaxSeconds !== null
          ? { stealDelayMaxSeconds: newSettings.stealDelayMaxSeconds }
          : {}),
        plantOrderRandom: newSettings.plantOrderRandom ?? false,
        plantDelaySeconds: newSettings.plantDelaySeconds ?? 0,
        fertilizerBuyOrganicCount: newSettings.fertilizerBuyOrganicCount ?? 10,
        fertilizerBuyOrganicThresholdHours: newSettings.fertilizerBuyOrganicThresholdHours ?? 10,
        fertilizerBuyNormalCount: newSettings.fertilizerBuyNormalCount ?? 10,
        fertilizerBuyNormalThresholdHours: newSettings.fertilizerBuyNormalThresholdHours ?? 10,
        fertilizerBuyCheckIntervalMinutes: newSettings.fertilizerBuyCheckIntervalMinutes ?? 30,
        goldenBugKeepCount: newSettings.goldenBugKeepCount ?? 0,
        goldenBugRoundLimit: newSettings.goldenBugRoundLimit ?? 24,
        petTravelDogStrategy: newSettings.petTravelDogStrategy,
        petTravelPreferredDog: newSettings.petTravelPreferredDog,
        petTravelFoodStrategy: newSettings.petTravelFoodStrategy,
        petTravelPreferredFood: newSettings.petTravelPreferredFood,
        petTravelPreferredFoodLevel: newSettings.petTravelPreferredFoodLevel ?? 0,
        ...(Array.isArray(newSettings.petTravelAcceptInviteGids)
          ? { petTravelAcceptInviteGids: newSettings.petTravelAcceptInviteGids }
          : {}),
        ...(Array.isArray(newSettings.petTravelSendInviteGids)
          ? { petTravelSendInviteGids: newSettings.petTravelSendInviteGids }
          : {}),
        closeFriendHelpPlantSeedId: newSettings.closeFriendHelpPlantSeedId ?? 0,
      }

      await api.post('/api/settings/save', settingsPayload, {
        headers: { 'x-account-id': accountId },
      })

      if (newSettings.automation) {
        await api.post('/api/automation', newSettings.automation, {
          headers: { 'x-account-id': accountId },
        })
      }

      await fetchSettings(accountId)
      return { ok: true }
    }
    finally {
      loading.value = false
    }
  }

  async function saveOfflineConfig(config: OfflineConfigSavePayload) {
    loading.value = true
    try {
      const { data } = await api.post('/api/settings/offline-reminder', config)
      if (data && data.ok) {
        settings.value.offlineReminder = normalizeOfflineReminder(config)
        return { ok: true }
      }
      return { ok: false, error: '保存失败' }
    }
    finally {
      loading.value = false
    }
  }

  async function saveAutoCodeRefresh(accountId: string, config: AutoCodeRefreshConfig) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    loading.value = true
    try {
      const { data } = await api.post('/api/settings/auto-code-refresh', config, {
        headers: { 'x-account-id': accountId },
      })
      if (data && data.ok) {
        settings.value.autoCodeRefresh = {
          ...createDefaultAutoCodeRefresh(),
          ...(data.data?.autoCodeRefresh || config),
        }
        return { ok: true }
      }
      return { ok: false, error: data?.error || '保存失败' }
    }
    catch (e: any) {
      return { ok: false, error: e.response?.data?.error || e.message }
    }
    finally {
      loading.value = false
    }
  }

  async function runAutoCodeRefresh(accountId: string) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    try {
      const { data } = await api.post('/api/settings/auto-code-refresh/run', {}, {
        headers: { 'x-account-id': accountId },
      })
      if (data && data.ok)
        return { ok: true }
      return { ok: false, error: data?.error || '刷新失败' }
    }
    catch (e: any) {
      return { ok: false, error: e.response?.data?.error || e.message }
    }
  }

  async function updateAutomation(accountId: string, patch: Partial<AutomationConfig>) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    try {
      const { data } = await api.post('/api/automation', patch, {
        headers: { 'x-account-id': accountId },
      })
      if (data && data.ok) {
        const nextAuto = data.data && typeof data.data === 'object'
          ? { ...settings.value.automation, ...data.data }
          : { ...settings.value.automation, ...patch }
        if (isCurrentAccount(accountId))
          settings.value.automation = nextAuto
        return { ok: true, data: nextAuto }
      }
      return { ok: false, error: data?.error || '保存失败' }
    }
    catch (e: any) {
      return { ok: false, error: e.response?.data?.error || e.message || '保存失败' }
    }
  }

  return {
    settings,
    loading,
    clearSettingsState,
    fetchSettings,
    saveSettings,
    saveOfflineConfig,
    saveAutoCodeRefresh,
    runAutoCodeRefresh,
    updateAutomation,
  }
})
