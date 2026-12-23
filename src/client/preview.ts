import { el } from './shared'

export function startPreview(code: string, name: string, host: boolean, leave: () => void) {
  const video = el<HTMLVideoElement>('.device-preview video')
  const meter = el<HTMLMeterElement>('#level')
  const message = el('#device-message')
  let closed = false
  el<HTMLInputElement>('#self-name').value = name
  el('#role').textContent = host ? '（主持人）' : '（訪客）'
  el('#leave').onclick = leave

  function showVideo(stream: MediaStream) {
    video.srcObject = stream
    video.hidden = false
    return () => {
      video.srcObject = null
      video.hidden = true
    }
  }

  function monitorAudio(stream: MediaStream) {
    const audio = new AudioContext()
    const analyser = audio.createAnalyser()
    audio.createMediaStreamSource(stream).connect(analyser)
    const samples = new Float32Array(analyser.fftSize)
    meter.hidden = false
    const timer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(samples)
      const power = samples.reduce((sum, v) => sum + v * v, 0)
      meter.value = Math.min(1, Math.sqrt(power / samples.length) * 5)
    }, 80)
    return () => {
      window.clearInterval(timer)
      meter.hidden = true
      void audio.close()
    }
  }

  function device(selector: string, kind: 'audio' | 'video', active: string, start: (s: MediaStream) => () => void) {
    const button = el<HTMLButtonElement>(selector)
    const initial = button.textContent
    let release: (() => void) | undefined
    const stop = () => {
      release?.()
      release = undefined
      button.textContent = initial
    }
    button.onclick = async () => {
      message.textContent = ''
      if (release) return stop()
      button.disabled = true
      let stream: MediaStream | undefined
      try {
        stream = await navigator.mediaDevices.getUserMedia({ [kind]: true })
        const tracks = stream.getTracks()
        if (closed) {
          tracks.forEach(t => t.stop())
          return
        }
        const finish = start(stream)
        release = () => {
          tracks.forEach(t => t.stop())
          finish()
        }
        tracks.forEach(t => (t.onended = stop))
        button.textContent = active
      } catch {
        stream?.getTracks().forEach(t => t.stop())
        message.textContent = '無法使用裝置，請檢查瀏覽器權限及其他程式是否占用。'
      } finally {
        button.disabled = false
      }
    }
    return stop
  }
  const stopVideo = device('#camera', 'video', '關閉鏡頭', showVideo)
  const stopAudio = device('#mic', 'audio', '停止測試', monitorAudio)
  const timer = window.setInterval(async () => {
    try {
      const response = await fetch('/api/rooms/' + code, { cache: 'no-store' })
      if (!closed && [404, 409, 410].includes(response.status)) location.reload()
    } catch {
      message.textContent = '無法確認房間狀態，請檢查本機伺服器。'
    }
  }, 4000)
  return () => {
    closed = true
    window.clearInterval(timer)
    stopVideo()
    stopAudio()
  }
}
