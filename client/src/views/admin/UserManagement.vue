<template>
  <div class="user-management">
    <div class="page-header">
      <h2>用户管理</h2>
    </div>
    <div class="table-container">
      <table>
        <thead>
          <tr>
            <th>ID</th>
            <th>用户名</th>
            <th>注册时间</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="user in users" :key="user.id">
            <td>{{ user.id }}</td>
            <td>{{ user.username }}</td>
            <td>{{ formatDate(user.created_at) }}</td>
          </tr>
          <tr v-if="users.length === 0">
            <td colspan="3" class="empty">暂无用户数据</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import axios from '../../utils/request';

/**
 * 用户管理页面组件
 * 展示系统用户的基础信息
 */

interface User {
  id: number;
  username: string;
  created_at: string;
}

const users = ref<User[]>([]);

/**
 * 获取所有用户列表
 * 从后端 API 加载数据
 */
const fetchUsers = async () => {
  try {
    const response = await axios.get('/api/admin/users');
    users.value = response.data;
  } catch (error) {
    console.error('Fetch users failed:', error);
  }
};

/**
 * 格式化日期字符串
 * @param {string} dateStr - 原始日期字符串
 * @returns {string} 格式化后的日期
 */
const formatDate = (dateStr: string) => {
  return new Date(dateStr).toLocaleString();
};

onMounted(() => {
  fetchUsers();
});
</script>

<style scoped lang="scss">
.user-management {
  .page-header {
    margin-bottom: 24px;
    display: flex;
    justify-content: space-between;
    align-items: center;

    h2 {
      margin: 0;
      font-size: 24px;
      color: #333;
    }
  }

  .table-container {
    background-color: white;
    padding: 24px;
    border-radius: 8px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05);

    table {
      width: 100%;
      border-collapse: collapse;

      th, td {
        padding: 12px 16px;
        text-align: left;
        border-bottom: 1px solid #f0f0f0;
      }

      th {
        background-color: #fafafa;
        font-weight: 600;
        color: #666;
      }

      tr:hover {
        background-color: #fafafa;
      }

      .empty {
        text-align: center;
        padding: 48px;
        color: #999;
      }
    }
  }
}
</style>
