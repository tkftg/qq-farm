<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ToolPanel from './ToolPanel.vue'
import { itemText, usePanel, when } from './usePanel'

const panel = usePanel()
const { data, load, ask, request, run, toast } = panel
const box = ref(1)
const selected = ref<string[]>([])
const detail = ref<any>(null)
const rows = computed<any[]>(() => data.value?.emails || [])
const chosen = computed(() => rows.value.filter(x => selected.value.includes(x.id)))
const pending = computed(() => chosen.value.filter(x => x.has_reward && !x.is_read))

async function refresh() {
  detail.value = null
  selected.value = []
  await load('mailList', { box: box.value }, true)
}
watch(box, refresh, { immediate: true })

function read(row: any) {
  return run(async () => {
    const result = await request('mailRead', { box: box.value, id: row.id })
    detail.value = result
    // 含附件邮件以领取状态为准，不能仅因打开正文就隐藏领取操作。
    if (!row.has_reward || result.is_claimed)
      row.is_read = true
  })
}

function batch(action: 'mailDelete' | 'mailMark' | 'mailClaim') {
  const ids = (action === 'mailClaim' ? pending.value : chosen.value).map(x => x.id)
  const verb = { mailDelete: '永久删除', mailMark: '标记已读', mailClaim: '领取附件' }[action]
  ask(`确认对 ${ids.length} 封邮件执行「${verb}」？`, async () => {
    const result = await request(action, { box: box.value, ids })
    if (result.remaining.length)
      toast.warning(`还有 ${result.remaining.length} 封未完成，请核对`)
    else toast.success(itemText(result.items) || '邮件已处理')
    await refresh()
  })
}
</script>

<template>
  <ToolPanel :panel="panel" title="邮箱" hint="含未领取附件的邮件，领取后才能删除或批量标记。" @refresh="refresh">
    <div class="tool-actions">
      <button v-for="(name, i) in ['系统邮件', '玩家邮件']" :key="name" class="tool-btn" :aria-pressed="box === i + 1" @click="box = i + 1">
        {{ name }}
      </button>
      <button class="tool-btn" :disabled="!rows.length" @click="selected = selected.length ? [] : rows.slice(0, 100).map(x => x.id)">
        {{ selected.length ? '取消选择' : '选择前 100 封' }}
      </button>
      <button class="tool-btn" :disabled="!pending.length" @click="batch('mailClaim')">
        领取附件 ({{ pending.length }})
      </button>
      <button class="tool-btn" :disabled="!chosen.length || !!pending.length" @click="batch('mailMark')">
        标记已读
      </button>
      <button class="tool-btn danger" :disabled="!chosen.length || !!pending.length" @click="batch('mailDelete')">
        删除选中
      </button>
    </div>
    <article v-if="detail" class="rounded-xl bg-blue-500/10 p-4">
      <button class="tool-btn float-right" @click="detail = null">
        收起
      </button>
      <strong>{{ detail.title }}</strong>
      <p class="my-3 whitespace-pre-wrap">
        {{ detail.content }}
      </p>
      <p v-if="detail.rewards?.length">
        {{ detail.is_claimed ? '已领' : '附件' }} · {{ itemText(detail.rewards) }}
      </p>
    </article>
    <div v-for="row in rows" :key="row.id" class="tool-row">
      <label class="tool-actions"><input v-model="selected" type="checkbox" :value="row.id" :disabled="selected.length >= 100 && !selected.includes(row.id)">
        <span :class="{ 'font-semibold': !row.is_read }">{{ row.title || '无标题' }}</span>
        <span class="tool-note">{{ when(row.send_time) }} · {{ row.is_read ? '已读' : row.has_reward ? '待领附件' : '未读' }}</span>
      </label>
      <button class="tool-btn" @click="read(row)">
        查看正文
      </button>
    </div>
    <div v-if="data && !rows.length" class="tool-empty">
      邮箱里暂时没有邮件
    </div>
  </ToolPanel>
</template>
