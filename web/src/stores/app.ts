import { usePreferredDark } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import api from '@/api'

const THEME_KEY = 'ui_theme'

export type Theme = 'light-blue' | 'light-green' | 'light-pink' | 'dark-blue' | 'dark-purple' | 'dark-teal' | 'dark-orange' | 'dark-red'

export interface LoginPageConfig {
  logoUrl: string
  title: string
  loginSubtitle: string
  registerSubtitle: string
  purchaseUrl: string
  qqGroupUrl: string
}

const defaultLoginPageConfig: LoginPageConfig = {
  logoUrl: '',
  title: 'QQ农场智能助手',
  loginSubtitle: '欢迎回来，开启智慧农耕之旅',
  registerSubtitle: '创建账号，开启智慧农耕之旅',
  purchaseUrl: '',
  qqGroupUrl: '',
}

export const useAppStore = defineStore('app', () => {
  const sidebarOpen = ref(false)
  // usePreferredDark tracks (prefers-color-scheme: dark), including live OS changes.
  const prefersDark = usePreferredDark()
  const systemTheme = computed<Theme>(() => prefersDark.value ? 'dark-blue' : 'light-blue')
  const savedTheme = localStorage.getItem(THEME_KEY)
  const followSystem = ref(!savedTheme || savedTheme === 'system')
  const currentTheme = ref<Theme>(systemTheme.value)
  const showThemePanel = ref(false)
  const loginPageConfig = ref<LoginPageConfig>({ ...defaultLoginPageConfig })
  let loginPageConfigPromise: Promise<void> | null = null

  const themes: Record<Theme, {
    name: string
    isDark: boolean
    bg: string
    text: string
    primary: string
    secondary: string
    gradient: string
    icon: string
  }> = {
    'light-blue': {
      name: '晴空蓝',
      isDark: false,
      bg: '#f6f7f9',
      text: '#172033',
      primary: '#2563eb',
      secondary: '#1d4ed8',
      gradient: 'linear-gradient(135deg, #316ff1 0%, #245ee2 100%)',
      icon: 'i-carbon-sun',
    },
    'dark-blue': {
      name: '深海蓝',
      isDark: true,
      bg: '#101622',
      text: '#e5e7eb',
      primary: '#60a5fa',
      secondary: '#2dd4bf',
      gradient: 'linear-gradient(135deg, #316ff1 0%, #245ee2 100%)',
      icon: 'i-carbon-moon',
    },
    'light-pink': {
      name: '樱花粉',
      isDark: false,
      bg: '#fff0f5',
      text: '#831843',
      primary: '#db2777',
      secondary: '#be185d',
      gradient: 'linear-gradient(135deg, #db2777 0%, #be185d 100%)',
      icon: 'i-carbon-favorite',
    },
    'light-green': {
      name: '清新绿',
      isDark: false,
      bg: '#f0fdf4',
      text: '#14532d',
      primary: '#15803d',
      secondary: '#166534',
      gradient: 'linear-gradient(135deg, #16a34a 0%, #15803d 100%)',
      icon: 'i-carbon-sprout',
    },
    'dark-purple': {
      name: '紫罗兰',
      isDark: true,
      bg: '#1e1b4b',
      text: '#e9d5ff',
      primary: '#9333ea',
      secondary: '#7e22ce',
      gradient: 'linear-gradient(135deg, #9333ea 0%, #7e22ce 100%)',
      icon: 'i-carbon-trophy',
    },
    'dark-orange': {
      name: '暖阳橙',
      isDark: true,
      bg: '#292524',
      text: '#fef3c7',
      primary: '#b45309',
      secondary: '#92400e',
      gradient: 'linear-gradient(135deg, #c2410c 0%, #b45309 100%)',
      icon: 'i-carbon-sun',
    },
    'dark-teal': {
      name: '青空青',
      isDark: true,
      bg: '#134e4a',
      text: '#ccfbf1',
      primary: '#0e7490',
      secondary: '#155e75',
      gradient: 'linear-gradient(135deg, #0f766e 0%, #0e7490 100%)',
      icon: 'i-carbon-tree',
    },
    'dark-red': {
      name: '绯红夜',
      isDark: true,
      bg: '#18181b',
      text: '#fda4af',
      primary: '#e11d48',
      secondary: '#be123c',
      gradient: 'linear-gradient(135deg, #e11d48 0%, #be123c 100%)',
      icon: 'i-carbon-close-filled',
    },
  }

  function toggleSidebar() {
    sidebarOpen.value = !sidebarOpen.value
  }

  function closeSidebar() {
    sidebarOpen.value = false
  }

  function openSidebar() {
    sidebarOpen.value = true
  }

  async function fetchTheme() {
    try {
      const res = await api.get('/api/settings')
      const theme = res.data?.data?.ui?.theme as Theme | undefined
      if (res.data.ok && theme && themes[theme] && localStorage.getItem(THEME_KEY) !== 'system')
        applyTheme(theme)
    }
    catch {
      // 未登录时静默失败，使用本地缓存主题。
    }
  }

  async function fetchLoginPageConfig() {
    if (loginPageConfigPromise)
      return loginPageConfigPromise

    loginPageConfigPromise = api.get('/api/public/login-links').then((res) => {
      if (res.data?.ok && res.data.data) {
        loginPageConfig.value = { ...defaultLoginPageConfig, ...res.data.data }
        document.title = loginPageConfig.value.title || defaultLoginPageConfig.title
      }
    }).catch(() => {
      // 保留默认品牌，页面仍可正常使用。
    }).finally(() => {
      loginPageConfigPromise = null
    })
    return loginPageConfigPromise
  }

  function applyTheme(theme: Theme | 'system') {
    followSystem.value = theme === 'system'
    localStorage.setItem(THEME_KEY, theme)
    setPalette(theme === 'system' ? systemTheme.value : theme)
  }

  function setPalette(theme: Theme) {
    const t = themes[theme]
    currentTheme.value = theme

    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.style.setProperty('--theme-bg', t.bg)
      document.documentElement.style.setProperty('--theme-text', t.text)
      document.documentElement.style.setProperty('--theme-primary', t.primary)
      document.documentElement.style.setProperty('--theme-secondary', t.secondary)
      document.documentElement.style.setProperty('--theme-gradient', t.gradient)

      if (t.isDark) {
        document.documentElement.classList.add('dark')
      }
      else {
        document.documentElement.classList.remove('dark')
      }
    }
  }

  function toggleThemePanel() {
    showThemePanel.value = !showThemePanel.value
  }

  function toggleDark() {
    applyTheme(themes[currentTheme.value].isDark ? 'light-blue' : 'dark-blue')
  }

  const isDark = computed(() => themes[currentTheme.value]?.isDark ?? false)

  watch(systemTheme, (theme) => {
    if (followSystem.value)
      setPalette(theme)
  })

  setPalette(savedTheme && Object.keys(themes).includes(savedTheme) ? savedTheme as Theme : systemTheme.value)

  return {
    sidebarOpen,
    isDark,
    currentTheme,
    followSystem,
    showThemePanel,
    loginPageConfig,
    themes,
    applyTheme,
    toggleThemePanel,
    toggleDark,
    toggleSidebar,
    closeSidebar,
    openSidebar,
    fetchTheme,
    fetchLoginPageConfig,
  }
})
