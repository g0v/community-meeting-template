import { DevicePreview } from '../components/DevicePreview'
import { MeetingLobby } from '../components/MeetingLobby'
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
      <MeetingLobby available={available} preview={preview} siteKey={siteKey} />
      <div id="stage" hidden>
        {preview && <DevicePreview />}
      </div>
    </BaseLayout>
  )
}
