import { isPreviewMeeting, pendingMeetingId, previewMeetingId } from './meeting-id'
import { Failure, hash, random, roomCode } from '../common'
import type { ResourcePolicy } from './policy'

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
  max_duration_seconds: number
  max_participant_identities: number
  started_at: number | null
  retry_at: number
  failures: number
  ended_at: number | null
}
export function isOpen(room: Room) {
  return room.status === 'open' && room.expires_at > Date.now()
}
export function ensureOpen(room: Room) {
  if (room.status === 'ended') throw new Failure(410, 'ENDED', '會議已結束。')
  if (room.expires_at <= Date.now()) throw new Failure(410, 'EXPIRED', '會議連結已過期。')
  if (room.status === 'closing') throw new Failure(409, 'CLOSING', '正在關閉會議，請稍後再試。')
}
export async function isHost(room: Room, credential?: string) {
  return !!credential && (await hash(credential)) === room.host_token_hash
}
export function summary(room: Room) {
  return { roomCode: room.room_code, title: room.title, expiresAt: room.expires_at }
}

export class Rooms {
  constructor(private db: D1Database) {}
  async create(title: string, { meeting, global, idleTimeoutSeconds }: ResourcePolicy, preview: boolean) {
    const duration = meeting.maxDurationSeconds
    const credential = random()
    const id = crypto.randomUUID()
    const code = roomCode()
    // A pending room is a non-joinable closing row with a unique local marker.
    // The trigger charges the UTC day only if this statement actually inserts.
    const insert = this.db
      .prepare(
        `
      INSERT INTO rooms(id,room_code,meeting_id,title,host_token_hash,status,created_at,
        updated_at,started_at,expires_at,max_duration_seconds,max_participant_identities,retry_at)
      SELECT ?,?,?,?,?,?,t,t,NULL,t+?,?,?,t+60000 FROM
        (SELECT CAST(unixepoch('subsec')*1000 AS INTEGER) AS t)
      WHERE (?=0 OR (SELECT count(*) FROM rooms WHERE status <> 'ended') < ?)
        AND (?=0 OR coalesce((SELECT accepted FROM daily_rooms WHERE day=date(t/1000,'unixepoch')),0) < ?)
      RETURNING *`
      )
      .bind(
        id,
        code,
        preview ? previewMeetingId(id) : pendingMeetingId(id),
        title,
        await hash(credential),
        preview ? 'open' : 'closing',
        idleTimeoutSeconds * 1000,
        duration,
        meeting.maxParticipantIdentities,
        global.maxActiveRooms,
        global.maxActiveRooms,
        global.maxRoomsPerDay,
        global.maxRoomsPerDay
      )
    let row: Room | null
    let activeFull = global.maxActiveRooms > 0
    if (global.maxActiveRooms && global.maxRoomsPerDay) {
      // Diagnose the active limit in the same transaction, without rereading the UTC day.
      const [created, blocked] = await this.db.batch<Room>([
        insert,
        this.db
          .prepare(
            `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM rooms WHERE id=?)
            AND (SELECT count(*) FROM rooms WHERE status <> 'ended') >= ?`
          )
          .bind(id, global.maxActiveRooms),
      ])
      row = created.results[0]
      activeFull = blocked.results.length > 0
    } else {
      row = await insert.first<Room>()
    }
    if (!row) {
      if (!activeFull)
        throw new Failure(
          429,
          'DAILY_ROOM_LIMIT_EXCEEDED',
          '今日建房配額已用完，請於 UTC 午夜後再試。'
        )
      throw new Failure(429, 'ACTIVE_ROOM_LIMIT_EXCEEDED', '全站開房數已達上限，請稍後再試。')
    }
    return { row, code, credential }
  }
  async open(room: Room, meeting: string) {
    if (room.meeting_id !== pendingMeetingId(room.id)) throw new Error('Missing reservation')
    const result = await this.db
      .prepare(
        `UPDATE rooms SET meeting_id=?,status='open',updated_at=?,retry_at=0
      WHERE id=? AND status='closing' AND meeting_id=? AND expires_at>?`
      )
      .bind(meeting, Date.now(), room.id, room.meeting_id, Date.now())
      .run()
    if (!result.meta.changes) throw new Failure(503, 'CREATE_FAILED', '無法開放會議。')
  }
  async find(code: string) {
    const row =
      /^[a-f0-9]{20}$/.test(code) &&
      (await this.db.prepare('SELECT * FROM rooms WHERE room_code = ?').bind(code).first<Room>())
    if (!row) throw new Failure(404, 'NOT_FOUND', '找不到會議，請確認代碼。')
    return row
  }
  async start(meeting: string, startedAt: number) {
    // Retried events must be able to repair a failed alarm. Never extend a started room.
    return this.db
      .prepare(
        `UPDATE rooms SET started_at=?, expires_at=?+max_duration_seconds*1000, updated_at=?
         WHERE meeting_id=? AND status='open' AND max_duration_seconds>0
           AND created_at<=?+1000 AND ?<expires_at
           AND (started_at IS NULL OR (started_at>=? AND started_at<>created_at))
         RETURNING *`
      )
      .bind(startedAt, startedAt, Date.now(), meeting, startedAt, startedAt, startedAt)
      .first<Room>()
  }
  async closing(id: string, meeting: string, expectedExpiry: number | null = null) {
    return this.db
      .prepare(
        `UPDATE rooms SET status='closing',meeting_id=?,updated_at=?
      WHERE id=? AND status<>'ended' AND (meeting_id=? OR meeting_id=?)
        AND (? IS NULL OR (status='open' AND expires_at=?))
      RETURNING *`
      )
      .bind(meeting, Date.now(), id, meeting, pendingMeetingId(id), expectedExpiry, expectedExpiry)
      .first<Room>()
  }
  async attachPending(id: string, meeting: string) {
    const result = await this.db
      .prepare("UPDATE rooms SET meeting_id=? WHERE id=? AND status='closing' AND meeting_id=?")
      .bind(meeting, id, pendingMeetingId(id))
      .run()
    return result.meta.changes > 0
  }
  async retryCleanup(id: string, meeting: string, retry: number) {
    await this.db
      .prepare(
        `UPDATE rooms SET retry_at=?,failures=failures+1
        WHERE id=? AND status='closing' AND meeting_id=?`
      )
      .bind(retry, id, meeting)
      .run()
  }
  async dueForCleanup(status: 'open' | 'closing', now: number) {
    const column = status === 'open' ? 'expires_at' : 'retry_at'
    const { results } = await this.db
      .prepare(`SELECT * FROM rooms WHERE status=? AND ${column}<=? ORDER BY ${column} LIMIT 3`)
      .bind(status, now)
      .all<Room>()
    return results
  }
  async ended(id: string, meeting: string) {
    const now = Date.now()
    await this.db
      .prepare(
        "UPDATE rooms SET status='ended',updated_at=?,ended_at=? WHERE id=? AND status='closing' AND meeting_id=?"
      )
      .bind(now, now, id, meeting)
      .run()
  }
  async reserve(room: Room, identity: string, preset: string) {
    const now = "CAST(unixepoch('subsec')*1000 AS INTEGER)"
    // The lease serializes requests for one identity. It never frees a seat.
    // Preview identities have no remote participant ID, even after a successful join.
    const [previous, admission, current] = await this.db.batch([
      this.db
        .prepare('SELECT 1 FROM participants WHERE room_id=? AND identity_hash=?')
        .bind(room.id, identity),
      this.db
        .prepare(
          `INSERT INTO participants(room_id,identity_hash,lease_until,preset)
        SELECT id,?,${now}+30000,? FROM rooms WHERE id=? AND status='open' AND expires_at>${now}
        AND (max_participant_identities=0
          OR EXISTS(SELECT 1 FROM participants WHERE room_id=rooms.id AND identity_hash=?)
          OR (SELECT count(*) FROM participants WHERE room_id=rooms.id)<max_participant_identities)
        ON CONFLICT(room_id,identity_hash) DO UPDATE SET lease_until=excluded.lease_until
        WHERE participants.lease_until<=${now}
        RETURNING participant_id,attempt_id,preset,lease_until`
        )
        .bind(identity, preset, room.id, identity),
      this.db.prepare('SELECT * FROM rooms WHERE id=?').bind(room.id),
    ])
    if (!current.results.length) throw new Failure(404, 'NOT_FOUND', '找不到會議，請確認代碼。')
    const active = current.results[0] as unknown as Room
    ensureOpen(active)
    const row = admission.results[0] as {
      participant_id: string | null
      attempt_id: string | null
      preset: string
      lease_until: number
    }
    const isNew = previous.results.length === 0
    if (!row) {
      if (!isNew) throw new Failure(409, 'BUSY', '加入請求處理中，請稍後再試。')
      throw new Failure(
        409,
        'PARTICIPANT_IDENTITY_LIMIT_EXCEEDED',
        '會議參與資格已滿，離開後不會釋出資格。'
      )
    }
    const lease = row.lease_until
    if (row.preset !== preset)
      throw new Failure(409, 'PRESET_CHANGED', '會議角色設定已變更，請聯絡管理者。')
    const finish = async (id: string | null) => {
      const result = await this.db
        .prepare(
          `UPDATE participants SET participant_id=?,lease_until=?
          WHERE room_id=? AND identity_hash=? AND lease_until=?`
        )
        .bind(id, Date.now() + 1500, room.id, identity, lease)
        .run()
      if (!result.meta.changes) throw new Failure(409, 'BUSY', '加入請求已逾時，請重新載入。')
    }
    const existingPreview = !isNew && isPreviewMeeting(active.meeting_id)
    let startedAttempt = false
    return {
      room: active,
      finish,
      participant: row.participant_id,
      attempt: row.attempt_id,
      begin: async () => {
        const attempt = crypto.randomUUID()
        const result = await this.db
          .prepare(
            `UPDATE participants SET attempt_id=?
          WHERE room_id=? AND identity_hash=? AND lease_until=? AND attempt_id IS NULL
          AND EXISTS(SELECT 1 FROM rooms WHERE id=? AND status='open' AND expires_at>?)`
          )
          .bind(attempt, room.id, identity, lease, room.id, Date.now())
          .run()
        if (!result.meta.changes) throw new Failure(409, 'BUSY', '無法加入，請重新載入。')
        startedAttempt = true
        return attempt
      },
      fail: async (id: string | null, rejected: boolean) => {
        if (id || existingPreview || row.attempt_id) return finish(id)
        if (startedAttempt && !rejected) return finish(null)
        await this.db
          .prepare(
            `DELETE FROM participants WHERE room_id=? AND identity_hash=?
          AND lease_until=? AND participant_id IS NULL`
          )
          .bind(room.id, identity, lease)
          .run()
      },
    }
  }
}
