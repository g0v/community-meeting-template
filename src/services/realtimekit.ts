import type { Env } from '../env'
import { configError, Failure } from '../common'

export class RejectedCreation extends Failure {}

const busyMessage = '會議服務忙碌中，請稍後再試。'

export const remoteTitle = (room: { id: string; title: string }) => `[${room.id}] ${room.title}`

const invalid = () => new Failure(502, 'UPSTREAM', '會議服務回應異常。')
function identifier(value: unknown) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) throw invalid()
  return value
}
function token(data: Record<string, unknown>) {
  if (typeof data.token !== 'string' || !data.token.trim()) throw invalid()
  return data.token
}
export class RealtimeKit {
  private base: string
  constructor(private env: Env) {
    const { CLOUDFLARE_ACCOUNT_ID: account, REALTIMEKIT_APP_ID: app } = env
    if (!account || !app || !env.CLOUDFLARE_API_TOKEN) throw configError()
    this.base = `https://api.cloudflare.com/client/v4/accounts/${identifier(account)}/realtime/kit/${identifier(app)}`
  }

  private async call(operation: string, path: string, method = 'GET', body?: object) {
    const started = Date.now()
    let signal: AbortSignal | undefined
    let status: number | undefined
    try {
      signal = AbortSignal.timeout(8000)
      const res = await fetch(this.base + path, {
        method,
        // This Workers compatibility date requires manual redirect handling.
        redirect: 'manual',
        signal,
        headers: {
          Authorization: 'Bearer ' + this.env.CLOUDFLARE_API_TOKEN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      })
      status = res.status
      if (res.status >= 300 && res.status < 400) throw invalid()
      const creating = operation === 'create' || operation === 'add'
      if (creating && res.status === 429)
        throw new RejectedCreation(503, 'UPSTREAM_BUSY', busyMessage)
      if (res.status === 429 || res.status >= 500)
        throw new Failure(503, 'UPSTREAM_BUSY', busyMessage)
      const result = await res.json<{
        success?: boolean
        data?: Record<string, unknown>
        paging?: { total_count?: number }
        error?: { code?: number }
      }>()
      if (
        creating &&
        [400, 401, 403].includes(res.status) &&
        result.success === false &&
        result.error?.code === res.status
      )
        throw new RejectedCreation(502, 'UPSTREAM', '會議服務拒絕建立資源。')
      if (!res.ok || result.success !== true) throw invalid()
      const data = operation === 'kick-all' ? {} : result.data
      if (!data || typeof data !== 'object') throw invalid()
      return { data, totalCount: result.paging?.total_count }
    } catch (error) {
      // Raw exceptions can include URLs or authorization header values.
      console.error('RealtimeKit request failed', {
        operation,
        stage: !signal ? 'setup' : status === undefined ? 'fetch' : 'response',
        elapsedMs: Date.now() - started,
        timedOut: signal?.aborted ?? false,
        upstreamStatus: status ?? null,
        errorType:
          error instanceof Failure ? error.code : error instanceof Error ? error.name : 'Unknown',
      })
      if (error instanceof Failure) throw error
      if (error instanceof SyntaxError) throw invalid()
      throw new Failure(503, 'UNAVAILABLE', '無法連線至會議服務，請稍後再試。')
    }
  }
  async create(title: string) {
    const { data } = await this.call('create', '/meetings', 'POST', {
      title,
      persist_chat: false,
      record_on_start: false,
    })
    return identifier(data.id)
  }
  async lookup(room: { id: string; title: string }) {
    const { data, totalCount } = await this.call(
      'lookup',
      '/meetings?search=' + encodeURIComponent(room.id)
    )
    if (totalCount !== 1) throw invalid()
    if (!Array.isArray(data) || data.length !== 1 || data[0]?.title !== remoteTitle(room))
      throw invalid()
    return identifier(data[0].id)
  }
  async get(id: string) {
    const { data } = await this.call('get', '/meetings/' + identifier(id))
    if (data.id !== id || !['ACTIVE', 'INACTIVE'].includes(String(data.status))) throw invalid()
    return data.status
  }
  async add(meeting: string, name: string, preset: string, expires_on: string, attempt: string) {
    const { data } = await this.call(
      'add',
      `/meetings/${identifier(meeting)}/participants`,
      'POST',
      {
        name,
        preset_name: preset,
        custom_participant_id: attempt,
        token: { expires_on },
      }
    )
    return { id: identifier(data.id), token: token(data) }
  }
  async recover(meeting: string, attempt: string, preset: string) {
    const { data } = await this.call(
      'participants',
      `/meetings/${identifier(meeting)}/participants`
    )
    if (!Array.isArray(data)) throw invalid()
    const matches = data.filter(
      p => p?.custom_participant_id === attempt && p.preset_name === preset
    )
    if (matches.length !== 1)
      throw new Failure(503, 'PARTICIPANT_PENDING', '尚未確認參與資格，請稍後重試或聯絡管理者。')
    return identifier(matches[0].id)
  }
  async refresh(meeting: string, id: string, expires_on: string) {
    const { data } = await this.call(
      'refresh',
      `/meetings/${identifier(meeting)}/participants/${identifier(id)}/token`,
      'POST',
      { expires_on }
    )
    return { id, token: token(data) }
  }
  async deactivate(id: string) {
    const { data } = await this.call('deactivate', '/meetings/' + identifier(id), 'PATCH', {
      status: 'INACTIVE',
    })
    if (data.id !== id || data.status !== 'INACTIVE') throw invalid()
  }
  async firstStart(id: string) {
    const { data, totalCount } = await this.call(
      'first-session',
      `/sessions?associated_id=${identifier(id)}&sort_by=createdAt&sort_order=ASC&per_page=1`
    )
    if (!Array.isArray(data.sessions)) throw invalid()
    if (!data.sessions.length && totalCount === 0) return null
    const first = data.sessions[0]
    const time = Date.parse(first?.started_at)
    if (first?.associated_id !== id || !Number.isFinite(time) || time > Date.now() + 1000)
      throw invalid()
    return time
  }
  private async live(id: string) {
    const { data, totalCount } = await this.call(
      'live',
      `/sessions?associated_id=${identifier(id)}&status=LIVE`
    )
    const sessions = data.sessions
    if (!Array.isArray(sessions) || totalCount !== sessions.length) throw invalid()
    let total = 0
    for (const session of sessions) {
      if (session?.associated_id !== id || session.status !== 'LIVE') throw invalid()
      const count = session.live_participants
      if (!Number.isSafeInteger(count) || count < 0) throw invalid()
      total += count
    }
    return total
  }
  async end(id: string) {
    if ((await this.get(id)) !== 'INACTIVE') await this.deactivate(id)
    if ((await this.get(id)) !== 'INACTIVE') throw invalid()
    if (await this.live(id)) {
      await this.call(
        'kick-all',
        '/meetings/' + identifier(id) + '/active-session/kick-all',
        'POST'
      )
      if (await this.live(id)) throw new Failure(503, 'STILL_LIVE', '仍有人在線，請重試結束會議。')
    }
  }
}
