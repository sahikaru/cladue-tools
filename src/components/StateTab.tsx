import type { LoopState, PgEvent } from '../types'

export function StateTab(props: { events: PgEvent[]; state: LoopState }) {
  const { events, state } = props
  const perms = events.filter(e => e.permission).map(e => e.permission!)
  const stops = events.filter(e => e.state?.stopReason).map(e => ({ seq: e.seq, r: e.state!.stopReason! }))

  return (
    <div>
      <div className="stat-grid">
        <div className="stat-card accent"><div className="v">{state.apiCalls}</div><div className="k">API 调用次数（循环心跳）</div></div>
        <div className="stat-card"><div className="v">{state.turn}</div><div className="k">用户轮次</div></div>
        <div className="stat-card"><div className="v">{state.contextTokens.toLocaleString()}</div><div className="k">当前上下文 tokens</div></div>
        <div className="stat-card"><div className="v">{state.inputTokens.toLocaleString()}</div><div className="k">累计 input tokens</div></div>
        <div className="stat-card"><div className="v">{state.outputTokens.toLocaleString()}</div><div className="k">累计 output tokens</div></div>
        <div className="stat-card"><div className="v" style={{ fontSize: 15, lineHeight: '30px' }}>{state.stopReason || '—'}</div><div className="k">最近 stop_reason</div></div>
      </div>

      <div className="section-h">stop_reason 时间线（循环的脉搏）</div>
      <div>
        {stops.length ? stops.map(s => (
          <span className="timeline-chip" key={s.seq}>
            <span className="tl-dot" style={{ background: s.r === 'end_turn' ? '#558A42' : '#D97757' }} />
            {s.r}
          </span>
        )) : <div className="empty-hint">还没有任何 API 往返。</div>}
      </div>
      <div style={{ fontSize: 12, color: 'var(--cw-text-faint)', marginTop: 4 }}>
        tool_use = 循环继续 · end_turn = 循环退出。这一个字段就是整个 agent 的控制流。
      </div>

      <div className="section-h">权限判定记录</div>
      <div>
        {perms.length ? perms.map((p, i) => (
          <div className="perm-row" key={i}>
            <span className={`perm-chip ${p.decision === 'auto-allow' ? 'pc-auto' : p.decision === 'deny' ? 'pc-deny' : 'pc-ask'}`}>{p.decision}</span>
            <span>
              <span className="pr-tool">{p.tool}</span>
              <span style={{ fontFamily: 'var(--mono)', fontSize: 11.5, color: 'var(--cw-text-3)' }}> {JSON.stringify(p.input)}</span>
              <div className="pr-rule">命中规则：{p.rule}</div>
            </span>
          </div>
        )) : <div className="empty-hint">尚无权限判定。</div>}
      </div>
    </div>
  )
}
