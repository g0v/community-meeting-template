import { Failure } from '../common'
import type { Env } from '../env'

export function resolveResourcePolicy(env: Env) {
  function limit(key: keyof Env, fallback = 0) {
    const minimum = fallback > 0 ? 1 : 0
    const value = env[key]
    if (value === undefined) return fallback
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
    idleTimeoutSeconds: limit('MEETING_IDLE_TIMEOUT_SECONDS', 600),
    meeting: {
      maxDurationSeconds: limit('MEETING_MAX_DURATION_SECONDS', 86400),
      maxParticipantIdentities: limit('MEETING_MAX_PARTICIPANT_IDENTITIES'),
    },
    global: {
      maxActiveRooms: limit('GLOBAL_MAX_ACTIVE_ROOMS'),
      maxRoomsPerDay: limit('GLOBAL_MAX_ROOMS_PER_DAY'),
    },
  }
}
export type ResourcePolicy = ReturnType<typeof resolveResourcePolicy>
