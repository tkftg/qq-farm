<script setup lang="ts">
import { onMounted, ref } from 'vue'
import ToolPanel from './ToolPanel.vue'
import { itemText, usePanel } from './usePanel'

const panel = usePanel()
const { data, load, change } = panel
const tabs = { followGift: '关注礼包', packets: '今日红包', invites: '邀请奖励' }
const tab = ref<keyof typeof tabs>('followGift')
const refresh = () => load(tab.value, {}, true)
onMounted(refresh)
</script>

<template>
  <ToolPanel :panel="panel" title="活动福利" hint="仅展示当前账号、渠道和活动期间可查询的奖励。" @refresh="refresh">
    <div class="tool-actions">
      <button v-for="(title, key) in tabs" :key="key" class="tool-btn" :aria-pressed="tab === key" @click="tab = key; refresh()">
        {{ title }}
      </button>
    </div>
    <template v-if="data">
      <div v-if="tab === 'followGift'" class="tool-row">
        <span>{{ data.is_followed ? '已关注' : '请先在游戏内完成关注' }}</span>
        <div class="tool-actions">
          <button v-if="data.has_red_dot" class="tool-btn" @click="change('标记为已查看？', 'followSeen', {}, refresh)">
            已查看
          </button>
          <button class="tool-btn" :disabled="!data.is_followed || data.is_claimed" @click="change('领取关注礼包？', 'claimBenefit', { type: 'follow' }, refresh)">
            {{ data.is_claimed ? '已领取' : '领取礼包' }}
          </button>
        </div>
      </div>
      <template v-else-if="tab === 'packets'">
        <div v-for="x in data.activities" :key="x.activity_id" class="tool-row">
          <div>
            <strong>{{ x.act_name }}</strong><p class="tool-note">
              {{ x.act_time }} {{ x.act_description }} {{ x.act_instructions }}
            </p>
          </div>
          <button class="tool-btn" :disabled="x.claimed_today || x.status !== 1" @click="change('领取今日红包？', 'claimBenefit', { type: 'packet', id: x.activity_id }, refresh)">
            {{ x.claimed_today ? '今日已领' : x.status === 1 ? '领取红包' : '未开放' }}
          </button>
        </div>
        <p v-if="!data.activities.length" class="tool-empty">
          今日暂无红包活动
        </p>
      </template>
      <template v-else>
        <p>已邀请 {{ data.count }} 人</p>
        <div v-for="x in data.awards" :key="x.id" class="tool-row">
          <div>
            <strong>邀请 {{ x.need_num }} 人</strong><p class="tool-note">
              {{ itemText(x.rewards) }}
            </p>
          </div>
          <button class="tool-btn" :disabled="x.awarded || !x.can_award" @click="change('领取该档邀请奖励？', 'claimBenefit', { type: 'invite', id: x.id }, refresh)">
            {{ x.awarded ? '已领取' : x.can_award ? '领取奖励' : '未达成' }}
          </button>
        </div>
        <p v-if="!data.awards.length" class="tool-empty">
          暂无邀请活动
        </p>
      </template>
    </template>
  </ToolPanel>
</template>
