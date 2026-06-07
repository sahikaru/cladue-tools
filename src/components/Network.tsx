import { useState } from 'react'
import type { PgEvent } from '../types'

interface NetEntry {
  id: string; idx: number; model?: string; url?: string
  status?: number; durationMs?: number; stopReason?: string
  usage?: NonNullable<PgEvent['net']>['usage']
  reqBody?: any; resBody?: any
}

/** 网络面板:每次 LLM API 调用 = 一条请求,按 id 配对 request/response */
export function NetworkTab({ events }: { events: PgEvent[] }) {
  const entries: NetEntry[] = []
  const byId = new Map<string, NetEntry>()
  for (const e of events) {
    if (!e.net) continue
    let en = byId.get(e.net.id)
    if (!en) { en = { id: e.net.id, idx: entries.length + 1 }; byId.set(e.net.id, en); entries.push(en) }
    if (e.net.phase === 'request') {
      en.model = e.net.model; en.url = e.net.url || 'https://api.anthropic.com/v1/messages'; en.reqBody = e.net.body
    } else {
      en.status = e.net.status ?? 200; en.durationMs = e.net.durationMs
      en.stopReason = e.net.stopReason; en.usage = e.net.usage; en.resBody = e.net.body
    }
  }
  const [sel, setSel] = useState<number | null>(null)
  const cur = sel != null ? entries[sel] : null

  if (!entries.length) return <div className="empty-hint">还没有 API 请求。推进会话后,每一次对 Anthropic API 的调用都会出现在这里。</div>

  const totalIn = entries.reduce((s, e) => s + (e.usage?.input_tokens || 0), 0)
  const totalOut = entries.reduce((s, e) => s + (e.usage?.output_tokens || 0), 0)
  const totalCache = entries.reduce((s, e) => s + (e.usage?.cache_read_input_tokens || 0), 0)

  return (
    <div>
      <div className="ctxbar-title">
        <span>POST /v1/messages × {entries.length}</span>
        <span>in {totalIn.toLocaleString()} · out {totalOut.toLocaleString()}{totalCache ? ` · cache ${totalCache.toLocaleString()}` : ''} tk</span>
      </div>
      <table className="net-table">
        <thead><tr>
          <th style={{ width: 26 }}>#</th><th style={{ width: 14 }}></th><th>model</th>
          <th>stop_reason</th><th style={{ textAlign: 'right' }}>in→out tk</th>
          <th style={{ textAlign: 'right' }}>cache</th><th style={{ textAlign: 'right' }}>时长</th>
        </tr></thead>
        <tbody>
          {entries.map((en, i) => (
            <tr key={en.id} className={`body-row ${sel === i ? 'sel' : ''}`} onClick={() => setSel(sel === i ? null : i)}>
              <td>{en.idx}</td>
              <td><span className="net-status" style={{ background: en.resBody || en.usage ? 'var(--ok)' : 'var(--warn)' }} /></td>
              <td>{en.model || '—'}</td>
              <td style={{ color: en.stopReason === 'end_turn' ? 'var(--ok)' : 'var(--text-2)' }}>{en.stopReason || '…'}</td>
              <td style={{ textAlign: 'right' }}>{en.usage ? `${(en.usage.input_tokens || 0).toLocaleString()}→${(en.usage.output_tokens || 0).toLocaleString()}` : '—'}</td>
              <td style={{ textAlign: 'right' }}>{en.usage?.cache_read_input_tokens ? en.usage.cache_read_input_tokens.toLocaleString() : '—'}</td>
              <td style={{ textAlign: 'right' }}>{en.durationMs != null ? `${(en.durationMs / 1000).toFixed(1)}s` : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {cur && <NetDetail en={cur} />}
      {!cur && <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 10 }}>点击任意一行查看完整请求体与响应。</div>}
    </div>
  )
}

function NetDetail({ en }: { en: NetEntry }) {
  const [t, setT] = useState<'headers' | 'request' | 'response'>('headers')
  return (
    <div className="net-detail">
      <div className="nd-tabs">
        <button className={t === 'headers' ? 'on' : ''} onClick={() => setT('headers')}>概要</button>
        <button className={t === 'request' ? 'on' : ''} onClick={() => setT('request')}>请求体</button>
        <button className={t === 'response' ? 'on' : ''} onClick={() => setT('response')}>响应</button>
      </div>
      <div className="nd-body">
        {t === 'headers' && (
          <div className="nd-kv">
            <span className="k">URL</span><span className="v">POST {en.url}</span>
            <span className="k">model</span><span className="v">{en.model || '—'}</span>
            <span className="k">stop_reason</span><span className="v">{en.stopReason || '—'}</span>
            <span className="k">input_tokens</span><span className="v">{en.usage?.input_tokens?.toLocaleString() ?? '—'}</span>
            <span className="k">output_tokens</span><span className="v">{en.usage?.output_tokens?.toLocaleString() ?? '—'}</span>
            <span className="k">cache_read</span><span className="v">{en.usage?.cache_read_input_tokens?.toLocaleString() ?? '—'}</span>
            <span className="k">cache_creation</span><span className="v">{en.usage?.cache_creation_input_tokens?.toLocaleString() ?? '—'}</span>
            <span className="k">duration</span><span className="v">{en.durationMs != null ? `${en.durationMs}ms` : '—'}</span>
          </div>
        )}
        {t === 'request' && <pre>{en.reqBody ? JSON.stringify(en.reqBody, null, 2) : '(本模式未记录完整请求体)'}</pre>}
        {t === 'response' && <pre>{en.resBody ? JSON.stringify(en.resBody, null, 2) : '(本模式未记录完整响应体)'}</pre>}
      </div>
    </div>
  )
}
