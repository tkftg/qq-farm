<script setup lang="ts">
const settings = defineModel<{
  petTravelDogStrategy: string
  petTravelPreferredDog: number
  petTravelFoodStrategy: string
  petTravelPreferredFood: number
}>('settings', { required: true })

const DOG_STRATEGIES = [
  { value: 'fastest', label: '速度最快优先', hint: '优先派速度最高的可用宠物（同速优先非看家宠）。' },
  { value: 'idle_first', label: '闲置非看家宠优先', hint: '优先不正在看家的可用宠物，再按速度降序。' },
  { value: 'preferred', label: '指定宠物优先', hint: '优先派遣指定宠物，不可用时回退速度最快。' },
]

const FOOD_STRATEGIES = [
  { value: 'highest_gold', label: '最高级金币食物', hint: '优先背包金币系食物；缺货时自动购买已解锁最高级金币食物。' },
  { value: 'cheapest_gold', label: '最便宜金币食物', hint: '优先低级金币食物；缺货时购买最便宜金币食物，节省金币。' },
  { value: 'preferred', label: '指定金币食物', hint: '仅支持指定金币系食物，绝不自动购买或消耗钻石食物。' },
]

const DOG_OPTIONS = [
  { value: 0, label: '不指定' },
  { value: 90001, label: '田园犬 (速度 100)' },
  { value: 90002, label: '牧羊犬 (速度 100)' },
  { value: 90003, label: '斑点狗 (速度 200)' },
  { value: 90011, label: '柯基 (速度 200)' },
  { value: 90021, label: '护主犬 (速度 500)' },
  { value: 90031, label: '比熊犬 (速度 500)' },
]

const GOLD_FOOD_OPTIONS = [
  { value: 0, label: '不指定' },
  { value: 8010011, label: '宠物香肠 (游历1级·金币)' },
  { value: 8010021, label: '红薯干 (游历6级·金币)' },
  { value: 8010031, label: '大鸡腿 (游历11级·金币)' },
  { value: 8010041, label: '奶酪 (游历16级·金币)' },
  { value: 8010051, label: '肉干 (游历21级·金币)' },
]
</script>

<template>
  <div class="border border-gray-200 rounded-lg p-4 dark:border-gray-700">
    <h4 class="mb-1 flex items-center gap-2 text-sm text-gray-900 font-semibold dark:text-gray-100">
      <span class="i-carbon-compass text-base text-amber-500" />
      宠物旅行策略
    </h4>
    <p class="mb-3 text-xs text-gray-500 dark:text-gray-400">
      自动出发只使用或金币购买基础食物；钻石食物仅限在「个人 → 宠物旅行」面板手动确认购买。
    </p>

    <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
      <div>
        <label class="mb-1 block text-xs text-gray-600 font-medium dark:text-gray-300">选狗策略</label>
        <select
          v-model="settings.petTravelDogStrategy"
          class="w-full border border-gray-300 rounded-lg bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700"
        >
          <option v-for="opt in DOG_STRATEGIES" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
      </div>

      <div v-if="settings.petTravelDogStrategy === 'preferred'">
        <label class="mb-1 block text-xs text-gray-600 font-medium dark:text-gray-300">优先派遣宠物</label>
        <select
          v-model.number="settings.petTravelPreferredDog"
          class="w-full border border-gray-300 rounded-lg bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700"
        >
          <option v-for="opt in DOG_OPTIONS" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
      </div>

      <div>
        <label class="mb-1 block text-xs text-gray-600 font-medium dark:text-gray-300">金币食物策略</label>
        <select
          v-model="settings.petTravelFoodStrategy"
          class="w-full border border-gray-300 rounded-lg bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700"
        >
          <option v-for="opt in FOOD_STRATEGIES" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
      </div>

      <div v-if="settings.petTravelFoodStrategy === 'preferred'">
        <label class="mb-1 block text-xs text-gray-600 font-medium dark:text-gray-300">优先金币食物</label>
        <select
          v-model.number="settings.petTravelPreferredFood"
          class="w-full border border-gray-300 rounded-lg bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700"
        >
          <option v-for="opt in GOLD_FOOD_OPTIONS" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
      </div>
    </div>
  </div>
</template>
