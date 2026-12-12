<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import api from '@/api'
import LoginModals from '@/components/login/LoginModals.vue'
import PasswordStrengthMeter from '@/components/login/PasswordStrengthMeter.vue'
import UpdateLogModal from '@/components/login/UpdateLogModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { getPasswordStrength } from '@/composables/usePasswordStrength'
import { useAppStore } from '@/stores/app'
import { formatTimeDuration, useUserStore } from '@/stores/user'
import { resolveSafeRedirect } from '@/utils/safe-redirect'

const USERNAME_RE = /^\w+$/

const userStore = useUserStore()
const appStore = useAppStore()
const route = useRoute()
const gameVersion = ref('')
const loginLinks = computed(() => appStore.loginPageConfig)
const showUpdateLog = ref(false)
const logoLoadFailed = ref(false)

const isLogin = ref(true)
const username = ref('')
const password = ref('')
const cardCode = ref('')
const error = ref('')
const success = ref('')
const loading = ref(false)
const showPasswordStrength = ref(false)
const lockoutRemaining = ref(0)
const rateLimitRemaining = ref(0)
const routeUsername = computed(() => String(route.query.username || '').trim())

const cardClaimEnabled = ref(false)
const availableTimeCards = ref(0)
const cardClaimLoading = ref(false)
const showClaimModal = ref(false)
const claimModalContent = ref({
  success: true,
  title: '',
  message: '',
  cardCode: '',
  days: 0,
})

// 已开启免费领取但库存为 0：按钮禁用并提示
const claimStockEmpty = computed(() => cardClaimEnabled.value && availableTimeCards.value <= 0)

const showResetVerifyModal = ref(false)
const showResetPasswordModal = ref(false)
const resetUsername = ref('')
const resetCardCode = ref('')
const resetNewPassword = ref('')
const resetConfirmPassword = ref('')
const resetError = ref('')
const resetLoading = ref(false)
const resetPasswordTouched = ref(false)

const showRenewalModal = ref(false)
const renewalUsername = ref('')
const renewalCardCode = ref('')
const renewalError = ref('')
const renewalSuccess = ref('')
const renewalLoading = ref(false)

const passwordStrength = computed(() => {
  return getPasswordStrength(password.value)
})

const resetPasswordStrength = computed(() => {
  return getPasswordStrength(resetNewPassword.value)
})

const usernameValid = computed(() => {
  const name = username.value
  if (!name)
    return { valid: false, message: '' }
  if (name.length < 3)
    return { valid: false, message: '用户名至少3位' }
  if (name.length > 32)
    return { valid: false, message: '用户名最多32位' }
  if (!USERNAME_RE.test(name))
    return { valid: false, message: '只能包含字母、数字、下划线' }
  return { valid: true, message: '' }
})

watch(password, () => {
  if (!isLogin.value && password.value) {
    showPasswordStrength.value = true
  }
})

watch(routeUsername, (value) => {
  if (value && !username.value.trim()) {
    username.value = value
  }
}, { immediate: true })

watch(() => loginLinks.value.logoUrl, () => {
  logoLoadFailed.value = false
})

function validateForm(): boolean {
  if (!username.value) {
    error.value = '请输入用户名'
    return false
  }

  if (!usernameValid.value.valid) {
    error.value = usernameValid.value.message
    return false
  }

  if (!password.value) {
    error.value = '请输入密码'
    return false
  }

  if (!isLogin.value) {
    if (password.value.length < 6) {
      error.value = '密码长度至少6位'
      return false
    }

    if (!passwordStrength.value.valid) {
      error.value = '密码强度不足：需包含大写字母、小写字母、数字、特殊符号中的至少两种'
      return false
    }

    if (!cardCode.value) {
      error.value = '请输入卡密'
      return false
    }
  }

  return true
}

async function handleSubmit() {
  if (!validateForm())
    return

  loading.value = true
  error.value = ''
  success.value = ''

  try {
    if (isLogin.value) {
      const result = await userStore.login(username.value, password.value)
      if (result.ok) {
        if (result.data?.mustChangePassword) {
          success.value = '登录成功！请修改默认密码以确保账户安全'
        }
        setTimeout(() => {
          // 提醒通知里的自助链接会在登录后回到原页面；只接受站内相对路径。
          window.location.href = resolveSafeRedirect(route.query.redirect) || '/'
        }, 500)
      }
      else {
        if (result.errorType === 'rate_limit') {
          error.value = result.error || '请求过于频繁，请稍后重试'
          if (result.remainingMs) {
            rateLimitRemaining.value = Math.ceil(result.remainingMs / 1000)
          }
        }
        else if (result.errorType === 'locked') {
          error.value = result.error || '账户已被锁定'
          if (result.remainingMs) {
            lockoutRemaining.value = Math.ceil(result.remainingMs / 1000 / 60)
          }
        }
        else {
          error.value = result.error || '登录失败'
        }
      }
    }
    else {
      const result = await userStore.register(username.value, password.value, cardCode.value)
      if (result.ok) {
        success.value = '注册成功，请登录'
        isLogin.value = true
        cardCode.value = ''
        password.value = ''
      }
      else {
        error.value = result.error || '注册失败'
      }
    }
  }
  catch (e: any) {
    const data = e.response?.data
    if (data?.errorType === 'rate_limit') {
      error.value = data.error || '请求过于频繁'
      if (data.remainingMs) {
        rateLimitRemaining.value = Math.ceil(data.remainingMs / 1000)
      }
    }
    else if (data?.errorType === 'locked') {
      error.value = data.error || '账户已被锁定'
      if (data.remainingMs) {
        lockoutRemaining.value = Math.ceil(data.remainingMs / 1000 / 60)
      }
    }
    else {
      error.value = data?.error || e.message || '操作异常'
    }
  }
  finally {
    loading.value = false
  }
}

function toggleMode() {
  isLogin.value = !isLogin.value
  error.value = ''
  success.value = ''
  showPasswordStrength.value = false
  lockoutRemaining.value = 0
  rateLimitRemaining.value = 0
}

function openRenewal() {
  renewalUsername.value = username.value.trim()
  renewalCardCode.value = ''
  renewalError.value = ''
  renewalSuccess.value = ''
  showRenewalModal.value = true
}

function closeRenewalModal() {
  if (renewalLoading.value)
    return
  showRenewalModal.value = false
  renewalError.value = ''
  renewalSuccess.value = ''
}

async function submitRenewal() {
  if (!renewalUsername.value.trim()) {
    renewalError.value = '请输入用户名'
    return
  }
  if (!renewalCardCode.value.trim()) {
    renewalError.value = '请输入卡密'
    return
  }

  renewalLoading.value = true
  renewalError.value = ''
  renewalSuccess.value = ''
  try {
    const { data } = await api.post('/api/public/renew', {
      username: renewalUsername.value.trim(),
      cardCode: renewalCardCode.value.trim(),
    })
    if (!data.ok) {
      renewalError.value = data.error || '续费失败'
      return
    }

    const cardType = data.data?.cardType
    const card = data.data?.card
    renewalSuccess.value = cardType === 'quota'
      ? '续费成功，账号额度已更新'
      : `续费成功，有效期已更新${card?.expiresAt ? `至 ${new Date(card.expiresAt).toLocaleString('zh-CN')}` : ''}`
    username.value = renewalUsername.value.trim()
  }
  catch (e: any) {
    renewalError.value = e?.response?.data?.error || e?.message || '续费失败'
  }
  finally {
    renewalLoading.value = false
  }
}

function openResetVerifyModal() {
  resetUsername.value = username.value.trim()
  resetCardCode.value = ''
  resetNewPassword.value = ''
  resetConfirmPassword.value = ''
  resetError.value = ''
  resetPasswordTouched.value = false
  showResetVerifyModal.value = true
}

function closeResetVerifyModal() {
  if (resetLoading.value)
    return
  showResetVerifyModal.value = false
  resetError.value = ''
}

function closeResetPasswordModal() {
  if (resetLoading.value)
    return
  showResetPasswordModal.value = false
  resetNewPassword.value = ''
  resetConfirmPassword.value = ''
  resetError.value = ''
  resetPasswordTouched.value = false
}

async function verifyResetPassword() {
  if (!resetUsername.value.trim()) {
    resetError.value = '请输入用户名'
    return
  }
  if (!resetCardCode.value.trim()) {
    resetError.value = '请输入注册时使用的卡密'
    return
  }

  resetLoading.value = true
  resetError.value = ''
  try {
    const result = await userStore.verifyResetPassword(resetUsername.value.trim(), resetCardCode.value.trim())
    if (!result.ok) {
      resetError.value = result.error || '验证失败'
      return
    }
    showResetVerifyModal.value = false
    showResetPasswordModal.value = true
  }
  catch (e: any) {
    resetError.value = e?.response?.data?.error || e?.message || '验证失败'
  }
  finally {
    resetLoading.value = false
  }
}

async function submitResetPassword() {
  resetPasswordTouched.value = true
  if (!resetNewPassword.value) {
    resetError.value = '请输入新密码'
    return
  }
  if (resetNewPassword.value.length < 6) {
    resetError.value = '密码长度至少6位'
    return
  }
  if (!resetPasswordStrength.value.valid) {
    resetError.value = '密码强度不足：需包含大写字母、小写字母、数字、特殊符号中的至少两种'
    return
  }
  if (resetNewPassword.value !== resetConfirmPassword.value) {
    resetError.value = '两次输入的密码不一致'
    return
  }

  resetLoading.value = true
  resetError.value = ''
  try {
    const result = await userStore.resetPassword(
      resetUsername.value.trim(),
      resetCardCode.value.trim(),
      resetNewPassword.value,
    )
    if (!result.ok) {
      resetError.value = result.error || '重置失败'
      return
    }
    showResetPasswordModal.value = false
    username.value = resetUsername.value.trim()
    password.value = ''
    isLogin.value = true
    success.value = '密码重置成功，请使用新密码登录'
    resetNewPassword.value = ''
    resetConfirmPassword.value = ''
  }
  catch (e: any) {
    resetError.value = e?.response?.data?.error || e?.message || '重置失败'
  }
  finally {
    resetLoading.value = false
  }
}

async function checkCardClaimStatus() {
  try {
    const res = await api.get('/api/card-claim/status')
    if (res.data.ok) {
      cardClaimEnabled.value = res.data.enabled === true
      const stock = Number(res.data.availableTimeCards)
      availableTimeCards.value = Number.isFinite(stock) && stock > 0 ? Math.floor(stock) : 0
    }
  }
  catch (e) {
    console.error('检查卡密领取状态失败:', e)
  }
}

async function claimFreeCard() {
  // 程序化点击兜底：未开启或无库存时不发请求
  if (cardClaimLoading.value || !cardClaimEnabled.value || availableTimeCards.value <= 0)
    return

  cardClaimLoading.value = true
  error.value = ''

  try {
    const res = await api.post('/api/card-claim/claim')

    if (res.data.ok) {
      cardCode.value = res.data.cardCode
      claimModalContent.value = {
        success: true,
        title: '领取成功',
        message: `成功领取 ${formatTimeDuration(res.data)}卡密！`,
        cardCode: res.data.cardCode,
        days: res.data.days,
      }
      showClaimModal.value = true
    }
    else {
      claimModalContent.value = {
        success: false,
        title: '领取失败',
        message: res.data.error || '领取失败，请稍后重试',
        cardCode: '',
        days: 0,
      }
      showClaimModal.value = true
    }
  }
  catch (e: any) {
    const data = e.response?.data
    claimModalContent.value = {
      success: false,
      title: '领取失败',
      message: data?.error || e.message || '领取失败',
      cardCode: '',
      days: 0,
    }
    showClaimModal.value = true
  }
  finally {
    cardClaimLoading.value = false
    // 领取尝试后刷新库存与开关状态（不改变每人一张的发放语义）
    checkCardClaimStatus()
  }
}

function closeClaimModal() {
  showClaimModal.value = false
}

onMounted(() => {
  checkCardClaimStatus()
  fetchGameVersion()
  appStore.fetchLoginPageConfig()
})

async function fetchGameVersion() {
  try {
    const res = await api.get('/api/game-version')
    if (res.data.ok) {
      gameVersion.value = res.data.clientVersion
    }
  }
  catch (e) {
    console.error('获取游戏版本失败:', e)
  }
}
</script>

<template>
  <div class="login-container">
    <svg class="field-lines" viewBox="0 0 1440 360" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <defs>
        <g id="wheat">
          <path d="M0 0v-40m0 10c-7-4-11-9-11-17 7 3 11 9 11 17Zm0 9c7-4 11-9 11-17-7 3-11 9-11 17ZM0-12c-7-4-11-9-11-17 7 3 11 9 11 17Z" />
        </g>
        <path id="furrow" d="M-80 170Q120 62 452 206T1040 360" />
      </defs>
      <g opacity=".55">
        <circle cx="1170" cy="102" r="36" />
        <path d="M-20 104Q132 18 262 98T570 124M820 165Q1020 33 1294 155M1010 180Q1300 30 1470 110" />
        <path d="M300 22q10-2 16 8 5-12 16-12m5 30q6-1 10 6 3-9 11-9m720 18q7-4 15 5 3-12 13-12" />
      </g>
      <use href="#furrow" />
      <use href="#furrow" transform="translate(-16 28)" />
      <use href="#furrow" transform="translate(-32 60)" />
      <use href="#furrow" transform="translate(-48 96)" />
      <use href="#furrow" transform="translate(-64 136)" />
      <use href="#furrow" transform="translate(-80 180)" />
      <path d="M700 300Q1150 80 1490 210M840 338Q1200 110 1490 210M990 380Q1290 145 1490 210M1200 386Q1340 220 1490 210M1340 400Q1390 280 1490 210" />
      <g transform="translate(185 125)">
        <path d="M-50 0v-38l25-24 25 24v40m-50-40h50m-25-24h57l24 24H0m56 0V8M-34 0v-23h18V0M12-24h12v12H12zm24 0h12v12H36z" />
        <path d="M80 14V-52m0 45c-23 0-10-64 0-64s23 64 0 64Zm22 27v-44m0 27c-18 0-9-48 0-48s18 48 0 48Z" />
      </g>
      <use href="#wheat" transform="translate(1250 171) rotate(-12)" />
      <use href="#wheat" transform="translate(1282 171) scale(1.35)" />
      <use href="#wheat" transform="translate(1314 170) rotate(12)" />
    </svg>

    <main class="login-card">
      <div class="logo-area">
        <div class="logo-icon">
          <img
            v-if="loginLinks.logoUrl && !logoLoadFailed"
            :src="loginLinks.logoUrl"
            :alt="`${loginLinks.title || 'QQ农场智能助手'}图标`"
            class="logo-image"
            @error="logoLoadFailed = true"
          >
          <svg v-else width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" aria-hidden="true">
            <path d="M5 21h14M12 21v-4a7 7 0 0 0-7-7H2a7 7 0 0 0 7 7h3Zm0 0v-5a9 9 0 0 1 9-9h1a9 9 0 0 1-9 9h-1" />
          </svg>
        </div>
        <h1 class="logo-title">
          {{ loginLinks.title || 'QQ农场智能助手' }}
        </h1>
        <p class="logo-subtitle">
          {{ isLogin
            ? (loginLinks.loginSubtitle || '欢迎回来，开启智慧农耕之旅')
            : (loginLinks.registerSubtitle || '创建账号，开启智慧农耕之旅') }}
        </p>
      </div>

      <form class="form-area" @submit.prevent="handleSubmit">
        <div class="form-group">
          <label class="form-label" for="username-field">
            用户名
          </label>
          <BaseInput
            id="username"
            input-id="username-field"
            v-model="username"
            type="text"
            placeholder="请输入用户名（3-32位字母数字下划线）"
            required
          />
          <p v-if="username && !usernameValid.valid" class="form-hint error">
            {{ usernameValid.message }}
          </p>
        </div>

        <div class="form-group">
          <label class="form-label" for="password-field">
            密码
          </label>
          <BaseInput
            id="password"
            input-id="password-field"
            v-model="password"
            type="password"
            placeholder="请输入密码"
            required
          />
          <PasswordStrengthMeter
            v-if="showPasswordStrength && password"
            :strength="passwordStrength"
            compact
          />
          <div v-if="error" class="message error-message">
            <span class="message-icon i-carbon-warning" />
            <div class="message-content">
              {{ error }}
              <span v-if="lockoutRemaining > 0" class="lockout-timer">
                ({{ lockoutRemaining }} 分钟后解锁)
              </span>
              <span v-if="rateLimitRemaining > 0" class="lockout-timer">
                ({{ rateLimitRemaining }} 秒后可重试)
              </span>
            </div>
          </div>
          <div v-if="success" class="message success-message">
            <span class="message-icon i-carbon-checkmark-filled" />
            {{ success }}
          </div>
        </div>

        <div v-if="!isLogin" class="form-group">
          <label class="form-label" for="cardCode-field">
            卡密
          </label>

          <div v-if="cardClaimEnabled" class="mb-2">
            <button
              type="button"
              class="claim-card-btn"
              :disabled="cardClaimLoading || claimStockEmpty"
              @click="claimFreeCard"
            >
              <span v-if="cardClaimLoading" class="i-svg-spinners-90-ring-with-bg" />
              <span v-else>{{ claimStockEmpty ? '暂无可领取卡密' : '免费领取卡密' }}</span>
            </button>
          </div>

          <BaseInput
            id="cardCode"
            input-id="cardCode-field"
            v-model="cardCode"
            type="text"
            placeholder="请输入卡密"
            :required="!isLogin"
          />
          <p class="form-hint">
            注册卡密由本站管理员发放。自行部署请使用配置好的管理员账号登录，管理员无需卡密。
          </p>
        </div>

        <BaseButton
          type="submit"
          variant="primary"
          block
          :loading="loading"
          class="submit-btn"
        >
          <span v-if="!loading">{{ isLogin ? '登录' : '注册' }}</span>
        </BaseButton>
      </form>

      <div class="switch-area" :class="{ 'single-action': !isLogin }">
        <button
          type="button"
          class="switch-btn"
          @click="toggleMode"
        >
          {{ isLogin ? '立即注册' : '立即登录' }}
        </button>
        <div v-if="isLogin" class="login-quick-actions">
          <button type="button" class="quick-action-btn" @click="openResetVerifyModal">
            忘记密码
          </button>
          <button type="button" class="quick-action-btn" @click="openRenewal">
            账号续费
          </button>
        </div>
      </div>

      <div class="card-footer">
        <div class="footer-info">
          <a
            v-if="loginLinks.purchaseUrl"
            :href="loginLinks.purchaseUrl"
            class="footer-link purchase-link"
          >
            购买卡密
          </a>
          <a
            v-if="loginLinks.qqGroupUrl"
            :href="loginLinks.qqGroupUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="footer-link qq-group-link"
          >
            加入QQ群
          </a>
          <button
            type="button"
            class="footer-link update-log-link"
            @click="showUpdateLog = true"
          >
            更新日志
          </button>
        </div>
        <div v-if="gameVersion" class="game-version">
          当前游戏版本：{{ gameVersion }}
        </div>
      </div>
    </main>

    <LoginModals
      v-model:show-claim-modal="showClaimModal"
      v-model:show-reset-verify-modal="showResetVerifyModal"
      v-model:show-reset-password-modal="showResetPasswordModal"
      v-model:show-renewal-modal="showRenewalModal"
      v-model:reset-username="resetUsername"
      v-model:reset-card-code="resetCardCode"
      v-model:reset-new-password="resetNewPassword"
      v-model:reset-confirm-password="resetConfirmPassword"
      v-model:reset-password-touched="resetPasswordTouched"
      v-model:renewal-username="renewalUsername"
      v-model:renewal-card-code="renewalCardCode"
      :claim-modal-content="claimModalContent"
      :reset-error="resetError"
      :reset-loading="resetLoading"
      :reset-password-strength="resetPasswordStrength"
      :renewal-error="renewalError"
      :renewal-success="renewalSuccess"
      :renewal-loading="renewalLoading"
      @close-claim="closeClaimModal"
      @close-reset-verify="closeResetVerifyModal"
      @close-reset-password="closeResetPasswordModal"
      @close-renewal="closeRenewalModal"
      @verify-reset-password="verifyResetPassword"
      @submit-reset-password="submitResetPassword"
      @submit-renewal="submitRenewal"
    />

    <UpdateLogModal :show="showUpdateLog" @close="showUpdateLog = false" />
  </div>
</template>

<style scoped>
.login-container {
  position: relative;
  isolation: isolate;
  display: flex;
  height: 100%;
  overflow-y: auto;
  padding: 32px var(--gutter);
  background: radial-gradient(ellipse at 50% 100%, var(--accent-soft), transparent 70%), var(--app-bg);
}
.field-lines {
  position: fixed;
  z-index: -1;
  inset: auto 0 0;
  width: 100%;
  color: var(--theme-primary);
  opacity: .2;
  pointer-events: none;
}
.login-card {
  width: min(100%, 448px);
  min-width: 0;
  margin: auto;
  padding: 32px;
  border-radius: var(--radius);
  border: 1px solid var(--surface-border);
  box-shadow: var(--surface-shadow);
  background: var(--surface-1);
  font-size: .875rem;
}
.logo-area { margin-bottom: 32px; }
.logo-icon {
  width: 48px;
  height: 48px;
  border-radius: 12px;
  display: grid;
  place-items: center;
  overflow: hidden;
  background: var(--theme-gradient);
  color: white;
  margin-bottom: 20px;
}
.logo-image { width: 100%; height: 100%; object-fit: cover; }
.logo-title { font-size: var(--title); font-weight: 650; letter-spacing: -.025em; line-height: 1.35; }
.logo-subtitle { color: var(--muted-text); margin-top: 8px; }
.form-area, .form-group { display: flex; flex-direction: column; gap: 20px; }
.form-group { gap: 8px; }
.form-label { font-weight: 600; }
.login-card :deep(.base-input) { height: 44px; padding-inline-start: 12px; }
.login-card :deep(.base-input::placeholder) { font-size: .875rem; }
.login-card :deep(.base-input + button) { width: 24px; height: 24px; display: grid; place-items: center; }
.form-hint, .game-version { font-size: .75rem; color: var(--muted-text); }
.form-hint.error, .error-message { color: var(--error-ink); }
.message {
  padding: 12px;
  display: flex;
  gap: 8px;
  border-radius: 8px;
  background: var(--surface-2);
}
.message-icon { flex: none; margin-top: 4px; }
.success-message { color: var(--success-ink); }
.submit-btn { margin-top: 4px; min-height: 44px; font-size: var(--body); font-weight: 600; }
.switch-area, .login-quick-actions, .footer-info {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 16px;
  color: var(--muted-text);
}
.switch-area { justify-content: space-between; margin-top: 16px; }
.switch-btn, .claim-card-btn { color: var(--accent-ink); font-weight: 600; }
.card-footer { border-top: 1px solid var(--surface-border); margin-top: 24px; padding-top: 16px; }
.footer-info { font-size: .8125rem; }
.game-version { margin-top: 8px; }
.switch-area button, .footer-link { min-height: 24px; }
.switch-area button:hover, .footer-link:hover { color: var(--accent-ink); text-decoration: underline; }
@media (max-width: 767px) {
  .login-card { padding: 24px; }
  .login-quick-actions { gap: 12px; }
}
@media (prefers-reduced-motion: no-preference) {
  .login-card { animation: login-in var(--duration) ease-out; }
  @keyframes login-in { from { opacity: 0; } }
}
</style>
