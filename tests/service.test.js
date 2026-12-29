import { it, expect, vi, afterEach } from 'vitest'
import { RealtimeKit } from '../src/services/realtimekit'
const api = new RealtimeKit({ CLOUDFLARE_ACCOUNT_ID: 'account', REALTIMEKIT_APP_ID: 'app', CLOUDFLARE_API_TOKEN: 'test' })
afterEach(() => vi.unstubAllGlobals())
it.each([
  [429, 503],
  [500, 503],
  [403, 502],
  [200, 502],
])('handles upstream %i', async (status, expected) => {
  const fetcher = vi.fn(async () => Response.json({ success: false }, { status }))
  vi.stubGlobal('fetch', fetcher)
  await expect(api.create('demo')).rejects.toMatchObject({ status: expected })
  expect(fetcher).toHaveBeenCalledTimes(1)
})
it('requires participant token', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ success: true, data: { id: 'p' } }))
  await expect(api.add('meeting', 'user', 'guest', 'date', 'attempt')).rejects.toMatchObject({ status: 502 })
})
it.each([
  ['No active session found for meeting_id meeting', true],
  ['Unknown endpoint', false],
])('checks inactive meeting before accepting session 404 (%s)', async (message, absent) => {
  vi.stubGlobal('fetch', async url =>
    String(url).endsWith('/active-session')
      ? Response.json({ success: false, error: { code: 404, message } }, { status: 404 })
      : Response.json({ success: true, data: { id: 'meeting', status: 'INACTIVE' } })
  )
  if (absent) await expect(api.end('meeting')).resolves.toBeUndefined()
  else await expect(api.end('meeting')).rejects.toMatchObject({ status: 502 })
})
it('does not mark an unconfirmed deactivation as successful', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ success: true, data: { id: 'meeting', status: 'ACTIVE' } }))
  await expect(api.end('meeting')).rejects.toMatchObject({ status: 502 })
})
