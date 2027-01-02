# 目标与验收要求（记忆中枢）

本文件是 `dsh-memory-hub-local` 的目标、验收要求与边界的**仓库内权威口径**。
在此之前，这些内容只存在于发布 skill、笔记与记忆条目，换机器或记忆库丢失后无法自解释——本文件补上这一层。

数值不写在这里：门限的唯一正文是 `packages/core/lib/hub-health-limits.js` 的 `LIMITS`。
发布流程手册是 skill `memory-hub-release`（G0–G5）；本文件定义「要求是什么」，那份定义「怎么发」。

## 一、目标（一句话）

在零额外模型调用的前提下，给 DSH 一套可检索、可治理、可恢复的长期记忆与工作产物：每轮注入的记忆成本有上限，正文可随时按需检索，数据坏了能回滚。

## 二、范围：做什么 / 不做什么

**做**（九个包，共享 `dsh-memory-hub-core`）：

| 模块 | 职责 | 工具/入口 |
|---|---|---|
| 持久记忆 | 记忆写入、索引注入、查重合并、容量治理 | `memory_write` / `memory_read` / `memory_list` / `memory_search` / `memory_delete` / `memory_prune` / `memory_consolidate` |
| 本地笔记 | Markdown 笔记库与统一检索 | `note_write` / `note_read` / `note_list` / `note_search` / `knowledge_search` |
| 记忆自检 | 技术断言词词面覆盖 + 结论复盘提醒 | `recall_check`、`turn/end` 注入 |
| 自动交接 | 上下文压力下生成交接单并切会话 | `handoff_now`、`before-handoff` 钩子 |
| 会话历史 | 宿主 SQLite FTS5 全文检索 | `session_history_search` / `_events` / `_read` |
| 会话清理 | 闲置会话扫描与删除 | `session_cleanup_scan` / `session_cleanup_delete` |
| 指令编辑 | AGENTS.md 指令链编辑与预算显示 | 设置页 |
| 数据保险库 | 记忆/笔记/skills 快照与恢复 | 设置页与 `/api/memory-hub/vault` |
| 记忆下沉 | 超阈值条目软静音 + 归档为笔记 | `tools/auto-sink.mjs` |

**不做**：

- 不在用户没要求时自动调用 LLM 整理记忆（`autoSummarize` 默认关，只手动触发）。
- 不覆盖用户个人原文件；记忆/笔记的批量删除、软静音、下沉必须可回滚并留台账。
- 不把「注入条数超限」当数据丢失——超出只是索引行装不进上下文，正文仍在磁盘、仍可检索。
- 不拥有自迭代的判据与门限决策权；记忆中枢只定义自己的门限，自迭代读它。

## 三、验收要求

**硬门（超即红，必须有实际后果；数值见 `LIMITS`）**

| 项 | 要求 | 判定位置 |
|---|---|---|
| 索引字节 | ≤ `LIMITS.indexBytes`，且零余量口径要求余量 ≥ `ZERO_MARGIN_RATIO`（15%） | `hub-health.js` / `hub-baseline.js` |
| 截断 | 净预算内零截断（截断即条目装不进上下文） | `realInjection` 口径 |
| 重复对 | `highSimilar` ≤ `LIMITS.highSimilar`，**只算记忆↔记忆**；笔记/技能层的对只进 `duplicatePairByKind` 台账 | `hub-health.js` |
| lint | `lintErrors` = 0，`lintWarnings` ≤ `LIMITS.warnings` | `hub-health.js` |
| 写入错误 | `writtenErrors` = 0；输入端校验拒绝（名称不合规等、`written=0`）不计数 | `hub-metrics.js` |

**软上限**：`LIMITS.injectedCount`（注入条数）。超出只降级为按需检索，不判数据错误；它存在的意义是不与字节门同时贴线。

**工程门槛**：自有测试基线（`node --test --test-force-exit`，显式文件列表；PowerShell 传 glob 会跑 0 用例）、vendor 上游测试、`tools/check-vendor-patches.mjs` 锚点全过、`tools/pack-packages.mjs` 版本三处一致才可打包。

**发布：** 按 skill `memory-hub-release` 的 G0–G5（快照时序、自有+vendor+锚点、基线对照、改动可追溯、不变量覆盖）。

## 四、边界（与自迭代的分工）

- 记忆中枢是**数据面**：拥有记忆/笔记/会话数据与自己的门限数值。
- 自迭代是**控制面**：只读这些数据、调用这里的检查 CLI（`tools/hub-health.mjs`、`tools/hub-baseline.mjs`、`tools/hub-growth-budget.mjs`），不拥有阈值。
- 门限数字有两份同步副本：本仓库 `hub-health-limits.js` 与自迭代 `domains/hub/hub-limits.mjs`，自迭代侧有跨插件对拍测试锁一致性；**任何一侧单改即测试失败**。
- 本仓库内的其它模块（`auto-sink`、基线、增长预算）一律从 `LIMITS` 取值，禁止硬编码门限数字；`test/limits-single-source.test.js` 守这条。

## 五、已知残余

- 仓库暂无 CI（无 `.github/workflows`），测试与发布门靠本机执行。
- 笔记层历史重复（note-note）是档案常态，只台账不判门限。
- `writtenErrors` 的时间窗是全历史（良性校验拒绝已过滤）。

相关：README、`docs/PACKAGES.md`、`docs/auto-sink.md`、skill `memory-hub-release`。
