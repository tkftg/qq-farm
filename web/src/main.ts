import { createPinia } from 'pinia'
import { createApp } from 'vue'
import { useAppStore } from '@/stores/app'
import { useToastStore } from '@/stores/toast'
import { isChunkLoadError, recoverCurrentChunk } from '@/router/chunk-recovery'
import { installDailyFeedback, recordClientFailure } from '@/utils/daily-feedback'
import App from './App.vue'
import router from './router'
import '@unocss/reset/tailwind.css'
import 'virtual:uno.css'
import './style.css'

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
app.use(router)

// Global Error Handling
const toast = useToastStore()

function tryRecoverStaleChunk(error: unknown) {
  if (!isChunkLoadError(error))
    return false
  try {
    return recoverCurrentChunk(
      error,
      window.sessionStorage,
      path => window.location.replace(path),
      window.location,
    )
  }
  catch {
    return false
  }
}

window.addEventListener('vite:preloadError', (event: Event) => {
  const payload = (event as { payload?: unknown }).payload
  if (tryRecoverStaleChunk(payload))
    event.preventDefault()
})

app.config.errorHandler = (err: any, _instance, info) => {
  console.error('全局 Vue 错误:', err, info)
  if (tryRecoverStaleChunk(err))
    return
  const message = err.message || String(err)
  if (message.includes('ResizeObserver loop'))
    return
  recordClientFailure('vue_error')
  if (isChunkLoadError(err)) {
    toast.error('页面已更新，模块加载失败，请手动刷新页面')
    return
  }
  toast.error(`应用错误: ${message}`)
}

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason
  if (reason && typeof reason === 'object' && 'isAxiosError' in reason)
    return

  console.error('Unhandled Rejection:', reason)
  if (tryRecoverStaleChunk(reason)) {
    event.preventDefault()
    return
  }
  recordClientFailure('unhandled_rejection')
  if (isChunkLoadError(reason)) {
    toast.error('页面已更新，模块加载失败，请手动刷新页面')
    return
  }
  const message = reason?.message || String(reason)
  toast.error(`异步错误: ${message}`)
})

window.onerror = (message, _source, _lineno, _colno, error) => {
  console.error('Global Error:', message, error)
  if (String(message).includes('Script error'))
    return
  recordClientFailure('script_error')
  toast.error(`系统错误: ${message}`)
}

// Apply theme from localStorage immediately, then sync from server if authed
const appStore = useAppStore()
appStore.fetchTheme()

installDailyFeedback()
app.mount('#app')
