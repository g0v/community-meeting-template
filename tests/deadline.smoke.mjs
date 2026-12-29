import { applyMigration } from './migrations.mjs'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const options = convertV4MiniflareOptions({
  workers: [
    {
      modules: true,
      scriptPath: 'dist/index.js',
      compatibilityDate: '2026-09-01',
      d1Databases: ['DB'],
      durableObjects: { DEADLINES: { className: 'RoomDeadline', useSQLite: true } },
      bindings: {
        APP_NAME: 'Test',
        PARTICIPANT_TOKEN_TTL_HOURS: '1',
        TURNSTILE_SECRET_KEY: 'local',
        TURNSTILE_SITE_KEY: 'local',
        LOCAL_PREVIEW: 'true',
        MEETING_MAX_DURATION_SECONDS: '2',
      },
      ratelimits: {
        LIMIT: { namespace_id: '1', simple: { limit: 30, period: 60 } },
        CREATE_LIMIT: { namespace_id: '2', simple: { limit: 5, period: 60 } },
      },
      outboundService: async req => {
        assert.equal(req.url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify')
        return Response.json({
          success: true,
          hostname: 'localhost',
          action: (await req.formData()).get('response'),
        })
      },
    },
  ],
})
// Run after the Wrangler dry-run. Use only disposable local storage.
const directory = mkdtempSync(join(tmpdir(), 'meeting-check-'))
options.resourcePersistencePath = directory
let mf = new Miniflare(options)
try {
  const db = await mf.getD1Database('DB')
  await applyMigration(db, '0001_initial')
  await applyMigration(db, '0002_resource_limits')
  await applyMigration(db, '0003_creation_deadline')
  const post = async (path, challenge, cookie = '') => {
    const res = await mf.dispatchFetch('http://localhost/api/rooms' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', Cookie: cookie },
      body: JSON.stringify({ title: 'test', name: 'a', challenge }),
    })
    const data = await res.json()
    assert.ok(res.ok, JSON.stringify(data))
    return data.data
  }
  const { roomCode } = await post('', 'create')
  const page = await mf.dispatchFetch('http://localhost/room/' + roomCode)
  console.log(
    'preview join',
    await post('/' + roomCode + '/join', 'join', page.headers.get('set-cookie').split(';')[0])
  )
  for (let i = 0; i < 100; i++) {
    if ((await db.prepare('SELECT status FROM rooms').first('status')) === 'ended') break
    await new Promise(r => setTimeout(r, 100))
  }
  console.log(await db.prepare('select status, ended_at-expires_at as delay from rooms').first())
  assert.equal(await db.prepare('select status from rooms').first('status'), 'ended')
  await post('', 'create')
  await db.prepare("UPDATE rooms SET expires_at=0 WHERE status='open'").run()
  await mf.dispose()
  mf = new Miniflare(options)
  const db2 = await mf.getD1Database('DB')
  assert.equal(await db2.prepare('SELECT accepted FROM daily_rooms').first('accepted'), 2)
  const worker = await mf.getWorker()
  await worker.scheduled({ cron: '* * * * *' })
  assert.equal(
    await db2.prepare("SELECT count(*) AS n FROM rooms WHERE status='ended'").first('n'),
    2
  )
  console.log('restart, daily persistence and cron OK')
} finally {
  await mf.dispose()
  rmSync(directory, { recursive: true, force: true })
}
