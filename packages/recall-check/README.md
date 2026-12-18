# dsh-memory-hub-recall-check 2.0.0

扫描当前会话讲过但未记下的技术断言，比对记忆库与笔记库：提供 recall_check 工具，并在上下文压缩时点自动检查（默认不在每轮结束触发）。

## 用法

- **整包（推荐）**：安装 `dsh-memory-hub-local`，本包会随整包分发，由整包按 `modules.recallCheck` 开关挂载（默认开；设为 false 后不加载本包、不注册任何工具/路由/监听）。
- **独立安装**：用 DSH 的插件管理安装本包 tgz（或本地目录），会作为独立插件行 `memory-hub-recall-check` 运行；可用 `modules` 之外的本行配置。独立安装不包含「记忆中枢」面板与 `/api/memory-hub/settings` 设置路由。
- 不要把整包与本包同时安装（会重复挂载同一模块）。

## 配置字段（独立安装时）

`enabled`、`reportLimit`、`injectReminder`、`dedupe`、`memoryDir`、`notesDir`。前四项会作为 hub-settings 中 `recallEnabled`、`recallReportLimit`、`recallInjectReminder`、`recallDedupe` 的默认基线。

## 说明

判定逻辑统一由 `dsh-memory-hub-core/extract` 提供（与收尾自检工具共用唯一实现）；采纳率埋点在 `dsh-memory-hub-core/recall-usage`。

共享设置文件为 `<记忆根>/hub-settings.json`；共享库见 `dsh-memory-hub-core`。设计见整包仓库 `docs/PACKAGES.md`。
