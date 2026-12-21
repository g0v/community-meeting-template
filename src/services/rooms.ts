import { Failure, hash, random, roomCode } from '../common'

export interface Room {
  id: string
  room_code: string
  meeting_id: string
  title: string
  host_token_hash: string
  status: 'open' | 'closing' | 'ended'
  created_at: number
  updated_at: number
  expires_at: number
  ended_at: number | null
}
export function ensureOpen(room: Room) {
  if (room.status === 'closing') throw new Failure(409, 'CLOSING', '正在關閉會議，請稍後再試。')
  if (room.status === 'ended') throw new Failure(410, 'ENDED', '會議已結束。')
  if (room.expires_at <= Date.now()) throw new Failure(410, 'EXPIRED', '會議連結已過期。')
}
export async function isHost(room: Room, credential?: string) {
  return !!credential && (await hash(credential)) === room.host_token_hash
}
export function summary(room: Room) {
  return { roomCode: room.room_code, title: room.title, expiresAt: room.expires_at }
}

export class Rooms {
  constructor(private db: D1Database) {}
  async create(meeting: string, title: string, ttl: number) {
    const credential = random()
    const now = Date.now()
    const code = roomCode()
    await this.db
      .prepare(
        `INSERT INTO rooms
      (id,room_code,meeting_id,title,host_token_hash,status,created_at,updated_at,expires_at)
      VALUES (?,?,?,?,?,'open',?,?,?)`
      )
      .bind(crypto.randomUUID(), code, meeting, title, await hash(credential), now, now, now + ttl)
      .run()
    return { code, credential }
  }
  async find(code: string) {
    const row = /^[a-f0-9]{20}$/.test(code) && (await this.db.prepare('SELECT * FROM rooms WHERE room_code = ?').bind(code).first<Room>())
    if (!row) throw new Failure(404, 'NOT_FOUND', '找不到會議，請確認代碼。')
    return row
  }
  async closing(id: string) {
    await this.db.prepare("UPDATE rooms SET status='closing',updated_at=? WHERE id=? AND status='open'").bind(Date.now(), id).run()
  }
  async ended(id: string) {
    const now = Date.now()
    await this.db.prepare("UPDATE rooms SET status='ended',updated_at=?,ended_at=? WHERE id=? AND status='closing'").bind(now, now, id).run()
  }
  async reserve(room: Room, identity: string) {
    const now = Date.now()
    const lease = now + 30000
    const row = await this.db
      .prepare(
        `INSERT INTO participants(room_id,identity_hash,lease_until)
      VALUES(?,?,?) ON CONFLICT(room_id,identity_hash) DO UPDATE SET lease_until=excluded.lease_until
      WHERE participants.lease_until <= ? RETURNING participant_id`
      )
      .bind(room.id, identity, lease, now)
      .first<{ participant_id: string | null }>()
    if (!row) throw new Failure(409, 'BUSY', '加入請求處理中，請稍後再試。')
    return {
      participant: row.participant_id,
      finish: async (id: string | null) => {
        await this.db
          .prepare(
            `UPDATE participants SET participant_id=?,lease_until=?
          WHERE room_id=? AND identity_hash=? AND lease_until=?`
          )
          .bind(id, Date.now() + 1500, room.id, identity, lease)
          .run()
      },
    }
  }
}
