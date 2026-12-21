import { EntryForm } from './EntryForm'

interface MeetingLobbyProps {
  available: boolean
  preview: boolean
  siteKey: string
}

export function MeetingLobby({ available, preview, siteKey }: MeetingLobbyProps) {
  return (
    <section id="lobby">
      {available ? (
        <>
          <h1>準備加入</h1>
          <p>下一步可選擇攝影機和麥克風。若裝置遭封鎖，請在瀏覽器的網站設定允許存取後重新整理。</p>
          <EntryForm siteKey={siteKey} mode={preview ? 'preview' : 'join'} />
        </>
      ) : (
        <>
          <h1>會議已停止開放</h1>
          <p>主持人仍可關閉房間。</p>
        </>
      )}
    </section>
  )
}
