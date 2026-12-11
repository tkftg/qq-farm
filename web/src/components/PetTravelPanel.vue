<script setup lang="ts">
import type { PetTravelGoods } from '@/stores/pet-travel'
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountStore } from '@/stores/account'
import { usePetTravelStore } from '@/stores/pet-travel'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'

const accountStore = useAccountStore()
const travelStore = usePetTravelStore()
const statusStore = useStatusStore()
const toast = useToastStore()

const { currentAccountId } = storeToRefs(accountStore)
const { realtimeConnected } = storeToRefs(statusStore)
const {
  view,
  cities,
  diaries,
  diariesHasMore,
  loading,
  mapLoading,
  diariesLoading,
  operating,
  error,
} = storeToRefs(travelStore)

const subTab = ref<'main' | 'shop' | 'map' | 'diaries'>('main')
const nowSec = ref(Math.floor(Date.now() / 1000))
const selectedDogId = ref<number>(0)
const selectedFoodId = ref<number>(0)
const selectedToyId = ref<number>(0)
const buyQuantities = ref<Record<number, number>>({})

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
const goldGoods = computed(() => (view.value?.goods || []).filter(g => g.currencyType === 'gold'))
const diamondOrOtherGoods = computed(() => (view.value?.goods || []).filter(g => g.currencyType !== 'gold'))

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

async function handleOperateAuto() {
  try {
    const res = await travelStore.runOperateAuto(String(currentAccountId.value))
    const acts: string[] = Array.isArray(res?.actions) ? res.actions : []
    toast.success(acts.length > 0 ? `完成：${acts.join('，')}` : '当前暂无需要执行的宠物旅行操作')
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '执行失败')
  }
}

async function handleClaimInitial() {
  try {
    await travelStore.claimInitial(String(currentAccountId.value))
    toast.success('已领取初始旅行物资')
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '领取失败')
  }
}

async function handleClaimSettle() {
  try {
    const res = await travelStore.claimSettle(String(currentAccountId.value))
    const rewards = Array.isArray(res?.rewards) ? res.rewards : []
    const text = rewards.map((r: any) => `${r.name}×${r.count}`).join('、')
    toast.success(text ? `领奖成功：${text}` : '归来结算奖励已领取')
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '领取结算失败')
  }
}

async function handleClaimLetter(uid: number) {
  try {
    const res = await travelStore.claimLetter(uid, String(currentAccountId.value))
    const items = Array.isArray(res?.items) ? res.items : []
    const text = items.map((r: any) => `${r.name}×${r.count}`).join('、')
    toast.success(text ? `信件领取：${text}` : '信件奖励已领取')
  }
  catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '领取信件失败')
  }
}

async function handleManualDepart() {
  if (!selectedDogId.value || !selectedFoodId.value) {
    toast.warning('请先选择可用宠物和行囊食物')
    return
  }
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

async function switchSubTab(next: 'main' | 'shop' | 'map' | 'diaries') {
  subTab.value = next
  if (next === 'map' && cities.value.length === 0) {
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
  travelStore.reset()
  if (currentAccountId.value)
    void loadOverview(true)
})

onMounted(() => {
  if (currentAccountId.value)
    void loadOverview(false)
})
</script>

<template>
  <div class="space-y-4">
    <div class="rounded-lg bg-white p-4 shadow dark:bg-gray-800">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="flex items-center gap-2 text-lg text-gray-900 font-bold dark:text-gray-100">
            <span class="i-carbon-compass text-xl text-amber-500" />
            宠物旅行
            <span class="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-700 font-medium dark:bg-amber-900/40 dark:text-amber-300">
              {{ expProgressText }}
            </span>
          </h3>
          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            自动领结算与信件；空闲时可使用金币购买基础食物自动出发，钻石商品仅支持手动确认购买。
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <BaseButton size="sm" variant="secondary" :loading="loading" @click="loadOverview(true)">
            <span class="i-carbon-renew mr-1" />
            刷新状态
          </BaseButton>
          <BaseButton size="sm" variant="primary" :loading="operating" :disabled="!connected" @click="handleOperateAuto">
            <span class="i-carbon-play mr-1" />
            立即执行一轮
          </BaseButton>
        </div>
      </div>

      <div v-if="error" class="mt-3 border border-red-200 rounded bg-red-50 px-3 py-2 text-xs text-red-600 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300">
        {{ error }}
      </div>

      <div class="mt-4 flex flex-wrap gap-2 border-b border-gray-200 pb-3 dark:border-gray-700">
        <button
          v-for="tab in [
            { key: 'main', label: '出行概览' },
            { key: 'shop', label: '旅行商店' },
            { key: 'map', label: '地图解锁' },
            { key: 'diaries', label: '旅行游记' },
          ]"
          :key="tab.key"
          class="rounded-md px-3 py-1.5 text-sm font-medium transition-colors"
          :class="subTab === tab.key
            ? 'bg-amber-500 text-white shadow-sm'
            : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'"
          @click="switchSubTab(tab.key as any)"
        >
          {{ tab.label }}
        </button>
      </div>

      <div v-if="loading && !view" class="py-10 text-center text-gray-500">
        <div class="i-svg-spinners-ring-resize mx-auto mb-2 text-2xl" />
        <p class="text-sm">
          正在读取宠物旅行状态...
        </p>
      </div>

      <div v-else-if="!view" class="py-10 text-center text-sm text-gray-500 dark:text-gray-400">
        暂无宠物旅行数据，请确认账号已登录且功能已解锁。
      </div>

      <template v-else>
        <!-- 子标签 1：出行概览 -->
        <div v-if="subTab === 'main'" class="mt-4 space-y-4">
          <!-- 顶部当前状态栏 -->
          <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div class="border border-gray-200 rounded-lg bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-900/30">
              <div class="text-xs text-gray-500 dark:text-gray-400">
                当前状态
              </div>
              <div class="mt-1 flex items-center gap-2 text-base text-gray-900 font-semibold dark:text-gray-100">
                <span>{{ view.activePhaseName }}</span>
                <span v-if="view.activeDog" class="text-xs text-amber-600 dark:text-amber-400">
                  ({{ view.activeDog.name }})
                </span>
              </div>
              <div v-if="liveRemainSec > 0" class="mt-1 text-xs text-emerald-600 dark:text-emerald-400">
                剩余时间：{{ formatDuration(liveRemainSec) }}
              </div>
            </div>

            <div class="border border-gray-200 rounded-lg bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-900/30">
              <div class="text-xs text-gray-500 dark:text-gray-400">
                当前行囊配置
              </div>
              <div class="mt-1 text-sm text-gray-800 dark:text-gray-200">
                食物：{{ view.luggage.food ? `${view.luggage.food.name}×${view.luggage.food.count}` : '未放置' }}
              </div>
              <div class="mt-0.5 text-sm text-gray-800 dark:text-gray-200">
                玩具：{{ view.luggage.toy ? `${view.luggage.toy.name}×${view.luggage.toy.count}` : '未放置' }}
              </div>
            </div>

            <div class="border border-gray-200 rounded-lg bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-900/30">
              <div class="text-xs text-gray-500 dark:text-gray-400">
                待处理奖励
              </div>
              <div class="mt-1 flex flex-wrap gap-2">
                <BaseButton v-if="view.hasPendingInitial" size="sm" variant="primary" :loading="operating" @click="handleClaimInitial">
                  领初始物资
                </BaseButton>
                <BaseButton v-if="view.hasPendingSettle" size="sm" variant="success" :loading="operating" @click="handleClaimSettle">
                  领归来结算
                </BaseButton>
                <span v-if="!view.hasPendingInitial && !view.hasPendingSettle && view.letters.length === 0" class="text-xs text-gray-500 dark:text-gray-400">
                  暂无待领奖励
                </span>
                <span v-else-if="view.letters.length > 0" class="text-xs text-amber-600 dark:text-amber-400">
                  {{ view.letters.length }} 封未领信件
                </span>
              </div>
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
            <div v-else class="grid grid-cols-1 gap-2 lg:grid-cols-3 sm:grid-cols-2">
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
                <span
                  class="rounded px-2 py-0.5 text-[11px] font-medium"
                  :class="dog.canDepart
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                    : dog.phase > 0
                      ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                      : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400'"
                >
                  {{ dog.canDepart ? '可出发' : dog.phase > 0 ? dog.phaseName : '不可用' }}
                </span>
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
                <select v-model.number="selectedDogId" class="w-full border border-gray-300 rounded-lg bg-white px-2.5 py-1.5 text-sm dark:border-gray-600 dark:bg-gray-700">
                  <option :value="0">
                    请选择可用宠物
                  </option>
                  <option v-for="dog in availableDogs" :key="dog.dogId" :value="dog.dogId">
                    {{ dog.name }}{{ dog.customName && dog.originName && dog.customName !== dog.originName ? ` (${dog.originName})` : '' }} (速度 {{ dog.speed }}{{ dog.isDeployed ? ' · 看家中' : '' }})
                  </option>
                </select>
              </div>
              <div>
                <label class="mb-1 block text-xs text-gray-500 dark:text-gray-400">选择食物 (背包库存)</label>
                <select v-model.number="selectedFoodId" class="w-full border border-gray-300 rounded-lg bg-white px-2.5 py-1.5 text-sm dark:border-gray-600 dark:bg-gray-700">
                  <option :value="0">
                    请选择食物
                  </option>
                  <option v-for="food in view.foodItems" :key="food.id" :value="food.id">
                    {{ food.name }} ×{{ food.count }} ({{ food.isGoldFood ? '金币系' : '钻石系' }})
                  </option>
                </select>
              </div>
              <div>
                <label class="mb-1 block text-xs text-gray-500 dark:text-gray-400">选择玩具 (可选)</label>
                <select v-model.number="selectedToyId" class="w-full border border-gray-300 rounded-lg bg-white px-2.5 py-1.5 text-sm dark:border-gray-600 dark:bg-gray-700">
                  <option :value="0">
                    不携带玩具
                  </option>
                  <option v-for="toy in view.toyItems" :key="toy.id" :value="toy.id">
                    {{ toy.name }} ×{{ toy.count }} ({{ toy.toyType }})
                  </option>
                </select>
              </div>
              <div class="flex items-end">
                <BaseButton
                  class="w-full"
                  variant="primary"
                  size="sm"
                  :loading="operating"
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
                <BaseButton size="sm" variant="primary" :loading="operating" @click="handleClaimLetter(letter.uid)">
                  领取
                </BaseButton>
              </div>
            </div>
          </div>
        </div>

        <!-- 子标签 2：旅行商店 -->
        <div v-else-if="subTab === 'shop'" class="mt-4 space-y-5">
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
                  <input
                    :value="getBuyNum(goods.goodsId)"
                    type="number"
                    min="1"
                    max="99"
                    class="w-16 border border-gray-300 rounded px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-700"
                    @input="setBuyNum(goods.goodsId, ($event.target as HTMLInputElement).value)"
                  >
                  <BaseButton
                    size="sm"
                    variant="primary"
                    class="flex-1"
                    :loading="operating"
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
                  <input
                    :value="getBuyNum(goods.goodsId)"
                    type="number"
                    min="1"
                    max="99"
                    class="w-16 border border-gray-300 rounded px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-700"
                    @input="setBuyNum(goods.goodsId, ($event.target as HTMLInputElement).value)"
                  >
                  <BaseButton
                    size="sm"
                    variant="secondary"
                    class="flex-1"
                    :loading="operating"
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
        <div v-else-if="subTab === 'map'" class="mt-4">
          <div class="mb-3 flex items-center justify-between">
            <span class="text-xs text-gray-500 dark:text-gray-400">
              已解锁 {{ cities.filter(c => c.unlocked).length }} / {{ cities.length }} 个地点
            </span>
            <BaseButton size="sm" variant="secondary" :loading="mapLoading" @click="travelStore.fetchMap(String(currentAccountId))">
              刷新地图
            </BaseButton>
          </div>
          <div class="grid grid-cols-1 gap-3 lg:grid-cols-3 sm:grid-cols-2">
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
        <div v-else-if="subTab === 'diaries'" class="mt-4 space-y-3">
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
