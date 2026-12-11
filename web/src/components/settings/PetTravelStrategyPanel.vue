<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import api from '@/api'
import { useAccountStore } from '@/stores/account'

interface FriendOption {
  gid: number
  name: string
}

const settings = defineModel<{
  petTravelDogStrategy: string
  petTravelPreferredDog: number
  petTravelFoodStrategy: string
  petTravelPreferredFood: number
  petTravelAcceptInviteGids?: number[]
  petTravelSendInviteGids?: number[]
}>('settings', { required: true })

const accountStore = useAccountStore()
const { currentAccountId } = storeToRefs(accountStore)

const friends = ref<FriendOption[]>([])
const loadingFriends = ref(false)
const acceptSearch = ref('')
const sendSearch = ref('')
const manualAcceptGid = ref('')
const manualSendGid = ref('')

const DOG_STRATEGIES = [
  { value: 'fastest', label: '速度最快优先', hint: '优先派速度最高的可用宠物（同速优先非看家宠）。' },
  { value: 'idle_first', label: '闲置非看家宠优先', hint: '优先不正在看家的可用宠物，再按速度降序。' },
  { value: 'preferred', label: '指定宠物优先', hint: '优先派遣指定宠物，不可用时回退速度最快。' },
]

const FOOD_STRATEGIES = [
  { value: 'highest_gold', label: '最高级金币食物', hint: '优先背包金币系食物；缺货时自动购买已解锁最高级金币食物。' },
  { value: 'cheapest_gold', label: '最便宜金币食物', hint: '优先低级金币食物；缺货时购买最便宜金币食物，节省金币。' },
  { value: 'preferred', label: '指定金币食物', hint: '仅支持指定金币系食物，绝不自动购买或消耗钻石食物。' },
]

const DOG_OPTIONS = [
  { value: 0, label: '不指定' },
  { value: 90001, label: '田园犬 (速度 100)' },
  { value: 90002, label: '牧羊犬 (速度 100)' },
  { value: 90003, label: '斑点狗 (速度 200)' },
  { value: 90011, label: '柯基 (速度 200)' },
  { value: 90021, label: '护主犬 (速度 500)' },
  { value: 90031, label: '比熊犬 (速度 500)' },
]

const GOLD_FOOD_OPTIONS = [
  { value: 0, label: '不指定' },
  { value: 8010011, label: '宠物香肠 (游历1级·金币)' },
  { value: 8010021, label: '红薯干 (游历6级·金币)' },
  { value: 8010031, label: '大鸡腿 (游历11级·金币)' },
  { value: 8010041, label: '奶酪 (游历16级·金币)' },
  { value: 8010051, label: '肉干 (游历21级·金币)' },
]

const friendNameMap = computed(() => {
  const map = new Map<number, string>()
  for (const f of friends.value)
    map.set(f.gid, f.name)
  return map
})

const acceptList = computed(() => Array.isArray(settings.value.petTravelAcceptInviteGids) ? settings.value.petTravelAcceptInviteGids : [])
const sendList = computed(() => Array.isArray(settings.value.petTravelSendInviteGids) ? settings.value.petTravelSendInviteGids : [])

const filteredAcceptFriends = computed(() => {
  const kw = acceptSearch.value.trim().toLowerCase()
  if (!kw)
    return friends.value
  return friends.value.filter(f => f.name.toLowerCase().includes(kw) || String(f.gid).includes(kw))
})

const filteredSendFriends = computed(() => {
  const kw = sendSearch.value.trim().toLowerCase()
  if (!kw)
    return friends.value
  return friends.value.filter(f => f.name.toLowerCase().includes(kw) || String(f.gid).includes(kw))
})

function friendLabel(gid: number) {
  const name = friendNameMap.value.get(gid)
  return name ? `${name} (${gid})` : `GID #${gid}`
}

function toggleGid(key: 'petTravelAcceptInviteGids' | 'petTravelSendInviteGids', gid: number) {
  const current = Array.isArray(settings.value[key]) ? settings.value[key] : []
  settings.value[key] = current.includes(gid)
    ? current.filter(item => item !== gid)
    : [...current, gid]
}

function addManualGid(key: 'petTravelAcceptInviteGids' | 'petTravelSendInviteGids') {
  const raw = key === 'petTravelAcceptInviteGids' ? manualAcceptGid.value : manualSendGid.value
  const gid = Number.parseInt(raw.trim(), 10)
  if (!Number.isFinite(gid) || gid <= 0)
    return
  const current = Array.isArray(settings.value[key]) ? settings.value[key] : []
  if (!current.includes(gid))
    settings.value[key] = [...current, gid]
  if (key === 'petTravelAcceptInviteGids')
    manualAcceptGid.value = ''
  else
    manualSendGid.value = ''
}

async function loadFriends() {
  if (!currentAccountId.value) {
    friends.value = []
    return
  }
  const requestedId = String(currentAccountId.value)
  loadingFriends.value = true
  try {
    const { data } = await api.get('/api/friends', {
      headers: { 'x-account-id': requestedId },
    })
    if (String(currentAccountId.value || '') !== requestedId)
      return
    const rawList = Array.isArray(data?.data) ? data.data : []
    const parsed: FriendOption[] = []
    const seen = new Set<number>()
    for (const item of rawList) {
      const gid = Number(item?.gid)
      if (!Number.isFinite(gid) || gid <= 0 || seen.has(gid))
        continue
      seen.add(gid)
      parsed.push({
        gid,
        name: String(item?.remark || item?.name || '').trim() || `好友#${gid}`,
      })
    }
    friends.value = parsed
  }
  catch {
    if (String(currentAccountId.value || '') === requestedId)
      friends.value = []
  }
  finally {
    if (String(currentAccountId.value || '') === requestedId)
      loadingFriends.value = false
  }
}

watch(currentAccountId, () => {
  void loadFriends()
})

onMounted(() => {
  void loadFriends()
})
</script>

<template>
  <div class="border border-gray-200 rounded-lg p-4 dark:border-gray-700">
    <h4 class="mb-1 flex items-center gap-2 text-sm text-gray-900 font-semibold dark:text-gray-100">
      <span class="i-carbon-compass text-base text-amber-500" />
      宠物旅行策略
    </h4>
    <p class="mb-3 text-xs text-gray-500 dark:text-gray-400">
      自动出发只使用或金币购买基础食物；钻石食物仅限在「个人 → 宠物旅行」面板手动确认购买。
    </p>

    <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
      <div>
        <label class="mb-1 block text-xs text-gray-600 font-medium dark:text-gray-300">选狗策略</label>
        <select
          v-model="settings.petTravelDogStrategy"
          class="w-full border border-gray-300 rounded-lg bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700"
        >
          <option v-for="opt in DOG_STRATEGIES" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
      </div>

      <div v-if="settings.petTravelDogStrategy === 'preferred'">
        <label class="mb-1 block text-xs text-gray-600 font-medium dark:text-gray-300">优先派遣宠物</label>
        <select
          v-model.number="settings.petTravelPreferredDog"
          class="w-full border border-gray-300 rounded-lg bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700"
        >
          <option v-for="opt in DOG_OPTIONS" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
      </div>

      <div>
        <label class="mb-1 block text-xs text-gray-600 font-medium dark:text-gray-300">金币食物策略</label>
        <select
          v-model="settings.petTravelFoodStrategy"
          class="w-full border border-gray-300 rounded-lg bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700"
        >
          <option v-for="opt in FOOD_STRATEGIES" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
      </div>

      <div v-if="settings.petTravelFoodStrategy === 'preferred'">
        <label class="mb-1 block text-xs text-gray-600 font-medium dark:text-gray-300">优先金币食物</label>
        <select
          v-model.number="settings.petTravelPreferredFood"
          class="w-full border border-gray-300 rounded-lg bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700"
        >
          <option v-for="opt in GOLD_FOOD_OPTIONS" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
      </div>
    </div>

    <!-- 结伴邀请指定好友白名单 -->
    <div class="grid grid-cols-1 mt-4 gap-4 border-t border-gray-100 pt-4 lg:grid-cols-2 dark:border-gray-700">
      <!-- 自动接受邀请 · 指定好友 -->
      <div class="rounded-lg bg-gray-50/70 p-3 dark:bg-gray-900/20">
        <div class="mb-1 flex items-center justify-between gap-2">
          <span class="text-xs text-gray-700 font-semibold dark:text-gray-200">
            自动接受邀请 · 指定好友
          </span>
          <button
            v-if="acceptList.length"
            type="button"
            class="rounded bg-gray-200 px-2 py-0.5 text-[11px] text-gray-600 transition dark:bg-gray-700 hover:bg-gray-300 dark:text-gray-300"
            @click="settings.petTravelAcceptInviteGids = []"
          >
            清空（不限制）
          </button>
        </div>
        <p class="mb-2 text-[11px] text-gray-500 dark:text-gray-400">
          留空 = 接受任意好友邀请；指定后 = 仅接受名单内好友，按添加顺序优先。需配合「自动控制 → 自动接受好友结伴邀请」开关使用。
        </p>

        <div v-if="acceptList.length" class="mb-2 flex flex-wrap gap-1.5">
          <span
            v-for="gid in acceptList"
            :key="`accept-${gid}`"
            class="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-[11px] text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
          >
            <span>{{ friendLabel(gid) }}</span>
            <button type="button" class="hover:text-rose-600" @click="toggleGid('petTravelAcceptInviteGids', gid)">×</button>
          </span>
        </div>

        <div class="mb-2 flex gap-1.5">
          <input
            v-model="manualAcceptGid"
            type="text"
            placeholder="输入好友 GID 添加"
            class="min-w-0 flex-1 border border-gray-300 rounded bg-white px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-700"
            @keyup.enter="addManualGid('petTravelAcceptInviteGids')"
          >
          <button
            type="button"
            class="rounded bg-amber-500 px-2.5 py-1 text-xs text-white font-medium hover:bg-amber-600"
            @click="addManualGid('petTravelAcceptInviteGids')"
          >
            添加
          </button>
        </div>

        <div v-if="friends.length" class="space-y-1.5">
          <input
            v-model="acceptSearch"
            type="text"
            placeholder="筛选好友昵称或 GID..."
            class="w-full border border-gray-200 rounded bg-white px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-800"
          >
          <div class="grid grid-cols-1 max-h-40 gap-1 overflow-y-auto sm:grid-cols-2">
            <label
              v-for="f in filteredAcceptFriends"
              :key="`accept-opt-${f.gid}`"
              class="flex cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-xs transition"
              :class="acceptList.includes(f.gid)
                ? 'bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200'
                : 'hover:bg-white dark:hover:bg-gray-700/50'"
            >
              <input
                type="checkbox"
                :checked="acceptList.includes(f.gid)"
                class="shrink-0"
                @change="toggleGid('petTravelAcceptInviteGids', f.gid)"
              >
              <span class="truncate">{{ f.name }} ({{ f.gid }})</span>
            </label>
          </div>
        </div>
        <div v-else class="text-[11px] text-gray-400">
          {{ loadingFriends ? '加载好友列表…' : '暂无在线好友列表（可直接上方输入 GID）' }}
        </div>
      </div>

      <!-- 自动邀请结伴 · 指定好友 -->
      <div class="rounded-lg bg-gray-50/70 p-3 dark:bg-gray-900/20">
        <div class="mb-1 flex items-center justify-between gap-2">
          <span class="text-xs text-gray-700 font-semibold dark:text-gray-200">
            自动邀请结伴 · 指定好友
          </span>
          <button
            v-if="sendList.length"
            type="button"
            class="rounded bg-gray-200 px-2 py-0.5 text-[11px] text-gray-600 transition dark:bg-gray-700 hover:bg-gray-300 dark:text-gray-300"
            @click="settings.petTravelSendInviteGids = []"
          >
            清空（不限制）
          </button>
        </div>
        <p class="mb-2 text-[11px] text-gray-500 dark:text-gray-400">
          留空 = 自动邀请空闲好友；指定后 = 仅向名单内且当前空闲的好友发送邀请。需配合「自动控制 → 出发后自动邀请好友结伴」开关使用。
        </p>

        <div v-if="sendList.length" class="mb-2 flex flex-wrap gap-1.5">
          <span
            v-for="gid in sendList"
            :key="`send-${gid}`"
            class="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[11px] text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
          >
            <span>{{ friendLabel(gid) }}</span>
            <button type="button" class="hover:text-rose-600" @click="toggleGid('petTravelSendInviteGids', gid)">×</button>
          </span>
        </div>

        <div class="mb-2 flex gap-1.5">
          <input
            v-model="manualSendGid"
            type="text"
            placeholder="输入好友 GID 添加"
            class="min-w-0 flex-1 border border-gray-300 rounded bg-white px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-700"
            @keyup.enter="addManualGid('petTravelSendInviteGids')"
          >
          <button
            type="button"
            class="rounded bg-emerald-600 px-2.5 py-1 text-xs text-white font-medium hover:bg-emerald-700"
            @click="addManualGid('petTravelSendInviteGids')"
          >
            添加
          </button>
        </div>

        <div v-if="friends.length" class="space-y-1.5">
          <input
            v-model="sendSearch"
            type="text"
            placeholder="筛选好友昵称或 GID..."
            class="w-full border border-gray-200 rounded bg-white px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-800"
          >
          <div class="grid grid-cols-1 max-h-40 gap-1 overflow-y-auto sm:grid-cols-2">
            <label
              v-for="f in filteredSendFriends"
              :key="`send-opt-${f.gid}`"
              class="flex cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-xs transition"
              :class="sendList.includes(f.gid)
                ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200'
                : 'hover:bg-white dark:hover:bg-gray-700/50'"
            >
              <input
                type="checkbox"
                :checked="sendList.includes(f.gid)"
                class="shrink-0"
                @change="toggleGid('petTravelSendInviteGids', f.gid)"
              >
              <span class="truncate">{{ f.name }} ({{ f.gid }})</span>
            </label>
          </div>
        </div>
        <div v-else class="text-[11px] text-gray-400">
          {{ loadingFriends ? '加载好友列表…' : '暂无在线好友列表（可直接上方输入 GID）' }}
        </div>
      </div>
    </div>
  </div>
</template>
