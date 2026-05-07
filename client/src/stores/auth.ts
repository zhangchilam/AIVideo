import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import axios from '../utils/request'
import {
  clearStoredToken,
  clearStoredUser,
  getStoredToken,
  getStoredUser,
  setStoredToken,
  setStoredUser,
  type StoredUser
} from '../utils/authStorage'

export const useAuthStore = defineStore('auth', () => {
  const token = ref(getStoredToken() || '')
  const user = ref<StoredUser | null>(getStoredUser())
  const authDialogVisible = ref(false)

  const isLoggedIn = computed(() => Boolean(token.value))

  const openAuthDialog = () => {
    authDialogVisible.value = true
  }

  const closeAuthDialog = () => {
    authDialogVisible.value = false
  }

  const setAuth = (payload: { token: string; user: StoredUser }) => {
    token.value = payload.token
    user.value = payload.user
    setStoredToken(payload.token)
    setStoredUser(payload.user)
  }

  const clearAuth = () => {
    token.value = ''
    user.value = null
    clearStoredToken()
    clearStoredUser()
  }

  const login = async (params: { username: string; password: string }) => {
    const response = await axios.post('/api/auth/login', params)
    setAuth(response.data)
    return response.data as { token: string; user: StoredUser }
  }

  const register = async (params: { username: string; password: string }) => {
    const response = await axios.post('/api/auth/register', params)
    setAuth(response.data)
    return response.data as { token: string; user: StoredUser }
  }

  const logout = () => {
    clearAuth()
  }

  return {
    token,
    user,
    isLoggedIn,
    authDialogVisible,
    openAuthDialog,
    closeAuthDialog,
    login,
    register,
    logout,
    clearAuth
  }
})

