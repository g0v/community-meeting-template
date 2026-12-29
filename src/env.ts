export interface Env {
  DB: D1Database
  LIMIT: RateLimit
  CREATE_LIMIT: RateLimit
  LOCAL_PREVIEW?: string
  APP_NAME: string
  ROOM_TTL_HOURS: string
  PARTICIPANT_TOKEN_TTL_HOURS: string
  MEETING_MAX_MINUTES?: string
  MEETING_MAX_PARTICIPANTS?: string
  MEETING_DEADLINE: DurableObjectNamespace
  CLOUDFLARE_ACCOUNT_ID: string
  CLOUDFLARE_API_TOKEN: string
  REALTIMEKIT_APP_ID: string
  REALTIMEKIT_HOST_PRESET: string
  REALTIMEKIT_PARTICIPANT_PRESET: string
  TURNSTILE_SITE_KEY: string
  TURNSTILE_SECRET_KEY: string
}
export type App = { Bindings: Env }
