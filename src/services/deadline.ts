import type { Env } from '../env'
import { Failure } from '../common'
import { Rooms, ensureOpen, isOpen, type Room } from './rooms'
import { backoff, cleanup, expireRoom, reconcileStart } from './cleanup'

// While a token is outstanding, check for missed webhooks at bounded intervals.
function nextAlarm(room: Room) {
  if (room.status !== 'open') return room.retry_at
  if (room.started_at !== null || !room.max_duration_seconds) return room.expires_at
  const interval = Math.max(10000, room.max_duration_seconds * 1000)
  const elapsed = Math.max(0, Date.now() - room.created_at)
  return Math.min(room.expires_at, room.created_at + (Math.floor(elapsed / interval) + 1) * interval)
}

export async function schedule(env: Env, room: Room) {
  try {
    const stub = env.DEADLINES.get(env.DEADLINES.idFromName(room.id))
    const response = await stub.fetch('https://deadline/' + room.room_code)
    if (response.ok) return
    if (response.status === 409) ensureOpen(await new Rooms(env.DB).find(room.room_code))
  } catch (error) {
    if (error instanceof Failure) throw error
  }
  console.error('Room alarm unavailable', { roomId: room.id })
  throw new Failure(503, 'ALARM_UNAVAILABLE', '無法排程會議結束時間，請稍後再試。')
}

export class RoomDeadline {
  constructor(
    private state: DurableObjectState,
    private env: Env
  ) {}

  private async arm(at: number) {
    // A late join request or a retry must not overwrite an earlier webhook alarm.
    // On early wake-up we read the current deadline from D1 again.
    const storage = this.state.storage
    const pending = await storage.getAlarm()
    if (pending !== null && pending > Date.now() && pending < at) return
    await storage.setAlarm(at)
  }

  async fetch(request: Request) {
    const code = new URL(request.url).pathname.slice(1)
    const room = await new Rooms(this.env.DB).find(code)
    if (!isOpen(room)) return new Response(null, { status: 409 })
    await this.state.storage.put('code', code)
    await this.arm(nextAlarm(room))
    return new Response(null, { status: 204 })
  }

  async alarm() {
    const storage = this.state.storage
    const code = await storage.get<string>('code')
    if (!code) return
    try {
      const rooms = new Rooms(this.env.DB)
      let room = await rooms.find(code)
      if (room.status === 'open') room = await reconcileStart(this.env, room)
      if (room.status === 'ended') return storage.deleteAll()
      const at = nextAlarm(room)
      if (at > Date.now()) return await this.arm(at)
      if (room.status === 'open') await expireRoom(this.env, room)
      else await cleanup(this.env, room)
      const current = await rooms.find(code)
      if (current.status === 'ended') return storage.deleteAll()
      await this.arm(nextAlarm(current))
    } catch (error) {
      if (error instanceof Failure && error.code === 'NOT_FOUND') return storage.deleteAll()
      const failures = (await storage.get<number>('failures')) ?? 0
      const retry = Date.now() + backoff(failures)
      console.error('Room alarm retry', { failures, retry })
      await storage.put('failures', failures + 1)
      await this.arm(retry)
    }
  }
}
