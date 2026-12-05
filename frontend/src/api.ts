const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '')

export function apiUrl(path: string): string {
  const route = path.startsWith('/') ? path : `/${path}`
  return `${API_BASE_URL}${route}`
}
