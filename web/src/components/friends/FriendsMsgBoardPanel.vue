<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import api from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{
  accountId: string
  friends: any[]
}>()

const toast = useToastStore()

const subMode = ref<'board' | 'interactions'>('board')
const targetOwnerGid = ref<number>(0) // 0 = 我的留言板
const loading = ref(false)
const busyKey = ref('')

const boardData = ref<any>(null)
const interactions = ref<any[]>([])
const newMessageText = ref('')
const newMessageVisibility = ref<number>(1)
const welcomeMessageInput = ref('')
const replyTargetId = ref('')
const replyText = ref('')

const ownerOptions = computed(() => [
  { label: '我的留言板', value: 0 },
  ...(props.friends || []).map((f: any) => ({
    label: `${f.name || f.remark || `GID:${f.gid}`} 的留言板 (${f.gid})`,
    value: Number(f.gid),
  })),
])

const visibilityOptions = [
  { label: '所有人可见', value: 1 },
  { label: '仅好友可见', value: 3 },
  { label: '仅主人可见', value: 2 },
]

function reqHeaders() {
  return props.accountId ? { 'x-account-id': String(props.accountId) } : {}
}

function formatTs(ts: number) {
  const n = Number(ts) || 0
  if (n <= 0) return '-'
  const ms = n > 1e12 ? n : n * 1000
  const d = new Date(ms)
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function loadBoard() {
  if (!props.accountId) return
  loading.value = true
  try {
    const res = await api.get('/api/msgboard/messages', {
      headers: reqHeaders(),
      params: { gid: targetOwnerGid.value || 0, page: 1, pageSize: 20 },
    })
    if (res.data?.ok) {
      boardData.value = res.data.data
      if (boardData.value?.isSelf) {
        welcomeMessageInput.value = boardData.value?.profile?.welcomeMessage || ''
      }
    }
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '读取留言板失败')
  }
  finally {
    loading.value = false
  }
}

async function loadInteractions() {
  if (!props.accountId) return
  loading.value = true
  try {
    const res = await api.get('/api/msgboard/interactions', {
      headers: reqHeaders(),
      params: { page: 1, pageSize: 30 },
    })
    if (res.data?.ok) {
      interactions.value = res.data.data?.interactions || []
    }
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '读取互动通知失败')
  }
  finally {
    loading.value = false
  }
}

async function runAction(key: string, fn: () => Promise<void>) {
  busyKey.value = key
  try {
    await fn()
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '操作失败')
  }
  finally {
    busyKey.value = ''
  }
}

function postNewMessage() {
  const content = newMessageText.value.trim()
  if (!content) {
    toast.warning('请输入留言内容')
    return
  }
  return runAction('post_msg', async () => {
    await api.post('/api/msgboard/post', {
      ownerGid: targetOwnerGid.value || 0,
      content,
      visibility: newMessageVisibility.value,
    }, { headers: reqHeaders() })
    newMessageText.value = ''
    toast.success('留言发布成功')
    await loadBoard()
  })
}

function submitReply(parentId: string) {
  const content = replyText.value.trim()
  if (!content) {
    toast.warning('请输入回复内容')
    return
  }
  return runAction(`reply_${parentId}`, async () => {
    await api.post('/api/msgboard/reply', { parentId, content }, { headers: reqHeaders() })
    replyText.value = ''
    replyTargetId.value = ''
    toast.success('回复成功')
    await loadBoard()
  })
}

function toggleLike(entryId: string, currentlyLiked: boolean, entryType = 1) {
  return runAction(`like_${entryId}`, async () => {
    await api.post('/api/msgboard/like', {
      entryId,
      isLike: !currentlyLiked,
      entryType,
    }, { headers: reqHeaders() })
    await loadBoard()
  })
}

function togglePin(entryId: string, currentlyPinned: boolean) {
  return runAction(`pin_${entryId}`, async () => {
    await api.post('/api/msgboard/pin', {
      entryId,
      pinned: !currentlyPinned,
    }, { headers: reqHeaders() })
    toast.success(currentlyPinned ? '已取消置顶' : '已置顶留言')
    await loadBoard()
  })
}

function deleteEntry(entryId: string) {
  return runAction(`del_${entryId}`, async () => {
    await api.post('/api/msgboard/delete', { entryId }, { headers: reqHeaders() })
    toast.success('已删除')
    await loadBoard()
  })
}

function saveWelcomeMessage() {
  return runAction('save_welcome', async () => {
    await api.post('/api/msgboard/profile', { welcomeMessage: welcomeMessageInput.value }, { headers: reqHeaders() })
    toast.success('欢迎语已更新')
    await loadBoard()
  })
}

function toggleBoardClosed(closed: boolean) {
  return runAction('toggle_closed', async () => {
    await api.post('/api/msgboard/closed', { closed }, { headers: reqHeaders() })
    toast.success(closed ? '已关闭留言板' : '已开启留言板')
    await loadBoard()
  })
}

function clearAllInteractions() {
  const ids = interactions.value.map(i => i.interactionId).filter(Boolean)
  if (!ids.length) return
  return runAction('clear_interactions', async () => {
    await api.post('/api/msgboard/interactions/delete', { interactionIds: ids }, { headers: reqHeaders() })
    toast.success('已清空互动通知')
    await loadInteractions()
  })
}

watch([() => props.accountId, targetOwnerGid, subMode], () => {
  if (subMode.value === 'board') loadBoard()
  else loadInteractions()
})

onMounted(() => {
  loadBoard()
})
</script>

<template>
  <div class="space-y-4">
    <!-- 顶部栏 -->
    <div class="glass-panel flex flex-wrap items-end justify-between gap-3 rounded-2xl p-4">
      <div class="flex flex-wrap items-end gap-3">
        <div class="flex gap-2">
          <BaseButton :variant="subMode === 'board' ? 'primary' : 'secondary'" size="sm" @click="subMode = 'board'">
            留言板
          </BaseButton>
          <BaseButton :variant="subMode === 'interactions' ? 'primary' : 'secondary'" size="sm" @click="subMode = 'interactions'">
            互动通知
            <span v-if="boardData?.profile?.notificationUnreadCount > 0" class="ml-1 rounded-full bg-red-500 px-1.5 text-[11px] text-white">
              {{ boardData.profile.notificationUnreadCount }}
            </span>
          </BaseButton>
        </div>

        <div v-if="subMode === 'board'" class="w-64">
          <BaseSelect
            v-model="targetOwnerGid"
            label="切换留言板"
            :options="ownerOptions"
          />
        </div>
      </div>

      <BaseButton variant="secondary" size="sm" :loading="loading" @click="subMode === 'board' ? loadBoard() : loadInteractions()">
        刷新
      </BaseButton>
    </div>

    <template v-if="subMode === 'board'">
      <!-- 个人欢迎语与留言板开关 -->
      <div v-if="boardData?.isSelf" class="glass-panel rounded-2xl p-4 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h4 class="text-sm font-semibold text-gray-900 dark:text-gray-100">
            我的留言板设置
          </h4>
          <BaseSwitch
            :model-value="Boolean(boardData?.profile?.closed)"
            label="关闭留言板（禁止他人留言）"
            @update:model-value="val => toggleBoardClosed(Boolean(val))"
          />
        </div>
        <div class="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div class="flex-1">
            <BaseInput v-model="welcomeMessageInput" label="主人欢迎语签名" placeholder="欢迎来我的农场串门~" />
          </div>
          <BaseButton variant="secondary" size="sm" :loading="busyKey === 'save_welcome'" @click="saveWelcomeMessage">
            保存欢迎语
          </BaseButton>
        </div>
      </div>

      <div v-else-if="boardData?.profile?.welcomeMessage" class="glass-panel rounded-2xl p-4 text-sm text-gray-700 dark:text-gray-200">
        <span class="mr-2 font-semibold text-amber-600 dark:text-amber-300">主人寄语：</span>
        {{ boardData.profile.welcomeMessage }}
      </div>

      <!-- 发布留言 -->
      <div class="glass-panel rounded-2xl p-4 space-y-3">
        <div class="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div class="flex-1">
            <BaseInput
              v-model="newMessageText"
              label="写一条留言"
              placeholder="说点什么吧（最多 200 字）..."
              @keyup.enter="postNewMessage"
            />
          </div>
          <div class="w-40">
            <BaseSelect v-model="newMessageVisibility" label="可见范围" :options="visibilityOptions" />
          </div>
          <BaseButton variant="primary" :loading="busyKey === 'post_msg'" @click="postNewMessage">
            发布留言
          </BaseButton>
        </div>
      </div>

      <!-- 留言列表 -->
      <div class="glass-panel rounded-2xl p-4 space-y-3">
        <div v-if="!boardData?.messages?.length" class="py-8 text-center text-sm text-gray-400">
          暂无留言记录
        </div>
        <div
          v-for="msg in (boardData?.messages || [])"
          :key="msg.id"
          class="rounded-xl border border-gray-200/70 bg-white/60 p-3.5 dark:border-gray-700/60 dark:bg-gray-800/40"
        >
          <div class="flex items-start justify-between gap-3">
            <div>
              <div class="flex flex-wrap items-center gap-2 text-sm">
                <span class="font-semibold text-gray-900 dark:text-gray-100">{{ msg.authorName }}</span>
                <span class="text-xs text-gray-400">Lv.{{ msg.authorLevel }}</span>
                <span v-if="msg.isPinned" class="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] text-amber-600 dark:text-amber-300">置顶</span>
                <span class="rounded bg-gray-500/10 px-1.5 py-0.5 text-[11px] text-gray-500">{{ msg.visibilityLabel }}</span>
                <span class="text-xs text-gray-400">{{ formatTs(msg.createTime) }}</span>
              </div>
              <p class="mt-1.5 whitespace-pre-wrap text-sm text-gray-800 dark:text-gray-200">
                {{ msg.content }}
              </p>
            </div>

            <div class="flex shrink-0 flex-wrap gap-1.5">
              <BaseButton
                variant="secondary"
                size="sm"
                :loading="busyKey === `like_${msg.id}`"
                @click="toggleLike(msg.id, msg.isLiked, 1)"
              >
                {{ msg.isLiked ? '已赞' : '赞' }} ({{ msg.likeCount }})
              </BaseButton>
              <BaseButton
                variant="secondary"
                size="sm"
                @click="replyTargetId = replyTargetId === msg.id ? '' : msg.id"
              >
                回复
              </BaseButton>
              <BaseButton
                v-if="boardData?.isSelf"
                variant="secondary"
                size="sm"
                :loading="busyKey === `pin_${msg.id}`"
                @click="togglePin(msg.id, msg.isPinned)"
              >
                {{ msg.isPinned ? '取消置顶' : '置顶' }}
              </BaseButton>
              <BaseButton
                v-if="boardData?.isSelf || msg.authorGid === boardData?.selfGid"
                variant="danger"
                size="sm"
                :loading="busyKey === `del_${msg.id}`"
                @click="deleteEntry(msg.id)"
              >
                删除
              </BaseButton>
            </div>
          </div>

          <!-- 回复框 -->
          <div v-if="replyTargetId === msg.id" class="mt-3 flex gap-2">
            <div class="flex-1">
              <BaseInput v-model="replyText" placeholder="输入回复内容..." @keyup.enter="submitReply(msg.id)" />
            </div>
            <BaseButton variant="primary" size="sm" :loading="busyKey === `reply_${msg.id}`" @click="submitReply(msg.id)">
              发送回复
            </BaseButton>
          </div>

          <!-- 回复列表 -->
          <div v-if="msg.replies?.length" class="mt-3 space-y-1.5 border-l-2 border-gray-200 pl-3 dark:border-gray-700">
            <div
              v-for="rep in msg.replies"
              :key="rep.id"
              class="flex items-center justify-between gap-2 text-xs"
            >
              <div class="text-gray-700 dark:text-gray-300">
                <b>{{ rep.authorName }}</b>
                <span v-if="rep.replyToName" class="text-gray-400"> 回复 {{ rep.replyToName }}</span>：
                {{ rep.content }}
                <span class="ml-1.5 text-gray-400">{{ formatTs(rep.createTime) }}</span>
              </div>
              <div class="flex shrink-0 gap-1">
                <button class="text-gray-500 hover:text-indigo-500" @click="toggleLike(rep.id, rep.isLiked, 3)">
                  {{ rep.isLiked ? '已赞' : '赞' }}({{ rep.likeCount }})
                </button>
                <button
                  v-if="boardData?.isSelf || rep.authorGid === boardData?.selfGid"
                  class="text-red-500 hover:underline"
                  @click="deleteEntry(rep.id)"
                >
                  删
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 互动通知 -->
    <div v-else class="glass-panel rounded-2xl p-4 space-y-3">
      <div class="flex items-center justify-between">
        <h4 class="text-sm font-semibold text-gray-900 dark:text-gray-100">
          留言板互动通知 ({{ interactions.length }})
        </h4>
        <BaseButton
          v-if="interactions.length"
          variant="secondary"
          size="sm"
          :loading="busyKey === 'clear_interactions'"
          @click="clearAllInteractions"
        >
          清空当前通知
        </BaseButton>
      </div>
      <div v-if="!interactions.length" class="py-8 text-center text-sm text-gray-400">
        暂无留言板互动通知
      </div>
      <div v-else class="space-y-2">
        <div
          v-for="it in interactions"
          :key="it.interactionId"
          class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200/70 bg-white/60 px-3.5 py-2.5 text-xs dark:border-gray-700/60 dark:bg-gray-800/40"
        >
          <div>
            <b>{{ it.fromName }}</b>
            <span class="mx-1 text-indigo-600 dark:text-indigo-300">{{ it.typeLabel }}</span>
            <span v-if="it.contentPreview" class="text-gray-600 dark:text-gray-300">“{{ it.contentPreview }}”</span>
          </div>
          <span class="text-gray-400">{{ formatTs(it.createTime) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>
