#!/usr/bin/env python3
"""
Claude Code Playground — 真实模式后端
最小 agent loop（bash / read_file / edit_file + 权限门），
通过 WebSocket 以与前端演示模式完全相同的事件协议推送内部状态。

运行:
  pip install anthropic websockets
  ANTHROPIC_API_KEY=sk-... python server.py
"""
import asyncio, json, os, re, subprocess, sys

try:
    import websockets
    from anthropic import Anthropic
except ImportError:
    print("请先安装依赖: pip install anthropic websockets"); sys.exit(1)

MODEL = os.environ.get("MODEL_ID", "claude-sonnet-4-6")
WORKDIR = os.environ.get("PLAYGROUND_CWD", os.getcwd())

SYSTEM = f"""You are a coding agent. You operate in a loop: think, call tools, observe results, repeat until done.
Rules: prefer reading files before editing; verify your changes; stop and summarize when complete.
cwd: {WORKDIR}"""

TOOLS = [
    {"name": "bash", "description": "Run a shell command and return stdout/stderr.",
     "input_schema": {"type": "object", "properties": {"command": {"type": "string"}}, "required": ["command"]}},
    {"name": "read_file", "description": "Read a file and return its content.",
     "input_schema": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}},
    {"name": "edit_file", "description": "Replace old_str with new_str in a file (exact match, once).",
     "input_schema": {"type": "object", "properties": {"path": {"type": "string"}, "old_str": {"type": "string"}, "new_str": {"type": "string"}}, "required": ["path", "old_str", "new_str"]}},
]

DANGEROUS = re.compile(r"rm\s+-rf|sudo|shutdown|reboot|>\s*/dev/|mkfs|dd\s+if=")
READONLY = re.compile(r"^\s*(ls|cat|head|tail|grep|find|pwd|echo|wc|git (status|log|diff)|python[3]? -m pytest|pytest)\b")

def tok(s): return max(1, len(str(s)) // 4)  # 粗略 token 估算

def run_tool(name, inp):
    try:
        if name == "bash":
            r = subprocess.run(inp["command"], shell=True, capture_output=True, text=True, timeout=60, cwd=WORKDIR)
            out = (r.stdout + r.stderr).strip() or "(no output)"
            return out[:4000], r.returncode != 0
        if name == "read_file":
            p = os.path.join(WORKDIR, inp["path"])
            return open(p).read()[:8000], False
        if name == "edit_file":
            p = os.path.join(WORKDIR, inp["path"])
            s = open(p).read()
            if inp["old_str"] not in s: return "old_str not found", True
            open(p, "w").write(s.replace(inp["old_str"], inp["new_str"], 1))
            return "OK. 1 replacement.", False
    except Exception as e:
        return f"error: {e}", True
    return "unknown tool", True

def check_permission(name, inp):
    if name == "read_file": return "auto-allow", "read-is-always-safe"
    if name == "edit_file": return "ask-allow", "write-requires-approval (auto-approved in playground)"
    cmd = inp.get("command", "")
    if DANGEROUS.search(cmd): return "deny", "dangerous-command-blocklist"
    if READONLY.match(cmd): return "auto-allow", "readonly-command"
    return "ask-allow", "default-ask (auto-approved in playground)"

class Session:
    def __init__(self, ws):
        self.ws = ws; self.seq = 0
        self.messages = []; self.state = {"turn": 0, "apiCalls": 0, "inputTokens": 0, "outputTokens": 0, "contextTokens": 0}
        self.client = Anthropic()
        self.sent_startup = False

    async def emit(self, **e):
        e["seq"] = self.seq; self.seq += 1
        await self.ws.send(json.dumps({"type": "event", "event": e}, ensure_ascii=False))

    async def startup(self):
        st = tok(SYSTEM); tt = tok(json.dumps(TOOLS))
        self.state["contextTokens"] = st + tt
        await self.emit(kind="session_start", vis="full", term=f"live session · cwd: {WORKDIR}", termStyle="meta",
                        note="真实模式：左边输入任何任务，右边剖析真实的 agent loop。", state=dict(self.state))
        await self.emit(kind="system_prompt", vis="hidden", systemPrompt=SYSTEM,
                        note=f"系统提示词装入上下文（约 {st} token）。",
                        ctx={"cat": "system", "label": "System prompt", "tokens": st}, state=dict(self.state))
        await self.emit(kind="tools_registered", vis="hidden", tools=TOOLS,
                        note=f"{len(TOOLS)} 个工具 schema 注入（约 {tt} token）。",
                        ctx={"cat": "tools", "label": f"Tool schemas ×{len(TOOLS)}", "tokens": tt}, state=dict(self.state))

    async def turn(self, text):
        if not self.sent_startup:
            await self.startup(); self.sent_startup = True
        self.state["turn"] += 1
        self.messages.append({"role": "user", "content": [{"type": "text", "text": text}]})
        self.state["contextTokens"] += tok(text)
        await self.emit(kind="user_input", vis="full", term=text, termStyle="user",
                        note="你的输入追加为 user 消息。",
                        msgAppend={"role": "user", "content": [{"type": "text", "text": text}]},
                        ctx={"cat": "user", "label": "用户输入", "tokens": tok(text)}, state=dict(self.state))

        for _ in range(20):  # max turns 保护
            self.state["apiCalls"] += 1
            net_id = f"call-{self.state['apiCalls']}"
            req_body = {"model": MODEL, "max_tokens": 4000,
                        "system": SYSTEM[:600],
                        "tools": [t["name"] for t in TOOLS],
                        "messages": [{"role": m["role"],
                                      "content": json.dumps(m["content"], ensure_ascii=False)[:400]}
                                     for m in self.messages[-6:]]}
            await self.emit(kind="llm_request", vis="hidden",
                            request={"model": MODEL, "system": f"({tok(SYSTEM)} tokens)",
                                     "messagesCount": len(self.messages), "toolsCount": len(TOOLS), "maxTokens": 4000},
                            net={"id": net_id, "phase": "request", "model": MODEL,
                                 "url": "https://api.anthropic.com/v1/messages", "body": req_body},
                            note=f"第 {self.state['apiCalls']} 次 API 调用，发送 {len(self.messages)} 条消息。", state=dict(self.state))
            import time as _t
            _t0 = _t.monotonic()
            resp = await asyncio.to_thread(
                self.client.messages.create, model=MODEL, system=SYSTEM,
                messages=self.messages, tools=TOOLS, max_tokens=4000)
            _dur = int((_t.monotonic() - _t0) * 1000)
            self.state["inputTokens"] += resp.usage.input_tokens
            self.state["outputTokens"] += resp.usage.output_tokens
            self.state["stopReason"] = resp.stop_reason
            self.state["contextTokens"] = resp.usage.input_tokens + resp.usage.output_tokens
            content = [b.model_dump() for b in resp.content]
            self.messages.append({"role": "assistant", "content": content})
            usage_d = {"input_tokens": resp.usage.input_tokens, "output_tokens": resp.usage.output_tokens,
                       "cache_read_input_tokens": getattr(resp.usage, "cache_read_input_tokens", 0) or 0,
                       "cache_creation_input_tokens": getattr(resp.usage, "cache_creation_input_tokens", 0) or 0}
            res_body = {"stop_reason": resp.stop_reason, "usage": usage_d,
                        "content": [{k: (str(v)[:400] if k != "input" else v) for k, v in b.model_dump().items()
                                     if k in ("type", "text", "name", "input", "id")} for b in resp.content]}
            await self.emit(kind="llm_response", vis="hidden",
                            net={"id": net_id, "phase": "response", "status": 200, "durationMs": _dur,
                                 "stopReason": resp.stop_reason, "usage": usage_d, "body": res_body},
                            note=f"stop_reason: <b>{resp.stop_reason}</b> · {_dur}ms · in {resp.usage.input_tokens} / out {resp.usage.output_tokens} tokens",
                            state=dict(self.state))

            results = []
            for b in resp.content:
                if b.type == "text" and b.text.strip():
                    await self.emit(kind="assistant_text", vis="full", term=b.text, termStyle="assistant",
                                    msgAppend={"role": "assistant", "content": [{"type": "text", "text": b.text}]},
                                    ctx={"cat": "assistant", "label": "Claude 文本", "tokens": tok(b.text)},
                                    note="模型输出文本。", state=dict(self.state))
                elif b.type == "tool_use":
                    inp = b.input
                    await self.emit(kind="tool_use", vis="brief",
                                    term=f"⏺ {b.name}({json.dumps(inp, ensure_ascii=False)[:80]})", termStyle="tool",
                                    msgAppend={"role": "assistant", "content": [{"type": "tool_use", "id": b.id, "name": b.name, "input": inp}]},
                                    tool={"name": b.name, "input": inp},
                                    ctx={"cat": "assistant", "label": f"tool_use: {b.name}", "tokens": tok(json.dumps(inp))},
                                    note="模型发起工具调用。", state=dict(self.state))
                    decision, rule = check_permission(b.name, inp)
                    await self.emit(kind="permission_check", vis="hidden" if decision == "auto-allow" else "full",
                                    term=None if decision == "auto-allow" else f"  ? {b.name} → {decision}",
                                    termStyle="permission",
                                    permission={"tool": b.name, "input": inp, "decision": decision, "rule": rule},
                                    note=f"权限判定：{decision}（{rule}）", state=dict(self.state))
                    if decision == "deny":
                        out, err = "Permission denied by policy.", True
                    else:
                        out, err = await asyncio.to_thread(run_tool, b.name, inp)
                    results.append({"type": "tool_result", "tool_use_id": b.id, "content": out, "is_error": err})
                    await self.emit(kind="tool_result", vis="brief",
                                    term=f"  ⎿ {out.splitlines()[0][:90] if out else '(empty)'}",
                                    termStyle="error" if err else "result",
                                    msgAppend={"role": "user", "content": [{"type": "tool_result", "tool_use_id": b.id, "content": out[:2000], "is_error": err}]},
                                    tool={"name": b.name, "output": out[:300], "is_error": err},
                                    ctx={"cat": "tool_result", "label": f"{b.name} 结果", "tokens": tok(out)},
                                    note="工具结果以 user 角色回灌 messages[]。", state=dict(self.state))

            if resp.stop_reason != "tool_use" or not results:
                break
            self.messages.append({"role": "user", "content": results})

        await self.emit(kind="turn_end", vis="full",
                        term=f"─ 完成 · 本轮累计 {self.state['apiCalls']} 次 API 调用 ─", termStyle="meta",
                        note="stop_reason ≠ tool_use → 循环退出，等待下一条输入。", state=dict(self.state))
        await self.ws.send(json.dumps({"type": "turn_done"}))

async def handler(ws):
    s = Session(ws)
    try:
        async for raw in ws:
            m = json.loads(raw)
            if m.get("type") == "user_input":
                await s.turn(m["text"])
    except websockets.ConnectionClosed:
        pass

async def main():
    if not os.environ.get("ANTHROPIC_API_KEY"):
        print("⚠ 未设置 ANTHROPIC_API_KEY"); sys.exit(1)
    print(f"Playground 后端就绪: ws://localhost:8765 · cwd={WORKDIR}")
    async with websockets.serve(handler, "localhost", 8765):
        await asyncio.Future()

if __name__ == "__main__":
    asyncio.run(main())
