<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import ToolPanel from './ToolPanel.vue'
import { usePanel } from './usePanel'

const panel = usePanel()
const { load, data, request, ask, run, toast } = panel
const query = ref('')
const lockedOnly = ref(false)
const preview = ref<any>(null)
const page = ref(1)
const visible = computed(() => (data.value?.items || []).filter((x: any) =>
  (!lockedOnly.value || x.locked) && (x.name + x.id).includes(query.value.trim())))
const refresh = () => load('inventory')
onMounted(refresh)
function toggle(row: any) {
  ask(`确认${row.locked ? '解锁' : '锁定'} ${row.name} × ${row.count}？`, async () => {
    const result = await request('lock', { uids: [row.uid], locked: !row.locked })
    if (result.failures.length)
      toast.error(result.failures[0].reason_desc || '物品状态未更新')
    else toast.success('物品状态已更新')
    await refresh()
  })
}
function inspect(row: any) {
  return run(async () => {
    preview.value = null
    const groups = await request('preview', { id: row.id })
    preview.value = { name: row.name, groups }
  })
}
</script>

<template>
  <ToolPanel :panel="panel" title="物品管理" hint="按背包内的独立物品锁定。奖池预览只查询内容，不会打开礼包。" @refresh="refresh">
    <div class="tool-actions">
      <input v-model="query" type="search" placeholder="搜索名称或物品编号" @input="page = 1">
      <label><input v-model="lockedOnly" type="checkbox" @change="page = 1"> 只看已锁定</label>
      <span class="tool-note">{{ visible.length }} 项</span>
    </div>
    <div v-if="preview" class="rounded-xl bg-blue-500/10 p-4">
      <button class="tool-btn float-right" @click="preview = null">
        收起
      </button>
      <strong>{{ preview.name }} · 奖池预览</strong>
      <p v-if="!preview.groups.length">
        没有可预览的奖池
      </p>
      <p v-for="(group, i) in preview.groups" :key="i" class="mt-2">
        第 {{ Number(i) + 1 }} 组
        <span v-for="entry in group" :key="entry.item_id" class="mr-3">{{ entry.name }} · 权重 {{ entry.probability }} {{ entry.is_dropped ? '已获得' : '' }}</span>
      </p>
    </div>
    <div class="tool-grid">
      <div v-for="(row, idx) in visible.slice(0, page * 24)" :key="`${row.id}-${idx}`" class="tool-row">
        <div>
          <b>{{ row.name }} × {{ row.count }}</b>
          <p class="tool-note">
            #{{ row.id }} · {{ row.locked ? '已锁定' : row.uid === '0' ? '无独立编号' : '未锁定' }}
          </p>
        </div>
        <div class="tool-actions">
          <button class="tool-btn" :disabled="row.uid === '0'" @click="toggle(row)">
            {{ row.locked ? '解锁' : '锁定' }}
          </button>
          <button class="tool-btn" @click="inspect(row)">
            预览奖池
          </button>
        </div>
      </div>
    </div>
    <button v-if="visible.length > page * 24" class="tool-btn" @click="page++">
      加载更多
    </button>
    <p v-if="data && !visible.length" class="tool-empty">
      没有符合条件的物品
    </p>
  </ToolPanel>
</template>
