import type { Env } from '../env'
import { configError, Failure } from '../common'

const invalid = () => new Failure(502, 'UPSTREAM', '會議服務回應異常。')
function identifier(value: unknown) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) {
    throw invalid()
  }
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
    this.base = `https://api.cloudflare.com/client/v4/accounts/${identifier(
      account
    )}/realtime/kit/${identifier(app)}/meetings`
  }

  private async call(
    operation: string,
    path: string,
    method = 'GET',
    body?: object
  ): Promise<Record<string, unknown>> {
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
      if (res.status === 429 || res.status >= 500) {
        throw new Failure(503, 'UPSTREAM_BUSY', '會議服務忙碌中，請稍後再試。')
      }
      const result = await res.json<{
        success?: boolean
        data?: Record<string, unknown>
        error?: { code?: number; message?: string }
      }>()
      if (
        res.status === 404 &&
        method === 'GET' &&
        path.endsWith('/active-session') &&
        result.success === false &&
        result.error?.code === 404 &&
        result.error.message?.startsWith('No active session found')
      ) {
        return { live_participants: 0 }
      }
      if (!res.ok || result.success !== true) throw invalid()
      if (path.endsWith('/kick-all') || operation === 'remove') return {}
      if (!result.data || typeof result.data !== 'object') throw invalid()
      return result.data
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
    const data = await this.call('create', '', 'POST', {
      title,
      persist_chat: false,
      record_on_start: false,
    })
    return identifier(data.id)
  }
  async get(id: string) {
    const data = await this.call('get', '/' + identifier(id))
    if (data.id !== id || !['ACTIVE', 'INACTIVE'].includes(String(data.status))) {
      throw invalid()
    }
    return data.status
  }
  async add(meeting: string, name: string, preset: string, expires_on: string) {
    const data = await this.call('add', `/${identifier(meeting)}/participants`, 'POST', {
      name,
      preset_name: preset,
      custom_participant_id: crypto.randomUUID(),
      token: { expires_on },
    })
    return { id: identifier(data.id), token: token(data) }
  }
  async refresh(meeting: string, id: string, expires_on: string) {
    const data = await this.call(
      'refresh',
      `/${identifier(meeting)}/participants/${identifier(id)}/token`,
      'POST',
      { expires_on }
    )
    return { id, token: token(data) }
  }
  async remove(meeting: string, id: string) {
    await this.call('remove', `/${identifier(meeting)}/participants/${identifier(id)}`, 'DELETE')
  }
  async deactivate(id: string) {
    const data = await this.call('deactivate', '/' + identifier(id), 'PATCH', {
      status: 'INACTIVE',
    })
    if (data.id !== id || data.status !== 'INACTIVE') throw invalid()
  }
  private async live(id: string) {
    const data = await this.call('live', '/' + identifier(id) + '/active-session')
    const count = data.live_participants
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
      throw invalid()
    }
    return count
  }
  async end(id: string) {
    if ((await this.get(id)) !== 'INACTIVE') await this.deactivate(id)
    if ((await this.get(id)) !== 'INACTIVE') throw invalid()
    if (await this.live(id)) {
      await this.call('kick-all', '/' + identifier(id) + '/active-session/kick-all', 'POST')
      if (await this.live(id)) {
        throw new Failure(503, 'STILL_LIVE', '仍有人在線，請重試結束會議。')
      }
    }
  }
}
