<script setup lang="ts">
import { ref } from 'vue'
import { itemText, usePanel } from './usePanel'

const props = defineProps<{
  type?: number
  formatEffect?: (effect: { effectType: number, value: number }) => string
}>()
const { data, loading, load, error } = usePanel()
const open = ref(false)

function toggle() {
  open.value = !open.value
  if (open.value) {
    if (props.type)
      void load('illustratedLevels', { type: props.type }, true)
    else
      void load('travelLevelBonus', {}, true)
  }
}
</script>

<template>
  <div class="my-2 text-sm">
    <button type="button" class="text-blue-600 font-medium dark:text-blue-300" :aria-expanded="open" @click="toggle">
      {{ open ? '收起' : '查看' }}{{ type ? '图鉴等级明细' : '旅行等级加成' }}
    </button>
    <div v-if="open" class="mt-2 max-h-72 overflow-auto rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40">
      <span v-if="loading" role="status">加载中…</span>
      <span v-else-if="error" role="alert">{{ error }}</span>
      <span v-else-if="!data?.length">{{ type ? '暂无等级明细' : '当前等级暂无加成' }}</span>
      <ul v-else-if="type" class="divide-y divide-gray-200 dark:divide-gray-700">
        <li v-for="row in data" :key="row.level" class="py-2">
          <b>Lv.{{ row.level }}</b> · 需要 {{ row.required }} 点
          <span v-if="row.rewards.length" class="ml-2">{{ row.claimed ? '已领取' : row.claimable ? '可领取' : '未达成' }}</span>
          <p v-if="row.rewards.length">{{ itemText(row.rewards) }}</p>
          <p v-if="formatEffect && row.effects.length" class="text-emerald-600 dark:text-emerald-300">
            {{ row.effects.map(formatEffect).join('、') }}
          </p>
        </li>
      </ul>
      <ul v-else class="grid gap-2 sm:grid-cols-2">
        <li v-for="row in data" :key="row.title">
          {{ row.title }} <strong>{{ row.percent > 0 ? '+' : '' }}{{ row.percent }}%</strong>
        </li>
      </ul>
    </div>
  </div>
</template>
