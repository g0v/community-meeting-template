import { raw } from 'hono/html'
import type { Child } from 'hono/jsx'

interface BaseLayoutProps {
  brand: string
  page: 'home' | 'meeting' | 'room' | 'error'
  children: Child
}

export function BaseLayout({ brand, page, children }: BaseLayoutProps) {
  return (
    <>
      {raw('<!doctype html>')}
      <html lang="zh-TW">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>{brand} · {page === 'home' ? '首頁' : '視訊會議'}</title>
          <link rel="stylesheet" href="/main.css" />
          <script src="/js/theme.js" defer />
          {page === 'meeting' && <script type="module" src="/js/home.js" />}
          {page === 'room' && <script type="module" src="/js/room.js" />}
        </head>
        <body class={page}>
          <header>
            <a href="/" class="brand">
              <svg width="41" height="34" viewBox="0 0 42 34" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M10 31a10 10 0 0 1-2-20 13 13 0 0 1 25 2 9 9 0 0 1-1 18Z"
                />
                <path fill="white" d="M13 13h10v10H13zM24 16l5-3v10l-5-3z" />
              </svg>
              {brand}
            </a>
            <nav aria-label="主導覽">
              <a href="/" aria-current={page === 'home' ? 'page' : undefined}>首頁</a>
              <a href="/meeting" aria-current={page === 'meeting' ? 'page' : page === 'room' ? 'location' : undefined}>
                會議
              </a>
            </nav>
            <button id="theme" aria-label="切換深淺色主題">
              ◐
            </button>
          </header>
          <main>{children}</main>
          <footer>{brand} · 免註冊視訊會議</footer>
        </body>
      </html>
    </>
  )
}
