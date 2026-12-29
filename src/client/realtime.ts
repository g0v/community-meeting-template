export type MeetingPhase = 'setup' | 'connecting' | 'connected' | 'disconnected' | 'reconnecting' | 'failed' | 'left' | 'expired' | 'unavailable'

const roomPrefix = /^\[[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\] /i

// SDK methods use private fields and must run on the original instance.
function withDisplayValue<T extends object, K extends keyof T>(source: T, key: K, read: () => T[K]): T {
  return new Proxy(source, {
    get(target, property) {
      if (property === key) return read()
      const value = Reflect.get(target, property)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

export async function loadClient() {
  const [{ default: Client }, ui] = await Promise.all([import('@cloudflare/realtimekit'), import('@cloudflare/realtimekit-ui/loader')])
  await ui.defineCustomElements()
  let timer: number | undefined
  try {
    await Promise.race([
      customElements.whenDefined('rtk-meeting'),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error('無法載入會議元件，請重新整理。')), 10000)
      }),
    ])
  } finally {
    window.clearTimeout(timer)
  }
  return Client
}

export async function startRealtime(
  container: HTMLElement,
  Client: Awaited<ReturnType<typeof loadClient>>,
  token: string,
  onPhase: (phase: MeetingPhase) => void,
  roomPath: string,
  setupDeadline: number
) {
  try {
    const meeting = await Client.init({
      authToken: token,
      defaults: { audio: false, video: false },
    })
    // Setup reads metadata directly. The in-call title also listens for remote updates.
    const meta = withDisplayValue(meeting.meta, 'meetingTitle', () =>
      meeting.meta.meetingTitle?.replace(roomPrefix, '')
    )
    const displayTitle = (update: { meetingTitle: string }) => {
      update.meetingTitle = update.meetingTitle.replace(roomPrefix, '')
    }
    const element = document.createElement('rtk-meeting') as HTMLElement & { meeting: typeof meeting }
    element.setAttribute('show-setup-screen', 'true')
    element.setAttribute('leave-on-unmount', 'true')

    let inSetup = true
    let deadlineTimer: number
    const stopSetup = () => {
      inSetup = false
      window.clearTimeout(deadlineTimer)
    }
    const joined = () => {
      stopSetup()
      onPhase('connected')
    }
    // The SDK connects its socket before the user presses Join.
    const checkRoom = async () => {
      if (!inSetup) return false
      try {
        const response = await fetch(roomPath, { cache: 'no-store', signal: AbortSignal.timeout(6000) })
        if (!inSetup) return false
        if ([404, 409, 410].includes(response.status)) {
          cleanup()
          onPhase('expired')
          return false
        }
        const remaining = Number(response.headers.get('X-Room-Remaining-Ms'))
        if (!response.ok || !Number.isFinite(remaining) || remaining <= 0) throw new Error()
        // Another participant may have started the meeting during setup.
        watchDeadline(remaining)
        return true
      } catch {
        if (inSetup) {
          cleanup()
          onPhase('unavailable')
        }
        return false
      }
    }
    const watchDeadline = (delay: number) => {
      window.clearTimeout(deadlineTimer)
      deadlineTimer = window.setTimeout(checkRoom, Math.min(2147483647, Math.max(0, delay)))
    }
    const join = async () => {
      if (await checkRoom() && inSetup) await meeting.join()
    }
    const connection = ({ state }: { state: string }) => {
      switch (state) {
        case 'connected':
          if (!inSetup) onPhase('connected')
          break
        case 'disconnected':
        case 'reconnecting':
        case 'failed':
          onPhase(state)
          break
        default:
          onPhase('connecting')
      }
    }
    const left = () => {
      cleanup()
      onPhase('left')
    }
    const cleanup = () => {
      stopSetup()
      meeting.self.off('roomJoined', joined)
      meeting.self.off('roomLeft', left)
      meeting.meta.off('socketConnectionUpdate', connection)
      meeting.meta.off('meetingTitleUpdate', displayTitle)
      element.remove()
    }

    try {
      meeting.self.on('roomJoined', joined)
      meeting.self.on('roomLeft', left)
      meeting.meta.on('socketConnectionUpdate', connection)
      meeting.meta.on('meetingTitleUpdate', displayTitle)
      onPhase('setup')
      container.append(element)
      const display = withDisplayValue(meeting, 'meta', () => meta)
      element.meeting = withDisplayValue(display, 'join', () => join)
      watchDeadline(setupDeadline - performance.now())
      return cleanup
    } catch (error) {
      cleanup()
      throw error
    }
  } catch {
    throw new Error('影音初始化失敗，請確認裝置權限、網路及瀏覽器支援。')
  }
}
