<script setup lang="ts">
import { ref } from 'vue'

interface BagSeedItem {
  seedId: number
  name: string
  count: number
  requiredLevel: number
  image?: string
  plantSize: number
}

defineProps<{
  seeds: BagSeedItem[]
  sortedSeeds: BagSeedItem[]
  unplannedSeeds: BagSeedItem[]
  loading: boolean
  error: string | null
}>()

const emit = defineEmits<{
  reset: []
  move: [seedId: number, direction: -1 | 1]
  reorder: [sourceSeedId: number, targetSeedId: number]
  pinTop: [seedId: number]
  remove: [seedId: number]
  add: [seedId: number]
  addAll: []
  dragStart: [seedId: number, event: DragEvent]
  dragOver: [seedId: number, event: DragEvent]
  drop: [seedId: number, event: DragEvent]
}>()

const draggingSeedId = ref<number | null>(null)
const dragOverSeedId = ref<number | null>(null)

let touchSourceId: number | null = null
let touchStartX = 0
let touchStartY = 0
let touchDragging = false

function clearDragState() {
  draggingSeedId.value = null
  dragOverSeedId.value = null
}

function handleDragStart(seedId: number, event: DragEvent) {
  draggingSeedId.value = seedId
  dragOverSeedId.value = null
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(seedId))
  }
  emit('dragStart', seedId, event)
}

function handleDragEnter(seedId: number, event: DragEvent) {
  if (draggingSeedId.value === null)
    return
  event.preventDefault()
  if (draggingSeedId.value !== seedId)
    dragOverSeedId.value = seedId
}

function handleDragOver(seedId: number, event: DragEvent) {
  event.preventDefault()
  if (event.dataTransfer)
    event.dataTransfer.dropEffect = 'move'
  if (draggingSeedId.value !== null && draggingSeedId.value !== seedId)
    dragOverSeedId.value = seedId
  emit('dragOver', seedId, event)
}

function handleDrop(seedId: number, event: DragEvent) {
  event.preventDefault()
  const raw = Number(event.dataTransfer?.getData('text/plain') || '')
  const sourceId = draggingSeedId.value ?? (Number.isFinite(raw) && raw > 0 ? raw : null)
  clearDragState()
  if (sourceId && sourceId !== seedId)
    emit('reorder', sourceId, seedId)
  emit('drop', seedId, event)
}

function handleDragEnd() {
  clearDragState()
}

function findSeedIdAtPoint(clientX: number, clientY: number): number | null {
  const el = document.elementFromPoint(clientX, clientY)
  const card = el?.closest<HTMLElement>('[data-bag-seed-id]')
  if (!card)
    return null
  const id = Number(card.dataset.bagSeedId || '')
  return Number.isFinite(id) && id > 0 ? id : null
}

function handleTouchStart(seedId: number, event: TouchEvent) {
  if (event.touches.length !== 1)
    return
  const touch = event.touches[0]!
  touchSourceId = seedId
  touchStartX = touch.clientX
  touchStartY = touch.clientY
  touchDragging = false
}

function handleTouchMove(event: TouchEvent) {
  if (touchSourceId === null || event.touches.length !== 1)
    return
  const touch = event.touches[0]!
  if (!touchDragging) {
    const dx = Math.abs(touch.clientX - touchStartX)
    const dy = Math.abs(touch.clientY - touchStartY)
    if (dx < 4 && dy < 4)
      return
    touchDragging = true
    draggingSeedId.value = touchSourceId
  }
  event.preventDefault()
  const targetId = findSeedIdAtPoint(touch.clientX, touch.clientY)
  dragOverSeedId.value = targetId && targetId !== touchSourceId ? targetId : null
}

function handleTouchEnd() {
  if (touchDragging && touchSourceId !== null && dragOverSeedId.value !== null && dragOverSeedId.value !== touchSourceId)
    emit('reorder', touchSourceId, dragOverSeedId.value)
  touchSourceId = null
  touchDragging = false
  clearDragState()
}

function handleTouchCancel() {
  touchSourceId = null
  touchDragging = false
  clearDragState()
}
</script>

<template>
  <div class="border border-amber-200 rounded-lg bg-amber-50/70 p-3 space-y-3 dark:border-amber-800/50 dark:bg-amber-900/20">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <div class="text-sm text-amber-900 font-semibold dark:text-amber-200">
          背包种子优先顺序
        </div>
        <p class="mt-1 text-xs text-amber-700/90 dark:text-amber-300/90">
          支持按住卡片直接拖拽排序（桌面端整卡可拖、手机端按住左侧拖拽手柄可拖），也可一键置顶或上下微调；开启 2×2 优先时，四格种子会先用于预留区域，其余空地再按第二优先策略补种。
        </p>
      </div>
      <button
        class="rounded bg-amber-100 px-2 py-1 text-xs text-amber-700 transition dark:bg-amber-900/50 hover:bg-amber-200 dark:text-amber-300 dark:hover:bg-amber-900/70"
        @click="emit('reset')"
      >
        重置顺序
      </button>
      <button
        v-if="unplannedSeeds.length > 0"
        class="rounded bg-emerald-100 px-2 py-1 text-xs text-emerald-700 transition dark:bg-emerald-900/50 hover:bg-emerald-200 dark:text-emerald-300 dark:hover:bg-emerald-900/70"
        @click="emit('addAll')"
      >
        全部加入优先
      </button>
    </div>

    <div v-if="loading" class="py-4 text-center text-sm text-amber-700 dark:text-amber-300">
      加载中...
    </div>
    <div v-else-if="error" class="py-4 text-center text-sm text-red-600 dark:text-red-400">
      {{ error }}
    </div>
    <div v-else-if="seeds.length === 0" class="py-4 text-center text-sm text-amber-700 dark:text-amber-300">
      背包中暂无种子
    </div>
    <div v-else-if="sortedSeeds.length === 0" class="py-4 text-center text-sm text-amber-700 dark:text-amber-300">
      优先列表为空，可重置顺序恢复背包种子。
    </div>
    <div v-else class="grid gap-2 lg:grid-cols-3 sm:grid-cols-2">
      <div
        v-for="(seed, index) in sortedSeeds"
        :key="seed.seedId"
        :data-bag-seed-id="seed.seedId"
        class="flex cursor-grab select-none items-center gap-2 border border-amber-200 rounded-lg bg-white p-2 transition-all active:cursor-grabbing dark:border-amber-700/50 dark:bg-gray-800"
        :class="{
          'opacity-45 border-dashed scale-[0.98]': draggingSeedId === seed.seedId,
          'border-amber-500 ring-2 ring-amber-400/70 bg-amber-50/70 scale-[1.01] dark:bg-amber-900/30': dragOverSeedId === seed.seedId && draggingSeedId !== seed.seedId,
        }"
        draggable="true"
        @dragstart="handleDragStart(seed.seedId, $event)"
        @dragenter="handleDragEnter(seed.seedId, $event)"
        @dragover="handleDragOver(seed.seedId, $event)"
        @drop="handleDrop(seed.seedId, $event)"
        @dragend="handleDragEnd"
      >
        <div
          class="flex shrink-0 cursor-grab touch-none items-center rounded py-1 text-gray-400 transition active:cursor-grabbing dark:text-gray-500 hover:text-amber-600 dark:hover:text-amber-300"
          title="按住拖拽排序"
          aria-label="按住拖拽排序"
          @touchstart="handleTouchStart(seed.seedId, $event)"
          @touchmove="handleTouchMove($event)"
          @touchend="handleTouchEnd"
          @touchcancel="handleTouchCancel"
        >
          <div class="i-carbon-draggable text-base" />
        </div>
        <div class="h-8 w-8 flex shrink-0 items-center justify-center rounded bg-amber-100 text-xs text-amber-700 font-bold dark:bg-amber-900/50 dark:text-amber-300">
          {{ index + 1 }}
        </div>
        <img v-if="seed.image" :src="seed.image" :alt="seed.name" draggable="false" class="h-9 w-9 shrink-0 object-contain">
        <div class="min-w-0 flex-1">
          <div class="truncate text-sm text-gray-800 font-medium dark:text-gray-200">
            {{ seed.name }}
            <span v-if="seed.plantSize === 0" class="ml-1 text-xs text-amber-600">占地待确认</span>
            <span v-if="seed.plantSize === 2" class="ml-1 text-xs text-emerald-600 dark:text-emerald-400">2×2</span>
          </div>
          <div class="text-xs text-gray-500 dark:text-gray-400">
            数量: {{ seed.count }} | 等级: {{ seed.requiredLevel }}
          </div>
        </div>
        <div
          class="grid grid-cols-2 shrink-0 gap-1"
          draggable="false"
          @mousedown.stop
          @touchstart.stop
        >
          <button
            class="rounded p-1 text-gray-400 transition disabled:cursor-not-allowed hover:bg-amber-50 hover:text-amber-600 disabled:opacity-30 dark:hover:bg-amber-900/30"
            title="置顶到第 1 位"
            aria-label="置顶到第 1 位"
            :disabled="index === 0"
            @click="emit('pinTop', seed.seedId)"
          >
            <div class="i-carbon-up-to-top text-sm" />
          </button>
          <button
            class="rounded p-1 text-gray-400 transition hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-900/20"
            title="移出优先列表"
            aria-label="移出优先列表"
            @click="emit('remove', seed.seedId)"
          >
            <div class="i-carbon-close text-sm" />
          </button>
          <button
            class="rounded p-1 text-gray-400 transition disabled:cursor-not-allowed hover:bg-gray-100 hover:text-gray-600 disabled:opacity-30 dark:hover:bg-gray-700"
            title="上移一位"
            aria-label="上移一位"
            :disabled="index === 0"
            @click="emit('move', seed.seedId, -1)"
          >
            <div class="i-carbon-arrow-up text-sm" />
          </button>
          <button
            class="rounded p-1 text-gray-400 transition disabled:cursor-not-allowed hover:bg-gray-100 hover:text-gray-600 disabled:opacity-30 dark:hover:bg-gray-700"
            title="下移一位"
            aria-label="下移一位"
            :disabled="index === sortedSeeds.length - 1"
            @click="emit('move', seed.seedId, 1)"
          >
            <div class="i-carbon-arrow-down text-sm" />
          </button>
        </div>
      </div>
    </div>

    <div v-if="unplannedSeeds.length > 0" class="space-y-2">
      <div class="text-xs text-amber-700/90 dark:text-amber-300/90">
        背包中还有 {{ unplannedSeeds.length }} 种未加入优先列表的种子（后台种植仍会按兜底顺序消耗，可加入后调整顺序）：
      </div>
      <div class="grid gap-2 lg:grid-cols-3 sm:grid-cols-2">
        <div
          v-for="seed in unplannedSeeds"
          :key="seed.seedId"
          class="flex items-center gap-2 border border-amber-300 rounded-lg border-dashed bg-white/60 p-2 dark:border-amber-700/60 dark:bg-gray-800/60"
        >
          <img v-if="seed.image" :src="seed.image" :alt="seed.name" class="h-9 w-9 shrink-0 object-contain">
          <div class="min-w-0 flex-1">
            <div class="truncate text-sm text-gray-800 font-medium dark:text-gray-200">
              {{ seed.name }}
              <span v-if="seed.plantSize === 0" class="ml-1 text-xs text-amber-600">占地待确认</span>
              <span v-if="seed.plantSize === 2" class="ml-1 text-xs text-emerald-600 dark:text-emerald-400">2×2</span>
            </div>
            <div class="text-xs text-gray-500 dark:text-gray-400">
              数量: {{ seed.count }} | 等级: {{ seed.requiredLevel }}
            </div>
          </div>
          <button
            class="rounded p-1 text-emerald-500 transition hover:bg-emerald-50 hover:text-emerald-600 dark:hover:bg-emerald-900/20"
            title="加入优先列表"
            aria-label="加入优先列表"
            @click="emit('add', seed.seedId)"
          >
            <div class="i-carbon-add text-sm" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
