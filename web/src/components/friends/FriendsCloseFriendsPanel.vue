<script setup lang="ts">
import type { CloseFriendItem, CloseFriendOverview } from '@/stores/friend'
import { computed, ref } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useFriendStore } from '@/stores/friend'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{
  accountId: string
  overview: CloseFriendOverview | null
  loading: boolean
  error: string
  running: boolean
}>()

const emit = defineEmits<{
  refresh: []
}>()

const friendStore = useFriendStore()
const toast = useToastStore()

const RELATION_OPTIONS = [
  { value: 1, label: '恋人' },
  { value: 2, label: '闺蜜' },
  { value: 3, label: '兄弟' },
  { value: 4, label: '死党' },
]

const selectedRelationMap = ref<Record<number, number>>({})
const helpPlantSeedMap = ref<Record<number, number>>({})
const editingRemarkGid = ref<number | null>(null)
const remarkDraft = ref('')
const busyKey = ref('')

const confirmVisible = ref(false)
const confirmMessage = ref('')
const confirmBusy = ref(false)
const pendingConfirm = ref<null | (() => Promise<void>)>(null)

const closeFriends = computed(() => props.overview?.closeFriends || [])
const candidates = computed(() => props.overview?.candidates || [])
const applications = computed(() => props.overview?.applications || [])
const interactions = computed(() => props.overview?.interactions || [])
const claimableCount = computed(() => props.overview?.claimableRewardCount || 0)

function getRelationCount(type: number) {
  return props.overview?.relationCounts?.[String(type)] || 0
}

function getRelationLimit(type: number) {
  return props.overview?.relationLimits?.[String(type)] || 0
}

function getSelectedRelation(gid: number) {
  return selectedRelationMap.value[gid] || 2
}

function setSelectedRelation(gid: number, value: number) {
  selectedRelationMap.value = { ...selectedRelationMap.value, [gid]: value }
}

function getSeedIdForFriend(gid: number) {
  return Number(helpPlantSeedMap.value[gid] || 0)
}

function setSeedIdForFriend(gid: number, value: number) {
  helpPlantSeedMap.value = { ...helpPlantSeedMap.value, [gid]: Math.max(0, Number(value) || 0) }
}

function formatTime(sec: number) {
  if (!sec)
    return '--'
  return new Date(sec * 1000).toLocaleString('zh-CN', { hour12: false })
}

function getCandidateStatusText(item: { intimacy: number, applied: boolean, rejectCooldownUntil: number, canApply: boolean }) {
  if (item.applied)
    return '已发送申请'
  const threshold = props.overview?.intimacyThreshold || 100
  if (item.intimacy < threshold)
    return `亲密度需 ≥ ${threshold}`
  if (!item.canApply && item.rejectCooldownUntil > 0)
    return '对方拒绝冷却中'
  return '可申请绑定'
}

async function runAction(key: string, fn: () => Promise<any>, successMsg?: string) {
  if (!props.accountId || busyKey.value)
    return
  busyKey.value = key
  try {
    const res = await fn()
    if (res?.ok) {
      if (successMsg)
        toast.success(successMsg)
      await friendStore.fetchCloseFriendOverview(props.accountId, true)
      emit('refresh')
    }
    else {
      toast.error(res?.error || '操作失败')
    }
    return res
  }
  finally {
    busyKey.value = ''
  }
}

function startEditRemark(cf: CloseFriendItem) {
  editingRemarkGid.value = cf.gid
  remarkDraft.value = cf.remark || ''
}

async function saveRemark(cf: CloseFriendItem) {
  await runAction(
    `remark_${cf.gid}`,
    () => friendStore.setCloseFriendRemark(props.accountId, cf.gid, remarkDraft.value),
    '备注已更新',
  )
  editingRemarkGid.value = null
}

async function handleTogglePrivilege(cf: CloseFriendItem, field: 'plant' | 'harvest', allow: boolean | undefined) {
  const nextAllow = Boolean(allow)
  const payload = field === 'plant'
    ? { disableHelpPlant: !nextAllow }
    : { disableHelpHarvest: !nextAllow }
  await runAction(
    `priv_${cf.gid}_${field}`,
    () => friendStore.setCloseFriendPrivilege(props.accountId, cf.gid, payload),
    nextAllow ? '已开启对应密友特权' : '已关闭对应密友特权',
  )
}

function confirmDissolve(cf: CloseFriendItem) {
  confirmMessage.value = `确定要与「${cf.name}」（${cf.relationName || '密友'} Lv.${cf.level}）解除密友关系吗？`
  pendingConfirm.value = async () => {
    await runAction(
      `dissolve_${cf.gid}`,
      () => friendStore.dissolveCloseFriend(props.accountId, cf.gid),
      '已处理解除密友请求',
    )
  }
  confirmVisible.value = true
}

async function executeConfirm() {
  if (!pendingConfirm.value)
    return
  confirmBusy.value = true
  try {
    await pendingConfirm.value()
    confirmVisible.value = false
  }
  finally {
    confirmBusy.value = false
    pendingConfirm.value = null
  }
}

async function handleHelpPlant(cf: CloseFriendItem) {
  const seedId = getSeedIdForFriend(cf.gid)
  const res = await runAction(
    `plant_${cf.gid}`,
    () => friendStore.helpPlantCloseFriend(props.accountId, cf.gid, seedId),
  )
  if (res?.ok) {
    const planted = Number(res.data?.plantedCount || 0)
    if (planted > 0)
      toast.success(`已帮 ${cf.name} 种植 ${res.data?.seedName || '作物'} ×${planted}`)
    else if (res.data?.message)
      toast.info(res.data.message)
  }
}

async function handleHelpHarvest(cf: CloseFriendItem) {
  const res = await runAction(
    `harvest_${cf.gid}`,
    () => friendStore.helpHarvestCloseFriend(props.accountId, cf.gid),
  )
  if (res?.ok) {
    const count = Number(res.data?.harvestedCount || 0)
    if (count > 0)
      toast.success(`已帮 ${cf.name} 收获 ${count} 块地`)
    else if (res.data?.message)
      toast.info(res.data.message)
  }
}
</script>

<template>
  <div class="space-y-4">
    <div v-if="!running" class="rounded-lg bg-white p-8 text-center text-gray-500 shadow dark:bg-gray-800 dark:text-gray-400">
      账号未运行，请先启动账号后再查看和管理密友关系。
    </div>

    <template v-else>
      <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-4 shadow dark:bg-gray-800">
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <span
            v-for="opt in RELATION_OPTIONS"
            :key="opt.value"
            class="rounded-full bg-pink-50 px-2.5 py-1 text-pink-700 font-medium dark:bg-pink-900/30 dark:text-pink-300"
          >
            {{ opt.label }} {{ getRelationCount(opt.value) }}/{{ getRelationLimit(opt.value) }}
          </span>
          <span class="rounded-full bg-gray-100 px-2.5 py-1 text-gray-600 dark:bg-gray-700 dark:text-gray-300">
            建立门槛：亲密度 ≥ {{ overview?.intimacyThreshold || 100 }}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            v-if="claimableCount > 0"
            type="button"
            class="rounded-lg bg-amber-500 px-3 py-1.5 text-xs text-white font-medium transition hover:bg-amber-600 disabled:opacity-50"
            :disabled="!!busyKey"
            @click="runAction('claim_all', () => friendStore.claimCloseFriendReward(accountId), '已一键领取密友等级奖励')"
          >
            一键领奖 ({{ claimableCount }})
          </button>
          <button
            type="button"
            class="rounded-lg bg-gray-100 px-3 py-1.5 text-xs text-gray-700 font-medium transition dark:bg-gray-700 hover:bg-gray-200 dark:text-gray-200 disabled:opacity-50 dark:hover:bg-gray-600"
            :disabled="loading"
            @click="friendStore.fetchCloseFriendOverview(accountId, true)"
          >
            {{ loading ? '刷新中...' : '刷新密友数据' }}
          </button>
        </div>
      </div>

      <div v-if="error" class="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-300">
        {{ error }}
      </div>

      <!-- 待处理密友申请 -->
      <div v-if="applications.length > 0" class="rounded-xl bg-white p-4 shadow space-y-3 dark:bg-gray-800">
        <div class="flex items-center gap-2 text-sm text-gray-900 font-semibold dark:text-gray-100">
          <span class="i-carbon-notification text-pink-500" />
          待处理申请 ({{ applications.length }})
        </div>
        <div class="space-y-2">
          <div
            v-for="appItem in applications"
            :key="`${appItem.gid}_${appItem.applyType}`"
            class="flex flex-wrap items-center justify-between gap-3 border border-gray-200 rounded-lg p-3 dark:border-gray-700"
          >
            <div class="flex items-center gap-3">
              <div class="h-9 w-9 flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700">
                <img v-if="appItem.avatarUrl" :src="appItem.avatarUrl" :alt="appItem.name" class="h-full w-full object-cover">
                <span v-else class="i-carbon-user text-gray-400" />
              </div>
              <div>
                <div class="flex items-center gap-2 text-sm text-gray-800 font-medium dark:text-gray-100">
                  <span>{{ appItem.name }}</span>
                  <span class="rounded bg-pink-100 px-1.5 py-0.5 text-xs text-pink-700 dark:bg-pink-900/30 dark:text-pink-300">
                    {{ appItem.applyTypeLabel }} · {{ appItem.relationName || '密友' }}
                  </span>
                </div>
                <div class="text-xs text-gray-400">
                  GID {{ appItem.gid }} · Lv.{{ appItem.playerLevel }} · {{ formatTime(appItem.appliedAt) }}
                </div>
              </div>
            </div>
            <div class="flex gap-2">
              <button
                type="button"
                class="rounded bg-emerald-600 px-3 py-1.5 text-xs text-white transition hover:bg-emerald-700 disabled:opacity-50"
                :disabled="!!busyKey"
                @click="runAction(`accept_${appItem.gid}`, () => friendStore.acceptCloseFriend(accountId, appItem.gid, appItem.applyType), '已同意密友申请')"
              >
                同意
              </button>
              <button
                type="button"
                class="rounded bg-gray-200 px-3 py-1.5 text-xs text-gray-700 transition dark:bg-gray-700 hover:bg-gray-300 dark:text-gray-200 disabled:opacity-50"
                :disabled="!!busyKey"
                @click="runAction(`reject_${appItem.gid}`, () => friendStore.rejectCloseFriend(accountId, appItem.gid, appItem.applyType), '已拒绝密友申请')"
              >
                拒绝
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 我的密友列表 -->
      <div class="rounded-xl bg-white p-4 shadow space-y-3 dark:bg-gray-800">
        <div class="flex items-center justify-between">
          <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
            我的密友 ({{ closeFriends.length }})
          </h3>
          <span class="text-xs text-gray-400">
            关系升级后解锁帮种地与帮收获特权
          </span>
        </div>

        <div v-if="closeFriends.length === 0" class="py-6 text-center text-sm text-gray-400">
          暂无已绑定密友，可从下方候选人列表发起申请（需亲密度 ≥ 100）。
        </div>

        <div v-else class="grid gap-3 lg:grid-cols-2">
          <div
            v-for="cf in closeFriends"
            :key="cf.gid"
            class="border border-gray-200 rounded-xl p-4 space-y-3 dark:border-gray-700"
          >
            <div class="flex items-start justify-between gap-3">
              <div class="flex items-center gap-3">
                <div class="h-11 w-11 flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700">
                  <img v-if="cf.avatarUrl" :src="cf.avatarUrl" :alt="cf.name" class="h-full w-full object-cover">
                  <span v-else class="i-carbon-user text-lg text-gray-400" />
                </div>
                <div>
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="text-sm text-gray-900 font-semibold dark:text-gray-100">{{ cf.name }}</span>
                    <span class="rounded bg-pink-100 px-1.5 py-0.5 text-xs text-pink-700 font-medium dark:bg-pink-900/30 dark:text-pink-300">
                      {{ cf.relationName || '密友' }} Lv.{{ cf.level }}
                    </span>
                    <span v-if="cf.remark" class="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                      {{ cf.remark }}
                    </span>
                  </div>
                  <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                    亲密度 {{ cf.intimacy }} · 本周剩余可加 {{ cf.weekIntimacyRemain }} · 相伴 {{ cf.socialStats.closeFriendDays }} 天
                  </div>
                </div>
              </div>

              <button
                v-if="cf.rewardClaimable"
                type="button"
                class="shrink-0 rounded bg-amber-500 px-2.5 py-1 text-xs text-white font-medium hover:bg-amber-600"
                :disabled="!!busyKey"
                @click="runAction(`claim_${cf.gid}`, () => friendStore.claimCloseFriendReward(accountId, { gid: cf.gid }), '已领取密友等级奖励')"
              >
                领奖励
              </button>
            </div>

            <div class="flex flex-wrap items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
              <span>帮忙 {{ cf.socialStats.totalHelpCount }}</span>
              <span>偷菜 {{ cf.socialStats.totalStealItemNum }}</span>
              <span>玩家 Lv.{{ cf.playerLevel }}</span>
              <span>GID {{ cf.gid }}</span>
            </div>

            <div class="flex flex-wrap items-center gap-4 border-t border-gray-100 pt-2.5 dark:border-gray-700">
              <BaseSwitch
                :model-value="cf.privilegeSetting.allowHelpPlant"
                label="允许Ta帮我种地"
                @update:model-value="(val: boolean | undefined) => handleTogglePrivilege(cf, 'plant', val)"
              />
              <BaseSwitch
                :model-value="cf.privilegeSetting.allowHelpHarvest"
                label="允许Ta帮我收获"
                @update:model-value="(val: boolean | undefined) => handleTogglePrivilege(cf, 'harvest', val)"
              />
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-2.5 dark:border-gray-700">
              <div class="flex flex-wrap items-center gap-2">
                <input
                  :value="getSeedIdForFriend(cf.gid)"
                  type="number"
                  min="0"
                  placeholder="种子ID(0=自动)"
                  title="指定帮种种子 ID，0 表示自动从自己背包挑选普通单格种子"
                  class="w-28 border border-gray-300 rounded bg-white px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                  @input="setSeedIdForFriend(cf.gid, Number(($event.target as HTMLInputElement).value))"
                >
                <button
                  type="button"
                  class="rounded bg-emerald-600 px-2.5 py-1 text-xs text-white transition hover:bg-emerald-700 disabled:opacity-50"
                  :disabled="!!busyKey"
                  @click="handleHelpPlant(cf)"
                >
                  帮Ta种地
                </button>
                <button
                  type="button"
                  class="rounded bg-amber-600 px-2.5 py-1 text-xs text-white transition hover:bg-amber-700 disabled:opacity-50"
                  :disabled="!!busyKey"
                  @click="handleHelpHarvest(cf)"
                >
                  帮Ta收获
                </button>
              </div>

              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="rounded bg-gray-100 px-2.5 py-1 text-xs text-gray-600 transition dark:bg-gray-700 hover:bg-gray-200 dark:text-gray-200"
                  @click="startEditRemark(cf)"
                >
                  改称呼
                </button>
                <button
                  type="button"
                  class="rounded bg-red-50 px-2.5 py-1 text-xs text-red-600 transition dark:bg-red-900/20 hover:bg-red-100 dark:text-red-400"
                  :disabled="!!busyKey"
                  @click="confirmDissolve(cf)"
                >
                  解除
                </button>
              </div>
            </div>

            <div v-if="editingRemarkGid === cf.gid" class="flex items-center gap-2 pt-1">
              <input
                v-model="remarkDraft"
                type="text"
                maxlength="24"
                placeholder="输入密友称呼/备注..."
                class="flex-1 border border-gray-300 rounded px-2.5 py-1 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
              >
              <button
                type="button"
                class="rounded bg-blue-600 px-2.5 py-1 text-xs text-white hover:bg-blue-700"
                @click="saveRemark(cf)"
              >
                保存
              </button>
              <button
                type="button"
                class="rounded bg-gray-200 px-2.5 py-1 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-300"
                @click="editingRemarkGid = null"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 候选人列表（亲密度查看与申请绑定） -->
      <div class="rounded-xl bg-white p-4 shadow space-y-3 dark:bg-gray-800">
        <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
          密友候选人 ({{ candidates.length }})
        </h3>
        <div v-if="candidates.length === 0" class="py-4 text-center text-sm text-gray-400">
          暂无可展示的密友候选人（互相偷菜、帮忙互动可提升亲密度）。
        </div>
        <div v-else class="grid gap-2.5 md:grid-cols-2">
          <div
            v-for="cand in candidates"
            :key="cand.gid"
            class="flex flex-wrap items-center justify-between gap-2 border border-gray-200 rounded-lg p-3 dark:border-gray-700"
          >
            <div class="min-w-0 flex items-center gap-2.5">
              <div class="h-9 w-9 flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700">
                <img v-if="cand.avatarUrl" :src="cand.avatarUrl" :alt="cand.name" class="h-full w-full object-cover">
                <span v-else class="i-carbon-user text-gray-400" />
              </div>
              <div class="min-w-0">
                <div class="truncate text-sm text-gray-800 font-medium dark:text-gray-100">
                  {{ cand.name }}
                </div>
                <div class="text-xs text-gray-500 dark:text-gray-400">
                  亲密度 <span class="text-pink-600 font-semibold dark:text-pink-400">{{ cand.intimacy }}</span> · Lv.{{ cand.playerLevel }} · {{ getCandidateStatusText(cand) }}
                </div>
              </div>
            </div>

            <div class="flex items-center gap-1.5">
              <select
                :value="getSelectedRelation(cand.gid)"
                class="border border-gray-300 rounded bg-white px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                :disabled="!cand.canApply || !!busyKey"
                @change="setSelectedRelation(cand.gid, Number(($event.target as HTMLSelectElement).value))"
              >
                <option v-for="opt in RELATION_OPTIONS" :key="opt.value" :value="opt.value">
                  {{ opt.label }}
                </option>
              </select>
              <button
                type="button"
                class="rounded bg-pink-600 px-2.5 py-1 text-xs text-white transition disabled:cursor-not-allowed hover:bg-pink-700 disabled:opacity-50"
                :disabled="!cand.canApply || !!busyKey"
                @click="runAction(`apply_${cand.gid}`, () => friendStore.applyCloseFriend(accountId, cand.gid, getSelectedRelation(cand.gid)), '已发送密友申请')"
              >
                {{ cand.applied ? '已申请' : '申请绑定' }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 密友互助记录 -->
      <div v-if="interactions.length > 0" class="rounded-xl bg-white p-4 shadow space-y-2.5 dark:bg-gray-800">
        <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
          密友互助动态 ({{ interactions.length }})
        </h3>
        <div class="divide-y divide-gray-100 dark:divide-gray-700">
          <div
            v-for="(rec, idx) in interactions.slice(0, 30)"
            :key="`${rec.gid}_${rec.time}_${idx}`"
            class="flex items-center justify-between py-2 text-xs"
          >
            <div class="text-gray-700 dark:text-gray-300">
              <span class="font-medium">{{ rec.nickname || `GID:${rec.gid}` }}</span>
              <span v-if="rec.relationName" class="ml-1 rounded bg-pink-50 px-1.5 py-0.5 text-pink-600 dark:bg-pink-900/30 dark:text-pink-300">{{ rec.relationName }}</span>
              <span class="ml-2 text-gray-500 dark:text-gray-400">
                互助类型 #{{ rec.interactType }} ×{{ rec.count }}
                <template v-if="rec.helpPlantCoinValue > 0">（帮种收益 {{ rec.helpPlantCoinValue }} 金币）</template>
              </span>
            </div>
            <span class="text-gray-400">{{ formatTime(rec.time) }}</span>
          </div>
        </div>
      </div>
    </template>

    <ConfirmModal
      :show="confirmVisible"
      :loading="confirmBusy"
      title="解除密友关系"
      :message="confirmMessage"
      @confirm="executeConfirm"
      @close="!confirmBusy && (confirmVisible = false)"
      @cancel="!confirmBusy && (confirmVisible = false)"
    />
  </div>
</template>
