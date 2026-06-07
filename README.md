# Claude Code Playground

**左边是你看到的终端，右边是真正发生的事。**

一个网页版的 Claude Code 解剖台：左侧像在终端里使用 Claude Code 一样交互，右侧实时剖析 agent loop 的内部——`messages[]` 的每一条增量、每个工具调用的 schema 与输入输出、上下文窗口如何一段段被填满、权限门何时放行何时拦截、`stop_reason` 如何驱动整个循环。

设计语言参考 [Claude Code 官方文档的 context-window 交互页](https://code.claude.com/docs/en/context-window)：每个事件都标注三级终端可见性——**终端不可见 / 一行摘要 / 完整显示**，让你直观看到“终端是冰山一角”。

## 三种模式

| | 演示模式（默认） | 会话分析 | 真实模式 |
|---|---|---|---|
| 门槛 | 零配置，打开即玩 | 零配置，拖入文件 | 需 Anthropic API key |
| 内容 | 编排好的修 bug 会话，可播放/单步/拖动 | 回放你本机**真实发生过**的 Claude Code 会话 | 任意输入，真实 agent loop |
| 数据源 | 内置脚本 | `~/.claude/projects/<项目>/<会话id>.jsonl`（纯本地解析，不出浏览器） | `backend/server.py`（WebSocket） |

三种模式共用同一套**事件协议**（`src/types.ts` 中的 `PgEvent`），剖析面板对来源无感知。

会话分析模式的解析核心**直接融合了 [claude-devtools](https://github.com/matt1398/claude-devtools)（MIT）的工业级管线**（见 `src/vendor/claude-devtools/`）：消息五类分类（用户/系统/压缩/硬噪声/AI）、工具调用与结果按时间戳精确配对（**真实耗时**）、内容清洗与 token 估算。还原终端从不显示的细节：**thinking 块**、system-reminder 注入、auto-compact 压缩边界、提示缓存命中量、子 Agent (sidechain) 标注，以及你当时的每一条输入与工具交互。

## 快速开始

```sh
# 演示模式
npm install
npm run dev          # http://localhost:5173
# 或直接打开构建产物 dist/index.html

# 真实模式（另开终端）
cd backend
pip install -r requirements.txt
ANTHROPIC_API_KEY=sk-... python server.py   # ws://localhost:8765
# 然后在网页右上角切到「真实模式」
```

> ⚠️ 真实模式会在 `server.py` 启动目录下执行模型发起的 bash/编辑操作（危险命令有黑名单，写操作有权限标注，但本质是教学用途）。请在一次性目录里运行，勿暴露公网。

## 界面

整体交互与视觉对齐 [claude-devtools](https://github.com/matt1398/claude-devtools) 的 Soft Charcoal 暗色体系：左侧会话列表侧栏，中央会话区（用户消息右侧气泡、AI 活动左侧导轨分组、工具行可展开查看完整 I/O 与真实耗时），右侧剖析面板。播放控制与"隐形事件"开关为本项目教学特性。

## 剖析面板

- **上下文**：仿官方 docs 的堆叠条 + 逐项清单，每项标注 token 数与终端可见性
- **Messages**：完整 `messages[]`，text / tool_use / tool_result 块逐个展开，含从不入列但每次都发送的系统提示词
- **工具**：每个工具的 JSON Schema + 历次调用的 input/output 配对
- **网络**：DevTools 风格请求表——每次 `POST /v1/messages` 一行（model / stop_reason / in→out tokens / 缓存命中 / 时长），点击展开完整请求体与响应体。演示模式为编排数据，会话分析由日志重建，真实模式记录原始请求
- **状态**：API 调用数、token 累计、`stop_reason` 时间线（循环的脉搏）、权限判定记录

## 路线图（对应 learn-claude-code 章节）

- [x] s01–s03：循环 / 工具 / 权限（当前版本）
- [ ] s04 hooks：PreToolUse/PostToolUse 触发点位可视化
- [ ] s05 todo：计划面板
- [ ] s06 subagent：子 Agent 独立上下文的分屏剖析
- [ ] s08 compact：上下文压缩动画（四层管线）
- [x] 本地会话导入（~/.claude JSONL 回放剖析）
- [ ] 子 Agent (isSidechain) 独立树状视图
- [ ] 事件流导出（分享一次会话的完整剖析）

## 致谢

- 会话解析/分类/工具配对模块来自 [matt1398/claude-devtools](https://github.com/matt1398/claude-devtools)（MIT，已 vendor 至 `src/vendor/claude-devtools/`，含原 LICENSE）
- 后端 loop 移植自 [shareAI-lab/learn-claude-code](https://github.com/shareAI-lab/learn-claude-code) s01–s03
- 剖析信息结构借鉴 [yuyz0112/claude-code-reverse](https://github.com/yuyz0112/claude-code-reverse) 的日志可视化
- 视觉语言来自 [Claude Code 官方文档](https://code.claude.com/docs/en/context-window)
