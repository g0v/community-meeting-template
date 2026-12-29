import type { Context } from 'hono'
import { getSignedCookie, setSignedCookie } from 'hono/cookie'
import type { App } from './env'
import { random } from './common'

export const cookie = { secure: true, httpOnly: true, path: '/', sameSite: 'Lax' as const }
export const hostKey = (code: string) => '__Host-community-meet-' + code
export const visitorKey = '__Host-community-meet-visitor'

export async function verifiedVisitor(c: Context<App>, issue = false) {
  const key = await c.env.DB.prepare(
    'SELECT secret FROM visitor_signing_key WHERE id=1'
  ).first<string>('secret')
  if (!key) throw new Error('Missing visitor signing key')
  const visitor = await getSignedCookie(c, key, visitorKey)
  if (visitor && /^[a-f0-9]{64}$/.test(visitor)) return visitor
  if (issue) await setSignedCookie(c, visitorKey, random(), key, { ...cookie, maxAge: 100 * 86400 })
}
