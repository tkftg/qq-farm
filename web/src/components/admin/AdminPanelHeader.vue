<script setup lang="ts">
defineProps<{
  totalCards: number
  unusedTimeCardsCount: number
  totalUsers: number
  loginLogsTotal: number
}>()
</script>

<template>
  <div class="module-card">
    <div class="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
      <div>
        <h1 class="flex items-center gap-2 text-2xl text-gray-900 font-bold dark:text-gray-100">
          <div class="i-carbon-security text-lg" />
          后台管理
        </h1>
        <p class="mt-2 text-sm text-gray-500 dark:text-gray-400">
          统一处理卡密、用户、登录日志与系统配置，优先关注库存、过期和异常登录。
        </p>
      </div>

      <div class="module-grid grid gap-2 text-sm sm:grid-cols-2 xl:grid-cols-4">
        <div class="ui-subtle-panel px-4 py-3">
          <div class="text-xs text-gray-500">
            卡密总数
          </div>
          <div class="mt-1 text-base font-semibold">
            {{ totalCards }} 个
          </div>
        </div>
        <div class="ui-subtle-panel px-4 py-3">
          <div class="text-xs text-gray-500">
            可领时间卡
          </div>
          <div class="mt-1 text-base font-semibold">
            {{ unusedTimeCardsCount }} 张
          </div>
        </div>
        <div class="ui-subtle-panel px-4 py-3">
          <div class="text-xs text-gray-500">
            用户数量
          </div>
          <div class="mt-1 text-base font-semibold">
            {{ totalUsers }} 人
          </div>
        </div>
        <div class="ui-subtle-panel px-4 py-3">
          <div class="text-xs text-gray-500">
            登录日志
          </div>
          <div class="mt-1 text-base font-semibold">
            {{ loginLogsTotal }} 条
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
