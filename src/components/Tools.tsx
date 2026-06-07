import { useState } from 'react'
import type { PgEvent, ToolSchema } from '../types'

export function ToolsTab(props: { events: PgEvent[] }) {
  const { events } = props
  const reg = events.filter(e => e.kind === 'tools_registered').flatMap(e => e.tools || [])
  const calls = events.filter(e => (e.kind === 'tool_use' || e.kind === 'tool_result') && e.tool)
  if (!reg.length) return <div className="empty-hint">尚未注册任何工具。</div>

  // 把 tool_use 与对应 tool_result 配对（按出现顺序）
  type Call = { name: string; input?: any; output?: string; is_error?: boolean; durationMs?: number; seq: number }
  const merged: Call[] = []
  for (const e of calls) {
    if (e.kind === 'tool_use') merged.push({ name: e.tool!.name, input: e.tool!.input, seq: e.seq })
    else {
      const last = [...merged].reverse().find(c => c.name === e.tool!.name && c.output === undefined)
      if (last) { last.output = e.tool!.output; last.is_error = e.tool!.is_error; last.durationMs = e.tool!.durationMs }
    }
  }

  return (
    <div>
      <div className="section-h" style={{ marginTop: 0 }}>已注册工具（schema 随每次请求发送）</div>
      {reg.map(t => <ToolCard key={t.name} t={t} calls={merged.filter(c => c.name === t.name)} />)}
    </div>
  )
}

function ToolCard({ t, calls }: { t: ToolSchema; calls: { input?: any; output?: string; is_error?: boolean; durationMs?: number; seq: number }[] }) {
  const [open, setOpen] = useState(calls.length > 0)
  return (
    <div className="tool-card">
      <div className="tool-head" onClick={() => setOpen(!open)}>
        <span className="nm">{t.name}</span>
        <span className="desc">{t.description}</span>
        <span className="cnt">{calls.length} 次调用</span>
        <span style={{ color: 'var(--cw-text-faint)', fontSize: 11 }}>{open ? '▾' : '▸'}</span>
      </div>
      {open && (
        <div className="tool-body">
          <div className="kv" style={{ marginBottom: 8 }}>
            <span className="k">input_schema:</span>
            <pre style={{ margin: '4px 0 0', background: '#1F1B17', color: '#EDE8E0', padding: '7px 9px', borderRadius: 6, fontSize: 11, overflowX: 'auto' }}>
              {JSON.stringify(t.input_schema, null, 2)}
            </pre>
          </div>
          {calls.map((c, i) => (
            <div className="call-row" key={c.seq}>
              <div className="when">调用 #{i + 1}{c.durationMs != null ? ` · ${c.durationMs}ms` : ''}{c.is_error ? ' · 失败' : ''}</div>
              <div className="kv"><span className="k">input&nbsp;&nbsp;</span>{JSON.stringify(c.input)}</div>
              {c.output !== undefined && (
                <div className="kv" style={{ color: c.is_error ? '#C03A2B' : undefined }}>
                  <span className="k">output </span>{c.output}
                </div>
              )}
            </div>
          ))}
          {!calls.length && <div style={{ color: 'var(--cw-text-faint)', fontSize: 12 }}>本次会话尚未被调用。</div>}
        </div>
      )}
    </div>
  )
}
