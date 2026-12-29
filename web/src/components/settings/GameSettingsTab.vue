<script setup lang="ts">
import { onMounted } from 'vue'
import ToolPanel from '@/components/tools/ToolPanel.vue'
import { usePanel } from '@/components/tools/usePanel'

defineProps<{ name: string }>()
const panel = usePanel()
const { data, load, ask, request, toast } = panel
const worlds = ['', '农场', '牧场', '餐厅']
const states = ['状态未知', '已开放', '已开放', '已关闭', '暂未开放', '尚未解锁']
const labels: Record<string, string> = {
  nudge: '提醒通知', monthCard: '展示月卡标识', offline: '离线互动汇总提醒', board: '允许通过留言板申请好友',
}
const refresh = () => load('gameSettings', {}, true)
onMounted(refresh)

function save(message: string, key: string, value: boolean | number, scene?: number) {
  ask(message, async () => {
    try {
      data.value = await request('changeGameSetting', { key, value, scene })
      toast.success('游戏设置已更新')
    }
    catch (err) {
      await refresh()
      throw err
    }
  })
}
</script>

<template>
  <ToolPanel :panel="panel" :title="name + ' · 游戏设置'" hint="修改会同步到游戏账号。自动巡查请在「自动控制」中设置。" @refresh="refresh">
    <template v-if="data">
      <div>
        <h3 class="mb-2 font-medium">默认进入 · 当前在{{ worlds[data.active] }}</h3>
        <div class="flex flex-wrap gap-2">
          <button v-for="s in data.scenes" :key="s.id" class="rounded-lg border px-4 py-2 text-sm disabled:opacity-50"
            :class="data.preferred === s.id ? 'border-blue-500 bg-blue-500/10 text-blue-600' : 'border-gray-400/30'"
            :aria-pressed="data.preferred === s.id" :disabled="!s.selectable || data.preferred === s.id"
            @click="save('将默认入口切换到' + worlds[s.id] + '？', 'preferred', s.id)">
            {{ worlds[s.id] }}
          </button>
        </div>
      </div>
      <div class="divide-y divide-gray-400/20 text-sm">
        <div v-for="s in data.scenes.slice(1)" :key="s.id" class="flex items-center justify-between gap-3 py-3">
          <div>
            {{ worlds[s.id] }}
            <p class="mt-1 text-xs opacity-70">{{ s.id === data.active ? '先切回农场才能关闭' : states[s.status] }}</p>
          </div>
          <button type="button" class="rounded-lg border border-gray-400/30 px-3 py-2 disabled:opacity-50"
            :disabled="!s.toggleable"
            @click="save(s.enabled ? '关闭' + worlds[s.id] + '后将无法使用该玩法，好友也无法访问。若它是默认入口，将切回农场。确认关闭？' : '确认开启' + worlds[s.id] + '？', 'gameplay', !s.enabled, s.id)">
            {{ s.toggleable || s.id === data.active ? (s.enabled ? '关闭玩法' : '开启玩法') : '不可设置' }}
          </button>
        </div>
      </div>
      <div>
        <h3 class="mb-1 font-medium">账号偏好</h3>
        <div v-for="(enabled, key) in data.preferences" :key="key" class="flex items-center justify-between gap-3 py-2 text-sm">
          <span>{{ labels[key] }}</span>
          <button type="button" role="switch" :aria-checked="!!enabled" :aria-label="labels[key]"
            class="rounded-full px-4 py-1.5" :class="enabled ? 'bg-blue-600 text-white' : 'bg-gray-400/15'"
            @click="save('确认' + (enabled ? '关闭' : '开启') + '「' + labels[key] + '」？', String(key), !enabled)">
            {{ enabled ? '已开启' : '已关闭' }}
          </button>
        </div>
      </div>
    </template>
  </ToolPanel>
</template>
