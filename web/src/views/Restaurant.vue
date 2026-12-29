<script setup lang="ts">
import RestaurantPanel from '@/components/RestaurantPanel.vue'
</script>

<template>
  <div class="page-stack">
    <div>
      <h1 class="flex items-center gap-2">
        <span class="i-carbon-restaurant text-amber-500" />
        餐厅板块
      </h1>
      <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
        餐厅经营总览、内联自动开关、菜谱研发、工作雇佣、装修扩建、学艺偷师、餐厅商城与仓库
      </p>
    </div>

    <RestaurantPanel />
  </div>
</template>
