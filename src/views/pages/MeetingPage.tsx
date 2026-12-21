import { CreateMeetingDialog } from '../components/CreateMeetingDialog'
import { BaseLayout } from '../layouts/BaseLayout'

interface MeetingPageProps {
  brand: string
  siteKey: string
  preview: boolean
}

export function MeetingPage({ brand, siteKey, preview }: MeetingPageProps) {
  return (
    <BaseLayout brand={brand} page="meeting">
      <section>
        <h1>開始視訊會議</h1>
        <p>建立會議後分享連結，或輸入代碼加入。</p>
        {preview && (
          <p class="preview-label">本機預覽 · 可建立房間、測試鏡頭與麥克風，不會傳送影音。</p>
        )}
        <button class="primary" id="open">
          <span aria-hidden="true">＋</span> 建立新會議
        </button>
        <div class="divider">或</div>
        <form id="lookup" method="post">
          <input
            aria-label="會議代碼或邀請連結"
            name="code"
            required
            maxlength={500}
            placeholder="輸入會議代碼或邀請連結"
            autocomplete="off"
          />
          <button class="primary" type="submit">
            加入
          </button>
        </form>
        <p role="alert" id="invalid" />
      </section>
      <img src="/meeting.svg" alt="" class="illustration" />
      <CreateMeetingDialog siteKey={siteKey} />
    </BaseLayout>
  )
}
