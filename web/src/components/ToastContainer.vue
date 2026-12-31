<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useToastStore } from '@/stores/toast'

const toastStore = useToastStore()
const { toasts } = storeToRefs(toastStore)

function getIcon(type: string) {
  switch (type) {
    case 'success': return 'i-carbon-checkmark-filled text-green-500'
    case 'error': return 'i-carbon-error-filled text-red-500'
    case 'warning': return 'i-carbon-warning-filled text-yellow-500'
    case 'info': return 'i-carbon-information-filled text-blue-500'
    default: return 'i-carbon-information-filled text-blue-500'
  }
}

function getBgColor(type: string) {
  switch (type) {
    case 'success': return 'glass-panel border-emerald-400/50 dark:border-emerald-500/40'
    case 'error': return 'glass-panel border-rose-400/50 dark:border-rose-500/40'
    case 'warning': return 'glass-panel border-amber-400/50 dark:border-amber-500/40'
    default: return 'glass-panel border-[var(--glass-edge)]'
  }
}
</script>

<template>
  <div
    class="pointer-events-none fixed left-1/2 top-4 z-[9997] w-[min(28rem,calc(100vw-1.5rem))] -translate-x-1/2 flex flex-col items-center gap-2 md:top-6"
    role="status"
    aria-live="polite"
    aria-atomic="false"
  >
    <TransitionGroup name="toast">
      <div
        v-for="toast in toasts"
        :key="toast.id"
        class="pointer-events-auto w-full flex items-start gap-3 rounded-xl p-3.5 shadow-lg transition-[opacity,transform] duration-250"
        :class="getBgColor(toast.type)"
      >
        <div :class="getIcon(toast.type)" class="mt-0.5 shrink-0 text-xl" aria-hidden="true" />
        <div class="min-w-0 flex-1 break-words text-sm text-gray-800 [overflow-wrap:anywhere] dark:text-gray-100">
          {{ toast.message }}
        </div>
        <button
          type="button"
          class="shrink-0 rounded-md p-0.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700 dark:hover:text-gray-200"
          aria-label="关闭通知"
          @click="toastStore.remove(toast.id)"
        >
          <div class="i-carbon-close text-lg" />
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toast-enter-active,
.toast-leave-active {
  transition: all 0.3s ease;
}

.toast-enter-from {
  opacity: 0;
  transform: translateY(-16px);
}

.toast-leave-to {
  opacity: 0;
  transform: translateY(-16px);
}
</style>
