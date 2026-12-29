import { isPendingMeeting, isPreviewMeeting } from './meeting-id'
import type { Env } from '../env'
import { RealtimeKit } from './realtimekit'
import { Rooms, type Room } from './rooms'

export function backoff(failures: number) {
  return Math.min(3600000, 10000 * 2 ** Math.min(failures, 9))
}

export async function cleanup(env: Env, room: Room, meeting = room.meeting_id) {
  const rooms = new Rooms(env.DB)
  const closing = await rooms.closing(room.id, meeting)
  if (!closing) return
  try {
    if (isPendingMeeting(meeting)) {
      const found = await new RealtimeKit(env).lookup(room)
      // Never close a room that completed creation while the search was running.
      if (!(await rooms.attachPending(room.id, found))) return
      meeting = found
    }
    if (!isPreviewMeeting(meeting)) await new RealtimeKit(env).end(meeting)
    await rooms.ended(room.id, meeting)
  } catch (error) {
    const retry = Date.now() + backoff(closing.failures)
    console.error('Room cleanup pending', {
      roomId: room.id,
      unknownMeeting: isPendingMeeting(meeting),
      retry,
    })
    await rooms.retryCleanup(room.id, meeting, retry)
    throw error
  }
}

export async function reconcile(env: Env) {
  const rooms = new Rooms(env.DB)
  const now = Date.now()
  // Separate indexed queues prevent unresolved creations starving expired rooms.
  for (const status of ['open', 'closing'] as const) {
    const results = await rooms.dueForCleanup(status, now)
    await Promise.all(
      results.map(async room => {
        try {
          await cleanup(env, room)
        } catch {
          console.error('Room reconciliation failed', { roomId: room.id, status })
        }
      })
    )
  }
}
