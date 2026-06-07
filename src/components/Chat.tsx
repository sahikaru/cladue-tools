import { useEffect, useRef, useState } from 'react'
import type { PgEvent } from '../types'
import { VIS_LABEL } from '../types'

/** claude-devtools 风格会话区:用户右气泡 / AI 左导轨组 / 工具行可展开 */
export function Chat(props: {
  events: PgEvent[]
  showGhost: boolean
  live: boolean
  liveBusy: boolean
  onSend?: (text: string) => void
}) {
  const { events, showGhost, live, liveBusy, onSend } = props
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { const el = scrollRef.current; if (el) el.scrollTop = el.scrollHeight }, [events.length])

  // 工具结果配对:tool_use 事件 → 紧随其后的 tool_result(按 tool_use_id)
  const resultByUseId = new Map<string, PgEvent>()
  for (const e of events) {
    const blk = e.msgAppend?.content?.[0]
    if (e.kind === 'tool_result' && blk?.type === 'tool_result' && blk.tool_use_id)
      resultByUseId.set(blk.tool_use_id, e)
  }

  // 线性事件 → 渲染节点序列(用户气泡断组,其余进 AI 组)
  type Node = { type: 'user' | 'group' | 'meta' | 'compact'; ev?: PgEvent; items?: PgEvent[] }
  const nodes: Node[] = []
  let group: PgEvent[] | null = null
  const flush = () => { if (group?.length) nodes.push({ type: 'group', items: group }); group = null }
  for (const e of events) {
    const isUser = e.kind === 'user_input' && e.vis === 'full'
    const isMeta = (e.kind === 'session_start' || e.kind === 'session_end' || e.kind === 'turn_end')
    const isCompact = e.term?.includes('上下文已压缩')
    if (isUser) { flush(); nodes.push({ type: 'user', ev: e }) }
    else if (isCompact) { flush(); nodes.push({ type: 'compact', ev: e }) }
    else if (isMeta) { flush(); nodes.push({ type: 'meta', ev: e }) }
    else { (group ??= []).push(e) }
  }
  flush()
  const lastSeq = events.length ? events[events.length - 1].seq : -1

  return (
    <>
      <div className="chat-scroll" ref={scrollRef}>
        <div className="chat-inner">
          {nodes.map((n, i) => {
            if (n.type === 'user') {
              const e = n.ev!
              const sub = e.term?.startsWith('⊢')
              return (
                <div className="u-row" key={e.seq}>
                  <div className={`u-bubble ${sub ? 'sub-agent' : ''} ${e.seq === lastSeq ? 'cur-step' : ''}`}>{e.term}</div>
                </div>
              )
            }
            if (n.type === 'compact') return <div className="compact-row" key={n.ev!.seq}>✂ 上下文已压缩 (auto-compact)</div>
            if (n.type === 'meta') return <div className="meta-row" key={n.ev!.seq}>{n.ev!.term}</div>
            return (
              <div className="ai-group" key={`g${i}`}>
                {n.items!.map(e => <ItemRow key={e.seq} e={e} showGhost={showGhost}
                  result={pairResult(e, resultByUseId)} isCur={e.seq === lastSeq} />)}
              </div>
            )
          })}
          {live && !liveBusy && <div className="meta-row">等待输入…</div>}
          {live && liveBusy && <div className="meta-row">● agent 工作中…</div>}
        </div>
      </div>
      {live && (
        <div className="input-row">
          <input ref={inputRef} disabled={liveBusy}
            placeholder={liveBusy ? 'agent 正在工作…' : '输入任务,例如:列出当前目录并统计 py 文件行数'}
            onKeyDown={ev => { if (ev.key === 'Enter' && inputRef.current?.value.trim()) { onSend?.(inputRef.current.value.trim()); inputRef.current.value = '' } }} />
          <button disabled={liveBusy} onClick={() => { if (inputRef.current?.value.trim()) { onSend?.(inputRef.current.value.trim()); inputRef.current.value = '' } }}>发送</button>
        </div>
      )}
    </>
  )
}

function pairResult(e: PgEvent, m: Map<string, PgEvent>): PgEvent | undefined {
  const blk = e.msgAppend?.content?.[0]
  if (e.kind === 'tool_use' && blk?.type === 'tool_use' && blk.id) return m.get(blk.id)
  return undefined
}

function ItemRow({ e, showGhost, result, isCur }: { e: PgEvent; showGhost: boolean; result?: PgEvent; isCur: boolean }) {
  const [open, setOpen] = useState(false)
  const blk = e.msgAppend?.content?.[0]

  // 已被配对进 tool_use 行的 tool_result 不再单独渲染
  if (e.kind === 'tool_result' && blk?.type === 'tool_result' && blk.tool_use_id) return null

  // assistant 完整文本
  if (e.kind === 'assistant_text' && e.vis === 'full') {
    return <div className={`ai-text ${isCur ? 'cur-step' : ''}`}>{(e.term || '').replace(/^⊢ \[子Agent\] /, '')}</div>
  }

  // thinking
  if (blk?.type === 'thinking') {
    if (!showGhost) return null
    return (
      <div className={isCur ? 'cur-step' : ''}>
        <div className={`item-row ghost-row`} onClick={() => setOpen(o => !o)}>
          <span className="ic">✻</span><span className="nm" style={{ color: '#a78bfa' }}>Thinking</span>
          <span className="sum italic">{(blk.text || '').slice(0, 90)}</span>
          <span className="vis-pill hidden">{VIS_LABEL[e.vis]}</span>
          <span className="chev">{open ? '▾' : '▸'}</span>
        </div>
        {open && <div className="item-detail"><pre>{blk.text}</pre></div>}
      </div>
    )
  }

  // tool_use(配对 result)
  if (e.kind === 'tool_use' && e.tool) {
    const resBlk = result?.msgAppend?.content?.[0]
    const out = resBlk?.type === 'tool_result' ? String(resBlk.content ?? '') : undefined
    const isErr = resBlk?.is_error
    const dur = e.tool.durationMs ?? result?.tool?.durationMs
    return (
      <div className={isCur ? 'cur-step' : ''}>
        <div className="item-row" onClick={() => setOpen(o => !o)}>
          <span className="ic" style={{ color: isErr ? 'var(--err)' : 'var(--ok)' }}>⏺</span>
          <span className="nm">{e.tool.name}</span>
          <span className="sum">{JSON.stringify(e.tool.input ?? {})}</span>
          {dur != null && <span className="pill">{dur}ms</span>}
          <span className={`vis-pill ${e.vis}`}>{VIS_LABEL[e.vis]}</span>
          <span className="chev">{open ? '▾' : '▸'}</span>
        </div>
        {open && (
          <div className="item-detail">
            <div className="lbl">input</div>
            <pre>{JSON.stringify(e.tool.input, null, 2)}</pre>
            {out !== undefined && <>
              <div className="lbl">{isErr ? 'output (error)' : 'output'}</div>
              <pre style={isErr ? { borderColor: 'rgba(239,68,68,0.4)' } : undefined}>{out}</pre>
            </>}
          </div>
        )}
      </div>
    )
  }

  // 本地命令输出 / 未配对结果
  if (e.kind === 'tool_result') {
    return (
      <div className={isCur ? 'cur-step' : ''}>
        <div className="item-row" onClick={() => setOpen(o => !o)}>
          <span className="ic" style={{ color: e.termStyle === 'error' ? 'var(--err)' : 'var(--text-muted)' }}>⎿</span>
          <span className="sum">{(e.term || '').replace(/^\s*⎿\s*/, '')}</span>
          <span className={`vis-pill ${e.vis}`}>{VIS_LABEL[e.vis]}</span>
          <span className="chev">{open ? '▾' : '▸'}</span>
        </div>
        {open && blk?.type === 'text' && <div className="item-detail"><pre>{blk.text}</pre></div>}
        {open && blk?.type === 'tool_result' && <div className="item-detail"><pre>{String(blk.content ?? '')}</pre></div>}
      </div>
    )
  }

  // 权限(full 显示;auto 走 ghost)
  if (e.kind === 'permission_check' && e.vis !== 'hidden') {
    return (
      <div className={`item-row ${isCur ? 'cur-step' : ''}`} style={{ cursor: 'default' }}>
        <span className="ic" style={{ color: 'var(--warn)' }}>?</span>
        <span className="nm" style={{ color: 'var(--warn)' }}>权限</span>
        <span className="sum">{e.permission?.tool} → {e.permission?.decision}（{e.permission?.rule}）</span>
        <span className={`vis-pill ${e.vis}`}>{VIS_LABEL[e.vis]}</span>
      </div>
    )
  }

  // 其余 hidden 事件 → 幽灵行
  if (e.vis === 'hidden') {
    if (!showGhost) return null
    return (
      <div className={isCur ? 'cur-step' : ''}>
        <div className="item-row ghost-row" onClick={() => setOpen(o => !o)}>
          <span className="ic">·</span>
          <span className="nm" style={{ fontWeight: 500 }}>{ghostLabel(e)}</span>
          <span className="sum italic">{e.note ? stripTags(e.note).slice(0, 80) : ''}</span>
          <span className="vis-pill hidden">{VIS_LABEL.hidden}</span>
          {(e.systemPrompt || e.tools || e.request) && <span className="chev">{open ? '▾' : '▸'}</span>}
        </div>
        {open && e.systemPrompt && <div className="item-detail"><pre>{e.systemPrompt}</pre></div>}
        {open && e.tools && <div className="item-detail"><pre>{JSON.stringify(e.tools.map(t => t.name), null, 0)}</pre></div>}
        {open && e.request && <div className="item-detail"><pre>{JSON.stringify(e.request, null, 2)}</pre></div>}
      </div>
    )
  }

  // brief 兜底
  if (e.term) {
    return (
      <div className={`item-row ${isCur ? 'cur-step' : ''}`} style={{ cursor: 'default' }}>
        <span className="ic">·</span>
        <span className="sum">{e.term}</span>
        <span className={`vis-pill ${e.vis}`}>{VIS_LABEL[e.vis]}</span>
      </div>
    )
  }
  return null
}

function ghostLabel(e: PgEvent): string {
  switch (e.kind) {
    case 'system_prompt': return '系统提示词'
    case 'tools_registered': return `工具注册 ×${e.tools?.length ?? 0}`
    case 'llm_request': return `API 调用 #${e.state?.apiCalls ?? '?'}`
    case 'llm_response': return `响应 stop_reason: ${e.state?.stopReason ?? '?'}`
    case 'permission_check': return `权限 ${e.permission?.decision ?? ''}`
    case 'user_input': return '注入消息'
    case 'assistant_text': return 'Thinking'
    default: return e.kind
  }
}
function stripTags(s: string) { return s.replace(/<[^>]+>/g, '') }
