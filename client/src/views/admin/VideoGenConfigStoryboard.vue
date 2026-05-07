<template>
  <div class="video-gen-config">
    <div class="page-header">
      <h2>视频配置</h2>
    </div>

    <div class="card" v-if="loaded">
      <div class="form-item">
        <label>用途</label>
        <input :value="purpose" disabled />
      </div>
      <div class="form-item">
        <label>seed（-1 表示随机）</label>
        <input v-model.number="seed" type="number" step="1" />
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
import { onMounted, ref } from 'vue'
import axios from '../../utils/request'

const purpose = ref('分镜视频生成')
const seed = ref(-1)
const loaded = ref(false)
const saving = ref(false)

const fetchConfig = async () => {
  loaded.value = false
  const res = await axios.get('/api/admin/video-generation-configs/storyboard')
  const data = res.data || {}
  purpose.value = String(data.purpose || '分镜视频生成')
  seed.value = Number.isFinite(Number(data.seed)) ? Math.trunc(Number(data.seed)) : -1
  loaded.value = true
}

const validate = () => {
  if (!Number.isFinite(seed.value)) return 'seed 必须为整数'
  if (!Number.isInteger(seed.value)) return 'seed 必须为整数'
  if (seed.value < -1) return 'seed 不能小于 -1'
  if (seed.value > 2147483647) return 'seed 超出允许范围'
  return null
}

const handleSave = async () => {
  if (saving.value) return
  const err = validate()
  if (err) return alert(err)
  saving.value = true
  try {
    await axios.put('/api/admin/video-generation-configs/storyboard', {
      seed: Math.trunc(seed.value)
    })
    await fetchConfig()
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  fetchConfig().catch(() => {
    loaded.value = true
  })
})
</script>

<style scoped lang="scss">
.video-gen-config {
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

    input {
      width: 100%;
      border: 1px solid #dcdfe6;
      border-radius: 8px;
      padding: 10px 12px;
      font-size: 14px;
      outline: none;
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
