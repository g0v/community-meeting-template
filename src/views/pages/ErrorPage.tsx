import { BaseLayout } from '../layouts/BaseLayout'

export function ErrorPage({ brand, message }: { brand: string; message: string }) {
  return (
    <BaseLayout brand={brand} page="error">
      <section>
        <h1>{message}</h1>
        <a href="/">回到首頁</a>
      </section>
    </BaseLayout>
  )
}
