import { startPreview } from './preview'
import { el, post, verify } from './shared'
import { loadClient, startRealtime, type MeetingPhase } from './realtime'
import { setRoomPhase, stage } from './room-view'

const code = location.pathname.split('/')[2]
const notice = el('#notice')
const deadline = document.querySelector<HTMLElement>('#room-deadline')
const waiting = deadline?.dataset.waiting === 'true'
if (deadline) {
  const until = new Date(Number(deadline.dataset.until)).toLocaleTimeString('zh-TW', { hour12: false })
  deadline.textContent = waiting ? `若到 ${until} 仍無人入會，房間將自動關閉。` : `預計 ${until} 結束。`
}
const end = document.querySelector<HTMLButtonElement>('#end')
let ending = false
let cleanup: (() => void) | undefined

el('#copy').onclick = async () => {
  const link = location.origin + '/room/' + code
  try {
    await navigator.clipboard.writeText(link)
    notice.textContent = '已複製邀請連結。'
  } catch {
    window.prompt('請複製邀請連結', link)
  }
}

if (end)
  end.onclick = async () => {
    if (ending || !confirm('要移除所有參與者並永久關閉這間會議室嗎？')) return
    ending = end.disabled = true
    notice.textContent = '正在關閉會議…'
    try {
      await post('/' + code + '/end', {})
      cleanup?.()
      location.replace('/')
    } catch (error) {
      notice.textContent = (error instanceof Error ? error.message : '') + ' 尚未確認結束，請重試。'
      ending = end.disabled = false
    }
  }

window.addEventListener('pagehide', () => cleanup?.())
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload()
})

const challenge = document.querySelector<HTMLElement>('#challenge')
if (challenge) {
  const [navigation] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
  const setupDeadline = (navigation?.responseStart ?? performance.now()) + Number(challenge.dataset.remaining)
  const retry = el('#retry')
  const progress = el('#progress')
  const feedback = el('#feedback')
  retry.onclick = () => location.reload()
  const name = challenge.dataset.host === 'true' ? '主持人' : '訪客'
  const preview = document.querySelector('#preview')
  // Preload during verification, but reserve a participant only after the SDK is ready.
  const client = preview ? null : loadClient().catch(() => null)
  let slowTimer: number

  function showProgress(message: string) {
    window.clearTimeout(slowTimer)
    progress.textContent = message
    progress.hidden = false
    feedback.textContent = ''
    retry.hidden = true
    slowTimer = window.setTimeout(() => {
      feedback.textContent = '這一步花的時間較長，可以繼續等待或重新載入。'
      retry.hidden = false
    }, 15000)
  }

  function leave() {
    cleanup?.()
    cleanup = undefined
    if (ending) return
    setRoomPhase('left')
    progress.textContent = '已離開會議'
    retry.textContent = '重新加入'
    retry.hidden = false
  }

  async function setup(proof: string) {
    const data = { name, challenge: proof }
    const path = '/' + code + '/join'
    if (!client) {
      showProgress('正在準備本機預覽…')
      const result = await post<{ mode: string; name: string; host: boolean }>(path, data)
      if (result.mode !== 'preview') throw new Error('模式已變更，請重新整理。')
      cleanup = startPreview(code, result.name, result.host, leave)
      if (waiting) deadline?.remove()
      setRoomPhase('preview')
      return
    }
    showProgress('正在載入會議元件…')
    const Client = await client
    if (!Client) throw new Error('無法載入會議元件，請重新載入。')
    showProgress('正在取得入會憑證…')
    const { token } = await post<{ token: string }>(path, data)
    showProgress('正在初始化影音…')
    const onPhase = (phase: MeetingPhase) => {
      if (waiting && phase === 'connected') deadline?.remove()
      if (phase === 'expired' || phase === 'unavailable') {
        cleanup = undefined
        setRoomPhase(phase)
        deadline?.remove()
        progress.textContent = phase === 'expired' ? '會議已到期或已關閉。' : '無法確認房間狀態，請重新載入。'
        retry.hidden = phase === 'expired'
      } else if (phase === 'left') {
        cleanup = undefined
        leave()
      } else {
        setRoomPhase(phase)
      }
    }
    cleanup = await startRealtime(stage, Client, token, onPhase, '/api/rooms/' + code, setupDeadline)
  }

  let started = false
  function failed(message: string) {
    window.clearTimeout(slowTimer)
    progress.hidden = true
    feedback.textContent = message
    retry.hidden = false
  }
  function verificationFailed() {
    if (!started) failed('無法完成驗證，請檢查網路並重新載入。')
  }
  showProgress('正在驗證身分…')
  verify('join', async proof => {
    if (started) return
    started = true
    challenge.hidden = true
    try {
      await setup(proof)
      window.clearTimeout(slowTimer)
      feedback.textContent = ''
    } catch (error) {
      el('#room-message').hidden = false
      stage.hidden = true
      failed(error instanceof Error ? error.message : '無法載入影音設定，請重新載入。')
    }
  }, verificationFailed, verificationFailed)
}
