# 记忆自动下沉（auto-sink）

## 目的

记忆索引到阈值后，常驻注入会变贵。auto-sink 把「确认是过去式」的条目从常驻注入里移出，内容归档成笔记，记忆只留指针，检索仍走 `knowledge_search`。

## 触发

- 条件：注入条目数 > `LIMITS.injectedCount`（门限单源，软上限，2027-01-02 起为 160；不用硬编码数字），或索引字节 > 预算的 90%。
- 时机：记忆中枢加载后 5 秒跑一次，之后每小时。
- 无安全候选时返回 `no-candidate`，只报告，不硬沉，也不建空快照。

## 下沉动作

对每条候选：

1. 记忆 frontmatter 置 `disabled: true`（软静音：索引行保留，但不进每轮注入）。
2. 正文改为指针：笔记路径 + 摘要 + 「用 knowledge_search 检索」。
3. 原文全文写入笔记 `<notes>/记忆下沉/<scope>/<name>.md`，frontmatter 带 title/tags/triggers/source_memory。
4. 写前把原记忆与 MEMORY.md 快照到 `storages/dsh-auto-sink/snapshots/<ts>/`，并记 `ledger.jsonl`。

## 安全边界（为什么不会伤准确性）

- 永不下沉：`pinned` 条目、`type: feedback` 与 `type: user`。
- 只沉：零引用（`reads == 0`）、至少 14 天未更新、文件名或描述含记录/事件/交付类词（record/report/plan/event/记录/复盘/历史/发布 等）、且不是「当前/活跃」项目。
- 内容不删除：笔记保留全文，记忆留可检索指针。

## 回滚

```bash
node tools/auto-sink.mjs --rollback <snapshotDir>
```

通常用 `ledger.jsonl` 里最近一条的 `snapshot` 路径。

## CLI

```bash
node tools/auto-sink.mjs --dry-run --max 20
node tools/auto-sink.mjs --apply --max 10
node tools/auto-sink.mjs --dry-run --threshold 1   # 测试用低压阈值
```

环境变量：`DSH_HOME`（记忆根）、`DSH_SINK_NOTE_ROOT`（笔记根，默认 `F:\deepseek-work\notes`）。

## 测试

`test/auto-sink.test.mjs`：临时库验证 dry-run 不写、apply 下沉并生成笔记、索引计数可降、回滚恢复原文。

## 2027-01-01 真实库状态

- 索引条目 175（`_user` 161 + 项目库 14），索引 16417 字节，超阈值与预算 90%。
- 安全候选为 0：库内多数是 12–24 天内更新或已被读过的规则类条目，没有满足「零引用 + ≥14 天 + 记录类词 + 非活跃」的对象。
- 因此启动与每小时 tick 都返回 `no-candidate`，不动任何记忆。等旧条目自然满足条件后才会自动下沉；当前超出的 33 字节由注入截断兜住，不影响每轮上下文。
