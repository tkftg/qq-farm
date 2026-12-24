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

const autoClaimEnabled = computed(() => settings.value?.automation?.weak_guide_auto_claim !== false)

function headers() {
  return { 'x-account-id': String(currentAccountId.value || '') }
}

async function load() {
  const aid = currentAccountId.value
  if (!aid)
    return
  loading.value = true
  try {
    const res = await api.get('/api/guide', { headers: headers() })
    if (currentAccountId.value !== aid)
      return
    data.value = res.data?.data || null
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '读取弱引导进度失败')
  }
  finally {
    loading.value = false
  }
}

async function handleClaim(nodeId = 0) {
  if (!currentAccountId.value || busyKey.value)
    return
  busyKey.value = nodeId ? `claim_${nodeId}` : 'claim_all'
  try {
    const res = await api.post('/api/guide/claim', { nodeId }, { headers: headers() })
    toast.success(res.data?.data?.message || '领取成功')
    await load()
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '领取失败')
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
    const res = await settingStore.updateAutomation(aid, { weak_guide_auto_claim: next })
    if (res.ok)
      toast.success(next ? '已开启弱引导奖励自动领取' : '已关闭弱引导奖励自动领取')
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
            弱引导任务与领奖
          </h3>
          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            可领取 {{ data?.claimableCount ?? 0 }} 项 · 已领取 {{ data?.claimedCount ?? 0 }} / {{ data?.totalCount ?? 0 }} 项
          </p>
        </div>
        <div class="flex items-center gap-2">
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="!data?.claimableCount || !!busyKey"
            :loading="busyKey === 'claim_all'"
            @click="handleClaim(0)"
          >
            一键全部领取
          </BaseButton>
          <BaseButton variant="secondary" size="sm" :loading="loading" @click="load">
            刷新
          </BaseButton>
        </div>
      </div>

      <div class="mt-4 flex items-center justify-between rounded-xl bg-black/5 px-4 py-2.5 dark:bg-white/5">
        <div>
          <div class="text-xs font-medium text-gray-800 dark:text-gray-100">
            自动领取已完成弱引导奖励（零消耗）
          </div>
          <div class="text-[11px] text-gray-500 dark:text-gray-400">
            日常巡检发现有状态为可领取的引导节点时自动领取奖励
          </div>
        </div>
        <BaseSwitch :model-value="autoClaimEnabled" :disabled="autoSaving" @update:model-value="handleToggleAuto" />
      </div>
    </div>

    <div class="glass-panel rounded-2xl p-5">
      <h4 class="mb-3 text-sm text-gray-900 font-semibold dark:text-gray-100">
        弱引导节点列表
      </h4>
      <div v-if="!data?.nodes?.length" class="py-8 text-center text-sm text-gray-400">
        当前账号暂无弱引导节点记录
      </div>
      <div v-else class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div
          v-for="node in data.nodes"
          :key="node.id"
          class="flex items-center justify-between gap-2 border border-gray-200/70 rounded-xl bg-white/60 p-3 text-xs dark:border-gray-700/60 dark:bg-gray-800/40"
        >
          <div>
            <div class="font-semibold text-gray-900 dark:text-gray-100">
              引导节点 #{{ node.id }}
            </div>
            <div class="mt-0.5 text-gray-500 dark:text-gray-400">
              奖励：{{ node.items.map((i: any) => `${i.name}×${i.count}`).join('、') || '-' }}
            </div>
          </div>
          <BaseButton
            v-if="node.claimable"
            size="sm"
            variant="primary"
            :loading="busyKey === `claim_${node.id}`"
            @click="handleClaim(node.id)"
          >
            领取
          </BaseButton>
          <span v-else class="text-xs" :class="node.claimed ? 'text-emerald-600' : 'text-gray-400'">
            {{ node.statusLabel }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>
