<script setup lang="ts">
import type { CloseFriendItem, CloseFriendOverview, IntimacyItemStatus, IntimacyWeeklyLimit } from '@/stores/friend'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import api from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountStore } from '@/stores/account'
import { useFriendStore } from '@/stores/friend'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{
  accountId: string
  overview: CloseFriendOverview | null
  loading: boolean
  error: string
  running: boolean
  preselectFriendGid?: number
  preselectItemId?: number
}>()

const emit = defineEmits<{
  refresh: []
}>()

const accountStore = useAccountStore()
const friendStore = useFriendStore()
const statusStore = useStatusStore()
const toast = useToastStore()
const { currentAccount } = storeToRefs(accountStore)
const { friends: allFriendsList } = storeToRefs(friendStore)
const { status } = storeToRefs(statusStore)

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
const confirmTitle = ref('解除密友关系')
const confirmMessage = ref('')
const confirmBusy = ref(false)
const pendingConfirm = ref<null | (() => Promise<void>)>(null)

// 亲密道具使用台状态
const workbenchRef = ref<HTMLElement | null>(null)
const showAllIntimacyItems = ref(false)
const selectedItemId = ref<number>(0)
const selectedTargetGid = ref<number>(0)
const targetSearch = ref('')
const itemUseCount = ref<number>(1)
const useSelfFarm = ref(false)
const weeklyLimitInfo = ref<IntimacyWeeklyLimit | null>(null)
const weeklyLimitLoading = ref(false)
const sendingItem = ref(false)

const closeFriends = computed(() => props.overview?.closeFriends || [])
const candidates = computed(() => props.overview?.candidates || [])
const applications = computed(() => props.overview?.applications || [])
const interactions = computed(() => props.overview?.interactions || [])
const claimableCount = computed(() => props.overview?.claimableRewardCount || 0)
const intimacyItems = computed<IntimacyItemStatus[]>(() => props.overview?.intimacyItems || [])
const intimacySummary = computed(() => props.overview?.intimacyItemSummary || { ownedKinds: 0, ownedTotalCount: 0, dailyUpdatedAt: 0 })
const selfGid = computed(() => Number(status.value?.status?.gid || currentAccount.value?.gid || 0))

const visibleIntimacyItems = computed(() => {
  if (showAllIntimacyItems.value)
    return intimacyItems.value
  const owned = intimacyItems.value.filter(it => it.count > 0)
  return owned.length > 0 ? owned : intimacyItems.value
})

const selectedIntimacyItem = computed(() =>
  intimacyItems.value.find(it => it.id === selectedItemId.value)
  || visibleIntimacyItems.value[0]
  || null,
)

interface TargetFriendOption {
  gid: number
  name: string
  intimacy: number
  tag: string
}

const targetFriendOptions = computed<TargetFriendOption[]>(() => {
  const map = new Map<number, TargetFriendOption>()
  for (const cf of closeFriends.value) {
    if (!cf.gid || cf.gid === selfGid.value)
      continue
    map.set(cf.gid, {
      gid: cf.gid,
      name: cf.remark || cf.name || `GID:${cf.gid}`,
      intimacy: cf.intimacy,
      tag: `${cf.relationName || '密友'} Lv.${cf.level}`,
    })
  }
  for (const cand of candidates.value) {
    if (!cand.gid || cand.gid === selfGid.value)
      continue
    if (!map.has(cand.gid)) {
      map.set(cand.gid, {
        gid: cand.gid,
        name: cand.name || `GID:${cand.gid}`,
        intimacy: cand.intimacy,
        tag: '候选',
      })
    }
  }
  for (const fr of allFriendsList.value || []) {
    const gid = Number(fr?.gid || 0)
    if (!gid || gid === selfGid.value)
      continue
    const intimacy = Number(fr?.intimacyRelation?.intimacy || 0)
    if (!map.has(gid)) {
      map.set(gid, {
        gid,
        name: fr?.name || `GID:${gid}`,
        intimacy,
        tag: fr?.intimacyRelation?.relationName || (intimacy > 0 ? '好友' : ''),
      })
    }
  }
  const kw = targetSearch.value.trim().toLowerCase()
  const list = Array.from(map.values())
  const filtered = kw
    ? list.filter(it => it.name.toLowerCase().includes(kw) || String(it.gid).includes(kw))
    : list
  return filtered.sort((a, b) => (b.intimacy - a.intimacy) || a.name.localeCompare(b.name, 'zh-CN'))
})

const selectedTargetFriend = computed(() =>
  targetFriendOptions.value.find(it => it.gid === selectedTargetGid.value)
  || null,
)

const maxLandUseCount = computed(() => {
  const item = selectedIntimacyItem.value
  if (!item || item.scope !== 'friend_land')
    return 1
  return Math.max(1, Math.min(24, item.count || 1))
})

watch(visibleIntimacyItems, (list) => {
  if (!list.length)
    return
  if (!list.some(it => it.id === selectedItemId.value)) {
    const owned = list.find(it => it.count > 0)
    selectedItemId.value = (owned || list[0])!.id
  }
}, { immediate: true })

watch(targetFriendOptions, (list) => {
  if (!list.length)
    return
  if (selectedTargetGid.value <= 0 || !list.some(it => it.gid === selectedTargetGid.value)) {
    selectedTargetGid.value = list[0]!.gid
  }
}, { immediate: true })

watch(selectedIntimacyItem, (item) => {
  if (!item?.canSelfUse)
    useSelfFarm.value = false
  if (item?.scope !== 'friend_land')
    itemUseCount.value = 1
  else if (itemUseCount.value > maxLandUseCount.value)
    itemUseCount.value = maxLandUseCount.value
})

const targetFriendSelectOptions = computed(() => {
  if (targetFriendOptions.value.length === 0) {
    return [{ value: 0, label: '暂无可选好友', disabled: true }]
  }
  return targetFriendOptions.value.map(opt => ({
    value: opt.gid,
    label: `${opt.name} (${opt.gid})`,
    group: opt.tag || undefined,
    hint: `亲密 ${opt.intimacy}`,
  }))
})

watch(() => props.preselectItemId, (val) => {
  const id = Number(val || 0)
  if (id > 0) {
    selectedItemId.value = id
    showAllIntimacyItems.value = true
  }
}, { immediate: true })

watch(() => props.preselectFriendGid, (val) => {
  const gid = Number(val || 0)
  if (gid > 0) {
    useSelfFarm.value = false
    selectedTargetGid.value = gid
  }
}, { immediate: true })

async function refreshWeeklyLimit() {
  if (!props.accountId || !props.running || useSelfFarm.value || selectedTargetGid.value <= 0) {
    weeklyLimitInfo.value = null
    return
  }
  weeklyLimitLoading.value = true
  try {
    const res = await friendStore.checkIntimacyWeeklyLimit(
      props.accountId,
      selectedTargetGid.value,
      selectedIntimacyItem.value?.id || 0,
    )
    if (res?.ok)
      weeklyLimitInfo.value = res.data || null
    else
      weeklyLimitInfo.value = null
  }
  finally {
    weeklyLimitLoading.value = false
  }
}

watch([() => props.accountId, () => props.running, selectedTargetGid, selectedItemId, useSelfFarm], () => {
  refreshWeeklyLimit()
})

function quickSelectFriendForItem(gid: number) {
  useSelfFarm.value = false
  selectedTargetGid.value = gid
  workbenchRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

async function submitUseIntimacyItem(ignoreWeeklyLimit = false) {
  const item = selectedIntimacyItem.value
  if (!props.accountId || !item || sendingItem.value)
    return
  if (item.count <= 0) {
    toast.warning(`背包中没有「${item.name}」`)
    return
  }
  const targetGid = useSelfFarm.value ? selfGid.value : selectedTargetGid.value
  if (targetGid <= 0) {
    toast.warning(useSelfFarm.value ? '未获取到当前账号 GID，请稍后重试' : '请先选择目标好友')
    return
  }

  sendingItem.value = true
  try {
    const count = item.scope === 'friend_land' ? Math.max(1, Math.min(maxLandUseCount.value, Number(itemUseCount.value) || 1)) : 1
    const res = await friendStore.useIntimacyItem(props.accountId, {
      gid: targetGid,
      itemId: item.id,
      count,
      ignoreWeeklyLimit,
    })
    if (!res?.ok) {
      toast.error(res?.error || '使用亲密道具失败')
      return
    }
    const payload = res.data || {}
    if (!payload.ok) {
      if (payload.reason === 'weekly_limit_reached') {
        confirmTitle.value = '本周亲密度已达上限'
        confirmMessage.value = `${payload.message || '本周与该好友亲密度已达上限，继续使用将不再提升亲密度。'}是否继续放置「${item.name}」？`
        pendingConfirm.value = async () => {
          await submitUseIntimacyItem(true)
        }
        confirmVisible.value = true
        return
      }
      toast.warning(payload.message || '当前无法使用该道具')
      return
    }
    const gainText = Number(payload.estimatedIntimacyGain || 0) > 0
      ? `，亲密 +${payload.estimatedIntimacyGain} / 经验 +${payload.estimatedExpGain}`
      : `，经验 +${payload.estimatedExpGain || 0}`
    toast.success(`已使用「${payload.itemName || item.name}」×${payload.usedCount || 1}${gainText}${payload.partialError ? `（部分失败：${payload.partialError}）` : ''}`)
    if (payload.weeklyLimit)
      weeklyLimitInfo.value = payload.weeklyLimit
    await friendStore.fetchCloseFriendOverview(props.accountId, true)
    emit('refresh')
  }
  finally {
    sendingItem.value = false
  }
}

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

async function acceptAllEstablish() {
  const accountId = props.accountId
  const pending = applications.value.filter((a: any) => a.applyType === 1)
  let accepted = 0
  for (const item of pending) {
    if (props.accountId !== accountId || String(accountStore.currentAccountId) !== String(accountId))
      return { ok: false, error: '账号已切换，已停止审批' }
    const result = await friendStore.acceptCloseFriend(accountId, item.gid, 1)
    if (result?.ok)
      accepted++
  }
  if (accepted !== pending.length) {
    await friendStore.fetchCloseFriendOverview(accountId, true)
    return { ok: false, error: `已同意 ${accepted} 条，失败 ${pending.length - accepted} 条，可重试` }
  }
  return { ok: true }
}

async function markApplicationsRead() {
  const fromGids = applications.value.map((a: any) => a.gid)
  const { data } = await api.post('/api/close-friends/mark-applications-viewed', { fromGids }, {
    headers: { 'x-account-id': String(props.accountId) },
  })
  return data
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
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '操作失败')
    return { ok: false }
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
  confirmTitle.value = '解除密友关系'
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
    if (res.data?.ok === false)
      toast.warning(res.data.message || '帮收结果未确认')
    else
      toast.info(res.data?.message || `已帮 ${cf.name} 收获 ${res.data?.harvestedCount || 0} 块地`)
  }
}

async function previewDead(cf: CloseFriendItem) {
  if (busyKey.value || !props.running || !props.accountId)
    return
  const account = props.accountId
  const gid = cf.gid
  const current = () => props.running && props.accountId === account && String(accountStore.currentAccountId) === String(account)
  const headers = { 'x-account-id': String(account) }
  busyKey.value = `preview_${gid}`
  try {
    const { data } = await api.post('/api/panel/previewCloseDead', { gid }, { headers })
    if (!current())
      return
    if (!data.ok)
      return toast.warning(data.error || '无法检查枯株')
    const { ticket, landIds } = data.data
    if (!ticket || !landIds.length)
      return toast.info('密友农场没有可铲的枯株')
    confirmTitle.value = '确认帮铲枯株'
    confirmMessage.value = `确定帮「${cf.name}」（GID ${gid}）铲除 ${landIds.length} 块地的枯株吗？地块编号 ${landIds.join('、')}。45 秒内有效。`
    pendingConfirm.value = async () => {
      if (!current())
        return toast.warning('账号已切换，请重新检查')
      const res = await runAction(`clear_${gid}`, async () =>
        (await api.post('/api/panel/clearCloseDead', { gid, ticket }, { headers })).data)
      if (res?.ok && current()) {
        if (res.data.ok)
          toast.success(res.data.message)
        else
          toast.warning(res.data.message)
      }
    }
    confirmVisible.value = true
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '检查枯株失败')
  }
  finally {
    busyKey.value = ''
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

      <!-- 亲密道具使用台 -->
      <div ref="workbenchRef" class="rounded-xl bg-white p-4 shadow space-y-3 dark:bg-gray-800">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <h3 class="text-sm text-gray-900 font-semibold dark:text-gray-100">
              亲密互动道具
            </h3>
            <span class="rounded-full bg-pink-50 px-2 py-0.5 text-xs text-pink-700 font-medium dark:bg-pink-900/30 dark:text-pink-300">
              背包持有 {{ intimacySummary.ownedKinds }} 种 · 共 {{ intimacySummary.ownedTotalCount }} 个
            </span>
          </div>
          <button
            type="button"
            class="rounded bg-gray-100 px-2.5 py-1 text-xs text-gray-600 transition dark:bg-gray-700 hover:bg-gray-200 dark:text-gray-300"
            @click="showAllIntimacyItems = !showAllIntimacyItems"
          >
            {{ showAllIntimacyItems ? '仅看已持有' : `显示全部 ${intimacyItems.length} 种` }}
          </button>
        </div>

        <div class="grid gap-2 lg:grid-cols-4 sm:grid-cols-2">
          <button
            v-for="item in visibleIntimacyItems"
            :key="item.id"
            type="button"
            class="flex flex-col justify-between border rounded-lg p-2.5 text-left transition"
            :class="[
              selectedIntimacyItem?.id === item.id
                ? 'border-pink-500 bg-pink-50/70 ring-1 ring-pink-500 dark:border-pink-400 dark:bg-pink-900/20'
                : 'border-gray-200 hover:border-pink-300 dark:border-gray-700 dark:hover:border-pink-700',
              item.count <= 0 ? 'opacity-60' : '',
            ]"
            :title="item.desc"
            @click="selectedItemId = item.id"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="truncate text-xs text-gray-900 font-semibold dark:text-gray-100">
                  {{ item.name }}
                </div>
                <div class="mt-0.5 flex flex-wrap items-center gap-1 text-[11px]">
                  <span class="rounded bg-pink-100 px-1.5 py-0.5 text-pink-700 font-medium dark:bg-pink-900/40 dark:text-pink-300">
                    亲密+{{ item.intimacyGain }}
                  </span>
                  <span class="rounded bg-blue-50 px-1.5 py-0.5 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
                    {{ item.scope === 'friend_land' ? '作物地块' : '农场场景' }}
                  </span>
                </div>
              </div>
              <span
                class="shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold"
                :class="item.count > 0 ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : 'bg-gray-100 text-gray-400 dark:bg-gray-700'"
              >
                ×{{ item.count }}
              </span>
            </div>
            <div class="mt-1.5 flex items-center justify-between text-[11px] text-gray-400">
              <span>#{{ item.id }} · 经验+{{ item.expGain }}</span>
              <span>今日 {{ item.dailyUsed }}/{{ item.dailyLimit }}</span>
            </div>
          </button>
        </div>

        <div v-if="selectedIntimacyItem" class="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-3 dark:border-gray-700">
          <div class="flex flex-wrap items-center gap-2">
            <label v-if="selectedIntimacyItem.canSelfUse && selfGid > 0" class="flex cursor-pointer items-center gap-1.5 text-xs text-gray-700 dark:text-gray-300">
              <input v-model="useSelfFarm" type="checkbox" class="rounded">
              <span>放在自己农场</span>
            </label>

            <template v-if="!useSelfFarm">
              <input
                v-model="targetSearch"
                type="text"
                placeholder="筛选好友姓名/GID"
                class="w-36 border border-gray-300 rounded bg-white px-2.5 py-1.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
              >
              <BaseSelect
                v-model="selectedTargetGid"
                size="sm"
                class="max-w-xs min-w-52"
                :options="targetFriendSelectOptions"
                :page-size="8"
                placeholder="选择目标好友"
                search-placeholder="搜索好友姓名 / GID..."
              />
              <span v-if="weeklyLimitLoading" class="text-xs text-gray-400">查询周上限...</span>
              <span v-else-if="weeklyLimitInfo" class="text-xs text-gray-500 dark:text-gray-400">
                本周剩余可加
                <span :class="weeklyLimitInfo.weekIntimacyRemain > 0 && weeklyLimitInfo.canAddIntimacy ? 'text-pink-600 font-semibold dark:text-pink-400' : 'text-amber-600 font-semibold'">
                  {{ weeklyLimitInfo.weekIntimacyRemain }}/500
                </span>
              </span>
            </template>

            <div v-if="selectedIntimacyItem.scope === 'friend_land' && !useSelfFarm" class="flex items-center gap-1 text-xs text-gray-600 dark:text-gray-300">
              <span>数量</span>
              <input
                v-model.number="itemUseCount"
                type="number"
                min="1"
                :max="maxLandUseCount"
                class="w-16 border border-gray-300 rounded bg-white px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
              >
            </div>
          </div>

          <div class="flex items-center gap-2">
            <span v-if="selectedTargetFriend && !useSelfFarm" class="text-xs text-gray-400">
              目标：{{ selectedTargetFriend.name }}
            </span>
            <button
              type="button"
              class="rounded-lg bg-pink-600 px-3.5 py-1.5 text-xs text-white font-medium transition disabled:cursor-not-allowed hover:bg-pink-700 disabled:opacity-50"
              :disabled="sendingItem || selectedIntimacyItem.count <= 0 || (!useSelfFarm && selectedTargetGid <= 0)"
              @click="submitUseIntimacyItem(false)"
            >
              {{ sendingItem ? '使用中...' : (useSelfFarm ? `在自己农场使用「${selectedIntimacyItem.name}」` : `给好友使用「${selectedIntimacyItem.name}」`) }}
            </button>
          </div>
        </div>
      </div>

      <!-- 待处理密友申请 -->
      <div v-if="applications.length > 0" class="rounded-xl bg-white p-4 shadow space-y-3 dark:bg-gray-800">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 text-sm text-gray-900 font-semibold dark:text-gray-100">
            <span class="i-carbon-notification text-pink-500" />
            待处理申请 ({{ applications.length }})
          </div>
          <div class="flex gap-2">
            <button
              v-if="applications.length" type="button" class="text-sm text-blue-600 dark:text-blue-300"
              :disabled="!!busyKey" @click="runAction('mark_read', markApplicationsRead, '已标记为已读')"
            >
              全部已读
            </button>
            <button
              v-if="applications.some(a => a.applyType === 1)"
              type="button"
              class="rounded bg-emerald-600 px-2.5 py-1 text-xs text-white transition hover:bg-emerald-700 disabled:opacity-50"
              :disabled="!!busyKey"
              @click="runAction('accept_all_establish', acceptAllEstablish, '已同意全部密友建立申请')"
            >
              一键同意建立申请
            </button>
          </div>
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
                <button
                  type="button"
                  class="rounded bg-stone-600 px-2.5 py-1 text-xs text-white disabled:opacity-50"
                  :disabled="!!busyKey"
                  @click="previewDead(cf)"
                >
                  帮铲枯株
                </button>
              </div>

              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="rounded bg-pink-50 px-2.5 py-1 text-xs text-pink-600 transition dark:bg-pink-900/20 hover:bg-pink-100 dark:text-pink-300"
                  @click="quickSelectFriendForItem(cf.gid)"
                >
                  送道具
                </button>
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
          暂无可展示的密友候选人（使用烟花、小兔子、发疯大葱等互动道具可提升亲密度，亲密度 ≥ 100 可申请绑定密友；同好友每周上限 500 点，日常偷菜/帮忙不加亲密度）。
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
              <BaseSelect
                :model-value="getSelectedRelation(cand.gid)"
                size="sm"
                class="w-24"
                :options="RELATION_OPTIONS"
                :disabled="!cand.canApply || !!busyKey"
                @change="val => setSelectedRelation(cand.gid, Number(val))"
              />
              <button
                type="button"
                class="rounded bg-pink-50 px-2 py-1 text-xs text-pink-600 transition dark:bg-pink-900/20 hover:bg-pink-100 dark:text-pink-300"
                @click="quickSelectFriendForItem(cand.gid)"
              >
                送道具
              </button>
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
                {{ rec.interactTypeLabel || `互助类型 #${rec.interactType}` }} ×{{ rec.count }}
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
      :title="confirmTitle"
      :message="confirmMessage"
      @confirm="executeConfirm"
      @close="!confirmBusy && (confirmVisible = false)"
      @cancel="!confirmBusy && (confirmVisible = false)"
    />
  </div>
</template>
