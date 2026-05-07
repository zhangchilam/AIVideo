<template>
  <div class="sidebar">
    <div class="logo-area">
      <div class="logo-icon">
        <el-icon :size="20"><VideoCameraFilled /></el-icon>
      </div>
    </div>
    
    <div class="nav-menu">
      <el-tooltip content="首页" placement="right" effect="dark" :offset="16">
        <div class="nav-item" :class="{ active: activeRoute === '/' }" @click="navigateTo('/')">
          <el-icon :size="22"><HomeFilled /></el-icon>
        </div>
      </el-tooltip>

      <el-tooltip content="我的资产" placement="right" effect="dark" :offset="16">
        <div class="nav-item" :class="{ active: activeRoute === '/assets' }" @click="navigateTo('/assets')">
          <el-icon :size="22"><Folder /></el-icon>
        </div>
      </el-tooltip>
    </div>

    <div class="user-area">
      <div class="user-wrapper">
        <el-tooltip :content="authStore.isLoggedIn ? '个人中心' : '登录'" placement="right" effect="dark" :offset="16">
          <div class="nav-item user-item" :class="{ active: activeRoute === '/auth' }" @click="handleUserClick">
            <el-icon :size="22">
              <component :is="authStore.isLoggedIn ? User : Key" />
            </el-icon>
          </div>
        </el-tooltip>

        <div v-if="authStore.isLoggedIn" class="logout-panel" :class="{ open: logoutOpen }">
          <el-button size="small" type="danger" plain @click.stop="handleLogout">退出登录</el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { HomeFilled, Folder, Key, User, VideoCameraFilled } from '@element-plus/icons-vue'
import { useAuthStore } from '../stores/auth'

const router = useRouter()
const route = useRoute()
const authStore = useAuthStore()

const activeRoute = computed(() => route.path)
const logoutOpen = ref(false)

const navigateTo = (path: string) => {
  if (!authStore.isLoggedIn && path === '/assets') {
    authStore.openAuthDialog()
    router.push('/auth').catch(() => {})
    return
  }
  router.push(path)
}

const handleUserClick = () => {
  if (!authStore.isLoggedIn) {
    authStore.openAuthDialog()
    router.push('/auth').catch(() => {})
    return
  }
  logoutOpen.value = !logoutOpen.value
}

const handleLogout = () => {
  authStore.logout()
  logoutOpen.value = false
  router.push('/').catch(() => {})
}

watch(
  () => route.path,
  () => {
    logoutOpen.value = false
  }
)
</script>

<style scoped lang="scss">
.sidebar {
  width: 72px;
  height: 100vh;
  background-color: rgba(18, 18, 18, 0.95);
  border-right: 1px solid rgba(255, 255, 255, 0.06);
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 24px 0;
  position: fixed;
  left: 0;
  top: 0;
  z-index: 1000;
  backdrop-filter: blur(10px);
  box-sizing: border-box; /* Ensure padding is included in height */

  .logo-area {
    margin-bottom: 40px;
    
    .logo-icon {
      width: 40px;
      height: 40px;
      background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%);
      border-radius: 12px;
      display: flex;
      justify-content: center;
      align-items: center;
      color: #fff;
      box-shadow: 0 4px 12px rgba(99, 102, 241, 0.3);
    }
  }

  .nav-menu {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 16px;
    width: 100%;
    align-items: center;
  }

  .nav-item {
    width: 44px;
    height: 44px;
    border-radius: 14px;
    display: flex;
    justify-content: center;
    align-items: center;
    cursor: pointer;
    color: rgba(255, 255, 255, 0.5);
    transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
    position: relative;

    &:hover {
      background-color: rgba(255, 255, 255, 0.08);
      color: #fff;
      transform: translateY(-1px);
    }

    &.active {
      background-color: rgba(99, 102, 241, 0.15);
      color: #8b5cf6;
      
      &::after {
        content: '';
        position: absolute;
        left: -14px;
        top: 50%;
        transform: translateY(-50%);
        width: 3px;
        height: 16px;
        background-color: #8b5cf6;
        border-radius: 0 2px 2px 0;
      }
    }
  }

  .user-area {
    margin-bottom: 32px; /* Increased bottom margin */
    border-top: 1px solid rgba(255, 255, 255, 0.06);
    padding-top: 24px;
    width: 100%;
    display: flex;
    justify-content: center;
    position: relative;
  }

  .user-wrapper {
    position: relative;
    display: flex;
    align-items: center;
  }

  .logout-panel {
    position: absolute;
    left: 72px;
    top: 50%;
    transform: translateY(-50%);
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.2s ease;

    &.open {
      opacity: 1;
      pointer-events: auto;
    }
  }
}
</style>
