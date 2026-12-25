<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import api from '@/api'
import BaseSelect from '@/components/ui/BaseSelect.vue'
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
  petTravelPreferredFoodLevel?: number
  petTravelAcceptInviteGids?: number[]
  petTravelSendInviteGids?: number[]
}>('settings', { required: true })

const accountStore = useAccountStore()
const { currentAccountId } = storeToRefs(accountStore)

const friends = ref<FriendOption[]>([])
const loadingFriends = ref(false)
const bagFoodCountMap = ref<Record<number, number>>({})
const acceptSearch = ref('')
const sendSearch = ref('')
const manualAcceptGid = ref('')
const manualSendGid = ref('')

const DOG_STRATEGIES = [
  { value: 'fastest', label: '速度最快优先', hint: '优先派速度最高的宠物；若最快宠物正在看家且开启自动换狗，会优先换疲劳狗顶替看家后出发。' },
  { value: 'idle_first', label: '闲置非看家宠优先', hint: '优先派未在看家的空闲宠物；若非看家宠均在疲劳且开启自动换狗，会换疲劳狗看家并派原看家犬出发。' },
  { value: 'preferred', label: '指定宠物优先', hint: '优先派遣指定宠物（看家中时自动换疲劳/闲置狗顶替），不可用时回退速度最快。' },
]

const FOOD_STRATEGIES = [
  {
    value: 'highest_gold',
    label: '最高等级优先（推荐）',
    hint: '按当前已解锁最高等级出发；背包无食物或背包食物等级非当前最高时，自动购买最高等级金币食物。',
  },
  {
    value: 'preferred',
    label: '指定背包食物',
    hint: '优先用指定食物（支持金币食物与背包内已有钻石食物）；未指定、或钻石食物用完后自动回退按最高等级出发/购买（绝不自动花钻石）。',
  },
  {
    value: 'level',
    label: '指定食物等级',
    hint: '优先用背包对应等级金币食物，无库存时自动购买该等级金币食物；未指定或该等级未解锁时自动回退最高等级。',
  },
  {
    value: 'cheapest_gold',
    label: '最便宜金币食物',
    hint: '优先低级金币食物；缺货时购买最便宜金币食物，节省金币。',
  },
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

interface FoodCatalogEntry {
  value: number
  label: string
  level: number
  currency: '金币' | '钻石'
  unlockLevel: number
}

const ALL_FOOD_CATALOG: FoodCatalogEntry[] = [
  { value: 8010011, label: '宠物香肠', level: 1, currency: '金币', unlockLevel: 1 },
  { value: 8010014, label: '麻婆豆腐', level: 1, currency: '钻石', unlockLevel: 1 },
  { value: 8010021, label: '红薯干', level: 2, currency: '金币', unlockLevel: 6 },
  { value: 8010024, label: '钵钵鸡', level: 2, currency: '钻石', unlockLevel: 6 },
  { value: 8010031, label: '大鸡腿', level: 3, currency: '金币', unlockLevel: 11 },
  { value: 8010034, label: '张飞牛肉', level: 3, currency: '钻石', unlockLevel: 11 },
  { value: 8010041, label: '奶酪', level: 4, currency: '金币', unlockLevel: 16 },
  { value: 8010044, label: '担担面', level: 4, currency: '钻石', unlockLevel: 16 },
  { value: 8010051, label: '肉干', level: 5, currency: '金币', unlockLevel: 21 },
  { value: 8010054, label: '回锅肉', level: 5, currency: '钻石', unlockLevel: 21 },
]

const FOOD_LEVEL_OPTIONS = [
  { value: 0, label: '不指定（按当前最高等级）' },
  { value: 1, label: 'Lv.1 · 宠物香肠（游历1级·成都/都江堰）', group: 'Lv.1' },
  { value: 2, label: 'Lv.2 · 红薯干（游历6级·自贡/宜宾）', group: 'Lv.2' },
  { value: 3, label: 'Lv.3 · 大鸡腿（游历11级·广元/南充）', group: 'Lv.3' },
  { value: 4, label: 'Lv.4 · 奶酪（游历16级·绵阳/康定）', group: 'Lv.4' },
  { value: 5, label: 'Lv.5 · 肉干（游历21级·攀枝花/稻城）', group: 'Lv.5' },
]

const foodOptionsWithBag = computed(() => {
  const counts = bagFoodCountMap.value
  const sorted = [...ALL_FOOD_CATALOG].sort((a, b) => {
    const ca = counts[a.value] || 0
    const cb = counts[b.value] || 0
    if ((cb > 0) !== (ca > 0))
      return cb > 0 ? 1 : -1
    if (b.level !== a.level)
      return b.level - a.level
    if (a.currency !== b.currency)
      return a.currency === '金币' ? -1 : 1
    return a.value - b.value
  })
  return [
    { value: 0, label: '不指定（按当前最高等级）' },
    ...sorted.map((item) => {
      const count = counts[item.value] || 0
      return {
        value: item.value,
        label: `${item.label} (Lv.${item.level}·游历${item.unlockLevel}级)`,
        group: item.currency,
        hint: count > 0 ? `背包 ×${count}` : '无库存',
      }
    }),
  ]
})

const currentFoodStrategyHint = computed(() => {
  const hit = FOOD_STRATEGIES.find(x => x.value === settings.value.petTravelFoodStrategy)
  return hit ? hit.hint : FOOD_STRATEGIES[0]!.hint
})

const preferredFoodLevelModel = computed({
  get: () => Number(settings.value.petTravelPreferredFoodLevel || 0),
  set: (val: number | string) => {
    settings.value.petTravelPreferredFoodLevel = Math.max(0, Math.min(5, Number(val) || 0))
  },
})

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

async function loadBagFoods() {
  const requestedId = String(currentAccountId.value || '')
  if (!requestedId) {
    bagFoodCountMap.value = {}
    return
  }
  try {
    const { data } = await api.get('/api/pet-travel', {
      headers: { 'x-account-id': requestedId },
    })
    if (String(currentAccountId.value || '') !== requestedId)
      return
    const items = Array.isArray(data?.data?.foodItems) ? data.data.foodItems : []
    const nextMap: Record<number, number> = {}
    for (const item of items) {
      const id = Number(item?.id || 0)
      const count = Number(item?.count || 0)
      if (id > 0 && count > 0)
        nextMap[id] = count
    }
    bagFoodCountMap.value = nextMap
  }
  catch {
    if (String(currentAccountId.value || '') === requestedId)
      bagFoodCountMap.value = {}
  }
}

watch(currentAccountId, () => {
  void loadFriends()
  void loadBagFoods()
})

onMounted(() => {
  void loadFriends()
  void loadBagFoods()
})
</script>

<template>
  <div class="border border-gray-200 rounded-lg p-4 dark:border-gray-700">
    <h4 class="mb-1 flex items-center gap-2 text-sm text-gray-900 font-semibold dark:text-gray-100">
      <span class="i-carbon-compass text-base text-amber-500" />
      宠物旅行策略
    </h4>
    <p class="mb-3 text-xs text-gray-500 dark:text-gray-400">
      自动出发绝不自动消耗钻石购买食物；若未指定食物或等级，始终按当前最高等级出发（背包食物等级非最高时自动购买最高等级金币食物）。
    </p>

    <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
      <div>
        <label class="mb-1 block text-xs text-gray-600 font-medium dark:text-gray-300">选狗策略</label>
        <BaseSelect
          v-model="settings.petTravelDogStrategy"
          :options="DOG_STRATEGIES"
        />
      </div>

      <div v-if="settings.petTravelDogStrategy === 'preferred'">
        <label class="mb-1 block text-xs text-gray-600 font-medium dark:text-gray-300">优先派遣宠物</label>
        <BaseSelect
          v-model="settings.petTravelPreferredDog"
          :options="DOG_OPTIONS"
        />
      </div>

      <div>
        <label class="mb-1 block text-xs text-gray-600 font-medium dark:text-gray-300">食物选择策略</label>
        <BaseSelect
          v-model="settings.petTravelFoodStrategy"
          :options="FOOD_STRATEGIES"
        />
      </div>

      <div v-if="settings.petTravelFoodStrategy === 'preferred'">
        <label class="mb-1 block text-xs text-gray-600 font-medium dark:text-gray-300">指定背包食物</label>
        <BaseSelect
          v-model="settings.petTravelPreferredFood"
          :options="foodOptionsWithBag"
          :page-size="8"
          placeholder="不指定（按当前最高等级）"
          search-placeholder="搜索食物名称 / 金币 / 钻石..."
        />
      </div>

      <div v-if="settings.petTravelFoodStrategy === 'level'">
        <label class="mb-1 block text-xs text-gray-600 font-medium dark:text-gray-300">指定食物等级</label>
        <BaseSelect
          v-model="preferredFoodLevelModel"
          :options="FOOD_LEVEL_OPTIONS"
          placeholder="不指定（按当前最高等级）"
        />
      </div>
    </div>

    <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
      {{ currentFoodStrategyHint }}
    </p>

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
