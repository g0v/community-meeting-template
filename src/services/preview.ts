import { isPreviewMeeting } from './meeting-id'
import type { Context } from 'hono'
import type { App } from '../env'
import { Failure } from '../common'
import type { Room } from './rooms'

export function localPreview(c: Context<App>) {
  const host = new URL(c.req.url).hostname
  return c.env.LOCAL_PREVIEW === 'true' && ['localhost', '127.0.0.1', '[::1]'].includes(host)
}

// The stored prefix prevents a mode change from ever treating a live meeting as local.
export function previewRoom(c: Context<App>, room: Room) {
  const preview = isPreviewMeeting(room.meeting_id)
  if (preview !== localPreview(c)) throw new Failure(409, 'MODE_CHANGED', '這間會議屬於另一個環境，請切回原模式或建立新會議。')
  return preview
}
