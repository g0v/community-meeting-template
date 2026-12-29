import { localPreview, previewRoom } from '../../services/preview'
import { cleanup } from '../../services/cleanup'
import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { Failure, field } from '../../common'
import type { App } from '../../env'
import { create, join } from '../../services/meeting'
import { Rooms, ensureOpen, isHost, summary } from '../../services/rooms'
import { cookie, hostKey, verifiedVisitor } from '../../cookies'
import { input, challenge } from '../../security'

export const roomRoutes = new Hono<App>()
roomRoutes.post('/', async c => {
  const body = await input(c)
  const title = field(body.title, 80)
  await challenge(c, body.challenge, 'create')
  const { code, credential, hostExpiresAt } = await create(c.env, title, localPreview(c))
  setCookie(c, hostKey(code), credential, {
    ...cookie,
    // Hono rejects cookies with a lifetime longer than 400 days.
    expires: new Date(Math.min(hostExpiresAt, Date.now() + 400 * 86400000)),
  })
  return c.json({ success: true, data: { roomCode: code } }, 201)
})
roomRoutes.get('/:code', async c => {
  const room = await new Rooms(c.env.DB).find(c.req.param('code'))
  previewRoom(c, room)
  ensureOpen(room)
  c.header('X-Room-Remaining-Ms', String(room.expires_at - Date.now()))
  return c.json({ success: true, data: summary(room) })
})
roomRoutes.post('/:code/join', async c => {
  const body = await input(c)
  const name = field(body.name)
  const room = await new Rooms(c.env.DB).find(c.req.param('code'))
  ensureOpen(room)
  const visitor = await verifiedVisitor(c)
  if (!visitor) throw new Failure(401, 'VISITOR', '請重新開啟邀請連結並允許 Cookie。')
  const host = await isHost(room, getCookie(c, hostKey(room.room_code)))
  await challenge(c, body.challenge, 'join')
  const preview = previewRoom(c, room)
  const token = await join(c.env, room, host, visitor, name)
  if (preview) {
    return c.json({ success: true, data: { mode: 'preview', name, host } })
  }
  return c.json({ success: true, data: { token } })
})
roomRoutes.post('/:code/end', async c => {
  await input(c)
  const rooms = new Rooms(c.env.DB)
  const room = await rooms.find(c.req.param('code'))
  const credential = getCookie(c, hostKey(room.room_code))
  if (!credential) throw new Failure(401, 'HOST_REQUIRED', '請使用建立會議的瀏覽器。')
  if (!(await isHost(room, credential)))
    throw new Failure(403, 'FORBIDDEN', '只有主持人可以結束會議。')
  if (room.status !== 'ended') {
    previewRoom(c, room)
    await cleanup(c.env, room)
  }
  return c.json({ success: true, data: { ended: true } })
})
