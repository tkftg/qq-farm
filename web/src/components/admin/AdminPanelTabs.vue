<script setup lang="ts">
export type AdminTabKey = 'card' | 'user' | 'log' | 'system'

export interface AdminTabItem {
  key: AdminTabKey
  label: string
  icon: string
}

defineProps<{
  tabs: readonly AdminTabItem[]
}>()

const activeTab = defineModel<AdminTabKey>('activeTab', { required: true })
</script>

<template>
  <div class="panel-frame index-layout">
    <div class="panel-tabs section-index">
      <nav class="flex gap-1 p-2">
        <button
          v-for="tab in tabs"
          :key="tab.key"
          class="flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all"
          :aria-pressed="activeTab === tab.key"
          @click="activeTab = tab.key"
        >
          <div :class="tab.icon" />
          {{ tab.label }}
        </button>
      </nav>
    </div>

    <div class="panel-body panel-frame">
      <slot />
    </div>
  </div>
</template>
