import { expect, it } from 'vitest'
import app from '../src/index'
it('reports worker health', async () => {
  const response = await app.request('/api/health')
  expect(await response.json()).toEqual({ success: true, data: { status: 'ok' } })
})
