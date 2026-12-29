export function el<T extends HTMLElement = HTMLElement>(selector: string) {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error('頁面載入不完整，請重新整理。')
  return element
}
export async function post<T = Record<string, string>>(
  path: string,
  body: object,
  keepalive = false
): Promise<T> {
  const response = await fetch('/api/rooms' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
    keepalive,
  })
  const result = await response.json().catch(() => null)
  if (!result) throw new Error('會議服務回應異常，請稍後再試。')
  if (!response.ok || !result.success) {
    throw new Error(result.error?.message || '操作失敗，請稍後再試。')
  }
  return result.data
}
interface Widget {
  render(container: HTMLElement, options: object): string
  reset(id: string): void
}
declare global {
  interface Window {
    turnstile?: Widget
  }
}

export function verify(
  action: 'create' | 'join',
  ready: (proof: string) => void,
  reset: () => void,
  failed: () => void
) {
  const container = el('#challenge')
  const key = container.dataset.key
  let id = ''
  if (!key) {
    failed()
    el('#feedback').textContent = '驗證服務尚未設定。'
    return
  }
  const script = document.createElement('script')
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
  script.onerror = failed
  script.onload = () => {
    if (!window.turnstile) return failed()
    id = window.turnstile.render(container, {
      sitekey: key,
      action,
      size: 'flexible',
      appearance: action === 'join' ? 'interaction-only' : 'always',
      callback: ready,
      'expired-callback': reset,
      'error-callback': failed,
    })
  }
  document.head.append(script)
  return () => window.turnstile?.reset(id)
}

export function entry(run: (data: Record<string, string>) => Promise<void>) {
  const form = el<HTMLFormElement>('#entry')
  const button = el<HTMLButtonElement>('#entry button')
  const feedback = el('#feedback')
  let proof = ''
  let busy = false
  button.disabled = true
  const reset = () => {
    proof = ''
    button.disabled = true
  }
  const retry = verify(
    'create',
    value => {
      proof = value
      button.disabled = busy
    },
    reset,
    () => {
      reset()
      feedback.textContent = '無法完成驗證，請檢查網路並重新整理。'
    }
  )
  form.onsubmit = async event => {
    event.preventDefault()
    if (busy || !proof) return
    busy = button.disabled = true
    button.setAttribute('aria-busy', 'true')
    feedback.textContent = ''
    const data = new FormData(form)
    try {
      await run({
        name: String(data.get('name')).trim(),
        title: String(data.get('title') ?? '').trim(),
        challenge: proof,
      })
    } catch (error) {
      feedback.textContent = error instanceof Error ? error.message : '請稍後重試。'
      busy = false
      button.removeAttribute('aria-busy')
      reset()
      retry?.()
    }
  }
}
