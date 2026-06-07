import type { PgEvent } from './types'

export type LiveStatus = 'disconnected' | 'connecting' | 'ready' | 'busy' | 'error'

export class LiveClient {
  ws: WebSocket | null = null
  onEvent: (e: PgEvent) => void = () => {}
  onStatus: (s: LiveStatus, msg?: string) => void = () => {}

  connect(url: string) {
    this.onStatus('connecting')
    try {
      const ws = new WebSocket(url)
      this.ws = ws
      ws.onopen = () => this.onStatus('ready')
      ws.onclose = () => this.onStatus('disconnected')
      ws.onerror = () => this.onStatus('error', '无法连接后端。请先运行: python backend/server.py')
      ws.onmessage = (m) => {
        try {
          const data = JSON.parse(m.data)
          if (data.type === 'event') this.onEvent(data.event as PgEvent)
          else if (data.type === 'turn_done') this.onStatus('ready')
        } catch { /* ignore */ }
      }
    } catch {
      this.onStatus('error', 'WebSocket 创建失败')
    }
  }

  send(text: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'user_input', text }))
      this.onStatus('busy')
    }
  }

  close() { this.ws?.close(); this.ws = null }
}
