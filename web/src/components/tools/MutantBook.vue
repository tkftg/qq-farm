<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { onMounted, ref, watch } from 'vue'
import api from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'

const accountStore = useAccountStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)

const loading = ref(false)
const busy = ref(false)
const data = ref<any>(null)

function headers() {
  return { 'x-account-id': String(currentAccountId.value || '') }
}

async function load() {
  const aid = currentAccountId.value
  if (!aid)
    return
  loading.value = true
  try {
    const res = await api.get('/api/mutant-book', { headers: headers() })
    if (currentAccountId.value !== aid)
      return
    data.value = res.data?.data || null
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '读取变异图鉴失败')
  }
  finally {
    loading.value = false
  }
}

async function handleMarkRead() {
  if (!currentAccountId.value || busy.value)
    return
  busy.value = true
  try {
    const res = await api.post('/api/mutant-book/read', { bookType: 0 }, { headers: headers() })
    toast.success(res.data?.data?.message || '已清理红点')
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '操作失败')
  }
  finally {
    busy.value = false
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
            变异图鉴总览
          </h3>
          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            收录官方 {{ data?.totalCount ?? 0 }} 种变异效果 · 当前在种农田已触发 {{ data?.activeTypeCount ?? 0 }} 种
          </p>
        </div>
        <div class="flex items-center gap-2">
          <BaseButton variant="primary" size="sm" :loading="busy" @click="handleMarkRead">
            清除图鉴红点
          </BaseButton>
          <BaseButton variant="secondary" size="sm" :loading="loading" @click="load">
            刷新
          </BaseButton>
        </div>
      </div>
      <div v-if="data?.openTips" class="mt-3 rounded-xl bg-sky-500/10 px-3.5 py-2 text-xs text-sky-700 dark:text-sky-300">
        {{ data.openTips }}
      </div>
    </div>

    <div class="glass-panel rounded-2xl p-5">
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div
          v-for="item in data?.effects || []"
          :key="item.id"
          class="border rounded-xl p-3.5 text-xs transition-colors"
          :class="item.activeLandCount > 0
            ? 'border-pink-300 bg-pink-50/70 dark:border-pink-700/70 dark:bg-pink-950/30'
            : 'border-gray-200/70 bg-white/60 dark:border-gray-700/60 dark:bg-gray-800/40'"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 font-semibold text-gray-900 dark:text-gray-100">
              <span>{{ item.name }}</span>
              <span v-if="item.tag && item.tag !== '无'" class="rounded bg-black/5 px-1.5 py-0.5 text-[10px] text-gray-600 dark:bg-white/10 dark:text-gray-300">
                {{ item.tag }}
              </span>
            </div>
            <span
              v-if="item.activeLandCount > 0"
              class="rounded-full bg-pink-500 px-2 py-0.5 text-[10px] text-white"
            >
              在田 {{ item.activeLandCount }} 块
            </span>
          </div>
          <div class="mt-1.5 text-gray-700 dark:text-gray-200">
            {{ item.description || item.name }}
          </div>
          <div v-if="item.tips" class="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
            触发条件：{{ item.tips }}
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
