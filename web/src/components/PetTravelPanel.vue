<script setup lang="ts">
import type { PetTravelDog, PetTravelGoods, PetTravelReceivedInvite } from '@/stores/pet-travel'
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import PetTravelCardBookTab from '@/components/pet/PetTravelCardBookTab.vue'
import LevelDetails from '@/components/tools/LevelDetails.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { useAccountStore } from '@/stores/account'
import { usePetTravelStore } from '@/stores/pet-travel'
import { useSettingStore } from '@/stores/setting'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'

const accountStore = useAccountStore()
const travelStore = usePetTravelStore()
const settingStore = useSettingStore()
const statusStore = useStatusStore()
const toast = useToastStore()

const { currentAccountId } = storeToRefs(accountStore)
const { settings } = storeToRefs(settingStore)
const { realtimeConnected } = storeToRefs(statusStore)
const {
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
  operating,
  error,
} = storeToRefs(travelStore)

const subTab = ref<'main' | 'invites' | 'cardBook' | 'shop' | 'map' | 'diaries'>('main')
const nowSec = ref(Math.floor(Date.now() / 1000))
const selectedDogId = ref<number>(0)
const selectedFoodId = ref<number>(0)
const selectedToyId = ref<number>(0)
const buyQuantities = ref<Record<number, number>>({})
const inviteFriendSearch = ref('')
const selectedInviteGids = ref<number[]>([])
const savingWhitelist = ref(false)
const operatingKey = ref('')

function isBusy(key: string) {
  return operating.value && operatingKey.value === key
}

const confirmBuyModal = ref<{
  show: boolean
  goods: PetTravelGoods | null
  num: number
}>({
  show: false,
  goods: null,
  num: 1,
})

const connected = computed(() => !!realtimeConnected.value)

function formatDuration(sec: number) {
  const s = Math.max(0, Math.floor(sec))
  if (s <= 0)
    return '0秒'
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rem = s % 60
  if (h > 0)
    return `${h}小时${m}分${rem}秒`
  if (m > 0)
    return `${m}分${rem}秒`
  return `${rem}秒`
}

function formatTs(sec: number) {
  if (!sec || sec <= 0)
    return '-'
  return new Date(sec * 1000).toLocaleString('zh-CN', { hour12: false })
}

const liveRemainSec = computed(() => {
  const v = view.value
  if (!v)
    return 0
  if (v.activePhase === 1 && v.prepareEndSec > nowSec.value)
    return v.prepareEndSec - nowSec.value
  if (v.activePhase === 2 && v.travelEndSec > nowSec.value)
    return v.travelEndSec - nowSec.value
  return 0
})

const expProgressText = computed(() => {
  const p = view.value?.profile
  if (!p)
    return 'Lv.1'
  if (!p.nextLevelExp || p.nextLevelExp < 0)
    return `Lv.${p.level} (满级)`
  return `Lv.${p.level} (${p.exp}/${p.nextLevelExp})`
})

const availableDogs = computed(() => (view.value?.dogs || []).filter(d => d.canDepart))
const departDogOptions = computed(() => [
  { value: 0, label: '请选择可用宠物' },
  ...availableDogs.value.map(dog => ({
    value: dog.dogId,
    label: `${dog.name}${dog.customName && dog.originName && dog.customName !== dog.originName ? ` (${dog.originName})` : ''}`,
    hint: `速度 ${dog.speed}${dog.isDeployed ? ' · 看家中' : ''}`,
  })),
])
const inviteDogOptions = computed(() => [
  { value: 0, label: '请选择可用宠物' },
  ...availableDogs.value.map(dog => ({
    value: dog.dogId,
    label: dog.name,
    hint: `速度 ${dog.speed}`,
  })),
])
const departFoodOptions = computed(() => [
  { value: 0, label: '请选择食物' },
  ...(view.value?.foodItems || []).map(food => ({
    value: food.id,
    label: `${food.name} ×${food.count}`,
    group: food.isGoldFood ? '金币系' : '钻石系',
  })),
])
const inviteFoodOptions = computed(() => [
  { value: 0, label: '请选择食物' },
  ...(view.value?.foodItems || []).map(food => ({
    value: food.id,
    label: `${food.name} ×${food.count}`,
  })),
])
const departToyOptions = computed(() => [
  { value: 0, label: '不携带玩具' },
  ...(view.value?.toyItems || []).map(toy => ({
    value: toy.id,
    label: `${toy.name} ×${toy.count}`,
    group: toy.toyType || undefined,
  })),
])
const inviteToyOptions = computed(() => [
  { value: 0, label: '不携带玩具' },
  ...(view.value?.toyItems || []).map(toy => ({
    value: toy.id,
    label: `${toy.name} ×${toy.count}`,
  })),
])
const goldGoods = computed(() => (view.value?.goods || []).filter(g => g.currencyType === 'gold'))
const diamondOrOtherGoods = computed(() => (view.value?.goods || []).filter(g => g.currencyType !== 'gold'))
const acceptableInviteCount = computed(() => (invites.value?.received || []).filter(i => i.canAccept).length)
const cardBookRedDotCount = computed(() => (cardBook.value?.stats?.redDotCount || 0) + (relics.value?.stats?.redDotCount || 0))
const acceptWhitelistSet = computed(() => new Set(settings.value.petTravelAcceptInviteGids || []))
const sendWhitelistSet = computed(() => new Set(settings.value.petTravelSendInviteGids || []))
const filteredInviteFriends = computed(() => {
  const friends = invites.value?.sent?.friends || []
  const kw = inviteFriendSearch.value.trim().toLowerCase()
  if (!kw)
    return friends
  return friends.filter(f => f.name.toLowerCase().includes(kw) || String(f.gid).includes(kw))
})

function syncDefaults() {
  if (!view.value)
    return
  const dogs = availableDogs.value
  const firstDog = dogs[0]
  if (firstDog && !dogs.some(d => d.dogId === selectedDogId.value)) {
    selectedDogId.value = firstDog.dogId
  }
  else if (!firstDog) {
    selectedDogId.value = 0
  }

  const foods = view.value.foodItems || []
  const goldFirst = foods.find(f => f.isGoldFood) || foods[0]
  if (goldFirst && !foods.some(f => f.id === selectedFoodId.value)) {
    selectedFoodId.value = goldFirst.id
  }
  else if (!goldFirst) {
    selectedFoodId.value = 0
  }

  const toys = view.value.toyItems || []
  if (selectedToyId.value > 0 && !toys.some(t => t.id === selectedToyId.value)) {
    selectedToyId.value = 0
  }
}

watch(view, () => syncDefaults(), { immediate: true })

async function loadOverview(force = false) {
  if (!currentAccountId.value)
    return
  await travelStore.fetchOverview(force, String(currentAccountId.value))
}

async function handleDeployDog(dog: PetTravelDog) {
  if (!currentAccountId.value)
    return
  try {
    await travelStore.deployDog(dog.dogId, String(currentAccountId.value))
    toast.success(`已将 ${dog.name} 设为看家犬`)
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '切换看家犬失败')
  }
}

async function handleWithdrawDog() {
  if (!currentAccountId.value)
    return
  try {
    await travelStore.withdrawDog(String(currentAccountId.value))
    toast.success('已收回当前看家犬')
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '收回看家犬失败')
  }
}

async function handleAcceptInviteDepart(invite: PetTravelReceivedInvite) {
  if (!currentAccountId.value)
    return
  if (!selectedDogId.value || !selectedFoodId.value) {
    toast.warning('请先在上方选择出发宠物与食物')
    return
  }
  try {
    await travelStore.depart({
      dogId: selectedDogId.value,
      foodId: selectedFoodId.value,
      foodCount: 1,
      toyId: selectedToyId.value || 0,
      toyCount: 1,
      hostGid: invite.hostGid,
      tripId: invite.tripId,
      inviteToken: invite.inviteToken,
    }, String(currentAccountId.value))
    toast.success(`已接受 ${invite.name} 的结伴邀请并出发`)
    await travelStore.fetchInvites(String(currentAccountId.value))
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '结伴出发失败')
  }
}

function toggleSelectedInviteGid(gid: number) {
  if (selectedInviteGids.value.includes(gid))
    selectedInviteGids.value = selectedInviteGids.value.filter(id => id !== gid)
  else
    selectedInviteGids.value = [...selectedInviteGids.value, gid]
}

async function handleSendInvites(gids: number[]) {
  if (!currentAccountId.value || gids.length === 0)
    return
  try {
    await travelStore.sendInvite(gids, String(currentAccountId.value))
    selectedInviteGids.value = selectedInviteGids.value.filter(id => !gids.includes(id))
    toast.success(`已发送 ${gids.length} 位好友的结伴邀请`)
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '发送结伴邀请失败')
  }
}

async function toggleInviteWhitelist(key: 'petTravelAcceptInviteGids' | 'petTravelSendInviteGids', gid: number, name: string) {
  if (!currentAccountId.value || savingWhitelist.value)
    return
  const accountId = String(currentAccountId.value)
  savingWhitelist.value = true
  try {
    await settingStore.fetchSettings(accountId)
    const currentList = Array.isArray(settings.value[key]) ? [...settings.value[key]!] : []
    const exists = currentList.includes(gid)
    const nextList = exists ? currentList.filter(id => id !== gid) : [...currentList, gid]
    const res = await settingStore.saveSettings(accountId, {
      ...settings.value,
      [key]: nextList,
    })
    if (res.ok) {
      const scopeLabel = key === 'petTravelAcceptInviteGids' ? '自动接受名单' : '自动邀请名单'
      toast.success(exists ? `已将 ${name} 移出${scopeLabel}` : `已将 ${name} 加入${scopeLabel}`)
    }
    else {
      toast.error(res.error || '更新名单失败')
    }
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '更新名单失败')
  }
  finally {
    savingWhitelist.value = false
  }
}

async function handleOperateAuto() {
  operatingKey.value = 'auto'
  try {
    const res = await travelStore.runOperateAuto(String(currentAccountId.value))
    const acts: string[] = Array.isArray(res?.actions) ? res.actions : []
    toast.success(acts.length > 0 ? `完成：${acts.join('，')}` : '当前暂无需要执行的宠物旅行操作')
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '执行失败')
  }
  finally {
    operatingKey.value = ''
  }
}

async function handleClaimInitial() {
  operatingKey.value = 'initial'
  try {
    await travelStore.claimInitial(String(currentAccountId.value))
    toast.success('已领取初始旅行物资')
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '领取失败')
  }
  finally {
    operatingKey.value = ''
  }
}

async function handleClaimSettle() {
  operatingKey.value = 'settle'
  try {
    const res = await travelStore.claimSettle(String(currentAccountId.value))
    const rewards = Array.isArray(res?.rewards) ? res.rewards : []
    const text = rewards.map((r: any) => `${r.name}×${r.count}`).join('、')
    toast.success(text ? `领奖成功：${text}` : '归来结算奖励已领取')
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '领取结算失败')
  }
  finally {
    operatingKey.value = ''
  }
}

async function handleClaimLetter(uid: number) {
  operatingKey.value = `letter:${uid}`
  try {
    const res = await travelStore.claimLetter(uid, String(currentAccountId.value))
    const items = Array.isArray(res?.items) ? res.items : []
    const text = items.map((r: any) => `${r.name}×${r.count}`).join('、')
    toast.success(text ? `信件领取：${text}` : '信件奖励已领取')
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '领取信件失败')
  }
  finally {
    operatingKey.value = ''
  }
}

async function handleManualDepart() {
  if (!selectedDogId.value || !selectedFoodId.value) {
    toast.warning('请先选择可用宠物和行囊食物')
    return
  }
  operatingKey.value = 'depart'
  try {
    await travelStore.depart({
      dogId: selectedDogId.value,
      foodId: selectedFoodId.value,
      foodCount: 1,
      toyId: selectedToyId.value || 0,
      toyCount: 1,
    }, String(currentAccountId.value))
    toast.success('已派遣宠物出发旅行')
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '出发失败')
  }
  finally {
    operatingKey.value = ''
  }
}

function getBuyNum(goodsId: number) {
  const n = Number(buyQuantities.value[goodsId] ?? 1)
  if (!Number.isFinite(n) || n < 1)
    return 1
  return Math.min(99, Math.floor(n))
}

function setBuyNum(goodsId: number, val: unknown) {
  const n = Number(val)
  buyQuantities.value[goodsId] = Number.isFinite(n) && n >= 1 ? Math.min(99, Math.floor(n)) : 1
}

async function executeBuy(goods: PetTravelGoods, num: number, confirmDiamond: boolean) {
  operatingKey.value = `buy:${goods.goodsId}`
  try {
    const res = await travelStore.buyGoods({
      goodsId: goods.goodsId,
      num,
      confirmDiamond,
    }, String(currentAccountId.value))
    const got = Array.isArray(res?.getItems) ? res.getItems.map((it: any) => `${it.name}×${it.count}`).join('、') : ''
    toast.success(got ? `购买成功：${got}` : `已购买 ${goods.name}×${num}`)
    confirmBuyModal.value = { show: false, goods: null, num: 1 }
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '购买失败')
  }
  finally {
    operatingKey.value = ''
  }
}

function handleClickBuy(goods: PetTravelGoods) {
  const num = getBuyNum(goods.goodsId)
  // 钻石或非金币商品严禁直接下单，必须先经用户弹窗二次确认
  if (goods.requiresConfirm || goods.currencyType !== 'gold') {
    confirmBuyModal.value = {
      show: true,
      goods,
      num,
    }
    return
  }
  void executeBuy(goods, num, false)
}

async function switchSubTab(next: 'main' | 'invites' | 'cardBook' | 'shop' | 'map' | 'diaries') {
  subTab.value = next
  if (next === 'invites') {
    await Promise.all([
      travelStore.fetchInvites(String(currentAccountId.value)),
      settingStore.fetchSettings(String(currentAccountId.value)),
    ])
  }
  else if (next === 'cardBook' && !cardBook.value) {
    await travelStore.fetchCardBook(false, String(currentAccountId.value))
  }
  else if (next === 'map' && cities.value.length === 0) {
    await travelStore.fetchMap(String(currentAccountId.value))
  }
  else if (next === 'diaries' && diaries.value.length === 0) {
    await travelStore.fetchDiaries(0, 20, String(currentAccountId.value))
  }
}

useIntervalFn(() => {
  nowSec.value = Math.floor(Date.now() / 1000)
}, 1000)

useIntervalFn(() => {
  if (connected.value && currentAccountId.value && subTab.value === 'main') {
    void loadOverview(false)
  }
}, 20_000)

watch(currentAccountId, () => {
  selectedInviteGids.value = []
  travelStore.reset()
  if (currentAccountId.value) {
    void loadOverview(true)
    void settingStore.fetchSettings(String(currentAccountId.value))
  }
})

onMounted(() => {
  if (currentAccountId.value) {
    void loadOverview(false)
    void settingStore.fetchSettings(String(currentAccountId.value))
  }
})
</script>

<template>
  <div class="page-stack">
    <div class="pet-workspace index-layout">
      <div class="module-card index-heading flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="flex items-center gap-2 text-lg text-gray-900 font-bold dark:text-gray-100">
            <span class="i-carbon-compass text-xl text-amber-500" />
            宠物旅行
            <span class="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-700 font-medium dark:bg-amber-900/40 dark:text-amber-300">
              {{ expProgressText }}
            </span>
          </h3>
          <LevelDetails v-if="currentAccountId && connected && view?.profile?.available" :key="`${currentAccountId}-${view.profile.level}`" />
          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            自动领结算与信件；空闲时可使用金币购买基础食物自动出发，钻石商品仅支持手动确认购买。
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <BaseButton size="sm" variant="secondary" :loading="loading" @click="loadOverview(true)">
            <span class="i-carbon-renew mr-1" />
            刷新状态
          </BaseButton>
          <BaseButton size="sm" variant="primary" :loading="isBusy('auto')" :disabled="!connected" @click="handleOperateAuto">
            <span class="i-carbon-play mr-1" />
            立即执行一轮
          </BaseButton>
        </div>
      </div>

      <div v-if="error" role="alert" class="index-heading flex flex-wrap items-center justify-between gap-2 border border-rose-300/70 rounded-xl bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-500/40 dark:text-rose-200">
        <span>{{ error }}</span>
        <BaseButton size="sm" variant="secondary" :loading="loading" @click="loadOverview(true)">
          重试
        </BaseButton>
      </div>

      <div class="pet-tabs section-index flex flex-wrap gap-2">
        <button
          v-for="tab in [
            { key: 'main', label: '出行概览' },
            { key: 'invites', label: '结伴邀请', badge: acceptableInviteCount },
            { key: 'cardBook', label: '旅行纪念', badge: cardBookRedDotCount },
            { key: 'shop', label: '旅行商店' },
            { key: 'map', label: '地图解锁' },
            { key: 'diaries', label: '旅行游记' },
          ]"
          :key="tab.key"
          class="inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors"
          :aria-pressed="subTab === tab.key"
          :class="subTab === tab.key
            ? 'bg-gradient-primary text-white shadow-sm'
            : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'"
          @click="switchSubTab(tab.key as any)"
        >
          <span v-if="tab.key === 'main'" class="i-carbon-compass" aria-hidden="true" />
          <span v-else-if="tab.key === 'invites'" class="i-carbon-user-multiple" aria-hidden="true" />
          <span v-else-if="tab.key === 'cardBook'" class="i-carbon-catalog" aria-hidden="true" />
          <span v-else-if="tab.key === 'shop'" class="i-carbon-store" aria-hidden="true" />
          <span v-else-if="tab.key === 'map'" class="i-carbon-map" aria-hidden="true" />
          <span v-else class="i-carbon-book" aria-hidden="true" />
          <span>{{ tab.label }}</span>
          <span
            v-if="tab.badge && tab.badge > 0"
            class="rounded-full px-1.5 py-0.2 text-[10px] font-bold"
            :class="subTab === tab.key ? 'bg-white/25 text-white' : 'bg-rose-500 text-white'"
          >
            {{ tab.badge }}
          </span>
        </button>
      </div>

      <div v-if="loading && !view" role="status" class="loading-state py-10 text-center text-gray-500">
        <div class="i-svg-spinners-ring-resize mx-auto mb-2 text-2xl" />
        <p class="text-sm">
          正在读取宠物旅行状态...
        </p>
      </div>

      <div v-else-if="!view" class="empty-state py-10 text-center text-sm text-gray-500 dark:text-gray-400">
        暂无宠物旅行数据，请确认账号已登录且功能已解锁。
      </div>

      <template v-else>
        <!-- 子标签 1：出行概览 -->
        <div v-if="subTab === 'main'" class="module-card space-y-4">
          <!-- 顶部行程焦点卡（bolder：行程倒计时成为视觉重心） -->
          <div class="ui-subtle-panel border border-[var(--theme-primary)]/25 p-4 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div class="flex flex-wrap items-center gap-2">
                  <span class="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs text-[var(--accent-ink)] font-semibold">
                    {{ view.activePhaseName }}
                  </span>
                  <span v-if="view.activeDog" class="text-base text-[var(--theme-text)] font-bold">
                    {{ view.activeDog.name }}
                  </span>
                  <span v-if="view.partner" class="inline-flex items-center gap-1 rounded-full bg-sky-500/14 px-2 py-0.5 text-xs text-sky-800 dark:text-sky-200">
                    <span class="i-carbon-friendship text-xs" />
                    结伴：{{ view.partner.name || `好友#${view.partner.gid}` }}
                    <template v-if="view.partner.roleName"> · {{ view.partner.roleName }}</template>
                  </span>
                </div>
                <div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
                  <span>食物：{{ view.luggage.food ? `${view.luggage.food.name}×${view.luggage.food.count}` : '未放置' }}</span>
                  <span>玩具：{{ view.luggage.toy ? `${view.luggage.toy.name}×${view.luggage.toy.count}` : '未放置' }}</span>
                </div>
              </div>

              <div class="text-right">
                <div class="text-[11px] text-[var(--muted-text)]">
                  {{ liveRemainSec > 0 ? '本段剩余倒计时' : '待处理奖励' }}
                </div>
                <div v-if="liveRemainSec > 0" class="mt-0.5 text-2xl text-[var(--accent-ink)] font-bold tabular-nums tracking-tight">
                  {{ formatDuration(liveRemainSec) }}
                </div>
                <div v-else class="mt-1 flex flex-wrap justify-end gap-2">
                  <BaseButton v-if="view.hasPendingInitial" size="sm" variant="primary" :loading="isBusy('initial')" @click="handleClaimInitial">
                    领初始物资
                  </BaseButton>
                  <BaseButton v-if="view.hasPendingSettle" size="sm" variant="success" :loading="isBusy('settle')" @click="handleClaimSettle">
                    领归来结算
                  </BaseButton>
                  <span v-if="!view.hasPendingInitial && !view.hasPendingSettle && view.letters.length === 0" class="text-xs text-[var(--muted-text)]">
                    空闲待命 · 暂无待领奖励
                  </span>
                  <span v-else-if="view.letters.length > 0" class="text-xs text-amber-700 font-medium dark:text-amber-300">
                    {{ view.letters.length }} 封未领信件
                  </span>
                </div>
              </div>
            </div>

            <div v-if="liveRemainSec > 0" class="flex flex-wrap items-center gap-2 border-t border-[var(--surface-border)] pt-2.5">
              <div class="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-black/8 dark:bg-white/10">
                <div class="h-full w-2/3 rounded-full bg-[var(--theme-primary)]" />
              </div>
              <BaseButton v-if="view.hasPendingInitial" size="sm" variant="primary" :loading="isBusy('initial')" @click="handleClaimInitial">
                领初始物资
              </BaseButton>
              <BaseButton v-if="view.hasPendingSettle" size="sm" variant="success" :loading="isBusy('settle')" @click="handleClaimSettle">
                领归来结算
              </BaseButton>
              <span v-if="view.letters.length > 0" class="text-xs text-amber-700 font-medium dark:text-amber-300">
                {{ view.letters.length }} 封未领信件
              </span>
            </div>
          </div>

          <!-- 宠物列表 -->
          <div class="border border-gray-200 rounded-lg p-3 dark:border-gray-700">
            <h4 class="mb-2 text-sm text-gray-800 font-semibold dark:text-gray-200">
              我的宠物状态 ({{ view.dogs.length }})
            </h4>
            <div v-if="view.dogs.length === 0" class="text-xs text-gray-500 dark:text-gray-400">
              暂无已同步的宠物信息。
            </div>
            <div v-else class="grid grid-cols-1 gap-2 lg:grid-cols-3 md:grid-cols-2">
              <div
                v-for="dog in view.dogs"
                :key="dog.dogId"
                class="flex items-center justify-between border border-gray-200 rounded-lg px-3 py-2 text-xs dark:border-gray-700"
              >
                <div>
                  <div class="flex items-center gap-1.5 text-sm text-gray-900 font-medium dark:text-gray-100">
                    <span>{{ dog.name }}</span>
                    <span
                      v-if="dog.customName && dog.originName && dog.customName !== dog.originName"
                      class="text-xs text-gray-400 font-normal"
                    >
                      ({{ dog.originName }})
                    </span>
                    <span v-if="dog.isDeployed" class="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">看家中</span>
                  </div>
                  <div class="mt-0.5 text-gray-500 dark:text-gray-400">
                    速度 {{ dog.speed }} · {{ !dog.owned ? '未拥有' : !dog.activated ? '未激活' : dog.expired ? '已过期' : dog.fatigueRemainSec > 0 ? `疲劳 ${formatDuration(Math.max(0, dog.fatigueUntil - nowSec))}` : dog.phaseName }}
                  </div>
                </div>
                <div class="flex shrink-0 items-center gap-1.5">
                  <button
                    v-if="dog.owned && dog.activated && !dog.expired && dog.isDeployed"
                    type="button"
                    class="border border-blue-200 rounded bg-blue-50 px-2 py-0.5 text-[11px] text-blue-700 font-medium transition dark:border-blue-800 dark:bg-blue-900/30 hover:bg-blue-100 dark:text-blue-300 disabled:opacity-50"
                    :disabled="!connected || operating"
                    @click="handleWithdrawDog"
                  >
                    收回看家
                  </button>
                  <button
                    v-else-if="dog.owned && dog.activated && !dog.expired && dog.phase === 0"
                    type="button"
                    class="border border-gray-200 rounded bg-white px-2 py-0.5 text-[11px] text-gray-700 font-medium transition dark:border-gray-600 dark:bg-gray-800 hover:bg-gray-100 dark:text-gray-200 disabled:opacity-50"
                    :disabled="!connected || operating"
                    @click="handleDeployDog(dog)"
                  >
                    设为看家
                  </button>
                  <span
                    class="rounded px-2 py-0.5 text-[11px] font-medium"
                    :class="dog.canDepart
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                      : dog.canSwapToDepart
                        ? 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300'
                        : dog.phase > 0
                          ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                          : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400'"
                  >
                    {{ dog.canDepart ? '可出发' : dog.canSwapToDepart ? '看家中·可换出' : dog.phase > 0 ? dog.phaseName : '不可用' }}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <!-- 手动出行控制 -->
          <div class="border border-gray-200 rounded-lg p-3 dark:border-gray-700">
            <h4 class="mb-2 text-sm text-gray-800 font-semibold dark:text-gray-200">
              手动配置行囊出发
            </h4>
            <div class="grid grid-cols-1 gap-3 md:grid-cols-4">
              <div>
                <label class="mb-1 block text-xs text-gray-500 dark:text-gray-400">选择宠物</label>
                <BaseSelect
                  v-model="selectedDogId"
                  :options="departDogOptions"
                  placeholder="请选择可用宠物"
                />
              </div>
              <div>
                <label class="mb-1 block text-xs text-gray-500 dark:text-gray-400">选择食物 (背包库存)</label>
                <BaseSelect
                  v-model="selectedFoodId"
                  :options="departFoodOptions"
                  placeholder="请选择食物"
                />
              </div>
              <div>
                <label class="mb-1 block text-xs text-gray-500 dark:text-gray-400">选择玩具 (可选)</label>
                <BaseSelect
                  v-model="selectedToyId"
                  :options="departToyOptions"
                  placeholder="不携带玩具"
                />
              </div>
              <div class="flex items-end">
                <BaseButton
                  class="w-full"
                  variant="primary"
                  size="sm"
                  :loading="isBusy('depart')"
                  :disabled="!connected || !selectedDogId || !selectedFoodId || !!view.activeDog"
                  @click="handleManualDepart"
                >
                  {{ view.activeDog ? '已有宠物出行中' : '立即出发' }}
                </BaseButton>
              </div>
            </div>
          </div>

          <!-- 未读信件 -->
          <div v-if="view.letters.length > 0" class="border border-amber-200 rounded-lg bg-amber-50/50 p-3 dark:border-amber-800/50 dark:bg-amber-900/10">
            <h4 class="mb-2 text-sm text-amber-800 font-semibold dark:text-amber-300">
              待领旅行信件 ({{ view.letters.length }})
            </h4>
            <div class="space-y-2">
              <div
                v-for="letter in view.letters"
                :key="letter.uid"
                class="flex flex-wrap items-center justify-between gap-2 border border-amber-200 rounded bg-white px-3 py-2 text-xs dark:border-amber-800/40 dark:bg-gray-800"
              >
                <div>
                  <span class="text-gray-900 font-medium dark:text-gray-100">{{ letter.dogName || '宠物' }} 的来信 #{{ letter.uid }}</span>
                  <span class="ml-2 text-gray-500 dark:text-gray-400">{{ formatTs(letter.createdAt) }}</span>
                  <div class="mt-0.5 text-amber-700 dark:text-amber-300">
                    奖励：{{ letter.items.map(i => `${i.name}×${i.count}`).join('、') || '无道具' }}
                  </div>
                </div>
                <BaseButton size="sm" variant="primary" :loading="isBusy(`letter:${letter.uid}`)" @click="handleClaimLetter(letter.uid)">
                  领取
                </BaseButton>
              </div>
            </div>
          </div>
        </div>

        <!-- 子标签 2：结伴邀请 -->
        <div v-else-if="subTab === 'invites'" class="module-card space-y-5">
          <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-gray-50 px-3 py-2 text-xs dark:bg-gray-900/30">
            <div class="text-gray-600 dark:text-gray-300">
              <span v-if="view.partner" class="text-blue-700 font-medium dark:text-blue-300">
                当前已与 {{ view.partner.name || `好友#${view.partner.gid}` }} 结伴旅行中
              </span>
              <span v-else-if="view.activeDog">
                {{ view.activeDog.name }} 出行中（可在此邀请好友加入结伴）
              </span>
              <span v-else>
                当前未出发（可直接接受收到的结伴邀请出发）
              </span>
            </div>
            <BaseButton size="sm" variant="secondary" :loading="invitesLoading" @click="travelStore.fetchInvites(String(currentAccountId))">
              刷新邀请列表
            </BaseButton>
          </div>

          <!-- 收到的结伴邀请 -->
          <div class="border border-gray-200 rounded-lg p-3 dark:border-gray-700">
            <h4 class="mb-2 text-sm text-gray-800 font-semibold dark:text-gray-200">
              收到的结伴邀请 ({{ invites?.received?.length || 0 }})
            </h4>

            <div v-if="!view.activeDog && (invites?.received?.length || 0) > 0" class="grid grid-cols-1 mb-3 gap-2 rounded-lg bg-gray-50 p-2.5 md:grid-cols-3 dark:bg-gray-900/30">
              <div>
                <label class="mb-1 block text-[11px] text-gray-500">出发宠物</label>
                <BaseSelect
                  v-model="selectedDogId"
                  size="sm"
                  :options="inviteDogOptions"
                  placeholder="请选择可用宠物"
                />
              </div>
              <div>
                <label class="mb-1 block text-[11px] text-gray-500">携带食物</label>
                <BaseSelect
                  v-model="selectedFoodId"
                  size="sm"
                  :options="inviteFoodOptions"
                  placeholder="请选择食物"
                />
              </div>
              <div>
                <label class="mb-1 block text-[11px] text-gray-500">携带玩具 (可选)</label>
                <BaseSelect
                  v-model="selectedToyId"
                  size="sm"
                  :options="inviteToyOptions"
                  placeholder="不携带玩具"
                />
              </div>
            </div>

            <div v-if="invitesLoading && !invites" class="py-4 text-center text-xs text-gray-400">
              正在读取收到的结伴邀请...
            </div>
            <div v-else-if="invites?.receivedError" class="text-xs text-rose-500">
              {{ invites.receivedError }}
            </div>
            <div v-else-if="!invites?.received?.length" class="py-3 text-xs text-gray-400">
              暂无收到的结伴邀请。
            </div>
            <div v-else class="space-y-2">
              <div
                v-for="inv in invites.received"
                :key="`${inv.tripId}-${inv.hostGid}`"
                class="flex flex-wrap items-center justify-between gap-2 border border-gray-200 rounded-lg px-3 py-2 text-xs dark:border-gray-700"
              >
                <div>
                  <div class="flex items-center gap-2 text-sm text-gray-900 font-medium dark:text-gray-100">
                    <span>{{ inv.name }}</span>
                    <span class="text-xs text-gray-400 font-normal">({{ inv.hostGid }})</span>
                    <span
                      class="rounded px-1.5 py-0.5 text-[10px]"
                      :class="inv.canAccept ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400'"
                    >
                      {{ inv.stateName }}
                    </span>
                  </div>
                  <div class="mt-0.5 text-gray-500 dark:text-gray-400">
                    行程时长 {{ inv.standardMinutes || Math.round(inv.totalSeconds / 60) }} 分钟
                    <span v-if="inv.remainSeconds > 0"> · 剩余 {{ formatDuration(inv.remainSeconds) }}</span>
                  </div>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    class="border rounded px-2 py-1 text-[11px] transition disabled:opacity-50"
                    :class="acceptWhitelistSet.has(inv.hostGid)
                      ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
                      : 'border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300'"
                    :disabled="savingWhitelist"
                    @click="toggleInviteWhitelist('petTravelAcceptInviteGids', inv.hostGid, inv.name)"
                  >
                    {{ acceptWhitelistSet.has(inv.hostGid) ? '移出自动接受' : '设为自动接受' }}
                  </button>
                  <BaseButton
                    size="sm"
                    variant="primary"
                    :loading="operating"
                    :disabled="!connected || !inv.canAccept || !!view.activeDog || !selectedDogId || !selectedFoodId"
                    @click="handleAcceptInviteDepart(inv)"
                  >
                    {{ view.activeDog ? '已有宠物出行中' : inv.canAccept ? '结伴出发' : inv.stateName }}
                  </BaseButton>
                </div>
              </div>
            </div>
          </div>

          <!-- 邀请好友结伴 -->
          <div class="border border-gray-200 rounded-lg p-3 dark:border-gray-700">
            <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <h4 class="text-sm text-gray-800 font-semibold dark:text-gray-200">
                  邀请好友结伴 ({{ invites?.sent?.friends?.length || 0 }})
                </h4>
                <span
                  v-if="invites?.sent"
                  class="rounded px-2 py-0.5 text-[11px]"
                  :class="invites.sent.canInvite ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400'"
                >
                  {{ invites.sent.canInvite ? '当前可发出邀请' : '需先派宠物出发且无搭档' }}
                </span>
              </div>
              <div class="flex items-center gap-2">
                <div class="w-48">
                  <BaseInput
                    v-model="inviteFriendSearch"
                    size="sm"
                    placeholder="搜索好友昵称/GID"
                    clearable
                  />
                </div>
                <BaseButton
                  v-if="selectedInviteGids.length > 0"
                  size="sm"
                  variant="primary"
                  :loading="operating"
                  :disabled="!connected || !invites?.sent?.canInvite"
                  @click="handleSendInvites(selectedInviteGids)"
                >
                  批量邀请 ({{ selectedInviteGids.length }})
                </BaseButton>
              </div>
            </div>

            <div v-if="invites?.sentError" class="text-xs text-rose-500">
              {{ invites.sentError }}
            </div>
            <div v-else-if="!filteredInviteFriends.length" class="py-3 text-xs text-gray-400">
              暂无符合条件的好友。
            </div>
            <div v-else class="grid grid-cols-1 max-h-96 gap-2 overflow-y-auto md:grid-cols-2">
              <div
                v-for="f in filteredInviteFriends"
                :key="f.gid"
                class="flex items-center justify-between gap-2 border border-gray-200 rounded-lg px-3 py-2 text-xs dark:border-gray-700"
              >
                <div class="min-w-0 flex items-center gap-2">
                  <input
                    v-if="f.canInviteNow"
                    type="checkbox"
                    :checked="selectedInviteGids.includes(f.gid)"
                    class="shrink-0"
                    @change="toggleSelectedInviteGid(f.gid)"
                  >
                  <div class="min-w-0">
                    <div class="truncate text-sm text-gray-900 font-medium dark:text-gray-100">
                      {{ f.name }} <span class="text-xs text-gray-400 font-normal">Lv.{{ f.level }}</span>
                    </div>
                    <div class="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-gray-500 dark:text-gray-400">
                      <span>GID {{ f.gid }}</span>
                      <span>·</span>
                      <span>{{ f.busyStateName }}</span>
                      <span
                        v-if="f.inviteState > 0"
                        class="rounded bg-blue-100 px-1.5 py-0.2 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300"
                      >
                        {{ f.inviteStateName }}
                      </span>
                    </div>
                  </div>
                </div>
                <div class="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    class="border rounded px-2 py-1 text-[11px] transition disabled:opacity-50"
                    :class="sendWhitelistSet.has(f.gid)
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                      : 'border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300'"
                    :disabled="savingWhitelist"
                    @click="toggleInviteWhitelist('petTravelSendInviteGids', f.gid, f.name)"
                  >
                    {{ sendWhitelistSet.has(f.gid) ? '自动邀请中' : '加入自动邀请' }}
                  </button>
                  <BaseButton
                    size="sm"
                    variant="secondary"
                    :loading="operating"
                    :disabled="!connected || !f.canInviteNow"
                    @click="handleSendInvites([f.gid])"
                  >
                    {{ f.inviteState === 1 ? '已邀请' : f.inviteState === 2 ? '已结伴' : '邀请' }}
                  </BaseButton>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 子标签 3：旅行纪念（明信片图册） -->
        <PetTravelCardBookTab v-else-if="subTab === 'cardBook'" :connected="connected" />

        <!-- 子标签 4：旅行商店 -->
        <div v-else-if="subTab === 'shop'" class="module-card space-y-5">
          <div>
            <h4 class="mb-2 flex items-center gap-2 text-sm text-gray-900 font-semibold dark:text-gray-100">
              <span class="inline-block h-2.5 w-2.5 rounded-full bg-amber-500" />
              金币食物（允许自动购买）
            </h4>
            <div class="grid grid-cols-1 gap-3 lg:grid-cols-3 md:grid-cols-2">
              <div
                v-for="goods in goldGoods"
                :key="goods.goodsId"
                class="flex flex-col justify-between border border-gray-200 rounded-lg p-3 dark:border-gray-700"
              >
                <div>
                  <div class="flex items-center justify-between">
                    <span class="text-gray-900 font-semibold dark:text-gray-100">{{ goods.name }}</span>
                    <span class="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                      {{ goods.effectivePrice }} 金币
                    </span>
                  </div>
                  <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    {{ goods.desc || `短途旅行 ${goods.travelMinutes} 分钟` }}
                  </p>
                  <p v-if="!goods.unlocked" class="mt-1 text-xs text-rose-500">
                    需要游历等级 {{ goods.unlockTravelLevel }} 解锁
                  </p>
                </div>
                <div class="mt-3 flex items-center gap-2">
                  <div class="w-20">
                    <BaseInput
                      :model-value="getBuyNum(goods.goodsId)"
                      type="number"
                      size="sm"
                      :min="1"
                      :max="99"
                      @update:model-value="val => setBuyNum(goods.goodsId, val)"
                    />
                  </div>
                  <BaseButton
                    size="sm"
                    variant="primary"
                    class="flex-1"
                    :loading="isBusy(`buy:${goods.goodsId}`)"
                    :disabled="!connected || !goods.unlocked || goods.soldOut"
                    @click="handleClickBuy(goods)"
                  >
                    {{ goods.soldOut ? '已售罄' : !goods.unlocked ? '未解锁' : '金币购买' }}
                  </BaseButton>
                </div>
              </div>
            </div>
          </div>

          <div>
            <h4 class="mb-2 flex items-center gap-2 text-sm text-gray-900 font-semibold dark:text-gray-100">
              <span class="inline-block h-2.5 w-2.5 rounded-full bg-cyan-500" />
              钻石食物（仅手动购买，需弹窗二次确认）
            </h4>
            <div class="grid grid-cols-1 gap-3 lg:grid-cols-3 md:grid-cols-2">
              <div
                v-for="goods in diamondOrOtherGoods"
                :key="goods.goodsId"
                class="flex flex-col justify-between border border-cyan-200 rounded-lg bg-cyan-50/30 p-3 dark:border-cyan-800/50 dark:bg-cyan-900/10"
              >
                <div>
                  <div class="flex items-center justify-between">
                    <span class="text-gray-900 font-semibold dark:text-gray-100">{{ goods.name }}</span>
                    <span class="rounded bg-cyan-100 px-2 py-0.5 text-xs text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-300">
                      {{ goods.effectivePrice }} {{ goods.currencyName }}
                    </span>
                  </div>
                  <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    {{ goods.desc || `短途旅行 ${goods.travelMinutes} 分钟` }}
                  </p>
                  <p v-if="!goods.unlocked" class="mt-1 text-xs text-rose-500">
                    需要游历等级 {{ goods.unlockTravelLevel }} 解锁
                  </p>
                </div>
                <div class="mt-3 flex items-center gap-2">
                  <div class="w-20">
                    <BaseInput
                      :model-value="getBuyNum(goods.goodsId)"
                      type="number"
                      size="sm"
                      :min="1"
                      :max="99"
                      @update:model-value="val => setBuyNum(goods.goodsId, val)"
                    />
                  </div>
                  <BaseButton
                    size="sm"
                    variant="secondary"
                    class="flex-1"
                    :loading="isBusy(`buy:${goods.goodsId}`)"
                    :disabled="!connected || !goods.unlocked || goods.soldOut"
                    @click="handleClickBuy(goods)"
                  >
                    {{ goods.soldOut ? '已售罄' : !goods.unlocked ? '未解锁' : `${goods.currencyName}购买` }}
                  </BaseButton>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 子标签 3：地图解锁 -->
        <div v-else-if="subTab === 'map'" class="module-card">
          <div class="mb-3 flex items-center justify-between">
            <span class="text-xs text-gray-500 dark:text-gray-400">
              已解锁 {{ cities.filter(c => c.unlocked).length }} / {{ cities.length }} 个地点
            </span>
            <BaseButton size="sm" variant="secondary" :loading="mapLoading" @click="travelStore.fetchMap(String(currentAccountId))">
              刷新地图
            </BaseButton>
          </div>
          <div class="grid grid-cols-1 gap-3 lg:grid-cols-3 md:grid-cols-2">
            <div
              v-for="city in cities"
              :key="city.cityId"
              class="border rounded-lg p-3 text-xs"
              :class="city.unlocked
                ? 'border-emerald-200 bg-emerald-50/40 dark:border-emerald-800/50 dark:bg-emerald-900/10'
                : 'border-gray-200 bg-gray-50/50 opacity-75 dark:border-gray-700 dark:bg-gray-900/20'"
            >
              <div class="flex items-center justify-between">
                <span class="text-sm text-gray-900 font-semibold dark:text-gray-100">
                  {{ city.name }}
                  <span v-if="city.isHidden" class="ml-1 text-[10px] text-amber-600 dark:text-amber-400">(隐藏)</span>
                </span>
                <span class="rounded px-1.5 py-0.5 text-[11px]" :class="city.unlocked ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-400'">
                  {{ city.unlocked ? `已到访 ${city.visitCount} 次` : '未探索' }}
                </span>
              </div>
              <p class="mt-1 text-gray-500 dark:text-gray-400">
                {{ city.desc }}
              </p>
            </div>
          </div>
        </div>

        <!-- 子标签 4：旅行游记 -->
        <div v-else-if="subTab === 'diaries'" class="module-card space-y-3">
          <div class="flex items-center justify-between">
            <span class="text-xs text-gray-500 dark:text-gray-400">最近旅行记录</span>
            <BaseButton size="sm" variant="secondary" :loading="diariesLoading" @click="travelStore.fetchDiaries(0, 20, String(currentAccountId))">
              刷新游记
            </BaseButton>
          </div>
          <div v-if="diaries.length === 0 && !diariesLoading" class="py-6 text-center text-xs text-gray-500 dark:text-gray-400">
            暂无旅行游记记录
          </div>
          <div v-else class="space-y-2">
            <div
              v-for="entry in diaries"
              :key="entry.tripId"
              class="border border-gray-200 rounded-lg p-3 text-xs dark:border-gray-700"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-gray-900 font-semibold dark:text-gray-100">
                  {{ entry.dogName }} · {{ entry.cityName || '未知地点' }}
                  <span v-if="entry.hiddenCityName" class="text-amber-600 dark:text-amber-400"> / {{ entry.hiddenCityName }}</span>
                </span>
                <span class="text-gray-400">{{ entry.date || formatTs(entry.arrivedAt) }} {{ entry.weather }}</span>
              </div>
              <p v-if="entry.content" class="mt-1 text-gray-600 dark:text-gray-300">
                {{ entry.content }}
              </p>
              <div v-if="entry.rewards.length > 0" class="mt-1 text-emerald-700 dark:text-emerald-400">
                收获：{{ entry.rewards.map(r => `${r.name}×${r.count}`).join('、') }}
              </div>
            </div>
            <div v-if="diariesHasMore" class="text-center">
              <BaseButton
                size="sm"
                variant="secondary"
                :loading="diariesLoading"
                @click="travelStore.fetchDiaries(diaries[diaries.length - 1]?.tripId ?? 0, 20, String(currentAccountId))"
              >
                加载更多
              </BaseButton>
            </div>
          </div>
        </div>
      </template>
    </div>

    <ConfirmModal
      :show="confirmBuyModal.show"
      title="确认消耗钻石购买"
      :message="confirmBuyModal.goods
        ? `确定消耗 ${(confirmBuyModal.goods.effectivePrice || 0) * confirmBuyModal.num} ${confirmBuyModal.goods.currencyName} 购买「${confirmBuyModal.goods.name} × ${confirmBuyModal.num}」吗？钻石购买仅支持手动操作。`
        : ''"
      confirm-text="确认购买"
      type="danger"
      :loading="operating"
      @confirm="confirmBuyModal.goods && executeBuy(confirmBuyModal.goods, confirmBuyModal.num, true)"
      @cancel="confirmBuyModal = { show: false, goods: null, num: 1 }"
      @close="confirmBuyModal = { show: false, goods: null, num: 1 }"
    />
  </div>
</template>
