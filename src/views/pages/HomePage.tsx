import { BaseLayout } from '../layouts/BaseLayout'

export function HomePage({ brand }: { brand: string }) {
  return (
    <BaseLayout brand={brand} page="home">
      <section>
        <h1>{brand}</h1>
        <p>免註冊，打開瀏覽器就能視訊。分享連結邀請大家，或用會議代碼加入。</p>
        <a class="primary meeting-link" href="/meeting">
          前往會議
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M4 12h16m-7-7 7 7-7 7" stroke="currentColor" stroke-width="2" />
          </svg>
        </a>
      </section>
      <img src="/meeting.svg" alt="" class="illustration" />
    </BaseLayout>
  )
}
