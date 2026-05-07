const TOKEN_KEY = 'auth_token';
const USER_KEY = 'auth_user';

export type StoredUser = {
  id: number;
  username: string;
};

export function getStoredToken() {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    return token && token.trim() ? token : null;
  } catch {
    return null;
  }
}

export function setStoredToken(token: string) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
  }
}

export function clearStoredToken() {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
  }
}

export function getStoredUser(): StoredUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const id = Number((parsed as any).id);
    const username = String((parsed as any).username || '');
    if (!Number.isFinite(id) || id <= 0 || !username) return null;
    return { id, username };
  } catch {
    return null;
  }
}

export function setStoredUser(user: StoredUser) {
  try {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
  }
}

export function clearStoredUser() {
  try {
    localStorage.removeItem(USER_KEY);
  } catch {
  }
}

