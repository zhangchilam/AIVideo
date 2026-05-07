<template>
  <div class="admin-login">
    <div class="card">
      <div class="title">后台登录</div>
      <div class="desc">仅管理员可登录后台管理</div>

      <el-form :model="form" :disabled="loading" @submit.prevent>
        <el-form-item>
          <el-input v-model="form.username" placeholder="管理员账号" autocomplete="username" />
        </el-form-item>
        <el-form-item>
          <el-input
            v-model="form.password"
            placeholder="密码"
            type="password"
            show-password
            autocomplete="current-password"
          />
        </el-form-item>

        <el-alert v-if="errorText" :title="errorText" type="error" show-icon :closable="false" />

        <el-button type="primary" :loading="loading" class="primary" @click="submit">登录</el-button>
      </el-form>

      <div class="back">
        <router-link to="/">返回首页</router-link>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAdminAuthStore } from '../stores/adminAuth'

const router = useRouter()
const adminAuthStore = useAdminAuthStore()

const loading = ref(false)
const errorText = ref('')
const form = ref({ username: '', password: '' })

onMounted(() => {
  if (adminAuthStore.isLoggedIn) {
    router.replace('/admin').catch(() => {})
  }
})

const submit = async () => {
  errorText.value = ''
  loading.value = true
  try {
    await adminAuthStore.login({
      username: form.value.username.trim(),
      password: form.value.password
    })
    router.replace('/admin').catch(() => {})
  } catch (e: any) {
    const status = e?.response?.status
    if (status === 401) errorText.value = '账号或密码错误'
    else errorText.value = e?.response?.data?.error || '登录失败'
  } finally {
    loading.value = false
  }
}
</script>

<style scoped lang="scss">
.admin-login {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: #09090b;
}

.card {
  width: 420px;
  padding: 24px;
  border-radius: 16px;
  background: rgba(30, 30, 35, 0.7);
  border: 1px solid rgba(255, 255, 255, 0.08);
  backdrop-filter: blur(24px);
  text-align: center;
}

.title {
  font-size: 18px;
  font-weight: 600;
  color: #f1f5f9;
  margin-bottom: 8px;
}

.desc {
  font-size: 13px;
  color: rgba(255, 255, 255, 0.55);
  margin-bottom: 16px;
}

.primary {
  width: 100%;
}

.back {
  margin-top: 14px;
  font-size: 12px;
  opacity: 0.8;
}

.back a {
  color: rgba(255, 255, 255, 0.75);
  text-decoration: none;
}
</style>

