import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { random } from '../common'
import { cookie, hostKey, visitorKey } from '../cookies'
import type { App } from '../env'
import { Rooms, ensureOpen, isHost } from '../services/rooms'
import { localPreview, previewRoom } from '../services/preview'
import { HomePage } from '../views/pages/HomePage'
import { MeetingPage } from '../views/pages/MeetingPage'
import { RoomPage } from '../views/pages/RoomPage'

export const pages = new Hono<App>()
pages.get('/', c => c.html(HomePage({ brand: c.env.APP_NAME })))
pages.get('/meeting', c =>
  c.html(
    MeetingPage({ brand: c.env.APP_NAME, siteKey: c.env.TURNSTILE_SITE_KEY, preview: localPreview(c) })
  )
)
pages.get('/room/:code', async c => {
  const room = await new Rooms(c.env.DB).find(c.req.param('code'))
  const host = await isHost(room, getCookie(c, hostKey(room.room_code)))
  const available = room.status === 'open' && room.expires_at > Date.now()
  if (!host || room.status === 'ended') ensureOpen(room)
  if (!getCookie(c, visitorKey)) setCookie(c, visitorKey, random(), { ...cookie, maxAge: 86400 })
  return c.html(
    RoomPage({
      brand: c.env.APP_NAME,
      siteKey: c.env.TURNSTILE_SITE_KEY,
      title: room.title,
      host,
      available,
      preview: previewRoom(c, room),
    })
  )
})
