import { el, entry, post } from './shared'
const dialog = el<HTMLDialogElement>('dialog')
let initialized = false
el('#open').onclick = () => {
  dialog.showModal()
  el('#entry input').focus()
  if (initialized) return
  initialized = true
  entry('create', async data => {
    const { roomCode } = await post('', data)
    try {
      sessionStorage.setItem('name-' + roomCode, data.name)
    } catch {
      /* Optional prefill */
    }
    location.assign('/room/' + roomCode)
  })
}
el('#cancel').onclick = () => dialog.close()
el('#lookup').onsubmit = event => {
  event.preventDefault()
  const input = el<HTMLInputElement>('#lookup input').value.trim()
  let code = input
  if (input.startsWith(location.origin + '/room/')) code = input.slice((location.origin + '/room/').length)
  if (/^[a-f0-9]{20}$/i.test(code)) location.assign('/room/' + code.toLowerCase())
  else el('#invalid').textContent = '請輸入 20 位會議代碼或完整的本站邀請連結。'
}
