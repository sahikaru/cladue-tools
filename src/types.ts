// ===== 统一事件协议：演示回放与真实后端共用 =====
export type Vis = 'hidden' | 'brief' | 'full'

export type EventKind =
  | 'session_start' | 'system_prompt' | 'tools_registered'
  | 'user_input' | 'llm_request' | 'llm_response'
  | 'assistant_text' | 'tool_use' | 'permission_check'
  | 'tool_result' | 'turn_end' | 'session_end'

export interface ToolSchema { name: string; description: string; input_schema: any }

export interface ContentBlock {
  type: 'text' | 'tool_use' | 'tool_result' | 'thinking'
  text?: string
  id?: string; name?: string; input?: any
  tool_use_id?: string; content?: string; is_error?: boolean
}
export interface Msg { role: 'user' | 'assistant'; content: ContentBlock[] }

export interface LoopState {
  turn: number; apiCalls: number
  inputTokens: number; outputTokens: number; contextTokens: number
  stopReason?: string
}

export interface PermissionRecord {
  tool: string; input: any
  decision: 'auto-allow' | 'ask-allow' | 'deny'
  rule: string
}

export type CtxCat = 'system' | 'tools' | 'user' | 'assistant' | 'tool_result' | 'summary'

export interface PgEvent {
  seq: number
  kind: EventKind
  vis: Vis
  term?: string
  termStyle?: 'user' | 'assistant' | 'tool' | 'result' | 'error' | 'meta' | 'permission'
  note?: string
  msgAppend?: Msg
  blockAppend?: ContentBlock
  tool?: { name: string; input?: any; output?: string; is_error?: boolean; durationMs?: number }
  tools?: ToolSchema[]
  systemPrompt?: string
  request?: { model: string; system: string; messagesCount: number; toolsCount: number; maxTokens: number }
  permission?: PermissionRecord
  state?: Partial<LoopState>
  ctx?: { cat: CtxCat; label: string; tokens: number }
  /** 网络请求面板：request/response 按 id 配对 */
  net?: {
    id: string
    phase: 'request' | 'response'
    model?: string
    url?: string
    status?: number
    durationMs?: number
    stopReason?: string
    usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
    body?: any
  }
}

export const CTX_COLORS: Record<CtxCat, string> = {
  system: '#6B6964', tools: '#9B7BC4', user: '#558A42',
  assistant: '#D97757', tool_result: '#8A8880', summary: '#A09E96',
}
export const CTX_LABELS: Record<CtxCat, string> = {
  system: '系统提示词', tools: '工具定义', user: '用户消息',
  assistant: 'Claude 输出', tool_result: '工具结果', summary: '压缩摘要',
}
export const VIS_LABEL: Record<Vis, string> = {
  hidden: '终端不可见', brief: '终端一行摘要', full: '终端完整显示',
}
export const MAX_CONTEXT = 200000
