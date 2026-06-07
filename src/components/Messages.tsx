import { useState } from 'react'
import type { Msg, ContentBlock } from '../types'

const ROLE_COLOR: Record<string, string> = { user: '#558A42', assistant: '#D97757' }

export function MessagesTab(props: { messages: Msg[]; systemPrompt?: string }) {
  const { messages, systemPrompt } = props
  if (!messages.length && !systemPrompt)
    return <div className="empty-hint">messages[] 为空。系统提示词与工具 schema 不算消息，但会随每次请求一起发送。</div>
  return (
    <div>
      {systemPrompt && (
        <MsgCard role="system" meta="随每次 API 请求发送 · 不在 messages[] 里" defaultOpen={false}
          blocks={[{ type: 'text', text: systemPrompt }]} />
      )}
      {messages.map((m, i) => (
        <MsgCard key={i} role={m.role} meta={`messages[${i}] · ${m.content.length} block`} defaultOpen={i >= messages.length - 2}
          blocks={m.content} />
      ))}
    </div>
  )
}

function MsgCard(props: { role: string; meta: string; blocks: ContentBlock[]; defaultOpen: boolean }) {
  const [open, setOpen] = useState(props.defaultOpen)
  const color = ROLE_COLOR[props.role] || '#6B6964'
  return (
    <div className="msg-card">
      <div className="msg-head" onClick={() => setOpen(!open)}>
        <span className="role-chip" style={{ background: color }}>{props.role}</span>
        <span className="meta">{props.meta}</span>
        <span style={{ flex: 1 }} />
        <span style={{ color: 'var(--cw-text-faint)', fontSize: 11 }}>{open ? '▾' : '▸'}</span>
      </div>
      {open && (
        <div className="msg-body">
          {props.blocks.map((b, i) => <Block key={i} b={b} />)}
        </div>
      )}
    </div>
  )
}

function Block({ b }: { b: ContentBlock }) {
  return (
    <div className={`block b-${b.type}`}>
      <div className="btype" style={{ color: b.type === 'tool_use' ? '#9B7BC4' : b.type === 'tool_result' ? '#8A8880' : b.type === 'thinking' ? '#9B7BC4' : '#D97757' }}>
        {b.type}{b.name ? ` · ${b.name}` : ''}{b.id ? `  (${b.id})` : b.tool_use_id ? `  (→ ${b.tool_use_id})` : ''}
      </div>
      {b.type === 'text' && <div className="txt">{b.text}</div>}
      {b.type === 'thinking' && <div className="txt" style={{ fontStyle: 'italic', color: 'var(--cw-text-dim)' }}>{b.text}</div>}
      {b.type === 'tool_use' && <pre>{JSON.stringify(b.input, null, 2)}</pre>}
      {b.type === 'tool_result' && <pre>{b.content}</pre>}
    </div>
  )
}
