<script setup lang="ts">
import { onMounted, ref } from 'vue'
import ToolPanel from './ToolPanel.vue'
import { itemText, usePanel, when } from './usePanel'

const panel = usePanel()
const { data, load, request, run, change } = panel
const list = ref<any>()
const page = ref(1)
function refresh() {
  list.value = null
  return load('community', {}, true)
}
function members(n: number) {
  run(async () => {
    list.value = await request('members', { page: n })
    page.value = n
  })
}
function choices(recommended: boolean, cursor = '') {
  run(async () => {
    list.value = await request('communityChoices', { recommended, cursor })
  })
}
onMounted(refresh)
</script>

<template>
  <ToolPanel :panel="panel" title="QQ 群社区" hint="社区功能以当前登录渠道和已授权群为准。" @refresh="refresh">
    <template v-if="data">
      <div class="tool-row">
        <div>
          <strong>{{ data.community?.name || '暂未绑定社区' }}</strong>
          <p v-if="data.community" class="tool-note">
            {{ when(data.binded_at) }} 绑定 · 剩余退出次数 {{ data.remaining_quit_count }}
          </p>
          <p v-if="data.cooldown_until * 1000 > Date.now()" class="tool-note">
            冷却至 {{ when(data.cooldown_until) }}
          </p>
          <p v-if="data.bind_rewards.length">
            绑定奖励 · {{ itemText(data.bind_rewards) }}
          </p>
        </div>
        <div v-if="data.community" class="tool-actions">
          <button class="tool-btn" @click="members(1)">
            成员
          </button>
          <button class="tool-btn" :disabled="data.reward_claimed" @click="change('领取社区绑定奖励？', 'groupGift', {}, refresh)">
            {{ data.reward_claimed ? '已领取' : '领取奖励' }}
          </button>
          <button class="tool-btn danger" :disabled="!data.remaining_quit_count" @click="change(`确认退出「${data.community.name}」？将消耗一次退出机会并可能进入冷却期。`, 'leaveGroup', {}, refresh)">
            退出社区
          </button>
        </div>
        <div v-else class="tool-actions">
          <button class="tool-btn" @click="choices(false)">
            已授权的群
          </button>
          <button class="tool-btn" @click="choices(true)">
            推荐社区
          </button>
        </div>
      </div>
      <template v-if="list?.members">
        <div class="tool-grid">
          <div v-for="x in list.members" :key="x.gid" class="tool-row">
            {{ x.name || x.gid }} · Lv.{{ x.level }}
          </div>
        </div>
        <div class="tool-actions">
          <button class="tool-btn" :disabled="page <= 1" @click="members(page - 1)">
            上一页
          </button>
          第 {{ page }} 页 · 共 {{ list.total }} 人
          <button class="tool-btn" :disabled="!list.more" @click="members(page + 1)">
            下一页
          </button>
        </div>
      </template>
      <template v-if="list?.groups">
        <p v-if="!list.groups.length" class="tool-empty">
          暂无可绑定的群
        </p>
        <div v-for="x in list.groups" :key="x.id" class="tool-row">
          <span>{{ x.name }} · 已绑定 {{ x.count }} 人</span>
          <button class="tool-btn" :disabled="data.cooldown_until * 1000 > Date.now()" @click="change(`确认绑定「${x.name}」？退出次数有限。`, 'bindGroup', { id: x.id }, refresh)">
            绑定
          </button>
        </div>
        <button v-if="list.next" class="tool-btn" @click="choices(true, list.next)">
          下一页
        </button>
      </template>
    </template>
  </ToolPanel>
</template>
