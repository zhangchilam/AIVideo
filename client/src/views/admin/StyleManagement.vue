<template>
  <div class="style-management">
    <div class="page-header">
      <h2>风格管理</h2>
      <button class="add-btn" @click="openDialog()">新增风格</button>
    </div>

    <!-- 风格列表 -->
    <div class="table-container">
      <table>
        <thead>
          <tr>
            <th>ID</th>
            <th>预览图 (3:4)</th>
            <th>风格名称</th>
            <th>正向提示词</th>
            <th>负向提示词</th>
            <th>排序</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="style in styles" :key="style.id">
            <td>{{ style.id }}</td>
            <td>
              <img :src="getFullUrl(style.preview_url)" class="preview-img" alt="style preview" />
            </td>
            <td>{{ style.name }}</td>
            <td class="prompt-cell">{{ style.positive_prompt }}</td>
            <td class="prompt-cell">{{ style.negative_prompt }}</td>
            <td>{{ style.sort_order }}</td>
            <td>
              <button class="edit-link" @click="openDialog(style)">编辑</button>
              <button class="delete-link" @click="handleDelete(style.id)">删除</button>
            </td>
          </tr>
          <tr v-if="styles.length === 0">
            <td colspan="7" class="empty">暂无风格数据</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 新增/编辑弹窗 -->
    <div v-if="isDialogOpen" class="dialog-overlay">
      <div class="dialog">
        <h3>{{ isEditing ? '编辑风格' : '新增风格' }}</h3>
        <form @submit.prevent="handleSubmit">
          <div class="form-item">
            <label>风格名称</label>
            <input v-model="form.name" required placeholder="例如：现代都市" />
          </div>
          <div class="form-item">
            <label>预览图 (推荐比例 3:4)</label>
            <div class="upload-container">
              <input type="file" @change="handleFileUpload" accept="image/*" />
              <img v-if="form.preview_url" :src="getFullUrl(form.preview_url)" class="upload-preview" />
            </div>
          </div>
          <div class="form-item">
            <label>正向提示词</label>
            <textarea v-model="form.positive_prompt" rows="3"></textarea>
          </div>
          <div class="form-item">
            <label>负向提示词</label>
            <textarea v-model="form.negative_prompt" rows="2"></textarea>
          </div>
          <div class="form-item">
            <label>排序</label>
            <input type="number" v-model.number="form.sort_order" />
          </div>
          <div class="dialog-footer">
            <button type="button" @click="closeDialog()">取消</button>
            <button type="submit" class="submit-btn">保存</button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, reactive } from 'vue';
import axios from '../../utils/request';

/**
 * 风格管理页面组件
 * 支持风格数据的增删改查
 */

interface Style {
  id?: number;
  name: string;
  preview_url: string;
  positive_prompt: string;
  negative_prompt: string;
  sort_order: number;
}

const styles = ref<Style[]>([]);
const isDialogOpen = ref(false);
const isEditing = ref(false);
const form = reactive<Style>({
  name: '',
  preview_url: '',
  positive_prompt: '',
  negative_prompt: '',
  sort_order: 0
});

/**
 * 获取完整的图片访问 URL
 * @param {string} url - 相对路径
 * @returns {string} 完整 URL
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
  try {
    const response = await axios.get('/api/admin/styles');
    styles.value = response.data;
  } catch (error) {
    console.error('Fetch styles failed:', error);
  }
};

/**
 * 处理图片上传
 * @param {Event} event - input 变更事件
 */
const handleFileUpload = async (event: Event) => {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;

  const formData = new FormData();
  formData.append('file', file);

  try {
    const response = await axios.post('/api/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
    form.preview_url = response.data.url;
  } catch (error) {
    console.error('Upload failed:', error);
    alert('图片上传失败');
  }
};

/**
 * 打开新增/编辑弹窗
 * @param {Style} style - 若为编辑则传入当前风格数据
 */
const openDialog = (style?: Style) => {
  if (style) {
    isEditing.value = true;
    Object.assign(form, style);
  } else {
    isEditing.value = false;
    Object.assign(form, {
      name: '',
      preview_url: '',
      positive_prompt: '',
      negative_prompt: '',
      sort_order: 0
    });
    delete form.id;
  }
  isDialogOpen.value = true;
};

/**
 * 关闭弹窗
 */
const closeDialog = () => {
  isDialogOpen.value = false;
};

/**
 * 提交表单数据
 */
const handleSubmit = async () => {
  try {
    if (isEditing.value && form.id) {
      await axios.put(`/api/admin/styles/${form.id}`, form);
    } else {
      await axios.post('/api/admin/styles', form);
    }
    fetchStyles();
    closeDialog();
  } catch (error) {
    console.error('Submit failed:', error);
    alert('保存失败');
  }
};

/**
 * 删除风格项
 * @param {number} id - 风格 ID
 */
const handleDelete = async (id?: number) => {
  if (!id || !confirm('确定要删除这个风格吗？')) return;
  try {
    await axios.delete(`/api/admin/styles/${id}`);
    fetchStyles();
  } catch (error) {
    console.error('Delete failed:', error);
  }
};

onMounted(() => {
  fetchStyles();
});
</script>

<style scoped lang="scss">
.style-management {
  .page-header {
    margin-bottom: 24px;
    display: flex;
    justify-content: space-between;
    align-items: center;

    h2 { margin: 0; font-size: 24px; }
    .add-btn {
      padding: 8px 16px;
      background-color: #1890ff;
      color: white;
      border: none;
      border-radius: 4px;
      cursor: pointer;
      &:hover { background-color: #40a9ff; }
    }
  }

  .table-container {
    background-color: white;
    padding: 24px;
    border-radius: 8px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05);
    overflow-x: auto;

    table {
      width: 100%;
      border-collapse: collapse;

      th, td {
        padding: 12px 16px;
        text-align: left;
        border-bottom: 1px solid #f0f0f0;
      }

      th { background-color: #fafafa; font-weight: 600; color: #666; }

      .preview-img { width: 60px; height: 80px; object-fit: cover; border-radius: 4px; }

      .prompt-cell {
        max-width: 200px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        color: #888;
        font-size: 12px;
      }

      .edit-link { color: #1890ff; border: none; background: none; cursor: pointer; margin-right: 12px; }
      .delete-link { color: #ff4d4f; border: none; background: none; cursor: pointer; }

      .empty { text-align: center; padding: 48px; color: #999; }
    }
  }

  .dialog-overlay {
    position: fixed;
    top: 0; left: 0; right: 0; bottom: 0;
    background-color: rgba(0, 0, 0, 0.5);
    display: flex;
    justify-content: center;
    align-items: center;
    z-index: 1000;

    .dialog {
      background-color: white;
      padding: 32px;
      border-radius: 12px;
      width: 500px;
      max-width: 90%;

      h3 { margin-top: 0; margin-bottom: 24px; }

      .form-item {
        margin-bottom: 16px;
        label { display: block; margin-bottom: 8px; font-weight: 500; color: #333; }
        input, textarea {
          width: 100%;
          padding: 8px 12px;
          border: 1px solid #d9d9d9;
          border-radius: 4px;
          &:focus { border-color: #1890ff; outline: none; }
        }
      }

      .upload-container {
        display: flex;
        align-items: center;
        gap: 16px;
        .upload-preview { width: 60px; height: 80px; object-fit: cover; border-radius: 4px; border: 1px solid #eee; }
      }

      .dialog-footer {
        margin-top: 32px;
        display: flex;
        justify-content: flex-end;
        gap: 12px;
        button {
          padding: 8px 24px;
          border: 1px solid #d9d9d9;
          background: white;
          border-radius: 4px;
          cursor: pointer;
          &.submit-btn {
            background-color: #1890ff;
            color: white;
            border-color: #1890ff;
          }
        }
      }
    }
  }
}
</style>
