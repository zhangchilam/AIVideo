<script setup lang="ts">
import Sidebar from './components/Sidebar.vue'
import AuthDialog from './components/auth/AuthDialog.vue'
import { useRoute } from 'vue-router'
import { computed } from 'vue'

const route = useRoute()
const showSidebar = computed(() => {
  if (['/script', '/editor', '/auth', '/admin/login'].includes(route.path)) return false
  if (route.path.startsWith('/admin')) return false
  return true
})
</script>

<template>
  <div class="app-container">
    <Sidebar v-if="showSidebar" />
    <main class="main-content" :class="{ 'full-width': !showSidebar }">
      <router-view />
    </main>
    <AuthDialog />
  </div>
</template>

<style scoped>
.app-container {
  min-height: 100vh;
  display: flex;
}

.main-content {
  flex: 1;
  position: relative;
  margin-left: 72px; /* Sidebar width */
  transition: margin-left 0.3s;
}

.main-content.full-width {
  margin-left: 0;
}
</style>
