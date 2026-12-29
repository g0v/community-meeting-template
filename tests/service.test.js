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
  [200, true],
  [404, false],
])('checks inactive meeting before handling sessions response (%i)', async (status, absent) => {
  vi.stubGlobal('fetch', async url => {
    if (!String(url).endsWith('/sessions?associated_id=meeting&status=LIVE'))
      return Response.json({ success: true, data: { id: 'meeting', status: 'INACTIVE' } })
    if (status === 404) return Response.json({ success: false, error: { code: 404 } }, { status })
    return Response.json({ success: true, data: { sessions: [] }, paging: { total_count: 0 } })
  })
  if (absent) await expect(api.end('meeting')).resolves.toBeUndefined()
  else await expect(api.end('meeting')).rejects.toMatchObject({ status: 502 })
})
it('does not mark an unconfirmed deactivation as successful', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ success: true, data: { id: 'meeting', status: 'ACTIVE' } }))
  await expect(api.end('meeting')).rejects.toMatchObject({ status: 502 })
})
