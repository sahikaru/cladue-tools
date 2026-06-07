import type { PgEvent, ToolSchema } from '../types'

const SYSTEM_PROMPT = `You are a coding agent. You operate in a loop: think, call tools, observe results, repeat until the task is done.

Rules:
- Prefer reading files before editing them.
- Run tests after every change.
- Use bash for anything the dedicated tools don't cover.
- Stop when the task is complete and summarize what you did.

cwd: /home/user/demo-project (git repo, branch: main)`

export const DEMO_TOOLS: ToolSchema[] = [
  { name: 'bash', description: 'Run a shell command and return stdout/stderr.',
    input_schema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } },
  { name: 'read_file', description: 'Read a file and return its content with line numbers.',
    input_schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  { name: 'edit_file', description: 'Replace old_str with new_str in a file (exact match).',
    input_schema: { type: 'object', properties: { path: { type: 'string' }, old_str: { type: 'string' }, new_str: { type: 'string' } }, required: ['path','old_str','new_str'] } },
]

const UTILS_PY = `  1  import re
  2
  3  def slugify(text):
  4      """Turn a title into a URL slug."""
  5      text = text.lower()
  6      text = re.sub(r'[^a-z0-9]+', '-', text)
  7      return text
  8
  9  def truncate(s, n):
 10      return s[:n]`


const NET_URL = 'https://api.anthropic.com/v1/messages'
const netReq = (id: string, msgs: number, lastMsg: string) => ({
  id, phase: 'request' as const, model: 'claude-sonnet-4-6', url: NET_URL,
  body: { model: 'claude-sonnet-4-6', max_tokens: 8000,
    system: '(1,180 tokens — agent 行为规则)',
    tools: ['bash', 'read_file', 'edit_file'],
    messages: `[${msgs} 条] 最后一条: ${lastMsg}` } })
const netRes = (id: string, stop: string, inTk: number, outTk: number, dur: number, content: any) => ({
  id, phase: 'response' as const, status: 200, durationMs: dur, stopReason: stop,
  usage: { input_tokens: inTk, output_tokens: outTk },
  body: { stop_reason: stop, usage: { input_tokens: inTk, output_tokens: outTk }, content } })

let i = 0
const ev = (e: Omit<PgEvent,'seq'>): PgEvent => ({ seq: i++, ...e })

export const DEMO_EVENTS: PgEvent[] = [
  ev({ kind:'session_start', vis:'full', term:'Claude Code Playground · demo session', termStyle:'meta',
    note:'会话开始。接下来发生的一切，右侧都会逐帧剖析：哪些进了 messages[]，哪些是终端永远不给你看的。',
    state:{ turn:0, apiCalls:0, inputTokens:0, outputTokens:0, contextTokens:0 } }),

  ev({ kind:'system_prompt', vis:'hidden',
    note:'<b>系统提示词装入上下文</b>——约 1,180 token。它定义了 agent 的行为边界（先读后改、改完跑测试），但终端里你永远看不到它。',
    systemPrompt: SYSTEM_PROMPT,
    ctx:{ cat:'system', label:'System prompt', tokens:1180 },
    state:{ contextTokens:1180 } }),

  ev({ kind:'tools_registered', vis:'hidden',
    note:'<b>3 个工具的 JSON Schema 注入请求</b>——bash / read_file / edit_file，共约 640 token。模型靠这些 schema 知道自己"有哪些手"。同样：终端不可见。',
    tools: DEMO_TOOLS,
    ctx:{ cat:'tools', label:'Tool schemas ×3', tokens:640 },
    state:{ contextTokens:1820 } }),

  ev({ kind:'user_input', vis:'full', term:'修复 utils.py 里失败的测试', termStyle:'user',
    note:'你的输入成为 messages[] 的第一条 <b>user</b> 消息。注意：它前面其实已经有 ~1,820 token 的"看不见的前置上下文"了。',
    msgAppend:{ role:'user', content:[{ type:'text', text:'修复 utils.py 里失败的测试' }] },
    ctx:{ cat:'user', label:'用户输入', tokens:22 },
    state:{ turn:1, contextTokens:1842 } }),

  ev({ kind:'llm_request', vis:'hidden',
    note:'<b>第 1 次 API 调用</b>。请求体 = system + tools + messages（1 条）。这是 agent loop 的"心跳"——之后每拿到一次工具结果都会再发一次。',
    request:{ model:'claude-sonnet-4-6', system:'(1,180 tokens)', messagesCount:1, toolsCount:3, maxTokens:8000 },
    net: netReq('req1', 1, 'user: 修复 utils.py 里失败的测试'),
    state:{ apiCalls:1, inputTokens:1842 } }),

  ev({ kind:'llm_response', vis:'hidden',
    note:'模型返回 <b>stop_reason: "tool_use"</b>——它没有直接回答，而是决定先跑测试看看错在哪。这就是循环继续的信号。',
    net: netRes('req1','tool_use',1842,96,2100,[{type:'tool_use',name:'bash',input:{command:'python -m pytest -x -q'}}]),
    state:{ stopReason:'tool_use', outputTokens:96 } }),

  ev({ kind:'tool_use', vis:'brief', term:'⏺ Bash(python -m pytest -x -q)', termStyle:'tool',
    note:'终端只给你一行摘要，但 messages[] 里 assistant 消息追加的是完整的 <b>tool_use 块</b>：id、name、input 一应俱全。',
    msgAppend:{ role:'assistant', content:[{ type:'tool_use', id:'toolu_01', name:'bash', input:{ command:'python -m pytest -x -q' } }] },
    tool:{ name:'bash', input:{ command:'python -m pytest -x -q' } },
    ctx:{ cat:'assistant', label:'tool_use: bash(pytest)', tokens:96 },
    state:{ contextTokens:1938 } }),

  ev({ kind:'permission_check', vis:'hidden',
    note:'<b>权限门</b>：pytest 是只读命令，命中 auto-allow 规则，无需打扰你。若是 rm -rf 之类则会弹出确认。这层判断也完全发生在终端之外。',
    permission:{ tool:'bash', input:{ command:'python -m pytest -x -q' }, decision:'auto-allow', rule:'readonly-command (pytest)' } }),

  ev({ kind:'tool_result', vis:'brief', term:'  ⎿ FAILED tests/test_utils.py::test_slugify_strips_dashes', termStyle:'error',
    note:'工具结果以 <b>user 角色</b>回灌进 messages[]（tool_result 块）——对模型来说，"世界的反馈"和"用户的话"走的是同一条通道。',
    msgAppend:{ role:'user', content:[{ type:'tool_result', tool_use_id:'toolu_01', content:'FAILED tests/test_utils.py::test_slugify_strips_dashes\nAssertionError: assert slugify("Hello, World!") == "hello-world"\n  got: "hello-world-"\n1 failed, 3 passed in 0.21s' }] },
    tool:{ name:'bash', output:'1 failed, 3 passed — slugify 末尾多了一个 "-"', is_error:true, durationMs:430 },
    ctx:{ cat:'tool_result', label:'pytest 输出', tokens:118 },
    state:{ contextTokens:2056 } }),

  ev({ kind:'llm_request', vis:'hidden',
    note:'第 2 次 API 调用：messages 已有 3 条。注意 <b>input token 在每轮递增</b>——历史会全量重发，这就是上下文会"越用越贵"的原因。',
    request:{ model:'claude-sonnet-4-6', system:'(1,180 tokens)', messagesCount:3, toolsCount:3, maxTokens:8000 },
    net: netReq('req2', 3, 'tool_result: 1 failed, 3 passed'),
    state:{ apiCalls:2, inputTokens:2056 } }),

  ev({ kind:'tool_use', vis:'brief', term:'⏺ Read(utils.py)', termStyle:'tool',
    note:'模型遵循系统提示词"先读后改"。再次产生 tool_use 块。',
    net: netRes('req2','tool_use',2056,54,1800,[{type:'tool_use',name:'read_file',input:{path:'utils.py'}}]),
    msgAppend:{ role:'assistant', content:[{ type:'tool_use', id:'toolu_02', name:'read_file', input:{ path:'utils.py' } }] },
    tool:{ name:'read_file', input:{ path:'utils.py' } },
    ctx:{ cat:'assistant', label:'tool_use: read(utils.py)', tokens:54 },
    state:{ stopReason:'tool_use', contextTokens:2110 } }),

  ev({ kind:'permission_check', vis:'hidden',
    permission:{ tool:'read_file', input:{ path:'utils.py' }, decision:'auto-allow', rule:'read-is-always-safe' },
    note:'读文件永远安全 → auto-allow。' }),

  ev({ kind:'tool_result', vis:'brief', term:'  ⎿ 10 行 · slugify() 未去掉首尾连字符', termStyle:'result',
    note:'文件全文进入上下文。<b>每一次 Read 都是真金白银的 token</b>——这就是为什么真实的 Claude Code 有 layer-budget、micro-compact 这些机制。',
    msgAppend:{ role:'user', content:[{ type:'tool_result', tool_use_id:'toolu_02', content: UTILS_PY }] },
    tool:{ name:'read_file', output:'utils.py · 10 行', durationMs:12 },
    ctx:{ cat:'tool_result', label:'utils.py 全文', tokens:142 },
    state:{ contextTokens:2252 } }),

  ev({ kind:'llm_request', vis:'hidden',
    request:{ model:'claude-sonnet-4-6', system:'(1,180 tokens)', messagesCount:5, toolsCount:3, maxTokens:8000 },
    net: netReq('req3', 5, 'tool_result: utils.py 全文'),
    note:'第 3 次调用。模型现在"看到"了代码，可以定位 bug：正则替换后没有 strip 连字符。',
    state:{ apiCalls:3, inputTokens:2252 } }),

  ev({ kind:'tool_use', vis:'full', term:'⏺ Edit(utils.py)\n  - return text\n  + return text.strip("-")', termStyle:'tool',
    note:'<b>写操作终端必须完整展示</b>（vis: full）——这是 Claude Code 的设计价值观：破坏性越强，可见性越高。',
    net: netRes('req3','tool_use',2252,88,2400,[{type:'tool_use',name:'edit_file',input:{path:'utils.py',old_str:'    return text',new_str:'    return text.strip("-")'}}]),
    msgAppend:{ role:'assistant', content:[{ type:'tool_use', id:'toolu_03', name:'edit_file', input:{ path:'utils.py', old_str:'    return text', new_str:'    return text.strip("-")' } }] },
    tool:{ name:'edit_file', input:{ path:'utils.py', old_str:'    return text', new_str:'    return text.strip("-")' } },
    ctx:{ cat:'assistant', label:'tool_use: edit(utils.py)', tokens:88 },
    state:{ stopReason:'tool_use', contextTokens:2340 } }),

  ev({ kind:'permission_check', vis:'full', term:'  ? 允许编辑 utils.py？ → 允许 (ask-allow)', termStyle:'permission',
    note:'写操作命中 <b>ask 规则</b>：终端弹出确认。演示里自动选择"允许"。真实 Claude Code 中这一步就是你看到的权限对话框。',
    permission:{ tool:'edit_file', input:{ path:'utils.py' }, decision:'ask-allow', rule:'write-requires-approval' } }),

  ev({ kind:'tool_result', vis:'brief', term:'  ⎿ utils.py 已更新', termStyle:'result',
    msgAppend:{ role:'user', content:[{ type:'tool_result', tool_use_id:'toolu_03', content:'OK. utils.py updated (1 replacement).' }] },
    tool:{ name:'edit_file', output:'1 处替换成功', durationMs:8 },
    note:'编辑结果回灌。若此处配置了 PostToolUse 钩子（如 prettier/black），会在这里悄悄触发——同样不可见。',
    ctx:{ cat:'tool_result', label:'edit 确认', tokens:24 },
    state:{ contextTokens:2364 } }),

  ev({ kind:'llm_request', vis:'hidden',
    request:{ model:'claude-sonnet-4-6', system:'(1,180 tokens)', messagesCount:7, toolsCount:3, maxTokens:8000 },
    net: netReq('req4', 7, 'tool_result: OK. utils.py updated'),
    note:'第 4 次调用。系统提示词要求"改完必须跑测试"，看模型是否遵守。',
    state:{ apiCalls:4, inputTokens:2364 } }),

  ev({ kind:'tool_use', vis:'brief', term:'⏺ Bash(python -m pytest -q)', termStyle:'tool',
    net: netRes('req4','tool_use',2364,60,1600,[{type:'tool_use',name:'bash',input:{command:'python -m pytest -q'}}]),
    msgAppend:{ role:'assistant', content:[{ type:'tool_use', id:'toolu_04', name:'bash', input:{ command:'python -m pytest -q' } }] },
    tool:{ name:'bash', input:{ command:'python -m pytest -q' } },
    note:'模型自觉验证修改——这不是硬编码的流程，是系统提示词塑造的行为。',
    ctx:{ cat:'assistant', label:'tool_use: bash(pytest)', tokens:60 },
    state:{ stopReason:'tool_use', contextTokens:2424 } }),

  ev({ kind:'permission_check', vis:'hidden',
    permission:{ tool:'bash', input:{ command:'python -m pytest -q' }, decision:'auto-allow', rule:'readonly-command (pytest)' },
    note:'又是只读命令，静默放行。' }),

  ev({ kind:'tool_result', vis:'brief', term:'  ⎿ 4 passed in 0.19s ✓', termStyle:'result',
    msgAppend:{ role:'user', content:[{ type:'tool_result', tool_use_id:'toolu_04', content:'4 passed in 0.19s' }] },
    tool:{ name:'bash', output:'4 passed', durationMs:380 },
    ctx:{ cat:'tool_result', label:'pytest 通过', tokens:30 },
    state:{ contextTokens:2454 } }),

  ev({ kind:'llm_request', vis:'hidden',
    request:{ model:'claude-sonnet-4-6', system:'(1,180 tokens)', messagesCount:9, toolsCount:3, maxTokens:8000 },
    net: netReq('req5', 9, 'tool_result: 4 passed'),
    note:'第 5 次调用。任务已完成，预期模型不再调用工具。',
    state:{ apiCalls:5, inputTokens:2454 } }),

  ev({ kind:'assistant_text', vis:'full',
    net: netRes('req5','end_turn',2454,74,2900,[{type:'text',text:'已修复。slugify()...'}]),
    term:'已修复。slugify() 在正则替换后没有去掉首尾的连字符，\n在返回前加了 .strip("-")。4 个测试全部通过。', termStyle:'assistant',
    note:'模型返回纯文本、<b>stop_reason: "end_turn"</b> → 循环退出。这就是 agent 的全部秘密：while True + stop_reason 判断。',
    msgAppend:{ role:'assistant', content:[{ type:'text', text:'已修复。slugify() 在正则替换后没有去掉首尾的连字符，在返回前加了 .strip("-")。4 个测试全部通过。' }] },
    ctx:{ cat:'assistant', label:'最终回答', tokens:74 },
    state:{ stopReason:'end_turn', outputTokens:370, contextTokens:2528 } }),

  ev({ kind:'turn_end', vis:'full', term:'─ 完成 · 5 次 API 调用 · 4 次工具执行 ─', termStyle:'meta',
    note:'复盘：你在终端看到 9 行字，但 messages[] 里有 10 条消息、上下文 2,528 token、5 次往返。<b>终端是冰山一角，右边才是整座冰山。</b>',
    state:{ turn:1 } }),
]
