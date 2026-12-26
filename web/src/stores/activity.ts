import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '@/api'

// 本文件在保留历史活动类型导出的同时，维护当前活动「以薯换福（MapleMarket）」状态管理。

export interface ActivityExchangeShopItem {
  id: number
  sort: number
  status: number
  owned: boolean
  isRepeatable?: boolean
  exchangeLimit?: number
  ownedBlocksExchange?: boolean
  statusLabel: string
  name: string
  itemId: number
  itemCount: number
  itemName: string
  image?: string
  itemType: number
  itemTypeLabel: string
  isDecoration: boolean
  currencyId: number
  currencyName: string
  price: number
  desc: string
  extra: string
}

export interface WeatherActivityItem {
  itemId: number
  itemCount: number
  itemName: string
  image?: string
}

export interface WeatherSubActivity {
  id: number
  parentId: number
  type: number
  title: string
  startTime: number
  endTime: number
  sort: number
  visible: boolean
  enabled: boolean
  status: number
  statusLabel: string
  feature: 'exchangeShop' | 'draw' | 'opaque'
  protobufField: number
  protobufState: 'declared_read_only' | 'opaque_read_only'
  protocolObserved: boolean
  available: boolean
}

export interface WeatherGameplayGuide {
  key: 'mutation' | 'collect' | 'summon' | 'research' | 'prank'
  title: string
  icon: 'rain' | 'collect' | 'summon' | 'research' | 'prank'
  evidence: string
  steps: string[]
  source: 'activity_rules'
  operationSupported: boolean
}

export interface WeatherActivityData {
  uid: string
  uidConfirmed: boolean
  clientUiUid: string
  title: string
  activityId: number
  startTime: number
  endTime: number
  visible: boolean
  enabled: boolean
  status: number
  active: boolean
  readOnly: boolean
  inventoryAvailable: boolean
  writeOperationsSupported: boolean
  writeBoundary: string
  rulesTitle: string
  ruleLines: string[]
  gameplayGuides: WeatherGameplayGuide[]
  ruleWarnings: string[]
  items: {
    weatherBottle: WeatherActivityItem
    drawReward: WeatherActivityItem
  }
  exchangeShop: ActivityExchangeShopItem[]
  draw: {
    freeMax: number
    freeUsed: number
    freeRemaining: number
    paidMax: number
    paidUsed: number
    paidRemaining: number
    paidCurrencyId: number
    paidPrice: number
    fallbackPrice: number
    currencyName: string
    rewardPool: Array<WeatherActivityItem & { id: number, rarity: number, probability: string }>
  }
  subActivities: WeatherSubActivity[]
  protocol: {
    declaredReadOnlyFields: number[]
    opaqueReadOnlyFields: number[]
    observedShape: Array<{ path: string, wire: number, count: number, byteLengths: number[] }>
  }
  summary: {
    subActivityCount: number
    enabledCount: number
    exchangeItemCount: number
    rewardPoolCount: number
    gameplayGuideCount: number
  }
}

export interface CharityActivityResource {
  key: 'seed' | 'fruit' | 'loveValue'
  kind: 'seed' | 'fruit' | 'currency'
  name: string
  itemId: number | null
  itemIdSource: 'current_farm_plant_mapping' | ''
  count: number | null
  image: string
  evidence: string
}

export interface CharityGameplayGuide {
  key: 'seed' | 'grow' | 'donate' | 'publicFund'
  title: string
  icon: 'task' | 'grow' | 'heart' | 'fund'
  evidence: string
  steps: string[]
  source: 'activity_rules'
  operationSupported: boolean
}

export interface CharityRewardGroup {
  key: 'daily' | 'personal' | 'global'
  title: string
  condition: string
  evidence: string
  items: Array<{ name: string, count: number }>
  source: 'activity_rules'
  statusAvailable: boolean
  operationSupported: boolean
}

export interface CharityNotice {
  key: 'fundLimit' | 'authorization' | 'automation' | 'settlement'
  title: string
  text: string
  evidence: string
  source: 'activity_rules'
}

export interface CharityActivityData {
  uid: string
  uidConfirmed: boolean
  clientUiUid: string
  clientUiUidConfirmed: boolean
  title: string
  activityId: number
  startTime: number
  endTime: number
  visible: boolean
  enabled: boolean
  status: number
  active: boolean
  participationEnabled: boolean
  readOnly: boolean
  progressAvailable: boolean
  inventoryAvailable: boolean
  imageEvidenceAvailable: boolean
  writeOperationsSupported: boolean
  manualOnly: boolean
  writeBoundary: string
  rulesTitle: string
  ruleLines: string[]
  gameplayGuides: CharityGameplayGuide[]
  rewardGroups: CharityRewardGroup[]
  notices: CharityNotice[]
  resources: CharityActivityResource[]
  subActivities: Array<{
    id: number
    parentId: number
    type: number
    title: string
    startTime: number
    endTime: number
    visible: boolean
    enabled: boolean
    status: number
    statusLabel: string
    clientUiUid: string
    protobufField: number
    protobufState: 'opaque_read_only'
    protocolObserved: boolean
    available: boolean
  }>
  protocol: {
    declaredReadOnlyFields: number[]
    opaqueReadOnlyFields: number[]
    observedShape: Array<{ path: string, wire: number, count: number, byteLengths: number[] }>
  }
  summary: {
    subActivityCount: number
    gameplayGuideCount: number
    rewardGroupCount: number
    noticeCount: number
    resourceCount: number
  }
}

export interface HeluDrawReward {
  itemId: number
  itemCount: number
  count?: number
  itemName: string
  name?: string
  image?: string
}

export interface HeluDrawCost {
  itemId?: number
  itemName?: string
  itemCount?: number
  image?: string
}

export interface HeluDrawResult {
  rewards?: HeluDrawReward[]
  items?: HeluDrawReward[]
  cost?: HeluDrawCost | null
}

export interface HeluSeasonRewardTier {
  level: number
  freeRewards: HeluDrawReward[]
  premiumRewards: HeluDrawReward[]
}

export interface HeluSeasonPassport {
  uid?: string
  title: string
  seasonTitle?: string
  currentLevel: number
  score?: number
  currentProgress?: number
  nextLevelNeed?: number
  maxLevel?: number
  freeClaimedLevel?: number
  premiumClaimedLevel?: number
  claimableLevels: number
  rewardTierCount?: number
  levelRewardTiers?: HeluSeasonRewardTier[]
  rewards?: HeluDrawReward[]
  configText?: string
  startTime?: number
  endTime?: number
  nowTime?: number
  warning?: string
}

export interface HeluSolarTerm {
  id: number
  title: string
  status: number
  statusLabel: string
  claimable: boolean
  claimStatusKnown?: boolean
  claimActive?: boolean
  wineActive?: boolean
  startTime: number
  endTime: number
  rewards: HeluDrawReward[]
}

export interface HeluSolarTerms {
  nowTime?: number
  terms: HeluSolarTerm[]
  claimableCount: number
  currentTerm?: HeluSolarTerm | null
  tipsText?: string
  warning?: string
}

export interface StarRecordItem {
  id: number
  title: string
  category: string
  explain: string
  graph: string
  featured: boolean
  unlocked: boolean
  claimed: boolean
  claimable: boolean
  rewards: HeluDrawReward[]
}

export interface StarGameplayGuide {
  key: 'daily' | 'claim'
  title: string
  icon: 'calendar' | 'claim'
  evidence: string
  steps: string[]
  source: 'activity_rules'
  operationSupported: false
}

export interface StarSubActivity {
  id: number
  parentId: number
  type: number
  feature: 'starRecord' | 'exchangeShop'
  title: string
  protobufField: number
  sort: number
  visible: boolean
  enabled: boolean
  status: number
  statusLabel: string
  available: boolean
  protocolObserved: boolean
}

export interface StarActivityData {
  uid: string
  uidConfirmed?: boolean
  clientUiUid?: string
  title: string
  activityId: number
  startTime?: number
  endTime?: number
  visible?: boolean
  enabled?: boolean
  status?: number
  inActivityWindow?: boolean
  starRecord: {
    status: number
    openedDays: number
    records: StarRecordItem[]
    totalCount: number
    unlockedCount: number
    claimedCount: number
    claimableCount: number
  }
  exchangeShop: ActivityExchangeShopItem[]
  shopReadOnly: boolean
  shopWarning?: string
  starSandCurrencyId: number
  starSandBalance: number
  rulesTitle?: string
  ruleLines?: string[]
  gameplayGuides?: StarGameplayGuide[]
  ruleWarnings?: string[]
  subActivities?: StarSubActivity[]
  protocol?: {
    declaredReadOnlyFields: number[]
  }
  writeOperationsDerivedFromRules?: boolean
  summary?: {
    starCount: number
    exchangeShopCount: number
    gameplayGuideCount: number
  }
  passport?: HeluSeasonPassport | null
  solarTerms?: HeluSolarTerms | null
  qingmei?: QingmeiActivity | null
  warning?: string
}

export type HeluSubActivityKey = 'giftLotus' | 'shop' | 'journey' | 'notes'

export interface QingmeiActivity {
  uid: string
  title: string
  activityId: number
  claimActivityId: number
  claimCommand: number
  wineActivityId?: number
  wineTitle?: string
  winePreviewCommand?: number
  wineBrewCommand?: number
  wineSellCommand?: number
  startTime?: number
  endTime?: number
  status?: number
  claimed: boolean
  claimable: boolean
  reward: HeluDrawReward
  material?: HeluDrawReward
  warning?: string
}

export interface QingmeiBrewResult {
  wineType: number
  cost: number
  price: number
  canDouble: boolean
}

export interface QingmeiSellResult {
  multiple: number
  gold: number
  item?: HeluDrawReward
}

export interface HeluSubActivity {
  key: HeluSubActivityKey
  id: number
  parentId: number
  title: string
  icon: string
  type: number
  sort: number
  status: number
  visible: boolean
  enabled: boolean
  startTime: number
  endTime: number
  payload?: Record<string, unknown> | null
  payloadSummary: Array<{ key: string, value: string }>
  hasDraw: boolean
  hasExchangeShop: boolean
  available: boolean
  source: string
}

export interface HeluActivityData {
  uid: string
  title: string
  activityId: number
  drawActivityId: number
  drawCommand: number
  draw: {
    freeMax: number
    freeUsed: number
    freeRemaining: number
    paidMax: number
    paidUsed: number
    paidRemaining: number
    paidPrice: number
    paidCurrencyId: number
    rewardPool: HeluDrawReward[]
    actions?: {
      one?: { count: number, available: boolean, cost: number, currencyId: number, type: string, label: string }
      batch?: { count: number, available: boolean, cost: number, currencyId: number, type: string, label: string }
    }
    dailyMax: number
    dailyUsed: number
    dailyRemaining: number
  }
  exchangeActivityId: number
  exchangeShop: ActivityExchangeShopItem[]
  subActivities: HeluSubActivity[]
  passport?: HeluSeasonPassport | null
  solarTerms?: HeluSolarTerms | null
  qingmei?: QingmeiActivity | null
  heluBalance: number
  lastDrawResult?: HeluDrawResult | null
  warning?: string
  summary: {
    rewardPoolCount: number
    exchangeShopCount: number
    activityCount: number
    subActivityCount?: number
    dailyUsed: number
    dailyRemaining: number
  }
  raw?: {
    activityCount?: number
    activityTitles?: string[]
    activityIds?: number[]
  }
}

export interface WishOperateState {
  remainingCount: number
  activityDay: number
  pending: null | {
    chooseId: number
    textId: number
    dayId: number
    rewards: Array<{ itemId: number, itemName: string, itemCount: number, image: string }>
  }
}

export interface ShareOperateState {
  scoreItemId: number
  currentScore: number
  dailyReward: number
  firstShareReward: number
  daily: { claimedCount: number, claimLimit: number, rewardClaimed: boolean, firstShareAwarded: boolean }
  milestones: Array<{ id: number, threshold: number, state: number, rewards: Array<{ itemId: number, itemName: string, itemCount: number, image: string }> }>
}

export interface SeasonRuleActivityData {
  activityId: number
  title: string
  startTime: number
  endTime: number
  statusLabel: string
  visible: boolean
  enabled: boolean
  status: number
  uid: string
  uidConfirmed: boolean
  clientUiUid: string
  readOnly: boolean
  writeOperationsSupported: boolean
  gameplayGuides: Array<{
    key: string
    title: string
    steps: string[]
    missingState: string
    actionLabel: string
    evidence: string
    operationSupported: false
    statusAvailable: false
  }>
  operateState?: WishOperateState | ShareOperateState | null
  choices?: Array<{ id: number, name: string }>
  resources?: Array<{
    key: string
    itemId: number | null
    name: string
    itemTypeLabel: string
    desc: string
    inventoryCount: number | null
  }>
  inventoryAvailable?: boolean
  notices: string[]
  ruleSections: Array<{ index: number, line: string }>
  subActivities: Array<{
    id: number
    title: string
    type: number
    parentId: number
    startTime: number
    endTime: number
    statusLabel: string
    clientUiUid: string
    protobufField: number
    protocolObserved: boolean
  }>
  protocol: { declaredReadOnlyFields: number[], opaqueReadOnlyFields: number[] }
  missingEvidence: string[]
}

export interface BearActivityData {
  activityId: number
  title: string
  startTime: number
  endTime: number
  statusLabel: string
  uid: string
  uidConfirmed: boolean
  clientUiUid: string
  inventoryAvailable: boolean
  gameplayGuides: Array<{
    key: string
    title: string
    steps: string[]
    missingState: string
    actionLabel: string
    /** 展示层提示：已在顶部「玩法手动操作」区开放的按钮键名，不代表写操作授权 */
    manualActions: string[]
    sourceId: number
    operationSupported: false
    statusAvailable: false
  }>
  notices: string[]
  conflicts: Array<{ title: string, text: string }>
  resources: Array<{ key: string, name: string, itemId: number | null, purpose: string, count: number | null, image: string }>
  exchangeShop: Array<ActivityExchangeShopItem & { inventoryCount: number | null, operationSupported: false }>
  records: Array<{ id: number, title: string, unlocked: boolean | null, claimed: boolean | null, rewards: WeatherActivityItem[] }>
  recordStateAvailable: boolean
  subActivities: Array<{
    id: number
    title: string
    type: number
    parentId: number
    startTime: number
    endTime: number
    statusLabel: string
    clientUiUid: string
    protobufField: number
    protocolObserved: boolean
  }>
  protocol: { declaredReadOnlyFields: number[], opaqueReadOnlyFields: number[] }
  ruleSections: Array<{ sourceId: number, key: string, title: string, lines: string[] }>
  missingEvidence: string[]
  /** 一键领取资格汇总（服务端 GetGroup 同条回包推导；未知时前端跳过不试写） */
  claimEligibility?: {
    available: boolean
    reason?: string
    stories?: number[]
    dogClaimable?: boolean
    compensationCount?: number
    seedsClaimable?: boolean
  } | null
}

export interface ClaimAllItemResult {
  key: string
  label: string
  status: 'success' | 'failed' | 'skipped'
  detail: string
}

export interface MapleMarketPriceTier {
  tierId: number
  tierName: string
  priceMin?: number
  priceMax?: number
}

export interface MapleMarketGoodsItem {
  goodsId: number
  name: string
  itemId: number
  itemName: string
  itemCount: number
  image: string
  price: number
  currencyId: number
  currencyName: string
  restrictionType: number
  restrictionTimes: number
  dailyBought: number
  totalBought: number
  usedCount: number
  remainingLimit: number | null
  affordableCount: number
  maxExchangeCount: number
  canExchange: boolean
  blockReason: string
}

export interface MapleMarketStallInfo {
  isSelf: boolean
  basePrice: number
  bonusPrice: number
  finalPrice: number
  basePriceTier: MapleMarketPriceTier
  finalPriceTier: MapleMarketPriceTier
  remainQuota: number
  owner: {
    gid: string
    name: string
    avatar: string
    level: number
  } | null
}

export interface MapleMarketRecordItem {
  sellerGid: string
  sellerName: string
  sellerAvatar: string
  sellTime: number
  sellCount: number
  unitPrice: number
  earnedCoin: number
  commissionCoin: number
}

export interface MapleMarketActivityData {
  activityId: number
  mainActivityId: number
  subActivityId: number
  title: string
  timing: { startTime: number, endTime: number, phase: string }
  selfGid: string
  market: {
    dailyState: { seedClaimed: boolean, sharedToday: boolean }
    shareBoost: { bonusPrice: number, boosted: boolean }
    coinBalance: number
    hasPendingRedDot: boolean
    basePrice: number
    bonusPrice: number
    finalPrice: number
    basePriceTier: MapleMarketPriceTier
    finalPriceTier: MapleMarketPriceTier
    dailyQuotaOrExtra: number
    yesterdaySettledCoin: number
    pendingCommissionCoin: number
    pendingCommissionGold: number
    pendingRewardCount: number
    hasPendingReward: boolean
  } | null
  selfStall: MapleMarketStallInfo | null
  inventory: {
    available: boolean
    seedItemId: number
    seedName: string
    seedImage: string
    seedCount: number
    cropItemId: number
    cropName: string
    cropImage: string
    sweetPotatoCount: number
    coinItemId: number
    coinName: string
    coinBalance: number
  }
  exchangeShop: {
    synced: boolean
    coinBalance: number
    items: MapleMarketGoodsItem[]
  }
  priceTiers: MapleMarketPriceTier[]
  finalPriceTiers: MapleMarketPriceTier[]
  rulesTitle: string
  rules: string[]
  config: {
    baseSeedCount: number
    shareRewardCount: number
    ownerCommissionRateBp: number
  }
}

export type MapleMarketQueryKind = 'stall' | 'shop' | 'records'

export interface MapleMarketQueryState {
  data: any
  loading: boolean
  error: string
}

export interface TravelBattlePassRewardItem {
  itemId: number
  count: number
  itemName: string
  image: string
}

export interface TravelBattlePassTier {
  tierId: number
  state: number
  targetValue: number
  currentValue: number
  isReached: boolean
  freeRewards: TravelBattlePassRewardItem[]
  paidRewards: TravelBattlePassRewardItem[]
  freeClaimed: boolean
  paidClaimed: boolean
  canClaimFree: boolean
  canClaimPaid: boolean
  claimable: boolean
}

export interface TravelBattlePassFund {
  unlocked: boolean
  unlockCost: TravelBattlePassRewardItem[]
  unlockCostItemId: number
  unlockCostCount: number
  score: number
  level: number
  maxLevel: number
  passType: number
  scoreItemId: number
  scoreItemName: string
  scoreItemImage: string
  expPerDiamond: number
  convertFactorBp: number
  canBuyExp: boolean
  buyableLevelCount: number
  isMaxLevel: boolean
  currentInTier: number
  needInTier: number
  progress: number
  nextTierTarget: number
  claimableTierCount: number
  claimableFreeCount: number
  claimablePaidCount: number
  hasClaimable: boolean
  tiers: TravelBattlePassTier[]
}

export interface TravelBattlePassActivityData {
  activityId: number
  mainActivityId: number
  title: string
  timing: { startTime: number, endTime: number, phase: string }
  fund: TravelBattlePassFund | null
  inventory: {
    available: boolean
    scoreItemId: number
    scoreItemName: string
    scoreBagCount: number
    diamondItemId: number
    diamondItemName: string
    diamondCount: number | null
  }
  rulesTitle: string
  rules: string[]
}

export interface ActivityRewardItemView {
  itemId: number
  count: number
  itemName: string
  image: string
}

export interface PlumWineDailySigninData {
  activityId: number
  startTime: number
  endTime: number
  claimActive: boolean
  claimedToday: boolean
  claimable: boolean
  rewardId: number
  rewardItem: ActivityRewardItemView
  rewards: Array<{
    id: number
    desc: string
    items: ActivityRewardItemView[]
  }>
  seedBagCount: number
}

export interface PlumWineBrewStepView {
  index: number
  multiplier: number
  factor: number
  amount: number
  boosted: boolean
}

export interface PlumWineBrewData {
  activityId: number
  startTime: number
  endTime: number
  totalValue: number
  step: number
  stepCount: number
  remainingSteps?: number
  stepMultipliers: number[]
  stepAmounts: number[]
  canClaim: boolean
  isSettled: boolean
  inProgress: boolean
  canStart: boolean
  canStep: boolean
  baseMultiplier: number
  allowedItemIds: number[]
  shareRewardMultiplier: number
  shareMultiplierRatio: number
  shareEstimateAmount?: number
  totalMultiplierFactor: number
  currentAmount: number
  rewardItemId: number
  rewardItemName: string
  rewardItemImage: string
  steps: PlumWineBrewStepView[]
}

export interface PlumWineMaterialItem {
  uid: number
  itemId: number
  itemName: string
  image: string
  count: number
  mutantTypes: number[]
}

export interface PlumWineActivityData {
  activityId: number
  signinActivityId: number
  brewActivityId: number
  title: string
  timing: { startTime: number, endTime: number, phase: string }
  dailySignin: PlumWineDailySigninData
  brew: PlumWineBrewData
  materials: PlumWineMaterialItem[]
  totalMaterialCount: number
  inventoryAvailable: boolean
  seedInfo: ActivityRewardItemView
  fruitInfo: ActivityRewardItemView
  rulesTitle: string
  rules: string[]
}

export interface InviteGiftTierView {
  tierId: number
  requiredInvites: number
  status: number
  statusLabel: string
  canClaim: boolean
  claimed: boolean
  rewards: ActivityRewardItemView[]
}

export interface InviteGiftShopItemView {
  id: number
  order: number
  name: string
  desc: string
  itemId: number
  itemCount: number
  image: string
  items: ActivityRewardItemView[]
  costItemId: number
  costItemName: string
  costItemImage: string
  costCount: number
  costs: ActivityRewardItemView[]
  purchaseLimit: number
  purchasedCount: number
  remaining: number
  soldOut: boolean
  affordable: boolean
  canBuy: boolean
  categoryTag: string
}

export interface InviteGiftRestockRoundView {
  roundId: number
  startTime: number
  stock: number
}

export interface InviteGiftPhysicalGoodsView {
  id: number
  order: number
  name: string
  desc: string
  itemId: number
  itemCount: number
  image: string
  costItemId: number
  costItemName: string
  costItemImage: string
  costCount: number
  stock: number
  purchasedCount: number
  purchaseLimit: number
  quotaMode: number
  nextRestockTime: number
  restocks: InviteGiftRestockRoundView[]
  exchanged: boolean
  soldOut: boolean
  affordable: boolean
  canBuy: boolean
}

export interface InviteGiftActivityData {
  activityId: number
  mainActivityId: number
  itemShopActivityId: number
  giftShopActivityId: number
  title: string
  timing: { startTime: number, endTime: number, phase: string }
  ticket: ActivityRewardItemView & { available: boolean }
  inviteGift: {
    activityId: number
    validInvites: number
    claimableTierCount: number
    hasClaimable: boolean
    tiers: InviteGiftTierView[]
    conds: Array<{ inviteeType: number, params: number[] }>
  }
  itemShop: {
    activityId: number
    startTime: number
    endTime: number
    goods: InviteGiftShopItemView[]
  }
  giftShop: {
    activityId: number
    startTime: number
    endTime: number
    goods: InviteGiftPhysicalGoodsView[]
  }
  rulesTitle: string
  rules: string[]
}

export type InviteGiftQueryKind = 'relations' | 'records'

export interface InviteGiftQueryState {
  data: any
  loading: boolean
  error: string
}

export interface SnowVillageItemView {
  itemId: number
  count: number
  name: string
  rarity?: number
  image?: string
  desc?: string
}

export interface SnowVillagePoolEntry extends SnowVillageItemView {
  goodsId: number
  groupId: number
  weight: number
  probability: string
  isBigReward: boolean
  owned: boolean
}

export interface SnowVillageShopGoods {
  id: number
  name: string
  desc: string
  order: number
  categoryTag: string
  purchaseLimit: number
  purchasedCount: number
  remaining: number
  soldOut: boolean
  blockedByOwnership: boolean
  awards: SnowVillageItemView[]
  costs: SnowVillageItemView[]
  primaryAward: SnowVillageItemView | null
  primaryCost: SnowVillageItemView | null
  affordable: boolean
  canBuy: boolean
  bonusNeed: number
  bonusProgress: number
  bonusRewards: SnowVillageItemView[]
  isTicketGoods: boolean
  maxCount: number
  maxAffordable: number
  bonusRemaining: number
}

export interface SnowVillageShareMilestone {
  tierId: number
  threshold: number
  state: number
  claimable: boolean
  claimed: boolean
  rewards: SnowVillageItemView[]
}

export type SnowAutomationKey = 'snow_village_prefer_rare' | 'snow_village_auto_wish' | 'snow_village_auto_ticket'

export interface SnowToolsResult {
  ok: boolean
  uid?: string
  query?: string
  claimers?: Array<{ name: string, time: number, rewards: string }>
  offer?: { id: number, name: string, remaining: number | null, limit: number, ready: boolean, canClaim: boolean, soldOut: boolean, expired: boolean, safe: boolean } | null
  remote?: boolean
  totals?: Array<{ name: string, count: number }>
  records?: Array<{ timestamp: number, name?: string, count?: number, costs?: SnowVillageItemView[], awards: SnowVillageItemView[] }>
}

export interface SnowVillageActivityData {
  activityId: number
  shopActivityId: number
  shareActivityId: number
  title: string
  onlineFound: boolean
  welcome: { claimed: boolean, items: SnowVillageItemView[] } | null
  timing: {
    beginTime: number
    settleStartTime: number
    endTime: number
    phase: 'upcoming' | 'active' | 'settling' | 'ended'
    phaseLabel: string
    inWishWindow: boolean
    inExchangeWindow: boolean
  }
  inventory: {
    available: boolean
    ticketCount: number
    diamondCount: number | null
    permanentTicketCount: number
    limitedTicketCount: number
    discountTicketCount: number
    stardustCount: number
    shareGiftCount: number
    seedPackCount: number
    catalystCount: number
  }
  farmCheck: {
    drops: Array<{ id: number, desc: string, item: SnowVillageItemView | null, count: number, limit: number }>
    minRarity: number
    plantedCount: number
    qualifiedCount: number
    lowRarityCount: number
    snowMutatedCount: number
    status: 'unknown' | 'optimal' | 'partial' | 'warning'
    tip: string
  }
  wish: {
    available: boolean
    totalWishCount: number
    dailyWishCount: number
    dailyWishLimit: number
    dailyRemaining: number
    specialProgress: number
    specialThreshold: number
    specialRemaining: number
    ownedGoods: number[]
    singleCost: number
    tenCost: number
    canWishSingle: boolean
    canWishTen: boolean
    settleShown: boolean
    skipAnim: boolean
    normalPool: SnowVillagePoolEntry[]
    specialPool: SnowVillagePoolEntry[]
  }
  shop: {
    available: boolean
    goods: SnowVillageShopGoods[]
    preview: { name: string, price: number, shortage: number | null } | null
    ticketGoods: SnowVillageShopGoods[]
    exchangeGoods: SnowVillageShopGoods[]
  }
  shareReward: {
    activityId: number
    available: boolean
    currentScore: number
    dailyClaimedCount: number
    dailyClaimLimit: number
    poolClaimedCount: number
    poolClaimLimit: number
    milestones: SnowVillageShareMilestone[]
    claimableMilestoneCount: number
    hasClaimableMilestone: boolean
    gifts: Array<{ uid: string, itemId: number, claimed: number, limit: number }>
    itemLinksCount: number
    open: boolean
  }
  automation: {
    autoWish: boolean
    autoTicket: boolean
    preferRare: boolean
    status: string
    autoClaimMilestones: boolean
    lastClaimSummary: string
  }
  ruleSections: Array<{ id: number, title: string, lines: string[] }>
  updatedAt: number
}

export const useActivityStore = defineStore('activity', () => {
  const mapleMarketActivity = ref<MapleMarketActivityData | null>(null)
  const mapleMarketLoading = ref(false)
  const mapleMarketError = ref('')
  const mapleMarketRetired = ref<{ reason: 'unavailable' | 'expired', message: string } | null>(null)
  const mapleMarketOperating = ref('')
  const mapleMarketQueries = ref<Record<MapleMarketQueryKind, MapleMarketQueryState>>({
    stall: { data: null, loading: false, error: '' },
    shop: { data: null, loading: false, error: '' },
    records: { data: null, loading: false, error: '' },
  })
  const travelBattlePassActivity = ref<TravelBattlePassActivityData | null>(null)
  const travelBattlePassLoading = ref(false)
  const travelBattlePassError = ref('')
  const travelBattlePassRetired = ref<{ reason: 'unavailable' | 'expired', message: string } | null>(null)
  const travelBattlePassOperating = ref('')
  const plumWineActivity = ref<PlumWineActivityData | null>(null)
  const plumWineLoading = ref(false)
  const plumWineError = ref('')
  const plumWineRetired = ref<{ reason: 'unavailable' | 'expired', message: string } | null>(null)
  const plumWineOperating = ref('')
  const snowVillageActivity = ref<SnowVillageActivityData | null>(null)
  const snowVillageLoading = ref(false)
  const snowVillageError = ref('')
  const snowVillageRetired = ref<{ reason: 'unavailable' | 'expired', message: string } | null>(null)
  const snowVillageOperating = ref('')
  const inviteGiftActivity = ref<InviteGiftActivityData | null>(null)
  const inviteGiftLoading = ref(false)
  const inviteGiftError = ref('')
  const inviteGiftRetired = ref<{ reason: 'unavailable' | 'expired', message: string } | null>(null)
  const inviteGiftOperating = ref('')
  const inviteGiftQueries = ref<Record<InviteGiftQueryKind, InviteGiftQueryState>>({
    relations: { data: null, loading: false, error: '' },
    records: { data: null, loading: false, error: '' },
  })

  let activityLifecycleSeq = 0
  let fetchSeq = 0
  let operateSeq = 0
  let travelFetchSeq = 0
  let travelOperateSeq = 0
  let plumWineFetchSeq = 0
  let plumWineOperateSeq = 0
  let snowVillageFetchSeq = 0
  let snowVillageOperateSeq = 0
  let inviteGiftFetchSeq = 0
  let inviteGiftOperateSeq = 0
  const querySeq: Record<MapleMarketQueryKind, number> = { stall: 0, shop: 0, records: 0 }
  const inviteGiftQuerySeq: Record<InviteGiftQueryKind, number> = { relations: 0, records: 0 }
  let activeAccountId = ''

  function cancelActivityReads() {
    ++activityLifecycleSeq
    ++fetchSeq
    ++travelFetchSeq
    ++plumWineFetchSeq
    ++snowVillageFetchSeq
    ++inviteGiftFetchSeq
    ++querySeq.stall
    ++querySeq.shop
    ++querySeq.records
    ++inviteGiftQuerySeq.relations
    ++inviteGiftQuerySeq.records
    mapleMarketLoading.value = false
    travelBattlePassLoading.value = false
    plumWineLoading.value = false
    snowVillageLoading.value = false
    inviteGiftLoading.value = false
  }

  function clearActivityData() {
    cancelActivityReads()
    activeAccountId = ''
    mapleMarketActivity.value = null
    mapleMarketError.value = ''
    mapleMarketRetired.value = null
    mapleMarketOperating.value = ''
    mapleMarketQueries.value = {
      stall: { data: null, loading: false, error: '' },
      shop: { data: null, loading: false, error: '' },
      records: { data: null, loading: false, error: '' },
    }
    travelBattlePassActivity.value = null
    travelBattlePassError.value = ''
    travelBattlePassRetired.value = null
    travelBattlePassOperating.value = ''
    plumWineActivity.value = null
    plumWineError.value = ''
    plumWineRetired.value = null
    plumWineOperating.value = ''
    snowVillageActivity.value = null
    snowVillageError.value = ''
    snowVillageRetired.value = null
    snowVillageOperating.value = ''
    inviteGiftActivity.value = null
    inviteGiftError.value = ''
    inviteGiftRetired.value = null
    inviteGiftOperating.value = ''
    inviteGiftQueries.value = {
      relations: { data: null, loading: false, error: '' },
      records: { data: null, loading: false, error: '' },
    }
  }

  async function fetchMapleMarketActivity(accountId: string, options: { force?: boolean } = {}) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    if (options.force && mapleMarketRetired.value)
      mapleMarketRetired.value = null
    activeAccountId = String(accountId)
    const reqId = ++fetchSeq
    const lifecycle = activityLifecycleSeq
    mapleMarketLoading.value = true
    mapleMarketError.value = ''
    try {
      const { data } = await api.get('/api/activity/maple-market', {
        headers: { 'x-account-id': accountId },
      })
      if (reqId !== fetchSeq || lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      if (data?.unavailable) {
        mapleMarketActivity.value = null
        mapleMarketRetired.value = {
          reason: data.expired ? 'expired' : 'unavailable',
          message: String(data.error || '以薯换福暂不可用'),
        }
        return { ok: false, unavailable: true, error: mapleMarketRetired.value.message }
      }
      if (data?.ok && data.activity) {
        mapleMarketActivity.value = data.activity
        mapleMarketRetired.value = null
        if (data.activity.selfStall) {
          mapleMarketQueries.value.stall = { data: data.activity.selfStall, loading: false, error: '' }
        }
        if (data.activity.exchangeShop) {
          mapleMarketQueries.value.shop = { data: data.activity.exchangeShop, loading: false, error: '' }
        }
        return { ok: true, activity: data.activity }
      }
      mapleMarketError.value = String(data?.error || '读取以薯换福活动失败')
      return { ok: false, error: mapleMarketError.value }
    }
    catch (err: any) {
      if (reqId !== fetchSeq || lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      mapleMarketError.value = String(err?.response?.data?.error || err?.message || '读取以薯换福活动失败')
      return { ok: false, error: mapleMarketError.value }
    }
    finally {
      if (reqId === fetchSeq)
        mapleMarketLoading.value = false
    }
  }

  async function queryMapleMarket(accountId: string, kind: MapleMarketQueryKind, params: Record<string, unknown> = {}) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    const reqId = ++querySeq[kind]
    const lifecycle = activityLifecycleSeq
    mapleMarketQueries.value[kind] = { ...mapleMarketQueries.value[kind], loading: true, error: '' }
    try {
      const { data } = await api.post('/api/activity/maple-market/query', { kind, params }, {
        headers: { 'x-account-id': accountId },
      })
      if (reqId !== querySeq[kind] || lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      if (data?.ok) {
        mapleMarketQueries.value[kind] = { data: data.data ?? null, loading: false, error: '' }
        if (kind === 'shop' && mapleMarketActivity.value && data.data) {
          mapleMarketActivity.value = {
            ...mapleMarketActivity.value,
            exchangeShop: data.data,
            inventory: {
              ...mapleMarketActivity.value.inventory,
              coinBalance: Number(data.data.coinBalance ?? mapleMarketActivity.value.inventory.coinBalance),
            },
          }
        }
        return { ok: true, data: data.data }
      }
      const error = String(data?.error || '查询失败')
      mapleMarketQueries.value[kind] = { ...mapleMarketQueries.value[kind], loading: false, error }
      return { ok: false, error }
    }
    catch (err: any) {
      if (reqId !== querySeq[kind] || lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      const error = String(err?.response?.data?.error || err?.message || '查询失败')
      mapleMarketQueries.value[kind] = { ...mapleMarketQueries.value[kind], loading: false, error }
      return { ok: false, error, code: err?.response?.data?.code }
    }
  }

  async function operateMapleMarket(accountId: string, action: string, input: Record<string, unknown> = {}) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    if (mapleMarketOperating.value)
      return { ok: false, error: '已有操作正在执行中，请稍候' }
    const opId = ++operateSeq
    const lifecycle = activityLifecycleSeq
    mapleMarketOperating.value = action
    try {
      const { data } = await api.post('/api/activity/maple-market/operate', { action, input }, {
        headers: { 'x-account-id': accountId },
      })
      if (lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      if (data?.ok) {
        await fetchMapleMarketActivity(accountId, { force: true })
        return data
      }
      return { ok: false, error: String(data?.error || '操作失败'), ...(data || {}) }
    }
    catch (err: any) {
      if (lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      return {
        ok: false,
        error: String(err?.response?.data?.error || err?.message || '操作失败'),
        code: err?.response?.data?.code,
      }
    }
    finally {
      if (opId === operateSeq)
        mapleMarketOperating.value = ''
    }
  }

  async function fetchTravelBattlePassActivity(accountId: string, options: { force?: boolean } = {}) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    if (options.force && travelBattlePassRetired.value)
      travelBattlePassRetired.value = null
    activeAccountId = String(accountId)
    const reqId = ++travelFetchSeq
    const lifecycle = activityLifecycleSeq
    travelBattlePassLoading.value = true
    travelBattlePassError.value = ''
    try {
      const { data } = await api.get('/api/activity/travel-battle-pass', {
        headers: { 'x-account-id': accountId },
      })
      if (reqId !== travelFetchSeq || lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      if (data?.unavailable) {
        travelBattlePassActivity.value = null
        travelBattlePassRetired.value = {
          reason: data.expired ? 'expired' : 'unavailable',
          message: String(data.error || '川蜀纪行暂不可用'),
        }
        return { ok: false, unavailable: true, error: travelBattlePassRetired.value.message }
      }
      if (data?.ok && data.activity) {
        travelBattlePassActivity.value = data.activity
        travelBattlePassRetired.value = null
        return { ok: true, activity: data.activity }
      }
      travelBattlePassError.value = String(data?.error || '读取川蜀纪行活动失败')
      return { ok: false, error: travelBattlePassError.value }
    }
    catch (err: any) {
      if (reqId !== travelFetchSeq || lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      travelBattlePassError.value = String(err?.response?.data?.error || err?.message || '读取川蜀纪行活动失败')
      return { ok: false, error: travelBattlePassError.value }
    }
    finally {
      if (reqId === travelFetchSeq)
        travelBattlePassLoading.value = false
    }
  }

  async function operateTravelBattlePass(accountId: string, action: string, input: Record<string, unknown> = {}) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    if (travelBattlePassOperating.value)
      return { ok: false, error: '已有操作正在执行中，请稍候' }
    const opId = ++travelOperateSeq
    const lifecycle = activityLifecycleSeq
    travelBattlePassOperating.value = action
    try {
      const { data } = await api.post('/api/activity/travel-battle-pass/operate', { action, input }, {
        headers: { 'x-account-id': accountId },
      })
      if (lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      if (data?.ok) {
        await fetchTravelBattlePassActivity(accountId, { force: true })
        return data
      }
      return { ok: false, error: String(data?.error || '操作失败'), ...(data || {}) }
    }
    catch (err: any) {
      if (lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      return {
        ok: false,
        error: String(err?.response?.data?.error || err?.message || '操作失败'),
        code: err?.response?.data?.code,
      }
    }
    finally {
      if (opId === travelOperateSeq)
        travelBattlePassOperating.value = ''
    }
  }

  async function fetchPlumWineActivity(accountId: string, options: { force?: boolean } = {}) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    if (options.force && plumWineRetired.value)
      plumWineRetired.value = null
    activeAccountId = String(accountId)
    const reqId = ++plumWineFetchSeq
    const lifecycle = activityLifecycleSeq
    plumWineLoading.value = true
    plumWineError.value = ''
    try {
      const { data } = await api.get('/api/activity/plum-wine', {
        headers: { 'x-account-id': accountId },
      })
      if (reqId !== plumWineFetchSeq || lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      if (data?.unavailable) {
        plumWineActivity.value = null
        plumWineRetired.value = {
          reason: data.expired ? 'expired' : 'unavailable',
          message: String(data.error || '琼酿换万金暂不可用'),
        }
        return { ok: false, unavailable: true, error: plumWineRetired.value.message }
      }
      if (data?.ok && data.activity) {
        plumWineActivity.value = data.activity
        plumWineRetired.value = null
        return { ok: true, activity: data.activity }
      }
      plumWineError.value = String(data?.error || '读取琼酿换万金活动失败')
      return { ok: false, error: plumWineError.value }
    }
    catch (err: any) {
      if (reqId !== plumWineFetchSeq || lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      plumWineError.value = String(err?.response?.data?.error || err?.message || '读取琼酿换万金活动失败')
      return { ok: false, error: plumWineError.value }
    }
    finally {
      if (reqId === plumWineFetchSeq)
        plumWineLoading.value = false
    }
  }

  async function operatePlumWine(accountId: string, action: string, input: Record<string, unknown> = {}) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    if (plumWineOperating.value)
      return { ok: false, error: '已有操作正在执行中，请稍候' }
    const opId = ++plumWineOperateSeq
    const lifecycle = activityLifecycleSeq
    plumWineOperating.value = action
    try {
      const { data } = await api.post('/api/activity/plum-wine/operate', { action, input }, {
        headers: { 'x-account-id': accountId },
      })
      if (lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      if (data?.ok) {
        await fetchPlumWineActivity(accountId, { force: true })
        return data
      }
      return { ok: false, error: String(data?.error || '操作失败'), ...(data || {}) }
    }
    catch (err: any) {
      if (lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      return {
        ok: false,
        error: String(err?.response?.data?.error || err?.message || '操作失败'),
        code: err?.response?.data?.code,
      }
    }
    finally {
      if (opId === plumWineOperateSeq)
        plumWineOperating.value = ''
    }
  }

  async function fetchInviteGiftActivity(accountId: string, options: { force?: boolean } = {}) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    if (options.force && inviteGiftRetired.value)
      inviteGiftRetired.value = null
    activeAccountId = String(accountId)
    const reqId = ++inviteGiftFetchSeq
    const lifecycle = activityLifecycleSeq
    inviteGiftLoading.value = true
    inviteGiftError.value = ''
    try {
      const { data } = await api.get('/api/activity/invite-gift', {
        headers: { 'x-account-id': accountId },
      })
      if (reqId !== inviteGiftFetchSeq || lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      if (data?.unavailable) {
        inviteGiftActivity.value = null
        inviteGiftRetired.value = {
          reason: data.expired ? 'expired' : 'unavailable',
          message: String(data.error || '邀友兑好礼暂不可用'),
        }
        return { ok: false, unavailable: true, error: inviteGiftRetired.value.message }
      }
      if (data?.ok && data.activity) {
        inviteGiftActivity.value = data.activity
        inviteGiftRetired.value = null
        return { ok: true, activity: data.activity }
      }
      inviteGiftError.value = String(data?.error || '读取邀友兑好礼活动失败')
      return { ok: false, error: inviteGiftError.value }
    }
    catch (err: any) {
      if (reqId !== inviteGiftFetchSeq || lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      inviteGiftError.value = String(err?.response?.data?.error || err?.message || '读取邀友兑好礼活动失败')
      return { ok: false, error: inviteGiftError.value }
    }
    finally {
      if (reqId === inviteGiftFetchSeq)
        inviteGiftLoading.value = false
    }
  }

  async function queryInviteGift(accountId: string, kind: InviteGiftQueryKind) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    const reqId = ++inviteGiftQuerySeq[kind]
    const lifecycle = activityLifecycleSeq
    inviteGiftQueries.value[kind] = { ...inviteGiftQueries.value[kind], loading: true, error: '' }
    try {
      const { data } = await api.get('/api/activity/invite-gift/query', {
        params: { kind },
        headers: { 'x-account-id': accountId },
      })
      if (reqId !== inviteGiftQuerySeq[kind] || lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      if (data?.ok) {
        inviteGiftQueries.value[kind] = { data, loading: false, error: '' }
        return { ok: true, data }
      }
      const error = String(data?.error || '查询失败')
      inviteGiftQueries.value[kind] = { ...inviteGiftQueries.value[kind], loading: false, error }
      return { ok: false, error }
    }
    catch (err: any) {
      if (reqId !== inviteGiftQuerySeq[kind] || lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      const error = String(err?.response?.data?.error || err?.message || '查询失败')
      inviteGiftQueries.value[kind] = { ...inviteGiftQueries.value[kind], loading: false, error }
      return { ok: false, error, code: err?.response?.data?.code }
    }
  }

  async function operateInviteGift(accountId: string, action: string, input: Record<string, unknown> = {}) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    if (inviteGiftOperating.value)
      return { ok: false, error: '已有操作正在执行中，请稍候' }
    const opId = ++inviteGiftOperateSeq
    const lifecycle = activityLifecycleSeq
    inviteGiftOperating.value = action
    try {
      const { data } = await api.post('/api/activity/invite-gift/operate', { action, input }, {
        headers: { 'x-account-id': accountId },
      })
      if (lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      if (data?.ok) {
        await fetchInviteGiftActivity(accountId, { force: true })
        return data
      }
      return { ok: false, error: String(data?.error || '操作失败'), ...(data || {}) }
    }
    catch (err: any) {
      if (lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      return {
        ok: false,
        error: String(err?.response?.data?.error || err?.message || '操作失败'),
        code: err?.response?.data?.code,
      }
    }
    finally {
      if (opId === inviteGiftOperateSeq)
        inviteGiftOperating.value = ''
    }
  }

  async function fetchSnowVillageActivity(accountId: string, options: { force?: boolean } = {}) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    if (options.force && snowVillageRetired.value)
      snowVillageRetired.value = null
    activeAccountId = String(accountId)
    const reqId = ++snowVillageFetchSeq
    const lifecycle = activityLifecycleSeq
    snowVillageLoading.value = true
    snowVillageError.value = ''
    try {
      const { data } = await api.get('/api/activity/snow-village', {
        headers: { 'x-account-id': accountId },
      })
      if (reqId !== snowVillageFetchSeq || lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      if (data?.unavailable) {
        snowVillageActivity.value = null
        snowVillageRetired.value = {
          reason: data.expired ? 'expired' : 'unavailable',
          message: String(data.error || '雪乡围炉暂不可用'),
        }
        return { ok: false, unavailable: true, error: snowVillageRetired.value.message }
      }
      if (data?.ok && data.activity) {
        snowVillageActivity.value = data.activity
        snowVillageRetired.value = null
        return { ok: true, activity: data.activity }
      }
      snowVillageError.value = String(data?.error || '读取雪乡围炉活动失败')
      return { ok: false, error: snowVillageError.value }
    }
    catch (err: any) {
      if (reqId !== snowVillageFetchSeq || lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      snowVillageError.value = String(err?.response?.data?.error || err?.message || '读取雪乡围炉活动失败')
      return { ok: false, error: snowVillageError.value }
    }
    finally {
      if (reqId === snowVillageFetchSeq)
        snowVillageLoading.value = false
    }
  }

  async function operateSnowVillage(accountId: string, action: string, input: Record<string, unknown> = {}) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    if (snowVillageOperating.value)
      return { ok: false, error: '已有操作正在执行中，请稍候' }
    const opId = ++snowVillageOperateSeq
    const lifecycle = activityLifecycleSeq
    snowVillageOperating.value = action
    try {
      const { data } = await api.post('/api/activity/snow-village/operate', { action, input }, {
        headers: { 'x-account-id': accountId },
      })
      if (lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      if (data?.ok) {
        if (!['getHistory', 'getShareLogs', 'getGiftDetail', 'getExchanges', 'getTicketOffer'].includes(action))
          await fetchSnowVillageActivity(accountId, { force: true })
        if (lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
          return { ok: false, cancelled: true }
        return data
      }
      return { ok: false, error: String(data?.error || '操作失败'), ...(data || {}) }
    }
    catch (err: any) {
      if (lifecycle !== activityLifecycleSeq || activeAccountId !== String(accountId))
        return { ok: false, cancelled: true }
      return {
        ok: false,
        error: String(err?.response?.data?.error || err?.message || '操作失败'),
        code: err?.response?.data?.code,
      }
    }
    finally {
      if (opId === snowVillageOperateSeq)
        snowVillageOperating.value = ''
    }
  }

  return {
    mapleMarketActivity,
    mapleMarketLoading,
    mapleMarketError,
    mapleMarketRetired,
    mapleMarketOperating,
    mapleMarketQueries,
    travelBattlePassActivity,
    travelBattlePassLoading,
    travelBattlePassError,
    travelBattlePassRetired,
    travelBattlePassOperating,
    plumWineActivity,
    plumWineLoading,
    plumWineError,
    plumWineRetired,
    plumWineOperating,
    snowVillageActivity,
    snowVillageLoading,
    snowVillageError,
    snowVillageRetired,
    snowVillageOperating,
    inviteGiftActivity,
    inviteGiftLoading,
    inviteGiftError,
    inviteGiftRetired,
    inviteGiftOperating,
    inviteGiftQueries,
    fetchMapleMarketActivity,
    queryMapleMarket,
    operateMapleMarket,
    fetchTravelBattlePassActivity,
    operateTravelBattlePass,
    fetchPlumWineActivity,
    operatePlumWine,
    fetchSnowVillageActivity,
    operateSnowVillage,
    fetchInviteGiftActivity,
    queryInviteGift,
    operateInviteGift,
    clearActivityData,
    cancelActivityReads,
  }
})
