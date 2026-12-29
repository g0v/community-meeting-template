import { DevicePreview } from '../components/DevicePreview'
import { RoomHeader } from '../components/RoomHeader'
import { BaseLayout } from '../layouts/BaseLayout'

interface RoomPageProps {
  brand: string
  siteKey: string
  title: string
  host: boolean
  duration: number
  waiting: boolean
  expiresAt: number
  identities: number
  available: boolean
  preview: boolean
}

export function RoomPage({
  brand,
  siteKey,
  title,
  host,
  duration,
  waiting,
  expiresAt,
  identities,
  available,
  preview,
}: RoomPageProps) {
  return (
    <BaseLayout brand={brand} page="room">
      {preview && (
        <div id="preview" class="preview-label">
          本機預覽 · 只有你能看到自己的影音，同一台電腦可用其他瀏覽器開啟邀請連結。
        </div>
      )}
      <RoomHeader title={title} host={host} />
      {available && duration > 0 && (
        <p>
          自首次入會起限時 {duration % 60 === 0 ? duration / 60 + ' 分鐘' : duration + ' 秒'}。
          <span id="room-deadline" data-waiting={String(waiting)} data-until={expiresAt} />
        </p>
      )}
      {identities > 0 && <p>限 {identities} 個參與身分（含主持人），離開後不遞補。</p>}
      <p id="notice" role="alert" />
      <section id="room-message">
        {available ? (
          <>
            <p id="progress" role="status">
              正在驗證身分…
            </p>
            <div id="challenge" data-remaining={expiresAt - Date.now()} data-key={siteKey} data-host={host ? 'true' : 'false'} />
            <p id="feedback" role="alert" />
            <button id="retry" class="primary" hidden>
              重新載入
            </button>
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
