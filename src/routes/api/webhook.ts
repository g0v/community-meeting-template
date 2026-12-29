import type { Context } from 'hono'
import type { App } from '../../env'
import { Failure } from '../../common'
import { rawInput, parseInput } from '../../security'
import { Rooms, isOpen } from '../../services/rooms'
import { schedule } from '../../services/deadline'
import { expireRoom } from '../../services/cleanup'

let cached: { key: CryptoKey; until: number } | undefined

function decode(value: string) {
  return Uint8Array.from(atob(value), char => char.charCodeAt(0))
}

async function publicKey() {
  if (cached && cached.until > Date.now()) return cached.key
  const response = await fetch('https://api.realtime.cloudflare.com/.well-known/webhooks.json', {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) throw new Failure(503, 'WEBHOOK_KEY', '無法取得簽章公鑰。')
  const { data } = await response.json<{ data: { publicKey: string } }>()
  const pem = data.publicKey.replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g, '')
  const key = await crypto.subtle.importKey(
    'spki',
    decode(pem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  )
  cached = { key, until: Date.now() + 3600000 }
  return key
}

export async function realtimeWebhook(c: Context<App>) {
  const signature = c.req.header('rtk-signature')
  const denied = new Failure(403, 'SIGNATURE', '無效的事件簽章。')
  if (!signature || !/^[A-Za-z0-9+/]{128,1024}={0,2}$/.test(signature) || signature.length % 4) throw denied
  const bytes = await rawInput(c)
  if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', await publicKey(), decode(signature), bytes)))
    throw denied

  const event = parseInput(bytes)
  if (event.event !== 'meeting.started') return c.body(null, 204)
  const meeting = event.meeting as { id?: unknown; startedAt?: unknown } | undefined
  const start = typeof meeting?.startedAt === 'string' ? Date.parse(meeting.startedAt) : NaN
  if (typeof meeting?.id !== 'string' || !/^[\w-]{1,128}$/.test(meeting.id) ||
      !Number.isFinite(start) || start > Date.now() + 1000)
    throw new Failure(400, 'INVALID_EVENT', '無效的會議事件。')

  const room = await new Rooms(c.env.DB).start(meeting.id, start)
  if (room) {
    if (isOpen(room)) await schedule(c.env, room)
    else await expireRoom(c.env, room)
  }
  return c.body(null, 204)
}
