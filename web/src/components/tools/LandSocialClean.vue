<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import api from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountStore } from '@/stores/account'
import { useSettingStore } from '@/stores/setting'
import { useToastStore } from '@/stores/toast'

const accountStore = useAccountStore()
const settingStore = useSettingStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)
const { settings } = storeToRefs(settingStore)

const loading = ref(false)
const busyKey = ref('')
const autoSaving = ref(false)
const data = ref<any>(null)

const autoCleanEnabled = computed(() => settings.value?.automation?.clean_social_items_auto !== false)

function headers() {
  return { 'x-account-id': String(currentAccountId.value || '') }
}

function formatOwner(item: any) {
  const name = String(item?.ownerName || '').trim()
  const gid = Number(item?.ownerGid) || 0
  if (name === '自己')
    return '自己'
  if (name && gid > 0)
    return `${name} (GID:${gid})`
  if (name)
    return name
  if (gid > 0)
    return `GID:${gid}`
  return ''
}

function formatPutTime(ts: number) {
  const raw = Number(ts) || 0
  if (raw <= 0)
    return ''
  const ms = raw > 1e12 ? raw : raw * 1000
  const d = new Date(ms)
  if (Number.isNaN(d.getTime()))
    return ''
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function load() {
  const aid = currentAccountId.value
  if (!aid)
    return
  loading.value = true
  try {
    const res = await api.get('/api/land-social', { headers: headers() })
    if (currentAccountId.value !== aid)
      return
    data.value = res.data?.data || null
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '检查地块社交道具失败')
  }
  finally {
    loading.value = false
  }
}

async function cleanItems(landIds: number[] = [], itemIds: number[] = [], key = 'clean_all') {
  if (!currentAccountId.value || busyKey.value)
    return
  busyKey.value = key
  try {
    const res = await api.post('/api/land-social/clean', { landIds, itemIds }, { headers: headers() })
    toast.success(res.data?.data?.message || '清理完成')
    await load()
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '清理失败')
  }
  finally {
    busyKey.value = ''
  }
}

async function handleToggleAuto(val: boolean | undefined) {
  const aid = currentAccountId.value
  if (!aid || autoSaving.value)
    return
  autoSaving.value = true
  try {
    const next = val !== false
    const res = await settingStore.updateAutomation(aid, { clean_social_items_auto: next })
    if (res.ok)
      toast.success(next ? '已开启地块扫雪与社交道具自动清理' : '已关闭地块扫雪与社交道具自动清理')
    else
      toast.error(res.error || '保存失败')
  }
  finally {
    autoSaving.value = false
  }
}

watch(currentAccountId, () => {
  data.value = null
  void load()
})

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="space-y-4">
    <div class="glass-panel rounded-2xl p-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="text-base text-gray-900 font-semibold dark:text-gray-100">
            地块扫雪与社交道具清理
          </h3>
          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            当前检测到 {{ data?.totalCount ?? 0 }} 项地块社交道具（其中雪球 {{ data?.snowballCount ?? 0 }} 个）·
            支持清理雪球、黄金虫、足球、乌云等
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="!data?.totalCount || !!busyKey"
            :loading="busyKey === 'clean_all'"
            @click="cleanItems([], [], 'clean_all')"
          >
            一键全部清理
          </BaseButton>
          <BaseButton variant="secondary" size="sm" :loading="loading" @click="load">
            刷新
          </BaseButton>
        </div>
      </div>

      <div class="mt-4 flex items-center justify-between rounded-xl bg-black/5 px-4 py-2.5 dark:bg-white/5">
        <div>
          <div class="text-xs font-medium text-gray-800 dark:text-gray-100">
            自动清理自家地块雪球与社交道具（零消耗）
          </div>
          <div class="text-[11px] text-gray-500 dark:text-gray-400">
            巡检发现地块存在雪球（10024）、黄金虫、足球、乌云时自动调用 CleanSocialItems 清理
          </div>
        </div>
        <BaseSwitch :model-value="autoCleanEnabled" :disabled="autoSaving" @update:model-value="handleToggleAuto" />
      </div>
    </div>

    <div class="glass-panel rounded-2xl p-5">
      <h4 class="mb-3 text-sm text-gray-900 font-semibold dark:text-gray-100">
        待清理地块明细
      </h4>
      <div v-if="!data?.items?.length" class="py-8 text-center text-sm text-gray-400">
        当前自家农田很干净，没有雪球或社交道具
      </div>
      <div v-else class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div
          v-for="item in data.items"
          :key="`${item.landId}-${item.itemId}`"
          class="flex items-center justify-between gap-2 border border-gray-200/70 rounded-xl bg-white/60 p-3 text-xs dark:border-gray-700/60 dark:bg-gray-800/40"
        >
          <div>
            <div class="font-semibold text-gray-900 dark:text-gray-100">
              地块 #{{ item.landId }} · {{ item.itemName }}
            </div>
            <div class="mt-0.5 text-gray-500 dark:text-gray-400">
              作物：{{ item.plantName }}<span v-if="formatOwner(item)"> · 放置者：{{ formatOwner(item) }}</span><span v-if="formatPutTime(item.putTime)"> · {{ formatPutTime(item.putTime) }}</span>
            </div>
          </div>
          <BaseButton
            size="sm"
            variant="secondary"
            :loading="busyKey === `clean_${item.landId}_${item.itemId}`"
            @click="cleanItems([item.landId], [item.itemId], `clean_${item.landId}_${item.itemId}`)"
          >
            清理
          </BaseButton>
        </div>
      </div>
    </div>
  </div>
</template>
