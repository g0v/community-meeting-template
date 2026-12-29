import { startPreview } from './preview'
import { el, post, verify } from './shared'
import { startRealtime } from './realtime'
import { setRoomPhase, stage } from './room-view'

const code = location.pathname.split('/')[2]
const notice = el('#notice')
const end = document.querySelector<HTMLButtonElement>('#end')
let ending = false
let cleanup: (() => void) | undefined
let seat: string | undefined
let releasing = false

async function releaseSeat() {
  if (!seat || releasing) return
  releasing = true
  try {
    await post('/' + code + '/leave', { seat }, true)
    seat = undefined
  } catch (error) {
    if (!(error instanceof Error)) throw error
    notice.textContent = '未能確認釋出名額。'
  } finally {
    releasing = false
  }
}

el('#copy').onclick = async () => {
  const link = location.origin + '/room/' + code
  try {
    await navigator.clipboard.writeText(link)
    notice.textContent = '已複製邀請連結。'
  } catch {
    window.prompt('請複製邀請連結', link)
  }
}

if (end) {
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
}

window.addEventListener('pagehide', () => {
  cleanup?.()
  void releaseSeat()
})
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload()
})

const challenge = document.querySelector<HTMLElement>('#challenge')
if (challenge) {
  const retry = el('#retry')
  const progress = el('#progress')
  const feedback = el('#feedback')
  retry.onclick = () => location.reload()
  let name = challenge.dataset.host === 'true' ? '主持人' : '訪客'
  try {
    const key = 'name-' + code
    name = sessionStorage.getItem(key) || name
  } catch {
    /* Storage is optional */
  }

  function leave() {
    cleanup?.()
    cleanup = undefined
    void releaseSeat()
    if (ending) return
    setRoomPhase('left')
    progress.textContent = '已離開會議'
    retry.textContent = '重新加入'
    retry.hidden = false
  }

  async function setup(proof: string) {
    const data = { name, challenge: proof }
    const path = '/' + code + '/join'
    if (document.querySelector('#preview')) {
      const result = await post<{ mode: string; name: string; host: boolean }>(path, data)
      if (result.mode !== 'preview') throw new Error('模式已變更，請重新整理。')
      cleanup = startPreview(code, result.name, result.host, leave)
      setRoomPhase('preview')
      return
    }
    cleanup = await startRealtime(
      stage,
      async () => {
        const { token, seat: admission } = await post<{ token: string; seat?: string }>(path, data)
        seat = admission
        return token
      },
      phase => {
        if (phase === 'left') {
          cleanup = undefined
          leave()
        } else {
          setRoomPhase(phase)
        }
      }
    )
  }

  let started = false
  function failed(message: string) {
    progress.hidden = true
    feedback.textContent = message
    retry.hidden = false
  }
  function verificationFailed() {
    if (!started) failed('無法完成驗證，請檢查網路並重新載入。')
  }
  verify(
    'join',
    async proof => {
      if (started) return
      started = true
      challenge.hidden = true
      feedback.textContent = ''
      retry.hidden = true
      progress.hidden = false
      try {
        await setup(proof)
      } catch (error) {
        void releaseSeat()
        el('#room-message').hidden = false
        stage.hidden = true
        failed(error instanceof Error ? error.message : '無法載入影音設定，請重新載入。')
      }
    },
    verificationFailed,
    verificationFailed
  )
}
