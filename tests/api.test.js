import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { getPlatformProxy } from 'wrangler'
import { readFile } from 'node:fs/promises'
import app from '../src/index'
import { create } from '../src/services/meeting'

const origin = 'https://meeting.example'
const pass = { limit: async () => ({ success: true }) }
const env = {
  APP_NAME: 'CommunityMeet',
  ROOM_TTL_HOURS: '24',
  PARTICIPANT_TOKEN_TTL_HOURS: '1',
  CLOUDFLARE_ACCOUNT_ID: 'account',
  CLOUDFLARE_API_TOKEN: 'secret',
  REALTIMEKIT_APP_ID: 'app',
  REALTIMEKIT_HOST_PRESET: 'manager',
  REALTIMEKIT_PARTICIPANT_PRESET: 'visitor',
  TURNSTILE_SITE_KEY: 'site',
  TURNSTILE_SECRET_KEY: 'challenge',
  LIMIT: pass,
  CREATE_LIMIT: pass,
}
let platform, remote
beforeAll(async () => {
  platform = await getPlatformProxy({ persist: false })
  env.DB = platform.env.DB
  const sql = await readFile('migrations/0001_initial.sql', 'utf8')
  for (const s of sql
    .split(';')
    .map(x => x.trim())
    .filter(Boolean))
    await env.DB.prepare(s).run()
}, 30000)
afterAll(async () => {
  await platform?.dispose()
})
afterEach(() => vi.unstubAllGlobals())
beforeEach(async () => {
  await env.DB.prepare('DELETE FROM rooms').run()
  remote = { status: 'ACTIVE', count: 2, calls: [], stuck: false }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, opts) => {
      if (String(url).startsWith('https://challenges.cloudflare.com/')) {
        const action = opts.body.get('response')
        return Response.json({ success: true, hostname: 'meeting.example', action })
      }
      const path = new URL(url).pathname.split('/meetings')[1]
      const body = opts.body && JSON.parse(opts.body)
      remote.calls.push({ path, body, method: opts.method })
      const ok = data => Response.json({ success: true, data })
      if (path === '') return ok({ id: 'meeting' })
      if (path === '/meeting') {
        if (opts.method === 'PATCH') remote.status = body.status
        return ok({ id: 'meeting', status: remote.status })
      }
      if (path === '/meeting/participants') return ok({ id: 'p', token: 'private' })
      if (path === '/meeting/participants/p/token') return ok({ token: 'renewed' })
      if (path === '/meeting/active-session') return ok({ live_participants: remote.count })
      if (path === '/meeting/active-session/kick-all') {
        if (!remote.stuck) remote.count = 0
        return ok({})
      }
      throw new Error('unexpected API path')
    })
  )
})

function request(path, body, cookie = '', from = origin, bindings = env) {
  return app.request(
    origin + path,
    {
      method: body ? 'POST' : 'GET',
      headers: { Origin: from, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    bindings
  )
}
const fields = { title: '<script>alert(1)</script>', name: '主持人', challenge: 'create' }
const visitor = { name: 'guest', challenge: 'join' }
const cookieOf = response => response.headers.get('set-cookie').split(';')[0]
async function setup() {
  const response = await request('/api/rooms', fields)
  expect(response.status).toBe(201)
  const host = cookieOf(response)
  const {
    data: { roomCode: code },
  } = await response.json()
  const page = await request('/room/' + code)
  return { host, code, page, guest: cookieOf(page), path: '/api/rooms/' + code }
}

it('stores only credential hash and renders escaped HTML', async () => {
  const { page, path, host } = await setup()
  const html = await page.text()
  expect(html).toContain('&lt;script&gt;')
  expect(html).not.toContain('secret')
  expect(html).not.toContain('id="end"')
  expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
  const row = await env.DB.prepare('SELECT * FROM rooms').first()
  expect(row.host_token_hash).not.toEqual(host.split('=')[1])
  const response = await request(path)
  const result = await response.json()
  expect(result.data.title).toBe(fields.title)
  expect(Object.keys(result.data).sort()).toEqual(['expiresAt', 'roomCode', 'title'])
})
it('uses host preset and caps token lifetime', async () => {
  const { path, host, guest } = await setup()
  const res = await request(path + '/join', visitor, host + '; ' + guest)
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(await res.json()).toEqual({ success: true, data: { token: 'private' } })
  const call = remote.calls.at(-1)
  expect(call.body.preset_name).toBe('manager')
  expect(Date.parse(call.body.token.expires_on)).toBeLessThanOrEqual(Date.now() + 3600000)
})
it('ignores role injection, deduplicates joins and refreshes without persisting tokens', async () => {
  const { path, guest } = await setup()
  const join = () => request(path + '/join', { ...visitor, role: 'host', preset_name: 'manager', isHost: true }, guest)
  expect((await join()).status).toBe(200)
  expect(remote.calls.at(-1).body.preset_name).toBe('visitor')
  expect((await join()).status).toBe(409)
  await env.DB.prepare('UPDATE participants SET lease_until=0').run()
  expect(await (await join()).json()).toMatchObject({ data: { token: 'renewed' } })
  expect(remote.calls.filter(c => c.path.endsWith('/participants'))).toHaveLength(1)
  expect(JSON.stringify(await env.DB.prepare('SELECT * FROM participants').all())).not.toContain('private')
})
it('requires verified host and confirms remote state before closing', async () => {
  const { host, path, guest } = await setup()
  expect((await request(path + '/end', {}, guest)).status).toBe(401)
  expect((await request(path + '/end', {}, host + 'bad')).status).toBe(403)
  remote.stuck = true
  expect((await request(path + '/end', {}, host)).status).toBe(503)
  expect((await request(path + '/join', visitor, guest)).status).toBe(409)
  remote.stuck = false
  expect((await request(path + '/end', {}, host)).status).toBe(200)
  expect(remote.count).toBe(0)
  expect(remote.status).toBe('INACTIVE')
  expect((await request(path + '/join', visitor, guest)).status).toBe(410)
})
it('rejects expired rooms without contacting RealtimeKit', async () => {
  const { path, guest } = await setup()
  await env.DB.prepare('UPDATE rooms SET expires_at=0').run()
  expect((await request(path + '/join', visitor, guest)).status).toBe(410)
  expect(remote.calls).toHaveLength(1)
})
it('compensates failed database writes', async () => {
  await expect(
    create(
      {
        ...env,
        DB: {
          prepare() {
            throw new Error('D1')
          },
        },
      },
      'test'
    )
  ).rejects.toThrow('D1')
  expect(remote.status).toBe('INACTIVE')
})
it('rejects missing rooms and returns structured errors', async () => {
  const res = await request('/api/rooms/' + 'a'.repeat(20))
  expect(res.status).toBe(404)
  expect(await res.json()).toEqual({ success: false, error: { code: 'NOT_FOUND', message: expect.any(String) } })
})
it('blocks CSRF, invalid challenge, oversized requests and throttled creates', async () => {
  expect((await request('/api/rooms', fields, '', 'https://other.example')).status).toBe(403)
  expect((await request('/api/rooms', { ...fields, challenge: 'join' })).status).toBe(403)
  expect((await request('/api/rooms', { ...fields, name: 'x'.repeat(8200) })).status).toBe(400)
  const denied = { ...env, CREATE_LIMIT: { limit: async () => ({ success: false }) } }
  expect((await request('/api/rooms', fields, '', origin, denied)).status).toBe(429)
  expect(remote.calls).toHaveLength(0)
})
