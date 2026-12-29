import { isPreviewMeeting } from './meeting-id'
import { cleanup } from './cleanup'
import { schedule } from './deadline'
import { resolveResourcePolicy } from './policy'
import { configError, hash, hours } from '../common'
import type { Env } from '../env'
import { Rooms, ensureOpen, type Room } from './rooms'
import { RealtimeKit, RejectedCreation, remoteTitle } from './realtimekit'

function presets(env: Env) {
  const host = env.REALTIMEKIT_HOST_PRESET?.trim()
  const guest = env.REALTIMEKIT_PARTICIPANT_PRESET?.trim()
  if (!host || !guest || host === guest) throw configError()
  return { host, guest }
}

export async function create(env: Env, title: string, preview = false) {
  const policy = resolveResourcePolicy(env)
  hours(env.PARTICIPANT_TOKEN_TTL_HOURS)
  if (!preview) presets(env)
  const api = preview ? null : new RealtimeKit(env)
  const rooms = new Rooms(env.DB)
  const { row, code, credential } = await rooms.create(title, policy, preview)
  if (api) {
    let meeting
    try {
      // Keep an opaque reference in the remote title for reconciliation.
      meeting = await api.create(remoteTitle(row))
      await rooms.open(row, meeting)
    } catch (error) {
      console.error('Room creation failed', { roomId: row.id, meetingId: meeting ?? null })
      if (error instanceof RejectedCreation && !meeting) await rooms.ended(row.id, row.meeting_id)
      if (meeting) {
        try {
          await cleanup(env, row, meeting)
        } catch {
          console.error('Room compensation pending', { roomId: row.id, meetingId: meeting })
        }
      }
      throw error
    }
  }
  // The host must retain control even if the first participant joins just before idle expiry.
  return { code, credential, hostExpiresAt: row.expires_at + row.max_duration_seconds * 1000 }
}

export async function join(env: Env, room: Room, host: boolean, visitor: string, name: string) {
  const preview = isPreviewMeeting(room.meeting_id)
  const options = preview ? { host: 'host', guest: 'guest' } : presets(env)
  const preset = host ? options.host : options.guest
  const identity = await hash(JSON.stringify([room.id, host ? 'host' : visitor]))
  const ttl = hours(env.PARTICIPANT_TOKEN_TTL_HOURS)
  const rooms = new Rooms(env.DB)
  const api = preview ? null : new RealtimeKit(env)
  ensureOpen(room)
  const reservation = await rooms.reserve(room, identity, preset)
  const active = reservation.room
  let id = reservation.participant
  let token = ''
  try {
    if (preview && active.started_at === null) {
      await rooms.start(active.meeting_id, Date.now())
    }
    await schedule(env, active)
    if (api) {
      if (!id && reservation.attempt)
        id = await api.recover(room.meeting_id, reservation.attempt, preset)
      ensureOpen(await rooms.find(room.room_code))
      const until = new Date(Math.min(active.expires_at, Date.now() + ttl)).toISOString()
      let result
      if (id) {
        result = await api.refresh(room.meeting_id, id, until)
      } else {
        const attempt = await reservation.begin()
        result = await api.add(room.meeting_id, name, preset, until, attempt)
      }
      id = result.id
      token = result.token
    }
  } catch (error) {
    await reservation.fail(id, error instanceof RejectedCreation)
    throw error
  }
  await reservation.finish(id)
  ensureOpen(await rooms.find(room.room_code))
  return token
}
