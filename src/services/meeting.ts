import { configError, hash, hours } from '../common'
import type { Env } from '../env'
import { Rooms, ensureOpen, type Room } from './rooms'
import { RealtimeKit } from './realtimekit'

function presets(env: Env) {
  const host = env.REALTIMEKIT_HOST_PRESET?.trim()
  const guest = env.REALTIMEKIT_PARTICIPANT_PRESET?.trim()
  if (!host || !guest || host === guest) throw configError()
  return { host, guest }
}
export async function create(env: Env, title: string) {
  presets(env)
  const ttl = hours(env.ROOM_TTL_HOURS)
  hours(env.PARTICIPANT_TOKEN_TTL_HOURS)
  const api = new RealtimeKit(env)
  const id = await api.create(title)
  try {
    return await new Rooms(env.DB).create(id, title, ttl)
  } catch (error) {
    try {
      await api.deactivate(id)
    } catch {
      console.error('Remote meeting compensation failed')
    }
    throw error
  }
}

export async function join(env: Env, room: Room, host: boolean, visitor: string, name: string) {
  const options = presets(env)
  const preset = host ? options.host : options.guest
  const identity = await hash(JSON.stringify([visitor, host, preset, name]))
  const expires = Math.min(room.expires_at, Date.now() + hours(env.PARTICIPANT_TOKEN_TTL_HOURS))
  const until = new Date(expires).toISOString()
  const rooms = new Rooms(env.DB)
  const api = new RealtimeKit(env)
  ensureOpen(room)
  const reservation = await rooms.reserve(room, identity)
  let id = reservation.participant
  let result
  try {
    result = id ? await api.refresh(room.meeting_id, id, until) : await api.add(room.meeting_id, name, preset, until)
    id = result.id
  } finally {
    await reservation.finish(id)
  }
  ensureOpen(await rooms.find(room.room_code))
  return result.token
}
