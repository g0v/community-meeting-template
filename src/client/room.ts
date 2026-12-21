import { startPreview } from './preview'
import { el, entry, post } from './shared'
import { startRealtime } from './realtime'
import { setRoomPhase, stage } from './room-view'

const code = location.pathname.split('/')[2]
const notice = el('#notice')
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

if (document.querySelector('#entry')) {
  try {
    const key = 'name-' + code
    el<HTMLInputElement>('input[name=name]').value = sessionStorage.getItem(key) || ''
    sessionStorage.removeItem(key)
  } catch {
    /* Storage is optional */
  }
  entry('join', async data => {
    if (document.querySelector('#preview')) {
      const result = await post<{ mode: string; name: string; host: boolean }>('/' + code + '/join', data)
      if (result.mode !== 'preview') throw new Error('模式已變更，請重新整理。')
      cleanup = startPreview(code, result.name, result.host)
      setRoomPhase('preview')
      return
    }
    try {
      cleanup = await startRealtime(
        stage,
        async () => {
          const { token } = await post<{ token: string }>('/' + code + '/join', data)
          return token
        },
        phase => {
          setRoomPhase(phase)
          if (phase === 'left') {
            cleanup = undefined
            if (!ending) location.replace('/room/' + code)
          }
        }
      )
    } catch (error) {
      setRoomPhase('lobby')
      throw error
    }
  })
}
