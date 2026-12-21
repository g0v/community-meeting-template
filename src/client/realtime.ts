export type MeetingPhase = 'setup' | 'connecting' | 'connected' | 'disconnected' | 'reconnecting' | 'failed' | 'left'

async function loadClient() {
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

export async function startRealtime(container: HTMLElement, getToken: () => Promise<string>, onPhase: (phase: MeetingPhase) => void) {
  const Client = await loadClient()
  const token = await getToken()
  try {
    const meeting = await Client.init({
      authToken: token,
      defaults: { audio: false, video: false },
    })
    const element = document.createElement('rtk-meeting') as HTMLElement & { meeting: typeof meeting }
    element.setAttribute('show-setup-screen', 'true')
    element.setAttribute('leave-on-unmount', 'true')

    const joined = () => onPhase('connected')
    const connection = ({ state }: { state: string }) => {
      switch (state) {
        case 'connected':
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
      meeting.self.off('roomJoined', joined)
      meeting.self.off('roomLeft', left)
      meeting.meta.off('socketConnectionUpdate', connection)
      element.remove()
    }

    try {
      meeting.self.on('roomJoined', joined)
      meeting.self.on('roomLeft', left)
      meeting.meta.on('socketConnectionUpdate', connection)
      onPhase('setup')
      container.append(element)
      element.meeting = meeting
      return cleanup
    } catch (error) {
      cleanup()
      throw error
    }
  } catch {
    throw new Error('影音初始化失敗，請確認裝置權限、網路及瀏覽器支援。')
  }
}
