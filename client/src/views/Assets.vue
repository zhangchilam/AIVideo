<template>
  <div class="assets-container">
    <div class="assets-header">
      <h1 class="title">我的资产</h1>
    </div>
    
    <div class="assets-grid">
      <div 
        v-for="asset in assets" 
        :key="asset.id" 
        class="asset-card"
        @click="navigateToScript(asset)"
      >
        <!-- Content Preview -->
        <div class="card-preview" :class="{ 'text-preview': asset.type === 'text', 'image-preview': asset.type === 'image' }">
          <template v-if="asset.type === 'text'">
            <div class="quote-mark">“</div>
            <p class="preview-text">{{ asset.content }}</p>
            <div class="quote-mark-end">”</div>
          </template>
          <template v-else>
            <div class="image-wrapper">
               <el-image :src="asset.coverUrl" fit="cover" class="preview-image" />
            </div>
          </template>
        </div>
        
        <!-- Card Footer -->
        <div class="card-footer">
          <div class="footer-left">
            <div class="icon-wrapper">
              <el-icon v-if="asset.type === 'text'"><Document /></el-icon>
              <el-icon v-else><VideoPlay /></el-icon>
            </div>
            <div class="asset-info">
              <div class="asset-title">{{ asset.title }}</div>
              <div class="asset-date">{{ asset.date }}</div>
            </div>
          </div>
          <div class="delete-btn" @click.stop="confirmDelete(asset)">
            <el-icon><Delete /></el-icon>
          </div>
        </div>
      </div>
    </div>

    <!-- Delete Confirmation Dialog -->
    <el-dialog
      v-model="deleteDialogVisible"
      title="确认删除该项目？"
      width="400px"
      class="delete-dialog"
      :show-close="true"
      align-center
    >
      <p class="dialog-content">删除之后将无法继续访问该项目，项目中生成的内容也会被全部删除，确定要删除吗？</p>
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="deleteDialogVisible = false" class="cancel-btn">取消</el-button>
          <el-button type="danger" @click="handleDelete" class="confirm-btn">确定</el-button>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { Document, VideoPlay, Delete } from '@element-plus/icons-vue'
import axios from '../utils/request'
import { useScriptPlanningStore } from '../stores/scriptPlanning'

const router = useRouter()
const scriptPlanningStore = useScriptPlanningStore()
const deleteDialogVisible = ref(false)
const currentAssetId = ref<string | number | null>(null)

const assets = ref<any[]>([])

const fetchProjects = async () => {
  const resp = await axios.get('/api/projects')
  const projects = Array.isArray(resp?.data?.projects) ? resp.data.projects : []
  assets.value = projects.map((p: any) => {
    const status = String(p.status || '')
    const title = String(p.title || '未命名项目')
    const date = p.updated_at ? new Date(String(p.updated_at)).toLocaleString() : ''
    const coverUrl = String(p.cover_image_url || '').trim()
    const requirement = String(p.requirement_excerpt || '').trim()
    const content =
      requirement ||
      (status === 'completed'
        ? '已生成，可进入查看与编辑。'
        : status === 'failed'
          ? '生成失败，可删除后重新创建。'
          : '生成中…可随时离开页面，稍后再回来查看。')
    return { id: String(p.id), type: coverUrl ? 'image' : 'text', title, content, date, coverUrl, status }
  })
}

onMounted(() => {
  fetchProjects().catch(() => {})
})

const navigateToScript = (asset: any) => {
  const projectId = String(asset?.id || '').trim()
  if (!projectId) return
  scriptPlanningStore.reset()
  scriptPlanningStore.projectId = projectId
  router.push({ path: '/script', query: { projectId } })
}

const confirmDelete = (asset: any) => {
  currentAssetId.value = asset.id
  deleteDialogVisible.value = true
}

const handleDelete = async () => {
  const id = String(currentAssetId.value || '').trim()
  if (!id) return
  try {
    await axios.delete(`/api/projects/${encodeURIComponent(id)}`)
    deleteDialogVisible.value = false
    currentAssetId.value = null
    await fetchProjects()
  } catch {
  }
}
</script>

<style scoped lang="scss">
.assets-container {
  min-height: 100vh;
  background-color: #09090b;
  padding: 40px 80px;
  color: #fff;
}

.assets-header {
  margin-bottom: 40px;
  
  .title {
    font-size: 24px;
    font-weight: 600;
    color: #f1f5f9;
  }
}

.assets-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 24px;
}

.asset-card {
  background-color: #18181b;
  border-radius: 16px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.08);
  cursor: pointer;
  transition: all 0.3s ease;
  display: flex;
  flex-direction: column;
  height: 400px;
  position: relative;

  &:hover {
    transform: translateY(-4px);
    border-color: rgba(139, 92, 246, 0.3);
    box-shadow: 0 10px 30px -10px rgba(0, 0, 0, 0.5);
    
    .delete-btn {
      opacity: 1;
    }
  }
}

.card-preview {
  flex: 1;
  padding: 24px;
  position: relative;
  overflow: hidden;
  
  &.text-preview {
    background-color: #18181b;
    display: flex;
    flex-direction: column;
    
    .quote-mark {
      font-size: 40px;
      line-height: 1;
      color: rgba(255, 255, 255, 0.2);
      font-family: serif;
      margin-bottom: 8px;
    }
    
    .quote-mark-end {
      font-size: 40px;
      line-height: 1;
      color: rgba(255, 255, 255, 0.2);
      font-family: serif;
      margin-top: auto;
      text-align: right;
    }
    
    .preview-text {
      font-size: 14px;
      line-height: 1.6;
      color: #94a3b8;
      display: -webkit-box;
      -webkit-line-clamp: 8;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
  }
  
  &.image-preview {
    padding: 0;
    
    .image-wrapper {
      width: 100%;
      height: 100%;
      overflow: hidden;
      
      .preview-image {
        width: 100%;
        height: 100%;
        transition: transform 0.5s ease;
      }
    }
    
    &:hover .preview-image {
      transform: scale(1.05);
    }
  }
}

.card-footer {
  padding: 16px 20px;
  background-color: #121214;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-top: 1px solid rgba(255, 255, 255, 0.05);
  
  .footer-left {
    display: flex;
    align-items: center;
    gap: 12px;
    flex: 1;
    min-width: 0;
    
    .icon-wrapper {
      width: 32px;
      height: 32px;
      border-radius: 8px;
      background-color: rgba(255, 255, 255, 0.1);
      display: flex;
      align-items: center;
      justify-content: center;
      color: #e2e8f0;
      flex-shrink: 0;
    }
    
    .asset-info {
      flex: 1;
      min-width: 0;
      
      .asset-title {
        font-size: 14px;
        font-weight: 500;
        color: #f1f5f9;
        margin-bottom: 4px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      
      .asset-date {
        font-size: 12px;
        color: #64748b;
      }
    }
  }
  
  .delete-btn {
    opacity: 0;
    color: #64748b;
    padding: 8px;
    border-radius: 6px;
    transition: all 0.2s;
    
    &:hover {
      background-color: rgba(239, 68, 68, 0.1);
      color: #ef4444;
    }
  }
}

/* Dialog Styles */
:deep(.delete-dialog) {
  background-color: #18181b;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 12px;
  
  .el-dialog__header {
    margin-right: 0;
    padding: 20px 24px;
    
    .el-dialog__title {
      color: #f1f5f9;
      font-size: 18px;
    }
    
    .el-dialog__close {
      color: #94a3b8;
      &:hover {
        color: #f1f5f9;
      }
    }
  }
  
  .el-dialog__body {
    padding: 0 24px 24px;
    color: #94a3b8;
    font-size: 14px;
    line-height: 1.6;
  }
  
  .el-dialog__footer {
    padding: 0 24px 24px;
    border-top: none;
    
    .dialog-footer {
      display: flex;
      justify-content: flex-end;
      gap: 12px;
      
      .cancel-btn {
        background-color: #27272a;
        border: none;
        color: #e2e8f0;
        &:hover {
          background-color: #3f3f46;
        }
      }
      
      .confirm-btn {
        background-color: #ef4444;
        border: none;
        &:hover {
          background-color: #dc2626;
        }
      }
    }
  }
}
</style>
