import { reconcile } from './services/cleanup'
import { Hono } from 'hono'
import type { App, Env } from './env'
import { Failure } from './common'
import { guard } from './security'
import { pages } from './routes/pages'
import { api } from './routes/api'
import { ErrorPage } from './views/pages/ErrorPage'

export { RoomDeadline } from './services/deadline'

const app = new Hono<App>()
app.use('*', guard)
app.onError((error, c) => {
  const failure =
    error instanceof Failure ? error : new Failure(500, 'INTERNAL', '系統發生錯誤，請稍後重試。')
  const { status, code, message } = failure
  c.header('Cache-Control', 'no-store')
  return c.req.path.startsWith('/api/')
    ? c.json({ success: false, error: { code, message } }, status)
    : c.html(ErrorPage({ brand: c.env.APP_NAME, message }), status)
})
app.notFound(() => {
  throw new Failure(404, 'NOT_FOUND', '找不到這個頁面。')
})
app.route('/', pages)
app.route('/api', api)
export default Object.assign(app, {
  scheduled(_controller: ScheduledController, env: Env) {
    return reconcile(env)
  },
})
