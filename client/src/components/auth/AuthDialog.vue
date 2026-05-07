<template>
  <el-dialog
    v-model="visible"
    width="420px"
    :close-on-click-modal="false"
    :show-close="true"
    @closed="handleClosed"
  >
    <template #header>
      <div class="header">
        <div class="title">账号登录</div>
      </div>
    </template>

    <el-tabs v-model="activeTab" stretch>
      <el-tab-pane label="登录" name="login">
        <el-form :model="loginForm" :disabled="loading" @submit.prevent>
          <el-form-item>
            <el-input v-model="loginForm.username" placeholder="用户名" autocomplete="username" />
          </el-form-item>
          <el-form-item>
            <el-input
              v-model="loginForm.password"
              placeholder="密码"
              type="password"
              show-password
              autocomplete="current-password"
            />
          </el-form-item>
          <el-alert v-if="errorText" :title="errorText" type="error" show-icon :closable="false" />
          <div class="actions">
            <el-button type="primary" :loading="loading" class="primary" @click="submitLogin">登录</el-button>
          </div>
        </el-form>
      </el-tab-pane>

      <el-tab-pane label="注册" name="register">
        <el-form :model="registerForm" :disabled="loading" @submit.prevent>
          <el-form-item>
            <el-input v-model="registerForm.username" placeholder="用户名" autocomplete="username" />
          </el-form-item>
          <el-form-item>
            <el-input
              v-model="registerForm.password"
              placeholder="密码（至少 8 位）"
              type="password"
              show-password
              autocomplete="new-password"
            />
          </el-form-item>
          <el-alert v-if="errorText" :title="errorText" type="error" show-icon :closable="false" />
          <div class="actions">
            <el-button type="primary" :loading="loading" class="primary" @click="submitRegister">注册</el-button>
          </div>
        </el-form>
      </el-tab-pane>
    </el-tabs>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '../../stores/auth'

const router = useRouter()
const authStore = useAuthStore()

const visible = computed({
  get: () => authStore.authDialogVisible,
  set: (v: boolean) => {
    if (v) authStore.openAuthDialog()
    else authStore.closeAuthDialog()
  }
})

const activeTab = ref<'login' | 'register'>('login')
const loading = ref(false)
const errorText = ref('')

const loginForm = ref({ username: '', password: '' })
const registerForm = ref({ username: '', password: '' })

watch(activeTab, () => {
  errorText.value = ''
})

const handleClosed = () => {
  loading.value = false
  errorText.value = ''
  loginForm.value = { username: '', password: '' }
  registerForm.value = { username: '', password: '' }
  activeTab.value = 'login'
}

const submitLogin = async () => {
  errorText.value = ''
  loading.value = true
  try {
    await authStore.login({
      username: loginForm.value.username.trim(),
      password: loginForm.value.password
    })
    authStore.closeAuthDialog()
    router.push('/').catch(() => {})
  } catch (e: any) {
    const status = e?.response?.status
    if (status === 401) errorText.value = '账号或密码错误'
    else errorText.value = e?.response?.data?.error || '登录失败'
  } finally {
    loading.value = false
  }
}

const submitRegister = async () => {
  errorText.value = ''
  loading.value = true
  try {
    await authStore.register({
      username: registerForm.value.username.trim(),
      password: registerForm.value.password
    })
    authStore.closeAuthDialog()
    router.push('/').catch(() => {})
  } catch (e: any) {
    const status = e?.response?.status
    if (status === 409) errorText.value = '用户名已存在'
    else errorText.value = e?.response?.data?.error || '注册失败'
  } finally {
    loading.value = false
  }
}
</script>

<style scoped lang="scss">
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.title {
  font-size: 16px;
  font-weight: 600;
}

.actions {
  margin-top: 12px;
  display: flex;
  justify-content: flex-end;
}

.primary {
  width: 100%;
}
</style>

