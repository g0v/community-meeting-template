import { isPendingMeeting, isPreviewMeeting } from './meeting-id'
import type { Env } from '../env'
import { RealtimeKit } from './realtimekit'
import { Rooms, type Room } from './rooms'

export function backoff(failures: number) {
  return Math.min(3600000, 10000 * 2 ** Math.min(failures, 9))
}

export async function reconcileStart(env: Env, room: Room) {
  if (room.started_at !== null || !room.max_duration_seconds || isPreviewMeeting(room.meeting_id))
    return room
  const issued = await env.DB.prepare(
    'SELECT 1 FROM participants WHERE room_id=? AND participant_id IS NOT NULL LIMIT 1'
  ).bind(room.id).first()
  if (!issued) return room
  const rooms = new Rooms(env.DB)
  try {
    const first = await new RealtimeKit(env).firstStart(room.meeting_id)
    if (first !== null) await rooms.start(room.meeting_id, first)
  } catch (error) {
    // A missing upstream response must not keep an idle room open indefinitely.
    if (room.expires_at > Date.now()) throw error
    console.error('Unable to verify first session at idle deadline', { roomId: room.id })
  }
  return rooms.find(room.room_code)
}

export async function expireRoom(env: Env, room: Room) {
  // A concurrent webhook may have replaced the idle deadline since the read.
  await cleanup(env, room, room.meeting_id, room.expires_at)
}

export async function cleanup(env: Env, room: Room, meeting = room.meeting_id, expectedExpiry: number | null = null) {
  const rooms = new Rooms(env.DB)
  const closing = await rooms.closing(room.id, meeting, expectedExpiry)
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
          if (status === 'closing') return await cleanup(env, room)
          const current = await reconcileStart(env, room)
          if (current.status === 'open' && current.expires_at <= Date.now())
            await expireRoom(env, current)
        } catch {
          console.error('Room reconciliation failed', { roomId: room.id, status })
        }
      })
    )
  }
}
