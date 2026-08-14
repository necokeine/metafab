# Codex 本机登录与接入路径验证

验证日期：2026-08-14  
验证环境：macOS arm64、Node.js 26.7.0、Codex CLI 0.147.0、`@openai/codex-sdk` 0.147.0

## 结论

Metafab 可以直接复用用户已登录的本机 Codex，不需要读取凭据或解析 Codex 的私有 session 文件。

- **推荐主路径：TypeScript SDK。** `new Codex()` 默认启动本机 CLI 并继承它的登录状态；它提供类型化事件、`AbortSignal` 取消、thread ID 和 `resumeThread()`，与 Electron 的独立 runtime host 很匹配。
- **稳定降级路径：`codex exec --json`。** SDK 无法装载、版本不兼容或需要最小依赖时，直接管理子进程和 JSONL。续接使用 `codex exec resume <thread-id>`。
- **实验性增强路径：App Server。** 只有这条已验证路径提供双向审批请求、细粒度增量事件和确定的 `interrupted` 终态。等 Metafab 需要交互式审批时，可在版本固定、协议 schema 随版本生成、功能开关保护下接入；当前不作为默认路径。

官方资料：[Codex SDK](https://developers.openai.com/codex/sdk)、[Codex CLI 非交互模式](https://developers.openai.com/codex/cli/reference)、[Codex App Server](https://developers.openai.com/codex/app-server)。

## 本机登录与诊断边界

本机验证结果：

```text
$ command -v codex
/opt/homebrew/bin/codex
$ codex --version
codex-cli 0.147.0
$ codex login status
Logged in using ChatGPT
```

`codex doctor --json` 返回经过脱敏的 `schemaVersion: 1` 报告。它能提供 CLI 版本、安装来源、认证模式、配置加载、provider/WebSocket 可达性、sandbox 和 app-server 状态。验证报告显示 `auth.credentials.status: ok`、`stored auth mode: chatgpt`，没有输出 token 值。

不要仅按 `overallStatus` 判断能否运行：本次报告因非交互终端的 `TERM=dumb` 为 `fail`，但认证、网络和实际启动均成功。诊断应分别读取必要 check，并把未知 check 当作可扩展字段。

Metafab 的实现约束：

1. 只调用 `codex login status` 和脱敏的 `codex doctor --json`；不读取 `auth.json`、数据库或 rollout/session 文件。
2. 不向 SDK 传 `apiKey`，不设置或保存 token；让子进程继承用户启动 Metafab 时可见的 `CODEX_HOME` 和环境。
3. UI 只展示 `not_installed`、`not_logged_in`、`ready`、`degraded` 等归一化状态及脱敏详情，不保存完整 doctor 报告中的本机绝对路径。

## 能力矩阵

| 能力 | TypeScript SDK 0.147.0 | `codex exec` 0.147.0 | App Server 0.147.0 |
| --- | --- | --- | --- |
| 成熟度 | 官方 SDK；API 面较小 | CLI 文档标记 Stable | CLI 明确标记 experimental |
| 登录复用 | 是；默认包装本机 CLI | 是 | 是 |
| 启动 | `startThread().run()` | `codex exec` | `thread/start` + `turn/start` |
| 流式记录 | `runStreamed()` 类型化 async generator | `--json` JSONL | JSON-RPC 通知和文本/命令增量，最完整 |
| 续接 | `resumeThread(id)` | `exec resume <id>` | `thread/resume` |
| 取消 | `AbortSignal`；抛 `AbortError` | 给子进程发信号 | `turn/interrupt`，终态为 `interrupted` |
| 人工审批 | 只能设置 approval policy；没有审批回调 | 非交互运行没有双向审批协议 | server-initiated request，可 accept/decline/cancel |
| 异常表达 | 异常或 `turn.failed` 事件 | 非零退出码、stderr、error/turn.failed JSONL | `error` 后 `turn/completed(status=failed)` |
| 版本耦合 | 与随包 CLI/事件类型耦合 | 与 CLI JSONL 事件耦合 | 强耦合；官方建议按当前 CLI 生成 schema |

## 实测证据

### TypeScript SDK

从 npm 获取的 0.147.0 包声明 Node.js `>=18`，README 说明它包装 `codex` CLI 并通过 stdin/stdout 交换 JSONL。本项目已要求 Node.js 20+，满足约束。

同一个测试 thread 完成了：

```text
thread.started (id=01a000df-792f-7422-ae2a-2f3bc1a39cf4)
turn.started
item.completed: METAFAB_SDK_START_OK
turn.completed
resumeThread(same id): METAFAB_SDK_RESUME_OK
```

对长任务在 1 秒后触发 `AbortController.abort()`，事件先到 `thread.started`、`turn.started`，随后抛出：

```json
{"cancelled":true,"errorName":"AbortError","errorMessage":"The operation was aborted"}
```

因此 SDK 路径已满足启动、流式记录、取消和续接。取消后由 Metafab 根据 `AbortError` 写入自己的 `cancelled` 终态，不能等待 SDK 再给一个 terminal event。

### 稳定 CLI

启动命令以 `read-only` sandbox 和 `never` approval policy 执行，返回：

```jsonl
{"type":"thread.started","thread_id":"01a000dd-cf93-7e72-b01a-0875d6327ceb"}
{"type":"turn.started"}
{"type":"item.completed","item":{"type":"agent_message","text":"METAFAB_START_OK"}}
{"type":"turn.completed","usage":{"input_tokens":16164,"cached_input_tokens":11008,"output_tokens":9}}
```

`codex exec resume 01a000dd-cf93-7e72-b01a-0875d6327ceb ...` 返回同一 thread ID 和 `METAFAB_RESUME_OK`。

在 `turn.started` 后向进程发送 `SIGTERM`，结果为 `code: null, signal: SIGTERM`，且没有 `turn.completed`。所以 adapter 必须把“Metafab 已请求取消 + SIGTERM 退出”归一化为 `cancelled`；不能因缺少 terminal JSONL 把它判为 crash。

### 实验性 App Server

stdio JSON-RPC 完成 initialize、thread/start 和 turn/start。一个只读 sandbox 中的写命令产生：

```text
item/commandExecution/requestApproval
  threadId: present
  turnId: present
  command: /bin/zsh -lc 'touch metafab-app-server-probe'
client response: { decision: "decline" }
serverRequest/resolved
item/completed: commandExecution, status=declined
turn/completed: status=completed
```

探测文件未被创建。另一次长命令在 `item/started(commandExecution)` 后调用 `turn/interrupt`，服务端响应成功并最终发送 `turn/completed: status=interrupted`。

App Server 能满足未来审批 UI 的语义，但协议面大且仍为实验性。每个受支持 CLI 版本必须运行：

```bash
codex app-server generate-ts --out <versioned-output>
codex app-server generate-json-schema --out <versioned-output>
```

不要手写或跨版本猜测请求、字段和枚举。

## 失败样本与归一化建议

| 样本 | 原始结果 | Metafab 建议终态 |
| --- | --- | --- |
| 隔离的空 `CODEX_HOME` 执行 `codex login status` | exit 1，`Not logged in` | `diagnostic:not_logged_in`，不启动 run |
| 不存在的 model | 先有 `thread.started`，再有 metadata warning、HTTP 400 error、`turn.failed`，exit 1 | `failed:unsupported_model`，保留原始事件 |
| CLI 收到 `SIGTERM` | `code=null, signal=SIGTERM`，无 terminal JSONL | 若本地 cancel flag 已置位则 `cancelled`，否则 `interrupted` |
| SDK `AbortSignal` | 抛 `AbortError` | `cancelled` |
| App Server 审批被拒 | command item `declined`；turn 仍可能 `completed` | 保留 item declined；run 结果依据整个 turn，而不是单个 item |
| doctor 非关键 check 失败 | `overallStatus=fail`，但 auth/network/run 正常 | `degraded`，按必要 check 决定是否阻断 |
| binary 不存在/无法 spawn | spawn `ENOENT` | `diagnostic:not_installed` |

## Adapter 实施建议

第一版 Codex adapter 应固定并验证一个 CLI/SDK 版本范围，而不是解析私有状态：

1. 启动时运行 `codex --version`、`codex login status`，按需运行 `codex doctor --json`。
2. 主执行器使用与已验证 CLI 同版本的 `@openai/codex-sdk`；记录 SDK/CLI 版本、thread ID、原始事件、归一化事件和不可变权限快照。
3. `runStreamed()` 每到一个事件就追加持久化；不要等 `run()` 全量返回。
4. 取消时先置本地 cancel intent，再 abort；超时和用户取消分别记录原因。
5. SDK 初始化或协议失败时降级到 `codex exec --json`，沿用相同事件归一化器。
6. 审批策略默认 `never` 或产品明确配置的非交互策略；需要人工审批时才启用 App Server adapter，不把 SDK/CLI 的 policy 参数误报成可交互审批。
7. JSONL/JSON-RPC 保留未知事件和未知字段，领域层只依赖已验证的最小字段集。

当前 0.147.0 可作为首个已验证基线。升级时至少重跑 start、stream、resume、cancel、invalid-model、not-logged-in 和 App Server approval/interrupt probes，再扩大允许版本范围。
