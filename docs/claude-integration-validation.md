# Claude binary 与原生权限接入验证

验证日期：2026-08-26

验证环境：macOS arm64、Claude Code 2.1.221（native build，commit `6efaf12e8b43`）、Node.js 26.7.0、`@anthropic-ai/claude-agent-sdk` 最新版 0.3.246

## 结论

Metafab 可以把用户本机 Claude Code 作为第二个 runtime，但当前机器的 OAuth session 已过期，不能把本轮结果表述为“成功复用了本机登录”。已完成 binary、版本、登录、doctor、JSONL 初始化/认证失败、失败 session 续接、进程取消、异常输入和全部权限 mode 的实机探测；成功 start、模型事件、工具审批与运行中 interrupt 只能依据 Anthropic 的公开 Agent SDK contract 标为“官方支持、待登录后补做实测”。

- **推荐主路径：TypeScript Claude Agent SDK + 显式本机 binary。** 使用 `pathToClaudeCodeExecutable` 指向诊断过的 `claude`，以 streaming input 启动；SDK 提供类型化消息、`Query.interrupt()`、`canUseTool`、动态 permission mode 与 session resume，最适合 Electron 的独立 runtime host。
- **降级路径：`claude -p --output-format stream-json --verbose`。** 直接管理子进程和 JSONL，支持启动、session ID 与 `--resume`，但 Claude Code 2.1.221 的直接 CLI 没有可供 Metafab 回答原生审批请求的双向 callback。自动化时应使用 `dontAsk` + 精确 allow rules；不能把终端交互式 prompt 当稳定协议。
- **不要使用 `--bare` 复用本机登录。** 该模式明确不读取 OAuth 或 keychain，只接受 `ANTHROPIC_API_KEY` / `apiKeyHelper`（第三方 provider 使用各自凭据），与“复用用户本机 Claude 登录”的目标冲突。
- **Claude 权限不是 Codex sandbox。** `acceptEdits`、`plan`、`auto`、`dontAsk` 和 `bypassPermissions` 是 Claude 的工具审批策略；它们不声明 OS 文件系统/网络隔离，也不能映射成 Codex `sandbox`/`approval-policy` 的同名等级。

官方资料：[CLI reference](https://code.claude.com/docs/en/cli-usage)、[permission modes](https://code.claude.com/docs/en/permission-modes)、[permission rules](https://code.claude.com/docs/en/permissions)、[Agent SDK TypeScript reference](https://code.claude.com/docs/en/agent-sdk/typescript)、[streaming input](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode)、[sessions](https://code.claude.com/docs/en/agent-sdk/sessions)、[approvals and user input](https://code.claude.com/docs/en/agent-sdk/user-input)、[SDK configuration sources](https://code.claude.com/docs/en/agent-sdk/claude-code-features)。

## 本机诊断与凭据边界

本机验证结果：

```text
$ command -v claude
/Users/necokeine/.local/bin/claude
$ claude --version
2.1.221 (Claude Code)
$ claude auth status
exit 1
{"loggedIn":false,"authMethod":"none","apiProvider":"firstParty"}
```

`claude doctor` exit 0，确认 native install、darwin-arm64、auto-update 正常且“no installation issues found”，同时明确报告 claude.ai subscription auth 未激活、缺少 `user:profile` scope。诊断状态必须分层：binary/installation 为 ready，authentication 为 `not_logged_in`，整体不可启动模型 run。

Metafab 的凭据约束：

1. 只执行 `claude --version`、`claude auth status` 和 `claude doctor`；不读取 `~/.claude` 中的 credential、keychain 或私有 session 文件。
2. 不代替用户执行 `claude auth login`，不捕获 OAuth callback，不保存 API key/token。登录动作由用户在 Claude Code 原生流程中完成，Metafab 重新运行诊断。
3. 默认 SDK/CLI 继承应用进程可见的原生认证环境。不要传 `--bare`；第三方 provider（Bedrock、Vertex、Foundry）需要单独识别，不能把 `loggedIn:false` 一律解释为不可用。
4. `system:init` 可能包含绝对路径、plugin/skill/agent 清单和 MCP server 元数据。原始事件只保存在本机 run ledger；诊断导出和 UI 日志需要脱敏。

## 实测协议证据

### 初始化与认证失败

隔离测试目录中的最小命令：

```bash
claude -p "Reply with exactly METAFAB_CLAUDE_START_OK" \
  --safe-mode \
  --output-format stream-json \
  --verbose \
  --permission-mode dontAsk \
  --tools "" \
  --max-budget-usd 0.01
```

即使认证失败，stdout 仍先给出可持久化的初始化事件：

```json
{"type":"system","subtype":"init","session_id":"<uuid>","permissionMode":"dontAsk","apiKeySource":"none","claude_code_version":"2.1.221"}
```

随后是 synthetic assistant error 和最终 result：

```json
{"type":"assistant","error":"authentication_failed","is_api_error_message":true,"message":{"model":"<synthetic>"}}
{"type":"result","subtype":"success","is_error":true,"terminal_reason":"api_error","total_cost_usd":0,"result":"Failed to authenticate: OAuth session expired and could not be refreshed"}
```

进程 exit 1。`subtype == "success"` 不能作为成功判据；必须优先检查 `is_error`、`terminal_reason`、assistant `error` 和进程退出状态。认证失败发生在模型请求前，费用为 0。

不加 `--safe-mode` 的首次探测在认证检查前执行了用户的三个 `SessionStart` hooks，并把 hook 输出写入 JSONL。`--safe-mode` 探测没有执行这些 hooks，但 init 中仍出现 plugin metadata。因此 adapter 必须把“继承用户原生配置”和“禁用 customizations 的隔离执行”做成明确选项，不能静默切换。

### 续接

使用上面失败 run 的 session ID 执行：

```bash
claude -p "Reply with exactly METAFAB_CLAUDE_RESUME_OK" \
  --safe-mode \
  --resume <session-id> \
  --output-format stream-json \
  --verbose \
  --permission-mode dontAsk \
  --tools ""
```

init 和 result 都返回同一个 session ID，随后再次以认证失败结束。这验证了 CLI resume 的寻址协议，但不是成功恢复模型上下文的证据。官方 SDK contract 同样从 init/result 捕获 `session_id`，以 `resume` 恢复、以 `forkSession` 创建独立的新 session ID；session 只持久化对话，不快照工作目录。

### 取消与异常退出

- 对等待 streaming input 的 CLI 子进程发送 `SIGTERM`，实测退出码为 143，stdout/stderr 均为空。直接 CLI 取消不能依赖 terminal JSONL；Metafab 必须先持久化 local cancel intent，再发信号，并按 intent + exit/signal 归一化为 `cancelled`。没有本地 intent 的同类退出归为 `interrupted`。
- Agent SDK 的 `Query.interrupt()` 只在 streaming input mode 可用；这是主路径的原生取消方法。当前未登录环境无法把 run 保持到模型/工具执行阶段，因此需在登录恢复后补测 interrupt 后的实际 message/result 序列。
- 向 `--input-format stream-json` 输入 `not-json`，实测 exit 1，仅 stderr 返回 `Error parsing streaming input line ...`，没有 JSON result。adapter 必须把“进程在协议事件前退出”作为独立 `protocol_error` 处理。

### 成功事件流（待登录后实测）

Anthropic 的公开 SDK contract 定义以下核心消息：

| 消息 | 用途 |
| --- | --- |
| `SystemMessage` / `system:init` | session ID、版本、permission mode、可用工具与 MCP 状态 |
| `AssistantMessage` | 完整 assistant message；包含文本、tool use、usage 和可选 error |
| `UserMessage` | 流式用户输入或工具执行结果 |
| `StreamEvent` | 开启 partial messages 后的 API 增量事件，包括 text/tool-input delta |
| `ResultMessage` | agent loop 终点；session ID、结果、费用、usage 与终止字段 |

登录恢复后的 contract probe 至少要完成：成功 init → assistant → result、工具 use/result、partial message、同 ID resume、SDK `interrupt()`、`canUseTool` allow/deny、超预算、非法 model 和网络中断。完成前 capability 应返回 `verified: "documented"`，不能返回 `verified: "local"`。

## Claude 原生权限 schema

下面是 Metafab 应暴露给下一阶段统一接入层的 provider-native schema。它保留 Claude 的名字和风险语义，不创造跨 provider 权限枚举：

```ts
type ClaudePermissionMode =
  | "default"
  | "acceptEdits"
  | "plan"
  | "auto"
  | "dontAsk"
  | "bypassPermissions";

interface ClaudeNativePermissions {
  requestedMode: ClaudePermissionMode | "manual";
  effectiveMode: ClaudePermissionMode;
  allowedTools: string[];
  disallowedTools: string[];
  additionalDirectories: string[];
  configuration: "inherit" | "safe_mode";
  dangerousSkipPermissionsEnabled: boolean;
  dangerousSkipPermissionsActive: boolean;
}

interface ClaudeCapabilities {
  provider: "claude-code";
  binary: {
    command: string;
    version: string;
    installMethod: "native" | "npm" | "unknown";
  };
  auth: {
    provider: "firstParty" | "bedrock" | "vertex" | "foundry" | "unknown";
    status: "ready" | "not_logged_in" | "expired" | "unknown";
    method?: string;
  };
  execution: {
    primary: "agent-sdk-streaming";
    fallback: "cli-stream-json";
    start: "native";
    resume: "native";
    streamEvents: "native";
    approve: "sdk_only";
    cancel: "sdk_interrupt_or_process_signal";
    inspect: "current_stream_and_metafab_ledger_only";
  };
  nativePermissions: ClaudeNativePermissions;
  verification: Record<string, "local" | "documented" | "unavailable">;
}
```

2.1.221 的 parser 实测接受 `manual` 和未列在 help choices 中的 `default`；二者 init 均返回 `permissionMode:"default"`。Metafab 保存 `requestedMode` 与 `effectiveMode`，便于版本升级和回放时解释别名。

### Mode 精确语义

| 原生 mode / flag | 无 prompt 行为 | Metafab 风险标注与限制 |
| --- | --- | --- |
| `default`（CLI `manual` 别名） | 默认只自动执行只读行为，其余按 rules/审批处理 | `standard`；SDK 用 `canUseTool` 承接审批 |
| `acceptEdits` | 自动接受工作目录/额外目录内文件编辑和常见文件系统命令；其他命令仍按 rules/审批 | `elevated_write`；不是 sandbox write scope |
| `plan` | 只读探索并产出 plan，不修改源码 | `read_mostly`；仍可能执行只读 shell，不能伪装为“无进程” |
| `auto` | 由独立 classifier 在后台允许/拒绝，减少 prompt | `preview_classifier`；受账号、管理员、provider、model 和 v2.1.83+ 门槛约束，不可保证可用，也不是 sandbox |
| `dontAsk` | 预批准 rule 和只读命令可执行；原本需要询问的工具直接拒绝 | `locked_down_noninteractive`；推荐 CLI fallback 默认值 |
| `bypassPermissions` | 跳过 permission prompts 和大部分安全检查，protected path 写入也可执行 | `critical_dangerous`；只允许无互联网隔离容器/VM，宿主机默认禁用 |
| `--dangerously-skip-permissions` | 实测直接把 effective mode 设为 `bypassPermissions` | 与上项相同；执行前二次确认并显示完整 argv |
| `--allow-dangerously-skip-permissions` | 实测 effective mode 仍为 `default`，仅让会话可切换到 bypass | `dangerous_available`；必须与 active 分开显示 |

额外边界：

- `--allowedTools` 是预批准列表，不是工具 allowlist。未列出的工具仍可能落入 mode/审批；`bypassPermissions` 下更不能靠它限制工具。
- `--disallowedTools`/deny rules 才用于阻止工具或命令 pattern。SDK 文档的决策顺序为 hooks → deny → permission mode → allow → `canUseTool`；`dontAsk` 跳过 callback 并拒绝未决工具。
- CLI 文档说明 `bypassPermissions` 仍对 `rm -rf /`、`rm -rf ~` 类根/主目录删除保留 circuit breaker；这不是安全边界。管理员还可禁用 bypass/auto。
- `auto` 是 research preview：classifier block 可导致 agent 改道，达到重复/累计阈值后恢复 prompt；`-p` 无人应答时会中止。能力探测要同时返回 `available` 与不可用原因。

## 与统一接入层的映射

| 统一接口 | Claude 主路径 | CLI fallback | 降级/不支持行为 |
| --- | --- | --- | --- |
| `diagnose` | binary/version + `auth status` + `doctor` | 相同 | 不读取 credential；installation ready 与 auth ready 分开 |
| `capabilities` | SDK 静态 types + init/account/model/agent 信息 | `--help` + init | 每项带 `local/documented/unavailable` 证据等级 |
| `start` | streaming input `query()` | `claude -p --output-format stream-json --verbose` | auth 未 ready 时不启动，返回 diagnostic error |
| `resume` | `resume: sessionId` | `--resume <session-id>` | session persistence 关闭、ID 丢失或跨 host 不可用时只能新 run；不解析私有文件 |
| `streamEvents` | async SDK messages + optional partial events | stdout JSONL | 保留未知 type/field；stderr 作为独立 diagnostic channel |
| `approve` | `canUseTool` allow/deny（可修改 input）；TS 可用 defer 做长等待 | 2.1.221 direct CLI 无稳定双向 callback | fallback 用 `dontAsk` 预配置 rules；不能假装支持互动审批 |
| `cancel` | streaming query `interrupt()` | 先记 intent，再 `SIGTERM`，必要时超时升级 | 缺 terminal event 时由 adapter 归一化；无 intent 的信号退出为 interrupted |
| `inspect` | 当前 query/init/result + Metafab 自己的 ledger | 同上 | 没有已验证的 headless session history inspect；不解析 Claude 私有 session 存储 |

Claude 的 session ID 只是 provider reference。每次 run 还要保存 immutable permission snapshot、binary/SDK version、原始事件、规范化事件、cwd scope 和 cancel intent。resume 恢复的是对话历史，不恢复/隔离文件系统；工作目录一致性由 Metafab 自己校验。

## 失败样本与归一化

| 样本 | 原始结果 | 建议归一化 |
| --- | --- | --- |
| binary 不存在/无法 spawn | `ENOENT` 或不可执行 | `diagnostic:not_installed` |
| 当前本机 auth | `auth status` exit 1，`loggedIn:false` | `diagnostic:not_logged_in` |
| OAuth 过期启动 | init → assistant `authentication_failed` → result `is_error:true`，exit 1 | `failed:authentication_expired`；不被 `subtype:success` 误导 |
| malformed streaming input | exit 1，stderr parse error，无 JSON event | `failed:protocol_error` |
| Metafab 主动 `SIGTERM` | exit 143，无 terminal JSONL | 本地 intent 存在则 `cancelled` |
| 外部信号/进程丢失 | 非零/信号退出，无本地 cancel intent | `interrupted` |
| permission deny | SDK callback 返回 deny；Claude 可改道或最终完成 | 保存 tool item denied；run 终态看 ResultMessage，不看单个 tool |
| `dontAsk` 未预批准工具 | 自动拒绝，无 callback | tool denied；若目标无法完成则 failed/partial，由 result 决定 |
| `auto` 不满足门槛 | mode unavailable 或 classifier abort | `capability_unavailable:auto`，建议降级 `dontAsk`/`default`，不静默启用 bypass |

## Adapter 实施建议

1. 首次基线固定 Claude Code 2.1.221 与 Agent SDK 0.3.246；通过 `pathToClaudeCodeExecutable` 显式绑定已诊断 binary，升级时重跑 contract probes。
2. 诊断顺序为 spawn/version → `auth status` → `doctor`；auth/provider 未明确前不发模型请求。
3. 主执行器使用 SDK streaming input；逐条追加原始/规范化事件，尽早记录 init session ID。取消、权限切换和交互审批都留在同一 runtime host 进程中。
4. CLI fallback 固定 `--output-format stream-json --verbose`，默认 `--permission-mode dontAsk` 加最小 allow/deny rules；不要用 PTY 屏幕文本做协议。
5. 把 `inherit` 与 `safe_mode` 作为原生配置选项：前者保留用户 hooks/plugins/CLAUDE.md，后者用于可重复诊断或明确的隔离 run。无论哪种都保留 managed policy，不能承诺完全清空宿主策略。
6. 高风险 UI 原样展示 Claude mode、risk label、native help 摘要和最终 argv。`bypassPermissions`/dangerous flag 在宿主机默认不可选，绝不映射为 Codex sandbox 或“完全访问”等模糊通用档位。
7. 不保存 Claude credential，不读取私有 session 文件；只保存 opaque session ID。日志/导出脱敏绝对路径、账户信息和插件/MCP 配置。
8. 登录恢复后必须补跑成功 start/partial stream/resume、SDK interrupt、`canUseTool` allow/deny、invalid model、budget limit 和进程 crash。补测通过前，相关 capability 的 verification 维持 `documented`。
