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

const autoClaimEnabled = computed(() => settings.value?.automation?.ranch_decor_auto_claim !== false)

function headers() {
  return { 'x-account-id': String(currentAccountId.value || '') }
}

async function load(force = false) {
  const aid = currentAccountId.value
  if (!aid)
    return
  loading.value = true
  try {
    const res = await api.get('/api/ranch-decor', {
      headers: headers(),
      params: { force: force ? '1' : '0' },
    })
    if (currentAccountId.value !== aid)
      return
    data.value = res.data?.data || null
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '读取牧场装饰失败')
  }
  finally {
    loading.value = false
  }
}

async function handleClaim() {
  if (!currentAccountId.value || busyKey.value)
    return
  busyKey.value = 'claim'
  try {
    const res = await api.post('/api/ranch-decor/claim', {}, { headers: headers() })
    toast.success(res.data?.data?.message || '领取成功')
    await load(true)
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '领取失败')
  }
  finally {
    busyKey.value = ''
  }
}

async function handlePlace(item: any) {
  if (!currentAccountId.value || busyKey.value)
    return
  busyKey.value = `place_${item.itemUid}`
  try {
    const res = await api.post('/api/ranch-decor/place', {
      itemUid: item.itemUid,
      kind: item.kind || 1,
    }, { headers: headers() })
    toast.success(res.data?.data?.message || '摆放成功')
    await load(true)
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '摆放失败')
  }
  finally {
    busyKey.value = ''
  }
}

async function handleRecall(item: any) {
  if (!currentAccountId.value || busyKey.value)
    return
  busyKey.value = `recall_${item.entityId}`
  try {
    const res = await api.post('/api/ranch-decor/recall', {
      entityId: item.entityId,
    }, { headers: headers() })
    toast.success(res.data?.data?.message || '已召回')
    await load(true)
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '召回失败')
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
    const res = await settingStore.updateAutomation(aid, { ranch_decor_auto_claim: next })
    if (res.ok)
      toast.success(next ? '已开启牧场装饰奖励自动领取' : '已关闭牧场装饰奖励自动领取')
    else
      toast.error(res.error || '保存失败')
  }
  finally {
    autoSaving.value = false
  }
}

watch(currentAccountId, () => {
  data.value = null
  void load(false)
})

onMounted(() => {
  void load(false)
})
</script>

<template>
  <div class="space-y-4">
    <div class="glass-panel rounded-2xl p-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="text-base text-gray-900 font-semibold dark:text-gray-100">
            牧场装饰与产出奖励
          </h3>
          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            已摆放 {{ data?.placedCount ?? 0 }} / {{ data?.slotLimit ?? 0 }} 槽位 ·
            待领取产出 {{ data?.pendingRewardTotal ?? 0 }} 份 ·
            套装光环 {{ data?.auras?.length ?? 0 }} 组
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="!data?.pendingRewardTotal || !!busyKey"
            :loading="busyKey === 'claim'"
            @click="handleClaim"
          >
            一键领取奖励
          </BaseButton>
          <BaseButton variant="secondary" size="sm" :loading="loading" @click="load(true)">
            刷新
          </BaseButton>
        </div>
      </div>

      <div class="mt-4 flex items-center justify-between rounded-xl bg-black/5 px-4 py-2.5 dark:bg-white/5">
        <div>
          <div class="text-xs font-medium text-gray-800 dark:text-gray-100">
            自动领取牧场装饰产出奖励（零消耗）
          </div>
          <div class="text-[11px] text-gray-500 dark:text-gray-400">
            日常巡检发现已摆放装饰有待领产出时自动调用 ClaimDecorRewards 领取
          </div>
        </div>
        <BaseSwitch :model-value="autoClaimEnabled" :disabled="autoSaving" @update:model-value="handleToggleAuto" />
      </div>

      <div v-if="data && data.available === false" class="mt-4 rounded-xl bg-amber-500/10 px-4 py-3 text-xs text-amber-700 dark:text-amber-300">
        {{ data.unavailableReason || '当前账号暂未解锁牧场装饰功能' }}
      </div>
    </div>

    <!-- 套装光环 -->
    <div v-if="data?.auras?.length" class="glass-panel rounded-2xl p-5">
      <h4 class="mb-3 text-sm text-gray-900 font-semibold dark:text-gray-100">
        装饰套装光环
      </h4>
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div
          v-for="aura in data.auras"
          :key="aura.seriesId"
          class="border border-gray-200/70 rounded-xl bg-white/60 p-3 text-xs dark:border-gray-700/60 dark:bg-gray-800/40"
        >
          <div class="flex items-center justify-between font-semibold">
            <span>系列 #{{ aura.seriesId }}</span>
            <span :class="aura.active ? 'text-emerald-600 dark:text-emerald-300' : 'text-gray-400'">
              {{ aura.active ? '已激活' : '未激活' }}（{{ aura.placedCount }}/{{ aura.activeThreshold }}）
            </span>
          </div>
          <div class="mt-1 text-gray-500 dark:text-gray-400">
            总加成 +{{ (aura.totalBonusBp / 100).toFixed(2) }}%
          </div>
        </div>
      </div>
    </div>

    <!-- 装饰列表 -->
    <div class="glass-panel rounded-2xl p-5">
      <h4 class="mb-3 text-sm text-gray-900 font-semibold dark:text-gray-100">
        牧场装饰列表
      </h4>
      <div v-if="!data?.decors?.length" class="py-8 text-center text-sm text-gray-400">
        暂无牧场装饰数据
      </div>
      <div v-else class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div
          v-for="item in data.decors"
          :key="`${item.entityId}-${item.itemUid}`"
          class="flex flex-col justify-between border border-gray-200/70 rounded-xl bg-white/60 p-3.5 text-xs dark:border-gray-700/60 dark:bg-gray-800/40"
        >
          <div>
            <div class="flex items-center justify-between gap-2">
              <span class="font-semibold text-gray-900 dark:text-gray-100">{{ item.name }}</span>
              <span
                class="rounded-full px-2 py-0.5 text-[11px]"
                :class="item.isPlaced
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                  : 'bg-gray-500/10 text-gray-500'"
              >
                {{ item.isPlaced ? '已摆放' : '未摆放' }} · {{ item.kindLabel }}
              </span>
            </div>
            <div v-if="item.maxCount > 0" class="mt-1.5 text-gray-600 dark:text-gray-300">
              待领产出：{{ item.pendingCount }} / {{ item.maxCount }}
            </div>
          </div>
          <div class="mt-3 flex justify-end gap-2">
            <BaseButton
              v-if="item.isPlaced"
              size="sm"
              variant="secondary"
              :loading="busyKey === `recall_${item.entityId}`"
              @click="handleRecall(item)"
            >
              召回
            </BaseButton>
            <BaseButton
              v-else-if="item.kind !== 2"
              size="sm"
              variant="primary"
              :loading="busyKey === `place_${item.itemUid}`"
              @click="handlePlace(item)"
            >
              摆放
            </BaseButton>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
