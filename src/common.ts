export class Failure extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 410 | 429 | 500 | 502 | 503,
    readonly code: string,
    message: string
  ) {
    super(message)
  }
}
export function random(bytes = 32) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), byte => byte.toString(16).padStart(2, '0')).join('')
}
export function roomCode() {
  return random(10)
}
export async function hash(input: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
}
export function field(value: unknown, max = 40) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value))
    throw new Failure(400, 'INVALID_INPUT', `請輸入 1 到 ${max} 個字元，且不可包含控制字元。`)
  return value.trim()
}
export function hours(value: string) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > 2400) throw configError()
  return n * 3600000
}
export const configError = () => new Failure(503, 'CONFIG', '會議服務尚未設定完成。')
