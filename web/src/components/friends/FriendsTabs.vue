<script setup lang="ts">
export type FriendTabKey = 'friends' | 'closeFriends' | 'msgBoard' | 'blacklist' | 'visitors'

export interface FriendTabItem {
  key: FriendTabKey
  label: string
  icon: string
}

defineProps<{
  tabs: readonly FriendTabItem[]
  blacklistCount: number
  closeFriendBadgeCount?: number
}>()

const activeTab = defineModel<FriendTabKey>('activeTab', { required: true })
</script>

<template>
  <div class="segmented segmented-accent mb-6 grid grid-cols-2 gap-1 md:inline-flex md:flex-wrap">
    <button
      v-for="tab in tabs"
      :key="tab.key"
      type="button"
      :aria-pressed="activeTab === tab.key"
      class="flex shrink-0 items-center justify-center gap-2 whitespace-nowrap px-3 py-2 text-sm font-medium transition-colors"
      @click="activeTab = tab.key"
    >
      <div :class="tab.icon" />
      {{ tab.label }}
      <span
        v-if="tab.key === 'blacklist' && blacklistCount > 0"
        class="rounded-full px-1.5 py-0.5 text-xs"
        :class="activeTab === tab.key ? 'bg-white/25 text-white' : 'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400'"
      >
        {{ blacklistCount }}
      </span>
      <span
        v-if="tab.key === 'closeFriends' && (closeFriendBadgeCount || 0) > 0"
        class="rounded-full px-1.5 py-0.5 text-xs"
        :class="activeTab === tab.key ? 'bg-white/25 text-white' : 'bg-pink-100 text-pink-600 dark:bg-pink-900/30 dark:text-pink-400'"
      >
        {{ closeFriendBadgeCount }}
      </span>
    </button>
  </div>
</template>
