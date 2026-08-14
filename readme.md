# Metafab

Metafab 是一个本地优先的多 Agent 桌面工作台。当前 MVP 聚焦 Agent 的创建、权限配置、运行和可追溯历史，并以 Codex 作为第一个运行时。

## 已实现

- 两栏桌面界面：Agent 列表、模板、配置、版本与运行历史。
- 两个开箱即用且权限不同的 Agent：只读 Researcher 与可写 Builder。
- Agent 创建、模板创建、复制、启停和不可变版本快照。
- 模型、系统提示词、超时、sandbox、工作目录策略等运行参数。
- `workspace`、`custom`、`temporary` 三种工作目录策略。
- 基于 `RuntimeRegistry` 的运行时适配接口，以及调用本机 `codex exec` 的首个适配器。
- 每次执行固定记录 Agent 版本、模型、权限边界、目录、入口来源（直接/任务/日历）、结果与诊断。
- 原子化本地 JSON 存储（权限 `0600`）及常见 token、密钥字段的写入前脱敏。
- 禁止 `danger-full-access`，仅允许 `read-only` 和 `workspace-write`。

## 本地运行

需要 Node.js 20+、npm，以及已登录的 Codex CLI。

```bash
npm install
npm start
```

应用数据保存在 Electron 的 `userData/metafab-data.json`，不会上传到 Metafab 自建服务。运行 Agent 时，Codex 自身仍会遵循它的登录方式和服务策略。

## 测试

```bash
npm test
```

测试覆盖权限边界、敏感信息脱敏、目录策略、Agent 版本、运行审计、运行时注册与失败诊断。

## 运行时扩展

新的运行时实现只需提供 `id`、`label` 和 `run({ agent, task, workspaceRoot, onProcess })`，然后注册到 `RuntimeRegistry`。UI 从 registry 动态读取运行时列表，Agent 与运行记录使用稳定的 runtime id，不依赖 Codex 专有字段。

## 当前边界

- MVP 依赖本机 `codex` 命令，不在应用内保存 API key。
- 网络权限默认关闭并在运行记录中明确展示；Codex 的真实文件权限由每次运行传入的 sandbox 强制执行。
- “Run & history”支持直接、任务和日历三种入口标记及本地引用；后续任务/日历页面可直接调用同一 IPC 契约。

## 接入验证

- [Codex 本机登录与接入路径验证](docs/codex-integration-validation.md)：SDK、稳定 CLI 与实验性 App Server 的实测能力矩阵、版本约束和降级建议。
