<template>
  <div class="admin-layout">
    <aside class="sidebar">
      <div class="logo">后台管理</div>
      <nav>
        <router-link to="/admin/users" class="nav-item">用户管理</router-link>
        <router-link to="/admin/styles" class="nav-item">风格管理</router-link>
        <router-link to="/admin/prompts" class="nav-item">提示词管理</router-link>
        <router-link to="/admin/image-gen-config-role" class="nav-item">生图配置（角色生图）</router-link>
        <router-link to="/admin/image-gen-config-storyboard" class="nav-item">生图配置（分镜生图）</router-link>
        <router-link to="/admin/audio-speakers" class="nav-item">音频管理</router-link>
        <router-link to="/admin/video-gen-config-storyboard" class="nav-item">视频配置</router-link>
        <a href="#" class="nav-item" @click.prevent="handleLogout">退出后台</a>
        <router-link to="/" class="nav-item back-home">返回首页</router-link>
      </nav>
    </aside>
    <main class="content">
      <router-view></router-view>
    </main>
  </div>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router'
import { useAdminAuthStore } from '../../stores/adminAuth'

const router = useRouter()
const adminAuthStore = useAdminAuthStore()

const handleLogout = () => {
  adminAuthStore.logout()
  router.push('/admin/login').catch(() => {})
}
</script>

<style scoped lang="scss">
.admin-layout {
  display: flex;
  height: 100vh;
  background-color: #f5f7fa;
  color: #333;

  .sidebar {
    width: 240px;
    background-color: #001529;
    color: white;
    display: flex;
    flex-direction: column;

    .logo {
      height: 64px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 20px;
      font-weight: bold;
      border-bottom: 1px solid rgba(255, 255, 255, 0.1);
    }

    nav {
      flex: 1;
      padding: 16px 0;

      .nav-item {
        display: block;
        padding: 12px 24px;
        color: rgba(255, 255, 255, 0.7);
        text-decoration: none;
        transition: all 0.3s;

        &:hover, &.router-link-active {
          color: white;
          background-color: #1890ff;
        }

        &.back-home {
          margin-top: auto;
          border-top: 1px solid rgba(255, 255, 255, 0.1);
        }
      }
    }
  }

  .content {
    flex: 1;
    overflow-y: auto;
    padding: 24px;
  }
}
</style>
