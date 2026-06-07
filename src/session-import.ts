// 解析 Claude Code 本地会话日志 → 统一事件流
// 解析/分类/配对核心来自 claude-devtools (MIT) — 见 src/vendor/claude-devtools/
import type { ContentBlock, PgEvent } from './types'
import type { ParsedMessage } from './vendor/claude-devtools/types'
import { classifyMessages } from './vendor/claude-devtools/analysis/MessageClassifier'
import { buildToolExecutions } from './vendor/claude-devtools/analysis/ToolExecutionBuilder'
import { extractToolCalls, extractToolResults } from './vendor/claude-devtools/utils/toolExtraction'
import { countContentTokens, countTokens } from './vendor/claude-devtools/utils/tokenizer'
import { sanitizeDisplayContent } from './vendor/claude-devtools/shared/contentSanitizer'

const firstLine = (s: string) => (s || '').split('\n').find(l => l.trim()) || '(empty)'

export interface ImportResult { events: PgEvent[]; warnings: string[] }

/** raw JSONL 行 → claude-devtools 的 ParsedMessage */
function toParsed(rows: any[]): ParsedMessage[] {
  const out: ParsedMessage[] = []
  for (const r of rows) {
    if (r.type !== 'user' && r.type !== 'assistant' && r.type !== 'system') continue
    const m = r.message || {}
    const content = m.content ?? r.content ?? ''
    out.push({
      uuid: r.uuid || `gen-${out.length}`,
      parentUuid: r.parentUuid ?? null,
      type: r.type,
      timestamp: new Date(r.timestamp || 0),
      role: m.role,
      content,
      usage: m.usage,
      model: m.model,
      cwd: r.cwd,
      gitBranch: r.gitBranch,
      agentId: r.agentId,
      isSidechain: !!r.isSidechain,
      isMeta: !!r.isMeta,
      userType: r.userType,
      toolCalls: extractToolCalls(content),
      toolResults: extractToolResults(content),
      toolUseResult: r.toolUseResult,
      isCompactSummary: !!r.isCompactSummary,
      requestId: r.requestId,
    } as ParsedMessage)
  }
  return out
}

export function parseSessionJsonl(text: string): ImportResult {
  const warnings: string[] = []
  const rows: any[] = []
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (!t) continue
    try { rows.push(JSON.parse(t)) } catch { warnings.push('存在非法 JSON 行，已跳过') }
  }
  if (!rows.length) return { events: [], warnings: ['文件为空或不是 JSONL'] }

  const parsed = toParsed(rows)
  const classified = classifyMessages(parsed)
  const executions = buildToolExecutions(parsed)
  // tool_use_id → 执行信息（真实耗时）
  const execById = new Map<string, { durationMs?: number }>()
  for (const ex of executions) execById.set(ex.toolCall.id, { durationMs: ex.durationMs })

  let seq = 0
  const ev = (e: Omit<PgEvent, 'seq'>): PgEvent => ({ seq: seq++, ...e })
  const events: PgEvent[] = []
  const st = { turn: 0, apiCalls: 0, inputTokens: 0, outputTokens: 0, contextTokens: 0 } as any
  let noiseCount = 0

  const summary = rows.find(r => r.type === 'summary')?.summary
  const model = parsed.find(p => p.model)?.model
  events.push(ev({
    kind: 'session_start', vis: 'full', termStyle: 'meta',
    term: `已导入本地会话${model ? ' · ' + model : ''}${summary ? ' · ' + summary : ''}`,
    note: '真实会话逐帧回放。消息分类、工具配对与真实耗时来自 <b>claude-devtools</b> 解析管线。',
    state: { ...st },
  }))

  const seenReq = new Set<string>()
  let lastTs: Date | null = null
  let lastUserPreview = ''
  for (const { message: p, category } of classified) {
    const tag = p.isSidechain ? '⊢ [子Agent] ' : ''
    const blocks: any[] = typeof p.content === 'string'
      ? [{ type: 'text', text: p.content }] : (p.content as any[])

    // —— 硬噪声：Claude Code 自己都过滤掉的系统元信息，教学上展示为隐形事件 ——
    if (category === 'hardNoise') {
      noiseCount++
      const t = typeof p.content === 'string' ? p.content : JSON.stringify(p.content)
      events.push(ev({
        kind: 'user_input', vis: 'hidden',
        note: '<b>硬噪声</b>——system-reminder / caveat 等注入元信息，claude-devtools 默认过滤，但它确实占用上下文。',
        ctx: { cat: 'user', label: '注入元信息(噪声)', tokens: countTokens(t) },
        state: { ...st },
      }))
      continue
    }

    // —— 压缩摘要 ——
    if (category === 'compact') {
      const t = typeof p.content === 'string' ? p.content : ''
      st.contextTokens = countTokens(t)
      events.push(ev({
        kind: 'user_input', vis: 'brief', termStyle: 'meta',
        term: '─ 上下文已压缩（auto-compact）─',
        note: '<b>压缩边界</b>：历史被一段 LLM 摘要替换，上下文从此处重新计数。这就是 Claude Code 的 auto-compact 在日志里的样子。',
        msgAppend: { role: 'user', content: [{ type: 'text', text: t.slice(0, 4000) }] },
        ctx: { cat: 'summary', label: '压缩摘要', tokens: countTokens(t) },
        state: { ...st },
      }))
      continue
    }

    // —— 本地命令输出（! 命令 / slash 输出） ——
    if (category === 'system') {
      const t = sanitizeDisplayContent(typeof p.content === 'string' ? p.content : '')
      st.contextTokens += countTokens(t)
      events.push(ev({
        kind: 'tool_result', vis: 'brief', termStyle: 'result',
        term: `  ⎿ [本地命令输出] ${firstLine(t).slice(0, 80)}`,
        note: '本地命令（! 前缀 / slash 命令）的输出，以 user 消息身份进入上下文。',
        msgAppend: { role: 'user', content: [{ type: 'text', text: t.slice(0, 2000) }] },
        ctx: { cat: 'user', label: '本地命令输出', tokens: countTokens(t) },
        state: { ...st },
      }))
      continue
    }

    if (p.timestamp && !isNaN(p.timestamp.getTime())) {
      if (p.type === 'user') lastTs = p.timestamp
      if (p.type === 'user' && typeof p.content === 'string') lastUserPreview = p.content.slice(0, 120)
    }
    // —— 真实用户输入 ——
    if (category === 'user') {
      for (const b of blocks) {
        if (b.type === 'text' && (b.text || '').trim()) {
          const txt = sanitizeDisplayContent(b.text.trim())
          if (!p.isSidechain) st.turn += 1
          st.contextTokens += countTokens(txt)
          events.push(ev({
            kind: 'user_input', vis: 'full', termStyle: 'user',
            term: tag + (txt.length > 600 ? txt.slice(0, 600) + ' …' : txt),
            note: p.isSidechain ? '子 Agent 收到的任务指令。' : '你的输入（用户交互）。',
            msgAppend: { role: 'user', content: [{ type: 'text', text: txt }] },
            ctx: { cat: 'user', label: p.isSidechain ? '子Agent任务' : '用户输入', tokens: countTokens(txt) },
            state: { ...st },
          }))
        }
      }
      // 用户消息里也可能带 tool_result（权限批准后的结果）
      for (const tr of p.toolResults) {
        const out = typeof tr.content === 'string' ? tr.content : JSON.stringify(tr.content ?? '')
        st.contextTokens += countTokens(out)
        events.push(ev({
          kind: 'tool_result', vis: 'brief',
          term: `${tag}  ⎿ ${firstLine(out).slice(0, 100)}`,
          termStyle: tr.isError ? 'error' : 'result',
          msgAppend: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tr.toolUseId, content: out.slice(0, 4000), is_error: tr.isError }] },
          tool: { name: '(配对见工具页)', output: firstLine(out).slice(0, 200), is_error: !!tr.isError },
          ctx: { cat: 'tool_result', label: '工具结果', tokens: countTokens(out) },
          note: '工具结果以 user 角色回灌 messages[]。',
          state: { ...st },
        }))
      }
      continue
    }

    // —— AI 类别中的 user 型消息：tool_result 载体 ——
    if (p.type === 'user') {
      for (const tr of p.toolResults) {
        const out = typeof tr.content === 'string' ? tr.content : JSON.stringify(tr.content ?? '')
        st.contextTokens += countTokens(out)
        events.push(ev({
          kind: 'tool_result', vis: 'brief',
          term: `${tag}  ⎿ ${firstLine(out).slice(0, 100)}`,
          termStyle: tr.isError ? 'error' : 'result',
          msgAppend: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tr.toolUseId, content: out.slice(0, 4000), is_error: tr.isError }] },
          tool: { name: '(配对见工具页)', output: firstLine(out).slice(0, 200), is_error: !!tr.isError },
          ctx: { cat: 'tool_result', label: '工具结果', tokens: countTokens(out) },
          note: '工具结果以 user 角色回灌 messages[]。',
          state: { ...st },
        }))
      }
      continue
    }

    // —— AI 消息（assistant） ——
    if (p.type === 'assistant') {
      const dedup = p.requestId && seenReq.has(p.requestId)
      if (!dedup) {
        if (p.requestId) seenReq.add(p.requestId)
        st.apiCalls += 1
        const u: any = p.usage || {}
        const inTk = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0)
        st.inputTokens += u.input_tokens || 0
        st.outputTokens += u.output_tokens || 0
        if (inTk) st.contextTokens = inTk + (u.output_tokens || 0)
        const netId = p.requestId || `call-${st.apiCalls}`
        const durMs = lastTs && p.timestamp ? Math.max(0, p.timestamp.getTime() - lastTs.getTime()) : undefined
        events.push(ev({
          kind: 'llm_request', vis: 'hidden',
          note: `API 调用 #${st.apiCalls}${u.cache_read_input_tokens ? ` · 提示缓存命中 ${(+u.cache_read_input_tokens).toLocaleString()} tk` : ''}`,
          request: { model: p.model || '?', system: '(见 ~/.claude 配置)', messagesCount: -1, toolsCount: -1, maxTokens: -1 },
          net: { id: netId, phase: 'request', model: p.model,
            body: { model: p.model, note: '请求体由日志重建', messages_so_far: events.filter(x => x.msgAppend).length,
              last_message: lastUserPreview } },
          state: { ...st },
        }))
        events.push(ev({
          kind: 'llm_response', vis: 'hidden',
          note: `响应到达${durMs != null ? ` · 距上一事件 ${(durMs / 1000).toFixed(1)}s` : ''} · in ${(inTk || 0).toLocaleString()} / out ${(u.output_tokens || 0).toLocaleString()} tk`,
          net: { id: netId, phase: 'response', status: 200, durationMs: durMs,
            stopReason: (p as any).stop_reason || undefined, usage: u,
            body: { usage: u, content: blocks.map((b: any) => b.type === 'thinking'
              ? { type: 'thinking', text: (b.thinking || '').slice(0, 500) }
              : b.type === 'text' ? { type: 'text', text: (b.text || '').slice(0, 500) }
              : { type: b.type, name: b.name, input: b.input }) } },
          state: { ...st },
        }))
      }
      for (const b of blocks) {
        if (b.type === 'thinking') {
          events.push(ev({
            kind: 'assistant_text', vis: 'hidden',
            note: '<b>thinking 块</b>——模型的内部推理，终端从不显示，但真实占用 token。',
            msgAppend: { role: 'assistant', content: [{ type: 'thinking', text: b.thinking || b.text || '' }] },
            ctx: { cat: 'assistant', label: 'thinking', tokens: countContentTokens([b]) },
            state: { ...st },
          }))
        } else if (b.type === 'text' && (b.text || '').trim()) {
          events.push(ev({
            kind: 'assistant_text', vis: 'full',
            term: tag + b.text, termStyle: 'assistant',
            msgAppend: { role: 'assistant', content: [{ type: 'text', text: b.text }] },
            ctx: { cat: 'assistant', label: 'Claude 文本', tokens: countTokens(b.text) },
            note: '模型输出文本。', state: { ...st },
          }))
        }
      }
      for (const tc of p.toolCalls) {
        const dur = execById.get(tc.id)?.durationMs
        events.push(ev({
          kind: 'tool_use', vis: 'brief',
          term: `${tag}⏺ ${tc.name}(${JSON.stringify(tc.input ?? {}).slice(0, 90)})`,
          termStyle: 'tool',
          msgAppend: { role: 'assistant', content: [{ type: 'tool_use', id: tc.id, name: tc.name, input: tc.input }] },
          tool: { name: tc.name, input: tc.input, durationMs: dur },
          ctx: { cat: 'assistant', label: `tool_use: ${tc.name}`, tokens: countContentTokens([{ type: 'tool_use', input: tc.input }]) },
          note: `模型调用 <b>${tc.name}</b>${dur != null ? `（真实耗时 ${dur}ms，由时间戳配对得出）` : ''}。`,
          state: { ...st },
        }))
      }
      if ((p as any).usage?.stop_reason || (p as any).stop_reason) {
        st.stopReason = (p as any).stop_reason || (p as any).usage?.stop_reason
      }
    }
  }

  events.push(ev({
    kind: 'session_end', vis: 'full', termStyle: 'meta',
    term: `─ 会话结束 · ${st.apiCalls} 次 API 调用 · ${executions.length} 次工具执行 · 输出 ${st.outputTokens.toLocaleString()} tokens${noiseCount ? ` · 过滤噪声 ${noiseCount} 条` : ''} ─`,
    note: '回放完毕。工具页可看每次调用的真实耗时（startTime/endTime 配对）。',
    state: { ...st },
  }))
  return { events, warnings }
}
