const ADMIN_TOKEN_KEY = 'admin_token'
const ADMIN_USER_KEY = 'admin_user'

export type StoredAdminUser = {
  id: number
  username: string
  role: 'admin'
}

export function getStoredAdminToken() {
  try {
    const token = localStorage.getItem(ADMIN_TOKEN_KEY)
    return token && token.trim() ? token : null
  } catch {
    return null
  }
}

export function setStoredAdminToken(token: string) {
  try {
    localStorage.setItem(ADMIN_TOKEN_KEY, token)
  } catch {
  }
}

export function clearStoredAdminToken() {
  try {
    localStorage.removeItem(ADMIN_TOKEN_KEY)
  } catch {
  }
}

export function getStoredAdminUser(): StoredAdminUser | null {
  try {
    const raw = localStorage.getItem(ADMIN_USER_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const id = Number((parsed as any).id)
    const username = String((parsed as any).username || '')
    const role = String((parsed as any).role || '')
    if (!Number.isFinite(id) || id <= 0 || !username || role !== 'admin') return null
    return { id, username, role: 'admin' }
  } catch {
    return null
  }
}

export function setStoredAdminUser(user: StoredAdminUser) {
  try {
    localStorage.setItem(ADMIN_USER_KEY, JSON.stringify(user))
  } catch {
  }
}

export function clearStoredAdminUser() {
  try {
    localStorage.removeItem(ADMIN_USER_KEY)
  } catch {
  }
}

