import type { Env } from '../env'
import { Failure } from '../common'
import { Rooms, ensureOpen, isOpen, type Room } from './rooms'
import { backoff, cleanup } from './cleanup'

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

  async fetch(request: Request) {
    const code = new URL(request.url).pathname.slice(1)
    const room = await new Rooms(this.env.DB).find(code)
    if (!isOpen(room)) return new Response(null, { status: 409 })
    await this.state.storage.put('code', code)
    await this.state.storage.setAlarm(room.expires_at)
    return new Response(null, { status: 204 })
  }

  async alarm() {
    const storage = this.state.storage
    const code = await storage.get<string>('code')
    if (!code) return
    try {
      const room = await new Rooms(this.env.DB).find(code)
      if (room.status === 'ended') return storage.deleteAll()
      const at = room.status === 'open' ? room.expires_at : room.retry_at
      if (at > Date.now()) return await storage.setAlarm(at)
      await cleanup(this.env, room)
      await storage.deleteAll()
    } catch (error) {
      if (error instanceof Failure && error.code === 'NOT_FOUND') return storage.deleteAll()
      const failures = (await storage.get<number>('failures')) ?? 0
      const retry = Date.now() + backoff(failures)
      console.error('Room alarm retry', { failures, retry })
      await storage.put('failures', failures + 1)
      await storage.setAlarm(retry)
    }
  }
}
