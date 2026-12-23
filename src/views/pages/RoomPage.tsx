import { DevicePreview } from '../components/DevicePreview'
import { RoomHeader } from '../components/RoomHeader'
import { BaseLayout } from '../layouts/BaseLayout'

interface RoomPageProps {
  brand: string
  siteKey: string
  title: string
  host: boolean
  available: boolean
  preview: boolean
}

export function RoomPage({ brand, siteKey, title, host, available, preview }: RoomPageProps) {
  return (
    <BaseLayout brand={brand} page="room">
      {preview && (
        <div id="preview" class="preview-label">
          本機預覽 · 只有你能看到自己的影音，同一台電腦可用其他瀏覽器開啟邀請連結。
        </div>
      )}
      <RoomHeader title={title} host={host} />
      <p id="notice" role="alert" />
      <section id="room-message">
        {available ? (
          <>
            <p id="progress" role="status">正在載入影音設定…</p>
            <div id="challenge" data-key={siteKey} data-host={host ? 'true' : 'false'} />
            <p id="feedback" role="alert" />
            <button id="retry" class="primary" hidden>重新載入</button>
          </>
        ) : (
          <>
            <h1>會議已停止開放</h1>
            {host && <p>主持人仍可關閉房間。</p>}
          </>
        )}
      </section>
      <div id="stage" hidden>
        {preview && <DevicePreview />}
      </div>
    </BaseLayout>
  )
}
