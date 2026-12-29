import { localPreview, previewRoom } from '../../services/preview'
import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { Failure, field, hours } from '../../common'
import type { App } from '../../env'
import { create, join, leave } from '../../services/meeting'
import { end, ensureOpen, isHost, Rooms, summary } from '../../services/rooms'
import { cookie, hostKey, visitorKey } from '../../cookies'
import { challenge, input } from '../../security'

export const roomRoutes = new Hono<App>()
roomRoutes.post('/', async c => {
  const body = await input(c)
  const title = field(body.title, 80)
  field(body.name)
  await challenge(c, body.challenge, 'create')
  const { code, credential } = localPreview(c)
    ? await new Rooms(c.env.DB).create(
        'preview:' + crypto.randomUUID(),
        title,
        hours(c.env.ROOM_TTL_HOURS)
      )
    : await create(c.env, title)
  setCookie(c, hostKey(code), credential, {
    ...cookie,
    maxAge: hours(c.env.ROOM_TTL_HOURS) / 1000 + 86400,
  })
  return c.json({ success: true, data: { roomCode: code } }, 201)
})
roomRoutes.get('/:code', async c => {
  const room = await new Rooms(c.env.DB).find(c.req.param('code'))
  previewRoom(c, room)
  ensureOpen(room)
  return c.json({ success: true, data: summary(room) })
})
roomRoutes.post('/:code/join', async c => {
  const body = await input(c)
  const name = field(body.name)
  const room = await new Rooms(c.env.DB).find(c.req.param('code'))
  ensureOpen(room)
  const visitor = getCookie(c, visitorKey)
  if (!visitor || !/^[0-9a-f]{64}$/.test(visitor)) {
    throw new Failure(401, 'VISITOR', '請重新開啟邀請連結並允許 Cookie。')
  }
  const host = await isHost(room, getCookie(c, hostKey(room.room_code)))
  await challenge(c, body.challenge, 'join')
  if (previewRoom(c, room)) {
    ensureOpen(await new Rooms(c.env.DB).find(room.room_code))
    return c.json({ success: true, data: { mode: 'preview', name, host } })
  }
  const data = await join(c.env, room, host, visitor, name)
  return c.json({ success: true, data })
})
roomRoutes.post('/:code/leave', async c => {
  const { seat } = await input(c)
  const room = await new Rooms(c.env.DB).find(c.req.param('code'))
  const visitor = getCookie(c, visitorKey)
  if (!visitor || !/^[0-9a-f]{64}$/.test(visitor)) {
    throw new Failure(401, 'VISITOR', '請重新開啟邀請連結並允許 Cookie。')
  }
  if (typeof seat !== 'string' || !/^[0-9a-f]{64}$/.test(seat)) {
    throw new Failure(400, 'INVALID_INPUT', '無效的參與名額。')
  }
  if (!previewRoom(c, room)) await leave(c.env, room, visitor, seat)
  return c.json({ success: true, data: { left: true } })
})
roomRoutes.post('/:code/end', async c => {
  await input(c)
  const rooms = new Rooms(c.env.DB)
  const room = await rooms.find(c.req.param('code'))
  const credential = getCookie(c, hostKey(room.room_code))
  if (!credential) throw new Failure(401, 'HOST_REQUIRED', '請使用建立會議的瀏覽器。')
  if (!(await isHost(room, credential))) {
    throw new Failure(403, 'FORBIDDEN', '只有主持人可以結束會議。')
  }
  if (room.status !== 'ended') {
    previewRoom(c, room)
    await end(c.env, room)
  }
  return c.json({ success: true, data: { ended: true } })
})
