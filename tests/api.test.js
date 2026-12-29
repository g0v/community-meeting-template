import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { getPlatformProxy } from 'wrangler'
import { applyMigration } from './migrations.mjs'
import app from '../src/index'
import { RoomDeadline } from '../src/services/deadline'
import { reconcile, backoff } from '../src/services/cleanup'
import { create } from '../src/services/meeting'

const origin = 'https://meeting.example'
const pass = { limit: async () => ({ success: true }) }
const env = {
  APP_NAME: 'CommunityMeet',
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
  await applyMigration(env.DB, '0001_initial')
  await env.DB.prepare(
    "INSERT INTO rooms VALUES ('old', '12345678901234567890', 'legacy','title','secret','open',?,0,?,NULL)"
  )
    .bind(Date.now(), Date.now() + 60000)
    .run()
  await env.DB.prepare("INSERT INTO participants VALUES ('old','hash','participant',0)").run()
  await applyMigration(env.DB, '0002_resource_limits')
  await applyMigration(env.DB, '0003_creation_deadline')
  expect(await env.DB.prepare('SELECT * FROM rooms').first()).toMatchObject({
    max_duration_seconds: 0,
    max_participant_identities: 0,
  })
  expect(
    await env.DB.prepare('SELECT participant_id FROM participants').first('participant_id')
  ).toBe('participant')
  expect(await env.DB.prepare('SELECT accepted FROM daily_rooms').first('accepted')).toBe(1)
  await expect(create({ ...env, GLOBAL_MAX_ACTIVE_ROOMS: '1' }, 'test')).rejects.toMatchObject({
    code: 'ACTIVE_ROOM_LIMIT_EXCEEDED',
  })
}, 30000)
afterAll(async () => {
  await platform?.dispose()
})
afterEach(() => vi.unstubAllGlobals())
beforeEach(async () => {
  await env.DB.prepare('DELETE FROM rooms').run()
  await env.DB.prepare('DELETE FROM daily_rooms').run()
  env.DEADLINES = deadline().bindings.DEADLINES
  remote = { status: 'ACTIVE', count: 2, calls: [], stuck: false }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, opts) => {
      if (String(url).startsWith('https://challenges.cloudflare.com/')) {
        const action = opts.body.get('response')
        return Response.json({ success: true, hostname: 'meeting.example', action })
      }
      const { pathname, searchParams } = new URL(url)
      const path = pathname.endsWith('/sessions') ? '/sessions' : pathname.split('/meetings')[1]
      const body = opts.body && JSON.parse(opts.body)
      remote.calls.push({ path, body, method: opts.method })
      const ok = data => Response.json({ success: true, data })
      const override = await remote.intercept?.(path, opts.method, body, url)
      if (override) return override
      if (path === '') return ok({ id: 'meeting' })
      if (path === '/meeting') {
        if (opts.method === 'PATCH') remote.status = body.status
        return ok({ id: 'meeting', status: remote.status })
      }
      if (path === '/meeting/participants') return ok({ id: 'p', token: 'private' })
      if (path === '/meeting/participants/p/token') return ok({ token: 'renewed' })
      if (path === '/sessions' && !searchParams.has('status')) {
        return Response.json({ success: true, data: { sessions: [] }, paging: { total_count: 0 } })
      }
      if (path === '/sessions' && searchParams.get('status') === 'LIVE') {
        const sessions = [{
          associated_id: searchParams.get('associated_id'),
          status: 'LIVE',
          live_participants: remote.count,
        }]
        return Response.json({ success: true, data: { sessions }, paging: { total_count: 1 } })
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
      headers: { Origin: from, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    bindings
  )
}
const fields = { title: '<script>alert(1)</script>', name: '主持人', challenge: 'create' }
const visitor = { name: 'guest', challenge: 'join' }
const cookieOf = response => response.headers.get('set-cookie').split(';')[0]
async function setup(settings = {}) {
  const response = await request('/api/rooms', fields, '', origin, { ...env, ...settings })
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
  const join = () =>
    request(
      path + '/join',
      { ...visitor, role: 'host', preset_name: 'manager', isHost: true },
      guest
    )
  expect((await join()).status).toBe(200)
  expect(remote.calls.at(-1).body.preset_name).toBe('visitor')
  expect((await join()).status).toBe(409)
  await env.DB.prepare('UPDATE participants SET lease_until=0').run()
  expect(await (await join()).json()).toMatchObject({ data: { token: 'renewed' } })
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
function failRoomOpen() {
  return {
    prepare(sql) {
      if (sql.includes("status='open',updated_at")) throw new Error('D1')
      return env.DB.prepare(sql)
    },
  }
}
it('compensates failed database writes', async () => {
  await expect(create({ ...env, DB: failRoomOpen() }, 'test')).rejects.toThrow('D1')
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
  const denied = { ...env, CREATE_LIMIT: { limit: async () => ({ success: false }) } }
  expect((await request('/api/rooms', fields, '', origin, denied)).status).toBe(429)
  expect(remote.calls).toHaveLength(0)
})

const count = async table => env.DB.prepare('SELECT count(*) AS n FROM ' + table).first('n')
const room = () => env.DB.prepare('SELECT * FROM rooms').first()
const resetLease = () => env.DB.prepare('UPDATE participants SET lease_until=0').run()
const expire = () => env.DB.prepare('UPDATE rooms SET expires_at=0,retry_at=0').run()
const accepted = () =>
  env.DB.prepare("SELECT accepted FROM daily_rooms WHERE day=date('now')").first('accepted')
const concurrent = (n, fn) => Promise.allSettled(Array.from({ length: n }, (_, i) => fn(i)))
const success = results => results.filter(r => r.status === 'fulfilled').length
const guestCookie = async code => cookieOf(await request('/room/' + code))
const preview = settings => create({ ...env, ...settings }, 'test', true)

it.each([
  [3, 10, 3],
  [10, 4, 4],
  [0, 5, 5],
  [2, 0, 2],
])('reserves both quotas under contention (%i, %i)', async (active, daily, n) => {
  const results = await concurrent(24, () =>
    preview({ GLOBAL_MAX_ACTIVE_ROOMS: String(active), GLOBAL_MAX_ROOMS_PER_DAY: String(daily) })
  )
  expect(success(results)).toBe(n)
  expect(await count('rooms')).toBe(n)
  expect(await accepted()).toBe(n)
  for (const r of results.filter(r => r.status === 'rejected')) expect(r.reason.status).toBe(429)
})
it('accounts for unrestricted rooms, lower limits, cleanup, retention and UTC days', async () => {
  await preview({})
  await preview({})
  await expect(preview({ GLOBAL_MAX_ACTIVE_ROOMS: '1' })).rejects.toMatchObject({
    code: 'ACTIVE_ROOM_LIMIT_EXCEEDED',
  })
  expect(await count('rooms')).toBe(2)
  await expire()
  await expect(preview({ GLOBAL_MAX_ACTIVE_ROOMS: '1' })).rejects.toMatchObject({ status: 429 })
  await reconcile(env)
  await expect(preview({ GLOBAL_MAX_ROOMS_PER_DAY: '2' })).rejects.toMatchObject({
    code: 'DAILY_ROOM_LIMIT_EXCEEDED',
  })
  await env.DB.prepare('DELETE FROM rooms').run()
  await expect(preview({ GLOBAL_MAX_ROOMS_PER_DAY: '1' })).rejects.toMatchObject({ status: 429 })
  expect(await accepted()).toBe(2)
  await env.DB.prepare("UPDATE daily_rooms SET day=date('now','-1 day')").run()
  await preview({ GLOBAL_MAX_ROOMS_PER_DAY: '1' })
  expect(await accepted()).toBe(1)
})
it('rolls back the entire reservation when accounting fails', async () => {
  await env.DB.prepare(
    "CREATE TRIGGER fail_count BEFORE INSERT ON daily_rooms BEGIN SELECT RAISE(ABORT,'fail'); END"
  ).run()
  try {
    await expect(create(env, 'test')).rejects.toThrow()
    expect(await count('rooms')).toBe(0)
    expect(remote.calls).toHaveLength(0)
  } finally {
    await env.DB.prepare('DROP TRIGGER fail_count').run()
  }
})

const rejected = () => Response.json({ success: false, error: { code: 400 } }, { status: 400 })
it('charges rejected upstream creation for the day but releases active quota on confirmed rejection', async () => {
  remote.intercept = rejected
  await expect(create(env, 'test')).rejects.toMatchObject({ status: 502 })
  expect((await room()).status).toBe('ended')
  await expect(preview({ GLOBAL_MAX_ROOMS_PER_DAY: '1' })).rejects.toMatchObject({ status: 429 })
  await preview({ GLOBAL_MAX_ACTIVE_ROOMS: '1' })
})
it('tracks uncertain creation and reconciles only a positive match without replaying POST', async () => {
  remote.intercept = () => {
    throw new Error('timeout')
  }
  await expect(create(env, 'test')).rejects.toMatchObject({ status: 503 })
  const row = await room()
  expect(row.meeting_id).toBe('pending:' + row.id)
  await expect(preview({ GLOBAL_MAX_ACTIVE_ROOMS: '1' })).rejects.toMatchObject({ status: 429 })
  let matches = []
  remote.intercept = (path, method) =>
    path === '' && method === 'GET'
      ? Response.json({ success: true, data: matches, paging: { total_count: matches.length } })
      : null
  await expire()
  await reconcile(env)
  expect((await room()).status).toBe('closing')
  matches = [{ id: 'meeting', title: remote.calls[0].body.title }]
  await expire()
  await reconcile(env)
  expect((await room()).status).toBe('ended')
  expect(remote.calls.filter(c => c.path === '' && c.method === 'POST')).toHaveLength(1)
  expect(remote.count).toBe(0)
})
it('refuses forged visitor cookies and counts the verified host once despite rename or visitor rotation', async () => {
  const { host, path, code, guest } = await setup({ MEETING_MAX_PARTICIPANT_IDENTITIES: '1' })
  const enter = (cookie, name) => request(path + '/join', { ...visitor, name }, cookie)
  expect((await enter(guest.split('=')[0] + '=' + 'a'.repeat(64), 'x')).status).toBe(401)
  expect((await enter(host + '; ' + guest, 'A')).status).toBe(200)
  await resetLease()
  expect((await enter(host + '; ' + (await guestCookie(code)), 'B')).status).toBe(200)
  const res = await enter(guest, 'A')
  expect(res.status).toBe(409)
  expect((await res.json()).error.code).toBe('PARTICIPANT_IDENTITY_LIMIT_EXCEEDED')
  expect(await count('participants')).toBe(1)
})
it('does not overbook simultaneous joins and permits a registered guest to reconnect', async () => {
  const { path, code } = await setup({ MEETING_MAX_PARTICIPANT_IDENTITIES: '4' })
  const cookies = await Promise.all(Array.from({ length: 14 }, () => guestCookie(code)))
  const enter = cookie => request(path + '/join', visitor, cookie)
  const responses = await Promise.all(cookies.map(enter))
  expect(responses.filter(r => r.ok)).toHaveLength(4)
  expect(await count('participants')).toBe(4)
  const cookie = cookies[responses.findIndex(r => r.ok)]
  await resetLease()
  expect((await Promise.all([enter(cookie), enter(cookie)])).filter(r => r.ok)).toHaveLength(1)
  expect(remote.calls.filter(c => c.path === '/meeting/participants')).toHaveLength(4)
})
it('recovers an ambiguous participant POST by correlation ID without allocating another seat', async () => {
  const { path, guest, code } = await setup({ MEETING_MAX_PARTICIPANT_IDENTITIES: '1' })
  const enter = cookie => request(path + '/join', visitor, cookie)
  let attempt
  remote.intercept = (path, method, body) => {
    if (path !== '/meeting/participants') return
    if (method === 'POST') {
      attempt = body.custom_participant_id
      throw new Error('timeout')
    }
    return Response.json({
      success: true,
      data: [{ id: 'p', custom_participant_id: attempt, preset_name: 'visitor' }],
    })
  }
  expect((await enter(guest)).status).toBe(503)
  expect((await enter(await guestCookie(code))).status).toBe(409)
  await resetLease()
  expect((await (await enter(guest)).json()).data.token).toBe('renewed')
  expect(
    remote.calls.filter(c => c.path === '/meeting/participants' && c.method === 'POST')
  ).toHaveLength(1)
})
it('releases only a confirmed ungranted participant', async () => {
  const { path, guest, code } = await setup({ MEETING_MAX_PARTICIPANT_IDENTITIES: '1' })
  remote.intercept = rejected
  expect((await request(path + '/join', visitor, guest)).status).toBe(502)
  remote.intercept = null
  expect((await request(path + '/join', visitor, await guestCookie(code))).status).toBe(200)
})

function deadline() {
  const values = new Map()
  const storage = {
    put: (k, v) => values.set(k, v),
    get: k => values.get(k),
    deleteAll: () => values.clear(),
    getAlarm: () => null,
    setAlarm: vi.fn(),
  }
  const object = new RoomDeadline({ storage }, env)
  const DEADLINES = {
    idFromName: id => id,
    get: () => ({ fetch: url => object.fetch(new Request(url)) }),
  }
  return { object, storage, bindings: { ...env, DEADLINES } }
}
it('keeps the idle deadline across concurrent token requests, settings changes and refreshes', async () => {
  const { code, path, guest } = await setup({ MEETING_IDLE_TIMEOUT_SECONDS: '120' })
  const created = await room()
  expect(created.started_at).toBeNull()
  expect(created.expires_at).toBe(created.created_at + 120000)
  const { object, storage, bindings } = deadline()
  const enter = cookie => request(path + '/join', visitor, cookie, origin, bindings)
  const other = await guestCookie(code)
  const results = await Promise.all([enter(guest), enter(other)])
  expect(results.map(r => r.status)).toEqual([200, 200])
  const row = await room()
  expect(row.expires_at).toBe(created.expires_at)
  await resetLease()
  expect((await enter(guest)).status).toBe(200)
  expect((await room()).expires_at).toBe(row.expires_at)
  for (const call of remote.calls.slice(1))
    expect(Date.parse((call.body.token ?? call.body).expires_on)).toBe(row.expires_at)
  await object.alarm()
  expect(storage.setAlarm).toHaveBeenCalledTimes(4)
  for (const [time] of storage.setAlarm.mock.calls) expect(time).toBe(row.expires_at)
  expect((await room()).status).toBe('open')
})
it('accepts durations beyond 24 hours and fails closed on scheduler failure', async () => {
  const { path, guest } = await setup({ MEETING_MAX_DURATION_SECONDS: '999999' })
  const created = await room()
  expect(created.max_duration_seconds).toBe(999999)
  expect(created.expires_at).toBe(created.created_at + 600000)
  const unavailable = { ...env, DEADLINES: undefined }
  expect((await request(path + '/join', visitor, guest, origin, unavailable)).status).toBe(503)
  expect(remote.calls).toHaveLength(1)
  expect((await room()).expires_at).toBe(created.expires_at)
})
it('retains quota after failed cleanup, retries and tolerates duplicate alarms and host end', async () => {
  const { path, host, guest } = await setup({ MEETING_MAX_DURATION_SECONDS: '60' })
  const { object, storage, bindings } = deadline()
  expect((await request(path + '/join', visitor, guest, origin, bindings)).status).toBe(200)
  remote.stuck = true
  await expire()
  await object.alarm()
  expect(storage.setAlarm.mock.calls.at(-1)[0]).toBeGreaterThan(Date.now())
  expect(backoff(100)).toBe(3600000)
  await expect(preview({ GLOBAL_MAX_ACTIVE_ROOMS: '1' })).rejects.toMatchObject({ status: 429 })
  remote.stuck = false
  await expire()
  await Promise.all([object.alarm(), reconcile(env), request(path + '/end', {}, host)])
  await object.alarm()
  expect((await room()).status).toBe('ended')
  await preview({ GLOBAL_MAX_ACTIVE_ROOMS: '1' })
})
it('rechecks room state after participant issuance races expiry', async () => {
  const { path, guest } = await setup({ MEETING_MAX_DURATION_SECONDS: '60' })
  const { object, bindings } = deadline()
  remote.intercept = async path => {
    if (path === '/meeting/participants') {
      await expire()
      await object.alarm()
    }
  }
  const response = await request(path + '/join', visitor, guest, origin, bindings)
  expect(response.status).toBe(410)
  expect(await response.text()).not.toContain('private')
  expect(remote.status).toBe('INACTIVE')
})
it('reconciles expired unused rooms with default duration after a lost kick response', async () => {
  await setup()
  await expire()
  remote.intercept = path => {
    if (path.endsWith('kick-all')) {
      remote.count = 0
      throw new Error('response lost')
    }
  }
  await reconcile(env)
  expect((await room()).status).toBe('closing')
  await expire()
  await reconcile(env)
  expect((await room()).status).toBe('ended')
})

it('persists correlation before participant creation and recovers a failed local write', async () => {
  const { path, guest } = await setup()
  await env.DB.prepare(
    "CREATE TRIGGER fail_save BEFORE UPDATE OF participant_id ON participants BEGIN SELECT RAISE(ABORT,'failed'); END"
  ).run()
  try {
    expect((await request(path + '/join', visitor, guest)).status).toBe(500)
  } finally {
    await env.DB.prepare('DROP TRIGGER fail_save').run()
  }
  const attempt = remote.calls.at(-1).body.custom_participant_id
  expect(await env.DB.prepare('SELECT attempt_id FROM participants').first('attempt_id')).toBe(
    attempt
  )
  remote.intercept = (path, method) =>
    path.endsWith('/participants') && method === 'GET'
      ? Response.json({
          success: true,
          data: [{ id: 'p', custom_participant_id: attempt, preset_name: 'visitor' }],
        })
      : null
  await resetLease()
  expect((await (await request(path + '/join', visitor, guest)).json()).data.token).toBe('renewed')
})
it('does not deliver a refreshed token after the host closes the room', async () => {
  const { path, guest, host } = await setup()
  await request(path + '/join', visitor, guest)
  await resetLease()
  remote.intercept = async pathName => {
    if (pathName.endsWith('/token')) await request(path + '/end', {}, host)
  }
  const res = await request(path + '/join', visitor, guest)
  expect(res.status).toBe(410)
  expect(await res.text()).not.toContain('renewed')
})
it('fails before remote creation when reservation is unavailable', async () => {
  const DB = {
    prepare() {
      throw new Error('D1')
    },
  }
  await expect(create({ ...env, DB }, 'test')).rejects.toThrow('D1')
  expect(remote.calls).toHaveLength(0)
})
it('retains a known remote meeting if both opening and compensation fail', async () => {
  remote.stuck = true
  await expect(create({ ...env, DB: failRoomOpen() }, 'test')).rejects.toThrow('D1')
  expect(await room()).toMatchObject({ status: 'closing', meeting_id: 'meeting' })
  remote.stuck = false
  await expire()
  await reconcile(env)
  expect((await room()).status).toBe('ended')
})
