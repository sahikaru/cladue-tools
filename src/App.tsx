import { useEffect, useMemo, useRef, useState } from 'react'
import type { LoopState, Msg, PgEvent } from './types'
import { DEMO_EVENTS } from './demo/session'
import { parseSessionJsonl } from './session-import'
import { Chat } from './components/Chat'
import { ContextTab } from './components/ContextBar'
import { MessagesTab } from './components/Messages'
import { ToolsTab } from './components/Tools'
import { StateTab } from './components/StateTab'
import { NetworkTab } from './components/Network'
import { LiveClient, LiveStatus } from './live'

type Mode = 'demo' | 'session' | 'live'
type Tab = 'context' | 'messages' | 'tools' | 'state' | 'network'

const EMPTY_STATE: LoopState = { turn: 0, apiCalls: 0, inputTokens: 0, outputTokens: 0, contextTokens: 0 }

export default function App() {
  const [mode, setMode] = useState<Mode>('demo')
  const [tab, setTab] = useState<Tab>('context')
  const [showGhost, setShowGhost] = useState(true)

  // 会话导入
  const [sessionEvents, setSessionEvents] = useState<PgEvent[]>([])
  const [sessionName, setSessionName] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const loadFile = (f: File) => {
    f.text().then(t => {
      const { events } = parseSessionJsonl(t)
      if (events.length) { setSessionEvents(events); setSessionName(f.name); setCursor(0); setPlaying(false) }
    })
  }

  // 回放
  const playable: PgEvent[] = mode === 'demo' ? DEMO_EVENTS : mode === 'session' ? sessionEvents : []
  const [cursor, setCursor] = useState(0)
  const [playing, setPlaying] = useState(false)
  useEffect(() => { setCursor(0); setPlaying(false) }, [mode])
  useEffect(() => {
    if (mode === 'live' || !playing || !playable.length) return
    if (cursor >= playable.length - 1) { setPlaying(false); return }
    const nxt = playable[cursor + 1]
    const delay = mode === 'session' ? (nxt.vis === 'hidden' ? 320 : 620) : (nxt.vis === 'hidden' ? 900 : 1400)
    const t = setTimeout(() => setCursor(c => Math.min(c + 1, playable.length - 1)), delay)
    return () => clearTimeout(t)
  }, [playing, cursor, mode, playable.length])

  // live
  const [liveEvents, setLiveEvents] = useState<PgEvent[]>([])
  const [liveStatus, setLiveStatus] = useState<LiveStatus>('disconnected')
  const [liveMsg, setLiveMsg] = useState('')
  const clientRef = useRef<LiveClient | null>(null)
  useEffect(() => {
    if (mode !== 'live') { clientRef.current?.close(); clientRef.current = null; return }
    const c = new LiveClient()
    c.onEvent = (e) => setLiveEvents(prev => [...prev, e])
    c.onStatus = (s, m) => { setLiveStatus(s); if (m) setLiveMsg(m) }
    c.connect('ws://localhost:8765')
    clientRef.current = c
    return () => c.close()
  }, [mode])

  const events: PgEvent[] = mode === 'live' ? liveEvents : playable.slice(0, cursor + 1)
  const current = events[events.length - 1]

  const { messages, state, systemPrompt } = useMemo(() => {
    const msgs: Msg[] = []
    let st: LoopState = { ...EMPTY_STATE }
    let sys: string | undefined
    for (const e of events) {
      if (e.msgAppend) msgs.push(JSON.parse(JSON.stringify(e.msgAppend)))
      if (e.blockAppend && msgs.length) msgs[msgs.length - 1].content.push(e.blockAppend)
      if (e.systemPrompt) sys = e.systemPrompt
      if (e.state) st = { ...st, ...e.state }
    }
    return { messages: msgs, state: st, systemPrompt: sys }
  }, [events])

  const counts = {
    messages: messages.length,
    tools: events.filter(e => e.kind === 'tool_use').length,
    net: new Set(events.filter(e => e.net).map(e => e.net!.id)).size,
  }
  const needDropzone = mode === 'session' && !sessionEvents.length
  const statusColor = mode === 'live'
    ? (liveStatus === 'ready' || liveStatus === 'busy' ? 'var(--ok)' : 'var(--err)')
    : 'var(--accent)'

  return (
    <div className="app">
      {/* ===== 侧栏 ===== */}
      <div className="sidebar">
        <div className="sb-head"><span className="dot" /><span className="ttl">Claude Code Playground</span></div>
        <div className="sb-group">
          <div className="sb-group-label">Sessions</div>
          <button className={`sb-item ${mode === 'demo' ? 'on' : ''}`} onClick={() => setMode('demo')}>
            <span className="ic">▶</span>
            <span>演示会话<span className="sub">内置脚本 · 修复失败的测试</span></span>
          </button>
          <button className={`sb-item ${mode === 'session' ? 'on' : ''}`} onClick={() => setMode('session')}>
            <span className="ic">⤓</span>
            <span>会话分析<span className="sub">{sessionName || '导入 ~/.claude 本地日志'}</span></span>
          </button>
          <button className={`sb-item ${mode === 'live' ? 'on' : ''}`} onClick={() => setMode('live')}>
            <span className="ic">●</span>
            <span>实时会话<span className="sub">连接本地 agent 后端</span></span>
          </button>
        </div>
        <label className="sb-toggle">
          <input type="checkbox" checked={showGhost} onChange={e => setShowGhost(e.target.checked)} />
          显示隐形事件
        </label>
        <div className="sb-foot">左边是你看到的会话,右边是真正发生的事。解析管线来自 claude-devtools (MIT)。</div>
      </div>

      {/* ===== 中央会话区 ===== */}
      <div className="center">
        <div className="tabbar">
          <span className="tab-chip">
            <span className="st" style={{ background: statusColor }} />
            {mode === 'demo' ? 'demo-session' : mode === 'session' ? (sessionName || 'import') : 'live-session'}
          </span>
          <span className="meta">
            {mode === 'live'
              ? (liveStatus === 'ready' ? 'ws 已连接' : liveStatus === 'busy' ? 'agent 工作中' : liveStatus === 'connecting' ? '连接中…' : '未连接 · 启动 backend/server.py')
              : `${events.length}/${playable.length} events`}
          </span>
        </div>

        {needDropzone ? (
          <div className="dropzone"
            onDragOver={e => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={e => { e.preventDefault(); setDragOver(false); const f = e.dataTransfer.files?.[0]; if (f) loadFile(f) }}>
            <div className={`dz-box ${dragOver ? 'over' : ''}`}>
              <h3>拖入一个真实的 Claude Code 会话</h3>
              <p>会话日志就在你机器上:</p>
              <p><code>~/.claude/projects/&lt;项目&gt;/&lt;会话id&gt;.jsonl</code></p>
              <p>左侧回放整个会话(含你当时的每条输入),右侧剖析全部内部细节——thinking、注入消息、缓存命中、每次 API 请求。</p>
              <p style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>纯本地解析,数据不离开浏览器。</p>
              <button className="pick-btn" onClick={() => fileRef.current?.click()}>选择文件…</button>
              <input ref={fileRef} type="file" accept=".jsonl,.json,.txt" style={{ display: 'none' }}
                onChange={e => { const f = e.target.files?.[0]; if (f) loadFile(f) }} />
            </div>
          </div>
        ) : (
          <Chat events={events} showGhost={showGhost} live={mode === 'live'}
            liveBusy={liveStatus === 'busy'} onSend={t => clientRef.current?.send(t)} />
        )}

        {mode !== 'live' && !needDropzone && (
          <div className="playbar">
            <button className="primary" onClick={() => {
              if (cursor >= playable.length - 1) { setCursor(0); setPlaying(true) } else setPlaying(p => !p)
            }}>{playing ? '⏸' : cursor >= playable.length - 1 ? '↻' : '▶'}</button>
            <button onClick={() => { setPlaying(false); setCursor(c => Math.min(c + 1, playable.length - 1)) }}>单步</button>
            <button onClick={() => { setPlaying(false); setCursor(playable.length - 1) }}>结尾</button>
            <button onClick={() => { setPlaying(false); setCursor(0) }}>重置</button>
            {mode === 'session' && <button onClick={() => { setSessionEvents([]); setSessionName('') }}>换文件</button>}
            <div className="prog" onClick={ev => {
              const r = (ev.currentTarget as HTMLDivElement).getBoundingClientRect()
              const p = (ev.clientX - r.left) / r.width
              setPlaying(false)
              setCursor(Math.max(0, Math.min(playable.length - 1, Math.round(p * (playable.length - 1)))))
            }}><div style={{ width: playable.length > 1 ? `${(cursor / (playable.length - 1)) * 100}%` : '0%' }} /></div>
            <span className="step-no">{cursor + 1} / {playable.length}</span>
          </div>
        )}
        {mode === 'live' && liveStatus !== 'ready' && liveStatus !== 'busy' && (
          <div className="playbar" style={{ color: liveStatus === 'error' ? 'var(--err)' : 'var(--text-muted)', fontSize: 11.5 }}>
            {liveMsg || '启动后端: cd backend && ANTHROPIC_API_KEY=sk-... python server.py'}
          </div>
        )}
      </div>

      {/* ===== 右侧剖析面板 ===== */}
      <div className="inspect">
        <div className="tabs">
          <button className={tab === 'context' ? 'on' : ''} onClick={() => setTab('context')}>上下文</button>
          <button className={tab === 'messages' ? 'on' : ''} onClick={() => setTab('messages')}>Messages<span className="badge">{counts.messages}</span></button>
          <button className={tab === 'tools' ? 'on' : ''} onClick={() => setTab('tools')}>工具<span className="badge">{counts.tools}</span></button>
          <button className={tab === 'network' ? 'on' : ''} onClick={() => setTab('network')}>网络<span className="badge">{counts.net}</span></button>
          <button className={tab === 'state' ? 'on' : ''} onClick={() => setTab('state')}>状态</button>
        </div>
        <div className="inspect-scroll">
          {current?.note && (
            <div className="note-banner" dangerouslySetInnerHTML={{ __html: `第 ${events.length} 步 · ` + current.note }} />
          )}
          {tab === 'context' && <ContextTab events={events} />}
          {tab === 'messages' && <MessagesTab messages={messages} systemPrompt={systemPrompt} />}
          {tab === 'tools' && <ToolsTab events={events} />}
          {tab === 'network' && <NetworkTab events={events} />}
          {tab === 'state' && <StateTab events={events} state={state} />}
        </div>
      </div>
    </div>
  )
}
