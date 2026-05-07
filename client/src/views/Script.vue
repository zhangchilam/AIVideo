<template>
  <div class="script-page">
    <!-- Custom Header -->
    <header class="script-header">
      <div class="left-section" @click="goHome">
        <div class="logo">
          <img src="https://placehold.co/40x40/6366f1/FFF?text=Logo" alt="Logo" />
        </div>
        <h1 class="project-title">{{ displayTitle }}</h1>
      </div>
      <div class="right-section">
        <div class="user-avatar">
          <el-avatar :size="32" src="https://placehold.co/100x100/3b82f6/FFF?text=User" />
        </div>
      </div>
    </header>

    <!-- Main Content (1:1 Split) -->
    <div class="main-body">
      <div class="panel-left">
        <ChatPanel />
      </div>
      <div class="panel-right">
        <ScriptPanel />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import ChatPanel from '../components/script/ChatPanel.vue'
import ScriptPanel from '../components/script/ScriptPanel.vue'
import { useRouter, useRoute } from 'vue-router'
import { computed, onMounted, watch } from 'vue'
import { useScriptPlanningStore } from '../stores/scriptPlanning'

const router = useRouter()
const route = useRoute()
const scriptPlanningStore = useScriptPlanningStore()

const displayTitle = computed(() => scriptPlanningStore.projectName || '剧本策划')

const goHome = () => {
  router.push('/')
}

const syncProjectFromRoute = () => {
  const projectId = String(route.query.projectId || '').trim()
  if (projectId) {
    scriptPlanningStore.projectId = projectId
  }
}

onMounted(() => {
  syncProjectFromRoute()
  if (!scriptPlanningStore.projectId) router.push('/').catch(() => {})
})

watch(
  () => route.query.projectId,
  () => {
    syncProjectFromRoute()
  }
)
</script>

<style scoped lang="scss">
.script-page {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100vh;
  background-color: #09090b;
  overflow: hidden;

  .script-header {
    height: 60px;
    padding: 0 24px;
    background-color: #18181b;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    display: flex;
    justify-content: space-between;
    align-items: center;

    .left-section {
      display: flex;
      align-items: center;
      gap: 16px;
      cursor: pointer;
      transition: opacity 0.2s;

      &:hover {
        opacity: 0.8;
      }

      .logo img {
        width: 32px;
        height: 32px;
        border-radius: 6px;
        display: block;
      }

      .project-title {
        font-size: 16px;
        font-weight: 600;
        color: #fff;
        margin: 0;
      }
    }
  }

  .main-body {
    flex: 1;
    display: flex;
    overflow: hidden;

    .panel-left, .panel-right {
      flex: 1;
      height: 100%;
      overflow: hidden;
    }

    .panel-left {
      border-right: 1px solid rgba(255, 255, 255, 0.08);
    }
  }
}
</style>
