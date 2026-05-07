<template>
  <div class="auth-page">
    <div class="card">
      <div class="title">请先登录</div>
      <div class="desc">登录成功后将自动回到首页</div>
      <el-button type="primary" @click="authStore.openAuthDialog()">打开登录/注册</el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'

const router = useRouter()
const authStore = useAuthStore()

onMounted(() => {
  if (authStore.isLoggedIn) {
    router.replace('/').catch(() => {})
    return
  }
  authStore.openAuthDialog()
})
</script>

<style scoped lang="scss">
.auth-page {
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
</style>

