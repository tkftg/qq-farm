<script setup lang="ts">
import { computed, ref } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

interface AutomationSettings {
  automation: {
    farm: boolean
    harvest: boolean
    plant: boolean
    task: boolean
    sell: boolean
    friend: boolean
    farm_push: boolean
    land_upgrade: boolean
    friend_steal: boolean
    friend_help: boolean
    friend_bad: boolean
    friend_golden_bug: boolean
    friend_help_exp_limit: boolean
    golden_bug_clear: boolean
    pasture: boolean
    pasture_harvest: boolean
    pasture_produce: boolean
    pasture_clean: boolean
    pasture_stroke: boolean
    pasture_refill: boolean
    pasture_grass: boolean
    pasture_sell_produce: boolean
    pasture_buy_animal: boolean
    pasture_steal: boolean
    pasture_task: boolean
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
    pet_travel: boolean
    pet_travel_auto_settle: boolean
    pet_travel_auto_letter: boolean
    pet_travel_auto_depart: boolean
    pet_travel_auto_swap_guard?: boolean
    pet_travel_auto_buy_food: boolean
    pet_travel_auto_toy: boolean
    pet_travel_auto_accept_invite?: boolean
    pet_travel_auto_send_invite?: boolean
    fertilizer_gift: boolean
    fertilizer_buy_organic: boolean
    fertilizer_buy_normal: boolean
    mystery_shop_auto_buy: boolean
    mystery_shop_allow_gold: boolean
    mystery_shop_allow_coupon: boolean
    mystery_shop_allow_gold_bean: boolean
    rare_shop_auto_buy: boolean
    rare_shop_allow_gold: boolean
    rare_shop_allow_diamond: boolean
    close_friend_auto_claim_reward: boolean
    close_friend_auto_accept_apply?: boolean
    close_friend_auto_help_plant: boolean
    close_friend_auto_help_harvest: boolean
    achieve_auto_claim?: boolean
    solar_terms_v2_auto_claim?: boolean
    weather_auto_collect?: boolean
    order_auto_submit?: boolean
    clean_social_items_auto?: boolean
    dog_auto_feed?: boolean
    fertilizer: string
    skip_own_weed_bug: boolean
    fertilizer_multi_season: boolean
    fertilizer_land_types: string[]
    fertilizer_smart_seconds: number
  }
  autoAcceptFriendMinLevel: number
  kickoutRelogin: {
    delayMinutes: number
    validUntil: string
  }
  fertilizerBuyOrganicCount: number
  fertilizerBuyOrganicThresholdHours: number
  fertilizerBuyNormalCount: number
  fertilizerBuyNormalThresholdHours: number
  fertilizerBuyCheckIntervalMinutes: number
  goldenBugKeepCount: number
  goldenBugRoundLimit: number
  closeFriendHelpPlantSeedId?: number
}

interface AutoCodeRefreshConfig {
  enabled: boolean
  intervalMinutes: number
}

withDefaults(defineProps<{
  currentAccountName: string | null
  currentAccountId: string | number | null | undefined
  loading: boolean
  saving: boolean
  autoCodeRefreshing: boolean
  fertilizerLandTypeOptions: { label: string, value: string }[]
  fertilizerOptions: { label: string, value: string | number }[]
  title?: string
  saveLabel?: string
  showRunAutoCodeRefresh?: boolean
}>(), {
  title: '自动控制',
  saveLabel: '保存自动控制',
  showRunAutoCodeRefresh: true,
})

const emit = defineEmits<{
  save: []
  runAutoCodeRefresh: []
}>()

const settings = defineModel<AutomationSettings>('settings', { required: true })
const autoCodeRefresh = defineModel<AutoCodeRefreshConfig>('autoCodeRefresh', { required: true })

function toLocalInputValue(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function addKickoutValidMinutes(minutes: number) {
  const current = settings.value.kickoutRelogin.validUntil
  const base = current && new Date(current).getTime() > Date.now()
    ? new Date(current).getTime()
    : Date.now()
  const next = new Date(base + minutes * 60 * 1000)
  next.setSeconds(0, 0)
  settings.value.kickoutRelogin.validUntil = toLocalInputValue(next)
}

const kickoutValidRemainText = computed(() => {
  const ts = Date.parse(settings.value.kickoutRelogin?.validUntil || '')
  if (!Number.isFinite(ts) || ts <= Date.now())
    return ''
  const min = Math.ceil((ts - Date.now()) / 60000)
  if (min < 60)
    return `${min} 分钟`
  return `${Math.round((min / 60) * 10) / 10} 小时`
})

function isFastMatureFertilizerMode(mode: string) {
  return mode === 'smart' || mode === 'smart_only' || mode === 'smart_normal'
}

const mysteryShopSettingsVisible = ref(false)
type AutomationModuleSection = 'farm' | 'pasture' | 'restaurant' | 'petTravel' | 'social' | 'connection'
const activeSection = ref<AutomationModuleSection>('farm')
const moduleSections: Array<{ key: AutomationModuleSection, label: string, icon: string }> = [
  { key: 'farm', label: '农场', icon: 'i-carbon-sprout' },
  { key: 'pasture', label: '牧场', icon: 'i-carbon-home' },
  { key: 'restaurant', label: '餐厅', icon: 'i-carbon-restaurant' },
  { key: 'petTravel', label: '宠物旅行', icon: 'i-carbon-compass' },
  { key: 'social', label: '好友与密友', icon: 'i-carbon-user-multiple' },
  { key: 'connection', label: '断线与防顶号', icon: 'i-carbon-renew' },
]
</script>

<template>
  <div class="space-y-4">
    <div class="flex items-center justify-between">
      <h3 class="text-lg text-gray-900 font-bold dark:text-gray-100">
        {{ title }}
        <span v-if="currentAccountName" class="ml-2 text-sm text-gray-500 font-normal dark:text-gray-400">
          ({{ currentAccountName }})
        </span>
      </h3>
    </div>

    <div v-if="loading" class="py-4 text-center text-gray-500">
      <div class="i-svg-spinners-ring-resize mx-auto mb-2 text-2xl" />
      <p>加载中...</p>
    </div>

    <div v-else-if="!currentAccountId" class="py-8 text-center text-gray-500">
      <div class="i-carbon-settings-adjust mx-auto mb-2 text-3xl text-gray-400" />
      <p>请先选择账号</p>
    </div>

    <div v-else class="space-y-4">
      <div class="flex flex-wrap gap-2 border-b border-gray-100 pb-3 dark:border-gray-700">
        <button
          v-for="sec in moduleSections"
          :key="sec.key"
          type="button"
          class="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors"
          :class="activeSection === sec.key
            ? 'text-white shadow-sm'
            : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600'"
          :style="activeSection === sec.key ? { background: 'var(--theme-gradient)' } : {}"
          @click="activeSection = sec.key"
        >
          <span :class="sec.icon" />
          <span>{{ sec.label }}</span>
        </button>
      </div>

      <div v-show="activeSection === 'farm'" class="space-y-4">
        <div class="grid grid-cols-1 gap-4 md:grid-cols-3">
          <BaseSwitch v-model="settings.automation.farm" label="农场巡查（浇水/除草/除虫）" />
          <BaseSwitch v-model="settings.automation.harvest" label="自动收菜" />
          <BaseSwitch v-model="settings.automation.plant" label="自动种菜" />
          <BaseSwitch v-model="settings.automation.task" label="自动做任务" />
          <BaseSwitch v-model="settings.automation.sell" label="自动卖果实" />
          <BaseSwitch v-model="settings.automation.farm_push" label="推送触发巡田" />
          <BaseSwitch v-model="settings.automation.land_upgrade" label="自动升级土地" />
          <BaseSwitch v-model="settings.automation.fertilizer_gift" label="自动填充化肥" />
          <BaseSwitch v-model="settings.automation.fertilizer_buy_organic" label="自动购买有机化肥" />
          <BaseSwitch v-model="settings.automation.fertilizer_buy_normal" label="自动购买无机化肥" />
          <div class="max-w-full w-fit inline-flex items-center gap-1.5">
            <BaseSwitch v-model="settings.automation.mystery_shop_auto_buy" label="自动购买神秘商人商品" />
            <button
              class="inline-grid h-7 w-7 shrink-0 place-items-center rounded-md text-gray-400 transition hover:bg-gray-100 dark:text-gray-500 hover:text-gray-700 dark:hover:bg-gray-700 dark:hover:text-gray-200"
              type="button"
              title="设置允许使用的货币"
              aria-label="设置神秘商人自动购买"
              @click="mysteryShopSettingsVisible = true"
            >
              <span class="i-carbon-settings text-base" />
            </button>
          </div>
          <BaseSwitch v-model="settings.automation.skip_own_weed_bug" label="不除自己草虫" />
          <BaseSwitch v-model="settings.automation.golden_bug_clear" label="自动清除黄金虫" />
          <BaseSwitch v-model="settings.automation.solar_terms_v2_auto_claim" label="自动领取节气 V2 礼包与答题" />
          <BaseSwitch v-model="settings.automation.clean_social_items_auto" label="自动清理自家地块雪球与社交道具" />
          <BaseSwitch v-model="settings.automation.dog_auto_feed" label="自家看家犬自动续狗粮（仅用背包存粮）" />
        </div>

        <div class="border-t border-gray-100 pt-4 dark:border-gray-700">
          <div class="mb-2 flex items-center gap-2">
            <span class="i-carbon-store text-base text-cyan-500" />
            <h4 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
              农场稀有商店自动购买
            </h4>
            <span class="text-xs text-gray-400">每周一、周五刷新 · 与任务系统联动</span>
          </div>
          <div class="grid grid-cols-1 gap-4 md:grid-cols-3">
            <BaseSwitch v-model="settings.automation.rare_shop_auto_buy" label="启用稀有商店自动购买" />
            <BaseSwitch v-model="settings.automation.rare_shop_allow_gold" label="允许自动金币购买" />
            <BaseSwitch v-model="settings.automation.rare_shop_allow_diamond" label="允许自动钻石购买（谨慎）" />
          </div>
        </div>
      </div>

      <div v-show="activeSection === 'pasture'">
        <div class="mb-2 flex items-center gap-2">
          <span class="i-carbon-home text-base text-sky-600 dark:text-sky-400" />
          <h4 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
            牧场自动化
          </h4>
          <span class="text-xs text-gray-400">与农场共用同一条连接</span>
        </div>
        <div class="grid grid-cols-1 gap-4 md:grid-cols-3">
          <BaseSwitch v-model="settings.automation.pasture" label="牧场巡查" />
          <BaseSwitch v-model="settings.automation.pasture_harvest" label="自动收获（货架与成熟出栏）" />
          <BaseSwitch v-model="settings.automation.pasture_produce" label="自动一键生产（不消耗罐头）" />
          <BaseSwitch v-model="settings.automation.pasture_clean" label="自动清理灾害" />
          <BaseSwitch v-model="settings.automation.pasture_grass" label="自动给牧草机补草" />
          <BaseSwitch v-model="settings.automation.pasture_refill" label="自动补栏（优先背包动物）" />
          <BaseSwitch v-model="settings.automation.pasture_sell_produce" label="自动出售牧场产物（换金券）" />
          <BaseSwitch v-model="settings.automation.pasture_buy_animal" label="自动买动物（花金券）" />
          <BaseSwitch v-model="settings.automation.pasture_lab_free" label="育种室自动免费培育" />
          <BaseSwitch v-model="settings.automation.pasture_task" label="自动领牧场任务" />
          <BaseSwitch v-model="settings.automation.pasture_illustrated" label="自动领图鉴奖励" />
          <BaseSwitch v-model="settings.automation.pasture_share" label="每日首次分享礼包" />
          <BaseSwitch v-model="settings.automation.pasture_daily_benefit" label="罐头商城每日福利" />
          <BaseSwitch v-model="settings.automation.pasture_fill_cans" label="自动把背包罐头搬进桶" />
          <BaseSwitch v-model="settings.automation.pasture_feed_normal" label="普通罐头喂养（消耗道具）" />
          <BaseSwitch v-model="settings.automation.pasture_feed_organic" label="有机罐头喂养（消耗道具）" />
          <BaseSwitch v-model="settings.automation.pasture_market_poop" label="集市：便便换有机化肥" />
          <BaseSwitch v-model="settings.automation.pasture_market_pinecone" label="集市：松果换有机化肥" />
          <BaseSwitch v-model="settings.automation.pasture_upgrade" label="自动升级牧场设施（花金券）" />
          <BaseSwitch v-model="settings.automation.pasture_stroke" label="好友牧场抚摸" />
          <BaseSwitch v-model="settings.automation.pasture_steal" label="偷好友牧场产物" />
          <BaseSwitch v-model="settings.automation.pasture_friend_mosquito" label="给好友牧场放蚊子" />
          <BaseSwitch v-model="settings.automation.pasture_friend_clean" label="帮好友清理牧场" />
        </div>
        <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
          「自动收获」对应农场自动收菜：统一收取货架副产品与产完到期（stage=5）的成熟动物，不会提前收走在产动物。
          「育种室自动免费培育」只使用周期免费次数，绝不自动消耗金券或钻石；付费培育请前往「个人 → 我的牧场 → 育种室」手动确认。
          「自动买动物」、集市兑换、设施升级与普通/有机罐头喂养均涉及消耗货币或道具，默认关闭。
        </p>
      </div>

      <div v-show="activeSection === 'restaurant'">
        <div class="mb-2 flex items-center gap-2">
          <span class="i-carbon-restaurant text-base text-amber-500" />
          <h4 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
            餐厅自动化
          </h4>
          <span class="text-xs text-gray-400">支持日常、经营补菜研发与好友互动，未开通自动退避</span>
        </div>
        <div class="grid grid-cols-1 gap-4 md:grid-cols-3">
          <BaseSwitch v-model="settings.automation.restaurant" label="餐厅巡查" />
          <BaseSwitch v-model="settings.automation.restaurant_orders" label="自动订单结算" />
          <BaseSwitch v-model="settings.automation.restaurant_clean" label="自动清理垃圾与社交道具" />
          <BaseSwitch v-model="settings.automation.restaurant_wage" label="自动领打工薪水与雇佣奖励" />
          <BaseSwitch v-model="settings.automation.restaurant_daily_benefit" label="餐厅商城每日免费礼包" />
          <BaseSwitch v-model="settings.automation.restaurant_share" label="餐厅每日首次分享礼包" />
          <BaseSwitch v-model="settings.automation.restaurant_task" label="自动领餐厅任务" />
          <BaseSwitch v-model="settings.automation.restaurant_activity_signin" label="自动开业大吉七日签到" />
          <BaseSwitch v-model="settings.automation.restaurant_activity_boom_plan" label="自动领爆单计划免费奖励" />
          <BaseSwitch v-model="settings.automation.restaurant_activity_reunion" label="自动领餐厅相聚福利" />
          <BaseSwitch v-model="settings.automation.restaurant_trust_check" label="自动处理信任抽检" />
          <BaseSwitch v-model="settings.automation.restaurant_study_recall" label="学艺学满自动召回" />
          <BaseSwitch v-model="settings.automation.restaurant_restock" label="自动一键补菜（花餐厅币）" />
          <BaseSwitch v-model="settings.automation.restaurant_research" label="自动菜谱研发（花餐厅币）" />
          <BaseSwitch v-model="settings.automation.restaurant_auto_decor" label="金币足够时自动按模板升档重排" />
          <BaseSwitch v-model="settings.automation.restaurant_evict_learner" label="保护期后驱逐偷师收学费" />
          <BaseSwitch v-model="settings.automation.restaurant_friend_clean" label="帮好友清理餐厅垃圾" />
          <BaseSwitch v-model="settings.automation.restaurant_friend_mooch" label="去好友餐厅蹭饭" />
          <BaseSwitch v-model="settings.automation.restaurant_study_dispatch" label="自动派驻好友餐厅学艺" />
        </div>
        <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
          订单结算、清理、领薪、每日免费礼包/分享、任务、信任抽检与学满召回均为零成本操作；自动补菜、菜谱研发、驱逐偷师及好友互动默认关闭，请按需开启。
        </p>
      </div>

      <div v-show="activeSection === 'petTravel'">
        <div class="mb-2 flex items-center gap-2">
          <span class="i-carbon-compass text-base text-amber-500" />
          <h4 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
            宠物旅行自动化
          </h4>
          <span class="text-xs text-gray-400">常驻功能</span>
        </div>
        <div class="grid grid-cols-1 gap-4 md:grid-cols-3">
          <BaseSwitch v-model="settings.automation.pet_travel" label="启用宠物旅行巡查" />
          <BaseSwitch v-model="settings.automation.pet_travel_auto_settle" label="自动领归来结算奖励" />
          <BaseSwitch v-model="settings.automation.pet_travel_auto_letter" label="自动领旅行信件奖励" />
          <BaseSwitch v-model="settings.automation.pet_travel_auto_depart" label="空闲自动派狗出发" />
          <BaseSwitch v-model="settings.automation.pet_travel_auto_swap_guard" label="自动换狗看家（优先换疲劳狗）" />
          <BaseSwitch v-model="settings.automation.pet_travel_auto_buy_food" label="缺食物自动金币购买" />
          <BaseSwitch v-model="settings.automation.pet_travel_auto_toy" label="自动附带背包普通玩具" />
          <BaseSwitch v-model="settings.automation.pet_travel_auto_accept_invite" label="自动接受好友结伴邀请" />
          <BaseSwitch v-model="settings.automation.pet_travel_auto_send_invite" label="出发后自动邀请好友结伴" />
        </div>
        <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
          缺食物自动购买仅限金币（1001）基础食物；钻石（1004）食物严禁自动购买，只支持在「个人 → 宠物旅行」面板手动确认购买。开启「自动换狗看家」后，若选中的宠物正在看家且存在其他可看家宠物，会优先将疲劳中的宠物换上看家以释放原看家犬出发（仅 1 只宠物时不会撤空看家位）。
        </p>
      </div>

      <div v-show="activeSection === 'social'" class="space-y-4">
        <div>
          <div class="mb-2 flex items-center gap-2">
            <span class="i-carbon-user-multiple text-base text-blue-500" />
            <h4 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
              好友农场互动自动化
            </h4>
          </div>
          <div class="mb-3">
            <BaseSwitch v-model="settings.automation.friend" label="启用自动好友农场互动（总开关）" />
          </div>
          <div v-if="settings.automation.friend" class="flex flex-wrap gap-4 rounded bg-blue-50 p-3 text-sm dark:bg-blue-900/20">
            <BaseSwitch v-model="settings.automation.friend_steal" label="自动偷菜" />
            <BaseSwitch v-model="settings.automation.friend_help" label="自动帮忙" />
            <BaseSwitch v-model="settings.automation.friend_bad" label="自动捣乱" />
            <BaseSwitch v-model="settings.automation.friend_golden_bug" label="自动放黄金虫" />
            <BaseSwitch v-model="settings.automation.friend_help_exp_limit" label="经验满只帮护主犬" />
          </div>
          <div v-if="settings.automation.friend && settings.automation.friend_golden_bug" class="grid grid-cols-1 mt-3 gap-3 rounded bg-amber-50 p-3 text-sm md:grid-cols-2 dark:bg-amber-900/20">
            <BaseInput
              v-model.number="settings.goldenBugKeepCount"
              label="黄金虫保留数量"
              type="number"
              min="0"
              max="9999"
            />
            <BaseInput
              v-model.number="settings.goldenBugRoundLimit"
              label="黄金虫单轮上限"
              type="number"
              min="1"
              max="100"
            />
          </div>
          <div v-if="settings.automation.friend" class="mt-3 rounded bg-sky-50 p-3 text-sm dark:bg-sky-900/20">
            <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
              <BaseInput
                v-model.number="settings.autoAcceptFriendMinLevel"
                label="自动通过好友最低等级"
                type="number"
                min="0"
                max="200"
              />
            </div>
            <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
              设为 `0` 表示不限制等级；启用好友相关自动化后，系统会按这里的最低等级自动通过好友申请。
            </p>
          </div>
        </div>

        <div class="border-t border-gray-100 pt-4 dark:border-gray-700">
          <div class="mb-2 flex items-center gap-2">
            <span class="i-carbon-friendship text-base text-pink-500" />
            <h4 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
              密友系统自动化
            </h4>
            <span class="text-xs text-gray-400">帮种 / 帮收 / 等级奖励</span>
          </div>
          <div class="grid grid-cols-1 gap-4 md:grid-cols-3">
            <BaseSwitch v-model="settings.automation.close_friend_auto_claim_reward" label="自动领取密友等级奖励" />
            <BaseSwitch v-model="settings.automation.close_friend_auto_accept_apply" label="自动同意密友建立申请" />
            <BaseSwitch v-model="settings.automation.close_friend_auto_help_plant" label="自动帮密友种地" />
            <BaseSwitch v-model="settings.automation.close_friend_auto_help_harvest" label="自动帮密友收获" />
          </div>
          <div v-if="settings.automation.close_friend_auto_help_plant" class="mt-3 max-w-xs">
            <BaseInput
              v-model.number="settings.closeFriendHelpPlantSeedId"
              label="帮种指定种子 ID（0 = 自动选背包普通单格种子）"
              type="number"
              min="0"
              placeholder="0"
            />
          </div>
          <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
            自动同意申请仅处理“建立密友”申请，绝不会自动同意解除申请；自动帮密友种地会消耗自己背包里的种子（默认优先选低价普通单格种子，避开 2×2 和活动限定种子）。
          </p>
        </div>
      </div>

      <Transition name="fade">
        <div v-if="mysteryShopSettingsVisible" class="fixed inset-0 z-50 grid place-items-center bg-gray-950/45 p-4 backdrop-blur-[2px]" @click.self="mysteryShopSettingsVisible = false">
          <div class="max-w-lg w-full overflow-hidden border border-gray-200 rounded-2xl bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-800">
            <div class="flex items-start justify-between border-b border-gray-100 px-6 py-5 dark:border-gray-700">
              <div>
                <div class="flex items-center gap-2">
                  <span class="inline-grid h-8 w-8 place-items-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-900/30 dark:text-amber-300">
                    <span class="i-carbon-store text-lg" />
                  </span>
                  <h3 class="text-lg text-gray-900 font-semibold dark:text-gray-100">
                    神秘商人自动购买
                  </h3>
                </div>
                <p class="mt-2 text-sm text-gray-500 dark:text-gray-400">
                  选择自动购买时可以使用的货币。
                </p>
              </div>
              <button class="inline-grid h-8 w-8 shrink-0 place-items-center rounded-lg text-gray-400 transition hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700 dark:hover:text-gray-200" type="button" aria-label="关闭" @click="mysteryShopSettingsVisible = false">
                <span class="i-carbon-close text-xl" />
              </button>
            </div>
            <div class="px-6 py-5 space-y-2">
              <div class="flex items-center justify-between gap-4 border border-gray-200 rounded-xl px-4 py-3 dark:border-gray-700">
                <div class="min-w-0 flex items-center gap-3">
                  <span class="inline-grid h-9 w-9 shrink-0 place-items-center rounded-full bg-yellow-50 text-yellow-600 dark:bg-yellow-900/25 dark:text-yellow-300"><span class="i-carbon-currency-dollar text-lg" /></span>
                  <div>
                    <div class="text-sm text-gray-800 font-medium dark:text-gray-100">
                      金币
                    </div><div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                      允许使用金币自动购买
                    </div>
                  </div>
                </div>
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_gold" />
              </div>
              <div class="flex items-center justify-between gap-4 border border-gray-200 rounded-xl px-4 py-3 dark:border-gray-700">
                <div class="min-w-0 flex items-center gap-3">
                  <span class="inline-grid h-9 w-9 shrink-0 place-items-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-900/25 dark:text-blue-300"><span class="i-carbon-ticket text-lg" /></span>
                  <div>
                    <div class="text-sm text-gray-800 font-medium dark:text-gray-100">
                      点券
                    </div><div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                      允许使用点券自动购买
                    </div>
                  </div>
                </div>
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_coupon" />
              </div>
              <div class="flex items-center justify-between gap-4 border border-gray-200 rounded-xl px-4 py-3 dark:border-gray-700">
                <div class="min-w-0 flex items-center gap-3">
                  <span class="inline-grid h-9 w-9 shrink-0 place-items-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-900/25 dark:text-emerald-300"><span class="i-carbon-crop-health text-lg" /></span>
                  <div>
                    <div class="text-sm text-gray-800 font-medium dark:text-gray-100">
                      金豆豆
                    </div><div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                      允许使用金豆豆自动购买
                    </div>
                  </div>
                </div>
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_gold_bean" />
              </div>
            </div>
            <div class="flex justify-end border-t border-gray-100 bg-gray-50/70 px-6 py-4 dark:border-gray-700 dark:bg-gray-900/20">
              <BaseButton class="min-w-24" size="sm" @click="mysteryShopSettingsVisible = false">
                完成
              </BaseButton>
            </div>
          </div>
        </div>
      </Transition>

      <div v-show="activeSection === 'connection'" class="space-y-4">
        <div class="border border-gray-200 rounded bg-gray-50/70 p-3 dark:border-gray-700 dark:bg-gray-900/20">
          <div class="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div class="min-w-0 space-y-2">
              <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span class="inline-flex items-center gap-1.5 text-sm text-gray-900 font-medium dark:text-gray-100">
                  <span class="i-carbon-renew text-base text-gray-500 dark:text-gray-400" />
                  断线自动换 Code 恢复
                </span>
                <BaseSwitch
                  v-model="autoCodeRefresh.enabled"
                  label="启用"
                />
              </div>
              <p class="text-xs text-gray-500 dark:text-gray-400">
                支持微信扫码账号与 Mengka 绑定的 QQ 账号：在线时不会主动换 Code 重启，仅在真实断线后按下方间隔自动重新取码重登。
              </p>
            </div>

            <div class="flex flex-col gap-2 sm:flex-row sm:items-end">
              <BaseInput
                v-model.number="autoCodeRefresh.intervalMinutes"
                class="sm:w-36"
                label="断线重试(分钟)"
                type="number"
                min="1"
                max="1440"
                placeholder="60"
              />
              <BaseButton
                v-if="showRunAutoCodeRefresh"
                variant="secondary"
                size="sm"
                class="h-9 whitespace-nowrap"
                :loading="autoCodeRefreshing"
                :disabled="saving"
                @click="emit('runAutoCodeRefresh')"
              >
                <span class="i-carbon-renew mr-1" />
                手动换 Code 重连
              </BaseButton>
            </div>
          </div>
        </div>

        <div class="border border-gray-200 rounded bg-gray-50/70 p-3 dark:border-gray-700 dark:bg-gray-900/20">
          <div class="space-y-2">
            <span class="inline-flex items-center gap-1.5 text-sm text-gray-900 font-medium dark:text-gray-100">
              <span class="i-carbon-user-access text-base text-gray-500 dark:text-gray-400" />
              被顶号后自定义重登延迟
            </span>
            <div class="flex flex-wrap items-end gap-4">
              <BaseInput
                v-model.number="settings.kickoutRelogin.delayMinutes"
                class="sm:w-40"
                label="重登延迟 (分钟)"
                type="number"
                min="0"
                max="4320"
                placeholder="0=默认规则"
              />
              <div class="flex flex-col gap-1">
                <label class="text-xs text-gray-500 dark:text-gray-400">设置有效期至（过期自动回退默认规则）</label>
                <input
                  v-model="settings.kickoutRelogin.validUntil"
                  type="datetime-local"
                  class="w-44 border border-gray-200 rounded bg-white px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-800 dark:text-white"
                >
              </div>
              <button
                type="button"
                class="rounded bg-gray-100 px-3 py-1.5 text-xs text-gray-600 transition dark:bg-gray-700 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-600"
                @click="addKickoutValidMinutes(360)"
              >
                +6小时
              </button>
              <button
                type="button"
                class="rounded bg-gray-100 px-3 py-1.5 text-xs text-gray-600 transition dark:bg-gray-700 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-600"
                @click="addKickoutValidMinutes(1440)"
              >
                +24小时
              </button>
              <button
                type="button"
                class="rounded bg-gray-100 px-3 py-1.5 text-xs text-gray-600 transition dark:bg-gray-700 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-600"
                @click="settings.kickoutRelogin.validUntil = ''"
              >
                不限期
              </button>
              <p v-if="kickoutValidRemainText" class="text-xs text-orange-500">
                设置剩余有效：{{ kickoutValidRemainText }}
              </p>
            </div>
            <p class="text-xs text-gray-500 dark:text-gray-400">
              留空或填 0 用默认递增退避：5分钟 → 30分钟 → 1小时 → 3小时，当日最多自动接管 5 次。
              设置了延迟且在有效期内时，被顶号后固定按该延迟重登；有效期过了自动回退默认规则。
            </p>
          </div>
        </div>
      </div>

      <div v-show="activeSection === 'farm'" class="space-y-4">
        <div v-if="settings.automation.fertilizer_buy_organic || settings.automation.fertilizer_buy_normal" class="rounded bg-green-50 p-3 text-sm space-y-3 dark:bg-green-900/20">
          <div v-if="settings.automation.fertilizer_buy_organic" class="space-y-2">
            <div class="text-green-700 font-medium dark:text-green-400">
              有机化肥设置
            </div>
            <div class="flex flex-wrap gap-4">
              <BaseInput
                v-model.number="settings.fertilizerBuyOrganicCount"
                label="购买数量"
                type="number"
                min="1"
                max="10000"
              />
              <BaseInput
                v-model.number="settings.fertilizerBuyOrganicThresholdHours"
                label="触发阈值 (小时)"
                type="number"
                min="1"
                max="990"
              />
            </div>
          </div>
          <div v-if="settings.automation.fertilizer_buy_normal" class="space-y-2">
            <div class="text-green-700 font-medium dark:text-green-400">
              无机化肥设置
            </div>
            <div class="flex flex-wrap gap-4">
              <BaseInput
                v-model.number="settings.fertilizerBuyNormalCount"
                label="购买数量"
                type="number"
                min="1"
                max="10000"
              />
              <BaseInput
                v-model.number="settings.fertilizerBuyNormalThresholdHours"
                label="触发阈值 (小时)"
                type="number"
                min="1"
                max="990"
              />
            </div>
          </div>
          <div class="flex flex-wrap gap-4">
            <BaseInput
              v-model.number="settings.fertilizerBuyCheckIntervalMinutes"
              label="检测间隔 (分钟)"
              type="number"
              min="1"
              max="1440"
            />
          </div>
          <p class="text-xs text-gray-500 dark:text-gray-400">
            系统会按照设定的检测间隔定时检测化肥容器剩余量，当低于触发阈值时自动购买。保存设置后会立即检测一次。同时开启两种化肥购买时，优先购买有机化肥。
          </p>
        </div>

        <div class="space-y-3">
          <div class="border border-amber-200 rounded bg-amber-50/60 p-3 dark:border-amber-800/60 dark:bg-amber-900/10">
            <div class="mb-2 text-sm text-amber-800 font-medium dark:text-amber-300">
              施肥范围
            </div>
            <div class="grid grid-cols-2 gap-2 md:grid-cols-4">
              <label
                v-for="option in fertilizerLandTypeOptions"
                :key="option.value"
                class="flex cursor-pointer items-center gap-1.5 rounded bg-white px-2 py-1 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300"
              >
                <input
                  v-model="settings.automation.fertilizer_land_types"
                  :value="option.value"
                  type="checkbox"
                  class="h-3.5 w-3.5"
                >
                <span>{{ option.label }}</span>
              </label>
            </div>
            <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
              施肥前会优先按土地类型过滤，仅对命中范围的地块执行施肥策略。
            </p>
          </div>

          <div class="flex items-center gap-4">
            <BaseSelect
              v-model="settings.automation.fertilizer"
              label="施肥策略"
              :options="fertilizerOptions"
              class="flex-1"
            />
          </div>

          <div class="flex items-center gap-4">
            <BaseSwitch
              v-model="settings.automation.fertilizer_multi_season"
              label="多季补肥"
            />
          </div>

          <div v-if="isFastMatureFertilizerMode(settings.automation.fertilizer)" class="rounded bg-amber-50 p-3 text-sm dark:bg-amber-900/20">
            <div class="mb-2 text-sm text-gray-900 font-medium dark:text-gray-100">
              快成熟判定秒数
            </div>
            <div class="flex flex-wrap items-end gap-4">
              <BaseInput
                v-model.number="settings.automation.fertilizer_smart_seconds"
                label="秒数"
                type="number"
                min="30"
                max="3600"
                class="w-40"
              />
              <span class="pb-2 text-xs text-gray-500 dark:text-gray-400">
                距离成熟时间 ≤ 此秒数时施肥（默认300秒=5分钟）
              </span>
            </div>
          </div>
        </div>
      </div>

      <div class="flex justify-end gap-2 border-t pt-3 dark:border-gray-700">
        <BaseButton
          variant="primary"
          size="sm"
          :loading="saving"
          @click="emit('save')"
        >
          {{ saveLabel }}
        </BaseButton>
      </div>
    </div>
  </div>
</template>
