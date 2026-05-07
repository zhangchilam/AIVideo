import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import axios from '../utils/request'
import {
  clearStoredAdminToken,
  clearStoredAdminUser,
  getStoredAdminToken,
  getStoredAdminUser,
  setStoredAdminToken,
  setStoredAdminUser,
  type StoredAdminUser
} from '../utils/adminStorage'

export const useAdminAuthStore = defineStore('adminAuth', () => {
  const token = ref(getStoredAdminToken() || '')
  const user = ref<StoredAdminUser | null>(getStoredAdminUser())

  const isLoggedIn = computed(() => Boolean(token.value))

  const setAuth = (payload: { token: string; user: StoredAdminUser }) => {
    token.value = payload.token
    user.value = payload.user
    setStoredAdminToken(payload.token)
    setStoredAdminUser(payload.user)
  }

  const clearAuth = () => {
    token.value = ''
    user.value = null
    clearStoredAdminToken()
    clearStoredAdminUser()
  }

  const login = async (params: { username: string; password: string }) => {
    const response = await axios.post('/api/admin/auth/login', params)
    setAuth(response.data)
    return response.data as { token: string; user: StoredAdminUser }
  }

  const logout = () => {
    clearAuth()
  }

  return {
    token,
    user,
    isLoggedIn,
    login,
    logout,
    clearAuth
  }
})

