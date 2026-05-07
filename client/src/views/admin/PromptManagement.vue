<template>
  <div class="prompt-management">
    <div class="page-header">
      <h2>提示词管理</h2>
    </div>

    <div class="card" v-if="loaded">
      <div class="form-item">
        <label>用途</label>
        <input :value="usage" disabled />
      </div>
      <div class="form-item">
        <label>提示词</label>
        <textarea v-model="prompt" rows="14" placeholder="请输入提示词..."></textarea>
      </div>
      <div class="actions">
        <button class="save-btn" :disabled="saving" @click="handleSave">
          {{ saving ? '保存中...' : '保存' }}
        </button>
      </div>
    </div>

    <div class="card" v-else>
      <div class="loading">加载中...</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import axios from '../../utils/request'

const usage = ref('剧本策划')
const prompt = ref('')
const loaded = ref(false)
const saving = ref(false)

const fetchPrompt = async () => {
  loaded.value = false
  const res = await axios.get('/api/admin/prompts')
  const row = Array.isArray(res.data) ? res.data.find((x: any) => x?.usage === '剧本策划') : null
  if (row && typeof row.prompt === 'string') prompt.value = row.prompt
  loaded.value = true
}

const handleSave = async () => {
  if (saving.value) return
  saving.value = true
  try {
    await axios.put('/api/admin/prompts/script-planning', { prompt: prompt.value })
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  fetchPrompt().catch(() => {
    loaded.value = true
  })
})
</script>

<style scoped lang="scss">
.prompt-management {
  .page-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 16px;
    h2 {
      margin: 0;
      font-size: 20px;
      font-weight: 600;
    }
  }

  .card {
    background: #fff;
    border-radius: 10px;
    padding: 16px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
  }

  .form-item {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-bottom: 14px;

    label {
      font-size: 14px;
      color: #333;
      font-weight: 500;
    }

    input,
    textarea {
      width: 100%;
      border: 1px solid #dcdfe6;
      border-radius: 8px;
      padding: 10px 12px;
      font-size: 14px;
      outline: none;
    }

    textarea {
      resize: vertical;
      min-height: 240px;
    }

    input:disabled {
      background: #f5f7fa;
      color: #606266;
    }
  }

  .actions {
    display: flex;
    justify-content: flex-end;
  }

  .save-btn {
    border: none;
    background: #1890ff;
    color: #fff;
    padding: 10px 16px;
    border-radius: 8px;
    cursor: pointer;
    font-weight: 500;

    &:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }
  }

  .loading {
    color: #666;
    padding: 16px 0;
  }
}
</style>

