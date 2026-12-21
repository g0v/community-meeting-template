import type { MeetingPhase } from './realtime'
import { el } from './shared'

const status = el('#status')
const lobby = el('#lobby')
export const stage = el('#stage')

type RoomPhase = 'lobby' | 'preview' | MeetingPhase

const labels: Record<RoomPhase, string> = {
  lobby: '',
  preview: '本機預覽',
  setup: '影音設定',
  connecting: '連線中',
  connected: '已連線',
  disconnected: '連線中斷',
  reconnecting: '重新連線中',
  failed: '連線失敗',
  left: '已離開會議',
}

export function setRoomPhase(phase: RoomPhase) {
  status.textContent = labels[phase]
  lobby.hidden = phase !== 'lobby'
  stage.hidden = phase === 'lobby' || phase === 'left'
}
