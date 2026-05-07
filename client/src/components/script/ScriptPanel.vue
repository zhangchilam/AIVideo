<template>
  <div class="script-panel">
    <div class="panel-header">
      <div class="doc-info">
        <h2 class="title">{{ displayTitle }}</h2>
        <span class="badge ai-gen">AI生成</span>
        <span class="badge version">V{{ scriptPlanningStore.versionNo || 1 }}</span>
      </div>
      <div class="actions">
        <!-- History Version Button -->
        <el-popover
          placement="bottom-end"
          :width="250"
          trigger="click"
          popper-class="history-popover"
        >
          <template #reference>
            <el-icon class="history-icon" title="历史版本"><Clock /></el-icon>
          </template>
          <div class="history-list">
            <h4 class="popover-title">历史文件</h4>
            <div 
              v-for="ver in historyVersions" 
              :key="ver.id" 
              class="history-item"
              :class="{ active: ver.id === currentVersionId }"
              @click="switchVersion(ver.id)"
            >
              <div class="ver-info">
                <span class="ver-name">{{ ver.name }}</span>
                <span class="ver-time">{{ ver.time }}</span>
              </div>
              <span class="version-tag">{{ ver.tag }}</span>
            </div>
          </div>
        </el-popover>
      </div>
    </div>

    <div class="content-area">
      <div class="script-doc-container">
        
        <!-- 1. Story Overview -->
        <div class="section-group">
          <div class="group-header">
            <el-icon><Document /></el-icon>
            <h3>剧本需求</h3>
          </div>
          
          <div class="sub-section">
            <p class="text-content text-ellipsis">
              {{ scriptRequirement || '生成中...' }}
            </p>
          </div>
        </div>

        <!-- 2. Visual Style -->
        <div class="section-group" v-if="step1Done">
          <div class="group-header">
            <el-icon><Picture /></el-icon>
            <h3>视觉风格</h3>
          </div>
          
          <div class="sub-section">
            <ol class="simple-list">
              <li>
                <span class="label">基础画风：</span>
                <span class="value">{{ visualStyleName || '-' }}</span>
              </li>
              <li>
                <span class="label">风格描述：</span>
                <span class="value">
                  {{ visualStyleDesc || '-' }}
                </span>
              </li>
            </ol>
          </div>
        </div>

        <!-- 3. Roles List -->
        <div class="section-group" v-if="step2Done">
          <div class="group-header">
            <el-icon><User /></el-icon>
            <h3>角色列表</h3>
          </div>

          <!-- Character Portraits -->
          <div class="sub-section">
            <div class="card-grid-4">
              <div 
                v-for="role in roles" 
                :key="role.id" 
                class="portrait-card"
              >
                <div class="image-wrapper" @click="previewImage(role.avatar)">
                  <el-image :src="role.avatar" fit="cover" loading="lazy" />
                  <div class="image-status-badge" v-if="role.imageStatus && role.imageStatus !== 'done'">
                    <span v-if="role.imageStatus === 'submitting'">提交中…</span>
                    <span v-else-if="role.imageStatus === 'generating'">生成中…</span>
                    <span v-else-if="role.imageStatus === 'failed'">失败</span>
                    <span v-else>生成中…</span>
                    <span class="badge-spinner" v-if="role.imageStatus === 'submitting' || role.imageStatus === 'generating'"></span>
                  </div>
                  
                  <!-- Prompt Overlay (Hover) -->
                  <div class="prompt-overlay">
                    <h4 class="overlay-title">图片提示词</h4>
                    <p class="prompt-text">{{ role.prompt || '暂无提示词' }}</p>
                  </div>

                  <!-- Info Overlay (Always visible bottom) -->
                  <div class="overlay-info">
                    <span class="name">{{ role.name }}</span>
                    <div class="edit-btn" @click.stop="openEdit(role, 'role')">
                      <el-icon><Edit /></el-icon>
                    </div>
                  </div>
                </div>
                
                <!-- Role Voice Info Footer -->
                <div class="role-voice-footer">
                  <div class="voice-display">
                    <span class="value">{{ role.voice || '无' }}</span>
                    <el-icon 
                      class="play-icon"
                      :class="{ disabled: voicePreviewRequestingId !== null, 'is-loading': voicePreviewRequestingId === role.id }"
                      v-if="role.voice"
                      @click.stop="handleToggleVoicePreview(role.id)"
                    >
                      <component :is="resolveVoicePreviewIcon(role.id)" />
                    </el-icon>
                  </div>
                  <div class="switch-action" @click="openVoiceSelector(role)">
                    <el-icon class="switch-icon"><Switch /></el-icon>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 4. Scenes List -->
        <div class="section-group" v-if="step3Done">
          <div class="group-header">
            <el-icon><Location /></el-icon>
            <h3>场景列表</h3>
          </div>

          <!-- Scene Portraits -->
          <div class="sub-section">
            <div class="card-grid-4">
              <div 
                v-for="scene in scenes" 
                :key="scene.id" 
                class="portrait-card"
              >
                <!-- Note: Removed 'landscape' class to match role size/ratio -->
                <div class="image-wrapper" @click="previewImage(scene.img)">
                  <el-image :src="scene.img" fit="cover" loading="lazy" />
                  <div class="image-status-badge" v-if="scene.imageStatus && scene.imageStatus !== 'done'">
                    <span v-if="scene.imageStatus === 'submitting'">提交中…</span>
                    <span v-else-if="scene.imageStatus === 'generating'">生成中…</span>
                    <span v-else-if="scene.imageStatus === 'failed'">失败</span>
                    <span v-else>生成中…</span>
                    <span class="badge-spinner" v-if="scene.imageStatus === 'submitting' || scene.imageStatus === 'generating'"></span>
                  </div>
                  
                  <!-- Prompt Overlay (Hover) -->
                  <div class="prompt-overlay">
                    <h4 class="overlay-title">图片提示词</h4>
                    <p class="prompt-text">{{ scene.prompt || '暂无提示词' }}</p>
                  </div>

                  <!-- Info Overlay -->
                  <div class="overlay-info">
                    <span class="name">{{ scene.name }}</span>
                    <div class="edit-btn" @click.stop="openEdit(scene, 'scene')">
                      <el-icon><Edit /></el-icon>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 5. Storyboard Script -->
        <div class="section-group" v-if="step4Done">
          <div class="group-header">
            <el-icon><Film /></el-icon>
            <h3>分镜剧本</h3>
          </div>

          <div class="sub-section">
            <div class="voice-info-row">
              <span class="label">旁白音色：</span>
              <div class="voice-display">
              <span class="value">{{ currentNarrationVoiceName || '-' }}</span>
                <el-icon
                  class="play-icon"
                  :class="{ disabled: voicePreviewRequestingId !== null, 'is-loading': voicePreviewRequestingId === 999 }"
                  @click="handleToggleVoicePreview(999)"
                >
                  <component :is="resolveVoicePreviewIcon(999)" />
                </el-icon>
              </div>
              <div class="switch-action" @click="openVoiceSelector(null)">
                <el-icon class="switch-icon"><Switch /></el-icon>
                <span class="switch-text">切换</span>
              </div>
            </div>
          </div>

          <div class="sub-section">
            <div class="storyboard-list-new">
              <div 
                v-for="shot in storyboards" 
                :key="shot.id" 
                class="shot-card-new"
                @mouseenter="hoveredShot = shot.id"
                @mouseleave="hoveredShot = null"
              >
                <div class="shot-title">分镜 {{ shot.id < 10 ? '0' + shot.id : shot.id }}</div>
                <ul class="shot-details-list">
                  <li>
                    <span class="dot">•</span>
                    <span class="key">画面描述</span>
                    <span class="val">{{ shot.content }}</span>
                  </li>
                  <li>
                    <span class="dot">•</span>
                    <span class="key">配音角色</span>
                    <span class="val">{{ shot.voiceRole }}</span>
                  </li>
                  <li>
                    <span class="dot">•</span>
                    <span class="key">台词内容</span>
                    <span class="val">{{ shot.narration }}</span>
                  </li>
                </ul>
                
                <transition name="fade">
                  <div v-show="hoveredShot === shot.id" class="shot-actions">
                    <el-button type="primary" size="small" :icon="Edit" circle @click="openEdit(shot, 'shot')" />
                  </div>
                </transition>
              </div>
            </div>
          </div>
        </div>

      </div>
    </div>

    <div class="bottom-bar">
      <div class="ratio-select">
        <span>画面比例</span>
        <el-dropdown :teleported="false" @command="handleRatioCommand">
          <div class="ratio-dropdown-trigger">
            <span
              class="ratio-icon"
              :style="{ '--ratio-w': String(currentRatioOption.iconW), '--ratio-h': String(currentRatioOption.iconH) }"
            />
            <span class="ratio-text">{{ currentRatioOption.label }}</span>
            <el-icon class="ratio-arrow"><ArrowDown /></el-icon>
          </div>
          <template #dropdown>
            <el-dropdown-menu class="ratio-dropdown-menu">
              <el-dropdown-item
                v-for="item in ratioOptions"
                :key="item.value"
                :command="item.value"
                :class="{ 'is-active': item.value === ratio }"
              >
                <span
                  class="ratio-icon"
                  :style="{ '--ratio-w': String(item.iconW), '--ratio-h': String(item.iconH) }"
                />
                <span class="ratio-text">{{ item.label }}</span>
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
      <el-button
        type="primary"
        class="generate-btn"
        :loading="storyboardBtnLoading"
        :disabled="storyboardBtnDisabled"
        @click="handleGenerateStoryboard"
      >{{ storyboardBtnText }}</el-button>
    </div>

    <!-- Edit Dialog (Generic for Roles/Scenes) -->
    <el-dialog
      v-if="editType !== 'shot'"
      v-model="editDialogVisible"
      title="编辑主体"
      width="800px"
      class="edit-subject-dialog"
      destroy-on-close
      :close-on-click-modal="false"
    >
      <div class="edit-subject-body" v-if="editingItem">
        <!-- Left: Image Preview & Gallery -->
        <div class="subject-left-col">
          <div class="subject-preview">
            <el-image 
              :src="editType === 'role' ? editingItem.avatar : editingItem.img" 
              class="main-image"
              fit="contain"
            />
          </div>
          
          <!-- History Gallery -->
          <div class="history-gallery" v-if="editingItem.history && editingItem.history.length > 0">
            <div class="gallery-nav left" @click="scrollGallery('left')" :class="{ disabled: galleryStartIndex === 0 }">
              <el-icon><ArrowLeft /></el-icon>
            </div>
            
            <div class="gallery-strip">
              <div 
                v-for="item in editingItem.history.slice(galleryStartIndex, galleryStartIndex + 5)" 
                :key="item.id"
                class="gallery-item"
                :class="{ active: (editType === 'role' ? editingItem.avatar : editingItem.img) === item.url }"
                @click="selectHistoryImageAndSave(item)"
              >
                <el-image :src="item.url" fit="cover" />
              </div>
            </div>
            
            <div class="gallery-nav right" @click="scrollGallery('right')" :class="{ disabled: galleryStartIndex >= Math.max(0, editingItem.history.length - 5) }">
              <el-icon><ArrowRight /></el-icon>
            </div>
          </div>
        </div>

        <!-- Right: Form -->
        <div class="subject-form">
          <el-form :model="editingItem" label-position="top">
            <el-form-item label="名称">
              <el-input v-model="editingItem.name" disabled />
            </el-form-item>
            <el-form-item label="图像提示词" class="prompt-item">
              <el-input 
                v-model="editingItem.prompt" 
                type="textarea" 
                :rows="12" 
                resize="none"
                placeholder="请输入图像提示词..."
              />
            </el-form-item>
          </el-form>
        </div>
      </div>
      <template #footer>
        <span class="dialog-footer">
          <el-button class="cancel-btn" @click="editDialogVisible = false">取消</el-button>
          <el-button class="confirm-btn" type="primary" :loading="isRegenerating" @click="handleSubjectConfirm">{{ subjectConfirmText }}</el-button>
        </span>
      </template>
    </el-dialog>

    <!-- Shot Edit Dialog (Specific) -->
    <el-dialog
      v-if="editType === 'shot'"
      v-model="editDialogVisible"
      :title="`分镜 ${editingItem?.id ? (editingItem.id < 10 ? '0' + editingItem.id : editingItem.id) : ''}`"
      width="600px"
      destroy-on-close
      custom-class="edit-dialog"
      :close-on-click-modal="false"
    >
      <el-form :model="editingItem" label-position="top" v-if="editingItem">
        <el-form-item label="画面描述">
          <el-input 
            v-model="editingItem.content" 
            type="textarea" 
            :rows="3" 
            resize="none"
          />
        </el-form-item>
        <el-form-item label="台词内容">
          <el-input 
            v-model="editingItem.narration" 
            type="textarea" 
            :rows="2" 
            resize="none"
          />
        </el-form-item>
        <el-form-item label="配音角色">
          <el-select v-model="editingItem.voiceRole" style="width: 200px">
            <el-option label="旁白" value="旁白" />
            <el-option label="李云" value="李云" />
            <el-option label="苏灵" value="苏灵" />
            <el-option label="九尾妖王" value="九尾妖王" />
            <el-option label="环境音效" value="环境音效" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <span class="dialog-footer">
          <el-button @click="editDialogVisible = false">取消</el-button>
          <el-button type="primary" @click="saveEdit">确认</el-button>
        </span>
      </template>
    </el-dialog>

    <VoiceSelectorDialog
      v-model="voiceSelectorVisible"
      :voices="voices"
      :loading="voiceLoading"
      :load-error="voiceLoadError"
      :selected-voice-id="selectedVoiceId"
      :previewing-voice-id="previewingVoiceId"
      :requesting-voice-id="previewRequestingVoiceId"
      @refresh="fetchVoiceSpeakers(true)"
      @select="handleVoiceSelected"
      @toggle-preview="handleVoicePreview"
      @confirm="confirmVoice"
      @closed="handleVoiceSelectorClosed"
    />
    
    <!-- Image Preview Overlay -->
    <el-image-viewer 
      v-if="showViewer" 
      :url-list="[previewUrl]" 
      @close="showViewer = false" 
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useCreationStore } from '../../stores/creation'
import { useScriptPlanningStore, type ScriptPlanningDocument, type ScriptPlanningShot } from '../../stores/scriptPlanning'
import VoiceSelectorDialog from './VoiceSelectorDialog.vue'
import axios from '../../utils/request'
import { ElMessage } from 'element-plus'
import { 
  Document, 
  Picture,
  User,
  Location,
  Film,
  Edit,
  Switch,
  Loading,
  VideoPlay,
  VideoPause,
  Clock,
  ArrowLeft,
  ArrowRight,
  ArrowDown
} from '@element-plus/icons-vue'

const router = useRouter()
const creationStore = useCreationStore()
const scriptPlanningStore = useScriptPlanningStore()

const displayTitle = computed(() => scriptPlanningStore.projectName || '剧本策划')
const scriptRequirement = computed(() => {
  if (scriptPlanningStore.status === 'error') {
    const base = creationStore.inspiration || ''
    const msg = scriptPlanningStore.errorMessage || '生成失败'
    return base ? `${base}\n\n${msg}` : msg
  }
  const fromDoc = scriptPlanningStore.planningDoc?.策划文档?.剧本需求
  if (typeof fromDoc === 'string' && fromDoc.trim()) return fromDoc
  const base = creationStore.inspiration || ''
  const fileName = creationStore.uploadedFile?.name ? String(creationStore.uploadedFile.name) : ''
  if (fileName) return `${base}\n\n附件：${fileName}`
  return base
})
const visualStyleName = computed(() => scriptPlanningStore.planningDoc?.策划文档?.视觉风格?.风格名称 || '')
const visualStyleDesc = computed(() => scriptPlanningStore.planningDoc?.策划文档?.视觉风格?.风格描述 || '')
const narrationVoiceName = computed(() => scriptPlanningStore.planningDoc?.策划文档?.旁白音色 || '')
const currentNarrationVoiceName = computed(() => currentVoice.value?.name || narrationVoiceName.value || '')
const step1Done = computed(() => scriptPlanningStore.steps.find(s => s.step === 1)?.status === 'completed')
const step2Done = computed(() => scriptPlanningStore.steps.find(s => s.step === 2)?.status === 'completed')
const step3Done = computed(() => scriptPlanningStore.steps.find(s => s.step === 3)?.status === 'completed')
const step4Done = computed(() => scriptPlanningStore.steps.find(s => s.step === 4)?.status === 'completed')
const isGeneratingStoryboard = ref(false)
const isPreprocessingStoryboard = ref(false)
const storyboardGenerated = ref(false)
const storyboardBtnText = computed(() => {
  if (isPreprocessingStoryboard.value) return '预处理中……'
  if (isGeneratingStoryboard.value) return '分镜生成中……'
  if (storyboardGenerated.value) return '查看分镜'
  return step4Done.value ? '生成分镜' : '生成中……'
})
const storyboardBtnLoading = computed(() => isGeneratingStoryboard.value || isPreprocessingStoryboard.value || !step4Done.value)
const storyboardBtnDisabled = computed(() => isGeneratingStoryboard.value || isPreprocessingStoryboard.value || !step4Done.value || scriptPlanningStore.status === 'error')
const ratio = ref('9:16')
const ratioOptions = [
  { value: '9:16', label: '9:16', iconW: 9, iconH: 16 },
  { value: '16:9', label: '16:9', iconW: 16, iconH: 9 },
  { value: '3:4', label: '3:4', iconW: 3, iconH: 4 },
  { value: '4:3', label: '4:3', iconW: 4, iconH: 3 }
] as const
const currentRatioOption = computed(() => ratioOptions.find(item => item.value === ratio.value) || ratioOptions[0])
const hoveredShot = ref<number | null>(null)
const showViewer = ref(false)
const previewUrl = ref('')

const editingItem = ref<any>(null)
const editDialogVisible = ref(false)
const editType = ref<'role' | 'scene' | 'shot'>('role')
type StoryboardShot = {
  id: number
  content: string
  rewrittenPrompt: string
  narration: string
  voiceRole: string
  duration: string
  roleScene: string[]
}

// Gallery State
const galleryStartIndex = ref(0)
const isRegenerating = ref(false)
const basePrompt = ref('')

const normalizePrompt = (s: any) => String(s || '').replace(/\s+/g, ' ').trim()
const subjectPromptDirty = computed(() => {
  if (!editingItem.value) return false
  if (editType.value !== 'role' && editType.value !== 'scene') return false
  return normalizePrompt(editingItem.value?.prompt) !== normalizePrompt(basePrompt.value)
})
const subjectConfirmText = computed(() => (subjectPromptDirty.value ? '重新生成' : '应用'))

const scrollGallery = (direction: 'left' | 'right') => {
  if (!editingItem.value?.history) return
  const maxIndex = Math.max(0, editingItem.value.history.length - 5)
  
  if (direction === 'left') {
    galleryStartIndex.value = Math.max(0, galleryStartIndex.value - 1)
  } else {
    galleryStartIndex.value = Math.min(maxIndex, galleryStartIndex.value + 1)
  }
}

const selectHistoryImage = (imgRecord: any) => {
  if (!editingItem.value) return
  if (editType.value === 'role') editingItem.value.avatar = imgRecord.url
  else editingItem.value.img = imgRecord.url
  editingItem.value.prompt = imgRecord.prompt
}

const selectHistoryImageAndSave = async (imgRecord: any) => {
  selectHistoryImage(imgRecord)
  basePrompt.value = String(editingItem.value?.prompt || '')
  const pid = scriptPlanningStore.projectId
  const vid = scriptPlanningStore.versionId
  if (!pid || !vid) return
  if (editType.value !== 'role' && editType.value !== 'scene') return
  const itemName = String(editingItem.value?.name || '').trim()
  const mediaId = String(imgRecord?.id || '').trim()
  if (!itemName || !mediaId) return

  try {
    const resp = await axios.post(`/api/projects/${encodeURIComponent(pid)}/versions/${encodeURIComponent(vid)}/media/select`, {
      scope: editType.value,
      itemName,
      mediaId
    })
    const newVid = String(resp?.data?.versionId || '')
    const newVno = Number(resp?.data?.versionNo || 0)
    if (newVid) scriptPlanningStore.versionId = newVid
    if (Number.isFinite(newVno)) scriptPlanningStore.versionNo = newVno
    await fetchProjectMeta().catch(() => {})
    if (newVid) await loadVersionAndMaybePoll(newVid).catch(() => {})
  } catch {
  }
}

const handleRegenerate = async () => {
  if (isRegenerating.value) return
  if (!editingItem.value) return
  const pid = scriptPlanningStore.projectId
  const vid = scriptPlanningStore.versionId
  if (!pid || !vid) return
  if (editType.value !== 'role' && editType.value !== 'scene') return
  const itemName = String(editingItem.value?.name || '').trim()
  const prompt = String(editingItem.value?.prompt || '').trim()
  if (!itemName || !prompt) return
  isRegenerating.value = true
  let ok = false
  try {
    const resp = await axios.post(
      `/api/projects/${encodeURIComponent(pid)}/versions/${encodeURIComponent(vid)}/media/regenerate`,
      { scope: editType.value, itemName, prompt },
      { timeout: 180000 }
    )
    const newVid = String(resp?.data?.versionId || '')
    const newVno = Number(resp?.data?.versionNo || 0)
    if (newVid) scriptPlanningStore.versionId = newVid
    if (Number.isFinite(newVno)) scriptPlanningStore.versionNo = newVno
    await fetchProjectMeta().catch(() => {})
    if (newVid) await loadVersionAndMaybePoll(newVid).catch(() => {})
    galleryStartIndex.value = 0
    ok = !!newVid
  } catch {
  } finally {
    isRegenerating.value = false
  }
  return ok
}

const handleSubjectConfirm = async () => {
  if (isRegenerating.value) return
  if (editType.value !== 'role' && editType.value !== 'scene') {
    await saveEdit()
    return
  }
  if (subjectPromptDirty.value) {
    const ok = await handleRegenerate()
    if (!ok) return
    basePrompt.value = String(editingItem.value?.prompt || '')
  }
  editDialogVisible.value = false
}

// Playback State
const playingVoiceId = ref<number | null>(null)
const voicePreviewRequestingId = ref<number | null>(null)
const plannerPreviewAudio = ref<HTMLAudioElement | null>(null)

const stopVoicePreview = () => {
  if (plannerPreviewAudio.value) {
    plannerPreviewAudio.value.pause()
    plannerPreviewAudio.value.currentTime = 0
    plannerPreviewAudio.value = null
  }
  voicePreviewRequestingId.value = null
  playingVoiceId.value = null
}

const resolveVoicePreviewIcon = (id: number) => {
  if (voicePreviewRequestingId.value === id) return Loading
  return playingVoiceId.value === id ? VideoPause : VideoPlay
}

const handleToggleVoicePreview = async (id: number) => {
  if (voicePreviewRequestingId.value !== null) return
  await toggleVoicePreview(id)
}

const resolvePreviewVoiceName = (id: number) => {
  if (id === 999) return String(currentNarrationVoiceName.value || '').trim()
  const role = roles.value.find(item => Number(item?.id) === id)
  return String(role?.voice || '').trim()
}

const resolveTrialUrlByVoiceName = (voiceName: string) => {
  if (!voiceName) return ''
  const matched = voices.value.find(item => item.name === voiceName)
  return String(matched?.trialUrl || '').trim()
}

const toggleVoicePreview = async (id: number) => {
  if (voicePreviewRequestingId.value !== null) return
  if (playingVoiceId.value === id) {
    stopVoicePreview()
    return
  }
  const voiceName = resolvePreviewVoiceName(id)
  if (!voiceName) {
    ElMessage.warning('请先选择音色后再试听')
    return
  }
  voicePreviewRequestingId.value = id
  if (voices.value.length === 0) {
    await fetchVoiceSpeakers(true)
  }
  const trialUrl = resolveTrialUrlByVoiceName(voiceName)
  if (!trialUrl) {
    ElMessage.warning('当前音色暂无试听链接')
    return
  }
  stopSpeakerPreview()
  stopVoicePreview()
  const audio = new Audio(trialUrl)
  plannerPreviewAudio.value = audio
  playingVoiceId.value = id
  audio.onended = () => {
    if (playingVoiceId.value === id) {
      plannerPreviewAudio.value = null
      playingVoiceId.value = null
    }
  }
  audio.onerror = () => {
    if (playingVoiceId.value === id) {
      plannerPreviewAudio.value = null
      playingVoiceId.value = null
    }
    ElMessage.error('试听播放失败，请稍后重试')
  }
  try {
    await audio.play()
  } catch {
    stopVoicePreview()
    ElMessage.error('当前浏览器阻止自动播放，请手动重试')
  } finally {
    if (voicePreviewRequestingId.value === id) voicePreviewRequestingId.value = null
  }
}

const currentVersionId = computed(() => scriptPlanningStore.versionId)
const historyVersions = computed(() => {
  const list = scriptPlanningStore.versions || []
  return list.map(v => ({
    id: String(v.id),
    name: scriptPlanningStore.projectName || scriptPlanningStore.projectId || '项目',
    time: v.created_at ? new Date(String(v.created_at)).toLocaleString() : '',
    tag: `V${v.version_no}`
  }))
})

const fetchProjectMeta = async () => {
  const pid = scriptPlanningStore.projectId
  if (!pid) return
  const resp = await axios.get(`/api/projects/${encodeURIComponent(pid)}`)
  const project = resp?.data?.project
  const versions = Array.isArray(resp?.data?.versions) ? resp.data.versions : []
  scriptPlanningStore.projectStatus = String(project?.status || '') as any
  scriptPlanningStore.versions = versions.map((v: any) => ({
    id: String(v.id),
    version_no: Number(v.version_no || 0),
    status: String(v.status || ''),
    change_type: String(v.change_type || ''),
    created_at: v.created_at ? String(v.created_at) : ''
  }))
  const curId = String(project?.current_version_id || '')
  const curNo = Number(project?.current_version_no || 0)
  if (curId && !scriptPlanningStore.versionId) scriptPlanningStore.versionId = curId
  if (Number.isFinite(curNo) && !scriptPlanningStore.versionNo) scriptPlanningStore.versionNo = curNo
}

const fetchVersion = async (vid: string) => {
  const pid = scriptPlanningStore.projectId
  if (!pid || !vid) return null
  const resp = await axios.get(`/api/projects/${encodeURIComponent(pid)}/versions/${encodeURIComponent(vid)}`)
  return resp?.data || null
}

let pollTimer: any = null
const hydrateSelectedImages = (planningDoc: any, selectedState: any) => {
  const plan = planningDoc?.策划文档 || {}
  const roleList = Array.isArray(plan?.角色列表) ? plan.角色列表 : []
  const sceneList = Array.isArray(plan?.场景列表) ? plan.场景列表 : []
  const roleMap = new Map<string, number>()
  const sceneMap = new Map<string, number>()
  for (let i = 0; i < roleList.length; i++) roleMap.set(String(roleList[i]?.角色名称 || '').trim(), i + 1)
  for (let i = 0; i < sceneList.length; i++) sceneMap.set(String(sceneList[i]?.场景名称 || '').trim(), i + 1)

  const rolesState = selectedState?.roles && typeof selectedState.roles === 'object' ? selectedState.roles : {}
  const scenesState = selectedState?.scenes && typeof selectedState.scenes === 'object' ? selectedState.scenes : {}
  for (const name of Object.keys(rolesState)) {
    const st = rolesState[name] || {}
    const id = roleMap.get(String(name).trim()) || 1
    const resolvedUrl = String(st?.selected_resolved_url || st?.selected_image_url || '').trim()
    if (resolvedUrl) {
      scriptPlanningStore.applyImage({ scope: 'role', item_id: id, index: id - 1, name, status: 'done', task_id: st.task_id || '', resolved_url: resolvedUrl })
    }
  }
  for (const name of Object.keys(scenesState)) {
    const st = scenesState[name] || {}
    const id = sceneMap.get(String(name).trim()) || 1
    const resolvedUrl = String(st?.selected_resolved_url || st?.selected_image_url || '').trim()
    if (resolvedUrl) {
      scriptPlanningStore.applyImage({ scope: 'scene', item_id: id, index: id - 1, name, status: 'done', task_id: st.task_id || '', resolved_url: resolvedUrl })
    }
  }
}

const loadVersionAndMaybePoll = async (vid: string) => {
  const data = await fetchVersion(vid)
  if (!data) return
  const version = data.version || {}
  const planningDoc = data.planningDoc
  projectMedia.value = data.media || { roles: {}, scenes: {} }
  scriptPlanningStore.projectStatus = String(data.project?.status || '') as any
  scriptPlanningStore.status = String(version?.status || '') === 'completed' ? 'completed' : 'streaming'
  const vno = Number(version?.version_no || 0)
  if (Number.isFinite(vno) && vno > 0) scriptPlanningStore.versionNo = vno
  scriptPlanningStore.planningDoc = planningDoc
  scriptPlanningStore.applyDocDerivedProgress(planningDoc)
  if (planningDoc?.项目名称) scriptPlanningStore.projectName = String(planningDoc.项目名称 || '')
  hydrateSelectedImages(planningDoc, data.selectedState)
  updateStoryboardGeneratedState(planningDoc, data.selectedState)

  const vStatus = String(version?.status || '')
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = null
  if (vStatus === 'creating' || vStatus === 'generating') {
    pollTimer = setInterval(async () => {
      const latest = await fetchVersion(vid).catch(() => null)
      if (!latest) return
      const st = String(latest.version?.status || '')
      const vno = Number(latest.version?.version_no || 0)
      if (Number.isFinite(vno) && vno > 0) scriptPlanningStore.versionNo = vno
      scriptPlanningStore.planningDoc = latest.planningDoc
      scriptPlanningStore.applyDocDerivedProgress(latest.planningDoc)
      if (latest.planningDoc?.项目名称) scriptPlanningStore.projectName = String(latest.planningDoc.项目名称 || '')
      projectMedia.value = latest.media || { roles: {}, scenes: {} }
      hydrateSelectedImages(latest.planningDoc, latest.selectedState)
      updateStoryboardGeneratedState(latest.planningDoc, latest.selectedState)
      scriptPlanningStore.status = st === 'completed' ? 'completed' : 'streaming'
      if (st === 'completed' || st === 'failed') {
        if (pollTimer) clearInterval(pollTimer)
        pollTimer = null
      }
    }, 2000)
  }
}

const switchVersion = async (id: string) => {
  scriptPlanningStore.versionId = id
  await loadVersionAndMaybePoll(id)
}

// Voice Selection State
type SpeakerVoice = {
  id: string;
  voiceType: string;
  name: string;
  avatar: string;
  gender: string;
  age: string;
  language: string;
  categories: string[];
  tags: string;
  description: string;
  trialUrl: string;
}

const voiceSelectorVisible = ref(false)
const selectedVoiceId = ref('')
const currentVoice = ref<SpeakerVoice | null>(null)
const targetRole = ref<any>(null) // null means global narration voice
const voices = ref<SpeakerVoice[]>([])
const voiceLoading = ref(false)
const voiceLoadError = ref('')
const previewingVoiceId = ref<string | null>(null)
const previewRequestingVoiceId = ref<string | null>(null)
const previewAudio = ref<HTMLAudioElement | null>(null)

const mapLanguageCodeToLabel = (code: string) => {
  const normalized = String(code || '').trim().toLowerCase()
  if (!normalized) return ''
  if (normalized === 'zh-cn') return '中文'
  if (normalized === 'zh-tw') return '中文(繁体)'
  if (normalized.startsWith('zh')) return '中文'
  if (normalized === 'en-us' || normalized === 'en-gb') return '英语'
  if (normalized.startsWith('en')) return '英语'
  if (normalized.startsWith('ja')) return '日语'
  if (normalized.startsWith('ko')) return '韩语'
  if (normalized.startsWith('yue')) return '粤语'
  return normalized
}

const mapTagToDisplay = (tag: string) => {
  const value = String(tag || '').trim()
  if (!value) return ''
  return mapLanguageCodeToLabel(value)
}

const extractLanguageLabel = (item: any) => {
  const fromCodes = Array.isArray(item?.languages) ? item.languages : []
  for (const code of fromCodes) {
    const label = mapLanguageCodeToLabel(String(code || ''))
    if (label) return label
  }
  return ''
}

const normalizeSpeaker = (item: any, index: number): SpeakerVoice => {
  const id = String(item?.voice_type || item?.name || index + 1)
  const gender = String(item?.gender || '').trim()
  const age = String(item?.age || '').trim()
  const language = extractLanguageLabel(item)
  const tags = Array.isArray(item?.tags) ? item.tags.filter((t: any) => typeof t === 'string' && t.trim()) : []
  const categories = Array.isArray(item?.categories) ? item.categories.filter((t: any) => typeof t === 'string' && t.trim()) : []
  return {
    id,
    voiceType: String(item?.voice_type || '').trim(),
    name: String(item?.name || '').trim() || `音色${index + 1}`,
    avatar: String(item?.avatar || '').trim(),
    gender,
    age,
    language,
    categories,
    tags: tags.map((tag: string) => mapTagToDisplay(tag)).join('/'),
    description: String(item?.description || '').trim(),
    trialUrl: String(item?.trial_url || item?.short_trial_url || '').trim()
  }
}

const stopSpeakerPreview = () => {
  if (previewAudio.value) {
    previewAudio.value.pause()
    previewAudio.value.currentTime = 0
    previewAudio.value = null
  }
  previewRequestingVoiceId.value = null
  previewingVoiceId.value = null
}

const toggleSpeakerPreview = async (voice: SpeakerVoice) => {
  if (previewRequestingVoiceId.value) return
  if (!voice.trialUrl) {
    ElMessage.warning('该音色暂无试听链接')
    return
  }
  if (previewingVoiceId.value === voice.id) {
    stopSpeakerPreview()
    return
  }
  stopVoicePreview()
  stopSpeakerPreview()
  previewRequestingVoiceId.value = voice.id
  const audio = new Audio(voice.trialUrl)
  previewAudio.value = audio
  previewingVoiceId.value = voice.id
  audio.onended = () => {
    if (previewingVoiceId.value === voice.id) {
      previewingVoiceId.value = null
      previewAudio.value = null
    }
  }
  audio.onerror = () => {
    if (previewingVoiceId.value === voice.id) {
      previewingVoiceId.value = null
      previewAudio.value = null
    }
    ElMessage.error('试听播放失败，请稍后重试')
  }
  try {
    await audio.play()
  } catch {
    stopSpeakerPreview()
    ElMessage.error('当前浏览器阻止自动播放，请手动重试')
  } finally {
    if (previewRequestingVoiceId.value === voice.id) previewRequestingVoiceId.value = null
  }
}

const handleVoicePreview = async (voice: { id: string }) => {
  const matched = voices.value.find(item => item.id === String(voice?.id || '').trim())
  if (!matched) return
  await toggleSpeakerPreview(matched)
}

const fetchVoiceSpeakers = async (force = false) => {
  if (voiceLoading.value) return
  if (!force && voices.value.length > 0) return
  voiceLoading.value = true
  voiceLoadError.value = ''
  try {
    const resp = await axios.get('/api/voices/speakers', {
      params: { page: 1, limit: 200 }
    })
    const items = Array.isArray(resp?.data?.items) ? resp.data.items : []
    voices.value = items.map((item: any, index: number) => normalizeSpeaker(item, index))
  } catch (error: any) {
    voices.value = []
    const msg = String(error?.response?.data?.details || error?.response?.data?.error || error?.message || '').trim()
    voiceLoadError.value = msg || '音色列表加载失败'
  } finally {
    voiceLoading.value = false
  }
}

const syncSelectedVoice = (voiceName: string) => {
  const name = String(voiceName || '').trim()
  if (!name) {
    selectedVoiceId.value = voices.value[0]?.id || ''
    return
  }
  const matched = voices.value.find(v => v.name === name)
  selectedVoiceId.value = matched?.id || voices.value[0]?.id || ''
}

const openVoiceSelector = async (role: any = null) => {
  targetRole.value = role
  voiceSelectorVisible.value = true
  await fetchVoiceSpeakers(true)
  if (role && role.voice) {
    syncSelectedVoice(role.voice)
  } else if (!role) {
    syncSelectedVoice(currentNarrationVoiceName.value)
  } else {
    selectedVoiceId.value = voices.value[0]?.id || ''
  }
}

const handleVoiceSelected = (voiceId: string) => {
  selectedVoiceId.value = String(voiceId || '').trim()
}

const confirmVoice = (voiceId: string) => {
  const finalId = String(voiceId || selectedVoiceId.value || '').trim()
  const v = voices.value.find(item => item.id === finalId)
  if (v) {
    if (targetRole.value) {
      targetRole.value.voice = v.name
    } else {
      currentVoice.value = v
    }
  }
  voiceSelectorVisible.value = false
}

const handleVoiceSelectorClosed = () => {
  stopSpeakerPreview()
  targetRole.value = null
}

const previewImage = (url: string) => {
  previewUrl.value = url
  showViewer.value = true
}

const storyboards = ref<StoryboardShot[]>([])
const roles = ref<any[]>([])
const scenes = ref<any[]>([])
const imageState = ref<Record<string, { status: string; url?: string; taskId?: string; error?: string }>>({})
const projectMedia = ref<{ roles: Record<string, any[]>; scenes: Record<string, any[]> }>({ roles: {}, scenes: {} })

const setImageState = (kind: 'role' | 'scene', itemId: number, patch: Partial<{ status: string; url?: string; taskId?: string; error?: string }>) => {
  const key = `${kind}:${itemId}`
  const prev = imageState.value[key] || { status: 'pending' }
  imageState.value = { ...imageState.value, [key]: { ...prev, ...patch } }
}

watch(
  () => scriptPlanningStore.roleImages,
  (list) => {
    for (const img of list) {
      setImageState('role', img.id, { status: img.status, ...(img.taskId ? { taskId: img.taskId } : {}), ...(img.imageUrl ? { url: img.imageUrl } : {}), ...(img.error ? { error: img.error } : {}) })
      const idx = roles.value.findIndex((r: any) => r.id === img.id)
      if (idx >= 0) {
        const cur = roles.value[idx]
        roles.value[idx] = { ...cur, imageStatus: img.status, ...(img.imageUrl ? { avatar: img.imageUrl } : {}) }
      }
    }
  },
  { deep: true }
)

watch(
  () => scriptPlanningStore.sceneImages,
  (list) => {
    for (const img of list) {
      setImageState('scene', img.id, { status: img.status, ...(img.taskId ? { taskId: img.taskId } : {}), ...(img.imageUrl ? { url: img.imageUrl } : {}), ...(img.error ? { error: img.error } : {}) })
      const idx = scenes.value.findIndex((s: any) => s.id === img.id)
      if (idx >= 0) {
        const cur = scenes.value[idx]
        scenes.value[idx] = { ...cur, imageStatus: img.status, ...(img.imageUrl ? { img: img.imageUrl } : {}) }
      }
    }
  },
  { deep: true }
)

const buildPlaceholderImg = (label: string, bg = '3b82f6') => {
  const t = encodeURIComponent(label || 'NA')
  return `https://placehold.co/200x200/${bg}/FFF?text=${t}`
}

const getShotResolvedUrl = (shot: any, selectedState: any, index: number) => {
  const selected = selectedState?.shots?.[String(index)]
  const selectedUrl = String(selected?.selected_resolved_url || selected?.selected_image_url || '').trim()
  if (selectedUrl) return selectedUrl
  const shotUrl = String(shot?.resolved_url || shot?.image_url || '').trim()
  return shotUrl
}

const updateStoryboardGeneratedState = (planningDoc: any, selectedState: any) => {
  const plan = planningDoc?.策划文档 || {}
  const shotList = Array.isArray(plan?.分镜列表) ? plan.分镜列表 : []
  storyboardGenerated.value = shotList.some((shot: any, index: number) => !!getShotResolvedUrl(shot, selectedState, index))
}

const applyPlanningDoc = (doc: ScriptPlanningDocument) => {
  if (!doc || typeof doc !== 'object') return
  if (typeof doc.项目名称 === 'string' && doc.项目名称.trim()) {
    scriptPlanningStore.projectName = doc.项目名称.trim()
  }
  const plan = doc.策划文档 || {}
  const newRoles: any[] = []
  const roleList = Array.isArray(plan.角色列表) ? plan.角色列表 : []
  for (let i = 0; i < roleList.length; i++) {
    const item = roleList[i] || {}
    const keys = Object.keys(item)
    const nameKey = keys.find(k => k.endsWith('名称'))
    const voiceKey = keys.find(k => k.endsWith('配音'))
    const promptKey = keys.find(k => k.endsWith('提示词'))
    const name = nameKey ? String(item[nameKey] || '') : ''
    const voice = voiceKey ? String(item[voiceKey] || '') : ''
    const prompt = promptKey ? String(item[promptKey] || '') : ''
    const existing = imageState.value[`role:${i + 1}`]
    newRoles.push({
      id: i + 1,
      name,
      avatar: existing?.url || buildPlaceholderImg(name, i % 2 === 0 ? '3b82f6' : '8b5cf6'),
      prompt,
      voice: voice || null,
      imageStatus: existing?.status || 'pending'
    })
  }
  roles.value = newRoles

  const newScenes: any[] = []
  const sceneList = Array.isArray(plan.场景列表) ? plan.场景列表 : []
  for (let i = 0; i < sceneList.length; i++) {
    const item = sceneList[i] || {}
    const keys = Object.keys(item)
    const nameKey = keys.find(k => k.endsWith('名称'))
    const promptKey = keys.find(k => k.endsWith('提示词'))
    const name = nameKey ? String(item[nameKey] || '') : ''
    const prompt = promptKey ? String(item[promptKey] || '') : ''
    const existing = imageState.value[`scene:${i + 1}`]
    newScenes.push({
      id: i + 1,
      name,
      img: existing?.url || buildPlaceholderImg(name, i % 2 === 0 ? '334155' : '1e293b'),
      prompt,
      imageStatus: existing?.status || 'pending'
    })
  }
  scenes.value = newScenes

  const newShots: StoryboardShot[] = []
  const shotList = Array.isArray(plan.分镜列表) ? plan.分镜列表 : []
  for (let i = 0; i < shotList.length; i++) {
    const s = (shotList[i] || {}) as ScriptPlanningShot
    const id = i + 1
    const legacyRoles = Array.isArray((s as any).角色列表)
      ? (s as any).角色列表
      : (Array.isArray((s as any).分镜角色) ? (s as any).分镜角色 : [])
    const legacyScene = String((s as any).场景名称 || (s as any).分镜场景 || '').trim()
    const roleScene = Array.isArray(s.角色场景)
      ? s.角色场景.map((x: unknown) => String(x || '').trim()).filter((x: string) => !!x)
      : [...legacyRoles.map((x: unknown) => String(x || '').trim()).filter((x: string) => !!x), ...(legacyScene ? [legacyScene] : [])]
    newShots.push({
      id,
      content: String(s.画面描述 || ''),
      rewrittenPrompt: String((s as any).prompt || (s as any).画面提示词 || ''),
      narration: String(s.台词内容 || ''),
      voiceRole: String(s.配音角色 || ''),
      duration: '',
      roleScene
    })
  }
  storyboards.value = newShots

  if (typeof plan.旁白音色 === 'string' && plan.旁白音色.trim()) {
    const name = plan.旁白音色.trim()
    currentVoice.value = voices.value.find(v => v.name === name) || {
      id: `narration-${name}`,
      voiceType: '',
      name,
      avatar: '',
      gender: '',
      age: '',
      language: '',
      categories: [],
      tags: '',
      description: '',
      trialUrl: ''
    }
  }
}

const handleRatioCommand = (value: string) => {
  const matched = ratioOptions.find(item => item.value === value)
  if (matched) ratio.value = matched.value
}

const handleGenerateStoryboard = async () => {
  if (isGeneratingStoryboard.value || isPreprocessingStoryboard.value) return
  const projectId = String(scriptPlanningStore.projectId || '').trim()
  const versionId = String(scriptPlanningStore.versionId || '').trim()
  if (!projectId || !versionId) {
    ElMessage.warning('缺少项目版本信息，请返回首页重新进入')
    return
  }
  if (storyboardGenerated.value) {
    router.push({ path: '/editor', query: { autoGenerate: '0', ratio: ratio.value } })
    return
  }
  isPreprocessingStoryboard.value = true
  try {
    await axios.post(
      `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/storyboard/preprocess`,
      {},
      { timeout: 60 * 1000 }
    )
    await loadVersionAndMaybePoll(versionId).catch(() => {})
    ElMessage.success('分镜预处理完成，正在进入编辑页')
    router.push({ path: '/editor', query: { autoGenerate: '1', ratio: ratio.value } })
  } catch (error: any) {
    const message = String(error?.response?.data?.error || error?.message || '分镜预处理失败')
    ElMessage.error(message)
  } finally {
    isPreprocessingStoryboard.value = false
  }
}

const openEdit = (item: any, type: 'role' | 'scene' | 'shot') => {
  editingItem.value = { ...item }
  editType.value = type
  editDialogVisible.value = true
  
  if (type === 'role' || type === 'scene') {
    basePrompt.value = String(item?.prompt || '')
    galleryStartIndex.value = 0
    const name = String(item?.name || '').trim()
    const bucket = type === 'role' ? projectMedia.value.roles : projectMedia.value.scenes
    const list = Array.isArray(bucket?.[name]) ? bucket[name] : []
    editingItem.value.history = list.map((x: any) => ({
      id: String(x.id),
      url: String(x.resolved_url || x.image_url || ''),
      prompt: String(x.prompt || '')
    }))
  }
}

const saveEdit = async () => {
  let list: any
  if (editType.value === 'role') list = roles
  else if (editType.value === 'scene') list = scenes
  else list = storyboards
  
  if (editingItem.value.id) {
    const index = list.value.findIndex((i: any) => i.id === editingItem.value.id)
    if (index !== -1) list.value[index] = { ...editingItem.value }
  } else {
    const newId = Math.max(0, ...list.value.map((i: any) => i.id || 0)) + 1
    list.value.push({ ...editingItem.value, id: newId })
  }
  editDialogVisible.value = false
}

watch(
  () => scriptPlanningStore.planningDoc,
  (doc) => {
    if (doc) applyPlanningDoc(doc)
  }
)

watch(
  () => voiceSelectorVisible.value,
  (visible) => {
    if (visible) return
    stopSpeakerPreview()
    stopVoicePreview()
    targetRole.value = null
  }
)

onMounted(async () => {
  if (!scriptPlanningStore.projectId) return
  await fetchProjectMeta().catch(() => {})
  if (scriptPlanningStore.versionId) {
    await loadVersionAndMaybePoll(scriptPlanningStore.versionId).catch(() => {})
  }
})

onBeforeUnmount(() => {
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = null
  stopSpeakerPreview()
  stopVoicePreview()
})
</script>

<style scoped lang="scss">
:deep(.edit-dialog) {
  background-color: #18181b;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 12px;
  
  .el-dialog__header {
    margin-right: 0;
    padding: 20px 24px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.05);
    
    .el-dialog__title { color: #f1f5f9; }
  }
  
  .el-dialog__body { padding: 24px; }
  
  .el-dialog__footer {
    padding: 16px 24px;
    border-top: 1px solid rgba(255, 255, 255, 0.05);
  }

  .el-form-item__label { color: #94a3b8; }
  
  .upload-area {
    width: 100%;
    border: 1px dashed rgba(255, 255, 255, 0.2);
    border-radius: 8px;
    padding: 16px;
    text-align: center;
    
    .preview-img {
      width: 100%;
      height: 200px;
      border-radius: 4px;
      margin-bottom: 12px;
    }
  }
}

/* Edit Subject Dialog Styles */
:deep(.edit-subject-dialog) {
  .subject-left-col {
    width: 300px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  
  .history-gallery {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 60px;
    
    .gallery-nav {
      flex-shrink: 0;
      width: 20px;
      height: 60px;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      color: #94a3b8;
      transition: all 0.2s;
      
      &:hover:not(.disabled) {
        color: #fff;
        background-color: rgba(255, 255, 255, 0.05);
        border-radius: 4px;
      }
      
      &.disabled {
        opacity: 0.3;
        cursor: not-allowed;
      }
    }
    
    .gallery-strip {
      flex: 1;
      display: flex;
      gap: 6px;
      overflow: hidden;
      justify-content: center; /* Center items if fewer than capacity */
    }
    
    .gallery-item {
      flex-shrink: 0;
      width: 44px; /* (300 - 20*2 - 8*2 - 6*4) / 5 ≈ 44 */
      height: 44px;
      border-radius: 4px;
      overflow: hidden;
      cursor: pointer;
      border: 2px solid transparent;
      transition: all 0.2s;
      
      .el-image {
        width: 100%;
        height: 100%;
        display: block;
      }
      
      &:hover {
        border-color: rgba(139, 92, 246, 0.5);
      }
      
      &.active {
        border-color: #8b5cf6;
      }
    }
  }
}

/* History Popover */
.history-list {
  /* Removed and moved to global scope */
}

:deep(.voice-selector-dialog) {
  /* Removed and moved to global scope */
}

.script-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  background-color: #09090b;

  .panel-header {
    padding: 20px 24px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    display: flex;
    justify-content: space-between;
    align-items: center;

    .doc-info {
      display: flex;
      align-items: center;
      gap: 12px;

      .title {
        font-size: 18px;
        font-weight: 600;
        color: #fff;
        margin: 0;
      }

      .badge {
        font-size: 12px;
        padding: 2px 8px;
        border-radius: 4px;
        
        &.ai-gen {
          background-color: rgba(99, 102, 241, 0.1);
          color: #8b5cf6;
          border: 1px solid rgba(99, 102, 241, 0.2);
        }
        
        &.version {
          background-color: rgba(255, 255, 255, 0.1);
          color: rgba(255, 255, 255, 0.6);
        }
      }
    }
    // History Icon
    .history-icon {
      font-size: 20px;
      color: rgba(255, 255, 255, 0.6);
      cursor: pointer;
      transition: color 0.2s;
      
      &:hover {
        color: #fff;
      }
    }
  }

  .content-area {
    flex: 1;
    overflow-y: auto;
    padding: 24px;
    
    .script-doc-container {
      max-width: 800px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 40px;
      padding-bottom: 40px;
    }

    .section-group {
      .group-header {
        display: flex;
        align-items: center;
        gap: 10px;
        margin-bottom: 24px;
        padding-bottom: 12px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        
        .el-icon {
          font-size: 20px;
          color: #a78bfa;
        }
        
        h3 {
          font-size: 18px;
          color: #fff;
          margin: 0;
          font-weight: 600;
        }
      }

      .sub-section {
        margin-bottom: 24px;
        &:last-child { margin-bottom: 0; }
        
        .sub-title {
          font-size: 14px;
          color: rgba(255, 255, 255, 0.5);
          margin: 0 0 12px 0;
          font-weight: 500;
        }

        .text-content {
          font-size: 15px;
          line-height: 1.8;
          color: rgba(255, 255, 255, 0.9);
          margin: 0;
        }

        .text-ellipsis {
          display: -webkit-box;
          -webkit-line-clamp: 6;
          -webkit-box-orient: vertical;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: normal;
        }
      }
    }

    // Story Highlights (New Design)
    .highlight-container {
      background: rgba(30, 30, 35, 0.6);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 12px;
      padding: 24px;

      .highlight-list {
        display: flex;
        flex-direction: column;
        gap: 24px;

        .highlight-item {
          .item-header {
            display: flex;
            align-items: center;
            gap: 8px;
            margin-bottom: 8px;
            
            .icon { color: #fff; font-size: 16px; }
            .highlight-label { color: #a78bfa; font-weight: 600; font-size: 15px; }
            .item-title { color: #fff; font-weight: 600; font-size: 15px; }
          }
          
          .item-desc {
            color: rgba(255, 255, 255, 0.7);
            font-size: 14px;
            line-height: 1.6;
            margin: 0;
            padding-left: 24px; // Align with text start
          }
        }
      }
    }

    // Visual Style List
    .simple-list {
      list-style: none;
      padding: 0;
      margin: 0;
      display: flex;
      flex-direction: column;
      gap: 12px;

      li {
        display: flex;
        gap: 8px;
        font-size: 14px;
        line-height: 1.6;
        color: #fff;

        .label {
          font-weight: 600;
          white-space: nowrap;
          flex-shrink: 0;
        }
        
        .value {
          opacity: 0.9;
        }
      }
    }

    // Ordered Text List (Roles/Scenes)
    .text-list-ordered {
      list-style: decimal inside;
      padding: 0;
      margin: 0;
      display: flex;
      flex-direction: column;
      gap: 12px;
      color: rgba(255, 255, 255, 0.5); // For number color

      li {
        font-size: 14px;
        line-height: 1.6;
        
        .label {
          font-weight: 600;
          color: #a78bfa;
          margin-left: 4px;
        }

        .value {
          color: rgba(255, 255, 255, 0.9);
        }
      }
    }

    // Portrait Grid (4 columns)
    .card-grid-4 {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
      gap: 16px;
    }

    .portrait-card {
      background: rgba(255, 255, 255, 0.05);
      border-radius: 8px;
      overflow: hidden;
      transition: transform 0.2s;
      display: flex;
      flex-direction: column;

      &:hover {
        transform: translateY(-2px);
      }

      .image-wrapper {
        width: 100%;
        aspect-ratio: 3/4;
        position: relative;
        cursor: pointer;
        overflow: hidden;

        .el-image {
          width: 100%;
          height: 100%;
          display: block;
        }

        .image-status-badge {
          position: absolute;
          top: 10px;
          left: 10px;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 6px 10px;
          border-radius: 999px;
          background: rgba(0, 0, 0, 0.6);
          color: rgba(255, 255, 255, 0.95);
          font-size: 12px;
          z-index: 2;
          backdrop-filter: blur(6px);
        }

        .badge-spinner {
          width: 10px;
          height: 10px;
          border: 2px solid transparent;
          border-top-color: #fff;
          border-right-color: #fff;
          border-radius: 50%;
          animation: spin 1s linear infinite;
        }

        .prompt-overlay {
          position: absolute;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background: rgba(0, 0, 0, 0.85);
          padding: 16px;
          opacity: 0;
          transform: translateY(10px);
          transition: all 0.3s ease;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          z-index: 1;
          pointer-events: none;
          
          .overlay-title {
            color: #fff;
            font-size: 14px;
            margin: 0 0 8px 0;
            font-weight: 600;
          }

          .prompt-text {
            color: rgba(255, 255, 255, 0.8);
            font-size: 12px;
            line-height: 1.5;
            text-align: center;
            display: -webkit-box;
            -webkit-line-clamp: 6;
            -webkit-box-orient: vertical;
            overflow: hidden;
          }
        }

        .overlay-info {
          position: absolute;
          bottom: 0;
          left: 0;
          right: 0;
          padding: 12px;
          background: linear-gradient(to top, rgba(0,0,0,0.9), transparent);
          display: flex;
          justify-content: space-between;
          align-items: flex-end;
          z-index: 2;
          pointer-events: none;

          .name {
            color: #fff;
            font-size: 14px;
            font-weight: 500;
            text-shadow: 0 1px 2px rgba(0,0,0,0.5);
          }

          .edit-btn {
            pointer-events: auto;
            cursor: pointer;
            color: rgba(255,255,255,0.9);
            transition: all 0.2s;
            display: flex;
            align-items: center;
            
            .edit-text {
              font-size: 13px;
            }

            &:hover {
              color: #a78bfa;
            }
          }
        }

        &:hover .prompt-overlay {
          opacity: 1;
          transform: translateY(0);
        }
      }
      
      // Role Voice Footer
      .role-voice-footer {
        padding: 8px 10px;
        background: #1e1e20;
        display: flex;
        justify-content: space-between;
        align-items: center;
        border-top: 1px solid rgba(255,255,255,0.05);
        
        .voice-display {
          display: flex;
          align-items: center;
          gap: 4px;
          font-size: 12px;
          color: #94a3b8;
          
          .value {
            color: #e2e8f0;
            max-width: 60px;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
          }
          
          .play-icon {
            font-size: 14px;
            color: #fff;
            cursor: pointer;
            &.disabled {
              cursor: not-allowed;
              opacity: 0.7;
            }
            &:hover { color: #a78bfa; }
          }
        }
        
        .switch-action {
          cursor: pointer;
          color: rgba(255, 255, 255, 0.6);
          display: flex;
          align-items: center;
          transition: color 0.2s;
          
          .switch-icon {
            font-size: 14px;
          }
          
          &:hover {
            color: #fff;
          }
        }
      }
    }

    .voice-info-row {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 24px;
      background: rgba(255, 255, 255, 0.05);
      padding: 12px 16px;
      border-radius: 8px;

      .label {
        color: #94a3b8;
        font-size: 14px;
      }

      .voice-display {
        display: flex;
        align-items: center;
        gap: 8px;
        
        .value {
          color: #e2e8f0;
          font-size: 14px;
          font-weight: 500;
        }
        
        .play-icon {
          font-size: 16px;
          color: #fff;
          cursor: pointer;
          &.disabled {
            cursor: not-allowed;
            opacity: 0.7;
          }
          &:hover { color: #a78bfa; }
        }
      }

      .switch-action {
        margin-left: auto;
        display: flex;
        align-items: center;
        gap: 4px;
        cursor: pointer;
        color: rgba(255, 255, 255, 0.6);
        transition: color 0.2s;
        
        &:hover {
          color: #fff;
        }
        
        .switch-text {
          font-size: 13px;
        }
      }
    }

    .storyboard-list-new {
      display: flex;
      flex-direction: column;
      gap: 20px;
    }

    .shot-card-new {
      background: rgba(30, 30, 35, 0.4);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 8px;
      padding: 20px;
      position: relative;
      transition: all 0.2s;

      &:hover {
        background: rgba(40, 40, 45, 0.6);
        border-color: rgba(139, 92, 246, 0.3);
      }

      .shot-title {
        font-size: 16px;
        font-weight: 700;
        color: #fff;
        margin-bottom: 12px;
      }

      .shot-details-list {
        list-style: none;
        padding: 0;
        margin: 0;
        display: flex;
        flex-direction: column;
        gap: 8px;

        li {
          display: flex;
          align-items: flex-start;
          font-size: 14px;
          line-height: 1.6;

          .dot {
            color: rgba(255, 255, 255, 0.3);
            margin-right: 8px;
            transform: scale(0.8);
          }

          .key {
            color: #a78bfa;
            font-weight: 600;
            white-space: nowrap;
            margin-right: 8px;
            min-width: 60px;
          }

          .val {
            color: rgba(255, 255, 255, 0.85);
          }
        }
      }

      .shot-actions {
        position: absolute;
        top: 16px;
        right: 16px;
      }
    }
  }

  .bottom-bar {
    padding: 16px 24px;
    background-color: #18181b;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    display: flex;
    justify-content: space-between;
    align-items: center;

    .ratio-select {
      display: flex;
      align-items: center;
      gap: 12px;
      color: rgba(255, 255, 255, 0.6);
      font-size: 14px;

      .ratio-dropdown-trigger {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        min-width: 104px;
        padding: 6px 10px;
        border: 1px solid rgba(255, 255, 255, 0.2);
        border-radius: 8px;
        cursor: pointer;
        transition: border-color 0.2s ease, background-color 0.2s ease;

        &:hover {
          border-color: rgba(167, 139, 250, 0.75);
          background: rgba(167, 139, 250, 0.08);
        }

        .ratio-arrow {
          margin-left: auto;
          color: rgba(255, 255, 255, 0.7);
          font-size: 12px;
        }
      }

      .ratio-icon {
        --ratio-w: 9;
        --ratio-h: 16;
        display: inline-block;
        width: 18px;
        aspect-ratio: calc(var(--ratio-w) / var(--ratio-h));
        border: 1.5px solid rgba(255, 255, 255, 0.8);
        border-radius: 3px;
        background: linear-gradient(135deg, rgba(167, 139, 250, 0.38), rgba(59, 130, 246, 0.22));
        box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.15);
      }

      .ratio-text {
        color: #f1f5f9;
        line-height: 1;
      }

      :deep(.ratio-dropdown-menu) {
        min-width: 126px;
        background: #111827;
        border: 1px solid rgba(255, 255, 255, 0.08);
        padding: 4px;
      }

      :deep(.ratio-dropdown-menu .el-dropdown-menu__item) {
        display: flex;
        align-items: center;
        gap: 8px;
        border-radius: 6px;
        margin: 2px 0;
        color: #e2e8f0;
      }

      :deep(.ratio-dropdown-menu .el-dropdown-menu__item:hover) {
        background: rgba(167, 139, 250, 0.15);
      }

      :deep(.ratio-dropdown-menu .el-dropdown-menu__item.is-active) {
        background: rgba(167, 139, 250, 0.22);
      }
    }
  }
}

// Fade transition
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>

<style lang="scss">
/* Global Styles for Overlays (Dialogs, Popovers) */

/* History Popover */
.el-popover.history-popover {
  background: #18181b !important;
  border: 1px solid #3f3f46 !important;
  padding: 0 !important;
  color: #fff !important;
  max-height: min(80vh, calc(100vh - 120px));
  overflow: hidden;
  
  .el-popover__title {
    color: #fff;
  }
}

.history-list {
  padding: 12px;
  max-height: min(78vh, calc(100vh - 160px));
  overflow-y: auto;
  overscroll-behavior: contain;

  .popover-title {
    margin: 0 0 12px;
    font-size: 14px;
    color: #94a3b8;
    font-weight: 500;
  }
  
  .history-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 10px 8px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.05);
    cursor: pointer;
    border-radius: 4px;
    transition: background 0.2s;
    
    &:last-child { border-bottom: none; }
    
    .ver-info {
      display: flex;
      flex-direction: column;
      
      .ver-name { color: #e2e8f0; font-size: 14px; margin-bottom: 2px; }
      .ver-time { color: #64748b; font-size: 12px; }
    }
    
    .version-tag {
      font-size: 12px;
      color: #64748b;
      font-family: monospace;
    }
    
    &:hover {
      background: rgba(255, 255, 255, 0.05);
      .ver-name { color: #fff; }
    }
    
    &.active {
      background: rgba(139, 92, 246, 0.1);
      .ver-name { color: #a78bfa; }
      .version-tag { color: #a78bfa; }
    }
  }
}

/* Edit Subject Dialog */
.edit-subject-dialog {
  background-color: #18181b !important;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 12px;
  --el-dialog-bg-color: #18181b;
  padding: 0;

  .el-dialog__header {
    margin-right: 0;
    padding: 20px 24px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.05);
    .el-dialog__title { color: #f1f5f9; font-size: 16px; }
    .el-dialog__headerbtn .el-dialog__close { color: #94a3b8; &:hover { color: #fff; } }
  }

  .el-dialog__body {
    padding: 24px;
    color: #e2e8f0;
  }

  .edit-subject-body {
    display: flex;
    gap: 24px;
    height: 500px;

    .subject-preview {
      flex: 1;
      background: #09090b;
      border-radius: 8px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      border: 1px solid rgba(255, 255, 255, 0.05);

      .main-image {
        width: 100%;
        height: 100%;
        display: block;
      }
    }

    .subject-form {
      width: 320px;
      display: flex;
      flex-direction: column;

      .el-form-item {
        margin-bottom: 24px;
        
        &.prompt-item {
          flex: 1;
          display: flex;
          flex-direction: column;
          margin-bottom: 0;
          
          .el-form-item__content {
            flex: 1;
            
            .el-textarea {
              height: 100%;
              .el-textarea__inner {
                height: 100% !important;
              }
            }
          }
        }
      }

      .el-form-item__label {
        color: #94a3b8;
        padding-bottom: 8px;
        font-size: 14px;
      }

      .el-input__wrapper, .el-textarea__inner {
        background-color: rgba(255, 255, 255, 0.05);
        box-shadow: none;
        color: #fff;
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 6px;
        
        &:hover, &:focus {
          border-color: rgba(255, 255, 255, 0.2);
        }
      }

      .el-input.is-disabled .el-input__wrapper {
        background-color: rgba(255, 255, 255, 0.02);
        color: #64748b;
        box-shadow: none;
      }
    }
  }

  .el-dialog__footer {
    padding: 16px 24px;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    
    .cancel-btn {
      background: #27272a;
      border: 1px solid rgba(255, 255, 255, 0.1);
      color: #fff;
      &:hover { 
        background: #3f3f46; 
        border-color: rgba(255, 255, 255, 0.2);
      }
    }
    
    .confirm-btn {
      background: #fff;
      color: #000;
      border: none;
      font-weight: 500;
      &:hover { opacity: 0.9; }
    }
  }
}
</style>
