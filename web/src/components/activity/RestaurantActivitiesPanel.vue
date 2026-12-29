<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountStore } from '@/stores/account'
import { useRestaurantStore } from '@/stores/restaurant'
import { useSettingStore } from '@/stores/setting'
import { useToastStore } from '@/stores/toast'

export type RestaurantActivitySubKey = 'all' | 'opening-signin' | 'boom-plan' | 'reunion' | 'newbie-redpack'

const props = withDefaults(defineProps<{
  activeSubKey?: RestaurantActivitySubKey
}>(), {
  activeSubKey: 'all',
})

const accountStore = useAccountStore()
const restaurantStore = useRestaurantStore()
const settingStore = useSettingStore()
const toast = useToastStore()

const { currentAccountId } = storeToRefs(accountStore)
const { activities, subLoading, operating, error } = storeToRefs(restaurantStore)
const { settings } = storeToRefs(settingStore)

const togglingKey = ref('')
const reunionRelations = ref<{
  inviter: { gid: number, name: string, level: number } | null
  invitees: Array<{ gid: number, name: string, level: number, restaurantLevel: number }>
  returnable: Array<{ gid: number, name: string, level: number, offlineDays: number }>
} | null>(null)

function isAutoEnabled(key: string, defaultOn = true) {
  const auto = (settings.value?.automation || {}) as Record<string, any>
  return defaultOn ? auto[key] !== false : auto[key] === true
}

async function toggleAuto(key: string, value?: boolean) {
  if (!currentAccountId.value)
    return
  const next = Boolean(value)
  togglingKey.value = key
  try {
    const res = await settingStore.updateAutomation(String(currentAccountId.value), { [key]: next })
    if (!res.ok)
      toast.error(res.error || '自动开关保存失败')
  }
  finally {
    togglingKey.value = ''
  }
}

function formatRewards(items?: Array<{ id: number, count: number, name?: string }>) {
  if (!items || !items.length)
    return '无'
  return items.map(i => `${i.name || `#${i.id}`}×${i.count}`).join('、')
}

async function runClaimAction(body: Record<string, any>, label: string) {
  if (!currentAccountId.value)
    return
  const res = await restaurantStore.runSubAction(
    String(currentAccountId.value),
    'activities',
    '/api/restaurant/activities/claim',
    body,
    {},
  )
  if (!res) {
    toast.error(error.value || `${label}失败`)
    return
  }
  toast.success(`${label}已执行`)
}

async function claimAllRestaurantActivities() {
  if (!currentAccountId.value)
    return
  const res = await restaurantStore.operate(String(currentAccountId.value), 'activities')
  await restaurantStore.fetchSubPanel(String(currentAccountId.value), 'activities')
  if (!res) {
    toast.error(error.value || '一键领奖失败')
    return
  }
  const count = Array.isArray(res.actions) ? res.actions.length : 0
  toast.success(count > 0 ? `餐厅活动领奖完成（执行 ${count} 项）` : '当前暂无可领取的餐厅活动奖励')
}

async function loadReunionRelations() {
  if (!currentAccountId.value)
    return
  const res = await restaurantStore.callPost(
    String(currentAccountId.value),
    '/api/restaurant/activities/claim',
    { action: 'relations' },
  )
  if (!res) {
    toast.error(error.value || '读取邀请关系失败')
    return
  }
  reunionRelations.value = res
}

const showSignin = computed(() => props.activeSubKey === 'all' || props.activeSubKey === 'opening-signin')
const showBoomPlan = computed(() => props.activeSubKey === 'all' || props.activeSubKey === 'boom-plan')
const showReunion = computed(() => props.activeSubKey === 'all' || props.activeSubKey === 'reunion')
const showNewbieRedpack = computed(() => props.activeSubKey === 'all' || props.activeSubKey === 'newbie-redpack')

watch(currentAccountId, () => {
  reunionRelations.value = null
})
</script>

<template>
  <div class="space-y-4">
    <!-- 餐厅活动板块顶部汇总栏 -->
    <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-50/80 px-4 py-3 dark:bg-amber-900/20">
      <div class="flex items-center gap-2 text-xs text-amber-900 dark:text-amber-200">
        <span class="rounded-md bg-amber-500 px-2 py-0.5 text-[11px] text-white font-semibold">餐厅模块专属活动</span>
        <span>此处仅展示并控制「餐厅」板块旗下的限时与开店活动，不与农场或宠物旅行混淆。</span>
      </div>
      <div class="flex items-center gap-2">
        <BaseButton
          size="sm"
          variant="primary"
          :loading="operating || subLoading"
          @click="claimAllRestaurantActivities"
        >
          一键领取全部餐厅活动奖励
        </BaseButton>
      </div>
    </div>

    <div v-if="subLoading && !activities" class="rounded-xl bg-white p-10 text-center text-sm text-gray-500 shadow-sm dark:bg-gray-800">
      正在读取餐厅活动数据...
    </div>

    <template v-else>
      <!-- 1. 开业大吉（client_id = 301） -->
      <div v-if="showSignin" class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="flex items-center gap-2">
              <span class="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800 font-medium dark:bg-amber-900/40 dark:text-amber-200">餐厅活动</span>
              <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
                {{ activities?.openingSignin?.name || '开业大吉 · 餐厅七日签到' }}
              </h3>
            </div>
            <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {{ activities?.openingSignin?.found ? (activities.openingSignin.open ? `可领 ${activities.openingSignin.claimableCount} 项` : '活动未开启或已结束') : '当前未检测到该活动（可能尚未开通餐厅或活动已结束）' }}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <BaseSwitch
              :model-value="isAutoEnabled('restaurant_activity_signin', true)"
              :disabled="togglingKey === 'restaurant_activity_signin'"
              label="自动签到"
              @update:model-value="v => toggleAuto('restaurant_activity_signin', v)"
            />
            <BaseButton
              size="sm"
              variant="primary"
              :loading="operating"
              :disabled="!activities?.openingSignin?.claimableCount"
              @click="runClaimAction({ action: 'claim_signin' }, '开业大吉签到领奖')"
            >
              立即签到领奖
            </BaseButton>
          </div>
        </div>
        <div v-if="activities?.openingSignin?.days?.length" class="grid grid-cols-2 mt-3 gap-2 sm:grid-cols-4">
          <div
            v-for="d in activities.openingSignin.days"
            :key="d.day"
            class="border border-gray-100 rounded-lg p-2.5 text-xs dark:border-gray-700"
          >
            <div class="flex items-center justify-between">
              <span class="text-gray-800 font-medium dark:text-gray-200">第 {{ d.day }} 天</span>
              <span :class="d.claimed ? 'text-green-600' : (d.claimable ? 'text-amber-600 font-semibold' : 'text-gray-400')">
                {{ d.claimed ? '已领' : (d.claimable ? '可领' : '未解锁') }}
              </span>
            </div>
            <div class="mt-1 text-gray-500 dark:text-gray-400">
              {{ formatRewards(d.rewards) }}
            </div>
          </div>
        </div>
      </div>

      <!-- 2. 爆单计划（client_id = 222） -->
      <div v-if="showBoomPlan" class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="flex items-center gap-2">
              <span class="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800 font-medium dark:bg-amber-900/40 dark:text-amber-200">餐厅活动</span>
              <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
                {{ activities?.boomPlan?.name || '爆单计划 · 餐厅成长基金' }}
              </h3>
            </div>
            <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
              <template v-if="activities?.boomPlan?.found">
                等级 Lv.{{ activities.boomPlan.level || 0 }} · 积分 {{ activities.boomPlan.score || 0 }} · {{ activities.boomPlan.unlocked ? '已解锁进阶' : '免费档模式（不消耗钻石）' }}
              </template>
              <template v-else>
                当前未检测到该活动
              </template>
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <BaseSwitch
              :model-value="isAutoEnabled('restaurant_activity_boom_plan', true)"
              :disabled="togglingKey === 'restaurant_activity_boom_plan'"
              label="自动领免费奖励"
              @update:model-value="v => toggleAuto('restaurant_activity_boom_plan', v)"
            />
            <BaseButton
              size="sm"
              variant="primary"
              :loading="operating"
              :disabled="!activities?.boomPlan?.claimableCount"
              @click="runClaimAction({ action: 'claim_boom_plan' }, '爆单计划一键领奖')"
            >
              一键领奖 ({{ activities?.boomPlan?.claimableCount || 0 }})
            </BaseButton>
          </div>
        </div>
        <div v-if="activities?.boomPlan?.tiers?.length" class="mt-3 max-h-64 overflow-y-auto pr-1 space-y-2">
          <div
            v-for="tier in activities.boomPlan.tiers"
            :key="`${tier.groupId || 0}-${tier.tierId}`"
            class="flex flex-wrap items-center justify-between gap-2 border border-gray-100 rounded-lg px-3 py-2 text-xs dark:border-gray-700"
          >
            <div>
              <span class="text-gray-800 font-medium dark:text-gray-200">档位 #{{ tier.tierId }}</span>
              <span class="ml-2 text-gray-500 dark:text-gray-400">免费：{{ formatRewards(tier.freeRewards) }}</span>
              <span v-if="tier.paidRewards?.length" class="ml-2 text-amber-600 dark:text-amber-300">进阶：{{ formatRewards(tier.paidRewards) }}</span>
            </div>
            <BaseButton
              v-if="tier.claimable"
              size="sm"
              variant="secondary"
              :loading="operating"
              @click="runClaimAction({ action: 'claim_boom_plan', tierId: tier.tierId }, `领取爆单档位 #${tier.tierId}`)"
            >
              领取
            </BaseButton>
            <span v-else class="text-gray-400">
              {{ tier.freeClaimed ? '已领免费' : (tier.reached ? '已达标' : '未达标') }}
            </span>
          </div>
        </div>

        <div v-if="activities?.boomPlan?.pendingGifts?.length" class="mt-3 border-t border-gray-100 pt-3 space-y-2 dark:border-gray-700">
          <div class="text-xs text-gray-600 font-medium dark:text-gray-300">
            待处理好友赠礼 ({{ activities.boomPlan.pendingGifts.length }})
          </div>
          <div
            v-for="gift in activities.boomPlan.pendingGifts"
            :key="gift.giftId"
            class="flex flex-wrap items-center justify-between gap-2 border border-amber-200 rounded-lg bg-amber-50/50 px-3 py-2 text-xs dark:border-amber-800 dark:bg-amber-900/10"
          >
            <span>来自 {{ gift.senderName }} 的爆单计划赠礼（分组 {{ gift.grantGroupIds.join(',') || '-' }}）</span>
            <div class="flex gap-1.5">
              <BaseButton
                size="sm"
                variant="primary"
                :loading="operating"
                @click="runClaimAction({ action: 'resolve_gift', giftId: gift.giftId, accept: true }, '接收爆单赠礼')"
              >
                接收
              </BaseButton>
              <BaseButton
                size="sm"
                variant="secondary"
                :loading="operating"
                @click="runClaimAction({ action: 'resolve_gift', giftId: gift.giftId, accept: false }, '拒绝爆单赠礼')"
              >
                拒绝
              </BaseButton>
            </div>
          </div>
        </div>
      </div>

      <!-- 3. 餐厅相聚（client_id = 311 / 312） -->
      <div v-if="showReunion" class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="flex items-center gap-2">
              <span class="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800 font-medium dark:bg-amber-900/40 dark:text-amber-200">餐厅活动</span>
              <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
                {{ activities?.reunion?.name || '餐厅相聚' }}
              </h3>
            </div>
            <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {{ activities?.reunion?.found ? `有效邀请 ${activities.reunion.validInvites || 0} 人 · 可领 ${activities.reunion.claimableCount} 项` : '当前未检测到该活动' }}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <BaseSwitch
              :model-value="isAutoEnabled('restaurant_activity_reunion', true)"
              :disabled="togglingKey === 'restaurant_activity_reunion'"
              label="自动领福利"
              @update:model-value="v => toggleAuto('restaurant_activity_reunion', v)"
            />
            <BaseButton
              v-if="activities?.reunion?.found"
              size="sm"
              variant="secondary"
              :loading="operating"
              @click="loadReunionRelations"
            >
              邀请关系/可召回好友
            </BaseButton>
            <BaseButton
              v-if="activities?.reunion?.canClaimSelf"
              size="sm"
              variant="secondary"
              :loading="operating"
              @click="runClaimAction({ action: 'claim_reunion_self' }, '领取餐厅相聚新手/回归福利')"
            >
              领自身福利
            </BaseButton>
            <BaseButton
              size="sm"
              variant="primary"
              :loading="operating"
              :disabled="!activities?.reunion?.claimableTierIds?.length"
              @click="runClaimAction({ action: 'claim_reunion_all' }, '领取餐厅相聚档位奖励')"
            >
              领取档位奖励 ({{ activities?.reunion?.claimableTierIds?.length || 0 }})
            </BaseButton>
          </div>
        </div>
        <div v-if="activities?.reunion?.tiers?.length" class="mt-3 space-y-2">
          <div
            v-for="tier in activities.reunion.tiers"
            :key="tier.tierId"
            class="flex items-center justify-between border border-gray-100 rounded-lg px-3 py-2 text-xs dark:border-gray-700"
          >
            <div>
              <span class="text-gray-800 font-medium dark:text-gray-200">档位 #{{ tier.tierId }}</span>
              <span class="ml-2 text-gray-500 dark:text-gray-400">进度 {{ tier.progress }}/{{ tier.requiredInvites }}</span>
              <span class="ml-2 text-gray-600 dark:text-gray-300">{{ formatRewards(tier.rewards) }}</span>
            </div>
            <span :class="tier.claimed ? 'text-green-600' : (tier.claimable ? 'text-amber-600 font-semibold' : 'text-gray-400')">
              {{ tier.claimed ? '已领取' : (tier.claimable ? '可领取' : '进行中') }}
            </span>
          </div>
        </div>
        <div v-if="reunionRelations" class="mt-3 border-t border-gray-100 pt-3 text-xs space-y-2 dark:border-gray-700">
          <div v-if="reunionRelations.inviter" class="text-gray-700 dark:text-gray-300">
            我的邀请人：<strong>{{ reunionRelations.inviter.name }}</strong>（Lv.{{ reunionRelations.inviter.level }}）
          </div>
          <div>
            <div class="mb-1 text-gray-500 dark:text-gray-400">
              已邀请好友 ({{ reunionRelations.invitees.length }})
            </div>
            <div v-if="reunionRelations.invitees.length" class="flex flex-wrap gap-2">
              <span v-for="inv in reunionRelations.invitees" :key="inv.gid" class="rounded bg-gray-100 px-2 py-1 dark:bg-gray-700">
                {{ inv.name }} · 农场Lv.{{ inv.level }} / 餐厅Lv.{{ inv.restaurantLevel }}
              </span>
            </div>
            <div v-else class="text-gray-400">
              暂无已邀请记录
            </div>
          </div>
          <div>
            <div class="mb-1 text-gray-500 dark:text-gray-400">
              可召回离线好友 ({{ reunionRelations.returnable.length }})
            </div>
            <div v-if="reunionRelations.returnable.length" class="flex flex-wrap gap-2">
              <span v-for="ret in reunionRelations.returnable" :key="ret.gid" class="rounded bg-amber-50 px-2 py-1 text-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
                {{ ret.name }}（离线 {{ ret.offlineDays }} 天）
              </span>
            </div>
            <div v-else class="text-gray-400">
              暂无可召回离线好友
            </div>
          </div>
        </div>
      </div>

      <!-- 4. 新手红包（client_id = 312） -->
      <div v-if="showNewbieRedpack" class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="flex items-center gap-2">
              <span class="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800 font-medium dark:bg-amber-900/40 dark:text-amber-200">餐厅活动</span>
              <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
                {{ activities?.newbieRedpack?.name || '新手红包' }}
              </h3>
            </div>
            <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {{ activities?.newbieRedpack?.found ? (activities.newbieRedpack.open ? `可领 ${activities.newbieRedpack.claimableCount} 项` : '活动未开启或已结束') : '当前未检测到该活动' }}
            </p>
          </div>
          <BaseButton
            size="sm"
            variant="primary"
            :loading="operating"
            :disabled="!activities?.newbieRedpack?.claimableCount"
            @click="runClaimAction({ action: 'claim_newbie_redpack' }, '领取新手红包')"
          >
            领取新手红包 ({{ activities?.newbieRedpack?.claimableCount || 0 }})
          </BaseButton>
        </div>
        <div v-if="activities?.newbieRedpack?.tasks?.length" class="mt-3 space-y-2">
          <div
            v-for="tk in activities.newbieRedpack.tasks"
            :key="tk.taskId"
            class="flex flex-wrap items-center justify-between gap-2 border border-gray-100 rounded-lg px-3 py-2 text-xs dark:border-gray-700"
          >
            <div>
              <span class="text-gray-800 font-medium dark:text-gray-200">{{ tk.desc }}</span>
              <span class="ml-2 text-gray-500 dark:text-gray-400">进度 {{ tk.progress }}/{{ tk.target }}</span>
              <span class="ml-2 text-gray-600 dark:text-gray-300">{{ formatRewards(tk.rewards) }}</span>
            </div>
            <BaseButton
              v-if="tk.claimable"
              size="sm"
              variant="secondary"
              :loading="operating"
              @click="runClaimAction({ action: 'claim_newbie_redpack', taskId: tk.taskId }, '领取新手红包任务')"
            >
              领取
            </BaseButton>
            <span v-else :class="tk.claimed ? 'text-green-600' : 'text-gray-400'">
              {{ tk.claimed ? '已领取' : '进行中' }}
            </span>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
