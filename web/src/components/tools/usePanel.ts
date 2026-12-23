import { onScopeDispose, ref } from 'vue'
import api from '@/api'
import { useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'

export const itemText = (rows: any[] = []) => rows.map(x => `${x.name || `#${x.id}`} × ${x.count}`).join('、')
export function when(seconds: number | string) {
  return Number(seconds) > 0 ? new Date(Number(seconds) * 1000).toLocaleString('zh-CN', { hour12: false }) : '—'
}

// 面板由父组件按账号和页签重建。旧异步任务不能写入新面板，也不能借新账号补发请求。
export function usePanel() {
  const store = useAccountStore()
  const account = store.currentAccountId
  const toast = useToastStore()
  const data = ref<any>(null)
  const error = ref('')
  const loading = ref(false)
  const busy = ref(false)
  const question = ref('')
  let active = true
  let revision = 0
  let pending: (() => Promise<void>) | null = null
  const valid = () => active && store.currentAccountId === account

  onScopeDispose(() => {
    active = false
    pending = null
  })

  async function request(name: string, args: Record<string, any> = {}) {
    if (!account || !valid())
      throw new Error('请重新选择账号')
    const path = name.startsWith('dog/') ? `/api/${name}` : `/api/panel/${name}`
    const response = await api.post(path, args, { headers: { 'x-account-id': String(account) } })
    if (!valid())
      throw new Error('账号已切换')
    if (!response.data?.ok)
      throw new Error(response.data?.error || '操作失败')
    const value = response.data.data
    if (value?.refreshRequired)
      throw new Error(value.notice || '请刷新账号状态后核对结果')
    return value
  }

  async function load(name: string, args: Record<string, any> = {}, reset = false) {
    const seq = ++revision
    if (reset)
      data.value = null
    error.value = ''
    loading.value = true
    try {
      const result = await request(name, args)
      if (seq === revision && valid())
        data.value = result
    }
    catch (e: any) {
      if (seq === revision && valid())
        error.value = e.response?.data?.error || e.message
    }
    finally {
      if (seq === revision)
        loading.value = false
    }
  }

  async function run(fn: () => Promise<void>) {
    if (busy.value || !valid())
      return
    busy.value = true
    try {
      await fn()
    }
    catch (e: any) {
      if (valid())
        toast.error(e.response?.data?.error || e.message || '请求失败')
    }
    finally {
      busy.value = false
    }
  }

  function ask(text: string, fn: () => Promise<void>) {
    if (busy.value || loading.value || question.value)
      return
    question.value = text
    pending = fn
  }
  function settle(confirmed: boolean) {
    const fn = pending
    pending = null
    question.value = ''
    if (confirmed && fn)
      void run(fn)
  }
  function change(text: string, action: string, params: Record<string, any>, refresh: () => Promise<void>) {
    ask(text, async () => {
      const result = await request(action, params)
      if (result?.success === false)
        throw new Error('操作未生效，请刷新后核对')
      const items = Array.isArray(result) && result[0]?.count ? itemText(result) : ''
      toast.success(items ? `已获得 ${items}` : '操作已完成')
      await refresh()
    })
  }

  return { data, busy, loading, error, question, request, load, run, ask, settle, change, toast }
}
