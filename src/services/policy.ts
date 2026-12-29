import { Failure } from '../common'
import type { Env } from '../env'

export function resolveResourcePolicy(env: Env) {
  function limit(key: keyof Env) {
    const duration = key === 'MEETING_MAX_DURATION_SECONDS'
    const minimum = duration ? 1 : 0
    const value = env[key]
    if (value === undefined) return duration ? 86400 : 0
    if (
      (typeof value !== 'string' && typeof value !== 'number') ||
      !/^[0-9]+$/.test(String(value)) ||
      Number(value) < minimum ||
      Number(value) > 2147483647
    )
      throw new Failure(503, 'CONFIG', `資源限制 ${key} 必須是 ${minimum} 到 2147483647 的整數。`)
    return Number(value)
  }
  return {
    meeting: {
      maxDurationSeconds: limit('MEETING_MAX_DURATION_SECONDS'),
      maxParticipantIdentities: limit('MEETING_MAX_PARTICIPANT_IDENTITIES'),
    },
    global: {
      maxActiveRooms: limit('GLOBAL_MAX_ACTIVE_ROOMS'),
      maxRoomsPerDay: limit('GLOBAL_MAX_ROOMS_PER_DAY'),
    },
  }
}
export type ResourcePolicy = ReturnType<typeof resolveResourcePolicy>
