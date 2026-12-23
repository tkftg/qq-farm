<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import ToolPanel from './ToolPanel.vue'
import { usePanel } from './usePanel'

const panel = usePanel()
const { data, change, load, run, request, toast } = panel
const tabs = { friendList: '好友关注', blocked: '游戏黑名单', friendSettings: '申请管理', recommendations: '微信推荐' }
const tab = ref<keyof typeof tabs>('friendList')
const search = ref('')
const offset = ref(0)
const rows = computed(() => {
  const list = data.value?.requests || data.value?.players || data.value || []
  return list.filter((row: any) => (`${row.name} ${row.gid}`).includes(search.value))
})
const wardrobe = ref<{ gid: string, items: any[] }>()
function inspect(gid: string) {
  run(async () => {
    wardrobe.value = { gid, items: await request('friendDress', { gid }) }
  })
}
function refresh() {
  wardrobe.value = undefined
  return load(tab.value, { offset: offset.value }, true)
}
function select(key: keyof typeof tabs) {
  tab.value = key
  search.value = ''
  offset.value = 0
  return refresh()
}
function authorize() {
  run(async () => {
    const wx = (window as any).wx
    if (!wx?.getRelationFriendList)
      throw new Error('请在微信小游戏内授权后刷新推荐列表')
    const result = await new Promise<any>((resolve, reject) => wx.getRelationFriendList({
      success: resolve,
      fail: () => reject(new Error('微信好友授权未完成')),
    }))
    if (!result.encryptedData || !result.iv)
      throw new Error('未取得微信好友授权')
    offset.value = 0
    await load('recommendations', { encryptedData: result.encryptedData, iv: result.iv }, true)
  })
}
function seen(action: string) {
  run(async () => {
    await request(action)
    toast.success('已标记为已读')
  })
}
onMounted(refresh)
</script>

<template>
  <ToolPanel :panel="panel" title="好友管理" hint="这里管理游戏内的好友关系，面板自动化的黑名单仍在原设置中。" @refresh="refresh">
    <div class="tool-actions">
      <button v-for="(title, key) in tabs" :key="key" class="tool-btn" :aria-pressed="key === tab" @click="select(key)">
        {{ title }}
      </button>
    </div>
    <div v-if="tab === 'recommendations'" class="tool-actions">
      <button class="tool-btn" @click="authorize">
        微信授权并获取推荐
      </button>
      <span class="tool-note">普通浏览器仅能读取已授权的游戏会话。首次授权需微信环境。</span>
    </div>
    <div v-if="tab === 'friendList'" class="tool-actions">
      <button class="tool-btn" @click="seen('candidatesSeen')">
        密友候选标为已读
      </button>
      <button class="tool-btn" @click="seen('interactionsSeen')">
        密友互动标为已读
      </button>
    </div>
    <template v-if="data">
      <div class="tool-actions">
        <input v-model.trim="search" type="search" placeholder="搜索名称或编号">
        <button v-if="tab === 'friendSettings'" class="tool-btn" @click="change('修改游戏好友申请接收设置？', 'blockRequests', { block: !data.blocked }, refresh)">
          {{ data.blocked ? '允许好友申请' : '屏蔽好友申请' }}
        </button>
      </div>
      <p v-if="!rows.length" class="tool-empty">
        暂无匹配的玩家
      </p>
      <div class="tool-grid">
        <div v-for="row in rows" :key="row.gid" class="tool-row">
          <div>
            <strong>{{ row.name || row.gid }}</strong><p class="tool-note">
              #{{ row.gid }}
            </p>
          </div>
          <div class="tool-actions">
            <button v-if="tab === 'friendList'" class="tool-btn" @click="inspect(row.gid)">
              查看装扮
            </button>
            <button v-if="tab === 'friendList'" class="tool-btn" :aria-pressed="row.follow" @click="change(`${row.follow ? '取消关注' : '关注'} ${row.name}？`, 'friendTag', { gid: row.gid, follow: !row.follow }, refresh)">
              {{ row.follow ? '取消关注' : '关注' }}
            </button>
            <button v-if="tab === 'friendList' || tab === 'blocked'" class="tool-btn danger" @click="change(`确认在游戏内${tab === 'blocked' ? '解除拉黑' : '拉黑'} ${row.name}？`, 'blockFriend', { gid: row.gid, block: tab !== 'blocked' }, refresh)">
              {{ tab === 'blocked' ? '解除拉黑' : '拉黑' }}
            </button>
            <button v-else-if="tab === 'friendSettings'" class="tool-btn danger" @click="change(`拒绝 ${row.name} 的申请？`, 'rejectRequests', { ids: [row.gid] }, refresh)">
              拒绝
            </button>
            <button v-else class="tool-btn" :disabled="row.applied" @click="change(`向 ${row.name} 发送好友申请？`, 'applyRecommendations', { ids: [row.gid] }, refresh)">
              {{ row.applied ? '已申请' : '申请好友' }}
            </button>
          </div>
          <p v-if="wardrobe && wardrobe.gid === row.gid" class="tool-note">
            {{ wardrobe.items.map(x => x.name).join('、') || '暂无公开装扮' }}
          </p>
        </div>
      </div>
      <div v-if="tab === 'recommendations'" class="tool-actions">
        <button class="tool-btn" :disabled="!offset" @click="offset = Math.max(0, offset - 20); refresh()">
          上一页
        </button>
        共 {{ data.total }} 人
        <button class="tool-btn" :disabled="!data.more || !data.players.length" @click="offset += data.players.length; refresh()">
          下一页
        </button>
      </div>
    </template>
  </ToolPanel>
</template>
