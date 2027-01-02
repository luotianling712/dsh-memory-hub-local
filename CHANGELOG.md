# 更新日志（CHANGELOG）

本文件记录 `dsh-memory-hub-local`（记忆中枢）各版本的用户可见变化。
详细设计与已核实的宿主 API 记在插件包外的维护笔记里，这里只列改了什么都影响谁。

## 2.22.2 — 2027-01-02

**极小更新（CI 门禁修复）**：
- 首轮 GitHub Actions 在「包版本三处一致」步骤失败，而本地同命令通过——该检查写成 workflow 内联 `node -e`，在 windows runner 上不可读、失败难定位。
- 修法：抽出 `tools/check-versions.mjs`（根 + 九子包 + 根 dependencies 内部包版本一致，失败逐条列出），CI 改为 `node tools/check-versions.mjs`，本地与 CI 同一命令。
- 测试与 vendor 锚点在首轮 CI 已通过（仅该检查步骤失败）；本轮测试 164/164。

## 2.22.1 — 2027-01-02

**极小更新（软上限分类同步）**：
- `packages/core/lib/hub-health-limits.js` 的 `LIMIT_KIND.injectedCount` 由 `absolute` 改为 `soft`，与自迭代 0.4.5 同步：注入条数是软上限（超出只降级、不丢数据），不参与零余量判据。
- 数值不变（仍 160）；跨插件对拍只比数值，仍全过。测试 164/164。

## 2.22.0 — 2027-01-02

**一般更新（目标与验收自包含 + 门限单源补洞 + CI）**：
- 背景：本仓库没有目标与验收要求文档，目标只存在于发布 skill、笔记与记忆条目里，换机器或记忆库丢失后无法自解释；同时 `auto-sink` 两处硬编码门限 130，2027-01-02 门限改 160 后未同步，下沉会提前触发，而跨插件对拍只认两份 `LIMITS`，扫不到这第三个副本。
- 修法一（自包含）：新增 `docs/GOALS.md`——目标一句话、九模块职责、硬门/软上限/工程门槛/发布门、与自迭代的数据面/控制面边界、已知残余；README 顶部加指针，并明确「门限数值唯一正文是 `hub-health-limits.js`，其它文档不复制数值」。
- 修法二（单源）：`packages/core/lib/auto-sink.js` 与 `tools/auto-sink.mjs` 的阈值改取 `LIMITS.injectedCount`（`LIMITS.indexBytes` 作字节默认），删掉 130 常量；`docs/auto-sink.md` 改述为引用 `LIMITS`。
- 修法三（防再生）：新增 `test/limits-single-source.test.js`——`injectedCount`/`highSimilar`/`indexBytes`/`THRESHOLD_COUNT`/`MAX_BYTES_DEFAULT` 不得在 `hub-health-limits.js` 之外赋数字，废弃门限 130 出现即失败。
- 修法四（CI）：新增 `.github/workflows/ci.yml`——windows-latest、node 22/24、显式文件列表 + `--test-force-exit`（避开 PowerShell glob 与进程不退出两个坑）、vendor 补丁锚点、根与九子包版本一致性。
- 测试：164/164（162 基线 + 门限单源 2 条）。

## 2.21.0 — 2027-01-02

**一般更新（重复对与注入条数口径修正）**：
- 背景：`highSimilar` 把记忆、笔记、技能三库正文的 5-gram 相似对混算成一个总数，本机实测 151 对里 note-note 94、memory-note 31、note-skill 17、memory-skill 8，记忆↔记忆只有 1。笔记层历史重复是档案常态、记忆与笔记互相引用是跨层引用，两类都不该被当成记忆质量错误，门限 15 因此长期无效报警。
- 修法：`packages/core/lib/hub-health.js` 的 `duplicatePairTotal` 改报记忆↔记忆对数；新增 `duplicatePairTotalAllKinds`（全库 151）与 `duplicatePairByKind`（分组计数）作台账诊断；`duplicatePairs` 展示只列记忆层对。
- 注入条数上限 `injectedCount` 130→160：它是软上限（超出只是索引行装不进上下文，条目仍可 `memory_search` 检索），硬门是索引字节与记忆层重复对；137 条记忆 × 约 94 B ≈ 12.9 KB，字节门约在 148 条时才先触发，两个门设同一量级会同时贴线。
- `packages/core/lib/hub-metrics.js` 的 `writtenErrors` 排除「输入校验拒绝且 written=0」的良性错误（名称未 kebab-case、超长等），避免一次历史校验拒绝永久报红。
- 源仓库 10 个文件（含 `package.json` 与 4 个 core 模块）清除 UTF-8 BOM：pack 打出的包若带 BOM，`JSON.parse` 与插件加载会直接失败（2027-01-02 同类事故的根因）。
- 记忆自动下沉（`auto-sink`）：`packages/core/lib/auto-sink.js` 与 `tools/auto-sink.mjs` 随本版发布，`docs/auto-sink.md` 记设计；测试 `test/auto-sink.test.js` 纳入基线。
- 测试：工程 **162/162**（本机 `node --test --test-force-exit`；不用 `--test-force-exit` 时部分用例进程不退出，属工具层缺陷，见台账）。

## 2.20.0 — 2026-12-28

**一般更新（闲置会话清理加全选 / 取消全选）**：
- 背景：候选多时（本机实测 28 个）只能逐个勾选，批量清理的操作成本高。
- 修法：`tools/client-hub-tail.js` 的清理面板在「扫描闲置会话」与「删除选中会话」之间加全选按钮——只对本次扫描出的候选生效；有任何一条未勾选显示「全选」，已全选显示「取消全选」（再点清空）。重新扫描仍重置选择。中英文各加 `cleanupSelectAll` / `cleanupClearSelection` 文案键。
- 构建：`node tools/build-client.mjs`（SKIP_VENDOR_BUILD=1）重建 `client.js`：538859 → 351132 B（压缩产物，增约 4.4 KB）。
- 测试：`test/client.test.js` 新增 1 条守门断言（文案键、全选切换、基于当前候选计算全选、扫描重置）；工程 161/161、vendor 299/299、补丁锚点全过。

## 2.19.1 — 2026-12-28

**极小更新（闲置会话清理改走进程内删除，修 D-002）**：
- 背景：`session_cleanup_delete` 以裸 HTTP 回环调用 `dsh-manage-session` 的 `/session-history-purge`，插件进程没有 Web GUI 鉴权 cookie，删除时被 401 拦下（用户报错原文「清理失败：会话管理接口无响应（HTTP 401）」，`logs/dsh-mechanism-issues.md` D-002）。
- 修法：`packages/session-cleanup/lib/session-cleanup-host.js` 优先走宿主进程内删除 provider `sessionDeletionProvider`（dsh-manage-session 登记、version 1，逐条 `delete()`）；provider 缺失或自报不可用时才回退 HTTP。路由与工具返回统一形状并带 `via: provider|http`，工具释放字节数按实际删除的候选统计。
- 测试：新增 3 条（provider 优先且不发 HTTP、provider 拒绝如实报错、provider 不可用时回退 HTTP）；工程 160/160、vendor 299/299、补丁锚点全过。
- 顺带：`tools/pack-packages.mjs` 打包前校验根依赖 / 子包版本 / core 依赖与本版一致（2.19.0 曾漏同步根包对 8 个子包的 dependencies）。

## 2.19.0 — 2026-12-28

**一般更新（自动交接尊重交接单的授权状态，修 D-001）**：
- 背景：交接单「下一步第一个动作」写明需用户授权的动作，旧注入文案仍写死「直接执行」；2026-12-27 曾因此把需授权的功能改造自动越过（`logs/dsh-mechanism-issues.md` D-001）。
- 修法：`packages/auto-handoff/lib/auto-handoff-host.js` 新增导出 `readNextActionAuth(content)`，只解析交接单「下一步第一个动作」节——显式 `auth: required`（或「需用户授权 / 需要用户确认」）→ 注入「先做准备与取证，执行前须用户确认」；显式 `auth: granted` 才保持「直接执行」；未标注按需授权处理（保守）。内置交接单模板与工作区 `projects/session-handoff/template.md` 同步要求每个动作标注授权状态。
- 测试：新增 4 条（解析函数 5 种标记形态 + 三种注入文案）；工程 157/157、vendor 299/299、补丁锚点全过。

## 2.18.0 — 2026-12-26

**极小更新（轮末提醒升级为可核验收尾清单）**：
- 背景：v2.17.1 虽把「结论复盘 + 约定执行自检 + skill 同步检查」写进轮末提醒，但本轮仍把 `recall-check` 强断言 0 当成免检信号，漏记过程排障方法、未及时核对 skill 目录；提醒是追问而非可核验输出要求。
- 修法：`packages/recall-check/lib/recall-check-host.js` 的 `CONCLUSION_REVIEW_HINT` 改为三项必须在回复里逐项给出可核验结果（结论为「无」也要写明），明确「强断言 0 或候选只是现场文件名，都不是免检信号」，结论复盘特别要求覆盖过程中的排障方法与失败边界；`queueConclusionReview` 同步 `rememberNotice`，零候选复盘提醒也留一条界面提示（结束即可见）。零额外模型调用、零读盘，不改自动写入器写盘路径。
- 测试：工程新增 5 条提醒断言（158/158），vendor 299/299 通过。
## 2.17.1 — 2026-12-24

**极小更新（轮末提醒补约定执行自检与 skill 同步检查）**：

- 背景：`turn/end` 的词面自检提醒只问「结论复盘」，即使记忆里已写明「不要因改动幅度过大放弃」「全量一致含 skill 同步」，也不会主动核对本轮是否照做；`recall-check` 强断言0 反而给出已收尾的错觉。
- 修法：`packages/recall-check/lib/recall-check-host.js` 的 `CONCLUSION_REVIEW_HINT` 增加两条固定核对项——① 约定执行自检（未查源码/未量化就降级治本方案、只留待改记忆、授权后收窄范围、半截改动留到下轮）；② skill 同步检查（改动流程/工具参数/校验口径或发现 skill 过时时核对 `$DSH_HOME/skills/*/SKILL.md` 位置与改法）。两处复用（零候选与有新候选）自动覆盖，零额外模型调用、零读盘；不改自动写入器写盘路径。
- 测试：工程新增提醒文案断言（153/153），vendor 299/299 通过。

## 2.17.0 — 2026-12-23

**一般更新（自动写入调试日志加设置开关）**：

- 背景：`auto-write-debug.log` 一直是裸文件排障设施，长期增长（仅超 256KB 清空）；遗留待办要求把「调试日志收敛为设置开关」落地。
- 加设置项 `autoWriteDebugEnabled`（boolean，默认 true，面板可关）：关闭后 `autoWriteDebug` 直接返回，不再写日志文件。
- 测试：工程新增「关闭 autoWriteDebugEnabled 后不再写调试日志」（153/153）。
- 顺带维护（本轮）：笔记库根目录 8 篇归入「外部工具」；AgentRouter 3 篇合并为 1、切框实测 2 篇合并为 1、插件改源 2 篇合并为 1（共删 4 篇、115→111 篇）；`memory-lint` 0 错误。

## 2.16.0 — 2026-12-23

**一般更新（自动写入器命中近义记忆时改为「并入」，与手动写入的合并策略对齐）**：

- 背景：v2.12.0 的自动写入侧语义避重是「命中近义就跳过」——重复内容被丢弃，阈值边缘仍会新增近似条目；手动写入已改为「并入」（v2.15.0/2.15.1），两条通道策略不一致。
- 修法（`packages/recall-check/lib/recall-check-host.js` 的 `writeAutoEntries`）：命中 `findSemanticDuplicate` 时，读目标条目的正文与 frontmatter（保留 description/type），把新正文以 `## 自动合并（自「标题」）` 追加，经宿主 `memory_write` 工具做同名更新（同名更新不触发工具侧自动合并，且会重建索引）；合并后正文超 2000 字或目标不可读时退回跳过。
- 同轮快照同步：写入成功后把新条目加入语义查重池（`existingMemoryTexts.push`），同轮后续条目也能命中并入。
- 观测：`auto-write-debug.log` 的 `written` 记录新增 `merged` 数组（`slug≈target`）。
- 测试：工程新增「自动写入命中近义记忆时并入目标而不是跳过」（152/152）；vendor 299/299、补丁锚点全过。

## 2.15.1 — 2026-12-23

**修复（v2.15.0 自动合并的边界 bug：更新同名记忆时被并入另一条相似记忆，目标本身反而不更新）**：

- 触发场景（真机发现）：更新 `memory-hub-auto-writer-current-state` 时，被自动并入 `memory-hub-auto-write-workflow`（相似度 80%），目标条目未更新、workflow 被追加混排正文。
- 修法（`vendor/dsh-auto-memory/src/tools.ts`）：合并检测只在 `existing === null`（本次是新建）时执行；同名更新直接更新目标，不再做合并扫描。
- 测试：工程 v2.15.0 用例追加「同名更新应返回 updated、不并入其它相似条目」断言；151/151、vendor 299/299、补丁锚点全过。

## 2.15.0 — 2026-12-23

**一般更新（memory_write 写入前自动查重合并：重复内容不再新建条目）**：

- 背景：用户要求在每次记忆写入时自动查重合并、避免冗余。旧行为只在写入后给「可能重复」提示（`similar`，阈值 0.45），不会阻止新建，冗余仍会堆积。
- 修法（`vendor/dsh-auto-memory/src/tools.ts` 的 `memory_write`）：写入前扫描可读层，若与某条现有记忆的 `descriptionSimilarity`（CJK bigram Jaccard）或 `nameCoverage` 达到匹配阈值（`MATCH.DESCRIPTION_SIMILARITY` = 0.7，与既有「复述」口径一致），则把新内容**并入该条目**：正文追加 `## 自动合并（自「标题」）` 段、关键词取并集、标题/描述/类型/置顶/保质期保留原条目，不新建文件、不新增索引行。
- 护栏：`procedure` 与事件记忆不合并（会破坏验证/审计语义）；合并后正文超过 `bodyChars` 上限则退回普通新建；工具参数 `autoMerge: false` 可保留两条独立记忆；合并回执 `operation: "merged"` + `mergedInto{name,scope,score}` 明确告知未新建。
- 测试：工程 +1（重复描述写入只留一个文件、两份正文都在；`autoMerge:false` 正常新建）；vendor `tests/write-similar.spec.ts` 按新行为更新（默认合并断言 + opt-out 仍走旧提示）。自有 151/151、vendor 299/299、补丁锚点全过。

## 2.14.0 — 2026-12-23

**一般更新（记忆索引短指针化：每轮注入量与记忆条数解耦）**：

- 背景：索引把每条记忆的完整摘要都写进 `MEMORY.md`，78 条时 16011 B，超过 `maxBytes=16384` 的净预算（14637 B）被截断，每轮只能带入一部分记忆。
- 修法（`vendor/dsh-auto-memory/src/store.ts` 的 `renderIndexBody()`，经 `tools/build-client.mjs` 落地）：改为「索引是指针」——置顶条目保留完整摘要，非置顶条目只写标题（有 `keywords` 时显示前 3 个关键词，总长 ≤40），不再带摘要。单条索引成本约 200 B → 约 100 B；本机实测 74 条：`_user\MEMORY.md` 16011 B → 7472 B，`maxBytes=16384` 下不再截断、余量约 7165 B。仍超预算时按 `memoryScore`（重要度×新近度）排序截断，行为不变。
- 注意：直接改 `packages/auto-memory/lib/auto-memory-host.js` 会被 `build-client` 从 vendor 源重建覆盖，必须改 vendor 源；vendor 测试 10 处断言按新语义同步适配（索引含标题、不含描述；预算用例加长标题恢复截断压力；pinned 保留率阈值 ≥80%→≥50% 并加置顶标记断言）。
- 完整 `description` 与正文仍由 `memory_list` / `memory_read` 提供；`memory_write` 的超限提示与面板用量同口径（都读 `MEMORY.md` 字节）。
- 工作区侧 `tools\memory-lint.mjs` 的预算口径同步改为字节（上限 16384 B，字数降为成本提示线 6000），避免「字节在限内却报字数超限」的误导。
- 测试：新增用例（置顶条目保留完整摘要、非置顶压成短指针）；自有 150/150、vendor 299/299、补丁锚点全过。

## 2.13.0 — 2026-12-22

**一般更新（笔记自动按文件夹归纳：写笔记可指定目录，自动路由认得正文与主题）**：

- `note_write` 新增可选 `folder`：新笔记直接归档到笔记库内的文件夹（最多两级，如 `记忆中枢/开发日志`），目录不存在时自动创建；省略则仍落根目录。越界与非法名被拒（`..`、绝对路径、符号链接、单段超 24 字、超过两级），校验在 `packages/notes/lib/note-host.js` 的 `normalizeFolder()` 与 `createNote()`。
- 自动写入路由扩面（`packages/recall-check/lib/recall-check-host.js`）：标题/触发词/标签之外，正文前 4000 字也参与规则判定（`noteFolderFor`）；语义兜底补齐——评分/台账/复核/索引/注入/预算/容量/交接/工作区 → 记忆中枢，PowerShell/UTF-8/Pillow/MCP/JSON/脚本/Office/图片 → 外部工具，升级/代理/插件 → DSH。
- 自动写入提示词的 notes 条目新增可选 `folder` 字段；写入侧清洗成一级目录名，优先复用已存在目录，确实没有合适目录时**每轮最多新建一个**（`suggestFolderName()` + `createdFolders` 计数），避免目录碎片化。
- 测试：新增 2 项（`note_write` 按 folder 自动建目录/越界拒绝；自动写入按正文线索归档、模型建议目录建一次后被同轮复用）；自有 149/149、vendor 299/299、补丁锚点全过。

## 2.12.2 — 2026-12-22

**极小更新（收紧容量增长速率：提高写入门槛、限制每轮自动写入条数）**：

- `minImportance`（自动带入记忆的最低重要度）默认 6 → 7。默认重要度为 feedback 8 / user 7 / project 6 / reference 4，因此该门槛现在会拦住 project 与 reference 类的自动写入，只在 feedback/user 类（纠错与偏好这类硬约束）放行。项目状态与进度改由交接单与笔记承载。
- `autoWriteMaxItems`（每次自动写入最多几条）默认 3 → 1。每轮新增条目降为最多 1 条，抑制索引增长速度；漏记由轮末自检提醒兜底。
- 测试：两个依赖旧默认条数的归档路由用例改为经 `hubSettings` 显式指定条数（测试不再依赖可变的默认值）；自有 147/147、vendor 299/299、补丁锚点全过。

## 2.12.1 — 2026-12-22

**极小更新（容量治理相关的两个设置默认值改为新基线）**：

- `minImportance`（自动带入记忆的最低重要度）默认 4 → 6：自动写入的琐碎观察直接跳过，从源头减量。
- `staleAfterDays`（记忆多少天未更新后不再自动带入）默认 0 → 30：非置顶且从未被读取的超期条目自动退出注入（文件保留、memory_list 可见、可续期复活）。
- `HUB_SETTING_DEFAULTS_V202` 历史迁移基线保持旧值（0 / 4）不变；新默认只写 `HUB_SETTING_FIELDS`。已有用户覆盖值仍优先生效，冗余覆盖可清空后回到新默认。
- 测试：自有 147/147、vendor 299/299、补丁锚点全过。

## 2.12.0 — 2026-12-22

**一般更新（自动写入侧语义避重，从源头抑制近义记忆膨胀）**：

- 背景：轮末自动写入原本只做「同名精确避重」，同义不同名（如「时间是大头」与「成本口径：时间不是大头」）会各自落盘，导致用户记忆索引超预算 2 倍、清理追不上增长。
- 修法（`packages/recall-check/lib/recall-check-host.js`）：新增 `existingMemoryDocs()` 读取已有 user 记忆正文（最多 80 条）与纯函数 `findSemanticDuplicate()`（5-gram shingle 相似度，阈值与 `tools/memory-lint.mjs` 高相似报告一致：containment≥0.30 或 jaccard≥0.18）；`writeAutoEntries` 在同名未命中后再做语义检查，命中则跳过并记入 `skipped`，不覆盖已有条目。
- 测试：新增 v2.12.0 语义避重单测（同义不同名命中、不同主题不误杀、极短文本跳过）；自有 147/147、vendor 299/299、补丁锚点全过。

## 2.11.0 — 2026-12-22

**一般更新（多工作区下的自动交接：新工作区自动补模板，待打开会话按工作区隔离）**：

- 背景：用户新开几个工作区。原交接机制里，交接单与新会话归属本来就按工作区隔离，但有两处缺口：① `template.md` 只在旧工作区有，新工作区首次交接无模板；② 待打开会话 `pendingOpen` 是全局单例、前端轮询不带 cwd，两个工作区几乎同时交接时 A 可能切到 B 的会话。用户要求按最优方案执行。
- 修法（`packages/auto-handoff/lib/auto-handoff-host.js` + `tools/client-hub-tail.js`）：① 内置交接单模板常量，交接时目标工作区缺 `template.md` 则自动写入，零外部依赖、写入失败不阻断交接；② 服务端 `pendingOpen` 改为按规范化 cwd 分别记录（`pendingByCwd`），GET 带 `cwd` 时只返回本工作区的 pending、不带时退回单例兼容旧调用，consume 按 sessionId 跨工作区精确消费；前端轮询带当前 cwd、consume 带 cwd。设置 5 分钟过期与原 TTL 一致。
- 测试：新增 v2.11.0 用例（首次交接写入内置模板、两工作区 pending 互不可见且 A 消费不影响 B）；自有 144/144、vendor 299/299、补丁锚点全过。

## 2.10.0 — 2026-12-22

**一般更新（自动交接的新会话标题可按任务区分，不再千篇一律）**：

- 现象：自动交接新建的会话，标题都叫「读取交接单并继续执行」，会话列表里无法辨认各自是什么任务。根因是 DSH 的 `SessionCreateRequest` 没有标题字段，标题由首条提示自动生成，而交接的首条提示是固定的「请读交接单继续」。
- 修法（`packages/auto-handoff/lib/auto-handoff-host.js`）：`handoff_now` 新增可选 `title` 参数——交接提醒与工具描述要求 Agent 给出一句话任务标题；建会话并注入首条提示后调用 `sessionController.rename` 显式设置标题。Agent 没传时从交接单「任务-目标」行自动提取，再退到一级标题，最后兜底为「会话交接 时间」；标题限单行、去 Markdown 标记、不超过 40 字。`rename` 失败不影响交接本身，只在返回值里说明。
- 测试：新增 v2.10.0 用例（传 title 用传入值、不传从目标行提取、rename 被正确调用）；自有 142/142、vendor 299/299、补丁锚点全过。

## 2.9.12 — 2026-12-21

**极小更新（自动归档修正：按内容性质识别深层目录，不再只认目录名字面命中）**：

- 现象：一篇按版本记录的自动写入开发日志被归到「记忆中枢」根层，没进「记忆中枢/开发日志」。原因是旧规则只在标题/触发词/标签里字面匹配文件夹名，这篇没有「开发日志」四字。
- 修法（`packages/recall-check/lib/recall-check-host.js`）：新增 `DEEP_FOLDER_RULES`，在目录名匹配**之前**按内容性质判断深层目录——标题含「开发日志」，或标题带版本号且正文含 ≥2 个版本小节 / 含 commit、tag、评分、发布等要素，归入「记忆中枢/开发日志」；目标目录必须存在才生效。仍在写入侧做，不往提示词塞清单。
- 测试：新增 v2.9.12 用例（开发日志进深层、普通笔记仍进浅层）；自有 141/141。

## 2.9.11 — 2026-12-20

**极小更新（自动写入的记忆绕过索引，导致 MEMORY.md 与磁盘条数不一致）**：

- 现象：2.9.9/2.9.10 真机写入后，`memory-lint` 报「条数不一致：MEMORY.md 15 行 / 磁盘 16 个 md」，新记忆不进注入索引。根因是自动写入直接 `writeFileSync` 到 `_user/<slug>.md`，而 `MEMORY.md` 只在「会话首个事件」或「记忆工具写入」时重建（`auto-memory-host.js` 的 `refreshed` 每会话一次），mid-session 直接写文件等于绕过派生索引。
- 修法（`packages/recall-check/lib/recall-check-host.js`）：记忆改为优先调用宿主注册的 `memory_write` 工具（`ctx.tools.get('memory_write')` + `execute(args, {agent})`），按 `scope:'user'` 写入——索引随工具重建，同时复用长度/格式/权限校验；工具不存在或无 agent 时回退直写文件；工具拒绝（超长/格式/权限）不回落直写，避免再次制造索引不一致。日志 `written` 增加 `memoryVia`（tool/file）与本次走工具的条目名。
- 测试：新增 v2.9.11 用例（宿主持有 memory_write 时走工具、不落文件、参数含 scope=user、日志标 `memoryVia:"tool"`）；自有 140/140。

## 2.9.10 — 2026-12-20

**极小更新（笔记归档的语义兜底；只在目标目录确实存在时才用）**：

- 背景：2.9.9 只处理「标题里直接出现目录名」的情况，标题没写目录名但明显属于某类的笔记仍会落到根目录。
- 修法（`packages/recall-check/lib/recall-check-host.js`）：新增三组语义兜底（记忆中枢 / 外部工具 / DSH 及常见同义词），命中且目标目录存在时才使用；目录不存在时不凭空创建目录，宁可放根目录。目录名直接命中仍优先（更深目录优先）。
- 测试：v2.9.9 用例扩展为「目录名命中 + 语义兜底 + 无线索放根」三条；自有 139/139。

## 2.9.9 — 2026-12-20

**极小更新（自动写入的笔记自动归到现有文件夹）**：

- 起因（用户要求）：自动写入的笔记都落在笔记库根目录，而笔记库本身有文件夹管理，希望写入时自动归纳。
- 修法（`packages/recall-check/lib/recall-check-host.js`）：新增 `noteFolders()` 与 `noteFolderFor()`——先看标题 / triggers / tags 里是否出现现有目录名（同名取更深的那个，如「插件与热修」优于「DSH」），再按固定兜底（含「记忆中枢 / 自动写入 / recall / auto-write / memory-hub」归 `记忆中枢`），都不命中才放根目录；目录只从磁盘现读（跳过点目录与 attachments），**不往提示词里塞清单**（避免再触发上游 `length`）。避重 key 改为 `folder/slug`，不同目录的同名笔记不再互相误判；日志 `written` 增加 `noteFolders`。
- 测试：新增 v2.9.9 用例（三条笔记分别归 DSH / 外部工具 / 根目录，且不互相误归）；v2.9.4 用例的笔记落点断言同步到「记忆中枢」目录。自有 139/139。

## 2.9.8 — 2026-12-20

**极小更新（自动写入连报「Response incomplete: length」：把避重挪到写入侧、给思考块留空间）**：

- 现象（2.9.7 两轮）：`start {chars:2726,promptChars:4706}` → 重试后仍 `{finishKind:"error", failure:{message:"Response incomplete: length", code:"PI_AI_ERROR"}, outChars:0}`。与 2.9.5 唯一成功那次（`chars:1349`、无清单）相比，差别只在提示词多了一段已有条目名清单；`length` 又与「思考块占满输出额度」同义，单看文本长度无法区分。
- 修法（`packages/recall-check/lib/recall-check-host.js`）：提示词去掉已有条目名清单（回到 2.9.5 成功形态），避重改到**写入侧**——同名条目直接跳过、不覆盖，并记进日志 `skipped`；`maxTokens` 2400→6000，给思考块留余量；日志按块记录 `reasoningChars`，下次再遇到 `length` 就能判定是思考耗尽还是请求问题。
- 测试：新增 v2.9.8 用例（同名条目不被覆盖、日志记 skipped）；自有 138/138。

## 2.9.7 — 2026-12-20

**极小更新（自动写入遇到「零输出即报错」的上游抖动）**：

- 现象（2.9.6 首轮）：`stream-not-stop {finishKind:"error", failure:{message:"Response incomplete: length", code:"PI_AI_ERROR"}, outChars:0}` → `empty-output`，一条没写；本轮与前一轮只差在提示词多了已有条目名清单。
- 修法（`packages/recall-check/lib/recall-check-host.js`）：文本流抽成 `streamOnce()`；`outChars=0 且 finish≠stop` 时等 4 秒重试一次，有产出则不重试（截断内容交给 `parseAutoWrite` 容错）；请求体积收紧（正文截断 24000→16000 字符、已有条目名 120→60 条、`maxTokens` 2400）；恢复一行 `start` 日志（provider/model/正文与提示词字符数），便于下次定位。
- 测试：新增 v2.9.7 用例（第一次零输出报错、第二次成功 → 恰好重试一次并落盘、日志含 retry）；自有 137/137。

## 2.9.6 — 2026-12-20

**极小更新（自动写入避重与日志降级）**：

- 现象：2.9.5 真机首次成功，一轮写入 3 条记忆，但内容与既有记忆及彼此重复（模型看不到已有清单），其中「项目状态」那条在写入时即已过时。
- 修法（`packages/recall-check/lib/recall-check-host.js`）：`AUTO_WRITE_PROMPT` 注入已有记忆名与笔记文件名（最多 120 条，只取文件名不读正文），并明确「已有条目不要新建同义重复项，宁可不写」；调试日志降级——正常写入只记一行 `written`（含 provider/model/正文长度/targets），跳过与失败原因照常全记，开关关闭时不写日志。
- 操作：本次自动写入产出的 3 条重复记忆已归档为样本（`logs\upgrade-fix-20261217\v2.9.5-自动写入样本\`）并从记忆库移除，精华并入记忆 `auto-memory-and-recall-check-status`。
- 测试：垂直用例仍 136/136（v2.9.4 用例的日志断言改为 `written`）。

## 2.9.5 — 2026-12-20

**极小更新（自动写入首轮真机执行：流中断后整段丢弃）**：

- 现象（2.9.4 真机首次执行）：`auto-write-debug.log` 记下 `start`（provider=open-design / model=deepseek-v4.1-flash-eco / 正文 910 字符），随后 `stream-not-stop {finishKind:"error", outChars:792}`——模型已写出 792 字符的 JSON 但流以 error 收尾，2.9.4 直接 `return`，一条都没写。
- 修法（`packages/recall-check/lib/recall-check-host.js`）：非 `stop` 的收尾也保留已产出文本并尝试解析；`parseAutoWrite` 增加截断容错（从末尾逐个右括号回退，并补齐被截断的顶层/数组闭合，最多 40 次）；`stream-not-stop` 日志带上 failure 的 message/code/status/providerRetryAfterMs/requestId；`written` 与活动记录附带 `finishKind`。
- 测试：新增 v2.9.5 用例（截断 JSON + finish=error 时仍救回完整的第一条记忆并落盘、日志含失败消息）；自有 136/136。

## 2.9.4 — 2026-12-19

**极小更新（自动写入仍然静默：模型路由取错了地方；补调试落点）**：

- 现象：2.9.3 重挂后仍没有 `auto-write` 活动记录，`memory/_user`、笔记库、skills 三个载体目录都没有新文件；开关读出来是开（来源=默认），自检 `activity.recall` 正常。
- 原因：`autoWrite` 用 `agent.options.provider/model` 取路由，而宿主的选择可能只记在会话的 `model/selection` 折叠里——`AgentOptions` 只是创建时的兜底值，用户在界面上切换过模型后可以是空的，于是 `provider/model` 为 undefined，静默 return。
- 修法（`packages/recall-check/lib/recall-check-host.js`）：路由先取 `agent.model.current()`（会话记录 + options 兜底的完整解析），再回退 `agent.options`；失败分支不再全空 catch，改为每步把判定与结果追加一行到 `<memoryDir>/_user/auto-write-debug.log`（超过 256KB 清空重写；阶段 `skip:setting-off`、`skip:agent-missing`、`skip:no-route`、`skip:llm-missing`、`skip:empty-transcript`、`start`、`stream-not-stop`、`parse-fail`、`written`、`stream-error`、`outer-error`）；`maxTokens` 1500→3000；`writeAutoEntries` 不再吞掉写盘错误，改为把每条错误带回日志。
- 测试：`test/stubs/dsh-llm` 的 `BlockAssembler` 补齐真实 StreamChunk 契约（block-start / text-delta / block-end / finish），新增 v2.9.4 用例（`AgentOptions` 为空但会话有选择时仍调模型，并写入 `memory/_user` 与笔记库，日志落盘）；2.9.3 遗留的 `test/packages.test.js` 版本断言（子包对 core 的依赖仍写 2.9.0）一并修正。自有 135/135。

## 2.9.3 — 2026-12-19

**极小更新（`autoWriteEnabled` 默认改为开）**：

- 用户要求该功能默认就是改后的状态：`HUB_SETTING_FIELDS` 里 `autoWriteEnabled` 的默认值由 false 改为 true，label 注明默认开；`HUB_SETTING_DEFAULTS_V202` 历史迁移基线不动。
- 影响：没有写覆盖的用户，升级后每轮结束会多一次模型调用（输出上限 1.5k tokens）；可在设置页「通用」组关掉。

## 2.9.2 — 2026-12-19

**极小更新（设置面板补上自动写入三项）**：

- 现象：2.9.0/2.9.1 后端字段已生效，但记忆中枢设置面板看不到开关——面板的字段组写死在 `tools/client-hub-tail.js`（`general` 组只列 recallReportLimit/recallEnabled/recallOnTurnEnd/recallInjectReminder/recallDedupe），新字段不在组里，`labelOf` 也没有映射。
- 修法：`general` 组追加 `autoWriteEnabled`、`autoWriteTargets`、`autoWriteMaxItems`；中英文 locale 各加三条 `prefsAutoWrite*` 文案；`labelOf` 映射补三条。`SKIP_VENDOR_BUILD=1 node tools/build-client.mjs` 重建，`client.js` 349,779→350,527 B。
- 验证：已装 `client.js` 含 `autoWriteEnabled`；重装 2.9.2 `applied`。刷新记忆中枢设置页后，三项出现在「通用」组。

## 2.9.1 — 2026-12-19

**极小更新（自动写入缺注入，静默不执行）**：

- 现象：2.9.0 打开 `autoWriteEnabled` 后，turn/end 自检正常跑（`activity.recall` 有记录），但 `activity` 里没有 `auto-write`，`memory/_user`、笔记库、skills 都没新增文件。
- 原因：`packages/recall-check/index.js` 的 `inject` 只有 `['tools','systemPrompt','webServer']`，宿主里 `ctx.get('llm')` 拿到 undefined，`autoWrite` 在取 llm 处提前 return（`ctx.get('agents')` 同理可能为空）。auto-memory 之所以能调模型，是因为它的 inject 里有 `llm`。
- 修法：inject 补 `'llm'` 与 `'agents'`。无行为变化、无设置变化。
- 验证：重装后 `activity` 出现 `auto-write`，并检查三个载体目录有新文件。

## 2.9.0 — 2026-12-19

**一般版本更新（轮末自动写入：记忆 / 笔记 / skill）**：

- 起因（用户要求）：记忆自检要「思考后写入」，不是只发提醒；写入覆盖记忆、笔记、skill 三类载体；触发按用户设置。
- 实现（`packages/recall-check/lib/recall-check-host.js`、`packages/core/lib/hub-settings.js`）：`selfCheck` 的 turn/end 先调 `autoWrite`。设置开关 `autoWriteEnabled`（默认关）打开后，从 `ctx.get('agents')?.get(session.id)` 取当前 agent 的 provider/model，用 `ctx.get('llm').stream` 调一次模型（maxTokens 1500），提示词按 content-routing 规则要求只输出 JSON（memories/notes/skills）；解析后落盘——记忆写 `<memoryDir>/_user/<slug>.md`（frontmatter name/description/type/scope）、笔记写 `<notesDir>/<slug>.md`（title/tags/triggers）、skill 写 `<dshHome>/skills/<name>/SKILL.md`。目标载体 `autoWriteTargets`（默认 memory/notes/skills），每条类上限 `autoWriteMaxItems`（默认 3）。取不到 agent/llm、输出非 JSON、写盘失败都静默跳过，不影响会话；审计记 `auto-write` 活动。
- 设置：hub-settings 新增 3 项（默认关），旧 profile 无覆盖则行为不变。
- 测试：`test/runtime-settings.test.js` 21/21 通过；`recall-cli.test.js` 有 1 条既有失败（本机 zstd 解析环境，与本次改动无关）。
- 已知未做：client 设置面板是否自动渲染新字段未验证，若需 UI 开关另补。

## 2.8.0 — 2026-12-19

**一般版本更新（自检「零候选也做结论复盘」提醒：turn/end 不再静默）**：

- 起因（用户指正「目前的自动记录还是只检测记录专有词」，并选定按最优方案）：候选抽取确实仍只用反引号内技术断言词；v2.6.2 只是把「词面覆盖 ≠ 价值判断」写进提醒/报告，v2.7.0 只是把「有候选时」的提醒送到界面；`selfCheck` 在 `missing.length===0` 或 `fresh.length===0` 时直接 return，一轮只有决策/方法/边界/教训/验证数据时连结论复盘清单都不会发。属于用户明确要求的改动，按 SCORING §3 例外执行。
- 实现（`packages/recall-check/lib/recall-check-host.js`，+82 行）：`selfCheck` 的 turn/end 零候选/无新候选分支先调 `queueConclusionReview`——只要本轮有新的助手正文（`turnTextCursor` 比较上次 turn/end 处理到的条数）且 `recallInjectReminder` 开着，就向前一步注入一条仅结论复盘提醒（`[记忆自检] 本轮词面覆盖检查没有新的未记录技术断言候选。` + 既有 `CONCLUSION_REVIEW_HINT` + 跳过句，213 字/557 B）。有候选时只发候选提醒、不叠加（`lastReminderTextCount` 记下正文条数）；同一批正文不重复；空白轮次、compaction/handoff、子代理、`off` 模式不发；`recallEnabled`/`recallOnTurnEnd`/`recallInjectReminder` 过滤沿用。零候选仍不写报告、不发界面提示；`activity.recall.injected` 反映是否实际注入任一种提醒，仅复盘时带 `reviewOnly:true`。不新增 LLM 调用/设置/依赖，候选抽取算法不变，`client.js` 未改。
- 测试：`test/runtime-settings.test.js` 新增 v2.8.0 两条用例（零候选纯结论→注入复盘提醒且无报告/无界面提示、空白轮次不发、同批正文不重复、compaction 不发、新正文再发；有候选只发候选提醒、下一轮纯结论补发、`recallInjectReminder=false` 不注入）。**自有 134/134**、vendor 30 files/299 tests、补丁锚点全过、lint 0 error。
- **评分（SCORING v1.3）**：W=2（中修，动工前登记）；v2.7.0→v2.8.0 总分 **81.05→81.55（Δ+0.50）**；准确性 9.5→10.0（覆盖零候选静默盲区）、成本 6.0→5.5（每轮有正文多一条 557 B 提醒注入）、其余持平；ROI **0.25 分/点**。G1–G7 全过 → `publishable=true、meaningful=false` → **收尾性提升**（用户明确要求，按 §3 例外发布；停止继续自动启动下一项功能候选）。详见 `REVIEW-20261219-v2.8.0.md`、`scores/v2.8.0.json`。
- 在线：热升级 install_bundle `applied` → `include:memory-hub` false→true 重挂 → status `version=installedVersion=2.8.0, restartRequired=false`、8/8 loaded。

## 2.7.0 — 2026-12-18

**一般版本更新（「结束即可见」自检提示：turn/end 送达修复）**：

- 起因（用户要求，按 SCORING §3 例外）：v2.6.1 起 `turn/end` 自检默认跑，但提醒走 `agent.inject()` → next-step 队列；会话就地结束、没有下一个 step 时，提醒既不进模型上下文也不在界面显示（排查 `RECALL-CHECK-DELIVERY-20261218.md`）。按方案 1「结束即可见的提示」修复。
- 宿主（`packages/recall-check/lib/recall-check-host.js`）：`selfCheck` 在 `turn/end` 且 `fresh.length>0` 时把 `{id, sessionId, createdAt, reason, missing, fresh, tokens[≤8]}` 记入内存 `pendingNotices`（每会话最新 1 条、10 分钟 TTL、最多 50 条）；`compaction`/`handoff` 不记。新增 loopback-only 路由：`GET/POST /api/memory-hub/recall-notice`（GET 列提示；POST 仅 `application/json` 的 `{action:'consume', id}` 幂等消费）与 `GET /api/memory-hub/recall-notice/report?sessionId=…`（sessionId 白名单、读当次报告正文）。不写会话日志、不启动新 step、无新设置/依赖/LLM 调用；`recallInjectReminder` 仍只控制注入，next-step 提醒/去重不变。
- 客户端（`tools/client-hub-tail.js` → 重建 `client.js` 349,779 B）：在既有 2 秒轮询里顺带取 `recall-notice`（不新增定时器）；在会话级 `conversation.input.overlay` 槽位注册 `memory-hub-recall-notice`（order 8、locale `dsh-memory-hub`），用官方 `@deepseek-ai/dsh-client-ui-primitives/client` 的 `Toast`（holdMs 8000、锚定 composer 卡）显示「发现 N 条未记录的技术断言候选，其中 M 条是新候选」+「查看报告」；点开用官方 `Modal` 展示报告正文；展示即 POST consume，同一页面生命周期不重复弹。中英文案各 6 键。
- 测试：`test/runtime-settings.test.js` 新增 v2.7.0 宿主用例（生成/消费/幂等/403 外部地址与跨站/415/400 非法 sessionId/404 不存在/compaction 不提示/新候选再生成、`recallInjectReminder=false` 仍提示但不注入）；`test/client.test.js` 轮询断言改 3 次 fetch 并新增槽位/文案/压缩产物断言。**自有 132/132**、vendor 30 files/299 tests、补丁锚点全过、`memory-lint` 0 error。
- **评分（SCORING v1.3）**：W=2（中修，动工前登记）；v2.6.2→v2.7.0 总分 **80.55→81.05（Δ+0.50）**；准确性 9.5→9.5（不重复加分：只交付到用户眼前，模型 next-step 注入仍等下一 step；未做浏览器 E2E）、成本 6.0→6.0（包 +3,041 B、每 2 秒 +1 次本机 GET，无新增上下文 token）、便利 9.0→9.5，其余持平；ROI **0.25 分/点**。G1–G7 全过 → `publishable=true, meaningful=false` → **收尾性提升**（用户明确要求，按 §3 例外发布；停止继续自动启动下一项功能候选）。详见 `REVIEW-20261218-v2.7.0.md`、`scores/v2.7.0.json`。
- 在线：热升级 install_bundle `applied` → `include:memory-hub` false→true 重挂 → status `version=installedVersion=2.7.0, restartRequired=false`、8/8 loaded、`GET /api/memory-hub/recall-notice` 200。

## 2.6.2 — 2026-12-18

**修订号（自检范围澄清 + 结论复盘提示；修复「没候选=没值得记」的误判）**：

- 起因：v2.6.1 自动自检的候选只抽技术断言词。某 DLsite 会话只报了交付文件名 `RJ01546030_翻译数据.json`，模型据此答「没有值得保留的结论」，漏掉了该会话真正有价值的流程结论、五页验证数据、边界与教训（内容已补记在笔记《DLsite RJ01546030 五页视觉重读与 OCR 对账验证》）。
- 修复：`recall-check` 工具描述、三种时点（每轮结束、压缩后、自动交接前）的提醒文案与 `renderReport`（含零候选报告）统一声明——它只做**技术断言词**（文件名、路径、函数/接口名等）的词面覆盖，不是对整轮结论价值的审计；零候选或候选只是现场文件名，都不等于没有值得记的内容。提醒/报告要求另行回看整轮：有无值得长期保留的决策、方法/流程、边界条件、教训、验证数据或偏好；有则用 `memory_write` / `note_write` 记下。顺手去掉过时的「笔记需同轮登记 note-index」文案（v2.5.0 起索引由 frontmatter triggers 自动生成）。
- 同步：README 设置表「每轮结束也自动检查（默认开）」（修正 v2.6.1 遗留的默认关笔误）并补自检范围说明；抽出 `REPORT_SCOPE_NOTE` / `CONCLUSION_REVIEW_HINT` 常量；无新工具/设置/依赖，无新增 LLM 调用。
- 测试：自有 130/130（runtime-settings 第一用例断言提醒含「不是全面价值判断」「不等于本轮没有值得记的结论」与复盘清单，报告含「## 自检范围」；新增零候选 `renderReport` 用例；不再要求手登记 note-index）、vendor 299/299、补丁锚点全过、`memory-lint` 0 error；`client.js` 与 `auto-memory-host.js` 均未改。
- **评分（SCORING v1.3）**：W=1（动工前登记）；v2.6.1→v2.6.2 总分 **80.05→80.55（Δ+0.50）**，准确性 9.0→9.5、成本 6.5→6.0，其余持平；ROI **0.50 分/点**。G1–G7 全过（publishable=true），Δ总分 0.50 <3.0 且 ROI 0.50 <1.5 → **判定「通过门禁但提升过小/性价比过低，作为收尾性提升记录，停止继续启动下一项功能候选」**（本次属用户明确要求的缺陷修复，按 SCORING §3 例外执行）。详见 `REVIEW-20261218-v2.6.2.md`、`scores/v2.6.2.json`。

## 2.6.1 — 2026-12-18

**修订号（默认值变更：`recallOnTurnEnd` 默认开启，准确性优先）**：

- 用户明确要求「按最优方案执行，将 recallOnTurnEnd 打开设置为默认配置」。内置默认 `recallOnTurnEnd` 由 `false` 改为 `true`：每轮回答结束后（`turn/end`）自动跑一次记忆遗漏自检，有未记录的候选时注入提醒（此时原始对话还在上下文里，补记不易失真）；上下文压缩后与自动交接前自检保留作兜底。仍只提醒、不自动写记忆；仍受 `recallEnabled`、`recallInjectReminder`、`recallDedupe`、会话记忆模式 `off` 与子代理过滤约束；可在设置页「记忆」把 `recallOnTurnEnd` 显式关回 `false`。
- 同步中英文设置标签、`packages/recall-check/lib/recall-check-host.js` 注释/兜底默认（`settingFlag('recallOnTurnEnd', true)`）、README 与 docs/PACKAGES.md 口径；`HUB_SETTING_DEFAULTS_V202` 旧基线不改；根包与 9 个子包版本及相互依赖升 2.6.1。
- 测试：自有 129/129（runtime-settings 默认改为断言开启 + 显式关回后不再提醒 + compaction 仍自检；before-handoff 用例显式关闭每轮来继续验证兜底）、vendor 299/299、check-vendor-patches 全过；`client.js` 重建（346,738 B，含新标签）；`memory-lint` 0 error。
- **评分（SCORING v1.3）**：W=1（小修，动工前登记）；v2.6.0→v2.6.1 总分 **79.55→80.05（Δ+0.50）**，准确性 8.5→9.0、成本 7.0→6.5，其余持平；ROI **0.50 分/点**。G1–G7 全过（publishable=true），Δ总分 0.50 <3.0 且 ROI 0.50 <1.5 → **判定「通过门禁但提升过小/性价比过低，作为收尾性提升记录，停止继续启动下一项功能候选」**（本次属用户明确要求，按 SCORING §3 例外执行）。详见 `REVIEW-20261218-v2.6.1.md`、`scores/v2.6.1.json`。

## 2.6.0 — 2026-12-18

**一般版本更新（`memory_write` 写入查重提示，不阻塞）**：

- `memory_write` 写入成功后对同权限可见范围内的其它记忆做轻量相似度扫描（`nameCoverage` 或 `descriptionSimilarity` 取大值 ≥0.45，排除同名同 scope、disabled、superseded），最多 3 条按分降序放入可选输出 `similar: [{name, scope, score}]`（0.01 精度）；渲染文本追加「可能重复（仅提示，不阻塞）：…；可 memory_read 对照后合并或改名」。写入/索引照常成功，不阻断；复用 `src/matching.ts` 既有实现，无新依赖。
- 新增 `vendor/dsh-auto-memory/tests/write-similar.spec.ts`（相近提示、同名更新不提醒、无关不提醒）；重新构建 vendor lib 与 `packages/auto-memory/lib/auto-memory-host.js`（255,434 B）；`client.js` 未变（确定性构建）；自有 129/129、vendor 299/299、补丁锚点全过。
- 对应 REVIEW-20261218.md 问题 3 的「写入侧查重提示」子项；冲突检测与 `compaction` dry-run 仍未做。
- **评分（SCORING v1.1）**：v2.5.0→v2.6.0 总分 **78.45→79.55（Δ+1.10）**，准确性 8.5→8.5、成本 7.0→7.0、架构 7.5→8.0、便利 8.5→9.0，其余持平；W=2（中修），ROI **0.55 分/点**。G1–G7 全过（publishable=true），但 Δ总分 1.10 <3.0 且 ROI 0.55 <1.5 → **判定「通过门禁但提升过小/性价比过低，作为收尾性提升记录，停止继续改造」**。详见 `REVIEW-20261218-v2.6.0.md`、`scores/v2.6.0.json`。

## 2.5.0 — 2026-12-18

**一般版本更新（统一知识检索 knowledge_search + 自动笔记索引）**：

- **新增 `knowledge_search`**（由 notes 模块注册，整包与独立安装均可用）：一个工具查三类本地知识——持久记忆（`$DSH_HOME/memory/_user` 与项目目录；跳过 `MEMORY.md` 索引、disabled/superseded/过期条目）、笔记、技能文档（`$DSH_HOME/skills/<name>/SKILL.md` 与目录下 `.md/.txt/.mdx` 参考文档）。`packages/core/lib/knowledge.js` 是零依赖纯函数层（导出 `dsh-memory-hub-core/knowledge`）：中文二元组 + 英文/标识符小写词（camelCase/snake_case 拆词）、BM25（k1=1.2、b=0.6；title×3 / triggers×4 / tags×2 / summary×2 / body×1）、精确别名/标题/摘要加权。返回 `kind`（memory/note/skill/skill_reference）、`id`、`title`、`summary`、`snippet`、`score`、`readWith` 与读取定位；渲染文本给出 `memory_read(...)` / `note_read(id)` / `skill(name)` / `read(path)` 提示。支持 `limit`（默认 8，最大 30）与 `kind` 过滤。
- **笔记 frontmatter `triggers` 自动索引**：`parseNote`/`serializeNote` 读写 `triggers`（内联 `[a, b]` 或块列表 `- a`；含逗号/方括号时自动序列化为块列表）。`note_write` 新增可选 `triggers` 参数；`note_read`/`note_list`/`/api/dsh-note?action=list` 返回 triggers；`updateNote` 未传 triggers 时保留原值（append、API save 不丢）；`noteRevision` 纳入 triggers。新增 `GET /api/dsh-note?action=index`：从 frontmatter 自动生成 `{ total, rows:[{id,title,triggers,tags,updated,pinned}], missing:[缺 triggers 的 id] }`，不再需要手维护「场景→标题」表。
- **宿主接线**：整包 `index.js` 把 `memoryDir: runtime.memoryRootDir` 与 `hubRuntime` 传给 notes 模块；`packages/notes/index.js` 透传 `memoryDir`/`skillsDir`（技能目录默认 `resolveDshHome()/skills`）；`note_search` 同时检索 triggers/tags。`defineTool` 与 `withVault` 包装器把工具 `exec` 上下文透传到 `execute(args, exec)`。
- **权限口径与 memory_search 对齐**：`knowledge_search` 只检索与当前会话 `cwd` 对应的项目记忆目录（按目录内 `.auto-memory-project.json` 的 `cwd` 匹配；无 cwd/无会话时不含 project 层），`enableUserScope=false` 时剔除 user 层；disabled/superseded/过期记忆仍跳过。其它项目的 project 记忆不会跨项目泄漏。
- **本机数据迁移（2026-12-18）**：19 篇笔记按原 note-index 表补 frontmatter triggers（每篇 1~5 个场景词，按「、」拆出子词），与原 19 行表一一对应；`note-index` 记忆从约 1717 字的表瘦身为 582 字的自动索引用法指针（索引总字数 1998，0 error 0 warning）；`content-routing-scheme`、`memory-maintenance-protocol` 同步改写；迁移前笔记/记忆备份在 `src-backups/memory-hub-2.5.0-data`。真实数据 10 个场景查询探测：目标笔记/skill/记忆均在首位（「DLsite 字体授权」首位为 skill 主文档、次位为 fonts.md），旧 note-index 表不再因全表措辞而刷屏。
- **体检脚本**：`tools\memory-lint.mjs` 支持 frontmatter `triggers`（内联+块列表）；note-index 记忆无手维护表时，缺 triggers 的笔记判 error；保留旧表校验兼容；修 `--json` 的 `info` 字段（原误输出函数，实际始终缺失）。
- **测试**：自有 129/129（新增 `test/knowledge.test.js` 7 条：分词、BM25/别名排序、过滤与空查询、集成读取/写入/API、块列表 triggers、整包接线、cwd 隔离与 enableUserScope 口径）；vendor 298/298；`check-vendor-patches` 全过。
- **版本/文档**：root 与 9 个子包 2.4.0→2.5.0（子包对 core 依赖同步）；README / notes README / docs/PACKAGES 追加本节；git tag `v2.5.0`；产物 `projects/dsh-upgrade-0.3.0/packages/dsh-memory-hub-*-2.5.0.tgz`。

## 2.4.0 — 2026-12-18

**一般版本更新（注入确定性与热升级自检）**：

- **注入预算超限不再按 query 丢弃记忆**：`vendor/dsh-auto-memory/src/prompt.ts`（重新 tsdown 构建并同步到 `packages/auto-memory/lib/auto-memory-host.js`）。此前索引超过 `maxBytes` 时按当前提问的 `descriptionCoverage` 重排并保留高分行，同一份索引会随提问不同而暴露不同规则、缺哪条只有末尾 truncated 提示。现在改为确定性：标题/小节行与 pinned(📌) 永远排最前，其余严格保持原索引行序（与 query 无关），仍保留 project 60% 两池保底配额与末尾 `index truncated at …` 提示。需要永远常驻的记忆用 pinned。相应更新 `tests/v13.spec.ts`、`evals/regression/index-budget.spec.ts`。
- **`GET /api/memory-hub/status` 增加热升级自检**：新增 `installedVersion`（按当前磁盘上 package.json 实时读）、`restartRequired: installedVersion !== version`；不一致时附带 `reloadHint`（提示用 `set_plugin include:memory-hub` enabled=false→true 或重启 DSH 重挂）。背景：v2.3.0 实测 `install_bundle` 返回 applied 且磁盘已是新版，旧模块仍在服务、status 仍报旧版；此后 status 能直接看出需要重挂。
- **测试**：自有 122/122；vendor 298/298（v13 与 index-budget 两个用例按新确定性语义更新，数量不变）；`check-vendor-patches` 全过。
- **版本/文档**：root 与 9 个子包 2.3.0→2.4.0；README/docs/PACKAGES 同步；git tag `v2.4.0`；发布物 `projects/dsh-upgrade-0.3.0/packages/dsh-memory-hub-*-2.4.0.tgz`。

## 2.3.0 — 2026-12-18

**一般版本更新（备份覆盖扩展）**：用户自建 skill 层（`$DSH_HOME/skills`）纳入数据保险库 core。默认 `backup.full=false` 的快照现在同时包含 memory / notes / instructions / **skills**；`full=true` 时 skills 仍只归 `skills` 数据集，不再重复进 `home-extra`。此前 skill 只在 `full=true` 的 `home-extra` 里被顺带备份，默认配置下不在保险库中。

- **保险库**：`packages/vault/lib/vault-host.js` 在 core datasets 增加 `{ id:'skills', kind:'dir', root: join(dshHome,'skills') }`；`coveredTop` 加 `skills` 防 full 重复；`skillsDir` 加入 `status()` 与返回对象并递归 `watch`（读写 skill 触发 change 快照）；自动恢复在 skills 目录缺失/为空时随 core 恢复，已有的不覆盖；手动恢复默认 core 范围现为 memory/notes/instructions/skills，`scope='all'` 不变。
- **测试**：`test/vault.test.js` 新增「v2.3.0：用户 skill 层纳入 core 快照（full=false 也备份；full=true 时 home-extra 不重复）」；自动恢复、full=true 全覆盖、默认 `backup.full=false` core 三个用例补充 skills 断言。自有 `node --test "test/*.test.js"` **122/122**；vendor 298/298；`check-vendor-patches` 全过。
- **文档**：README 数据保险库（core 定义、触发、自动恢复、测试基线、版本说明）、`docs/PACKAGES.md` 追加 v2.3.0 节；根 `package.json` 与 9 个子包版本升到 2.3.0（子包对 core 依赖同步）；git tag `v2.3.0`。
- **发布物**：`projects/dsh-upgrade-0.3.0/packages/dsh-memory-hub-*-2.3.0.tgz`（10 个）。

## 2.2.1 — 2026-12-18

**极小更新（默认值调整）**：把此前实际在用的备份保留窗口定为内置默认——`backupHourlyHours` 24 → 6、`backupDailyDays` 7 → 3（`backupIntervalMinutes` 仍为 30；其余 28 个字段默认值不变）。已有的显式覆盖值继续优先，无需迁移。

- **内置默认**：`packages/core/lib/hub-settings.js` 的 `HUB_SETTING_FIELDS.backupHourlyHours.default = 6`、`backupDailyDays.default = 3`；`HUB_SETTING_DEFAULTS_V202`（v2.1.0 迁移用的 v2.0.2 旧基线快照）保持 24/7 不变。`packages/vault/lib/vault-host.js` 的 `snapshotsToPrune` 缺省时间窗同步为 6h/3d。
- **热升级默认值刷新**：`packages/core/lib/runtime.js` 在运行时条目上记录创建时的 `staticDefaultsFingerprint`；`acquireHubRuntime` 发现旧条目没有指纹或指纹与当前 `hubSettingsDefaults()` 不一致时，用当前模块的 `createHubSettings` 重建句柄（磁盘覆盖值保留、contributor 默认值重配），标记 `rebuiltForDefaults = true`。否则同一进程从 2.2.0 热升级到 2.2.1 时，旧句柄闭包里的 `staticDefaults` 仍是 24/7，GET/UI 的 defaults 不会变。指纹一致时仍复用同一句柄。
- **本机状态**：升级后清空了之前的 3 个覆盖（`backupIntervalMinutes:30, backupHourlyHours:6, backupDailyDays:3`，现已是默认值）→ 磁盘 `hub-settings.json` 为 `{}`、30 项来源全为 `default`、生效值仍为 30/6/3。CHANGELOG 2.2.0 中「本机当前只有 1 个覆盖、backupHourlyHours 用默认 24」的当时状态已被取代。
- **测试**：自有 `node --test "test/*.test.js"` **121/121**（runtime-settings 备份窗口断言改为 30/6/3；settings-unification 新增 v2.2.1 热升级默认基线刷新用例）；vendor `npx vitest run` **298/298**；`check-vendor-patches` 全过。
- **发布**：`package.json` 与 9 个子包版本升到 2.2.1（子包对 core 的依赖同步 2.2.1）；git tag `v2.2.1`；发布物为 `projects/dsh-upgrade-0.3.0/packages/dsh-memory-hub-*-2.2.1.tgz`。

## 2.2.0 — 2026-12-18

**一般版本更新（收尾优化）**：把 v2.1.0 遗留的测试、加载开销与旧 profile 残留收干净；不改运行时设置语义，已有数据无需二次迁移。

- **运行层按需加载（真实减负）**：根 `index.js` 去掉 8 个子包与 vault 的静态导入，改为 `apply` 内按 `modules.*` 只对启用的模块调用 `import()`，并并行加载；关闭的模块连实现代码都不进入内存（此前只是不调用其 `apply`，静态 import 仍会整包加载）。`apply` 改为 async（Cordis Fiber 原生等待返回的 Promise；设置/状态路由在任何 await 之前同步注册，秒开可读）。`GET /api/memory-hub/status` 新增 `moduleLoading: 'dynamic-per-enabled'` 与每个模块的 `loadMs`（关闭模块 `loadMs: 0`）。保险库的 `resolveUserDataDir` 也随 vault 模块一起延后加载。
- **前端体积压缩 −34.6%**：`tools/build-client.mjs` 在生成 client.js 后用 vendor 已安装的 rolldown 做生产压缩（IIFE，保留 `window.__ModuleLoader__.load` 外壳与所有字符串/文案），529,793 B → 346,687 B。可读源码仍在 `tools/client-hub-tail.js` 与 `vendor/*/src`；`client.test.js` 的源码结构断言改读可读构建输入，行为断言改为执行真实压缩产物并加 <400KB 体积守门。
- **vendor 上游测试修绿（298/298，29 个文件全过）**：
  - 新增 `vendor/dsh-auto-memory/vitest.config.ts` 与 `tests/setup-hub-settings.ts`：每个测试用例挂一份真实 `createHubSettings` 句柄（唯一 schema），替代旧 settings.json 假设；`src/hub-settings.ts` 空类型桩换成从 `packages/core/lib/hub-settings.js` 重导出的真实 schema（仅测试/类型期；生产仍 external 到 `dsh-memory-hub-core/hub-settings`）。
  - 重写已失效的 `tests/settings.spec.ts`（旧 `src/settings.ts` 在 0.4.7 已删）为当前 hub-settings 契约测试：Config 默认值来自共享 schema（autoSummarize 默认 false）、update 只写 patch、null 恢复默认、越界/类型错/未知字段整体拒绝、memorySettingsOverrides 只暴露 auto-memory 字段。
  - 修正测试自身对旧签名的调用（`registerMemoryApi` 多传的 settings 兼容参数、worktree 的 `worktrees` 位置）与本地化后过时的英文报错断言（日期/锁定/项目/scope/disabled 等改为当前中文消息或稳定关键词）。
  - **顺带修掉两个真实代码问题**：① vendor `src/index.ts` 之前仍是 default export + 未导出的 `name`/`inject`，违反「只做命名导出」约定并使 `ctx.plugin` 丢失 inject；现改为 `export const name/inject` 并移除 default export（`packages/auto-memory/index.js` 改命名导入）；② 新工具 `memory_consolidate` 注册时未加会话记忆模式门控，`off` 模式仍下发工具并报「未开启」；现在与其它 `memory_*` 一致用 `when: ({ agent }) => sessionMode(agent.session) !== 'off'`。
- **本机 profile 清理（一次性、先备份）**：把 `F:\dsh-home\profiles\desktop\cordis.patch.yml` 的 memory-hub 块中已废弃的 `handoff: {thresholdRatio: 0.3, thresholdTokens: 0}` 删除（备份：`F:\deepseek-work\src-backups\memory-hub-v2.1.0-pre\live\cordis.patch.before-v2.2.0-cleanup.yml`）。profile 现在只剩路径锚点 `notes.rootDir`、`backup.dir` 等；现已无任何旧调项留在 profile。迁移时按旧语义「保留当时实际生效值」，旧 profile 的 0.3 仅作为迁移前默认基线参与判断。
- **本机 hub-settings 当前状态（重要，未擅自回滚）**：本轮工作期间（14:46:02–14:46:38，早于 15:02 的 profile 清理；非本轮测试/脚本写入）`hub-settings.json` 被外部/界面侧操作改动，vault 快照记录了状态序列：14:46:02 只剩 `backupHourlyHours:6, backupDailyDays:3`（handoffThresholdRatio 覆盖已被移除），14:46:17 只剩 `backupDailyDays:3`，14:46:20 又出现 `backupDailyDays:3, backupHourlyHours:6`，14:46:38 最终为 `{backupDailyDays:3}`。当前因此只有 1 个覆盖（profile 0 / 内置 29），`handoffThresholdRatio` 回默认 0.5（交接比例实际值不变）、`backupHourlyHours` 回默认 24（原 6，若需恢复请在设置页重设）。该变化与 profile 清理无因果关系；若想恢复 6/0.5 覆盖请在「记忆→设置 / 交接」里改回，届时仍只写改动字段。
- **未做（有意保留，非遗漏）**：`client.js` 仍是单包立即加载（DSH 单包只能声明一个 `dsh.client`；本轮以运行时按需加载 + 前端压缩替代按 tab 拆包，若将来必须拆可在包内用 `require.async` chunk）；`modules.*` 默认仍全开（收窄默认范围会让现有用户升级后静默丢失笔记/交接/保险库等模块，破坏向后兼容；需要精简的用户可显式关闭）；真实模型的手动整理/真实交接阈值端到端消耗性验证未在本轮执行（仍由 fake LLM 单测覆盖主要分支）。
- **验证**：自有 `node --test "test/*.test.js"` **120/120**（新增按需加载/无静态子包导入/`loadMs` 断言）；vendor `npx vitest run` **298/298**；`check-vendor-patches` 全过（client 源码锚点改指 `tools/client-hub-tail.js`，`client.js` 只校验 `__ModuleLoader__` 外壳）；`build-client.mjs` 可重复构建（压缩产物稳定）。

## 2.1.0 — 2026-12-18

**一般版本更新**：按架构复盘（工作区 `logs/arch-review-20261218/ARCH-REVIEW-v2.md`）实施 P0-1 / P0-2 / P0-3，并补只读运行状态诊断。核心不重写；数据格式有一次性自动迁移（先备份）。

- **P0-1 设置只存改动，单源语义恢复**：
  - 后端 `GET /api/memory-hub/settings` 新增 `overrides` / `defaults` / `sources`（每项 `override` / `profile` / `default`）并继续返回 `fields`；`POST { patch }` 只写 patch 里出现的 key（后端语义未变，改的是前端与迁移）。
  - 前端 `HubPrefsPanel` 改为保留载入基线，保存时只提交本面板中与基线不同的字段；每个字段显示来源徽标，「已覆盖」字段可单独「恢复默认」（立即只对该 key 发 `null`，保留本面板其他未保存改动）；「恢复默认」组按钮只重置本组中当前有覆盖的 key；无改动不提交。
  - 修复本机 `hub-settings.json` 26/26 全量覆盖：新迁移把等于旧默认基线的项视为整表保存冻结残留而删除，真正自定义的 `backupHourlyHours: 6`、`backupDailyDays: 3` 保留为覆盖；`autoSummarize` 旧 true 不迁移（见 P0-2）。原文件备份为 `hub-settings.json.pre-2.1.0.bak`，迁移报告 `hub-settings.migrations.json`，固定迁移 id 防重跑。
- **P0-2 交接时点不再三路并发写记忆，整理改为显式手动**：
  - 撤出 auto-memory 的 `onBeforeHandoff` / `before-handoff` 自动整理调用：交接时点只保留 `recall-check` 的可观测自检提醒（提醒模型自己用 `memory_write` / `note_write` 补记）+ `[自动交接]` 提醒，不再额外发一次后台 LLM（`handoff.beforeHandoffExtraLlmCalls` 固定 0）。
  - `autoSummarize` 语义改为「允许手动整理记忆」，**默认 false**；新增工具 `memory_consolidate`：仅在用户明确要求时调用，开关未开直接拒绝且不花 token；一次整理仍受 `autoSummarizeMaxMemories` / `autoSummarizeMaxTokens`、记忆模式 `off`、子代理过滤约束；审计记录新增 `trigger: manual`（旧 `agent/disposed` 兜底保留但同样受开关约束，capture 取走不重复）。
  - README / UI 文案同步说明「手动整理」；真机不再有交接前的第二次生成。
- **P0-3 运行时配置源统一进 `hub-settings.json`**：
  - 新增交接字段 `handoffEnabled`（默认 `true`）、`handoffThresholdRatio`（默认 `0.5`，0.01–1）、`handoffThresholdTokens`（默认 `0`）、`handoffCooldownMs`（默认 `600000`）；schema 现为 30 项。`auto-handoff` 实时从共享设置读值，不再读写 `handoff.json`；`/api/memory-hub/handoff` 保留旧字段名的 config API 做映射并返回 `sources` / `overrides`。
  - root `Config` 只保留锚点与 `modules.*` 等（路径、`backup.dir/userDataDir/full`、`modules`）；旧运行时可调项仍以可选无默认字段接收，**仅用于首次启动迁移**：与内置默认不同的显式值迁成 hub 覆盖；旧 `handoff.json` 中实际生效且不等于旧默认基线的值迁入 `handoff*`（先备份 `.pre-2.1.0.bak`，再改名 `.migrated`）；本机 `handoffThresholdRatio: 0.5` 因此成为显式可见覆盖，旧 profile `0.3` 不再被静默吞掉而是显式呈现。
  - 独立子包的旧可调 Config 字段改为可选兼容输入，未给出时跟随内置默认；不再把 profile 默认混入整包面板。
  - 「交接」标签的设置区改用同一 `HubPrefsPanel`（`PREF_GROUPS.handoff`），与统一设置共享来源/逐字段恢复。
- **热升级保护（真机升级发现并修复）**：`plugin_manager` 在同一 DSH 进程内替换整包后，进程级 `runtime` 注册表里仍可能留着 v2.0.2 的旧版 hub-settings 句柄（没有 `snapshot/sources/reload`、默认值仍是旧的 26 项）。新 `acquireHubRuntime` 检测旧句柄并用新 core 重建句柄（保留磁盘覆盖值、清掉旧 contributor 默认值、标记 `upgradedLegacyHandle`）。没有这层保护时真机 `/api/memory-hub/settings` 与 `/status` 返回 500、`autoSummarize` 回读为旧默认 true；修复后热升级无需重启进程，HTTP 与 UI 实测通过。回归测试见 `test/settings-unification.test.js`。
- **只读状态诊断（P1 起步）**：新增 `GET /api/memory-hub/status`：插件版本、8 个模块 `{enabled, loaded, error?}`、设置来源统计、迁移记录摘要、最近交接/自检活动、整理模式/开关/最近一次审计；不写盘、不发起 LLM。设置页底部新增「运行状态（诊断）」卡片（可刷新）。`runtime.activity` 记录交接/自检最近一次活动。
- **真机验证**：升级安装 `applied` 后，用短时 `dsh-auth` cookie 只读验证 `GET /api/memory-hub/settings` 200（fields/values 30、overrides 3 项、sources override 3 / default 27、`autoSummarize=false`、`handoffThresholdRatio=0.5` 为显式覆盖）；`GET /api/memory-hub/status` 200，8/8 模块 `loaded`，`settings.total=30`，`maintenance.mode=manual-only`，无活动记录时 `activity={}`；`GET /api/auto-memory/config.get` 8 个共享字段与 settings 一致（sources 全 default）；`GET /api/memory-hub/handoff` config 为统一值且 `sources.thresholdRatio=override`；vault（10 份快照）与 sessions 保持 200。做了一次可回滚的写验证：`POST /api/memory-hub/settings {patch:{sessionListLimit:9}}` → 200、磁盘只新增 `sessionListLimit`（原有 3 个覆盖不变）、`sources.sessionListLimit=override`；`patch:{sessionListLimit:null}` → 200、恢复默认 8、磁盘回到 3 个覆盖（JSON key 顺序按 schema 规范化，值不变）。无头 Chrome UI 冒烟：登录后打开记忆中枢 → 设置页实际渲染「运行状态（诊断）」卡片（版本 2.1.0、8/8 已挂载、覆盖 3/profile 0/内置 27）、来源徽标「内置默认」「已覆盖」与「恢复默认」按钮；交接页实际渲染 4 个交接字段与来源徽标（thresholdRatio 显示已覆盖 + 恢复默认）、当前/历史交接单；控制台 0 错误。截图与摘要见工作区 `logs/upgrade-fix-20261217/ui-v2.1.0/`。
- **测试**：自有 `node --test "test/*.test.js"` **119/119**（新增 `test/settings-unification.test.js`，含热升级旧句柄回归；改写自动交接/运行时设置中受影响的断言为 v2.1.0 语义）；`check-vendor-patches` 全过；本次改动相关的 vendor `consolidate.spec.ts` / `audit.spec.ts` 通过；vendor 上游 vitest 整体 258/280，另有 22 条失败集中在依赖旧设置桩/已拆出模块的用例（见开发日志）。
- **不做 / 暂缓**：不改变核心存储；不推倒重写；不默认关闭模块；前端拆包/按需懒加载留待后续版本（本轮先把设置与触发的正确性做扎实）。

## 2.0.2 — 2026-12-18

**极小更新**：继续排查「看起来有、实际触发不了 / 说明不一致」的问题，修复两处。

- **自动整理 `autoSummarize` 的触发盲区**：上游实现只在宿主销毁 agent 时（`agent/disposed`）才调用 LLM 整理。长驻桌面进程里 agent 几乎不会被销毁——本机 `memory/audit.jsonl`（2026-12-17→12-18，10 个会话）69 条全是记忆注入审计、**0 条 consolidation**，而 `autoSummarize` 当时为 true；历次只在退出时触发又全部 aborted，这个设置长期实际上不会正常产出。**修法**：`before-handoff` 运行时事件（v2.0.1 已用于 recall-check）现在也通知 auto-memory——自动交接到阈值时，在旧会话归档前、agent 仍存活且 provider/model 可用时主动调一次上游固化（`runForAgent`，`consolidateNow`）；写入仍走上游原有 `store.write` 与 `autoSummarize` / 记忆模式 `off` / subagent 过滤 / `autoSummarizeMaxMemories` 约束；`agent/disposed` 原挂点保留兜底，capture 取出后不会重复固化；手动 `handoff_now` 不经过阈值路径，未接该钩子（仍保留原兜底）。独立安装 `dsh-memory-hub-auto-memory` 与 `dsh-memory-hub-auto-handoff` 时需配置相同记忆根（都留空则同默认根）才能联动。
- **英文界面遗漏（2.0.1 引入）**：2.0.1 只改了中文 `prefsRecallEnabled` / `aboutLocalBody`，英文仍写「runs on context compaction」。已同步为 `context compaction or before automatic handoff`，重建 `client.js` 519,121 B（旧 519,077 B）；`packages/auto-memory/lib/auto-memory-host.js` 253,349 B（新增 before-handoff 固化钩子，旧 252,899 B）。
- **本轮审计的其他项（均正常，无改动）**：26 个 hub-settings 字段逐一核对均有实际消费方；会话全文检索 `GET /api/memory-hub/sessions?q=…` 返回 200 并按词过滤（无意义词只命中写出该词的本次会话）；`GET /api/memory-hub/sessions/cleanup?days=7` 200 ok；`vault` 200 ok、10 份快照；`settings` / `handoff` / `auto-memory config.get` 200 且 8 个共享字段一致；`recallEnabled`/`recallOnTurnEnd`/`autoSummarize` 等触发点除下列两处外未发现新的确定性盲区。
- **测试**：`test/runtime-settings.test.js` 新增 1 条 v2.0.2 用例——fake LLM 下只靠 `before-handoff`（不发 `agent/disposed`）即可完成一次 `autoSummarize` 调用（provider/model/sessionId 正确）、审计 `outcome=completed` 且 `written>=1`，同一次交接只跑一次；`test/stubs/dsh-llm` 的 `BlockAssembler` 补齐 `blocks()` 与 `finish` 以支持该测试。自有 `test/*.test.js` **114/114**；含 vendor 全量 `node --test` **160/160**；`check-vendor-patches` 全过（新增 vendor consolidate/index 与 host 锚点）；重建幂等。

## 2.0.1 — 2026-12-18

**极小更新**：修复「自动交接在压缩之前就切走旧会话，导致 recall-check 的压缩时点自检没有触发机会」的问题。

- **问题**：`auto-handoff` 在 `turn/end`、上下文压力达到阈值（内置默认 0.5；本机有效阈值 0.5，由 `memory/handoff.json` 覆盖 profile 里的 0.3）时就提醒模型写交接单并调用 `handoff_now` 切到新会话，旧会话归档后不会再走到 `compaction/summary`。而 `recallOnTurnEnd` 默认是 `false`，所以此前实际可用的自动自检时点基本不存在，只剩手动 `recall_check` 与工作区收尾自检。
- **修法**：`dsh-memory-hub-core/runtime` 新增同记忆根运行时事件 `onHubRuntimeEvent` / `emitHubRuntimeEvent` / `hubRuntimeOfSettings`。`auto-handoff` 在达到交接阈值、发出「[自动交接]」提醒**之前**触发 `before-handoff`；`recall-check` 注册该钩子，在即将交接时做一次与压缩同级的全量扫描并注入「上下文即将自动交接（旧会话将归档、新会话只带交接单）……请先用 memory_write / note_write 把值得长期保留的结论写下来，再完成交接」提醒（`reason: 'handoff'`，参与同一去重与采纳率埋点）。`[自动交接]` 提醒文案同步要求：若本轮出现 `[记忆自检]` 提醒，先用 `memory_write` / `note_write` 补记真正值得保留的结论，再写交接单并调用 `handoff_now`。自检提醒通过微任务先于交接提醒入队。
- **边界不变**：仍受 `recallEnabled` 总开关、会话记忆模式 `off`、`recallDedupe`、`recallInjectReminder`、冷却时间约束；`recallOnTurnEnd` 默认仍为 `false`（普通轮次不会每轮扫）；关闭自动交接后 `before-handoff` 不触发，压缩时点的自检照旧；`handoff_now` 手动调用与每轮自检逻辑未改。
- **文案与界面**：`recallEnabled` 的设置说明改为「上下文压缩或自动交接前自动检查」；`tools/client-hub-tail.js` 同步并重建 `client.js`（519,077 B，旧 519,035 B）。
- **测试**：`test/runtime-settings.test.js` 新增 1 条 v2.0.1 用例（压力未到阈值时不触发；到阈值后先注入自检提醒、再队列 `[自动交接]` 提醒；冷却期不重复；关闭交接后不再触发）。自有 `node --test "test/*.test.js"` **113/113**；含 vendor 全量 `node --test` **159/159**；`check-vendor-patches` 全过；重建幂等。

## 2.0.0 — 2026-12-18

**重大版本更新（按 n.n.n 规则：第一位 1→2，低位归零）**：宿主侧 8 个常驻子系统从一个 `index.js` + `lib/` 大包里拆出来，变成 8 个各自独立的 npm 包，共享 `dsh-memory-hub-core`；整包 `dsh-memory-hub-local` 保留为「一键装全套 + 统一界面 + 旧配置兼容门面」。

- **10 个包（全部 2.0.0，发布目录 `projects/dsh-upgrade-0.3.0/packages/`，另有 1.0.0 存档）**：共享库 `dsh-memory-hub-core`；8 个子包 `dsh-memory-hub-auto-memory`、`-notes`、`-recall-check`、`-auto-handoff`、`-session-history`、`-session-cleanup`、`-instructions`、`-vault`；整包 `dsh-memory-hub-local` 依赖全部 9 个。设计见 `docs/PACKAGES.md`。
- **子包是真插件包**：各有 `package.json`（`type: module`、`exports` 含 `.`/`./locale/*.json`/`./icon`/`./package.json`、`files`、`dependencies: dsh-memory-hub-core`、`bundleDependencies`）、`dsh.bundle.patch` 指向的 `cordis.patch.yml`（独立安装时插入自己的行 `id: memory-hub-<模块>`、`name: <包名>`）、中英 `locale/*.json` 的 `meta.title/description`、`icon.svg`、`README.md`。`index.js` 只做命名导出（`name`/`inject`/`Config`/`apply`），不 default export。
- **独立安装可运行**：没有整包挂载时，子包用 `dsh-memory-hub-core/runtime` 的 `acquireHubRuntime()` 取得（或创建）共享运行时；`ctx` 为 fake 的契约测试逐个验证 8 个子包各自注册工具/路由。独立子包只含宿主能力，不含整包面板与 `/api/memory-hub/settings`；**不要与整包同时安装同一子模块**（会重复挂载）。
- **共享运行时（`packages/core/lib/runtime.js`）**：按规范化记忆根缓存在 `globalThis[Symbol.for('dsh-memory-hub.runtime.v2')]` 的 Map；同一进程所有子包拿到同一个 hub-settings 句柄。`createHubSettings` 新增 `configure(defaults)`：整包重载时按新 profile 配置整体替换默认基线并重读覆盖层，但保持句柄引用不变，其他模块闭包里的 `values()` 立即一致；独立子包只按 contributor（包名）累加/更新自己那份默认值，不抹掉别的子包字段。`resolveMemoryRoot`/`resolveNotesRoot`/`readOwnVersion` 等路径与版本读取从旧 `index.js` 抽进 core，行为不变。
- **整包兼容**：根 `index.js` 仍是 `id: memory-hub` / `name: dsh-memory-hub-local` 的行，`Config` 字段与 1.0.0 完全相同（旧 profile 的 `notes.rootDir`、`backup.*`、`handoff.*`、`recall.*` 覆盖继续生效）；`modules.*` 8 个开关继续控制 8 个子包是否挂载（关闭的模块不加载实现、不注册工具/路由/监听；设置路由始终保留）；设置读写路由仍只在整包注册。`client.js` 不拆，仍是整包唯一的 `dsh.client` 与单一「记忆中枢」面板。
- **构建**：`tools/build-client.mjs` 现在把 vendor 的 host 产物同步到 `packages/auto-memory/lib/auto-memory-host.js`（252,899 B），并把 `"./hub-settings.js"`、`"./recall-usage.js"` 两条 import 改写成 `"dsh-memory-hub-core/hub-settings"`、`"dsh-memory-hub-core/recall-usage"`；`client.js` 仍为 519,035 B、内容不变、重建幂等。`tools/check-vendor-patches.mjs` 锚点更新到新路径并新增 core/runtime、core/hub-settings 锚点，全过；`PATCHES.md`、`vendor/UPSTREAM.md`、`THIRD-PARTY-NOTICES.md` 路径同步。
- **打包（`tools/pack-packages.mjs`）**：产出 core + 8 子包 + 整包共 10 个 tgz；每个子包 tgz 自带 `node_modules/dsh-memory-hub-core`，整包 tgz 自带 core + 8 子包（靠 `bundleDependencies`，已用 pnpm 11.28.5 实测安装不向 registry 拉内部包）。整包装法不变：一条 `plugin_manager install_bundle` 指向 `dsh-memory-hub-local-2.0.0.tgz`。
- **测试**：新增 `test/packages.test.js` 5 条（包清单/版本/导出/清单文件/locale/icon、只做命名导出、8 个子包独立 `apply`、共享句柄与 `configure`、整包 `modules.*` 仍生效）。自有 `node --test "test/*.test.js"` **112/112**；含 vendor 全量 `node --test` **154/154**；`check-vendor-patches` 全过。测试依赖可复现：`test/stubs` 4 个 DSH 依赖替身入库并由根 `devDependencies` 用 `file:` 引用，`.npmrc` 设 `legacy-peer-deps=true`；干净副本 `npm install` 后 112/112。
- **本机实测**：`plugin_manager install_bundle`（2.0.0 tgz）→ `applied`；profile 依赖变为 `file:F:/deepseek-work/projects/dsh-upgrade-0.3.0/packages/dsh-memory-hub-local-2.0.0.tgz`，安装目录 `node_modules` 内含 core + 8 子包。在线只读探测：`GET /api/memory-hub/settings` 200 ok、fields=26、values=26（`autoSummarize=true`、`recallEnabled=true`、`recallOnTurnEnd=false`、`backupHourlyHours=6`、`backupDailyDays=3` 等原值保留）；`GET /api/auto-memory/config.get` 8 个共享字段与 settings 比对 mismatches=none；`GET /api/memory-hub/vault` 200 ok（10 份快照、`F:\dsh-memory-hub-backup`）；`sessions`、`instructions` 路由 200 ok。未发送任何写请求。
- **边界**：不发布到 npmjs registry（仓库 `private`，分发走 GitHub + tgz）；界面不随宿主拆包；独立子包没有统一面板/设置路由。

## 1.0.0 — 2026-12-18

**重大版本更新（按 n.n.n 规则：第一位 0→1，低位归零）**：插件改为从 vendored 上游源码树用真 bundler（tsdown / rolldown）构建 host 与 client，不再依赖对旧 bundle 的自切分。

- **上游源码树 vendored**：`vendor/dsh-auto-memory`（AskTheWay/dsh-auto-memory 1.13.0 的 TS/TSX 源码，克隆 commit `57ac233`）、`vendor/dsh-note`（SivanCola/dsh-note 0.2.0 原始 JS，commit `b147a1e`）；许可证 MIT 保留。自有补丁直接落在源码里：auto-memory host 的 hub-settings 接入、快照历史、`memory_read` snapshots、中文文案、`recordRecallWrite` 埋点；auto-memory client 的 renderHubPrefs / memoryFace / tabs / 旧术语清理；dsh-note client 的 12 处统一外壳改动。详见 `vendor/UPSTREAM.md` 与 `PATCHES.md`。
- **真 bundler 重建**：`node tools/build-client.mjs` 先执行 `vendor/dsh-auto-memory` 的 `npm run build`（tsdown 0.22.14 / rolldown 1.2.19）产出 `lib/index.js`（252,869 B）与 `lib/client.js`（215,054 B）；再从两份上游 client 的工厂体 + `tools/client-hub-tail.js` 组装根 `client.js`（519,035 B；旧自切分产物 527,357 B）。`lib/auto-memory-host.js` 是 vendor `lib/index.js` 的构建产物副本（254,066 B → 252,869 B，不再含人工补丁 NUL 注释）。构建幂等；`tools/check-vendor-patches.mjs` 现在同时检查 vendor 源码与构建产物锚点。
- **recall 采纳率埋点**：新增 `lib/recall-usage.js`（`$DSH_HOME/storages/dsh-recall-check/usage.jsonl`；记录 reminder 的 8 个注入 token 与后续 `memory_write`/`note_write` 文本；24 小时窗口内 `isCovered` 命中即算采纳）；`recall-check-host.js` / `auto-memory-host.js` / `note-host.js` 接入，写失败不影响业务；新增 `tools/session-recall-usage.mjs [--json] [--hours N]` 汇总；新增 5 条测试 + runtime-settings 集成断言。
- **验证补全**：Worker 自动快照在线观测（写入/删除临时笔记各触发一份 `change` 快照，pluginVersion=0.5.0、complete=true、约 3 秒内出现、lastError=null；临时文件已删）；无头 Chrome UI 点验（记忆中枢 → 设置显示 2 个新 recall 标签；恢复按钮首次点击变为二次确认文案、未点第二次；截图存 `logs/upgrade-fix-20261217/ui-0.6.0/`）；注入层评估（60 条审计，最近 8016/16384 B，60 条全部 `truncated` 为空 → 暂不改为索引式注入，阈值判据见 `logs/arch-review-20261218/injection-evaluation-20261218.md`）。auto-handoff 9 份历史归档 → 保留。
- **测试**：自有 `node --test "test/*.test.js"` **107/107**；含 vendor 上游测试的 `node --test` **149/149**。

## 0.5.0 — 2026-12-18

**版本号规则调整（自本版生效）**：`n.n.n`＝主版本.次版本.修订号——第一位是重大版本更新（插件非常大的变化），第二位是一般版本更新，第三位是极小更新（改值、文案、小修复）。本版含行为改进，按新规为「一般版本更新」：0.4.7 → 0.5.0。完整定义见随包发布的 `VERSIONING.md`；更早的标签不追溯改写。

- **每轮自动自检默认关闭**：`recallEnabled` 仍为自动自检总开关（默认开，上下文压缩时自动检查）；新增 `recallOnTurnEnd`（默认 false）控制每轮 `turn/end` 是否也自动自检，设置页与中英文标签同步（设置共 26 个字段）。评估 5 份历史自检报告：125 个候选、强断言未覆盖 14 个，逐条看都是路径/文件名/一次性标识符等现场值，每轮全量重扫的噪声大于收益；手动 `recall_check` 工具与压缩时点自检不受影响。
- **收尾工具与插件共用唯一判定**：工作区 `tools/session-recall-check.js` 改为薄包装，转发到工程 `tools/session-recall-check-cli.js`；候选提取、强弱判定、覆盖比较只 import `lib/extract.js`（唯一实现），删除 CLI 里重复的 STRONG_CUES/TOKEN_PATTERNS/extractCandidates/isCovered 等副本；notes 默认 `<cwd>/notes`（不再写死本机路径）。新增 4 条测试覆盖判定去重、zstd 多帧读取、语料默认路径与端到端退出码。
- **`/api/auto-memory/config.get` 的 `sources` 语义修正**：非覆盖字段由误导性的 `"profile"` 改为 `"default"`（未覆盖＝默认基线，可能来自 profile 或内置默认）；`override` 不变。
- **子模块开关（启动时）**：Config 新增 `modules.{autoMemory,notes,recallCheck,autoHandoff,sessionHistory,sessionCleanup,instructions,vault}`，默认全 true；设为 false 的模块不注册工具、路由或监听（设置路由保留），改后重载插件生效。这是同包内开关，不是独立拆包。
- **上游内嵌 client 旧术语清理**：client.js 里「注入预算」「自动固化」等 15 处中英文旧文案改为当前用词（每轮自动带入记忆的大小上限 / 自动整理并保存记忆），并用 `tools/build-client.mjs` 重建 client.js 验证幂等；README 的旧描述同步。
- 测试 **102/102 通过**；`VERSIONING.md` 新增并加入 package files。

## 0.4.7 — 2026-12-18

- 设置单一来源继续收口：`auto-memory-host.js` 删除重复的 `SETTABLE_FIELDS` 白名单与范围校验，字段名统一取 `hub-settings.js` 的 `AUTO_MEMORY_SETTING_KEYS`（8 个共享字段）；`Config` 默认值、`memoryLimits()` 的兜底也改从 `HUB_SETTING_FIELDS` 取。
- 删除旧 `memory/settings.json` 的运行时回退：`readOverrides` / `loadSettings` / `applySettings` 及 `profileDefaults` / `live` / `config` 三份拷贝、`onChange` 补丁全部移除；`hubSettings` 句柄成为必需依赖，缺失时 auto-memory 拒绝挂载。`live` 字段改为每次读取 `hubSettings.values()` 的 getter，保存后立即生效。旧文件的一次性迁移（改名 `.migrated`）保留在 `createHubSettings`；迁移字段补齐 `enableUserScope` 与 `autoSummarizeMaxTokens`（0.3.24 曾允许写入旧 settings.json 却未迁移）。
- `config.set` 改由 `hubSettings.update` 统一校验、加锁、落盘：非法值整体拒绝 400（不再静默丢弃单个非法字段），`null` 恢复默认，未知字段仍 400。
- 测试 94/94 通过：新增共享字段名单一致性、缺句柄拒绝挂载、8 字段 `config.get` 与 `hub-settings` 全量一致、旧 settings.json 不再被读取、`config.set` 校验等 5 条，迁移用例补两字段。`tools/check-vendor-patches.mjs` 锚点同步更新。

## 0.4.6 — 2026-12-18

- 自动快照异步化（Worker 线程）：计时器、文件变化触发的快照改为在 `lib/vault-snapshot-worker.js` 中执行（同步读文件+SHA-256 不再占用主线程）；同一时间只跑一个 worker，期间的新触发合并为排队原因，结束后补跑一次。启动/退出/HTTP 手动快照仍走同步路径（用户主动触发，可接受）。
- `validateVaultDir` 增加 realpath 比对：保险库目录/记忆库等存在时按真实路径判断包含关系，阻止经 junction/符号链接绕过「保险库不得位于数据目录内」。
- 测试 89/89 通过（vault 27 条）；新增 worker 文件随包发布。



- 保险库恢复分级：手动 `restore` 默认只恢复 core（memory/notes/instructions），跳过 sessions/storages/attachments/profiles/home-extra/desktop-userdata；要恢复系统态须显式 `scope: 'all'`。返回结果新增 `scope`（core/all/auto）。界面「恢复记忆、笔记与指令…」按钮只做 core 恢复，提示不再动会话与设置；vaultDesc 说明同步。自动恢复路径不变（仍只补 memory/notes/instructions）。
- 测试卫生：把项目根目录里 5 个 backup-* 与 12 个历史 tgz 移到 `logs\memory-hub-archive-20261218\`，`node --test` 不再误扫旧备份；默认命令直接 89/89 通过。新增恢复 scope 测试（默认不动系统文件、scope=all 才恢复）。
- 版本 0.4.5。

## 0.4.4 — 2026-12-18

- 用户可见文案语义审查与修复（不改保留/备份行为）：
  - 记忆设置的标签去术语化：`maxBytes`「每轮自动带入记忆的大小上限（字节）」、`staleAfterDays`「记忆多少天未更新后不再自动带入」、`snapshotLimit`「单条记忆被改写前的旧版本保留份数」（与保险库快照区分）、`autoSummarize` 系列改为「自动整理并保存记忆」、`recallEnabled/recallInjectReminder/recallDedupe` 改为「检查漏记的知识 / 在下一轮提醒我 / 已提醒内容不重复提醒」等。英文标签同步。
  - **修掉清理天数不一致**：闲置会话清理界面描述原写死「30 天」，扫描与删除请求也写死 `days=30`，导致「闲置会话清理」设置不生效；现在界面不再写死天数，请求不传 `days`，由后端取设置值（默认 7 天）。清理工具描述里的「默认 30 天」同步改为取设置值（内置默认 7 天）。
  - 交接页：明确「Token 阈值设为 0 表示只用比例阈值，不是关闭自动交接」；「触发比例 / Token 绝对阈值 / 冷却时间」改为更直白的表述。
  - 数据保险库标题改为「数据保险库（备份与恢复）」；记忆/会话设置的栏目说明同步新措辞。



- 澄清（不改行为）：`backupHourlyHours` / `backupDailyDays` 是「回看范围」，不是备份间隔、也不决定快照产生频率：在最近 N 小时里每个小时从已有快照中挑最新一份留下（每日档同理），不会额外创建快照。产生频率由自动备份触发与 `backupIntervalMinutes`（定时备份检查间隔）决定。
- 界面/字段标签改为：`backupHourlyHours` =「每小时留 1 份：回看最近多少小时（0 = 关闭）」、`backupDailyDays` =「每天留 1 份：回看最近多少天（0 = 关闭）」、`backupIntervalMinutes` =「定时备份检查间隔（分钟；与保留范围无关）」；数据保险库说明同步。

## 0.4.2 — 2026-12-18

- 把三档备份保留的文案说清楚（不改行为）：`backupKeep` 改称「最近快照最少保留份数（保底）」——它是最近快照的保底数量，不是总数上限；最近保底份数 + 24 小时内每小时最新一份 + 7 天内每天最新一份合计可能高于 keep（默认大约 30 份，实际取决于变化频率）。
- `backupHourlyHours` 改称「每小时档保留时长（小时，0=关闭）」，`backupDailyDays` 改称「每日档保留时长（天，0=关闭）」。设置页的数据保险库说明补充「三档保留、总份数可能高于保底份数」；英文标签与说明同步。

## 0.4.1 — 2026-12-18

- 备份保留时间窗开放为运行时设置（设置页「数据保险库 → 备份设置」）：
  - `backupHourlyHours`：每小时最新一份保留多少小时，默认 24，范围 0–168（0 = 关闭按小时保留）；
  - `backupDailyDays`：每天最新一份保留多少天，默认 7，范围 0–90（0 = 关闭按天保留）。
  - 由 `snapshotsToPrune` 的 options 读取；`takeSnapshot` 用当前 hub-settings 值调用。UI 中英文标签与说明同步更新（数据保险库默认范围的旧文案一并修正）。
- 设置字段 23 → 25；新增 2 条测试（时间窗选项单测 + settings 默认值/范围/恢复）。全量 88 条。

## 0.4.0 — 2026-12-18

**不兼容变化**：保险库默认范围缩小为 core。要保留旧版「整个 DSH_HOME + 桌面端 userData」的全量备份，在 profile 配置里加 `backup.full: true`。

- 默认（`backup.full=false`）只备份 core：`memory`（记忆根目录全部，含 .history 与 hub-settings.json/handoff.json）、`notes`、`instructions`（`$DSH_HOME/AGENTS.md` 与 `$AGENTS_HOME/AGENTS.md`）。
- `backup.full: true` 才加入系统态数据集：sessions、storages、attachments、profiles、home-extra、desktop-userdata。
- 即使在 full 模式也排除：
  - 可重建缓存：`storages/session-search.db`、`-wal`、`-shm`，`dsh-market/catalog-served/**`；
  - 明文凭据/密钥：`.credentials.yaml`、`openai-gateway/api-key`、`video-settings-token`、`cordis.patch.yml`、`Network/Cookies`、`Local State`。
- 保留策略不再是「只留 backupKeep 份」：最近 `backupKeep` 份之外，还会保护 24 小时内每小时最新一份、7 天内每天最新一份、以及最近一份 `pre-restore` 快照（新增导出 `snapshotsToPrune`）。活跃会话 2 分钟一份时，仍能按小时/天回看。
- 测试：全量 87 条通过（新增 4 条：0.3.29 设置一致性 2 条 + vault 26 条中的 core 默认 1 条、时间分档保留 1 条）。

## 0.3.29 — 2026-12-18

- 修复设置默认值分裂（实测：清空覆盖值后 `/api/memory-hub/settings` 显示 `autoSummarize=true`，而 `/api/auto-memory/config.get` 的 effective 为 false，自动固化实际被关闭）：
  - `index.js` 的 Config 默认值改为直接引用 `HUB_SETTING_FIELDS`，不再另写一份数字；
  - `memoryConfig` 的默认值取自 `hubSettingsDefaults()`，`hubSettings` 的 baseline 接收全部共享字段的 profile 值（此前只有 5 个）；
  - auto-memory 的 live 配置在启动、读取 `config.get`、收到变更通知时都直接取 `hubSettings.values()`（默认基线 + 覆盖值），独立运行且无共享设置句柄时才回退到 overrides/profileDefaults；
  - 新增回归测试：无覆盖值时 hub-settings values 与 auto-memory effective 的 7 个共享字段逐项相等；profile 显式设置的同名字段两端一致；保存/恢复默认后仍一致。
- 测试：全量 85 条通过（新增 2 条）。已有用户在 `hub-settings.json` 的覆盖值行为不变。

## 0.3.28 — 2026-12-18

- 修复 0.3.27 的问题：运行中的 Chromium 会独占 `Network/Cookies`、`Local Storage/leveldb/LOCK`、`Session Storage/LOCK` 等文件（EBUSY），导致 0.3.27 每次快照都被标为 `complete=false`、整份快照校验失败。现在 `desktop-userdata` 是 optional 数据集：其中个别文件读失败只记入 manifest 的 `optionalSkippedFiles` 与状态 `lastOptionalSkipped`，不再把整份快照标成不完整（真实缺失的必需数据仍会标 `complete=false`）；`LOCK` 文件直接跳过。

## 0.3.27 — 2026-12-18

- 数据保险库新增 `desktop-userdata` 数据集：备份桌面端 Electron userData 目录（默认 Windows `%APPDATA%\@deepseek-ai\dsh-desktop`、macOS `~/Library/Application Support/@deepseek-ai/dsh-desktop`、Linux `$XDG_CONFIG_HOME/@deepseek-ai/dsh-desktop`；可用 `backup.userDataDir` 或环境变量 `DSH_DESKTOP_USER_DATA_DIR` 覆盖，支持 `~`）。备份 desktop 设置/语言缓存、Cookies、Local Storage、Session Storage、blob_storage、Preferences、Local State、plugin-operations、logs 等小状态；跳过 Chromium 缓存/着色器目录（`Cache*`、`Code Cache*`、`GPUCache*`、`GPUPersistentCache*`、`GrShaderCache*`、`ShaderCache*`、`Dawn*Cache*`、`Shared Dictionary*`）与 `lockfile`、`*-journal`、`Singleton*`。不单独监听（缓存写入频繁），随启动/定时/退出/手动快照。`validateVaultDir` 也拒绝把保险库放到 userData 目录内；状态接口新增 `userDataDir`。
- 内置默认值对齐当前常用配置：`autoSummarize` 默认 true、`backupKeep` 默认 10、`backupIntervalMinutes` 默认 30、`cleanupDays` 默认 7；handoff 的 `thresholdTokens` 默认 0（只按比例阈值触发，原 80000）。已有的 `hub-settings.json` / `handoff.json` 显式覆盖值不受影响；profile 里手写的本机路径不写入默认值。`index.js` 配置 schema 的 `backup` 增加 `userDataDir` 字段。
- 测试：所有测试 harness 把 `userDataDir` 指到各自临时目录，避免扫描真实 AppData；更新默认值断言；新增 `resolveUserDataDir` 与 userData 快照/恢复测试。全量 83 条测试通过。

## 0.3.26 — 2026-12-17

- 公开仓库前的脱敏版本：文档、注释与测试夹具不再包含个人机器的绝对路径、盘符、工作区名或特定本地插件目录名，示例改用占位符（`<DSH_HOME>`、`<WORKSPACE>`、`<vault>`）。
- 保险库 `home-extra` 的跳过规则改为通用规则：任意 `*.log`、`data/` 下任意 `bin/` 目录与 `cache.db` 都跳过；不再单独按名字排除某个本地插件目录。
- 其余行为与 0.3.25 相同；全量 81 条测试通过。

## 0.3.25 — 2026-12-17

- 保险库默认位置改为跨机稳定的每用户数据目录，与盘符 / DSH_HOME 位置无关：Windows `%LOCALAPPDATA%\dsh-memory-hub\vault`，macOS `~/Library/Application Support/dsh-memory-hub/vault`，Linux `$XDG_DATA_HOME/dsh-memory-hub/vault`（缺省 `~/.local/share`）。想沿用旧目录或改放别处时，用 profile 配置 `backup.dir` 显式声明即可。
- `resolveVaultDir`：显式 `backup.dir` → 环境变量 `DSH_MEMORY_HUB_VAULT_DIR` → 默认目录；支持 `~` 展开；新增 `defaultVaultDir()`、`vaultDirSource()`。
- 启动校验：`validateVaultDir()` 拒绝空/相对路径、盘符根，以及等于或位于记忆库、笔记库、DSH_HOME 内的目录；`probeVaultDirWritable()` 建目录并做写删探针。校验失败或不可写时不再静默：`init()` 记录 `lastError` 并 warn，`takeSnapshot` 直接拒绝且不抛到宿主。状态接口新增 `dirSource`、`configuredDir`、`writable`、`dirError`。
- 保险库 API 新增 `set-dir` 动作：校验目标（绝对路径/`~`、不在禁用区、可写）后经 configEditor 写入 profile 的 `backup.dir`（空字符串清除该键回默认），保留其它配置字段；没有 configEditor 时返回 400，不假装保存成功。
- 前端：保险库卡片显示目录来源、可写状态与 `lastError`；新增「存储位置」输入与「保存位置」按钮；`vaultDesc` 中英文去掉写死的磁盘路径文案，改为说明三平台默认目录。
- 同类问题修复：`notes.rootDir` 指向不存在的盘符时（profile 被带到没有该盘的机器），笔记 API 返回明确错误并提示去「笔记设置」改目录，不再静默显示空笔记库；`notes.rootDir`、`DSH_NOTES_DIR` 的 `~` 展开兼容 `~\`。其它默认路径（memory、sessions、attachments、storages、recall 报告、handoff、instructions）本来就由运行时的 DSH_HOME / homedir / cwd 推导，无盘符写死，未改。
- 测试：更新 vault.test.js 的默认路径、校验、不可写与 set-dir 用例，新增 `test/portability.test.js`；全量 81 条通过。

## 0.3.24 — 2026-12-17

- 运行时可调项新增 5 项（写入 `hub-settings.json`，保存后立即生效）：
  - 记忆页「设置」：`enableUserScope`（是否启用 user 级记忆；关闭后 `memory_write` 的 user 作用域被拒、注入索引不含用户记忆、自动固化降级为 project）、`autoSummarizeMaxTokens`（自动固化输出 token 上限，64–131072，默认 2048）。
  - 设置页：`recallEnabled`（是否启用每轮 `turn/end` 与压缩时点的自动自检；手动 `recall_check` 仍可用）、`recallInjectReminder`（发现遗漏时是否向下一轮注入提醒；关闭后仍写报告）、`recallDedupe`（同一会话内已提醒过的候选是否重复提醒）。
- profile 配置里的 `enableUserScope`、`autoSummarizeMaxTokens`、`recall.enabled` / `recall.injectReminder` / `recall.dedupe` 作为这 5 项的默认值：未覆盖时生效值与界面都跟随 profile，点「恢复默认」回到 profile 值而非硬编码默认值。`createHubSettings(file, { defaults })` 新增 defaults 入参（只收合法字段）。
- auto-memory 把 `enableUserScope` 与 `autoSummarizeMaxTokens` 加入 `SETTABLE_FIELDS`，经既有 onChange 订阅热更新 live 配置；recall-check 的三个开关改为每次现读 `hubSettings.values()`，不再启动时读一次。
- 面板中英文新增 5 个标签：记忆页设置加 `prefsEnableUserScope`、`prefsAutoSummarizeMaxTokens`，设置页（通用组）加 `prefsRecallEnabled`、`prefsRecallInjectReminder`、`prefsRecallDedupe`。`client.js` 重新拼装（519,922 字节）。
- 路径类（`memoryDir`、`backup.dir`、`recall.memoryDir/notesDir`）不在面板开放编辑；`notes.rootDir` 维持笔记设置面板的既有入口。
- 新增 `test/runtime-settings.test.js`（6 条）；全量 77 条测试通过。

## 0.3.23 — 2026-12-17

- 设置按归属分栏，不再全部堆在「设置」页：
  - 「记忆」页恢复内层「设置」标签，放到该标签下的设置包括：注入预算 `maxBytes`、最低重要度 `minImportance`、过期提醒 `staleAfterDays`、自动固化 `autoSummarize` / `autoSummarizeMaxMemories`、外部导入目录 `importSources`、写入上限 `memoryBodyChars` / `memoryDescriptionChars` / `memoryTitleChars`、关键词上限 `memoryKeywordCount` / `memoryKeywordChars`、旧版本快照保留份数 `snapshotLimit`。
  - 「笔记」页新增「笔记设置」按钮（在「新建」下方），点开后在右侧编辑区显示原来的笔记设置面板（笔记库目录、字号、统计等）；选中任意笔记会自动收起。
  - 「会话」页底部新增可折叠的「会话设置」：`cleanupDays`（闲置清理默认天数）、`sessionListLimit`（会话列表每页默认条数）。
  - 「交接」页保持原有交接设置（开关、阈值、冷却）。
  - 「设置」页改名为「记忆中枢设置」，只保留没有独立栏目归属的通用项（当前为 `recallReportLimit` 自检报告最多条目数）；「数据保险库」卡片保留，并把 `backupEnabled` / `backupKeep` / `backupIntervalMinutes` 收进卡片内可折叠的「备份设置」，与快照状态/立即备份/校验/恢复放在一起；会话指令记忆（AGENTS.md）编辑也在该页。
- 后端 `hub-settings.json` / `/api/memory-hub/settings` 字段与存储未变，只是前端按归属分流；保存/恢复默认按钮只作用于所属分组的字段。`client.js` 由 `tools/build-client.mjs` 重新拼装（518,844 字节）。
- 新增 `prefsMemoryIntro` / `prefsSessionsTitle` / `prefsSessionsIntro` / `prefsVaultSettings` / `prefsVaultIntro` 中英文案，通用保存按钮改为「保存设置」。

## 0.3.22 — 2026-12-17

- 数据保险库触发补齐：除记忆/笔记目录外，新增对 `sessions`、`storages`、`attachments` 的递归监听，以及 `DSH_HOME` 顶层和 `profiles` 两级的非递归监听；非记忆目录的变更合并为最多约每 2 分钟一份 `change` 快照（不重置已排定的计时器，避免会话流式写入把旧快照挤掉）。新增正常退出时的 `exit` 快照（`process exit` 同步补拍；插件 dispose 时移除监听）。
- 读取健壮性：单个文件读取失败时最多重试 3 次；仍失败则把 `dataset/path/error` 写入快照 manifest 的 `skippedFiles` 并把 `complete:false`，不再静默缺文件。`status()` 新增 `lastSuccessAtMs`、`lastSnapshotId`、`lastComplete`、`lastSkipped`，`brief`/`latest` 带 `complete`。`datasetInfo.fileCount` 改为实际读到的文件数。
- 恢复安全：`verify` 增加完整性判定（`complete:false` 视为失败）；`restore` 在写任何文件前必须先通过逐文件 SHA-256 + contentHash + 完整性校验，否则拒绝；启动时自动恢复会从最新快照向前挑选第一份校验通过的快照（同路径优先、否则任意最新）。
- 存储优化：生成新快照时，与上一份快照中同 `dataset/path`、同 `sha256`、同 `size` 的未变文件用硬链接（NTFS 同卷）代替再次复制；`hardlinked` 计数随 `takeSnapshot` 结果返回，链接失败自动回退为普通复制。两份快照仍各自可独立 `verify`。
- `/api/memory-hub/vault` 返回仍保持 `ok/dir/...` 结构，只是多出上述状态字段；原有 14 条 vault 测试全部保留，另加 5 条新测试（全量 71 条）。

## 0.3.21 — 2026-12-17

- 数据保险库扩到整个 `DSH_HOME`（排除 node_modules、cache/plugins、*.log、data/ 下的 bin/ 与 cache.db 等可重建内容）：新增数据集 `sessions`、`storages`、`attachments`、`profiles`（不含 node_modules）、`home-extra`（顶层凭据与设置、data/ 下的配置、channel-pack 等）。会话/附件/配置不再只靠 DSH 安装目录里的那一份。
- 修 `resolveVaultDir` 的真实盘符判定：`DSH_HOME` 可能是指向别的盘的 Junction，必须先 `realpath` 再取盘符，否则默认保险库会落到链接所在盘。（该默认规则在 0.3.25 被每用户数据目录取代。）
- 自动恢复在同路径快照找不到时退回任意最新快照（兼容 `DSH_HOME` / memoryDir 迁移后旧快照的 memoryDir 仍是旧路径的情况）。

## 0.3.20 — 2026-12-17

- 新增「数据保险库」：应对升级覆盖安装目录 / `$DSH_HOME` 被清空导致记忆丢失（2026-12-17 的 DSH 0.3.0 升级事故）。
  - 启动、记忆/笔记写入后 1.5 秒（fs.watch 防抖）、每 N 分钟定时（默认 5）以及手动「立即备份」时，把 `memoryDir`（各作用域桶、`.history`、设置）、notes 目录与用户全局 AGENTS.md 打包成带 manifest + 逐文件 SHA-256 的快照，写到 DSH 安装目录与 `$DSH_HOME` 之外的保险库。0.3.20–0.3.24 默认放在 DSH_HOME 所在盘符根目录的 `dsh-memory-hub-backup/snapshots/<id>/`（0.3.25 起改为每用户数据目录）；可用 `config.backup.dir` 或环境变量 `DSH_MEMORY_HUB_VAULT_DIR` 指定。
  - 内容未变不重复写（contentHash 去重）；保留最近 `backupKeep` 份（默认 30）；根级注入审计流水 `audit.jsonl` / `search-usage.jsonl` 不进快照。
  - 启动自检：`memoryDir` 里没有任何 `.md` 且初始化标记 `.memory-hub-vault.json` 不存在（怀疑被升级清空或整个目录误删）→ 自动从最新同路径快照恢复。恢复 memory 全部文件、补齐缺失的全局 AGENTS.md；notes 只在完全为空时恢复（不覆盖现有笔记）。用户主动 `memory_delete_all` 后标记仍在 → 不会自动复活被删记忆。
  - 手动恢复先给当前状态拍 `pre-restore` 快照（不丢当前内容）。
  - 新路由 `GET/POST /api/memory-hub/vault`（status / snapshot / verify / restore），仅 loopback；面板「设置」页新增「数据保险库」卡片（立即备份、校验最新备份、二次确认恢复）。
  - `hub-settings.json` 新增 `backupEnabled`、`backupKeep`、`backupIntervalMinutes` 三项体验设置。
- 新增 `lib/vault-host.js` 与 `test/vault.test.js`（10 条）；全量 62 条。

## 0.3.17 — 2026-12-17

- 适配 DSH 0.3：peerDependencies 上界放宽至 0.4，验证绑定 API（dsh-tools defineTool/register、dsh-llm BlockAssembler/createUserMessage、dsh-home-paths resolveDshHome、dsh-atomic-write withFileLock/writeFileAtomic）在 0.3.0-rc.3 仍存在。

## 0.3.16 — 2026-12-17

- 设置收口为唯一入口与唯一文件：
  - `hub-settings.json` 支持布尔与字符串数组字段，并入原记忆模块的 6 项可调设置（`maxBytes`、`minImportance`、`staleAfterDays`、`autoSummarize`、`autoSummarizeMaxMemories`、`importSources`），共 15 项。
  - 启动时把旧 `<记忆根>/settings.json` 的合法值并入 `hub-settings.json`，旧文件改名为 `settings.json.migrated` 留档；记忆模块的 `/api/auto-memory/config.*` 读写改走共享设置，并即时同步 live 配置。
  - 面板「设置」页体验设置卡片按字段类型渲染（数字 / 复选 / 多行目录列表）；嵌入记忆页的「设置」标签已移除。
  - `memory_*` 工具描述、参数描述与报错文案统一为中文。
- 修正：审计日志（audit.jsonl / search-usage.jsonl）本就有 1MB 上限、超限保留尾部一半，无需再改。
- 新增 `PATCHES.md` 与 `tools/check-vendor-patches.mjs`：记录并校验对上游 vendor 文件的自有改动。
- 新增 2 条测试（全量 51 条）。

## 0.3.15 — 2026-12-17

- 新增「体验设置」（面板「设置」页）：`GET/POST /api/memory-hub/settings`，覆盖值存 `<记忆根>/hub-settings.json`，保存后立即生效：
  - 记忆写入上限：正文 2000 / 描述 160 / 标题 80 / 关键词个数 5 / 关键词长度 24，均可调（有合法范围校验）。
  - 旧版本快照保留份数（默认 10，0 = 不保存）。
  - 闲置会话清理默认天数（默认 30）。
  - 会话列表每页默认条数（默认 8）。
  - 自检报告最多条目数（默认 40）。
- `index.js` 把共享设置句柄注入 auto-memory / recall-check / session-history / session-cleanup；客户端设置页新增「体验设置」卡片（中英双语）。
- 新增 3 条测试（全量 49 条）。

## 0.3.14 — 2026-12-17

- 快照目录不堆积：`rebuildIndex` 时清理没有对应记忆文件的孤儿 `.history/<name>/` 目录（记忆被删除/改名/手工删文件后残留）；`clear`（删除全部记忆）时一并移除该作用域 `.history`。每个记忆的快照仍保留最近 10 份上限。

## 0.3.13 — 2026-12-17

- 信息丢失防护升级：
  - `memory_write` 超长字段（正文 2000 字符、description 160、title 80、keywords 5 个×24 字符）从静默截断改为明确报错且不落盘。
  - 同名更新覆盖前把旧正文保存到同作用域 `.history/<name>/`（每个记忆保留最近 10 份）；`memory_read` 的 `includeHistory` 输出新增 `snapshots` 列表并可在返回文本中看到。`list` 索引不扫描该子目录。
  - 闲置会话清理改为 fail-closed：收藏文件或查看记录文件损坏/格式异常时中止扫描并返回 500，不再当空集处理；POST 删除同样中止。
  - 查看记录读取不再把损坏文件当空表；`recordSessionViews` 改为文件锁内读改写并抛错，不覆盖损坏文件；查看上报调用方改为 await。
  - 会话活动时间递归统计会话目录内全部子目录文件（此前只看第一层文件）。
  - 笔记更新、交接设置 `handoff.json` 的读改写改为文件锁内完成。
  - 插件入口对 7 个子模块逐个 try/catch 挂载，单个模块失败不再阻断其余模块。
- 新增 `test/hardening.test.js`（5 条）。

## 0.3.12 — 2026-12-17

- 新增闲置会话清理（面板「会话」页）：列出未收藏、且 30 天内既没有对话活动也没有被查看/检索的会话；勾选后二次点击确认，调用 `dsh-manage-session` 的 `session-history-purge` 永久删除（不可恢复）。
- 新增查看记录 `storages/dsh-memory-hub-session-views.json`：从侧栏打开会话（主视图换会话）、记忆中枢面板打开/检索会话都会刷新该会话的查看时间；清理扫描用它判断是否一个月内被看过。
- 新增工具 `session_cleanup_scan`（只读列候选）与 `session_cleanup_delete`（用户确认后删除，删除前重校验候选资格）。
- 新增接口：`POST /api/memory-hub/sessions/seen`（记录查看）、`GET/POST /api/memory-hub/sessions/cleanup`（候选扫描 / 确认删除）。
- 会话历史检索、事件查看、事件读取同时记录查看时间。
- 修测试：`new-features.test.js` 的 `mount()` 把 `DSH_HOME` 指到临时目录，避免单测把假会话 id 写进真实查看记录。

## 0.3.11 — 2026-12-16

- 新增本 CHANGELOG 并随包发布（`package.json` 的 `files` 加入 `CHANGELOG.md`）。
- 项目目录只保留当前安装包，历次 `.tgz` 已移到 `logs\memory-hub-archive\tgz\`。
- 清理 `logs\probe` 中的一次性探针脚本。

## 0.3.10 — 2026-12-16

- 修复记忆自检对「同一调用链的转述写法」反复误报：`isCovered` 比较调用链骨架（剥掉括号参数后比链路），不再把库里已记录的 `record.sessionIds.filter(...)` 及其转述判成未覆盖。
- `tools/session-recall-check.js` 同步同一修法，两边判断口径一致。

## 0.3.9 — 2026-12-16

- 三处关键写入改为原子写（先写同目录临时文件再整体替换，失败清理残留）：
  - 交接设置覆盖 `handoff.json`
  - 交接单 `projects/session-handoff/current.md`
  - 记忆自检报告 `storages/dsh-recall-check/reports/<session>.md`

## 0.3.8 — 2026-12-16

- 会话历史的四个接口对非法 `cwd` 返回 400（空值表示全部工作区，非空但非绝对路径不再被当成不限范围）。
- 交接路由 POST 必须声明 `application/json`（否则 415），与指令编辑器一致。

## 0.3.7 — 2026-12-16

- `session_history_events` / `session_history_read` 补齐排除当前会话自身与 subagent 子会话。
- 压缩时点自检尊重会话记忆模式：`off` 时跳过自动自检。
- `handoff_now` 在建出新会话后立刻登记待打开状态；首条交接提示注入失败不再留下孤儿会话，界面照常切换。
- `cwd` 比较统一规范化（容忍尾斜杠与 Windows 盘符大小写）。
- 抽出共享 HTTP 守卫 `lib/http-guards.js`（写 JSON、读 JSON body、loopback 校验、URL 解析、cwd 比较）。

## 0.3.6 — 2026-12-16

- 独立插件 `dsh-agent-instructions-editor` 0.2.6 退场，其设计参考写入致谢：
  `THIRD-PARTY-NOTICES.md`、`README.md`、`locale/*.json`、面板「关于与致谢」。

## 0.3.5 — 2026-12-16

- AGENTS.md 指令编辑器对齐 `dsh-agent-instructions` 加载器规则：
  - 项目根发现：向上找 `.git`，找不到把当前目录自身当根；
  - 每条链 65536 字节预算；单文件 >1 MiB 标 `tooLarge`、不计预算、禁止修改；同组 trim 后 SHA-1 相同标 `dedupWith`；
  - 保存带 `expectedMtimeMs` 乐观锁（外部改过返回 409，界面可重新加载或覆盖保存）；
  - 同进程按路径串行写、临时文件清理、Windows `EPERM` 重试、写后 stat 校验；
  - POST 必须 `application/json`（否则 415）；
  - GET 附带 `projects`（已登记工作区），面板可切换目标项目；
  - 文案改为「新会话保证生效，已开启的会话在下一次文件操作后自动同步」。

## 0.3.4 — 2026-12-16

- 压缩摘要沉淀下线：不再把 `compaction/summary` 写成 `compaction-*` 记忆。
- 压缩时点改由自检模块跑一次全量扫描并注入「优先补记」提醒。
- 会话历史面板增加「检索范围：当前工作区 / 全部工作区」；模型工具保持按工作区隔离。

## 0.3.3 — 2026-12-16

- 会话标签选中会话后出现「归入当前工作区」按钮，把未分组会话挂回当前工作区。

## 0.3.2 — 2026-12-16

- 修正交接新建会话的参数：`workspaceId` 与 `cwd` 互斥，有工作区时只传 `workspaceId`（并沿用当前会话的 `agentPreset`），否则回退 `cwd`。
- 新增补挂路由 `POST /api/memory-hub/handoff {action:'attach', cwd, sessionId}`。

## 0.3.1 — 2026-12-16

- 交接新建会话尝试带上工作区（该版参数写法有误，已在 0.3.2 修正）。

## 0.3.0 — 2026-12-16

- 新增会话历史检索：`/api/memory-hub/sessions*` 路由与 `session_history_search/events/read` 工具。
- 新增压缩时点自检与 AGENTS.md 指令编辑页；统一面板扩到 6 个标签。

## 0.2.0 — 2026-12-16

- 合并为单一入口「记忆中枢」统一面板（记忆 / 笔记 / 交接 / 设置 / 关于与致谢）。
- 交接设置写入 `<记忆根目录>/handoff.json`，优先级「旁车覆盖 > profile 配置 > 默认」。

## 0.1.0 — 2026-12-15

- 持久记忆、本地笔记、记忆自检三块合并为一个插件包。
