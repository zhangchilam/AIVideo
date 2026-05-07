<template>
  <div class="chat-panel">
    <div class="chat-history">
      <!-- Welcome Message -->
      <div class="message ai-message">
        <div class="avatar">AI</div>
        <div class="content">
          <p>你好！我是你的 AI 编剧助手。我已经收到了你的灵感，正在为你策划剧本。</p>
          <div class="steps-list">
            <div class="step-item" v-for="(step, index) in visibleSteps" :key="index" :class="{ completed: step.status === 'completed', active: step.status === 'active' }">
              <div class="step-row">
                <div class="checkbox">
                  <el-icon v-if="step.status === 'completed'"><Check /></el-icon>
                  <div v-else-if="step.status === 'active'" class="spinner"></div>
                </div>
                <span class="step-text">{{ step.text }}</span>
              </div>
              <div class="detail-list" v-if="step.step === 2 && scriptPlanningStore.roleImages.length">
                <div class="detail-item" v-for="img in scriptPlanningStore.roleImages" :key="`role-${img.id}`" :class="img.status">
                  <span class="detail-name">{{ img.name || `角色${img.id}` }}</span>
                  <span class="detail-status">{{ statusLabel(img.status) }}</span>
                </div>
              </div>
              <div class="detail-list" v-if="step.step === 3 && scriptPlanningStore.sceneImages.length">
                <div class="detail-item" v-for="img in scriptPlanningStore.sceneImages" :key="`scene-${img.id}`" :class="img.status">
                  <span class="detail-name">{{ img.name || `场景${img.id}` }}</span>
                  <span class="detail-status">{{ statusLabel(img.status) }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div
        v-for="msg in messages"
        :key="msg.id"
        class="message"
        :class="msg.role === 'user' ? 'user-message' : 'ai-message'"
      >
        <div class="avatar">{{ msg.role === 'user' ? '我' : 'AI' }}</div>
        <div class="content">
          <p>{{ msg.text }}</p>
          <div class="steps-list" v-if="msg.role === 'ai' && msg.agentReport?.steps?.length">
            <div
              class="step-item"
              v-for="(step, index) in msg.agentReport.steps"
              :key="index"
              :class="{ completed: step.status === 'completed', failed: step.status === 'failed' }"
            >
              <div class="step-row">
                <div class="checkbox">
                  <el-icon v-if="step.status === 'completed'"><Check /></el-icon>
                  <el-icon v-else-if="step.status === 'failed'"><Close /></el-icon>
                  <div v-else-if="step.status === 'skipped'" class="skipped-dot"></div>
                  <div v-else class="spinner"></div>
                </div>
                <span class="step-text">{{ agentStepText(step.stepKey) }}</span>
              </div>
              <div class="detail-list" v-if="step.details?.length">
                <div
                  class="detail-item"
                  v-for="(d, dIdx) in step.details"
                  :key="dIdx"
                  :class="detailClass(d.status)"
                >
                  <span class="detail-name">{{ d.name }}</span>
                  <span class="detail-status">{{ detailStatusLabel(d.status) }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    
    <div class="input-area">
      <el-input
        v-model="userInput"
        type="textarea"
        :rows="3"
        placeholder="输入修改建议，例如：修改主角性格、增加一个场景..."
        resize="none"
        @keydown="handleKeydown"
      />
      <div class="send-btn" :class="{ disabled: !userInput.trim() || isSending }" @click="sendMessage">
        <el-icon><Top /></el-icon>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, watch } from 'vue'
import { Check, Close, Top } from '@element-plus/icons-vue'
import { useScriptPlanningStore } from '../../stores/scriptPlanning'
import axios from '../../utils/request'

const userInput = ref('')
const isSending = ref(false)

const scriptPlanningStore = useScriptPlanningStore()
const apiBaseFromEnv = String(import.meta.env.VITE_API_BASE_URL || '').trim()
const resolvedApiBase = (() => {
  if (apiBaseFromEnv) return apiBaseFromEnv
  const host = window.location.hostname
  if (host === 'localhost' || host === '127.0.0.1') return `${window.location.protocol}//${host}:3001`
  return ''
})()
const apiUrl = (p: string) => (resolvedApiBase ? resolvedApiBase.replace(/\/$/, '') + p : p)
const visibleSteps = computed(() => {
  const all = scriptPlanningStore.steps
  const list = all.filter(s => s.status !== 'pending')
  if (list.length > 0) return list
  const first = all[0]
  if (first) return [first]
  return []
})

const statusLabel = (status: any) => {
  if (status === 'submitting') return '提交中'
  if (status === 'generating') return '生成中'
  if (status === 'done') return '完成'
  if (status === 'failed') return '失败'
  return ''
}

type AgentReportStep = {
  stepKey: string
  status: 'completed' | 'failed' | 'skipped'
  details?: { name: string; status: 'completed' | 'failed' | 'skipped' }[]
}

type ChatMessage = {
  id: string
  role: 'user' | 'ai'
  text: string
  agentReport?: { summary?: string; steps: AgentReportStep[] }
}

const messages = ref<ChatMessage[]>([])
const loadedProjectId = ref('')

const newId = () => {
  const c: any = (globalThis as any).crypto
  if (c?.randomUUID) return String(c.randomUUID())
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

const agentStepText = (key: string) => {
  if (key === '视觉风格') return '视觉风格'
  if (key === '角色形象') return '角色形象'
  if (key === '场景画面') return '场景画面'
  if (key === '镜头语言') return '镜头语言'
  return key || '步骤'
}

const detailClass = (status: string) => {
  if (status === 'completed') return 'done'
  if (status === 'failed') return 'failed'
  if (status === 'skipped') return 'skipped'
  return ''
}

const detailStatusLabel = (status: string) => {
  if (status === 'completed') return '完成'
  if (status === 'failed') return '失败'
  if (status === 'skipped') return '跳过'
  return ''
}

const handleKeydown = (e: KeyboardEvent) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    sendMessage()
  }
}

const scrollToBottom = async () => {
  await nextTick()
  const el = document.querySelector('.chat-history') as HTMLElement | null
  if (!el) return
  el.scrollTop = el.scrollHeight
}

const loadChatHistory = async (projectId: string) => {
  try {
    const resp = await axios.get(apiUrl(`/api/projects/${encodeURIComponent(projectId)}/chats`))
    const list = Array.isArray(resp?.data?.messages) ? resp.data.messages : []
    messages.value = list.map((m: any) => ({
      id: String(m.id),
      role: String(m.role || '') === 'user' ? 'user' : 'ai',
      text: String(m.text || ''),
      ...(m.agentReport ? { agentReport: m.agentReport } : {})
    }))
    await scrollToBottom()
  } catch {
  }
}

watch(
  () => scriptPlanningStore.projectId,
  (pid) => {
    const projectId = String(pid || '').trim()
    if (!projectId) return
    if (loadedProjectId.value === projectId) return
    loadedProjectId.value = projectId
    loadChatHistory(projectId)
  },
  { immediate: true }
)

const sendMessage = async () => {
  const text = userInput.value.trim()
  if (!text) return
  if (isSending.value) return

  isSending.value = true
  messages.value = [...messages.value, { id: newId(), role: 'user', text }]

  const aiId = newId()
  messages.value = [...messages.value, { id: aiId, role: 'ai', text: '正在根据你的修改建议调整策划文档…' }]
  userInput.value = ''
  await scrollToBottom()

  try {
    const pid = scriptPlanningStore.projectId
    const vid = scriptPlanningStore.versionId
    if (!pid || !vid) {
      messages.value = messages.value.map(m => (m.id === aiId ? { ...m, text: '修改失败：缺少项目上下文' } : m))
      return
    }
    const resp = await axios.post(
      apiUrl(`/api/projects/${encodeURIComponent(pid)}/versions/${encodeURIComponent(vid)}/agent-edit`),
      { userContent: text },
      { timeout: 180000 }
    )
    const data = resp?.data

    const updated = data?.updatedPlanningDoc
    const agentReport = data?.agentReport
    if (updated && typeof updated === 'object') {
      scriptPlanningStore.planningDoc = updated
      if (typeof updated?.项目名称 === 'string' && updated.项目名称.trim()) {
        scriptPlanningStore.projectName = updated.项目名称.trim()
      }
    }

    const summary = typeof agentReport?.summary === 'string' && agentReport.summary.trim()
      ? agentReport.summary.trim()
      : '已根据你的修改建议更新策划文档。'
    const steps = Array.isArray(agentReport?.steps) ? (agentReport.steps as AgentReportStep[]) : []
    messages.value = messages.value.map(m => (m.id === aiId ? { ...m, text: summary, agentReport: { summary, steps } } : m))

    const imageResults = Array.isArray(data?.imageResults) ? data.imageResults : []
    for (const r of imageResults) {
      scriptPlanningStore.applyImage(r)
    }

    const newVid = String(data?.versionId || '')
    const newVno = Number(data?.versionNo || 0)
    if (newVid) scriptPlanningStore.versionId = newVid
    if (Number.isFinite(newVno)) scriptPlanningStore.versionNo = newVno

    try {
      const meta = await axios.get(apiUrl(`/api/projects/${encodeURIComponent(pid)}`))
      const versions = Array.isArray(meta?.data?.versions) ? meta.data.versions : []
      scriptPlanningStore.versions = versions.map((v: any) => ({
        id: String(v.id),
        version_no: Number(v.version_no || 0),
        status: String(v.status || ''),
        change_type: String(v.change_type || ''),
        created_at: v.created_at ? String(v.created_at) : ''
      }))
    } catch {
    }
  } catch (e: any) {
    const msg = String(e?.message || e || '请求失败')
    messages.value = messages.value.map(m => (m.id === aiId ? { ...m, text: `修改失败：${msg}` } : m))
  } finally {
    isSending.value = false
    await scrollToBottom()
  }
}
</script>

<style scoped lang="scss">
.chat-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  background-color: #121212;
  border-right: 1px solid rgba(255, 255, 255, 0.08);

  .chat-history {
    flex: 1;
    padding: 24px;
    overflow-y: auto;
    
    .message {
      display: flex;
      gap: 16px;
      margin-bottom: 24px;
      
      .avatar {
        width: 36px;
        height: 36px;
        border-radius: 50%;
        background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%);
        display: flex;
        justify-content: center;
        align-items: center;
        font-size: 14px;
        font-weight: 600;
        color: #fff;
        flex-shrink: 0;
      }
      
      .content {
        background-color: rgba(255, 255, 255, 0.05);
        padding: 16px;
        border-radius: 0 16px 16px 16px;
        color: #e2e8f0;
        line-height: 1.6;
        max-width: 85%;
        
        p {
          margin: 0 0 12px 0;
          &:last-child {
            margin-bottom: 0;
          }
        }
      }
      
      &.user-message {
        flex-direction: row-reverse;
        
        .content {
          background-color: #6366f1;
          border-radius: 16px 0 16px 16px;
          color: #fff;
        }
      }
    }
  }

  .steps-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin-top: 16px;
    background-color: rgba(0, 0, 0, 0.2);
    padding: 12px;
    border-radius: 8px;

    .step-item {
      display: flex;
      flex-direction: column;
      gap: 8px;
      color: rgba(255, 255, 255, 0.5);
      font-size: 14px;

      .step-row {
        display: flex;
        align-items: center;
        gap: 10px;
      }

      &.completed {
        color: #10b981;
        .checkbox {
          border-color: #10b981;
          background-color: rgba(16, 185, 129, 0.1);
        }
      }

      &.active {
        color: #fff;
        .checkbox {
          border-color: #8b5cf6;
        }
      }

      &.failed {
        color: rgba(239, 68, 68, 0.9);
        .checkbox {
          border-color: rgba(239, 68, 68, 0.9);
          background-color: rgba(239, 68, 68, 0.08);
        }
      }

      .checkbox {
        width: 16px;
        height: 16px;
        border: 1.5px solid rgba(255, 255, 255, 0.2);
        border-radius: 4px;
        display: flex;
        justify-content: center;
        align-items: center;
        
        .el-icon {
          font-size: 10px;
        }

        .spinner {
          width: 8px;
          height: 8px;
          border: 2px solid transparent;
          border-top-color: #8b5cf6;
          border-right-color: #8b5cf6;
          border-radius: 50%;
          animation: spin 1s linear infinite;
        }

        .skipped-dot {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background-color: rgba(255, 255, 255, 0.35);
        }
      }

      .detail-list {
        width: 100%;
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding-left: 26px;
      }

      .detail-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        font-size: 12px;
        color: rgba(255, 255, 255, 0.6);

        &.done {
          color: rgba(16, 185, 129, 0.9);
        }

        &.failed {
          color: rgba(239, 68, 68, 0.9);
        }

        &.skipped {
          color: rgba(255, 255, 255, 0.45);
        }

        &.submitting,
        &.generating {
          color: rgba(255, 255, 255, 0.75);
        }

        .detail-name {
          flex: 1;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .detail-status {
          flex-shrink: 0;
        }
      }
    }
  }
  
  .input-area {
    padding: 20px;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    position: relative;
    
    :deep(.el-textarea__inner) {
      background-color: rgba(255, 255, 255, 0.05);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 12px;
      padding: 12px 48px 12px 16px;
      color: #fff;
      font-family: inherit;
      
      &:focus {
        border-color: #6366f1;
        background-color: rgba(255, 255, 255, 0.08);
      }
    }
    
    .send-btn {
      position: absolute;
      right: 32px;
      bottom: 32px;
      width: 32px;
      height: 32px;
      background-color: #6366f1;
      border-radius: 50%;
      display: flex;
      justify-content: center;
      align-items: center;
      cursor: pointer;
      color: #fff;
      transition: all 0.2s;
      
      &:hover {
        background-color: #5558e6;
        transform: scale(1.05);
      }
      
      &.disabled {
        background-color: rgba(255, 255, 255, 0.1);
        color: rgba(255, 255, 255, 0.3);
        cursor: not-allowed;
        transform: none;
      }
    }
  }
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
</style>
