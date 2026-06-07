import type { PgEvent } from '../types'
import { CTX_COLORS, CTX_LABELS, MAX_CONTEXT, VIS_LABEL } from '../types'

export function ContextTab(props: { events: PgEvent[] }) {
  const { events } = props
  const items = events.filter(e => e.ctx).map(e => ({ ...e.ctx!, vis: e.vis, seq: e.seq }))
  const total = items.reduce((s, x) => s + x.tokens, 0)
  const cats = Object.keys(CTX_COLORS) as (keyof typeof CTX_COLORS)[]
  const byCat = cats.map(c => ({ cat: c, tokens: items.filter(i => i.cat === c).reduce((s, x) => s + x.tokens, 0) }))
    .filter(x => x.tokens > 0)

  if (!items.length) return <div className="empty-hint">上下文还是空的——推进左侧会话，看它如何被一段段填满。</div>

  return (
    <div>
      <div className="ctxbar-wrap">
        <div className="ctxbar-title">
          <span>上下文构成（messages + system + tools）</span>
          <span style={{ fontFamily: 'var(--mono)' }}>{total.toLocaleString()} / {MAX_CONTEXT.toLocaleString()} tokens · {(total / MAX_CONTEXT * 100).toFixed(1)}%</span>
        </div>
        <div className="ctxbar">
          {items.map(it => (
            <div key={it.seq} className="seg" title={`${it.label} · ${it.tokens} tokens`}
              style={{ width: `${Math.max(it.tokens / Math.max(total, 1) * 100, 0.8)}%`, background: CTX_COLORS[it.cat] }} />
          ))}
        </div>
        <div className="ctx-legend">
          {byCat.map(x => (
            <span className="item" key={x.cat}>
              <span className="sw" style={{ background: CTX_COLORS[x.cat] }} />
              {CTX_LABELS[x.cat]} <b style={{ fontFamily: 'var(--mono)', fontWeight: 600 }}>{x.tokens.toLocaleString()}</b>
            </span>
          ))}
        </div>
      </div>
      <div className="section-h">逐项清单（按进入顺序）</div>
      <div className="ctx-items">
        {items.map(it => (
          <div className="ctx-item-row" key={it.seq}>
            <span className="sw" style={{ background: CTX_COLORS[it.cat] }} />
            <span className="lbl">{it.label}</span>
            <span className={`vis-tag vis-${it.vis}`}>{VIS_LABEL[it.vis]}</span>
            <span className="tk">{it.tokens.toLocaleString()} tk</span>
          </div>
        ))}
      </div>
    </div>
  )
}
