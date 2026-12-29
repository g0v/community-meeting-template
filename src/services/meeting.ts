import { configError, hash, hours, random } from '../common'
import type { Env } from '../env'
import { scheduleDeadline } from './deadline'
import { ensureOpen, type Room, Rooms } from './rooms'
import { RealtimeKit } from './realtimekit'

function presets(env: Env) {
  const host = env.REALTIMEKIT_HOST_PRESET?.trim()
  const guest = env.REALTIMEKIT_PARTICIPANT_PRESET?.trim()
  if (!host || !guest || host === guest) throw configError()
  return { host, guest }
}
function limit(value: string | undefined) {
  if (value === undefined) return 0
  const count = Number(value)
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(count) || count > 2400) {
    throw configError()
  }
  return count
}

export async function create(env: Env, title: string) {
  presets(env)
  const ttl = hours(env.ROOM_TTL_HOURS)
  hours(env.PARTICIPANT_TOKEN_TTL_HOURS)
  const limits = {
    minutes: limit(env.MEETING_MAX_MINUTES),
    participants: limit(env.MEETING_MAX_PARTICIPANTS),
  }
  const api = new RealtimeKit(env)
  const id = await api.create(title)
  try {
    return await new Rooms(env.DB).create(id, title, ttl, limits)
  } catch (error) {
    try {
      await api.deactivate(id)
    } catch {
      console.error('Remote meeting compensation failed')
    }
    throw error
  }
}

function seatIdentity(visitor: string, seat: string) {
  return hash(JSON.stringify([visitor, seat]))
}

export async function leave(env: Env, room: Room, visitor: string, seat: string) {
  if (!room.max_participants || room.status !== 'open') return
  const rooms = new Rooms(env.DB)
  const identity = await seatIdentity(visitor, seat)
  const participant = await rooms.seatParticipant(room, identity)
  if (!participant) return
  await new RealtimeKit(env).remove(room.meeting_id, participant)
  await rooms.releaseSeat(room, identity)
}

export async function join(env: Env, room: Room, host: boolean, visitor: string, name: string) {
  const options = presets(env)
  const preset = host ? options.host : options.guest
  const identity = await hash(JSON.stringify([visitor, host, preset, name]))
  const rooms = new Rooms(env.DB)
  const api = new RealtimeKit(env)
  const active = room.max_minutes && room.call_started_at === null ? await rooms.start(room) : room
  ensureOpen(active)
  if (active.max_minutes) await scheduleDeadline(env, active)
  const until = new Date(
    Math.min(active.expires_at, Date.now() + hours(env.PARTICIPANT_TOKEN_TTL_HOURS))
  ).toISOString()
  if (active.max_participants) {
    const seat = random()
    const admission = await seatIdentity(visitor, seat)
    await rooms.claimSeat(active, admission)
    try {
      const { id, token } = await api.add(active.meeting_id, name, preset, until)
      await rooms.assignSeat(active, admission, id)
      ensureOpen(await rooms.find(active.room_code))
      return { token, seat }
    } catch (error) {
      // This request never returned a token; the upstream participant cannot reach the call.
      await rooms.releaseSeat(active, admission)
      throw error
    }
  }
  const reservation = await rooms.reserve(room, identity)
  let id = reservation.participant
  let result
  try {
    result = id
      ? await api.refresh(room.meeting_id, id, until)
      : await api.add(room.meeting_id, name, preset, until)
    id = result.id
  } finally {
    await reservation.finish(id)
  }
  ensureOpen(await rooms.find(room.room_code))
  return { token: result.token }
}
