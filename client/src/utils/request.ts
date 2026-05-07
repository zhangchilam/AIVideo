import axios from 'axios'
import { AxiosHeaders } from 'axios'
import { clearStoredToken, clearStoredUser, getStoredToken } from './authStorage'
import { clearStoredAdminToken, clearStoredAdminUser, getStoredAdminToken } from './adminStorage'

const service = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '',
  timeout: 15000
})

// Request interceptor
service.interceptors.request.use(
  (config) => {
    const url = String(config.url || '')
    const isAdminApi = url.startsWith('/api/admin/') || url.startsWith('/api/upload')
    const token = isAdminApi ? getStoredAdminToken() : getStoredToken()
    if (token) {
      if (!config.headers) config.headers = new AxiosHeaders()
      if (config.headers instanceof AxiosHeaders) {
        config.headers.set('Authorization', `Bearer ${token}`)
      } else {
        ;(config.headers as any).Authorization = `Bearer ${token}`
      }
    }
    return config
  },
  (error) => {
    console.error('Request error:', error)
    return Promise.reject(error)
  }
)

// Response interceptor
service.interceptors.response.use(
  (response) => {
    return response
  },
  (error) => {
    const status = error?.response?.status
    const url = String(error?.config?.url || '')
    const isAuthCall =
      url.includes('/api/auth/login') ||
      url.includes('/api/auth/register') ||
      url.includes('/api/admin/auth/login')
    const isAdminApi = url.startsWith('/api/admin/') || url.startsWith('/api/upload')

    if (status === 401 && !isAuthCall) {
      if (isAdminApi) {
        clearStoredAdminToken()
        clearStoredAdminUser()
        if (window.location.pathname !== '/admin/login') {
          window.location.assign('/admin/login')
        }
      } else {
        clearStoredToken()
        clearStoredUser()
        if (window.location.pathname !== '/auth') {
          window.location.assign('/auth')
        }
      }
    }

    console.error('Response error:', error)
    return Promise.reject(error)
  }
)

export default service
