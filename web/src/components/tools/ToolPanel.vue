<script setup lang="ts">
import type { usePanel } from './usePanel'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

defineProps<{ panel: ReturnType<typeof usePanel>, title: string, hint?: string }>()
defineEmits<{ refresh: [] }>()
</script>

<template>
  <section class="farm-tools glass-panel rounded-2xl p-4 md:p-6" :aria-busy="panel.busy.value || panel.loading.value">
    <header class="flex items-center justify-between gap-4">
      <div>
        <h3 class="text-base font-semibold">
          {{ title }}
        </h3>
        <p v-if="hint" class="mt-1 text-xs opacity-75">
          {{ hint }}
        </p>
      </div>
      <BaseButton size="sm" variant="secondary" :loading="panel.loading.value" :disabled="panel.busy.value" @click="$emit('refresh')">
        刷新
      </BaseButton>
    </header>
    <p v-if="panel.error.value" role="alert" class="mt-4 rounded-xl bg-red-500/10 p-4 text-sm text-red-600 dark:text-red-300">
      {{ panel.error.value }}
    </p>
    <p v-else-if="panel.loading.value && !panel.data.value" class="mt-4 text-sm opacity-70" role="status">
      正在读取…
    </p>
    <fieldset class="mt-4 min-w-0 space-y-4" :disabled="panel.busy.value || panel.loading.value || !!panel.question.value">
      <slot />
    </fieldset>
    <ConfirmModal :show="!!panel.question.value" title="确认操作" :message="panel.question.value" @confirm="panel.settle(true)" @cancel="panel.settle(false)" @close="panel.settle(false)" />
  </section>
</template>

<style>
.farm-tools {
  font-size: 14px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.farm-tools .tool-row,
.farm-tools .tool-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.farm-tools .tool-row {
  padding: 16px;
  border-radius: 12px;
  background: color-mix(in srgb, currentColor 4%, transparent);
  justify-content: space-between;
  gap: 12px;
}
.farm-tools .tool-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
  gap: 16px;
}
.farm-tools .tool-note {
  font-size: 12px;
  opacity: 0.76;
}
.farm-tools .tool-btn {
  padding: 8px 12px;
  border-radius: 8px;
  color: inherit;
  background: color-mix(in srgb, currentColor 7%, transparent);
  font-weight: 500;
  transition:
    background 0.2s,
    transform 0.2s;
}
.farm-tools .tool-btn:hover:not(:disabled),
.farm-tools .tool-btn[aria-pressed='true'] {
  background: color-mix(in srgb, var(--theme-primary, #2563eb) 20%, transparent);
}
.farm-tools .tool-btn:active:not(:disabled) {
  transform: scale(0.98);
}
.farm-tools .tool-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.farm-tools .tool-btn.danger {
  color: #be123c;
  background: #fb71851a;
}
.farm-tools .tool-empty {
  text-align: center;
  padding: 24px;
  opacity: 0.75;
}
.farm-tools input[type='number'],
.farm-tools input[type='search'],
.farm-tools input[type='text'] {
  padding: 8px 12px;
  border-radius: 8px;
  max-width: 100%;
  background: transparent;
  border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
}
.farm-tools :focus-visible {
  outline: 2px solid var(--theme-primary, #2563eb);
  outline-offset: 2px;
}
.dark .farm-tools .tool-btn.danger {
  color: #fda4af;
}
@media (max-width: 767px) {
  .farm-tools .tool-grid {
    grid-template-columns: 1fr;
  }
}
</style>
