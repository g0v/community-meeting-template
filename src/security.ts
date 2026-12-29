import type { Context, MiddlewareHandler } from 'hono'
import type { App } from './env'
import { configError, Failure, field } from './common'

const csp = [
  "default-src 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "form-action 'self'",
  "script-src 'self' https://challenges.cloudflare.com",
  'frame-src https://challenges.cloudflare.com',
  "style-src 'self' 'unsafe-inline'",
  "worker-src 'self' blob:",
  "connect-src 'self' https://challenges.cloudflare.com https://*.realtime.cloudflare.com wss://*.realtime.cloudflare.com https://r2.cloudflarestorage.com https://*.r2.cloudflarestorage.com",
  "img-src 'self' data: blob: https://*.realtime.cloudflare.com https://*.r2.cloudflarestorage.com",
  "media-src 'self' blob: https://rtk-assets.realtime.cloudflare.com",
  "font-src 'self' data: https://rtk-assets.realtime.cloudflare.com",
].join('; ')

export const guard: MiddlewareHandler<App> = async (c, next) => {
  c.header('Cache-Control', 'no-store')
  c.header('Content-Security-Policy', csp)
  c.header('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self), speaker-selection=(self), fullscreen=(self), geolocation=()')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('X-Content-Type-Options', 'nosniff')
  if (c.req.method === 'POST' && c.req.path !== '/api/webhooks/realtimekit') {
    if (c.req.header('Origin') !== new URL(c.req.url).origin) throw new Failure(403, 'ORIGIN', '請從本站操作。')
    const limiter = c.req.path === '/api/rooms' ? c.env.CREATE_LIMIT : c.env.LIMIT
    const key = c.req.header('CF-Connecting-IP') || 'local'
    if (!(await limiter.limit({ key })).success) throw new Failure(429, 'RATE_LIMIT', '操作過於頻繁，請稍後再試。')
  }
  await next()
}

export async function rawInput(c: Context<App>) {
  const invalid = new Failure(400, 'INVALID_BODY', '請傳送 8 KB 以內的 JSON 物件。')
  if (c.req.header('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json' || Number(c.req.header('Content-Length')) > 8192) throw invalid
  const reader = c.req.raw.body?.getReader()
  if (!reader) throw invalid
  const buffer = new Uint8Array(8192)
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (size + value.length > buffer.length) {
        await reader.cancel()
        throw invalid
      }
      buffer.set(value, size)
      size += value.length
    }
    return buffer.subarray(0, size)
  } catch {
    throw invalid
  }
}

export function parseInput(bytes: Uint8Array): Record<string, unknown> {
  const invalid = new Failure(400, 'INVALID_BODY', '請傳送 JSON 物件。')
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false })
    const body = JSON.parse(decoder.decode(bytes))
    if (!body || Array.isArray(body) || typeof body !== 'object') throw invalid
    return body
  } catch {
    throw invalid
  }
}

export async function input(c: Context<App>) {
  return parseInput(await rawInput(c))
}

export async function challenge(c: Context<App>, proof: unknown, action: string) {
  const { TURNSTILE_SECRET_KEY: secret, TURNSTILE_SITE_KEY: site } = c.env
  const host = new URL(c.req.url).hostname
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(host)
  const test = secret === '1x0000000000000000000000000000000AA'
  if (!secret || !site || (!local && (test || /^[123]x0+/.test(site) || /^[123]x0+/.test(secret)))) throw configError()
  const response = field(proof, 2048)
  try {
    const result = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret, response }),
      signal: AbortSignal.timeout(6000),
    })
    if (!result.ok) throw configError()
    const data = await result.json<{ success: boolean; hostname: string; action: string }>()
    if (data.success === true && ((local && test) || (data.hostname === host && data.action === action))) return
  } catch {
    throw new Failure(503, 'CHALLENGE_DOWN', '驗證服務暫時無法使用。')
  }
  throw new Failure(403, 'CHALLENGE', '驗證失敗，請重新驗證。')
}
