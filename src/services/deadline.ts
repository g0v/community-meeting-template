import { Failure } from '../common'
import type { Env } from '../env'
import { end, Rooms } from './rooms'

export class MeetingDeadline {
  constructor(
    private state: DurableObjectState,
    private env: Env
  ) {}

  async fetch(request: Request) {
    // Only this Worker has the namespace binding. Every join sends the same persisted deadline.
    const { code, deadline } = await request.json<{
      readonly code: string
      readonly deadline: number
    }>()
    await this.state.storage.put('code', code)
    await this.state.storage.setAlarm(deadline)
    return new Response(null, { status: 204 })
  }

  async alarm() {
    const code = await this.state.storage.get<string>('code')
    if (!code) return
    const room = await new Rooms(this.env.DB).find(code)
    await end(this.env, room)
    await this.state.storage.delete('code')
  }
}

export async function scheduleDeadline(
  env: Env,
  room: {
    readonly id: string
    readonly room_code: string
    readonly expires_at: number
  }
) {
  const timer = env.MEETING_DEADLINE.get(env.MEETING_DEADLINE.idFromName(room.id))
  const response = await timer.fetch('https://meeting-deadline.internal/', {
    method: 'POST',
    body: JSON.stringify({ code: room.room_code, deadline: room.expires_at }),
  })
  if (!response.ok) {
    throw new Failure(503, 'DEADLINE_UNAVAILABLE', '暫時無法啟動視訊會議，請稍後再試。')
  }
}
