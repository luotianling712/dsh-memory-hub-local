# dsh-memory-hub-auto-handoff 2.0.0

上下文压力达到阈值时生成交接单并切换到新会话：提供 handoff_now 工具、/api/memory-hub/handoff 路由与交接配置接口。

## 用法

- **整包（推荐）**：安装 `dsh-memory-hub-local`，本包会随整包分发，由整包按 `modules.autoHandoff` 开关挂载（默认开；设为 false 后不加载本包、不注册任何工具/路由/监听）。
- **独立安装**：用 DSH 的插件管理安装本包 tgz（或本地目录），会作为独立插件行 `memory-hub-auto-handoff` 运行；可用 `modules` 之外的本行配置。独立安装不包含「记忆中枢」面板与 `/api/memory-hub/settings` 设置路由。
- 不要把整包与本包同时安装（会重复挂载同一模块）。

## 配置字段（独立安装时）

`enabled`（默认 true）、`thresholdRatio`（0.5）、`thresholdTokens`（0 = 只用比例）、`cooldownMs`（600000）、`memoryDir`（交接状态 `handoff.json` 所在目录；空 = 默认记忆根）。

## 说明

阈值等运行时覆盖写在记忆根下的 `handoff.json`（与整包版本共用同一份）。整包配置入口仍是 `config.handoff.*`。

共享设置文件为 `<记忆根>/hub-settings.json`；共享库见 `dsh-memory-hub-core`。设计见整包仓库 `docs/PACKAGES.md`。
