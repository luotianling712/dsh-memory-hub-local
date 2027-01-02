# dsh-memory-hub-local

> 目标、验收要求与边界见 [`docs/GOALS.md`](./docs/GOALS.md)；门限数值的唯一正文是 `packages/core/lib/hub-health-limits.js`（本文件与其它文档不复制数值，避免漂移）。

持久记忆、本地 Markdown 笔记、记忆完整性自检、自动会话交接、会话历史与清理、指令编辑与数据保险库合并成的 DSH 插件套件，
整包对外只有一个侧栏入口和一块统一面板——**记忆中枢**。
**v2.0.0 起**宿主侧 8 个模块已拆成各自独立、可单独安装的 npm 包，共享 `dsh-memory-hub-core`；
`dsh-memory-hub-local` 仍是「一键装全套」的整包与统一界面。详见 [`docs/PACKAGES.md`](./docs/PACKAGES.md)。
**v2.1.0**：运行时可调项统一收进 `<记忆根>/hub-settings.json`（profile 只留路径/模块开关等锚点）；
设置页只提交改动字段、显示每项来源并支持逐字段恢复；旧版的整表覆盖残留、旧 profile 可调项与
`handoff.json` 在首次启动自动备份迁移；交接前不再自动调用整理 LLM（`autoSummarize` 改为手动整理开关，默认关）。
**v2.22.0（目标与验收自包含 + 门限单源补洞）**：新增 `docs/GOALS.md`（仓库内权威的目标、验收要求与边界，此前只存在于 skill/笔记/记忆）；`packages/core/lib/auto-sink.js` 与 `tools/auto-sink.mjs` 的阈值改取 `LIMITS.injectedCount`，删掉硬编码 130（130→160 调整后未同步，会提前触发下沉）；新增 `test/limits-single-source.test.js` 守门限不得在 limits 之外硬编码；新增 GitHub Actions CI（node 22/24、显式文件列表、vendor 锚点、版本一致性）。详细见 `CHANGELOG.md`。

**v2.2.0（收尾优化）**：根入口改为按 `modules.*` 动态 `import()` 启用模块（关闭的模块完全不加载，启用模块并行加载）；
`client.js` 用 rolldown 生产压缩（529,793 → 346,687 B，−34.6%）；vendor 上游 vitest 测试桩/契约适配至全部 298 条通过；
清理本机 profile 中已迁移的旧运行时可调项（只留路径锚点）。详细见 `CHANGELOG.md`。
**v2.2.1（默认值调整）**：把此前实际在用的备份保留窗口定为内置默认——`backupHourlyHours` 24 → 6、`backupDailyDays` 7 → 3（`backupIntervalMinutes` 仍为 30；其余 28 个字段默认值不变）；热升级时按内置默认指纹重建共享设置句柄，新默认立即生效。详细见 `CHANGELOG.md`。
**v2.3.0（备份覆盖扩展）**：用户自建 skill 层 `$DSH_HOME/skills` 纳入数据保险库 core（默认 `backup.full=false` 也备份）；`full=true` 时仍只归 `skills` 数据集不重复进 `home-extra`；skill 目录有递归监听，缺失/为空时随 core 自动恢复。详细见 `CHANGELOG.md`。
**v2.4.0（注入确定性与热升级自检）**：记忆索引超 `maxBytes` 时不再按当前 query 相关性重排/丢行——标题/小节与 pinned(📌) 优先，其余保持原序；status 增加 `installedVersion` / `restartRequired` / `reloadHint`。详细见 `CHANGELOG.md`。
**v2.14.0（索引短指针化）**：索引行改为「置顶条目完整摘要 + 非置顶条目只留标题（有 `keywords` 时显示关键词）」；单条索引成本约 200 B → 约 100 B，本机 74 条从 16011 B 降到 7472 B，同一 `maxBytes` 下不再截断，每轮注入量与记忆条数解耦；完整描述与正文仍由 `memory_list` / `memory_read` 提供。详细见 `CHANGELOG.md`。
**v2.15.0（写入前自动查重合并）**：`memory_write` 在写入前扫描可读层，若与新内容描述复述（Jaccard ≥0.7）或名字几乎同名，直接把新内容并入该条目（正文追加、关键词并集、标题/描述/类型保留原条目），不新建文件、不新增索引行；`operation: "merged"` + `mergedInto` 回执说明落点。procedure/事件记忆不合并；合并后正文超限退回新建；`autoMerge: false` 可保留两条独立记忆。详细见 `CHANGELOG.md`。
**v2.16.0（自动写入侧也改为并入）**：自动写入器命中近义记忆时不再跳过，而是读目标条目、把新正文以 `## 自动合并（自「标题」）` 追加后经 `memory_write` 同名更新（重建索引）；超 2000 字或目标不可读时退回跳过；`auto-write-debug.log` 的 `written` 记录新增 `merged`。详细见 `CHANGELOG.md`。
**v2.17.0（调试日志设置开关）**：新增 `autoWriteDebugEnabled`（默认 true），关闭后 `auto-write-debug.log` 不再写入；排障设施不再是无界裸文件。详细见 `CHANGELOG.md`。
**v2.20.0（闲置清理全选）**：清理面板加「全选 / 取消全选」，只作用于本次扫描出的候选；已全选时按钮变为取消全选，重新扫描重置选择。详细见 `CHANGELOG.md`。
**v2.19.1（闲置会话清理走进程内删除）**：`session_cleanup_delete` 优先走宿主 `sessionDeletionProvider`，不再以裸 HTTP 回环调用 `/manage-session/api/session-history-purge`（插件进程没有浏览器鉴权 cookie，删除会拿 401）；provider 缺失或不可用才回退 HTTP。详细见 `CHANGELOG.md`。
**v2.19.0（自动交接尊重授权状态）**：交接单「下一步第一个动作」显式 `auth: required` 或自然语言「需用户授权」时，新会话注入「先做准备与取证、执行前须用户确认」；只有显式 `auth: granted` 才直接执行，未标注按需授权处理（保守）。详细见 `CHANGELOG.md`。
**v2.18.0（轮末提醒升级为可核验收尾清单）**：`turn/end` 自检提醒要求逐项给出结论复盘、约定执行自检、skill 同步检查的可核验结果，明确强断言 0 不是免检信号，并同步留界面提示；零额外模型调用、零读盘。详细见 `CHANGELOG.md`。
**v2.17.1（轮末提醒补约定执行与 skill 同步自检）**：`turn/end` 自检提醒在结论复盘之外固定追问约定执行自检与 skill 同步检查，不额外调模型、不读盘、不改自动写入器写盘路径。详细见 `CHANGELOG.md`。

## 统一界面

侧栏只保留「记忆中枢」一个入口，点开后是单个主面板，顶部标签切换：

| 标签 | 内容 |
|---|---|
| 记忆 | 持久记忆库、注入审计、维护建议与「设置」标签（每轮自动带入记忆的大小上限、user 级记忆开关、写入上限、手动整理开关与其条数/token 上限、导入目录、旧版本快照份数） |
| 笔记 | 笔记列表、编辑器、标签、待办与检索；「笔记设置」按钮（笔记库目录、字号等）在列表顶部 |
| 会话 | 当前工作区历史会话的全文检索、匹配事件/最近内容；底部「会话设置」含闲置清理天数与会话列表条数 |
| 交接 | 自动交接的开关、触发比例、Token 阈值、冷却时间（与统一设置同源，逐字段显示来源）；查看当前与历史交接单 |
| 设置 | 只放没有独立栏目归属的通用设置（自检报告最多条目数、自动自检总开关、每轮结束也自动检查（默认开）、注入提醒、提醒去重）；数据保险库状态/操作与「备份设置」；会话指令记忆（AGENTS.md）编辑；运行状态（诊断） |
| 关于与致谢 | 插件来源与第三方版权/许可声明 |

原有的会话内集成（笔记右侧栏、页脚存为笔记、输入框插入引用、关联笔记等）保持不变。
记忆页面与笔记页面在切换到其他标签时保持挂载，不丢失编辑状态。

## 子模块

| 模块 | 来源 | 工具 | 主要存储 |
|---|---|---|---|
| 持久记忆 | 改写自 `dsh-auto-memory` 1.13.0（AskTheWay，MIT） | `memory_write` / `memory_read` / `memory_list` / `memory_search` / `memory_delete` / `memory_prune` / `memory_delete_all` | `$DSH_HOME/memory` |
| 本地笔记 | 改写自 `@sivancola/dsh-note` 0.2.0（Sivan，MIT） | `note_write` / `note_read` / `note_list` / `note_search` / `knowledge_search` | `notes.rootDir`，默认 `<工作目录>/notes` |
| 记忆自检 | 本地新增（源自 `dsh-recall-check`） | `recall_check` | 报告写入 `$DSH_HOME/storages/dsh-recall-check/reports/` |
| 自动会话交接 | 本地新增 | `handoff_now` | `<工作目录>/projects/session-handoff/current.md`，路由 `/api/memory-hub/handoff` |
| 会话历史检索 | 本地新增，使用宿主 `ctx.sessionQuery` | `session_history_search` / `session_history_events` / `session_history_read` | 宿主 SQLite FTS5 会话索引；路由 `/api/memory-hub/sessions*` |
| 会话清理 | 本地新增 | `session_cleanup_scan` / `session_cleanup_delete` | 复用宿主会话存储；路由 `/api/memory-hub/sessions/*` |
| 会话指令记忆 | 本地新增，读写 `dsh-agent-instructions` 候选文件 | 无（仅设置页编辑） | `~/.dsh/AGENTS.md`、`~/.agents/AGENTS.md`、工作区指令链；路由 `/api/memory-hub/instructions` |
| 数据保险库 | 本地新增 | 无（设置页/接口操作） | 默认在 OS 用户数据目录下（Windows 为 `%LOCALAPPDATA%\dsh-memory-hub\vault`，本机 profile 配到 `F:\dsh-memory-hub-backup`）；路由 `/api/memory-hub/vault` |

### 拆包结构（v2.0.0）

| npm 包 | 目录 | 说明 |
|---|---|---|
| `dsh-memory-hub-core` | `packages/core` | 共享库（非插件行）：设置 schema/句柄、共享运行时、路径、HTTP 守卫、自检判定、采纳率埋点、会话已查看记录、统一检索打分（`core/knowledge`） |
| `dsh-memory-hub-auto-memory` | `packages/auto-memory` | 持久记忆 |
| `dsh-memory-hub-notes` | `packages/notes` | 本地 Markdown 笔记 |
| `dsh-memory-hub-recall-check` | `packages/recall-check` | 记忆完整性自检 |
| `dsh-memory-hub-auto-handoff` | `packages/auto-handoff` | 自动会话交接 |
| `dsh-memory-hub-session-history` | `packages/session-history` | 会话历史检索 |
| `dsh-memory-hub-session-cleanup` | `packages/session-cleanup` | 闲置会话清理 |
| `dsh-memory-hub-instructions` | `packages/instructions` | AGENTS.md 指令编辑 |
| `dsh-memory-hub-vault` | `packages/vault` | 数据保险库（含快照 Worker） |

每个 `packages/*` 子包都有自己的 `package.json`、`dsh.bundle.patch` 指向的 `cordis.patch.yml`、中英 locale 与 `icon.svg`；
`index.js` 只做命名导出（`name` / `inject` / `Config` / `apply`），不默认导出。
整包 `index.js` 保留旧 profile 的 `id: memory-hub` 兼容（路径锚点与 `modules.*` 开关继续生效；v2.1.0 起旧运行时可调项只用于一次性迁移到 hub-settings），
按 `modules.*` 只对启用的子包动态 `import()` 并调用其 `apply`（关闭的模块连实现都不加载）；子包独立安装时用 `dsh-memory-hub-core/runtime` 的共享运行时取得同一份 `hub-settings.json`。
独立子包只含宿主能力，不含「记忆中枢」面板与 `/api/memory-hub/settings`；不要与整包同时安装同一模块。
整包与子包的 tgz 由 `node tools/pack-packages.mjs` 产出（`bundleDependencies` 随包携带 core / 子包，无需 npm registry）。
`client.js` 仍是整包唯一的 `dsh.client`，仍从 `vendor/` + `tools/client-hub-tail.js` 重建，不随宿主拆分；构建末尾用 rolldown 压缩成生产产物（可读源在 `tools/client-hub-tail.js` 与 `vendor/*/src`）。

上游源码树 vendored 在 `vendor/`：`vendor/dsh-auto-memory` 是上游 1.13.0 的 TS/TSX 源码（含本仓库补丁），
`vendor/dsh-note` 是上游 0.2.0 原始 JS。`node tools/build-client.mjs` 先用 tsdown（rolldown）从 TS 源码
构建 host 与 client，再把两份上游 client 工厂体接上 `tools/client-hub-tail.js` 生成根 `client.js`；
`packages/auto-memory/lib/auto-memory-host.js` 是 vendor 构建产物 `lib/index.js` 的副本（两条相对导入被改写成 `dsh-memory-hub-core/*`）。不再自切分旧 bundle，详见 `vendor/UPSTREAM.md`。

## 统一检索与笔记 triggers（v2.5.0）

- `knowledge_search(query, limit?, kind?)` 由 notes 模块注册：一次检索持久记忆、本地笔记、技能主文档与 references。核心打分在 `dsh-memory-hub-core/knowledge`（中文二元组 + 英文小写词 BM25，title×3 / triggers×4 / tags×2 / summary×2 / body×1，并给精确别名/标题/摘要加权），不引入向量或外部索引。命中带 `kind`（`memory` / `note` / `skill` / `skill_reference`）、`score`、`snippet` 与 `readWith`：
  - memory → `memory_read(name, scope)`（跳过 `MEMORY.md` 索引、disabled/superseded/过期条目）
  - note → `note_read(id)`
  - skill → `skill(name)`（`SKILL.md`）；skill_reference → 结果里的 `path` 用 `read`（技能目录内 `.md/.txt/.mdx`，如 `references/fonts.md`）
- **笔记 triggers**：frontmatter `triggers`（内联 `[场景词, …]` 或块列表 `- 场景词`）是自动索引。`note_write(..., triggers:[…])` 可写，`note_read`/`note_list`/`/api/dsh-note` 返回；append 与 API save 不传 triggers 时保留原值。`GET /api/dsh-note?action=index` 返回自动生成的 `{total, rows, missing}`，`missing` 是缺 triggers 的笔记。
- **笔记归档（v2.13.0）**：`note_write` 的可选 `folder` 让新笔记直接落到笔记库内的文件夹（最多两级，如 `记忆中枢/开发日志`，目录不存在自动创建；越界与非法名被拒绝）。自动写入按标题/触发词/标签/正文匹配现有目录（评分/台账→记忆中枢，PowerShell/图片/Office→外部工具，插件/升级→DSH）；模型给出新目录建议时，确认没有合适目录才新建，且每轮最多新建一个，避免目录碎片化。
- **记忆权限与 `memory_search` 同口径**：project 层只含当前会话 cwd 对应的项目目录（`.auto-memory-project.json`），无 cwd 不带 project 层；`enableUserScope=false` 时剔除 user 层。
- 零注入仍成立：`knowledge_search` 只在模型/用户调用时读取；不再需要把「场景→标题」表常驻在记忆里（`note-index` 只留用法指针）。`node tools\memory-lint.mjs` 在无手维护表时把缺 triggers 的笔记判为 error。

## 明确的第三方致谢

本插件不是纯原创：它把两份他人作品改写并合并了进来。

- **持久记忆**：`dsh-auto-memory` 1.13.0，作者 **AskTheWay**，MIT 许可，
  https://github.com/AskTheWay/dsh-auto-memory —— 记忆后端、`memory_*` 工具、
  `/api/auto-memory` 路由与记忆界面。
- **本地笔记**：`@sivancola/dsh-note` 0.2.0，作者 **Sivan（SivanCola）**，MIT 许可，
  https://github.com/SivanCola/dsh-note —— 笔记后端、`note_*` 工具、
  `/api/dsh-note` 路由、笔记界面与右侧栏/会话集成。
- **指令编辑器设计参考**：`dsh-agent-instructions-editor` 0.2.6，作者 **MaRi23333**，
  Apache-2.0 AND MIT 许可，https://github.com/MaRi23333/dsh-agent-instructions-editor ——
  AGENTS.md 指令编辑器的预算显示、同组去重、项目根发现、保存乐观锁与原子写加固设计参照其实现（独立代码，未复制）。该独立插件已停用移除，功能由记忆中枢承接。
- 记忆自检、自动交接、会话历史与会话指令编辑为本工作区自研，不来自上述第三方包。

完整版权行与 MIT 许可全文见同目录的 [`THIRD-PARTY-NOTICES.md`](./THIRD-PARTY-NOTICES.md)，
插件面板的「关于与致谢」标签里也有同样的说明。

## 自动会话交接

上下文压力达到阈值（统一设置 `handoffThresholdTokens` 与 `handoffThresholdRatio` 任一命中）时，
在 `turn/end` 给当前会话注入一条交接指令，触发生成交接单并调用 `handoff_now`：
工具把交接单写入 `<工作目录>/projects/session-handoff/current.md`（旧单归档到 `history/`），
再用 `sessionController.create({ workspaceId, agentPreset })` 新建同工作区会话并注入首条提示，
最后通过 `/api/memory-hub/handoff` 让前端轮询后自动切换过去。旧会话保留为档案，不再重复触发。

- `workspaceId` 来自 `workspaceRegistry.resolveByPath(cwd)`：宿主只在这一支里调 `workspace.attachSession()`，
  不带它新会话就没有归属，会落进「未分组」。
- **`workspaceId` 与 `cwd` 互斥**：`session.create` 同时收到两者会抛
  `session.create accepts workspaceId or cwd, not both`。有工作区时只传 `workspaceId`（cwd 由 `workspace.path` 决定），
  没有工作区时才回退传 `cwd`。
- `agentPreset` 沿用当前会话的 `header.agentPreset`：不带它，新会话会退回默认 preset。
- 解析失败（目录未注册、`realpath` 报错、服务缺失）时降级为只传 `cwd`，交接照常完成。
- 补挂历史遗留会话：`POST /api/memory-hub/handoff`，body `{ "action": "attach", "cwd": "<工作目录>", "sessionId": "<会话 id>" }`。
  宿主会校验会话 header 的 cwd 与工作区 canonical 路径，不一致直接拒绝，不会误挂。

v2.1.0 起交接设置并入统一运行时设置：在记忆中枢「交接」标签里保存，写入 `<记忆根>/hub-settings.json` 的
`handoffEnabled` / `handoffThresholdRatio` / `handoffThresholdTokens` / `handoffCooldownMs`，只存显式覆盖值，
保存后立即生效；每个字段显示来源（已覆盖 / 内置默认），可单独「恢复默认」删除该字段覆盖。
内置默认：启用 `true`、比例 `0.5`、token 阈值 `0`（只用比例）、冷却 `600000` 毫秒（10 分钟）。
旧版 profile 的 `handoff.*` 与 `handoff.json` 在首次启动时自动迁移（先备份原文件，旧 handoff.json 改名为
`handoff.json.migrated`，不再作为覆盖层读取）；`/api/memory-hub/handoff` 保留旧字段名的 config API 作兼容映射。

交接单模板与流程在工作区 `projects/session-handoff/`（`README.md`、`template.md`）。

## 会话历史、压缩时点自检与指令记忆

- **会话历史**：统一面板「会话」标签通过 `/api/memory-hub/sessions*` 调宿主 `ctx.sessionQuery`（SQLite FTS5）：
  关键词搜索历史会话、查看匹配事件或最近内容、读取事件完整上下文。`sessionQuery` 缺失时对应路由返回 503、标签显示不可用，不影响其他功能。
  搜索框旁有「检索范围」选择：默认「当前工作区」（带 `cwd` 过滤），可选「全部工作区」（不传 `cwd`，宿主本就支持不传即不限范围）。
  选中某个会话后，详情区有「归入当前工作区」按钮：调 `POST /api/memory-hub/handoff {action:'attach'}` 把未分组的会话挂回当前工作区（成功后提示工作区名，刷新侧栏可见分组变化）。
  模型工具 `session_history_search` / `session_history_events` / `session_history_read` 仍按当前会话 `cwd` 精确隔离，只检索同一工作区的历史会话，并排除当前会话自身与 subagent 会话——面板可放宽，工具不放宽。
  路由侧 cwd 比较统一规范化（`resolve` + 去尾斜杠；Windows 大小写不敏感），容忍尾斜杠与盘符大小写差异。
- **压缩时点与自动交接前自检**：`compaction/summary` 事件**不再**写 `compaction-*` 记忆（摘要与会话日志里的原文重复，而 `session_history_*` 能直接检索原文）。压缩发生时改由自检模块跑一次全量扫描：`recall_check` 的 `selfCheck` 读 `session.snapshotEvents()`（含被压缩掉的原文），发现未记录的强断言就注入一条「压缩后这些原文不会再回到上下文，请优先补记」的提醒。**v2.0.1**：自动交接通常在压缩阈值之前就切走旧会话，旧会话不会再触发 `compaction/summary`；因此 `auto-handoff` 在达到交接阈值、发交接提醒之前触发运行时的 `before-handoff` 事件，`recall-check` 借此做一次同级的全量自检并注入「即将自动交接、先补记再交接」提醒，交接提醒文案也会要求先处理这些补记。会话记忆模式为 `off` 时跳过自动自检。该自动自检由 `recallEnabled` 总开关控制（默认开）。
- **记忆记录的实际触发路径**：自 v2.6.1 起默认在**每轮回答结束后、上下文压缩时、自动交接前**自动自检（每轮结束的自检让提醒在原文还在上下文时到达，压缩/交接自检保留作兜底；v2.0.1 起后两个时点真实存在），加上工作区收尾硬规则（`tools\session-recall-check.js`）与随时可用的手动 `recall_check` 工具；每轮 `turn/end` 由设置 `recallOnTurnEnd` 控制（默认 `true`，可显式关闭）。收尾 CLI 与插件共用 `packages/core/lib/extract.js`（`dsh-memory-hub-core/extract`）的唯一一份候选判定（不再各带一套）。**自检报告的候选是「技术断言词」（文件名、路径、函数/接口名等）的词面覆盖，不是对整轮结论价值的判断——零候选或候选只是现场文件名，都不等于本轮没有值得记录的决策、方法/流程、边界条件、教训或数据；v2.6.2 起提醒/工具描述/报告都明确这一点，并要求另行做结论复盘。** 真正的写入始终是 `memory_write` / `note_write`。上游 LLM 自动整理（`autoSummarize`）**v2.1.0 起改为仅手动、默认关**：v2.0.2 在自动交接 `before-handoff` 自动调用整理 LLM 的做法已撤出——交接时点只保留可观测的 `before-handoff` 自检提醒，让模型自己用 `memory_write` / `note_write` 补记，不再额外发一轮 LLM，也不再与手写补记并发改记忆库。需要整理时，先在「记忆 → 设置」打开「允许手动整理记忆」，再在对话里明确要求模型调用新工具 `memory_consolidate`；它把当前会话缓冲整理一次（受 `autoSummarizeMaxMemories` / `autoSummarizeMaxTokens` 与记忆模式 `off`、子代理过滤约束），审计记 `trigger=manual`；同一份缓冲取走后不会重复烧 token。`agent/disposed` 原兜底保留但同样受开关约束。自动整理质量取决于模型与输出，仍建议以明确的 `memory_write` / `note_write` 为准；`GET /api/memory-hub/status` 的 `maintenance` 可看到开关、模式和最近一次整理记录。
- **采纳率埋点（v1.0.0）**：每次真正注入的提醒把模型看到的 token（最多 8 个）写到 `$DSH_HOME/storages/dsh-recall-check/usage.jsonl`；之后的 `memory_write` / `note_write` 成功时追加写入文本。`node tools/session-recall-usage.mjs [--json] [--hours 24]` 汇总：提醒后 24 小时窗口内被写入覆盖的 token 数 / 注入 token 数即采纳率（用与判定相同的 `isCovered` 口径）。尚无注入提醒时不产生该文件。
- **指令记忆**：统一面板「设置」里的「会话指令记忆（AGENTS.md）」读写 `dsh-agent-instructions` 会加载的候选文件：`~/.dsh/AGENTS.md`、`~/.agents/AGENTS.md`，以及项目根到目标工作目录每一层的 `AGENTS.md` / `CLAUDE.md` 与 `.local.md` 叠加层。项目根按加载器语义：向上找 `.git`，找不到就把目标目录自身当根（不再走到盘符根）。写入是原子替换，白名单限定这些候选路径。
  - **预算与去重（与加载器一致）**：每条链（用户全局 = `~/.dsh` + `~/.agents` 同组；项目链按目录分组）上限 65536 字节，单文件超过 1 MiB 加载器会直接跳过（标记 `tooLarge`，编辑器禁止修改）；同组 trim 后 SHA-1 相同的文件只保留最早一个（标记 `dedupWith`），预算按去重后合计。界面显示全局链 / 项目链已用字节与预算。
  - **乐观锁**：保存时带 `expectedMtimeMs`（文件存在时的 mtime，或新建时的 `null`），磁盘被外部改过返回 409，界面提供「重新加载 / 覆盖保存」；同进程内按路径串行写，临时文件清理、Windows `EPERM` 重试、写后 stat 校验。
  - **目标项目切换**：`GET /api/memory-hub/instructions` 附带 `projects`（`workspaceRegistry.list()` 的已登记工作区），界面可切换目标项目，按所选项目计算项目链。
  - **生效语义**：保存后新会话保证生效；已开启的会话由指令加载器在下一次文件操作后自动同步（工具触达文件的 `tools/result` 触发 `queueProjection`）。
  - 设计参考 `dsh-agent-instructions-editor` 0.2.6（Apache-2.0 AND MIT，作者 MaRi23333）与 `dsh-agent-instructions` 加载器源码；本实现为独立代码。

## 数据保险库（防升级丢失）

一次 DSH 升级事故中，安装程序覆盖了 DSH 安装目录，而 `~/.dsh`（Junction）指向其中的 `dsh` 目录，记忆库连同会话一起被清空。记忆中枢自带的数据保险库现在会把这些数据自动快照到升级覆盖不到的位置：

- **快照范围**（v0.3.21 起覆盖整个 `DSH_HOME`，排除可重建/缓存/大二进制）：记忆根目录（各作用域桶、`.history` 旧版本、`hub-settings.json` 及其迁移备份/记录）、笔记目录、用户全局 `~/.dsh/AGENTS.md` 与 `~/.agents/AGENTS.md`（存在时）、`sessions/`、`storages/`、`attachments/`、`profiles/`（不含 `node_modules`）、顶层凭据与设置，以及 `DSH_HOME` 下其余非缓存的配置/状态文件。不备份：已单独覆盖的目录（`sessions/`、`storages/`、`attachments/`、`profiles/`）、`cache/`、`plugins/`、任意 `node_modules`、`*.log`、`data/` 下的 `bin/` 与 `cache.db`；`memory` 根级的 `audit.jsonl` / `search-usage.jsonl` 仍不进快照。**v0.3.27 另含 `desktop-userdata`**：桌面端 Electron userData（默认 Windows `%APPDATA%\@deepseek-ai\dsh-desktop`、macOS `~/Library/Application Support/@deepseek-ai/dsh-desktop`、Linux `$XDG_CONFIG_HOME/@deepseek-ai/dsh-desktop`；可用 `backup.userDataDir` 或环境变量 `DSH_DESKTOP_USER_DATA_DIR` 覆盖），备份设置/语言缓存/Cookies/Local Storage/plugin-operations 等小状态，跳过 Chromium 缓存与着色器目录（`Cache*`、`Code Cache*`、`GPUCache*`、`GPUPersistentCache*`、`GrShaderCache*`、`ShaderCache*`、`Dawn*Cache*`、`Shared Dictionary*`）及 `lockfile`、`*-journal`、`Singleton*`；不单独监听，随启动/定时/退出/手动快照带上变化。运行中被 Chromium 独占的文件（如正在使用的 `Cookies`）记入 manifest 的 `optionalSkippedFiles` 与状态 `lastOptionalSkipped`，不让整份快照变成 `complete=false`；`LOCK` 文件直接跳过（v0.3.28）。
- **快照位置**（v0.3.25 起）：默认在每用户数据目录，与盘符 / DSH_HOME 位置无关——Windows `%LOCALAPPDATA%\dsh-memory-hub\vault\`、macOS `~/Library/Application Support/dsh-memory-hub/vault/`、Linux `$XDG_DATA_HOME/dsh-memory-hub/vault/`（缺省 `~/.local/share`）；都在 DSH 安装目录与 `$DSH_HOME` 之外。可用插件配置 `backup.dir`、环境变量 `DSH_MEMORY_HUB_VAULT_DIR`，或面板「数据保险库」→「存储位置」修改（支持 `~`）；想把保险库放到另一块盘，就在 profile 里显式写 `backup.dir`，升级后想沿用旧目录也可以继续指向它。启动时校验目录：空/相对路径、盘符根、等于或位于记忆库/笔记库/DSH_HOME 内的目录会被拒绝；不可写时状态与面板显示 `lastError` 并停用备份，不静默换位置。换机时把旧保险库目录拷到新机可写位置，在「存储位置」填入该路径即可接管旧快照。
- **触发**：启动时、记忆/笔记/skills 目录变化后 1.5 秒（`fs.watch` 防抖）、每 `backupIntervalMinutes` 分钟（默认 30）以及面板「立即备份」。内容没变不重复写；保留最近 `backupKeep` 份（默认 10）；注入审计流水 `audit.jsonl` / `search-usage.jsonl` 不进快照。
- **v0.3.22 补充**：`sessions` / `storages` / `attachments` 也有递归监听（`DSH_HOME` 顶层与 `profiles` 两级为非递归监听），这些非记忆目录的变更最多约每 2 分钟合并成一份 `change` 快照；正常退出时同步补拍 `exit` 快照。快照中的未变文件跨快照用硬链接去重。
- **读取失败与完整性**：单文件最多重试 3 次；仍失败则写入 `complete:false` + `skippedFiles`（不再静默略过）。`status()` 提供 `lastSuccessAtMs`、`lastComplete`、`lastSkipped` 等字段供面板/接口检查。
- **自动恢复**：启动时若记忆目录里没有任何 `.md` 且初始化标记 `.memory-hub-vault.json` 不存在（升级清空 / 整目录误删），自动从最新同路径快照恢复。恢复 memory 的全部文件；缺失的全局 AGENTS.md 只补不覆盖已有文件；笔记与 skills 只在目录缺失/完全为空时恢复（不覆盖现有笔记与已有 skill）。用户主动 `memory_delete_all` 后标记仍在，不会自动复活被删记忆。
- **v0.3.22 恢复校验**：自动恢复从最新快照向前挑选第一份校验通过的快照，跳过损坏/不完整的；手动恢复前 `restore` 也会先做逐文件 SHA-256 + contentHash + 完整性校验，不通过就拒绝，绝不拿坏快照覆盖现有数据。
- **手动**：面板「设置」→「数据保险库」可立即备份、校验最新备份（逐文件重算 SHA-256）、二次确认后从最新备份恢复；手动恢复前先给当前状态拍 `pre-restore` 快照。
- **HTTP**：`GET /api/memory-hub/vault` 查看状态；`POST` body `{action:'snapshot'|'verify'|'restore'|'set-dir'}`（`set-dir` 带 `dir`，空串回默认），仅 loopback。状态里的 `dirSource` 是 `config|env|default`，`writable` 是探针结果，`dirError` / `lastError` 是目录问题。
- **快照格式**：`<vault>/snapshots/<id>/manifest.json` + `data/<dataset>/<relpath>`；manifest 里每个文件带 sha256/size 与整份 contentHash，可脱离插件校验。
- **体验设置**：`backupEnabled`、`backupKeep`、`backupIntervalMinutes` 在数据保险库卡片的「备份设置」里调整。

- **v0.4.0 默认备份范围与排除（v2.3.0 起 skills 入 core）**：默认（`backup.full=false`）只保 core：记忆根目录（含 `.history`、`hub-settings.json` 及其迁移备份/记录）、笔记库、`$DSH_HOME/AGENTS.md` 与 `~/.agents/AGENTS.md`、`$DSH_HOME/skills`（用户自建 skill 层，v2.3.0 新增）。系统态数据集（sessions、storages、attachments、profiles、home-extra、desktop-userdata）要显式 `backup.full: true`；full 模式下 skills 仍只归 `skills` 数据集、不再重复进 `home-extra`；也排除可重建缓存（`session-search.db*`、`dsh-market/catalog-served`）与明文凭据（`.credentials.yaml`、`openai-gateway/api-key`、`video-settings-token`、`cordis.patch.yml`、`Network/Cookies`、`Local State`）。
- **保留策略（v0.4.1 可调；v2.2.1 起默认 6h/3d）**：`backupKeep` 是**最近快照的保底份数，不是总数上限**；`backupHourlyHours`（默认 6，0–168，0=关闭）是回看范围：最近多少小时内每小时从已有快照里留最新一份（不是备份间隔，不额外产生快照）；`backupDailyDays`（默认 3，0–90，0=关闭）是每天留最新一份的回看天数；快照产生频率由自动触发与 `backupIntervalMinutes` 定时备份检查间隔决定；最近一份 `pre-restore` 始终受保护。三档叠加后的总份数可能高于 `backupKeep`（默认大约 19 份，实际取决于变化频率）。这三项（后两项在 0.4.1 新增）都在「数据保险库 → 备份设置」里可调。

## 配置

**v2.1.0 起 profile 只保留锚点与模块开关**（运行时可调项一律在 `<记忆根>/hub-settings.json`，由 `HUB_SETTING_FIELDS` 一份 schema 定义默认值、范围和来源）：

```yaml
- id: memory-hub
  name: dsh-memory-hub-local
  config:
    memoryDir: <DSH_HOME>/memory
    notes:
      rootDir: <WORKSPACE>/notes
    backup:
      dir: F:\dsh-memory-hub-backup
      userDataDir: ""
      full: false
    modules:
      notes: false     # autoMemory / notes / recallCheck / autoHandoff / sessionHistory / sessionCleanup / instructions / vault
      autoHandoff: false
```

- 路径锚点：`memoryDir`、`notes.rootDir`（旧顶层 `rootDir` 兼容）、`recall.memoryDir` / `recall.notesDir`（留空跟随记忆库/笔记库）、`backup.dir` / `backup.userDataDir` / `backup.full`、`modules.*`。
- 旧版 profile 中显式写过的运行时可调项（`maxBytes`、`enableUserScope`、`autoSummarize*`、`minImportance`、`staleAfterDays`、`recall.enabled/reportLimit/injectReminder/dedupe`、`handoff.*`）仍可被 schema 接收，但只用于首次启动的一次性迁移：与内置默认不同的显式值会迁成 `hub-settings.json` 覆盖值（保留用户意图）；`autoSummarize` 例外——旧 true 不迁移，新语义为「允许手动整理」且默认 false。迁移完成后这些字段留在 profile 里不再影响运行时。
- 模块开关只决定整包是否挂载对应子包（关闭的模块不被动态 import、不注册工具/路由/监听）；拆包与独立安装见 [`docs/PACKAGES.md`](./docs/PACKAGES.md)。

## 运行时设置

所有可调项都在 `<记忆根>/hub-settings.json`，**只存显式覆盖值**；`HUB_SETTING_FIELDS` 是唯一 schema（当前 30 项，含 `handoffEnabled` / `handoffThresholdRatio` / `handoffThresholdTokens` / `handoffCooldownMs`，以及 `autoSummarize*`）。

- `GET /api/memory-hub/settings` 返回 `{ values, overrides, defaults, sources, fields }`：`values` 是生效值，`overrides` 只含显式覆盖，`defaults` 是未覆盖时的默认值，`sources` 每项为 `override`（已覆盖）/ `profile`（独立子包/兼容 API 的贡献者默认）/ `default`（内置默认）。`POST` body `{ patch: { key: value } }` **只写 patch 里出现的 key**；任一字段非法整体拒绝；`null` 表示删除该字段覆盖（恢复默认）。
- 面板每个字段显示来源徽标（已覆盖 / 来自 profile / 内置默认）；「已覆盖」字段旁有「恢复默认」可单独恢复；表单保存只提交与载入基线不同的字段，绝不会把其他页签的默认值连带写成覆盖。切换页签/重新打开后面板重新 GET 读同一份真实来源。
- **v2.1.0 一次性迁移**（首次启动；幂等，有固定迁移 id，不重复执行）：
  1. `hub-settings.json` 中等于「旧默认基线」（旧 profile 显式值，缺省为 v2.0.2 静态默认）的项视为旧版整表保存冻结的残留而删除；真正自定义的值（如本机 `backupHourlyHours: 6`、`backupDailyDays: 3`）保留为覆盖；
  2. 旧 `handoff.json` 中不等于旧默认基线的值迁入 `handoff*` 字段；原文件先备份为 `handoff.json.pre-2.1.0.bak` 再改名为 `handoff.json.migrated`；
  3. 旧 profile 的显式运行时可调项按上述规则迁为覆盖值；`autoSummarize` 旧 true 不迁（新默认 false）；
  4. 迁移前原 `hub-settings.json` 备份为 `hub-settings.json.pre-2.1.0.bak`，迁移报告写入 `hub-settings.migrations.json`（状态接口的 `settings.migrations` 可读），原旧记忆模块 `settings.json` 仍按既有逻辑并入并改名 `.migrated`。
- 记忆页「设置」：`maxBytes`、`enableUserScope`、`minImportance`、`staleAfterDays`、`autoSummarize`（允许手动整理，默认 false）、`autoSummarizeMaxMemories`、`autoSummarizeMaxTokens`、`importSources`、`memoryBodyChars`、`memoryDescriptionChars`、`memoryTitleChars`、`memoryKeywordCount`、`memoryKeywordChars`、`snapshotLimit`。
- 会话页底部「会话设置」：`cleanupDays`、`sessionListLimit`。
- 数据保险库「备份设置」：`backupEnabled`、`backupKeep`、`backupHourlyHours`、`backupDailyDays`、`backupIntervalMinutes`。
- 交接页「交接设置」：`handoffEnabled`、`handoffThresholdRatio`、`handoffThresholdTokens`、`handoffCooldownMs`（`/api/memory-hub/handoff` 的旧字段名 `enabled/thresholdRatio/thresholdTokens/cooldownMs` 仅作兼容映射）。
- 设置页：`recallReportLimit`、`recallEnabled`、`recallOnTurnEnd`、`recallInjectReminder`、`recallDedupe`。`recallEnabled` 是自动自检总开关（默认开，每轮回答结束后、上下文压缩时与自动交接前自动检查）；`recallOnTurnEnd` 控制每轮 `turn/end` 是否也自动自检（v2.6.1 起默认开，可显式关闭）。关闭自动自检后手动 `recall_check` 工具始终可用；`recallInjectReminder` 关闭时仍写报告但不注入提醒。
- **「结束即可见」自检提示（v2.7.0）**：`turn/end` 自检发现新候选时，宿主把一条提示留在内存（只含候选数、计数与 token，不含会话正文）；已打开的记忆中枢客户端在既有 2 秒轮询里顺带取回，用 DSH 官方 `Toast` 浮层显示「发现 N 条未记录候选，其中 M 条是新候选」，点「查看报告」用官方 `Modal` 展示当次报告正文（`GET /api/memory-hub/recall-notice/report?sessionId=…`）。提示只对 loopback 开放（`/api/memory-hub/recall-notice` GET 取、POST `{action:'consume', id}` 确认消费），不写会话日志、不启动新 step；展示后即消费，10 分钟未取走自动过期，同一会话只保留最新一条。原有的 next-step 提醒注入仍照旧（`recallInjectReminder` 只控制注入，不控制这条界面提示；`compaction`/交接时点不发界面提示）。若界面不在线，下次打开该会话仍能在有效期内看到。
- **零候选也做结论复盘（v2.8.0）**：自检的候选抽取仍只扫描反引号内的技术断言词，但 `turn/end` 在**没有新候选**（词面覆盖零遗漏、或候选都已提醒过）时不再静默：只要本次 `turn/end` 前有新的助手正文，就向前一步的 next-step 队列注入一条**结论复盘提醒**——「本轮词面覆盖检查没有新的未记录技术断言候选。注意：本检查只做技术断言词……不是全面价值判断；请回看整轮：有无值得长期保留的决策、方法/流程、边界条件、教训、验证数据或偏好？有则用 `memory_write` 或 `note_write` 记下」。价值判断与写入仍由主模型完成（不新增 LLM 调用/设置/依赖，不改候选抽取算法）。约束：只在 `turn/end` 时点；同一批正文只发一次（有候选提醒时不再叠加）；没有新助手正文的空白轮次不发；仍受 `recallEnabled`、`recallOnTurnEnd`、`recallInjectReminder`（关=不注入，含此提醒）与子代理/记忆模式 `off` 过滤；`compaction`/`handoff` 时点不加发。零候选时仍不写报告、不发界面提示（界面提示只对应「有新的技术断言词候选」）。代价：每轮有正文的对话多一条约百余 token 的 next-step 提醒，按轮累积在上下文里，可用 `recallOnTurnEnd=false` 或 `recallInjectReminder=false` 关闭。
- **只读诊断 `GET /api/memory-hub/status`**：返回插件版本、8 个模块各自的 `{enabled, loaded, error?}`、设置来源统计与迁移记录摘要、最近一次交接/自检活动（`activity.handoff` / `activity.recall`）、`handoff.beforeHandoffExtraLlmCalls`（固定 0，交接前不再额外调用整理 LLM）、`maintenance`（`mode: manual-only`、开关、工具名、限额、最近一次整理审计）与 `recall` 配置摘要。设置页底部「运行状态（诊断）」卡片展示同一信息并可刷新。

路径类：`backup.dir`（保险库目录）可在数据保险库卡片的「存储位置」里改——保存会写入 profile 配置并重载插件，旧快照留在原处不自动搬，填一个拷过来的旧保险库目录即可接管；`backup.userDataDir`（v0.3.27，桌面端 userData 目录）默认按平台 AppData 推导，也可在 profile 配置或 `DSH_DESKTOP_USER_DATA_DIR` 里显式指定；`memoryDir`、`recall.memoryDir/notesDir` 仍只在 profile 配置 / 环境变量里设置；`notes.rootDir` 仍由笔记设置面板的既有「笔记库目录」入口管理。`notes.rootDir` 指向的盘符不存在时（例如把 profile 带到没有该盘的机器），笔记页会报明确错误而不是显示空库，去「笔记设置」改成当前机器的目录即可。

## 从旧三插件迁移

旧包可停用后删除；数据目录、工具名、API 路由（`/api/auto-memory`、`/api/dsh-note`）
保持不变，客户端状态（localStorage 键）也不受影响（旧面板 id 已不再注册，
笔记相关集成会打开统一的 `memory-hub` 面板并定位到「笔记」标签）。
旧行的 `config` 若留在 profile patch 里，会因找不到匹配 id 被跳过并给出警告，迁移时删掉即可。

## 构建与测试

```sh
npm install                              # 根目录安装工作区链接（9 个 packages/* 子包 + devDependencies 测试替身；.npmrc 设 legacy-peer-deps 以允许 0.0.0-test 替身；node_modules 不入库）
cd vendor/dsh-auto-memory && npm ci      # 仅首次/升级上游后；node_modules 与 lib 不入库
cd ../.. && node tools/build-client.mjs  # tsdown 构建 host+client → 组装 client.js → rolldown 生产压缩 → 同步 packages/auto-memory/lib/auto-memory-host.js（SKIP_CLIENT_MINIFY=1 可跳过压缩调试）
node tools/check-vendor-patches.mjs     # 校验 vendor 源与构建产物的补丁锚点
node --test "test/*.test.js"            # 本包自有回归测试（v2.6.0 为 129 条，含拆包契约、设置单源/迁移/手动整理/热升级/按需加载/默认值/skills 备份、统一检索用例；vendor 299 条）
cd vendor/dsh-auto-memory && npm test   # vendor 上游 vitest（v2.2.0 起 298/298 全绿：测试 setup 挂真实 hub-settings 句柄，旧 settings.spec 改为当前契约）
node tools/pack-packages.mjs --out <目录>  # 产出 core + 8 子包 + 整包共 10 个 tgz（另有 --skip-build）
```

`vendor/dsh-auto-memory` 是上游 1.13.0 的 TS/TSX 源码（含本仓库补丁），`vendor/dsh-note` 是上游 0.2.0 原始 JS；构建链与补丁位置见 [`vendor/UPSTREAM.md`](./vendor/UPSTREAM.md)。拆包设计、兼容策略与安装方式见 [`docs/PACKAGES.md`](./docs/PACKAGES.md)。

历史 Node 22 细节：直接传 `test/` 目录会报 Cannot find module，所以用上面的 glob 或默认发现。

## 版本号规则

版本号用 `n.n.n`：第一位是重大版本更新（插件非常大的变化），第二位是一般版本更新，第三位是极小更新（改了一些值或别的内容）。自 **v0.5.0** 起按此执行，历史标签不追溯改写；**v1.0.0** 是上游源码树 + tsdown 真构建，**v2.0.0** 是把 8 个宿主模块拆成独立 npm 包并抽出共享 core，**v2.1.0** 是设置单源 / 配置源统一 / 交接时点撤掉自动整理 LLM 的架构级修复（有自动备份迁移），**v2.2.0** 是收尾优化（按需动态加载、client 压缩、vendor 测试全绿与旧 profile 清理），**v2.2.1** 是把备份保留窗口默认值定为 6h/3d 的极小更新（并修复热升级后默认基线不刷新），**v2.3.0** 是把用户 skill 层 `$DSH_HOME/skills` 纳入保险库 core 的一般版本更新，**v2.4.0** 是注入确定性（超预算不再按 query 丢记忆）与 `/status` 热升级版本自检，**v2.5.0** 是统一知识检索 `knowledge_search` 与笔记 frontmatter `triggers` 自动索引，**v2.6.0** 是 `memory_write` 写入后的相近记忆查重提示（不阻塞）。完整定义与示例见 [`VERSIONING.md`](./VERSIONING.md)。

## 授权

本包自身为 MIT（见 `LICENSE`）；整合的第三方作品均为 MIT（见 `THIRD-PARTY-NOTICES.md`）。
