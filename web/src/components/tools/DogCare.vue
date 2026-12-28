<script setup lang="ts">
import { onMounted, reactive } from 'vue'
import ToolPanel from './ToolPanel.vue'
import { itemText, usePanel, when } from './usePanel'

const panel = usePanel()
const { data, load, change } = panel
const names = reactive<Record<string, string>>({})
const amounts = reactive<Record<string, number>>({})
const refresh = () => load('dogList')
onMounted(refresh)

function rename(dog: any) {
  const name = names[dog.id]?.trim()
  const cost = itemText(dog.rename_info?.next_rename_cost)
  if (name)
    change(`将 ${dog.name} 改名为「${name}」？${cost ? `消耗 ${cost}` : ''}`, 'dog/rename', { dogId: dog.id, name }, refresh)
}
function feed(food: any) {
  const count = amounts[food.id] ?? 1
  change(`为自己的看家犬添加 ${food.name} × ${count}？`, 'dog/add-food', { foodId: food.id, count }, refresh)
}
</script>

<template>
  <ToolPanel :panel="panel" title="我的看家犬" @refresh="refresh">
    <template v-if="data">
      <p class="tool-note">
        剩余口粮 {{ Math.ceil(data.food_last_sec / 60) }} 分钟 · 上限 {{ Math.ceil(data.max_food_last_sec / 60) }} 分钟
      </p>
      <div v-for="food in data.foods" :key="food.id" class="tool-row">
        <span>{{ food.name }} × {{ food.count }} · 每份 {{ food.duration }} 秒</span>
        <form class="tool-actions" @submit.prevent="feed(food)">
          <input type="number" :value="amounts[food.id] ?? 1" min="1" :max="food.count" required aria-label="投喂数量" @input="amounts[food.id] = Number(($event.target as HTMLInputElement).value)">
          <button class="tool-btn" :disabled="food.count < 1 || Number(data.food_last_sec) >= Number(data.max_food_last_sec)">
            添加狗粮
          </button>
        </form>
      </div>
      <div class="tool-grid">
        <article v-for="dog in data.dogs" :key="dog.id" class="tool-row">
          <strong>{{ dog.rename_info?.custom_name || dog.name }} {{ dog.id === data.current_deployed_dog_id ? '· 守护中' : '' }}</strong>
          <span v-if="Number(dog.expire_time) > 0" class="tool-note">{{ when(dog.expire_time) }} 到期</span>
          <button v-if="dog.is_reddot" class="tool-btn" @click="change('标为已查看？', 'dogViewed', { dog: dog.id }, refresh)">
            已查看
          </button>
          <button v-if="!dog.owned" class="tool-btn" :disabled="!Number(dog.price)" @click="change(`按当前价格 ${dog.price} 购买并激活 ${dog.name}？`, 'dog/buy-activate', { dogId: dog.id, price: dog.price }, refresh)">
            购买并激活 · {{ dog.price }}
          </button>
          <template v-else>
            <button v-if="dog.id !== data.current_deployed_dog_id" class="tool-btn" @click="change(`激活 ${dog.name}？`, 'dog/activate', { dogId: dog.id }, refresh)">
              激活
            </button>
            <form class="tool-actions" @submit.prevent="rename(dog)">
              <input v-model.trim="names[dog.id]" type="text" required maxlength="16" placeholder="新昵称" aria-label="新昵称">
              <button class="tool-btn" :disabled="!names[dog.id]">
                改名
              </button>
            </form>
            <div v-for="skin in dog.available_skins" :key="skin.id" class="tool-actions">
              <span>{{ skin.name || `皮肤 #${skin.id}` }}</span>
              <button class="tool-btn" @click="change('确认更换看家犬皮肤？', 'dogSkin', { dog: dog.id, skin: skin.is_equipped ? '0' : skin.id }, refresh)">
                {{ skin.is_equipped ? '卸下' : '穿戴' }}
              </button>
              <button v-if="skin.is_new" class="tool-btn" @click="change('标为已查看？', 'dogViewed', { skin: skin.id }, refresh)">
                已查看
              </button>
            </div>
          </template>
        </article>
      </div>
      <p v-if="!data.dogs.length" class="tool-empty">
        暂无看家犬
      </p>
    </template>
  </ToolPanel>
</template>
