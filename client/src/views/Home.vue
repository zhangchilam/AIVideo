<template>
  <div class="home-container">
    <div class="center-content">
      <h1 class="title">
        <span class="gradient-text">有什么新的</span>
        <span class="gradient-text highlight">故事灵感？</span>
      </h1>
      
      <div class="input-wrapper" :class="{ focused: isInputFocused }">
        <el-input
          v-model="inspiration"
          type="textarea"
          :rows="6"
          placeholder="输入你的灵感，AI 会为你自动策划内容生成视频..."
          resize="none"
          class="custom-textarea"
          @focus="isInputFocused = true"
          @blur="isInputFocused = false"
        />
        
        <div class="input-actions">
          <div class="left-actions">
            <el-tooltip content="上传剧本" placement="top" :offset="12" effect="dark" :disabled="isScriptUploaded">
              <el-upload
                class="icon-upload"
                action="#"
                :auto-upload="false"
                :show-file-list="false"
                :accept="scriptFileAccept"
                :on-change="handleFileChange"
              >
                <div v-if="isScriptUploaded" class="capsule-tag">
                  <el-icon class="capsule-icon"><Document /></el-icon>
                  <span class="capsule-text">{{ uploadedFileName }}</span>
                  <el-icon class="close-icon" @click.stop="clearUpload"><Close /></el-icon>
                </div>
                <div v-else class="action-btn">
                  <el-icon><Paperclip /></el-icon>
                </div>
              </el-upload>
            </el-tooltip>

            <el-popover
              placement="top"
              :width="320"
              trigger="click"
              popper-class="custom-popper"
              :disabled="!authStore.isLoggedIn || !!inheritedProject"
            >
              <template #reference>
                <div class="popover-trigger-wrapper" @click="handleInheritEntryClick">
                  <div v-if="inheritedProject" class="capsule-tag">
                    <el-icon class="capsule-icon"><VideoPlay /></el-icon>
                    <span class="capsule-text">{{ inheritedProject.name }}</span>
                    <el-icon class="close-icon" @click.stop="clearInherit"><Close /></el-icon>
                  </div>
                  <el-tooltip v-else content="继承剧集" placement="top" :offset="12" effect="dark">
                    <div class="action-btn">
                      <el-icon><Box /></el-icon>
                    </div>
                  </el-tooltip>
                </div>
              </template>
              <!-- History Project List -->
              <div class="history-popover">
                <div class="popover-header">
                  <h3>选择历史项目，继承角色</h3>
                </div>
                <div class="project-list">
                    <div v-for="item in historyList" :key="item.id" class="project-item" @click="handleInherit(item)">
                      <div class="project-icon">
                        <el-icon><VideoPlay /></el-icon>
                      </div>
                      <div class="project-info">
                        <div class="project-name">{{ item.name }}</div>
                        <div class="project-date">2023-10-24</div>
                      </div>
                    </div>
                </div>
              </div>
            </el-popover>

            <el-popover placement="bottom" :width="640" trigger="click" popper-class="style-popper custom-popper" :disabled="!!currentStyle" @show="fetchStyles">
              <template #reference>
                <div class="popover-trigger-wrapper">
                  <div v-if="currentStyle" class="capsule-tag">
                    <el-avatar :size="20" :src="getStyleImg(currentStyle)" class="capsule-avatar">
                      <el-icon><Picture /></el-icon>
                    </el-avatar>
                    <span class="capsule-text">{{ getStyleLabel(currentStyle) }}</span>
                    <el-icon class="close-icon" @click.stop="clearStyle"><Close /></el-icon>
                  </div>
                  <el-tooltip v-else content="选择风格" placement="top" :offset="12" effect="dark">
                    <div class="action-btn">
                      <el-icon><Brush /></el-icon>
                    </div>
                  </el-tooltip>
                </div>
              </template>
              
              <div class="style-panel">
                <div class="popover-header">
                  <h3>选择视频风格</h3>
                </div>
                <div class="style-grid">
                  <div 
                    v-for="s in styles" 
                    :key="s.value" 
                    class="style-card"
                    :class="{ active: currentStyle === s.value }"
                    @click="currentStyle = s.value"
                  >
                    <div class="img-wrapper">
                      <el-image :src="s.img" fit="cover" class="style-img">
                        <template #error>
                            <div class="image-slot">
                              <el-icon><Picture /></el-icon>
                            </div>
                          </template>
                      </el-image>
                      <div class="check-mark" v-if="currentStyle === s.value">
                        <el-icon><Check /></el-icon>
                      </div>
                    </div>
                    <div class="style-name">{{ s.label }}</div>
                  </div>
                </div>
              </div>
            </el-popover>
          </div>

          <div class="right-actions">
            <el-tooltip content="开始创作" placement="top" :offset="12" effect="dark">
              <div 
                class="start-btn" 
                :class="{ disabled: !canStart }"
                @click="handleCreate"
              >
                <el-icon class="icon-arrow"><Top /></el-icon>
              </div>
            </el-tooltip>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useRouter } from 'vue-router'
import { Paperclip, Brush, Top, Picture, VideoPlay, Check, Document, Close, Box } from '@element-plus/icons-vue'
import { useCreationStore } from '../stores/creation'
import { useScriptPlanningStore } from '../stores/scriptPlanning'
import { useAuthStore } from '../stores/auth'
import axios from '../utils/request'

const router = useRouter()
const creationStore = useCreationStore()
const scriptPlanningStore = useScriptPlanningStore()
const authStore = useAuthStore()

const inspiration = ref('')
const currentStyle = ref<string | number>('')
const isInputFocused = ref(false)
const uploadedFile = ref<any>(null)
const uploadedFileName = ref('')
const inheritedProject = ref<any>(null)

// Mock Data
const historyList = ref([
  { id: 1, name: '赛博朋克侦探故事' },
  { id: 2, name: '校园青春短剧' },
  { id: 3, name: '古代修仙传' },
])

const styles = ref<any[]>([])
const styleLoaded = ref(false)
const styleLoading = ref(false)
const scriptFileAccept = '.pdf,.docx,.md,.txt'
const isScriptUploaded = computed(() => !!uploadedFile.value)

/**
 * 获取完整的图片访问 URL
 */
const getFullUrl = (url: string) => {
  if (!url) return '';
  if (url.startsWith('http')) return url;
  return `http://localhost:3001${url}`;
};

/**
 * 加载所有风格列表
 */
const fetchStyles = async () => {
  if (styleLoaded.value || styleLoading.value) return
  styleLoading.value = true
  try {
    const response = await axios.get('/api/styles');
    styles.value = response.data.map((s: any) => ({
      label: s.name,
      value: s.id,
      img: getFullUrl(s.preview_url)
    }));
    styleLoaded.value = true
  } catch (error) {
    styles.value = []
  } finally {
    styleLoading.value = false
  }
};

const canStart = computed(() => {
  return inspiration.value.trim().length > 0 || isScriptUploaded.value
})

const getStyleLabel = (value: string | number) => {
  return styles.value.find(s => s.value === value)?.label || ''
}

const getStyleImg = (value: string | number) => {
  return styles.value.find(s => s.value === value)?.img || ''
}

const handleFileChange = (uploadFile: any) => {
  uploadedFile.value = uploadFile?.raw || uploadFile || null
  uploadedFileName.value = uploadFile.name
  console.log('File uploaded:', uploadFile)
}

const clearUpload = () => {
  uploadedFile.value = null
  uploadedFileName.value = ''
}

const handleInherit = (item: any) => {
  inheritedProject.value = item
  console.log('Inherit from:', item)
}

const clearInherit = () => {
  inheritedProject.value = null
}

const clearStyle = () => {
  currentStyle.value = ''
}

const handleInheritEntryClick = () => {
  if (authStore.isLoggedIn) return
  authStore.openAuthDialog()
  router.push('/auth').catch(() => {})
}

const handleCreate = async () => {
  if (!canStart.value) return

  if (!authStore.isLoggedIn) {
    authStore.openAuthDialog()
    router.push('/auth').catch(() => {})
    return
  }
  
  creationStore.setCreationData({
    inspiration: inspiration.value,
    style: currentStyle.value,
    file: isScriptUploaded.value
      ? {
          name: uploadedFileName.value,
          type: String(uploadedFile.value?.type || ''),
          size: Number(uploadedFile.value?.size || 0),
          lastModified: Number(uploadedFile.value?.lastModified || 0),
          raw: uploadedFile.value
        }
      : null,
    project: inheritedProject.value
  })

  scriptPlanningStore.reset()
  try {
    localStorage.removeItem('scriptPlanningRunId')
  } catch {
  }

  try {
    let resp
    if (isScriptUploaded.value && uploadedFile.value instanceof File) {
      const formData = new FormData()
      formData.append('inspiration', inspiration.value)
      formData.append('fileName', uploadedFileName.value)
      formData.append('attachment', uploadedFile.value, uploadedFileName.value)
      resp = await axios.post('/api/projects', formData)
    } else {
      const attachment = isScriptUploaded.value
        ? {
            name: uploadedFileName.value,
            type: String(uploadedFile.value?.type || ''),
            size: Number(uploadedFile.value?.size || 0),
            lastModified: Number(uploadedFile.value?.lastModified || 0)
          }
        : null
      resp = await axios.post('/api/projects', {
        inspiration: inspiration.value,
        fileName: attachment?.name || '',
        attachment
      })
    }
    const projectId = String(resp?.data?.projectId || '')
    const versionId = String(resp?.data?.versionId || '')
    const versionNo = Number(resp?.data?.versionNo || 0)
    if (projectId) scriptPlanningStore.projectId = projectId
    if (versionId) scriptPlanningStore.versionId = versionId
    if (Number.isFinite(versionNo)) scriptPlanningStore.versionNo = versionNo
    scriptPlanningStore.projectStatus = String(resp?.data?.status || '') as any
    router.push({ path: '/script', query: { projectId } })
  } catch (e: any) {
    console.error('Create project failed:', e)
  }
}
</script>

<style scoped lang="scss">
.home-container {
  min-height: 100vh;
  position: relative;
  display: flex;
  justify-content: center;
  align-items: center;
  background-color: #09090b;
  background-image: 
    radial-gradient(circle at 50% 0%, rgba(139, 92, 246, 0.15) 0%, transparent 50%),
    radial-gradient(circle at 0% 50%, rgba(99, 102, 241, 0.05) 0%, transparent 40%);
  padding: 40px;
}

.center-content {
  width: 100%;
  max-width: 1400px; // Increased from 900px to allow fuller width
  padding: 0 40px;   // Add side padding to prevent touching edges on very large screens
  text-align: center;
  margin-top: -60px;

  .title {
    font-size: 2.5rem;
    font-weight: 600;
    margin-bottom: 48px;
    letter-spacing: -0.02em;
    
    .gradient-text {
      background: linear-gradient(to right, #e2e8f0, #cbd5e1);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      
      &.highlight {
        background: linear-gradient(135deg, #a78bfa 0%, #8b5cf6 100%);
        -webkit-background-clip: text;
        -webkit-text-fill-color: transparent;
      }
    }
  }
}

.input-wrapper {
  background-color: rgba(30, 30, 35, 0.6);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 24px;
  padding: 8px;
  position: relative;
  backdrop-filter: blur(24px);
  transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  box-shadow: 0 8px 32px -8px rgba(0, 0, 0, 0.3);

  &.focused {
    background-color: rgba(30, 30, 35, 0.8);
    border-color: rgba(139, 92, 246, 0.3);
    box-shadow: 0 12px 48px -12px rgba(139, 92, 246, 0.15);
  }

  :deep(.el-textarea__inner) {
    background: transparent !important;
    border: none !important;
    box-shadow: none !important;
    color: #f1f5f9;
    font-size: 18px;
    line-height: 1.6;
    padding: 24px 24px 70px 24px;
    font-family: inherit;
    
    &::placeholder {
      color: rgba(255, 255, 255, 0.25);
    }
    
    // Hide scrollbar but allow scroll
    &::-webkit-scrollbar {
      width: 0;
    }
  }

  .input-actions {
    position: absolute;
    bottom: 16px;
    left: 24px;
    right: 16px;
    display: flex;
    justify-content: space-between;
    align-items: center;

    .left-actions {
      display: flex;
      gap: 12px;
      
      .action-btn {
        height: 40px;
        padding: 0 12px;
        border-radius: 20px;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        color: rgba(255, 255, 255, 0.5);
        cursor: pointer;
        transition: all 0.2s ease;
        background-color: transparent;

        .el-icon {
          font-size: 20px;
        }

        .style-label {
          font-size: 13px;
          font-weight: 500;
        }

        &:hover {
          background-color: rgba(255, 255, 255, 0.08);
          color: #f1f5f9;
        }
        
        &.active {
          background-color: rgba(139, 92, 246, 0.15);
          color: #a78bfa;
        }
      }

      .capsule-tag {
        height: 36px;
        background-color: rgba(50, 50, 55, 0.9);
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 18px;
        display: flex;
        align-items: center;
        padding: 0 10px 0 12px;
        gap: 8px;
        cursor: default;
        transition: all 0.2s ease;
        color: #e2e8f0;

        &:hover {
          border-color: rgba(139, 92, 246, 0.4);
          background-color: rgba(60, 60, 65, 0.95);
        }

        .capsule-icon {
          font-size: 16px;
          color: #a78bfa;
        }

        .capsule-avatar {
          background: transparent;
          
          img {
            width: 100%;
            height: 100%;
            object-fit: cover;
          }
        }

        .capsule-text {
          font-size: 13px;
          font-weight: 500;
          max-width: 120px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .close-icon {
          font-size: 14px;
          color: rgba(255, 255, 255, 0.3);
          cursor: pointer;
          margin-left: 2px;
          padding: 2px;
          border-radius: 50%;
          transition: all 0.2s;

          &:hover {
            background-color: rgba(255, 255, 255, 0.1);
            color: #ef4444;
          }
        }
      }
    }

    .right-actions {
      .start-btn {
        width: 48px;
        height: 48px;
        background: linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%);
        border-radius: 50%;
        display: flex;
        justify-content: center;
        align-items: center;
        cursor: pointer;
        transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        color: #fff;
        box-shadow: 0 4px 12px rgba(99, 102, 241, 0.4);

        .icon-arrow {
          font-size: 24px;
          transition: transform 0.3s;
        }

        &:hover {
          transform: translateY(-2px) scale(1.05);
          box-shadow: 0 8px 24px rgba(99, 102, 241, 0.5);
          
          .icon-arrow {
            transform: translateY(-2px);
          }
        }

        &.disabled {
          background: rgba(255, 255, 255, 0.1);
          color: rgba(255, 255, 255, 0.2);
          cursor: not-allowed;
          box-shadow: none;
          transform: none;
          
          &:hover {
            transform: none;
          }
        }
      }
    }
  }
}

// Global Popover Styles
:global(.custom-popper) {
  padding: 0 !important;
  background-color: #18181b !important;
  border: 1px solid rgba(255, 255, 255, 0.1) !important;
  border-radius: 16px !important;
  box-shadow: 0 16px 48px -12px rgba(0, 0, 0, 0.5) !important;
  overflow: hidden;

  .el-popper__arrow::before {
    background-color: #18181b !important;
    border-color: rgba(255, 255, 255, 0.1) !important;
  }
}

.popover-header {
  padding: 16px 20px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  
  h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 500;
    color: rgba(255, 255, 255, 0.6);
  }
}

.style-panel {
  .style-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 16px;
    padding: 20px;
    max-height: 400px;
    overflow-y: auto;
    
    .style-card {
      cursor: pointer;
      group: true;

      .img-wrapper {
        position: relative;
        border-radius: 12px;
        overflow: hidden;
        aspect-ratio: 16/9;
        margin-bottom: 8px;
        border: 2px solid transparent;
        transition: all 0.2s;
        
        .style-img {
          width: 100%;
          height: 100%;
          display: block;
          background-color: #27272a;
          transition: transform 0.3s;
        }

        .check-mark {
          position: absolute;
          top: 8px;
          right: 8px;
          width: 20px;
          height: 20px;
          background-color: #8b5cf6;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          color: #fff;
          font-size: 12px;
          box-shadow: 0 2px 8px rgba(0,0,0,0.3);
        }
      }
      
      .style-name {
        text-align: center;
        font-size: 13px;
        color: rgba(255, 255, 255, 0.7);
        transition: color 0.2s;
      }

      &:hover {
        .img-wrapper {
          border-color: rgba(139, 92, 246, 0.5);
          .style-img {
            transform: scale(1.05);
          }
        }
        .style-name {
          color: #fff;
        }
      }

      &.active {
        .img-wrapper {
          border-color: #8b5cf6;
        }
        .style-name {
          color: #8b5cf6;
          font-weight: 500;
        }
      }
    }
  }
}

.history-popover {
  .project-list {
    padding: 8px;
    max-height: 300px;
    overflow-y: auto;

    .project-item {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 12px;
      border-radius: 8px;
      cursor: pointer;
      transition: all 0.2s;

      .project-icon {
        width: 36px;
        height: 36px;
        border-radius: 8px;
        background-color: rgba(255, 255, 255, 0.05);
        display: flex;
        align-items: center;
        justify-content: center;
        color: rgba(255, 255, 255, 0.4);
      }

      .project-info {
        flex: 1;
        .project-name {
          font-size: 14px;
          color: #f1f5f9;
          margin-bottom: 2px;
        }
        .project-date {
          font-size: 12px;
          color: rgba(255, 255, 255, 0.4);
        }
      }

      &:hover {
        background-color: rgba(255, 255, 255, 0.06);
        .project-icon {
          background-color: rgba(139, 92, 246, 0.1);
          color: #a78bfa;
        }
      }
    }
  }
}
</style>
