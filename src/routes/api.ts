import { Hono } from 'hono'
import type { App } from '../env'
import { roomRoutes } from './api/rooms'

export const api = new Hono<App>()
api.get('/health', c => c.json({ success: true, data: { status: 'ok' } }))
api.route('/rooms', roomRoutes)
