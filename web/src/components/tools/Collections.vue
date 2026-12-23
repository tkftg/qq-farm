<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import ToolPanel from './ToolPanel.vue'
import { usePanel } from './usePanel'

const panel = usePanel()
const { data, load, request, change, run } = panel
const friends = ref([{ label: '我的藏品', value: '' }])
const gid = ref('')
const search = ref('')
const detail = ref<any>()
const page = ref(1)
const filtered = computed(() => (data.value?.cards || []).filter((x: any) => (x.series + x.name).includes(search.value)))
function refresh() {
  detail.value = null
  return load('collectionView', { gid: gid.value }, true)
}
function show(id: string) {
  const target = gid.value
  run(async () => {
    const result = await request('collectionDetails', { id, gid: target })
    if (target === gid.value)
      detail.value = { ...result, id }
  })
}
onMounted(() => {
  void refresh()
  run(async () => {
    const rows = await request('friendList')
    friends.value.push(...rows.map((x: any) => ({ label: x.name || x.gid, value: x.gid })))
  })
})
</script>

<template>
  <ToolPanel :panel="panel" title="旅行藏品" @refresh="refresh">
    <div class="tool-actions">
      <BaseSelect :model-value="gid" :options="friends" class="w-48" @update:model-value="gid = String($event); page = 1; refresh()" />
      <input v-model.trim="search" type="search" placeholder="搜索系列或名称" @input="page = 1">
      <span v-if="data">获赞 {{ data.likes }} · 积分 {{ data.score }}</span>
    </div>
    <template v-if="data">
      <div class="tool-grid">
        <article v-for="card in filtered.slice((page - 1) * 16, page * 16)" :key="card.id" class="tool-row">
          <div>
            <p class="tool-note">
              {{ card.series }}
            </p>
            <strong>{{ card.name }}</strong> · {{ card.owned ? `${card.stars} 星 × ${card.count}` : '未收集' }}
            <p v-if="detail?.id === card.id">
              累计获赞 {{ detail.like_total_count }} <span v-if="gid">· 我已点赞 {{ detail.like_count }} 次</span>
            </p>
          </div>
          <div class="tool-actions">
            <button v-if="card.owned" class="tool-btn" @click="show(card.id)">
              点赞详情
            </button>
            <button v-if="!gid" class="tool-btn" :aria-pressed="card.wished" @click="change(`对「${card.name}」${card.wished ? '取消许愿' : '许愿'}？`, 'wish', { id: card.id, cancel: card.wished }, refresh)">
              {{ card.wished ? '取消许愿' : '许愿' }}
            </button>
            <button v-else-if="card.owned" class="tool-btn" @click="change(`给好友的「${card.name}」点赞？`, 'likeCollection', { id: card.id, gid }, refresh)">
              点赞
            </button>
          </div>
        </article>
      </div>
      <p v-if="!filtered.length" class="tool-empty">
        暂无匹配的藏品
      </p>
      <div v-if="filtered.length > 16" class="tool-actions">
        <button class="tool-btn" :disabled="page <= 1" @click="page--">
          上一页
        </button>
        {{ page }} / {{ Math.ceil(filtered.length / 16) }}
        <button class="tool-btn" :disabled="page * 16 >= filtered.length" @click="page++">
          下一页
        </button>
      </div>
    </template>
  </ToolPanel>
</template>
