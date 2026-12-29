import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { getPlatformProxy } from 'wrangler'
import { readdir, readFile } from 'node:fs/promises'
import app, { MeetingDeadline } from '../src/index'
import { create } from '../src/services/meeting'
import { visitorKey } from '../src/cookies'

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
let platform, remote, deadline, alarm, alarmStorage
beforeAll(async () => {
  platform = await getPlatformProxy({ persist: false })
  env.DB = platform.env.DB
  for (const file of (await readdir('migrations')).filter(name => name.endsWith('.sql')).sort()) {
    const sql = await readFile('migrations/' + file, 'utf8')
    for (const s of sql
      .split(';')
      .map(x => x.trim())
      .filter(Boolean)) {
      await env.DB.prepare(s).run()
    }
  }
}, 30000)
afterAll(async () => {
  await platform?.dispose()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
beforeEach(async () => {
  await env.DB.prepare('DELETE FROM rooms').run()
  remote = { status: 'ACTIVE', count: 2, calls: [], stuck: false }
  let code
  alarmStorage = {
    put: async (_key, value) => {
      code = value
    },
    get: async () => code,
    delete: async () => {
      code = undefined
    },
    setAlarm: async timestamp => {
      alarm = timestamp
    },
  }
  alarm = undefined
  deadline = new MeetingDeadline({ storage: alarmStorage }, env)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, opts) => {
      if (String(url).startsWith('https://challenges.cloudflare.com/')) {
        const action = opts.body.get('response')
        return Response.json({
          success: true,
          hostname: 'meeting.example',
          action,
        })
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
      if (path === '/meeting/participants') {
        if (remote.failAdd) {
          return Response.json({ success: false }, { status: 503 })
        }
        const participant = remote.calls.filter(call => call.path === path).length
        return ok({
          id: participant === 1 ? 'p' : 'p' + participant,
          token: 'private',
        })
      }
      if (path === '/meeting/participants/p/token') {
        return ok({ token: 'renewed' })
      }
      if (path.startsWith('/meeting/participants/') && opts.method === 'DELETE') {
        return remote.failRemove ? Response.json({ success: false }, { status: 503 }) : ok({})
      }
      if (path === '/meeting/active-session') {
        return ok({ live_participants: remote.count })
      }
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
      headers: {
        Origin: from,
        Cookie: cookie,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    },
    bindings
  )
}
const fields = {
  title: '<script>alert(1)</script>',
  name: '主持人',
  challenge: 'create',
}
const visitor = { name: 'guest', challenge: 'join' }
const cookieOf = response => response.headers.get('set-cookie').split(';')[0]
async function setup(bindings = env) {
  const response = await request('/api/rooms', fields, '', origin, bindings)
  expect(response.status).toBe(201)
  const host = cookieOf(response)
  const {
    data: { roomCode: code },
  } = await response.json()
  const page = await request('/room/' + code)
  return {
    host,
    code,
    page,
    guest: cookieOf(page),
    path: '/api/rooms/' + code,
  }
}

function limits(minutes = '5', participants = '6') {
  return {
    ...env,
    MEETING_MAX_MINUTES: minutes,
    MEETING_MAX_PARTICIPANTS: participants,
    MEETING_DEADLINE: {
      idFromName: name => name,
      get: () => ({
        fetch: (url, init) => deadline.fetch(new Request(url, init)),
      }),
    },
  }
}
const guestCookie = () =>
  visitorKey +
  '=' +
  Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join(
    ''
  )

it('uses a single five-minute deadline for all joins and clears active callers when it expires', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const bindings = limits()
  const { path, guest } = await setup(bindings)
  expect(alarm).toBeUndefined()
  vi.setSystemTime(Date.now() + 10000)
  const expiresAt = Date.now() + 300000

  expect((await request(path + '/join', visitor, guest, origin, bindings)).status).toBe(200)
  expect(alarm).toBe(expiresAt)
  expect(remote.calls.at(-1).body.token.expires_on).toBe(new Date(expiresAt).toISOString())
  vi.setSystemTime(Date.now() + 120000)
  expect((await request(path + '/join', visitor, guest, origin, bindings)).status).toBe(200)
  expect(alarm).toBe(expiresAt)
  expect(remote.calls.at(-1).body.token.expires_on).toBe(new Date(expiresAt).toISOString())

  vi.setSystemTime(expiresAt)
  expect((await request(path + '/join', visitor, guest, origin, bindings)).status).toBe(410)
  remote.stuck = true
  await expect(deadline.alarm()).rejects.toMatchObject({ code: 'STILL_LIVE' })
  remote.stuck = false
  await deadline.alarm()
  expect(remote.status).toBe('INACTIVE')
  expect(remote.count).toBe(0)
  expect(await (await request(path)).json()).toMatchObject({
    error: { code: 'ENDED' },
  })
})

it('issues only six parallel admissions and reuses a seat only after its token is invalidated', async () => {
  const bindings = limits('0')
  const { path, host, guest } = await setup(bindings)
  const join = cookie => request(path + '/join', visitor, cookie, origin, bindings)
  const first = await join(host + '; ' + guest)
  const {
    data: { seat },
  } = await first.json()
  expect(first.status).toBe(200)
  expect(remote.calls.at(-1).body.preset_name).toBe('manager')
  const attempts = await Promise.all(Array.from({ length: 7 }, () => join(guestCookie())))
  expect(attempts.filter(response => response.status === 200)).toHaveLength(5)
  for (const response of attempts.filter(response => response.status !== 200)) {
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      error: { code: 'ROOM_FULL' },
    })
  }
  const leave = cookie => request(path + '/leave', { seat }, cookie, origin, bindings)
  await leave(guestCookie())
  expect((await join(guestCookie())).status).toBe(409)
  remote.failRemove = true
  expect((await leave(guest)).status).toBe(503)
  expect((await join(guestCookie())).status).toBe(409)
  remote.failRemove = false
  expect((await leave(guest)).status).toBe(200)
  expect((await join(guestCookie())).status).toBe(200)
})

it('allows a retry when upstream failed before issuing the limited token', async () => {
  const bindings = limits('0', '1')
  const { path, guest } = await setup(bindings)
  const join = () => request(path + '/join', visitor, guest, origin, bindings)
  remote.failAdd = true
  expect((await join()).status).toBe(503)
  remote.failAdd = false
  expect((await join()).status).toBe(200)
})

it('does not schedule a deadline or cap admissions when both limits are disabled', async () => {
  const bindings = limits('0', '0')
  const { path, guest } = await setup(bindings)
  const join = (cookie, name) =>
    request(path + '/join', { ...visitor, name }, cookie, origin, bindings)
  for (let n = 0; n < 7; n++) {
    const response = await join(guest, '訪客 ' + n)
    expect(response.status).toBe(200)
  }
  expect(alarm).toBeUndefined()
  expect(Date.parse(remote.calls.at(-1).body.token.expires_on)).toBeGreaterThan(Date.now() + 300000)
})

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
  expect(await res.json()).toEqual({
    success: true,
    data: { token: 'private' },
  })
  const call = remote.calls.at(-1)
  expect(call.body.preset_name).toBe('manager')
  expect(Date.parse(call.body.token.expires_on)).toBeLessThanOrEqual(Date.now() + 3600000)
})
it('ignores role injection, deduplicates joins and refreshes without persisting tokens', async () => {
  const { path, guest } = await setup()
  const join = () =>
    request(
      path + '/join',
      {
        ...visitor,
        role: 'host',
        preset_name: 'manager',
        isHost: true,
      },
      guest
    )
  expect((await join()).status).toBe(200)
  expect(remote.calls.at(-1).body.preset_name).toBe('visitor')
  expect((await join()).status).toBe(409)
  await env.DB.prepare('UPDATE participants SET lease_until=0').run()
  expect(await (await join()).json()).toMatchObject({
    data: { token: 'renewed' },
  })
  expect(remote.calls.filter(c => c.path.endsWith('/participants'))).toHaveLength(1)
  expect(JSON.stringify(await env.DB.prepare('SELECT * FROM participants').all())).not.toContain(
    'private'
  )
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
  expect(await res.json()).toEqual({
    success: false,
    error: { code: 'NOT_FOUND', message: expect.any(String) },
  })
})
it('blocks CSRF, invalid challenge, oversized requests and throttled creates', async () => {
  expect((await request('/api/rooms', fields, '', 'https://other.example')).status).toBe(403)
  expect((await request('/api/rooms', { ...fields, challenge: 'join' })).status).toBe(403)
  expect((await request('/api/rooms', { ...fields, name: 'x'.repeat(8200) })).status).toBe(400)
  const denied = {
    ...env,
    CREATE_LIMIT: { limit: async () => ({ success: false }) },
  }
  expect((await request('/api/rooms', fields, '', origin, denied)).status).toBe(429)
  expect(remote.calls).toHaveLength(0)
})
