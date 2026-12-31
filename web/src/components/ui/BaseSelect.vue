<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useId, watch } from 'vue'

export interface BaseSelectOption {
  label: string
  value: string | number
  disabled?: boolean
  group?: string
  hint?: string
}

const props = withDefaults(defineProps<{
  label?: string
  options?: BaseSelectOption[]
  disabled?: boolean
  placeholder?: string
  size?: 'sm' | 'md'
  pageSize?: number
  searchable?: boolean
  searchPlaceholder?: string
  dropdownMinWidth?: number
}>(), {
  size: 'md',
  pageSize: 8,
  searchable: undefined,
  searchPlaceholder: '搜索选项...',
})

const emit = defineEmits<{
  (e: 'change', value: string | number): void
}>()

const model = defineModel<string | number>()

const isOpen = ref(false)
const containerRef = ref<HTMLElement | null>(null)
const triggerRef = ref<HTMLElement | null>(null)
const dropdownRef = ref<HTMLElement | null>(null)

const searchQuery = ref('')
const currentPage = ref(1)
const openUpward = ref(false)
const dropdownStyle = ref<Record<string, string>>({})
const activeIndex = ref(-1)
const labelId = useId()

const normalizedOptions = computed<BaseSelectOption[]>(() => props.options || [])

const effectivePageSize = computed(() => {
  const n = Number(props.pageSize)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
})

const showSearch = computed(() => {
  if (props.searchable !== undefined)
    return props.searchable
  return effectivePageSize.value > 0 && normalizedOptions.value.length > effectivePageSize.value
})

const filteredOptions = computed(() => {
  const kw = searchQuery.value.trim().toLowerCase()
  if (!kw)
    return normalizedOptions.value
  return normalizedOptions.value.filter((opt) => {
    const label = String(opt.label || '').toLowerCase()
    const group = String(opt.group || '').toLowerCase()
    const hint = String(opt.hint || '').toLowerCase()
    const val = String(opt.value ?? '').toLowerCase()
    return label.includes(kw) || group.includes(kw) || hint.includes(kw) || val.includes(kw)
  })
})

const isPaginated = computed(() => {
  return effectivePageSize.value > 0 && filteredOptions.value.length > effectivePageSize.value
})

const totalPages = computed(() => {
  if (!isPaginated.value)
    return 1
  return Math.max(1, Math.ceil(filteredOptions.value.length / effectivePageSize.value))
})

const visibleOptions = computed(() => {
  if (!isPaginated.value)
    return filteredOptions.value
  const page = Math.min(Math.max(1, currentPage.value), totalPages.value)
  const start = (page - 1) * effectivePageSize.value
  return filteredOptions.value.slice(start, start + effectivePageSize.value)
})

const selectedOption = computed(() => {
  return normalizedOptions.value.find(opt => opt.value === model.value) || null
})

const selectedLabel = computed(() => {
  return selectedOption.value ? selectedOption.value.label : (props.placeholder || '请选择')
})

function syncPageToSelection() {
  if (!effectivePageSize.value) {
    currentPage.value = 1
    return
  }
  const idx = filteredOptions.value.findIndex(opt => opt.value === model.value)
  if (idx >= 0) {
    currentPage.value = Math.floor(idx / effectivePageSize.value) + 1
  }
  else {
    currentPage.value = 1
  }
}

function updatePosition() {
  if (!triggerRef.value)
    return
  const rect = triggerRef.value.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  const margin = 8
  const gap = 6

  const minWidth = Math.max(
    rect.width,
    props.dropdownMinWidth || (isPaginated.value || showSearch.value ? 228 : 0),
  )
  const width = Math.min(Math.max(rect.width, minWidth), vw - margin * 2)

  let left = rect.left
  if (left + width > vw - margin) {
    left = Math.max(margin, vw - margin - width)
  }
  left = Math.max(margin, left)

  const measuredHeight = dropdownRef.value?.offsetHeight || 280
  const spaceBelow = vh - rect.bottom - margin - gap
  const spaceAbove = rect.top - margin - gap
  const shouldOpenUp = spaceBelow < Math.min(measuredHeight, 260) && spaceAbove > spaceBelow

  openUpward.value = shouldOpenUp

  if (shouldOpenUp) {
    const bottom = Math.max(margin, vh - rect.top + gap)
    dropdownStyle.value = {
      position: 'fixed',
      left: `${Math.round(left)}px`,
      bottom: `${Math.round(bottom)}px`,
      width: `${Math.round(width)}px`,
      maxHeight: `${Math.max(160, Math.floor(spaceAbove))}px`,
    }
  }
  else {
    const top = Math.min(vh - margin - 120, rect.bottom + gap)
    dropdownStyle.value = {
      position: 'fixed',
      left: `${Math.round(left)}px`,
      top: `${Math.round(top)}px`,
      width: `${Math.round(width)}px`,
      maxHeight: `${Math.max(160, Math.floor(spaceBelow))}px`,
    }
  }
}

function openDropdown() {
  if (props.disabled)
    return
  searchQuery.value = ''
  syncPageToSelection()
  const idx = visibleOptions.value.findIndex(o => o.value === model.value && !o.disabled)
  activeIndex.value = idx >= 0 ? idx : visibleOptions.value.findIndex(o => !o.disabled)
  isOpen.value = true
  nextTick(() => {
    updatePosition()
    // 二次校正防止渲染后实际高度影响向上/向下方向
    requestAnimationFrame(() => {
      if (isOpen.value)
        updatePosition()
    })
  })
}

function closeDropdown() {
  if (!isOpen.value)
    return
  isOpen.value = false
  searchQuery.value = ''
  activeIndex.value = -1
}

function toggleDropdown() {
  if (props.disabled)
    return
  if (isOpen.value)
    closeDropdown()
  else
    openDropdown()
}

function selectOption(opt: BaseSelectOption) {
  if (opt.disabled)
    return
  model.value = opt.value
  closeDropdown()
  emit('change', opt.value)
}

function goPrevPage() {
  if (currentPage.value > 1) {
    currentPage.value -= 1
    nextTick(() => updatePosition())
  }
}

function goNextPage() {
  if (currentPage.value < totalPages.value) {
    currentPage.value += 1
    nextTick(() => updatePosition())
  }
}

function handleDocumentClick(e: MouseEvent) {
  if (!isOpen.value)
    return
  const target = e.target as Node | null
  if (!target)
    return
  if (containerRef.value?.contains(target) || dropdownRef.value?.contains(target))
    return
  closeDropdown()
}

function moveActiveIndex(delta: number) {
  const list = visibleOptions.value
  if (!list.length)
    return
  let next = activeIndex.value
  for (let step = 0; step < list.length; step += 1) {
    next = (next + delta + list.length) % list.length
    if (!list[next]?.disabled) {
      activeIndex.value = next
      return
    }
  }
}

function handleKeydown(e: KeyboardEvent) {
  if (!isOpen.value)
    return
  if (e.key === 'Escape') {
    e.preventDefault()
    closeDropdown()
    triggerRef.value?.focus()
    return
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    moveActiveIndex(1)
    return
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault()
    moveActiveIndex(-1)
    return
  }
  if (e.key === 'Home') {
    e.preventDefault()
    activeIndex.value = visibleOptions.value.findIndex(o => !o.disabled)
    return
  }
  if (e.key === 'End') {
    e.preventDefault()
    for (let i = visibleOptions.value.length - 1; i >= 0; i -= 1) {
      if (!visibleOptions.value[i]?.disabled) {
        activeIndex.value = i
        break
      }
    }
    return
  }
  if (e.key === 'Enter' && activeIndex.value >= 0) {
    const picked = visibleOptions.value[activeIndex.value]
    if (picked && !picked.disabled) {
      e.preventDefault()
      selectOption(picked)
      triggerRef.value?.focus()
    }
  }
}

function handleViewportChange(e: Event) {
  if (!isOpen.value)
    return
  // 忽略下拉弹层内部列表滚动
  const target = e.target as Node | null
  if (target && dropdownRef.value?.contains(target))
    return
  updatePosition()
}

watch(searchQuery, () => {
  currentPage.value = 1
  if (isOpen.value) {
    nextTick(() => updatePosition())
  }
})

watch(() => props.options, () => {
  if (currentPage.value > totalPages.value) {
    currentPage.value = totalPages.value
  }
})

onMounted(() => {
  document.addEventListener('mousedown', handleDocumentClick)
  document.addEventListener('keydown', handleKeydown)
  window.addEventListener('resize', handleViewportChange)
  window.addEventListener('scroll', handleViewportChange, true)
})

onUnmounted(() => {
  document.removeEventListener('mousedown', handleDocumentClick)
  document.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('resize', handleViewportChange)
  window.removeEventListener('scroll', handleViewportChange, true)
})
</script>

<template>
  <div ref="containerRef" class="base-select-root flex flex-col gap-1.5">
    <label v-if="label" :id="labelId" class="text-sm text-gray-700 font-medium dark:text-gray-300">
      {{ label }}
    </label>
    <div class="relative">
      <!-- Glass Trigger -->
      <button
        ref="triggerRef"
        type="button"
        :disabled="disabled"
        :aria-expanded="isOpen"
        :aria-labelledby="label ? labelId : undefined"
        aria-haspopup="listbox"
        class="base-select-trigger w-full flex items-center justify-between gap-2 text-left outline-none transition-[border-color,box-shadow,background-color] duration-200"
        :class="[
          size === 'sm' ? 'rounded-lg px-2.5 py-1.5 text-xs' : 'rounded-xl px-3 py-2 text-sm',
          disabled ? 'is-disabled cursor-not-allowed opacity-60' : 'cursor-pointer',
          { 'is-open': isOpen },
        ]"
        @click="toggleDropdown"
      >
        <span
          class="min-w-0 flex-1 truncate"
          :class="{ 'base-select-placeholder': !selectedOption }"
        >
          {{ selectedLabel }}
        </span>
        <div
          class="base-select-chevron i-carbon-chevron-down shrink-0 transition-transform duration-200"
          :class="[
            size === 'sm' ? 'text-sm' : 'text-base',
            { 'rotate-180': isOpen },
          ]"
        />
      </button>

      <!-- Teleported Glass Popover -->
      <Teleport to="body">
        <Transition
          enter-active-class="transition duration-150 ease-out"
          :enter-from-class="openUpward ? 'translate-y-1 scale-98 opacity-0' : '-translate-y-1 scale-98 opacity-0'"
          enter-to-class="translate-y-0 scale-100 opacity-100"
          leave-active-class="transition duration-100 ease-in"
          leave-from-class="translate-y-0 scale-100 opacity-100"
          :leave-to-class="openUpward ? 'translate-y-1 scale-98 opacity-0' : '-translate-y-1 scale-98 opacity-0'"
        >
          <div
            v-if="isOpen"
            ref="dropdownRef"
            role="listbox"
            class="base-select-popover glass-panel z-[120] flex flex-col overflow-hidden"
            :style="dropdownStyle"
            @mousedown.stop
          >
            <!-- Search Bar (auto-enabled when options exceed pageSize) -->
            <div v-if="showSearch" class="base-select-search-wrap shrink-0 p-2">
              <div class="base-select-search-box flex items-center gap-1.5 rounded-lg px-2.5 py-1.5">
                <div class="i-carbon-search shrink-0 text-xs opacity-60" />
                <input
                  v-model="searchQuery"
                  type="text"
                  :placeholder="searchPlaceholder"
                  :aria-label="searchPlaceholder || '搜索选项'"
                  class="w-full bg-transparent text-xs outline-none"
                >
                <button
                  v-if="searchQuery"
                  type="button"
                  class="base-select-clear shrink-0 rounded p-0.5 transition-opacity hover:opacity-100"
                  aria-label="清空搜索"
                  @click="searchQuery = ''"
                >
                  <div class="i-carbon-close text-xs" />
                </button>
              </div>
            </div>

            <!-- Options List -->
            <div class="base-select-list flex-1 overflow-y-auto p-1.5 space-y-0.5">
              <template v-if="visibleOptions.length">
                <button
                  v-for="(opt, idx) in visibleOptions"
                  :key="String(opt.value)"
                  type="button"
                  role="option"
                  :aria-selected="model === opt.value"
                  :disabled="opt.disabled"
                  class="base-select-option w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors"
                  :class="[
                    size === 'sm' ? 'text-xs' : 'text-sm',
                    {
                      'bg-[var(--accent-soft)]': activeIndex === idx && model !== opt.value,
                      'is-selected': model === opt.value,
                      'is-disabled': opt.disabled,
                    },
                  ]"
                  @mouseenter="activeIndex = idx"
                  @click="selectOption(opt)"
                >
                  <span class="min-w-0 flex flex-1 items-center gap-1.5">
                    <span
                      v-if="opt.group"
                      class="base-select-group-tag shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium leading-none"
                    >
                      {{ opt.group }}
                    </span>
                    <span class="min-w-0 flex-1 truncate">
                      <slot name="option" :option="opt" :selected="model === opt.value">
                        {{ opt.label }}
                      </slot>
                    </span>
                    <span v-if="opt.hint" class="base-select-hint shrink-0 text-[11px]">
                      {{ opt.hint }}
                    </span>
                  </span>
                  <div
                    v-if="model === opt.value"
                    class="i-carbon-checkmark shrink-0 text-sm"
                  />
                </button>
              </template>
              <div v-else class="px-3 py-4 text-center text-xs opacity-60">
                {{ searchQuery ? '无匹配选项' : '暂无选项' }}
              </div>
            </div>

            <!-- Glass Pagination Footer -->
            <div v-if="isPaginated" class="base-select-pager shrink-0 flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]">
              <span class="base-select-pager-meta">
                共 {{ filteredOptions.length }} 项
              </span>
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  class="base-select-page-btn flex items-center justify-center rounded-md px-2 py-1 transition-colors"
                  :disabled="currentPage <= 1"
                  aria-label="上一页"
                  @click="goPrevPage"
                >
                  上一页
                </button>
                <span class="base-select-page-indicator px-1.5 font-medium tabular-nums">
                  {{ currentPage }} / {{ totalPages }}
                </span>
                <button
                  type="button"
                  class="base-select-page-btn flex items-center justify-center rounded-md px-2 py-1 transition-colors"
                  :disabled="currentPage >= totalPages"
                  aria-label="下一页"
                  @click="goNextPage"
                >
                  下一页
                </button>
              </div>
            </div>
          </div>
        </Transition>
      </Teleport>
    </div>
  </div>
</template>

<style scoped>
.base-select-trigger {
  background: var(--glass-bg);
  border: 1px solid var(--glass-edge);
  color: var(--theme-text);
  backdrop-filter: var(--glass-filter);
  box-shadow:
    inset 0 1px 0 var(--glass-shine),
    0 2px 8px rgb(18 32 55 / 5%);
}

.base-select-trigger:hover:not(.is-disabled):not(.is-open) {
  border-color: var(--surface-border-strong);
  box-shadow:
    inset 0 1px 0 var(--glass-shine),
    0 4px 14px rgb(18 32 55 / 8%);
}

.base-select-trigger.is-open,
.base-select-trigger:focus-visible {
  border-color: var(--theme-primary);
  box-shadow:
    0 0 0 3px var(--panel-glow),
    inset 0 1px 0 var(--glass-shine);
}

.base-select-trigger.is-disabled {
  background: var(--glass-inset);
  color: var(--muted-text);
}

.base-select-placeholder,
.base-select-chevron {
  color: var(--muted-text);
}

.base-select-popover {
  border-radius: 14px;
  border: 1px solid var(--glass-edge);
  background-color: var(--glass);
  background-image: var(--glass-bg);
  box-shadow: var(--glass-raised);
  backdrop-filter: var(--glass-filter);
  color: var(--theme-text);
}

.base-select-search-wrap {
  border-bottom: 1px solid var(--glass-edge);
}

.base-select-search-box {
  background: var(--glass-inset);
  border: 1px solid var(--surface-border);
  color: var(--theme-text);
}

.base-select-search-box:focus-within {
  border-color: var(--theme-primary);
  box-shadow: 0 0 0 2px var(--panel-glow);
}

.base-select-clear {
  color: var(--muted-text);
  opacity: 0.7;
}

.base-select-option {
  color: var(--theme-text);
  background: transparent;
}

.base-select-option:hover:not(.is-disabled):not(.is-selected) {
  background: var(--accent-soft);
}

.base-select-option.is-selected {
  background: color-mix(in srgb, var(--theme-primary) 14%, transparent);
  color: var(--accent-ink);
  font-weight: 600;
}

.base-select-option.is-disabled {
  color: var(--muted-text);
  opacity: 0.55;
  cursor: not-allowed;
}

.base-select-group-tag {
  background: var(--glass-inset);
  border: 1px solid var(--surface-border);
  color: var(--text-secondary);
}

.base-select-option.is-selected .base-select-group-tag {
  background: color-mix(in srgb, var(--theme-primary) 16%, transparent);
  border-color: color-mix(in srgb, var(--theme-primary) 28%, transparent);
  color: var(--accent-ink);
}

.base-select-hint {
  color: var(--muted-text);
}

.base-select-pager {
  border-top: 1px solid var(--glass-edge);
  background: var(--glass-inset);
  color: var(--text-secondary);
}

.base-select-pager-meta {
  color: var(--muted-text);
}

.base-select-page-btn {
  border: 1px solid var(--surface-border);
  background: var(--glass);
  color: var(--theme-text);
}

.base-select-page-btn:hover:not(:disabled) {
  border-color: var(--theme-primary);
  color: var(--accent-ink);
  background: var(--accent-soft);
}

.base-select-page-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.base-select-page-indicator {
  color: var(--theme-text);
}
</style>
