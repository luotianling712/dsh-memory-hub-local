# dsh-memory-hub-auto-memory 2.0.0

为 DeepSeek Harness 提供可审计的持久记忆：memory_* 工具、Markdown 记忆库、索引自动带入与自动整理。它是记忆中枢整包的「记忆」标签页宿主实现，整合改造自 dsh-auto-memory（AskTheWay，MIT）。

## 用法

- **整包（推荐）**：安装 `dsh-memory-hub-local`，本包会随整包分发，由整包按 `modules.autoMemory` 开关挂载（默认开；设为 false 后不加载本包、不注册任何工具/路由/监听）。
- **独立安装**：用 DSH 的插件管理安装本包 tgz（或本地目录），会作为独立插件行 `memory-hub-auto-memory` 运行；可用 `modules` 之外的本行配置。独立安装不包含「记忆中枢」面板与 `/api/memory-hub/settings` 设置路由。
- 不要把整包与本包同时安装（会重复挂载同一模块）。

## 配置字段（独立安装时）

`memoryDir`（可选，缺省 `<DSH_HOME>/memory`）；另有 7 个共享设置字段作为 hub-settings 的默认基线：`maxBytes`、`enableUserScope`、`autoSummarize`、`autoSummarizeMaxMemories`、`autoSummarizeMaxTokens`、`minImportance`、`staleAfterDays`。

## 说明

整合改造自 [dsh-auto-memory](https://github.com/AskTheWay/dsh-auto-memory) 1.13.0 的宿主构建产物在 `lib/auto-memory-host.js`（由整包仓库 `vendor/` + `tools/build-client.mjs` 重建，勿手改）。

共享设置文件为 `<记忆根>/hub-settings.json`；共享库见 `dsh-memory-hub-core`。设计见整包仓库 `docs/PACKAGES.md`。
