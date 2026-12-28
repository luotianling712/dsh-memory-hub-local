      return { inject: ['slots', 'locale', 'sessions', 'uiSession', 'layout', 'uiWorkspace', 'uiConversation', 'conversation'], apply, NotesPage, SettingsPanel, getBridge: () => liveBridge }
    }

    const memories = mountAutoMemory(require)
    const notes = mountNotes(require)
    const mergedInject = [...new Set([...memories.inject, ...notes.inject])]

    const React = require('react')
    const createEl = React.createElement

    const HUB_NS = 'memoryHub'
    const HUB_PANEL_ID = 'memory-hub'
    const HUB_TABS = [
      ['memory', 'tabMemory'],
      ['notes', 'tabNotes'],
      ['sessions', 'tabSessions'],
      ['handoff', 'tabHandoff'],
      ['settings', 'tabSettings'],
      ['about', 'tabAbout'],
    ]

    const HUB_ZH = {
      panel: '记忆中枢',
      title: '记忆中枢',
      tabMemory: '记忆',
      tabNotes: '笔记',
      tabSessions: '会话',
      tabHandoff: '交接',
      tabSettings: '设置',
      tabAbout: '关于与致谢',
      memorySettingsHint: '记忆自动带入大小、写入限制与自动整理的设置，在「记忆」页的「设置」标签里。',
      prefsTitle: '记忆中枢设置',
      prefsDesc: '这里只放没有独立栏目归属的通用设置；记忆、笔记、会话、交接与数据保险库的设置已放到各自栏目中。',
      prefsMaxBytes: '每轮自动带入记忆的大小上限（字节）',
      prefsEnableUserScope: '启用跨工作区共享的用户记忆',
      prefsMinImportance: '自动带入记忆的最低重要度（0–10）',
      prefsStaleAfterDays: '记忆多少天未更新后不再自动带入（0 = 关闭）',
      prefsAutoSummarize: '允许手动整理记忆（默认关；不再自动触发，只在明确要求整理时运行）',
      prefsAutoSummarizeMaxMemories: '每次手动整理最多新增几条记忆',
      prefsAutoSummarizeMaxTokens: '手动整理时单次模型输出上限（token）',
      prefsImportSources: '从哪些目录导入外部记忆',
      prefsBodyChars: '记忆正文上限（字符）',
      prefsDescriptionChars: '记忆描述上限（字符）',
      prefsTitleChars: '记忆标题上限（字符）',
      prefsKeywordCount: '每条记忆最多几个关键词',
      prefsKeywordChars: '单个关键词最长（字符）',
      prefsSnapshotLimit: '单条记忆被改写前的旧版本保留份数（0 = 不保留）',
      prefsCleanupDays: '闲置会话清理：超过多少天没活动就算闲置',
      prefsSessionListLimit: '会话列表每页默认显示条数',
      prefsRecallReportLimit: '自检报告最多列出多少条',
      prefsRecallEnabled: '自动检查记忆遗漏的总开关（每轮回答结束后、上下文压缩或自动交接前自动检查；关闭后只剩手动 recall_check）',
      prefsRecallOnTurnEnd: '每轮回答结束后也自动检查记忆遗漏（默认开；每轮都跑，可显式关闭）',
      prefsRecallInjectReminder: '检查发现遗漏时在下一轮提醒我',
      prefsRecallDedupe: '同一会话内已提醒过的内容不重复提醒',
      prefsAutoWriteEnabled: '轮末自动把值得保留的结论写入记忆、笔记或 skill（默认关；开启后每轮结束调用一次模型）',
      prefsAutoWriteTargets: '自动写入的目标载体（memory / notes / skills）',
      prefsAutoWriteMaxItems: '每次自动写入最多几条',
      prefsSave: '保存设置',
      prefsSaved: '设置已保存，立即生效。',
      prefsSaveFailed: '保存设置失败',
      prefsLoadFailed: '读取设置失败',
      prefsLoading: '正在读取设置…',
      prefsReset: '恢复默认',
      prefsNoChanges: '没有改动，无需保存。',
      prefsSourceOverride: '已覆盖',
      prefsSourceProfile: '来自 profile',
      prefsSourceDefault: '内置默认',
      prefsResetField: '恢复默认',
      prefsHandoffEnabled: '启用自动交接（达到阈值时提醒模型写交接单并换新会话）',
      prefsHandoffRatio: '上下文用到多少比例时触发（0.01–1；0.5 = 50%）',
      prefsHandoffTokens: '上下文达到多少 token 时触发（0 = 只用比例阈值）',
      prefsHandoffCooldown: '同一会话两次交接提醒的最小间隔（毫秒；600000 = 10 分钟）',
      statusTitle: '运行状态（诊断）',
      statusIntro: '只读诊断：模块是否真的挂载、当前设置来自哪里、最近一次交接/自检/整理活动。',
      statusRefresh: '刷新状态',
      statusLoading: '正在读取运行状态…',
      statusLoadFailed: '读取运行状态失败',
      statusVersion: '版本',
      statusModules: '已挂载模块',
      statusSettings: '设置来源',
      statusSettingsValue: '覆盖 {o} · profile {p} · 内置 {d}（共 {total} 项）',
      statusHandoff: '交接',
      statusExtraLlm: '交接前额外 LLM 调用：{n}',
      statusRecall: '自检',
      statusRecallValue: '自动自检 {enabled} · 每轮 {turnEnd} · 交接前 {beforeHandoff}',
      statusMaintenance: '记忆整理',
      statusMaintenanceValue: '{mode} · 手动整理开关 {enabled} · 单次上限 {maxMemories} 条 / {maxTokens} token',
      statusMaintenanceOn: '已开启',
      statusMaintenanceOff: '未开启',
      statusManualOnly: '仅手动（memory_consolidate）',
      statusLastHandoff: '最近交接提醒',
      statusLastRecall: '最近自检',
      statusLastConsolidation: '最近整理',
      statusNone: '暂无记录',
      statusLastRecallValue: '{time} · {reason} · 遗漏 {missing} 条 / 新候选 {fresh} 条 · 已提醒 {injected}',
      statusLastConsolidationValue: '{time} · {trigger} · {outcome} · 候选 {candidates} 条 / 写入 {written} 条',
      statusYes: '是',
      statusNo: '否',
      prefsMemoryIntro: '以下设置属于「记忆」栏目：自动带入的记忆大小、写入上限、手动整理与旧版本保留。每个字段标出当前来源；「已覆盖」的字段可单独恢复默认。',
      prefsSessionsTitle: '会话设置',
      prefsSessionsIntro: '以下设置属于「会话」栏目：闲置多久算闲置的判定天数，以及会话列表每页条数。',
      prefsVaultSettings: '备份设置',
      prefsVaultIntro: '以下设置属于「数据保险库」：自动备份开关与三档保留。「份数」是最新快照的保底数量，不是总数上限；小时档/每日档不是备份间隔——它们是回看范围：在最近 N 小时内，每个小时从已有快照里挑最新的一份留下（不额外产生快照），每日档同理。总份数可能高于保底份数。',
      prefsBackupEnabled: '自动备份与自动恢复（数据保险库）',
      prefsBackupKeep: '最近快照最少保留份数（保底）',
      prefsBackupHourlyHours: '每小时留 1 份：回看最近多少小时（0 = 关闭）',
      prefsBackupDailyDays: '每天留 1 份：回看最近多少天（0 = 关闭）',
      prefsBackupIntervalMinutes: '定时备份检查间隔（分钟；与保留范围无关）',
      vaultTitle: '数据保险库（备份与恢复）',
      vaultDesc: '默认把记忆、笔记与用户全局 AGENTS.md 打包成带 SHA-256 校验的快照（配置 backup.full=true 才把会话、附件、配置等系统内容一并打包；缓存与明文凭据始终排除），存到当前用户的数据目录（不在 DSH 安装目录与 $DSH_HOME 内）：Windows 为 %LOCALAPPDATA%\\dsh-memory-hub\\vault，macOS 为 ~/Library/Application Support/dsh-memory-hub/vault，Linux 为 $XDG_DATA_HOME/dsh-memory-hub/vault。可在下方「存储位置」改用别的目录（例如另一块盘）。DSH 或插件更新后若发现记忆数据消失，会自动从最新快照恢复。手动「恢复」只恢复记忆、笔记和全局指令，不会动会话、设置等系统内容；完整系统恢复需显式 scope=all。',
      vaultDir: '保险库目录',
      vaultDirSource: '目录来源',
      vaultDirSourceConfig: 'profile 配置',
      vaultDirSourceEnv: '环境变量 DSH_MEMORY_HUB_VAULT_DIR',
      vaultDirSourceDefault: '默认（用户数据目录）',
      vaultDirWritable: '可写状态',
      vaultDirWritableOk: '可写',
      vaultDirWritableNo: '不可写',
      vaultDirWritableUnknown: '未检测',
      vaultLastError: '最近错误',
      vaultDirEditTitle: '存储位置',
      vaultDirEditPlaceholder: '绝对路径，留空使用默认目录；如 D:\\dsh-memory-hub-backup',
      vaultDirEditHint: '保存后写入 profile 配置并自动重载插件；原位置的旧快照不会自动搬走。目标目录须可写，且不能位于记忆库、笔记库或 DSH_HOME 内。',
      vaultDirSave: '保存位置',
      vaultDirSaved: '已保存，插件正在重载，稍后刷新显示新位置',
      vaultSnapshots: '快照数',
      vaultLatest: '最近备份',
      vaultLatestNone: '还没有备份。',
      vaultLatestLine: '{time} · {reason} · {files} 个文件 · {size}',
      vaultLastRestored: '上次自动恢复：{time}',
      vaultSnapshotNow: '立即备份',
      vaultVerify: '校验最新备份',
      vaultRestore: '恢复记忆、笔记与指令…',
      vaultRestoreConfirm: '再点一次确认恢复记忆/笔记/指令（会先给当前状态拍一份快照；不会动会话、设置等系统内容）',
      vaultRestoring: '正在恢复…',
      vaultRestored: '已从快照恢复 {n} 个文件。',
      vaultSnapshotDone: '备份已创建。',
      vaultSnapshotUpToDate: '内容与最近一份快照相同，无需重复备份。',
      vaultVerifyOk: '校验通过：{n} 个文件哈希一致。',
      vaultVerifyFailed: '校验失败：{n} 个文件不一致或缺失。',
      vaultActionFailed: '操作失败',
      vaultLoading: '正在读取保险库状态…',
      vaultLoadFailed: '读取保险库状态失败',
      settingsNotesTitle: '笔记设置',
      goMemorySettings: '前往记忆页设置',
      notesUnavailable: '笔记模块尚未就绪。',
      sessionsTitle: '会话历史检索',
      sessionsDesc: '检索当前工作区里过去会话说过、做过的东西（基于宿主 sessionQuery 的全文索引）。输入关键词搜索；不输关键词时列出最近的会话。点击会话查看匹配事件或最近内容，点击事件查看完整内容与前后文。',
      sessionsScopeLabel: '检索范围',
      sessionsScopeCwd: '当前工作区',
      sessionsScopeAll: '全部工作区',
      sessionsPlaceholder: '输入关键词，检索过去会话…',
      sessionsSearch: '搜索会话',
      sessionsLoading: '检索中…',
      sessionsLive: '在线',
      sessionsUntitled: '（无标题）',
      instructionsSaving: '正在保存…',
      sessionsEmpty: '没有匹配的历史会话。',
      sessionsNoRecent: '当前工作区还没有历史会话。',
      sessionsEventsTitle: '匹配事件',
      sessionsRecentTitle: '最近内容',
      sessionsEventsEmpty: '该会话没有可显示的事件。',
      sessionsDetailLabel: '事件内容',
      sessionsError: '检索失败',
      sessionsEventsFailed: '读取会话内容失败',
      sessionsEventsLoading: '正在读取事件…',
      sessionsAttach: '归入当前工作区',
      sessionsAttachBusy: '正在归入…',
      sessionsAttached: '已归入当前工作区。',
      sessionsAttachedTo: '已归入工作区「{name}」，刷新侧栏后可见分组变化。',
      sessionsAttachFailed: '归入工作区失败',
      sessionsAttachNoCwd: '当前上下文没有工作目录，无法归入工作区。',
      cleanupTitle: '闲置会话清理',
      cleanupDesc: '列出未收藏、且超过「会话设置」里设定天数没有对话活动、也没有被查看/检索的会话。从侧栏打开一个会话、或在这里检索/查看它，都算「查看」。清理前需要你勾选并确认；删除不可恢复，会释放会话文件与投影缓存占用的磁盘空间。',
      cleanupScan: '扫描闲置会话',
      cleanupSelectAll: '全选',
      cleanupClearSelection: '取消全选',
      cleanupScanning: '正在扫描…',
      cleanupEmpty: '没有符合条件的闲置会话。',
      cleanupLastActive: '最后活动',
      cleanupLastViewed: '最后查看',
      cleanupNever: '从未记录',
      cleanupSelected: '已选 {n} 个会话',
      cleanupDelete: '删除选中会话…',
      cleanupConfirmDelete: '再次点击确认删除（不可恢复）',
      cleanupConfirmAgain: '再点一次删除按钮确认；删除不可恢复。',
      cleanupBusy: '正在删除…',
      cleanupDone: '已清理 {n} 个会话。',
      cleanupNoneSelected: '请先勾选要删除的会话。',
      cleanupError: '清理失败',
      cleanupHint: '如长期不用，可在「会话管理」里取消收藏自动保留；这里只做筛选与确认，不替你做决定。',
      instructionsTitle: '会话指令记忆（AGENTS.md）',
      instructionsDesc: '维护 dsh-agent-instructions 会加载的指令文件：用户全局 ~/.dsh/AGENTS.md、共享根 ~/.agents/AGENTS.md，以及当前工作区从项目根到本目录的 AGENTS.md / CLAUDE.md 与本地叠加层。保存会原子写回磁盘；每条链（用户全局 / 项目）各有 64 KiB 预算，超出时较宽泛的文件先被省略，单文件超过 1 MiB 会被加载器跳过。同组内容重复的文件只保留最早一个。保存后新会话保证生效；已开启的会话会在下一次文件操作后自动同步。',
      instructionsLoading: '正在读取指令文件…',
      instructionsSelectLabel: '选择要编辑的指令文件',
      instructionsProjectLabel: '目标工作区（项目链按它计算）',
      instructionsProjectCurrent: '当前会话工作目录',
      instructionsMissing: '（未创建）',
      instructionsSave: '保存指令文件',
      instructionsRefresh: '重新读取',
      instructionsSaved: '指令文件已保存。',
      instructionsSaveFailed: '保存指令文件失败',
      instructionsLoadFailed: '读取指令文件失败',
      instructionsEmpty: '没有可编辑的指令文件。',
      instructionsNoCwd: '当前上下文没有工作目录，无法列出项目指令文件。',
      instructionsBytes: '字节',
      instructionsBudget: '预算：用户全局链 {global} 字节、项目链 {project} 字节（每条链上限 {budget} 字节；超预算时较宽泛的文件先被省略）',
      instructionsTooLarge: '（超过 1 MiB，加载器会跳过）',
      instructionsTooLargeNote: '该文件超过 1 MiB，加载器会直接跳过它，编辑器也不允许修改。',
      instructionsDedup: '（与前面同组文件内容重复，加载器只取前者）',
      instructionsDedupNote: '与前面的同组文件内容重复（trim 后 SHA-1 相同），加载器只保留前者：',
      instructionsConflict: '文件已被外部修改（mtime 不一致），本次未写入。可以重新加载，或确认覆盖。',
      instructionsConflictReload: '重新加载',
      instructionsConflictOverwrite: '覆盖保存',
      handoffTitle: '自动会话交接',
      handoffDesc: '上下文压力到达阈值时，提醒当前会话写交接单并切换到新会话。比例阈值或 Token 阈值任一达到即触发；Token 阈值设为 0 表示只用比例阈值（不是关闭自动交接）。',
      handoffEnabled: '启用自动交接',
      handoffRatio: '上下文用到多少比例时触发（%）',
      handoffTokens: '上下文达到多少 token 时触发（0 = 关闭此项）',
      handoffCooldown: '两次触发之间至少间隔（秒）',
      handoffSave: '保存交接设置',
      handoffReset: '恢复配置默认值',
      handoffSaved: '交接设置已保存，立即生效。',
      handoffSaveFailed: '保存交接设置失败',
      handoffLoadFailed: '读取交接设置失败',
      handoffLoading: '正在读取交接设置…',
      handoffCurrent: '当前交接单',
      handoffNoCurrent: '当前工作区还没有交接单（projects/session-handoff/current.md 不存在）。',
      handoffDocsFailed: '读取交接单失败。',
      handoffHistory: '历史交接单',
      handoffNoHistory: '暂无历史交接单。',
      aboutTitle: '关于与第三方致谢',
      aboutIntro: '本插件包（dsh-memory-hub-local，中文名「记忆中枢」）整合并改写了以下第三方开源作品，并在指令编辑器设计上参考了 dsh-agent-instructions-editor，在此明确致谢并保留其版权与许可声明：',
      aboutMemoryTitle: '持久记忆：dsh-auto-memory 1.13.0（作者 AskTheWay）',
      aboutMemoryBody: 'MIT 许可。本插件复用并整合了它的记忆后端、memory_* 工具、/api/auto-memory 路由与记忆界面。项目地址：',
      aboutNotesTitle: '本地笔记：@sivancola/dsh-note 0.2.0（作者 Sivan / SivanCola）',
      aboutNotesBody: 'MIT 许可。本插件复用并整合了它的笔记后端、note_* 工具、/api/dsh-note 路由、笔记界面与右侧栏/会话集成。项目地址：',
      aboutInstructionsTitle: '指令编辑器设计参考：dsh-agent-instructions-editor 0.2.6（作者 MaRi23333）',
      aboutInstructionsBody: 'Apache-2.0 AND MIT 许可。本插件的 AGENTS.md 指令编辑器参照其设计实现了与 dsh-agent-instructions 加载器一致的预算显示、同组去重、项目根发现、保存乐观锁与原子写加固；记为独立实现，未复制其代码。项目地址：',
      aboutLocalTitle: '本地新增内容',
      aboutLocalBody: '记忆自检（recall_check）、自动会话交接（handoff_now 与阈值触发）、会话历史检索（session_history_*，基于宿主 sessionQuery）、压缩时点与自动交接前自检提醒、AGENTS.md 指令文件编辑以及本插件的统一界面外壳为本地新增，不来自上述第三方包。',
      aboutLicense: '完整版权与许可文本随包附带于 THIRD-PARTY-NOTICES.md 与 LICENSE。',
      recallToastText: '记忆自检：发现 {missing} 条未记录的技术断言候选，其中 {fresh} 条是新候选。报告已生成。',
      recallToastView: '查看报告',
      recallReportTitle: '记忆自检报告',
      recallReportLoading: '正在读取报告…',
      recallReportFailed: '读取报告失败。',
      recallReportClose: '关闭',
    }

    const HUB_EN = {
      panel: 'Memory Hub',
      title: 'Memory Hub',
      tabMemory: 'Memory',
      tabNotes: 'Notes',
      tabSessions: 'Sessions',
      tabHandoff: 'Handoff',
      tabSettings: 'Settings',
      tabAbout: 'About & Credits',
      memorySettingsHint: 'Auto-include size, write limits and auto-organize settings live in the Settings tab of the Memory page.',
      prefsTitle: 'Memory Hub settings',
      prefsDesc: 'Only general settings without a home tab live here. Memory, notes, sessions, handoff and the data vault each keep their settings in their own tab.',
      prefsMaxBytes: 'Max size of memory auto-included each turn (bytes)',
      prefsEnableUserScope: 'Enable user memories shared across workspaces',
      prefsMinImportance: 'Minimum importance for auto-included memories (0–10)',
      prefsStaleAfterDays: 'Stop auto-including a memory after this many days without updates (0 = off)',
      prefsAutoSummarize: 'Allow manual memory consolidation (off by default; no automatic runs, only when explicitly requested)',
      prefsAutoSummarizeMaxMemories: 'Max new memories per manual consolidate run',
      prefsAutoSummarizeMaxTokens: 'Model output limit per manual consolidate run (tokens)',
      prefsImportSources: 'Directories to import external memories from',
      prefsBodyChars: 'Memory body limit (characters)',
      prefsDescriptionChars: 'Memory description limit (characters)',
      prefsTitleChars: 'Memory title limit (characters)',
      prefsKeywordCount: 'Max keywords per memory',
      prefsKeywordChars: 'Max keyword length (characters)',
      prefsSnapshotLimit: 'Keep old versions before a memory is rewritten (0 = off)',
      prefsCleanupDays: 'Idle cleanup: days without activity to count as idle',
      prefsSessionListLimit: 'Rows per session list page (default)',
      prefsRecallReportLimit: 'Max items listed in a recall report',
      prefsRecallEnabled: 'Master switch for automatic recall checks (runs after every turn, on context compaction, or before automatic handoff; off leaves only manual recall_check)',
      prefsRecallOnTurnEnd: 'Also run the recall check after every turn (on by default; each turn when on)',
      prefsRecallInjectReminder: 'Remind me in the next turn when gaps are found',
      prefsRecallDedupe: 'Within a session, never repeat a reminder already shown',
      prefsAutoWriteEnabled: 'After each turn, write durable conclusions into memory, notes or a skill (off by default; one model call per turn when on)',
      prefsAutoWriteTargets: 'Targets for automatic writes (memory / notes / skills)',
      prefsAutoWriteMaxItems: 'Max entries per run',
      prefsSave: 'Save settings',
      prefsSaved: 'Settings saved and applied.',
      prefsSaveFailed: 'Failed to save settings',
      prefsLoadFailed: 'Failed to load settings',
      prefsLoading: 'Loading settings…',
      prefsReset: 'Reset to defaults',
      prefsNoChanges: 'Nothing changed; nothing to save.',
      prefsSourceOverride: 'Overridden',
      prefsSourceProfile: 'From profile',
      prefsSourceDefault: 'Built-in default',
      prefsResetField: 'Reset to default',
      prefsHandoffEnabled: 'Enable automatic handoff (remind the model to write a handoff and switch sessions at the threshold)',
      prefsHandoffRatio: 'Trigger when this share of context is used (0.01–1; 0.5 = 50%)',
      prefsHandoffTokens: 'Trigger at this many tokens (0 = ratio only)',
      prefsHandoffCooldown: 'Minimum wait between handoff reminders in one session (ms; 600000 = 10 minutes)',
      statusTitle: 'Runtime status (diagnostics)',
      statusIntro: 'Read-only diagnostics: whether modules are really mounted, where settings come from, and the latest handoff / recall / consolidation activity.',
      statusRefresh: 'Refresh status',
      statusLoading: 'Loading runtime status…',
      statusLoadFailed: 'Could not load runtime status',
      statusVersion: 'Version',
      statusModules: 'Mounted modules',
      statusSettings: 'Setting sources',
      statusSettingsValue: 'override {o} · profile {p} · default {d} ({total} total)',
      statusHandoff: 'Handoff',
      statusExtraLlm: 'Extra LLM calls before handoff: {n}',
      statusRecall: 'Recall',
      statusRecallValue: 'auto recall {enabled} · every turn {turnEnd} · before handoff {beforeHandoff}',
      statusMaintenance: 'Memory consolidation',
      statusMaintenanceValue: '{mode} · manual switch {enabled} · per-run limits {maxMemories} items / {maxTokens} tokens',
      statusMaintenanceOn: 'on',
      statusMaintenanceOff: 'off',
      statusManualOnly: 'manual only (memory_consolidate)',
      statusLastHandoff: 'Latest handoff reminder',
      statusLastRecall: 'Latest recall check',
      statusLastConsolidation: 'Latest consolidation',
      statusNone: 'No activity recorded',
      statusLastRecallValue: '{time} · {reason} · missing {missing} / fresh {fresh} · injected {injected}',
      statusLastConsolidationValue: '{time} · {trigger} · {outcome} · candidates {candidates} / written {written}',
      statusYes: 'yes',
      statusNo: 'no',
      prefsMemoryIntro: 'These settings belong to Memory: how much memory is auto-included, write limits, manual consolidation and old-version retention. Every field shows its current source; an overridden field can be reset on its own.',
      prefsSessionsTitle: 'Session settings',
      prefsSessionsIntro: 'These settings belong to Sessions: how many days without activity count as idle, and rows per session list.',
      prefsVaultSettings: 'Backup settings',
      prefsVaultIntro: 'Backup switch and three retention layers. The snapshot minimum covers the newest snapshots (not a total cap). The hourly/daily settings are LOOK-BACK WINDOWS, not backup intervals and not snapshot-creation frequency: within the last N hours/days, keep the newest existing snapshot of each hour/day. The total may exceed the minimum.',
      prefsBackupEnabled: 'Automatic backup & auto-restore (data vault)',
      prefsBackupKeep: 'Minimum recent snapshots to keep',
      prefsBackupHourlyHours: 'Keep 1 per hour: look back (hours; 0 = off)',
      prefsBackupDailyDays: 'Keep 1 per day: look back (days; 0 = off)',
      prefsBackupIntervalMinutes: 'Scheduled backup check interval (minutes; unrelated to look-back)',
      vaultTitle: 'Data vault (backup & restore)',
      vaultDesc: 'By default snapshots memories, notes and the user-global AGENTS.md with SHA-256 checks (set backup.full=true to include sessions, attachments, configs and other system state; caches and plaintext credentials are always excluded) into a per-user data directory outside the DSH install directory and $DSH_HOME: %LOCALAPPDATA%\\dsh-memory-hub\\vault on Windows, ~/Library/Application Support/dsh-memory-hub/vault on macOS, $XDG_DATA_HOME/dsh-memory-hub/vault on Linux. Use the storage location field below to keep it elsewhere, e.g. on another drive. If memory data disappears after a DSH or plugin update, the latest snapshot is restored automatically on startup. The manual Restore only restores memories, notes and global instructions; sessions, settings and other system data are left untouched (full restore requires explicit scope=all).',
      vaultDir: 'Vault directory',
      vaultDirSource: 'Directory source',
      vaultDirSourceConfig: 'profile config',
      vaultDirSourceEnv: 'environment variable DSH_MEMORY_HUB_VAULT_DIR',
      vaultDirSourceDefault: 'default (per-user data directory)',
      vaultDirWritable: 'Writable',
      vaultDirWritableOk: 'yes',
      vaultDirWritableNo: 'no',
      vaultDirWritableUnknown: 'not checked',
      vaultLastError: 'Last error',
      vaultDirEditTitle: 'Storage location',
      vaultDirEditPlaceholder: 'Absolute path; leave empty for the default, e.g. D:\\dsh-memory-hub-backup',
      vaultDirEditHint: 'Saving writes the profile config and reloads the plugin; existing snapshots stay where they are. The target must be writable and must not be inside the memory dir, notes dir, or DSH_HOME.',
      vaultDirSave: 'Save location',
      vaultDirSaved: 'Saved. The plugin is reloading; the new location will appear here shortly.',
      vaultSnapshots: 'Snapshots',
      vaultLatest: 'Latest backup',
      vaultLatestNone: 'No backups yet.',
      vaultLatestLine: '{time} · {reason} · {files} files · {size}',
      vaultLastRestored: 'Last auto-restore: {time}',
      vaultSnapshotNow: 'Back up now',
      vaultVerify: 'Verify latest backup',
      vaultRestore: 'Restore memories, notes & instructions…',
      vaultRestoreConfirm: 'Click again to confirm restoring memories/notes/instructions (current state is snapshotted first; sessions, settings and other system data are not touched)',
      vaultRestoring: 'Restoring…',
      vaultRestored: 'Restored {n} files from the snapshot.',
      vaultSnapshotDone: 'Snapshot created.',
      vaultSnapshotUpToDate: 'Content matches the latest snapshot; nothing to back up.',
      vaultVerifyOk: 'Verification passed: {n} file hashes match.',
      vaultVerifyFailed: 'Verification failed: {n} files differ or are missing.',
      vaultActionFailed: 'Action failed',
      vaultLoading: 'Reading vault status…',
      vaultLoadFailed: 'Could not read vault status',
      settingsNotesTitle: 'Notes settings',
      goMemorySettings: 'Open Memory settings',
      notesUnavailable: 'The notes module is not ready yet.',
      sessionsTitle: 'Session history search',
      sessionsDesc: 'Search what past sessions in this workspace said and did, using the host sessionQuery full-text index. Enter keywords to search, or leave empty to list recent sessions. Click a session to see its matching events or recent content, then click an event to read its full text and neighbours.',
      sessionsScopeLabel: 'Search scope',
      sessionsScopeCwd: 'This workspace',
      sessionsScopeAll: 'All workspaces',
      sessionsPlaceholder: 'Search past sessions…',
      sessionsSearch: 'Search sessions',
      sessionsLoading: 'Searching…',
      sessionsLive: 'live',
      sessionsUntitled: '(untitled)',
      instructionsSaving: 'Saving…',
      sessionsEmpty: 'No matching sessions.',
      sessionsNoRecent: 'This workspace has no past sessions yet.',
      sessionsEventsTitle: 'Matching events',
      sessionsRecentTitle: 'Recent content',
      sessionsEventsEmpty: 'No events to show for this session.',
      sessionsDetailLabel: 'Event content',
      sessionsError: 'Search failed',
      sessionsEventsFailed: 'Failed to read session content',
      sessionsEventsLoading: 'Loading events…',
      sessionsAttach: 'Add to this workspace',
      sessionsAttachBusy: 'Adding…',
      sessionsAttached: 'Added to this workspace.',
      sessionsAttachedTo: 'Added to workspace "{name}"; refresh the sidebar to see the grouping.',
      sessionsAttachFailed: 'Could not add to the workspace',
      sessionsAttachNoCwd: 'There is no working directory in this context, so it cannot be added to a workspace.',
      cleanupTitle: 'Dormant session cleanup',
      cleanupDesc: 'Lists sessions that are not favorited and have had neither conversation activity nor viewing/search for longer than the number of days set in Session settings. Opening a session from the sidebar, or searching/viewing it here, counts as viewed. Tick the sessions and confirm; deletion is permanent and frees the session files and projection cache.',
      cleanupScan: 'Scan dormant sessions',
      cleanupSelectAll: 'Select all',
      cleanupClearSelection: 'Clear selection',
      cleanupScanning: 'Scanning…',
      cleanupEmpty: 'No dormant sessions match.',
      cleanupLastActive: 'Last active',
      cleanupLastViewed: 'Last viewed',
      cleanupNever: 'never recorded',
      cleanupSelected: '{n} session(s) selected',
      cleanupDelete: 'Delete selected…',
      cleanupConfirmDelete: 'Click again to confirm deletion (permanent)',
      cleanupConfirmAgain: 'Click the delete button again to confirm; deletion is permanent.',
      cleanupBusy: 'Deleting…',
      cleanupDone: 'Deleted {n} session(s).',
      cleanupNoneSelected: 'Tick at least one session first.',
      cleanupError: 'Cleanup failed',
      cleanupHint: 'Use session management to un-favorite a session you want to keep; this panel only lists candidates and asks for confirmation.',
      instructionsTitle: 'Session instructions (AGENTS.md)',
      instructionsDesc: 'Edit the instruction files loaded by dsh-agent-instructions: user-global ~/.dsh/AGENTS.md, shared ~/.agents/AGENTS.md, and the workspace chain from project root to this directory (AGENTS.md / CLAUDE.md and their local overlays). Saves are atomic. The default budget is 64 KiB per chain; excess content is truncated or omitted per DSH rules. New sessions pick up changes immediately; the current session needs a successful read of the file (or a new session) to refresh its instruction baseline.',
      instructionsLoading: 'Loading instruction files…',
      instructionsSelectLabel: 'Instruction file to edit',
      instructionsProjectLabel: 'Target workspace (the project chain is computed from it)',
      instructionsProjectCurrent: 'Current session working directory',
      instructionsMissing: ' (not created)',
      instructionsSave: 'Save instruction file',
      instructionsRefresh: 'Reload',
      instructionsSaved: 'Instruction file saved.',
      instructionsSaveFailed: 'Failed to save instruction file',
      instructionsLoadFailed: 'Failed to load instruction files',
      instructionsEmpty: 'No editable instruction files.',
      instructionsNoCwd: 'No working directory in this context, so project instruction files cannot be listed.',
      instructionsBytes: 'bytes',
      instructionsBudget: 'Budget: user-global chain {global} bytes, project chain {project} bytes (each chain capped at {budget} bytes; when over budget the broader files are omitted first)',
      instructionsTooLarge: ' (over 1 MiB, skipped by the loader)',
      instructionsTooLargeNote: 'This file is over 1 MiB; the loader skips it and the editor refuses to modify it.',
      instructionsDedup: ' (content duplicate within its group; the loader keeps only the earlier file)',
      instructionsDedupNote: 'Same trimmed content (SHA-1) as an earlier file in its group; the loader keeps only the earlier one:',
      instructionsConflict: 'The file was changed outside the editor (mtime mismatch), so nothing was written. Reload, or overwrite on purpose.',
      instructionsConflictReload: 'Reload',
      instructionsConflictOverwrite: 'Overwrite',
      handoffTitle: 'Automatic session handoff',
      handoffDesc: 'When context pressure reaches a threshold, the current session is asked to write a handoff note and switch to a new session. Triggering happens when either the ratio threshold or the token threshold is reached; a token threshold of 0 means the ratio threshold alone applies (it does not disable auto-handoff).',
      handoffEnabled: 'Enable automatic handoff',
      handoffRatio: 'Trigger when this share of the context is used (%)',
      handoffTokens: 'Trigger at this many tokens (0 = turn this trigger off)',
      handoffCooldown: 'Minimum wait between two triggers (seconds)',
      handoffSave: 'Save handoff settings',
      handoffReset: 'Reset to profile defaults',
      handoffSaved: 'Handoff settings saved and applied.',
      handoffSaveFailed: 'Failed to save handoff settings',
      handoffLoadFailed: 'Failed to load handoff settings',
      handoffLoading: 'Loading handoff settings…',
      handoffCurrent: 'Current handoff note',
      handoffNoCurrent: 'No handoff note in the current workspace yet (projects/session-handoff/current.md does not exist).',
      handoffDocsFailed: 'Failed to read handoff notes.',
      handoffHistory: 'Handoff history',
      handoffNoHistory: 'No archived handoff notes.',
      aboutTitle: 'About & third-party credits',
      aboutIntro: 'This plugin package (dsh-memory-hub-local, "Memory Hub") integrates and adapts the following third-party open-source works, and follows the design of dsh-agent-instructions-editor for its instruction editor. Their copyrights and license notices are retained below:',
      aboutMemoryTitle: 'Persistent memory: dsh-auto-memory 1.13.0 by AskTheWay',
      aboutMemoryBody: 'MIT License. This plugin reuses and integrates its memory backend, memory_* tools, /api/auto-memory routes and memory UI. Project:',
      aboutNotesTitle: 'Local notes: @sivancola/dsh-note 0.2.0 by Sivan / SivanCola',
      aboutNotesBody: 'MIT License. This plugin reuses and integrates its notes backend, note_* tools, /api/dsh-note routes, notes UI and right-sidebar / conversation integrations. Project:',
      aboutInstructionsTitle: 'Instruction editor design reference: dsh-agent-instructions-editor 0.2.6 by MaRi23333',
      aboutInstructionsBody: 'Apache-2.0 AND MIT. The AGENTS.md instruction editor in this plugin follows its design to match the dsh-agent-instructions loader: budget display, per-group dedup, project-root discovery, optimistic save locking and hardened atomic writes. It is an independent implementation; none of its code was copied. Project:',
      aboutLocalTitle: 'Local additions',
      aboutLocalBody: 'Recall self-check (recall_check), automatic session handoff (handoff_now and threshold triggers), session history search (session_history_*, backed by the host sessionQuery), compaction-point and pre-handoff self-check reminders, AGENTS.md instruction editing, and the unified UI shell of this plugin are local additions, not derived from the third-party packages above.',
      aboutLicense: 'Full copyright and license texts ship with the package in THIRD-PARTY-NOTICES.md and LICENSE.',
      recallToastText: 'Recall check: {missing} unrecorded technical-claim candidates were found, {fresh} of them new. Report generated.',
      recallToastView: 'View report',
      recallReportTitle: 'Recall check report',
      recallReportLoading: 'Loading report…',
      recallReportFailed: 'Could not load the report.',
      recallReportClose: 'Close',
    }

    // 共享的“打开统一面板并定位标签”通道：笔记/设置里的跳转经过这里；
    // 面板尚未挂载时先暂存目标标签，等 HubPage 挂载后消费。
    let hubPendingTab = null
    function hubRequestTab(tab) {
      if (typeof tab !== 'string' || tab === '') return
      hubPendingTab = tab
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('dsh-memory-hub:navigate', { detail: { tab } }))
      }
    }
    function openMemoryHubPanel(ctx, tab) {
      if (tab) hubRequestTab(tab)
      try {
        ctx.layout.selectPanel(HUB_PANEL_ID)
      } catch {}
    }

    const HUB_CSS = `
.mh-root{display:flex;flex-direction:column;width:100%;height:100%;min-height:0;background:var(--dsw-alias-bg-base,#f8f9fb);color:var(--dsw-alias-label-primary,#17222f);}
.mh-top{display:flex;align-items:center;flex-wrap:wrap;gap:6px 16px;padding:10px clamp(14px,2.4cqi,24px);border-bottom:1px solid var(--dsw-alias-border-l1,#dce2ea);background:var(--dsw-alias-bg-layer-1,#fff);}
.mh-title{margin:0;font-size:14px;font-weight:650;letter-spacing:.01em;}
.mh-tabs{display:flex;flex-wrap:wrap;gap:2px;}
.mh-tab{appearance:none;border:0;background:transparent;color:inherit;padding:6px 12px;border-radius:8px;font:inherit;font-size:13px;line-height:1.4;cursor:pointer;opacity:.72;}
.mh-tab:hover{background:var(--dsw-alias-interactive-bg-hover,#edf1f7);opacity:1;}
.mh-tab[aria-selected="true"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#315fb3) 12%,transparent);color:var(--dsw-alias-brand-primary,#315fb3);font-weight:600;opacity:1;}
.mh-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#315fb3);outline-offset:1px;}
.mh-body{position:relative;flex:1 1 auto;min-height:0;display:flex;}
.mh-pane{flex:1 1 auto;width:100%;height:100%;min-height:0;min-width:0;}
.mh-pane>div{width:100%;height:100%;}
.mh-scroll{flex:1 1 auto;width:100%;height:100%;min-height:0;overflow:auto;padding:22px clamp(14px,3cqi,36px) 40px;box-sizing:border-box;}
.mh-card{max-width:920px;margin:0 auto;padding:20px 24px 26px;border:1px solid var(--dsw-alias-border-l1,#dce2ea);border-radius:14px;background:var(--dsw-alias-bg-layer-1,#fff);font-size:13px;line-height:1.6;box-sizing:border-box;}
.mh-card h2{margin:0 0 8px;font-size:16px;font-weight:620;}
.mh-card h3{margin:0 0 4px;font-size:13px;font-weight:620;}
.mh-muted{margin:0 0 10px;color:var(--dsw-alias-label-secondary,#536174);font-size:12px;line-height:1.6;}
.mh-form{display:flex;flex-direction:column;gap:12px;margin:14px 0 4px;}
.mh-field{display:flex;flex-direction:column;gap:5px;font-size:12px;}
.mh-field-label{font-weight:560;}
.mh-input{height:32px;max-width:320px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1,#dce2ea);border-radius:8px;background:var(--dsw-alias-bg-base,#f8f9fb);color:inherit;font:inherit;font-size:13px;}
.mh-check{display:flex;align-items:center;gap:8px;font-size:13px;}
.mh-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:4px;}
.mh-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1,#dce2ea);background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;padding:7px 14px;border-radius:8px;font:inherit;font-size:13px;cursor:pointer;}
.mh-btn-primary{border-color:transparent;background:var(--dsw-alias-brand-primary,#315fb3);color:#fff;}
.mh-btn:disabled{opacity:.55;cursor:default;}
.mh-btn-small{padding:2px 8px;font-size:11px;border-radius:6px;line-height:1.5;}
.mh-field-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:13px;}
.mh-field-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.mh-field-meta{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;}
.mh-badge{display:inline-block;padding:1px 7px;border-radius:999px;font-size:11px;line-height:1.6;border:1px solid var(--dsw-alias-border-l1,#dce2ea);color:var(--dsw-alias-label-secondary,#536174);background:var(--dsw-alias-bg-base,#f8f9fb);}
.mh-badge-override{border-color:#9bb4d8;color:#315fb3;background:rgba(49,95,179,.08);}
.mh-badge-profile{border-color:#c9b47a;color:#7a5b12;background:rgba(201,180,122,.12);}
.mh-status-row{display:flex;gap:10px;align-items:flex-start;padding:5px 0;border-bottom:1px dashed var(--dsw-alias-border-l1,#dce2ea);font-size:12px;line-height:1.55;}
.mh-status-row:last-of-type{border-bottom:0;}
.mh-status-label{flex:0 0 132px;color:var(--dsw-alias-label-secondary,#536174);}
.mh-notice{font-size:12px;color:var(--dsw-alias-label-secondary,#536174);}
.mh-doc{max-height:340px;overflow:auto;margin:8px 0 0;padding:12px 14px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,#eff2f6);font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12px;line-height:1.55;white-space:pre-wrap;word-break:break-word;}
.mh-history{margin:6px 0 0;padding-left:18px;font-size:12px;}
.mh-about-block{padding:12px 0;border-top:1px solid var(--dsw-alias-border-l1,#dce2ea);}
.mh-link{color:var(--dsw-alias-brand-primary,#315fb3);word-break:break-all;}
.mh-section-gap{margin-top:22px;}
.mh-card-gap{margin-top:16px;}
.mh-list{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:6px;}
.mh-list-item{display:flex;flex-direction:column;gap:4px;width:100%;text-align:left;border:1px solid var(--dsw-alias-border-l1,#dce2ea);background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;border-radius:10px;padding:9px 12px;cursor:pointer;font:inherit;font-size:13px;box-sizing:border-box;}
.mh-list-item:hover{background:var(--dsw-alias-interactive-bg-hover,#edf1f7);}
.mh-list-item-active{border-color:var(--dsw-alias-brand-primary,#315fb3);}
.mh-list-title{font-weight:600;font-size:13px;line-height:1.4;}
.mh-list-meta{font-size:11px;color:var(--dsw-alias-label-secondary,#536174);}
.mh-list-snippet{font-size:12px;color:var(--dsw-alias-label-secondary,#536174);line-height:1.5;word-break:break-word;}
.mh-search{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:6px;}
.mh-input-wide{flex:1 1 280px;max-width:none;}
.mh-subsection{margin-top:16px;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l1,#dce2ea);}
.mh-subsection h3{margin:0 0 6px;font-size:13px;font-weight:620;}
.mh-event-list{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:4px;max-height:300px;overflow:auto;}
.mh-event-item{display:block;width:100%;text-align:left;border:0;background:transparent;color:inherit;padding:6px 8px;border-radius:8px;cursor:pointer;font:inherit;font-size:12px;line-height:1.5;word-break:break-word;}
.mh-event-item:hover{background:var(--dsw-alias-interactive-bg-hover,#edf1f7);}
.mh-error{color:#c0392b;font-size:12px;margin:8px 0 0;}
.mh-select{height:32px;max-width:100%;padding:0 8px;border:1px solid var(--dsw-alias-border-l1,#dce2ea);border-radius:8px;background:var(--dsw-alias-bg-base,#f8f9fb);color:inherit;font:inherit;font-size:12px;}
.mh-textarea{width:100%;min-height:240px;resize:vertical;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1,#dce2ea);border-radius:10px;background:var(--dsw-alias-bg-base,#f8f9fb);color:inherit;font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12px;line-height:1.55;box-sizing:border-box;}
`

    function injectHubCss() {
      if (typeof document === 'undefined') return () => {}
      const previous = document.querySelector('style[data-plugin-css="dsh-memory-hub/panel.css"]')
      if (previous && typeof previous.remove === 'function') previous.remove()
      const tag = document.createElement('style')
      tag.dataset.plugin = 'dsh-memory-hub'
      tag.dataset.pluginCss = 'dsh-memory-hub/panel.css'
      tag.textContent = HUB_CSS
      document.head.appendChild(tag)
      return () => {
        if (typeof tag.remove === 'function') tag.remove()
      }
    }

    function HubPanelIcon(props) {
      const size = typeof props?.size === 'number' ? props.size : 18
      const color = props?.active ? 'var(--dsw-alias-brand-primary)' : 'currentColor'
      return createEl(
        'span',
        { style: { display: 'inline-flex', color } },
        createEl(
          'svg',
          {
            width: size,
            height: size,
            viewBox: '0 0 24 24',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.7,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            'aria-hidden': true,
          },
          createEl('path', { d: 'M12 6.2C10.4 5 8.3 4.3 5.5 4.3H4v13.4h1.5c2.8 0 4.9.7 6.5 1.9' }),
          createEl('path', { d: 'M12 6.2c1.6-1.2 3.7-1.9 6.5-1.9H20v13.4h-1.5c-2.8 0-4.9.7-6.5 1.9' }),
          createEl('path', { d: 'M12 6.2v13.4' }),
        ),
      )
    }

    function HandoffPanel({ t, hub }) {
      const [docs, setDocs] = React.useState(null)

      React.useEffect(() => {
        let cancelled = false
        const run = async () => {
          try {
            const cwd = hub.currentCwd ? hub.currentCwd() : undefined
            let url = '/api/memory-hub/handoff?view=full'
            if (typeof cwd === 'string' && cwd !== '') url += '&cwd=' + encodeURIComponent(cwd)
            const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' })
            if (!res.ok) throw new Error('HTTP ' + res.status)
            const data = await res.json()
            if (!cancelled) setDocs(data.handoff || null)
          } catch {
            if (!cancelled) setDocs({ error: true })
          }
        }
        run()
        return () => { cancelled = true }
      }, [hub])

      const currentDoc = docs && docs.current
        ? createEl('pre', { className: 'mh-doc' }, docs.current)
        : createEl('p', { className: 'mh-muted' }, docs && docs.error ? t('handoffDocsFailed') : t('handoffNoCurrent'))

      const historyList = docs && Array.isArray(docs.history) && docs.history.length > 0
        ? createEl(
            'ul',
            { className: 'mh-history' },
            docs.history.map((item) => createEl('li', { key: item.name }, item.name)),
          )
        : createEl('p', { className: 'mh-muted' }, t('handoffNoHistory'))

      return createEl(
        'div',
        { className: 'mh-scroll' },
        createEl(
          'section',
          { className: 'mh-card' },
          createEl('h2', null, t('handoffTitle')),
          createEl('p', { className: 'mh-muted' }, t('handoffDesc')),
          // v2.1.0：交接设置与其它运行时可调项共用同一个 HubPrefsPanel（只提交改动的字段，逐字段可恢复）。
          createEl(HubPrefsPanel, { t, keys: PREF_GROUPS.handoff }),
          createEl('h2', { className: 'mh-section-gap' }, t('handoffCurrent')),
          currentDoc,
          createEl('h2', { className: 'mh-section-gap' }, t('handoffHistory')),
          historyList,
        ),
      )
    }

    function hubFormatTime(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
      try { return new Date(ms).toLocaleString() } catch { return '' }
    }

    function SessionsPanel({ t, hub }) {
      const [query, setQuery] = React.useState('')
      const [items, setItems] = React.useState(null)
      const [loading, setLoading] = React.useState(false)
      const [error, setError] = React.useState('')
      const [active, setActive] = React.useState(null)
      const [events, setEvents] = React.useState(null)
      const [eventsLoading, setEventsLoading] = React.useState(false)
      const [eventsError, setEventsError] = React.useState('')
      const [detail, setDetail] = React.useState(null)
      const [detailLoading, setDetailLoading] = React.useState(false)
      const [detailError, setDetailError] = React.useState('')
      const [attachBusy, setAttachBusy] = React.useState(false)
      const [attachNotice, setAttachNotice] = React.useState('')
      const [attachError, setAttachError] = React.useState('')
      // —— 闲置会话清理（30 天未收藏、无活动、无查看）——
      const [cleanupItems, setCleanupItems] = React.useState(null)
      const [cleanupLoading, setCleanupLoading] = React.useState(false)
      const [cleanupError, setCleanupError] = React.useState('')
      const [cleanupSelected, setCleanupSelected] = React.useState({})
      const [cleanupBusy, setCleanupBusy] = React.useState(false)
      const [cleanupConfirm, setCleanupConfirm] = React.useState(false)
      const [cleanupNotice, setCleanupNotice] = React.useState('')
      // 检索范围：默认只查当前工作区；「全部工作区」不传 cwd，宿主侧本就支持不传即不限。
      const [scope, setScope] = React.useState('cwd')
      const cwd = typeof hub.currentCwd === 'function' ? hub.currentCwd() : ''
      const cwdPart = scope === 'all'
        ? ''
        : typeof cwd === 'string' && cwd !== '' ? '&cwd=' + encodeURIComponent(cwd) : ''

      const loadSessions = async (q) => {
        setLoading(true)
        setError('')
        try {
          let url = '/api/memory-hub/sessions?limit=12' + cwdPart
          if (q !== '') url += '&q=' + encodeURIComponent(q)
          const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          setItems(data.items || [])
        } catch (errorValue) {
          setError(t('sessionsError') + '：' + (errorValue && errorValue.message ? errorValue.message : String(errorValue)))
          setItems([])
        } finally {
          setLoading(false)
        }
      }

      React.useEffect(() => { loadSessions('') }, [cwdPart])

      const submit = (event) => {
        event.preventDefault()
        setActive(null)
        setEvents(null)
        setDetail(null)
        setDetailError('')
        loadSessions(query.trim())
      }

      const openSession = async (item) => {
        const q = query.trim()
        setActive(item)
        setEvents(null)
        setEventsError('')
        setDetail(null)
        setDetailError('')
        setEventsLoading(true)
        try {
          const sid = encodeURIComponent(item.id)
          const url = q !== ''
            ? '/api/memory-hub/sessions/events?sessionId=' + sid + '&q=' + encodeURIComponent(q) + '&limit=20' + cwdPart
            : '/api/memory-hub/sessions/recent?sessionId=' + sid + '&limit=15' + cwdPart
          const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          setEvents(q !== '' ? (data.items || []) : (data.events || []))
        } catch (errorValue) {
          setEventsError(t('sessionsEventsFailed') + '：' + (errorValue && errorValue.message ? errorValue.message : String(errorValue)))
          setEvents([])
        } finally {
          setEventsLoading(false)
        }
      }

      const openEvent = async (item, ev) => {
        setDetail(null)
        setDetailError('')
        setDetailLoading(true)
        try {
          const url = '/api/memory-hub/sessions/read?sessionId=' + encodeURIComponent(item.id) +
            '&seq=' + encodeURIComponent(String(ev.seq)) + cwdPart
          const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          setDetail(data)
        } catch (errorValue) {
          setDetailError(t('sessionsEventsFailed') + '：' + (errorValue && errorValue.message ? errorValue.message : String(errorValue)))
        } finally {
          setDetailLoading(false)
        }
      }

      const attachSession = async () => {
        const target = active
        if (!target || attachBusy) return
        if (typeof cwd !== 'string' || cwd === '') {
          setAttachNotice('')
          setAttachError(t('sessionsAttachNoCwd'))
          return
        }
        setAttachBusy(true)
        setAttachNotice('')
        setAttachError('')
        try {
          const res = await fetch('/api/memory-hub/handoff', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ action: 'attach', cwd, sessionId: target.id }),
          })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          setAttachNotice(
            data.workspaceTitle
              ? t('sessionsAttachedTo').replace('{name}', data.workspaceTitle)
              : t('sessionsAttached'),
          )
        } catch (errorValue) {
          setAttachError(
            t('sessionsAttachFailed') + '：' + (errorValue && errorValue.message ? errorValue.message : String(errorValue)),
          )
        } finally {
          setAttachBusy(false)
        }
      }

      const scanCleanup = async () => {
        setCleanupLoading(true)
        setCleanupError('')
        setCleanupNotice('')
        setCleanupConfirm(false)
        try {
          const res = await fetch('/api/memory-hub/sessions/cleanup', { credentials: 'same-origin', cache: 'no-store' })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          setCleanupItems(Array.isArray(data.items) ? data.items : [])
          setCleanupSelected({})
        } catch (errorValue) {
          setCleanupError(t('cleanupError') + '：' + (errorValue && errorValue.message ? errorValue.message : String(errorValue)))
          setCleanupItems([])
        } finally {
          setCleanupLoading(false)
        }
      }

      const toggleCleanup = (id) => {
        setCleanupConfirm(false)
        setCleanupSelected((prev) => {
          const next = Object.assign({}, prev)
          if (next[id]) delete next[id]
          else next[id] = true
          return next
        })
      }

      // 全选 / 取消全选：只对当前扫描出的候选生效。有任何一条未勾选就是「全选」，已全选时按钮变为「取消全选」。
      const allSelected = Array.isArray(cleanupItems) && cleanupItems.length > 0
        && cleanupItems.every((item) => cleanupSelected[item.id] === true)
      const toggleAllCleanup = () => {
        setCleanupConfirm(false)
        if (allSelected) {
          setCleanupSelected({})
          return
        }
        const next = {}
        for (const item of cleanupItems ?? []) next[item.id] = true
        setCleanupSelected(next)
      }

      const deleteCleanup = async () => {
        const ids = Object.keys(cleanupSelected).filter((id) => cleanupSelected[id])
        if (ids.length === 0) {
          setCleanupError(t('cleanupNoneSelected'))
          return
        }
        if (cleanupConfirm !== true) {
          setCleanupConfirm(true)
          setCleanupNotice(t('cleanupConfirmAgain'))
          return
        }
        setCleanupBusy(true)
        setCleanupError('')
        setCleanupNotice('')
        try {
          const res = await fetch('/api/memory-hub/sessions/cleanup', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ sessionIds: ids }),
          })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          setCleanupNotice(t('cleanupDone').replace('{n}', String(data.purged !== undefined ? data.purged : ids.length)))
          setCleanupConfirm(false)
          await scanCleanup()
        } catch (errorValue) {
          setCleanupError(t('cleanupError') + '：' + (errorValue && errorValue.message ? errorValue.message : String(errorValue)))
          setCleanupConfirm(false)
        } finally {
          setCleanupBusy(false)
        }
      }

      const results = items === null
        ? null
        : items.length === 0
          ? createEl('p', { className: 'mh-muted' }, query.trim() !== '' ? t('sessionsEmpty') : t('sessionsNoRecent'))
          : createEl('ul', { className: 'mh-list' }, items.map((item) => createEl(
              'li',
              { key: item.id },
              createEl(
                'button',
                {
                  type: 'button',
                  className: 'mh-list-item' + (active && active.id === item.id ? ' mh-list-item-active' : ''),
                  onClick: () => openSession(item),
                },
                createEl('span', { className: 'mh-list-title' }, (item.title || t('sessionsUntitled')) + (item.live ? ' · ' + t('sessionsLive') : '')),
                createEl('span', { className: 'mh-list-meta' }, item.id + ' · ' + hubFormatTime(item.createdAt)),
                item.bestMatch && item.bestMatch.snippet
                  ? createEl('span', { className: 'mh-list-snippet' }, item.bestMatch.snippet)
                  : null,
              ),
            )))

      let sessionView = null
      if (active) {
        let body
        if (eventsLoading) body = createEl('p', { className: 'mh-muted' }, t('sessionsEventsLoading'))
        else if (eventsError !== '') body = createEl('p', { className: 'mh-error' }, eventsError)
        else if (!events || events.length === 0) body = createEl('p', { className: 'mh-muted' }, t('sessionsEventsEmpty'))
        else {
          body = createEl('ul', { className: 'mh-event-list' }, events.map((ev) => createEl(
            'li',
            { key: String(ev.seq) + ':' + ev.type },
            createEl(
              'button',
              { type: 'button', className: 'mh-event-item', onClick: () => openEvent(active, ev) },
              createEl('div', { className: 'mh-list-meta' }, 'seq=' + ev.seq + ' · ' + ev.type + ' · ' + hubFormatTime(ev.time)),
              createEl('div', null, String(ev.snippet !== undefined ? ev.snippet : ev.text || '').slice(0, 300)),
            ),
          )))
        }
        sessionView = createEl(
          'div',
          { className: 'mh-subsection' },
          createEl('h3', null, (active.title || active.id) + ' · ' + (query.trim() !== '' ? t('sessionsEventsTitle') : t('sessionsRecentTitle'))),
          createEl(
            'div',
            { className: 'mh-actions' },
            createEl(
              'button',
              { type: 'button', className: 'mh-btn', disabled: attachBusy, onClick: () => attachSession() },
              attachBusy ? t('sessionsAttachBusy') : t('sessionsAttach'),
            ),
          ),
          attachNotice !== '' ? createEl('p', { className: 'mh-notice' }, attachNotice) : null,
          attachError !== '' ? createEl('p', { className: 'mh-error' }, attachError) : null,
          body,
          detailLoading ? createEl('p', { className: 'mh-muted' }, t('sessionsEventsLoading')) : null,
          detailError !== '' ? createEl('p', { className: 'mh-error' }, detailError) : null,
          detail
            ? createEl(
                'div',
                { className: 'mh-subsection' },
                createEl('h3', null, t('sessionsDetailLabel') + ' · seq=' + detail.target.seq + ' · ' + detail.target.type + ' · ' + hubFormatTime(detail.target.time)),
                createEl('pre', { className: 'mh-doc' }, detail.target.text),
              )
            : null,
        )
      }

      const cleanupList = cleanupItems === null
        ? null
        : cleanupItems.length === 0
          ? createEl('p', { className: 'mh-muted' }, t('cleanupEmpty'))
          : createEl('ul', { className: 'mh-list' }, cleanupItems.map((item) => createEl(
              'li',
              { key: item.id },
              createEl(
                'label',
                { className: 'mh-list-item', style: { cursor: 'pointer' } },
                createEl('input', {
                  type: 'checkbox',
                  checked: cleanupSelected[item.id] === true,
                  onChange: () => toggleCleanup(item.id),
                }),
                createEl('span', { className: 'mh-list-title' }, (item.title || t('sessionsUntitled')) + ' · ' + item.id),
                createEl(
                  'span',
                  { className: 'mh-list-meta' },
                  t('cleanupLastActive') + ' ' + hubFormatTime(item.lastActiveAt) +
                    ' · ' + t('cleanupLastViewed') + ' ' + (item.lastViewedAt ? hubFormatTime(item.lastViewedAt) : t('cleanupNever')) +
                    (item.bytes ? ' · ' + Math.round(item.bytes / 1024) + ' KB' : ''),
                ),
              ),
            )))
      const selectedCount = Object.keys(cleanupSelected).filter((id) => cleanupSelected[id]).length
      const cleanupCard = createEl(
        'section',
        { className: 'mh-card' },
        createEl('h2', null, t('cleanupTitle')),
        createEl('p', { className: 'mh-muted' }, t('cleanupDesc')),
        createEl(
          'div',
          { className: 'mh-actions' },
          createEl('button', { type: 'button', className: 'mh-btn', disabled: cleanupLoading, onClick: scanCleanup }, cleanupLoading ? t('cleanupScanning') : t('cleanupScan')),
          createEl(
            'button',
            {
              type: 'button',
              className: 'mh-btn',
              disabled: cleanupLoading || !Array.isArray(cleanupItems) || cleanupItems.length === 0,
              onClick: toggleAllCleanup,
            },
            allSelected ? t('cleanupClearSelection') : t('cleanupSelectAll'),
          ),
          createEl(
            'button',
            { type: 'button', className: 'mh-btn mh-btn-primary', disabled: cleanupBusy || selectedCount === 0, onClick: deleteCleanup },
            cleanupBusy ? t('cleanupBusy') : (cleanupConfirm ? t('cleanupConfirmDelete') : t('cleanupDelete')),
          ),
        ),
        cleanupNotice !== '' ? createEl('p', { className: 'mh-notice' }, cleanupNotice) : null,
        cleanupError !== '' ? createEl('p', { className: 'mh-error' }, cleanupError) : null,
        selectedCount > 0 ? createEl('p', { className: 'mh-muted' }, t('cleanupSelected').replace('{n}', String(selectedCount))) : null,
        cleanupList,
        createEl('p', { className: 'mh-muted' }, t('cleanupHint')),
      )

      return createEl(
        'div',
        { className: 'mh-scroll' },
        createEl(
          'section',
          { className: 'mh-card' },
          createEl('h2', null, t('sessionsTitle')),
          createEl('p', { className: 'mh-muted' }, t('sessionsDesc')),
          createEl(
            'form',
            { className: 'mh-search', onSubmit: submit },
            createEl('input', {
              className: 'mh-input mh-input-wide',
              type: 'search',
              value: query,
              placeholder: t('sessionsPlaceholder'),
              disabled: loading,
              onChange: (event) => setQuery(event.target.value),
            }),
            createEl(
              'select',
              {
                className: 'mh-select',
                value: scope,
                disabled: loading,
                'aria-label': t('sessionsScopeLabel'),
                onChange: (event) => {
                  setScope(event.target.value === 'all' ? 'all' : 'cwd')
                  setActive(null)
                  setEvents(null)
                  setDetail(null)
                },
              },
              createEl('option', { value: 'cwd' }, t('sessionsScopeCwd')),
              createEl('option', { value: 'all' }, t('sessionsScopeAll')),
            ),
            createEl('button', { type: 'submit', className: 'mh-btn mh-btn-primary', disabled: loading }, loading ? t('sessionsLoading') : t('sessionsSearch')),
          ),
          error !== '' ? createEl('p', { className: 'mh-error' }, error) : null,
          results,
          sessionView,
        ),
        cleanupCard,
        createEl(
          'details',
          { className: 'mh-card mh-card-gap' },
          createEl('summary', { style: { cursor: 'pointer', fontWeight: 620 } }, t('prefsSessionsTitle')),
          createEl(HubPrefsPanel, { t, keys: PREF_GROUPS.sessions, intro: t('prefsSessionsIntro') }),
        ),
      )
    }

    function InstructionsEditor({ t, hub }) {
      const [items, setItems] = React.useState(null)
      const [budget, setBudget] = React.useState({ budgetBytes: 0, globalBytes: 0, projectBytes: 0 })
      const [selected, setSelected] = React.useState('')
      const [draft, setDraft] = React.useState('')
      const [loading, setLoading] = React.useState(false)
      const [saving, setSaving] = React.useState(false)
      const [status, setStatus] = React.useState('')
      const [error, setError] = React.useState('')
      const [conflict, setConflict] = React.useState(null)
      const [projects, setProjects] = React.useState([])
      const cwd = typeof hub.currentCwd === 'function' ? hub.currentCwd() : ''
      const [targetCwd, setTargetCwd] = React.useState(cwd)
      React.useEffect(() => { setTargetCwd(cwd) }, [cwd])
      const effectiveCwd = targetCwd !== '' ? targetCwd : cwd

      const applyData = (data, preferredPath) => {
        const list = data.items || []
        setItems(list)
        setProjects(Array.isArray(data.projects) ? data.projects : [])
        setBudget({
          budgetBytes: Number(data.budgetBytes) || 0,
          globalBytes: Number(data.globalBytes) || 0,
          projectBytes: Number(data.projectBytes) || 0,
        })
        const baseCwd = effectiveCwd
        const cwdAgents = typeof baseCwd === 'string' && baseCwd !== ''
          ? baseCwd.replace(/[\\/]+$/, '') + (baseCwd.includes('\\') ? '\\' : '/') + 'AGENTS.md'
          : ''
        const wanted = preferredPath || selected || cwdAgents
        let found = cwdAgents !== '' && wanted === cwdAgents
          ? list.find((entry) => entry.path === cwdAgents)
          : list.find((entry) => entry.path === wanted)
        if (!found && wanted !== '') found = list.find((entry) => entry.path.toLowerCase() === String(wanted).toLowerCase())
        if (!found) found = list.find((entry) => entry.scope === 'project' && entry.path.toLowerCase().endsWith('agents.md')) || list[0]
        if (found) {
          setSelected(found.path)
          setDraft(found.content || '')
        } else {
          setSelected('')
          setDraft('')
        }
      }

      const load = async (preferredPath) => {
        const baseCwd = effectiveCwd
        if (baseCwd === '') {
          setItems([])
          setError(t('instructionsNoCwd'))
          return
        }
        setLoading(true)
        setError('')
        setStatus('')
        setConflict(null)
        try {
          const res = await fetch('/api/memory-hub/instructions?cwd=' + encodeURIComponent(baseCwd), { credentials: 'same-origin', cache: 'no-store' })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          applyData(data, preferredPath)
        } catch (errorValue) {
          setError(t('instructionsLoadFailed') + '：' + (errorValue && errorValue.message ? errorValue.message : String(errorValue)))
          setItems([])
        } finally {
          setLoading(false)
        }
      }

      React.useEffect(() => { load('') }, [effectiveCwd])

      const choose = (path) => {
        const entry = (items || []).find((item) => item.path === path)
        setSelected(path)
        setDraft(entry ? entry.content || '' : '')
        setStatus('')
        setError('')
        setConflict(null)
      }

      const save = async (force) => {
        if (selected === '' || saving) return
        setSaving(true)
        setStatus('')
        setError('')
        setConflict(null)
        try {
          const entry = (items || []).find((item) => item.path === selected)
          const payload = { cwd: effectiveCwd, path: selected, content: draft }
          if (!force) payload.expectedMtimeMs = entry && entry.exists ? entry.mtimeMs : null
          const res = await fetch('/api/memory-hub/instructions', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify(payload),
          })
          const data = await res.json()
          if (res.status === 409) {
            setConflict({ exists: data.exists, bytes: data.bytes, mtimeMs: data.mtimeMs })
            setError(t('instructionsConflict'))
            return
          }
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          await load(selected)
          setStatus(t('instructionsSaved'))
        } catch (errorValue) {
          setError(t('instructionsSaveFailed') + '：' + (errorValue && errorValue.message ? errorValue.message : String(errorValue)))
        } finally {
          setSaving(false)
        }
      }

      let bytes = draft.length
      try {
        if (typeof TextEncoder !== 'undefined') bytes = new TextEncoder().encode(draft).length
      } catch {}

      const current = (items || []).find((item) => item.path === selected) || null
      const budgetNote = budget.budgetBytes > 0
        ? t('instructionsBudget')
            .replace('{global}', String(budget.globalBytes))
            .replace('{project}', String(budget.projectBytes))
            .replace('{budget}', String(budget.budgetBytes))
        : ''

      if (items === null) {
        return createEl('p', { className: 'mh-muted' }, t('instructionsLoading'))
      }
      if (items.length === 0) {
        return createEl('p', { className: 'mh-muted' }, error !== '' ? error : t('instructionsEmpty'))
      }
      return createEl(
        'div',
        null,
        projects.length > 0
          ? createEl(
              'label',
              { className: 'mh-field' },
              createEl('span', { className: 'mh-field-label' }, t('instructionsProjectLabel')),
              createEl(
                'select',
                {
                  className: 'mh-select',
                  value: effectiveCwd,
                  disabled: loading || saving,
                  onChange: (event) => {
                    setTargetCwd(event.target.value)
                    setSelected('')
                    setDraft('')
                    setStatus('')
                    setError('')
                  },
                },
                createEl('option', { key: '__cwd', value: cwd }, t('instructionsProjectCurrent')),
                projects
                  .filter((project) => project.path !== cwd)
                  .map((project) => createEl('option', { key: project.path, value: project.path }, project.title + ' — ' + project.path)),
              ),
            )
          : null,
        createEl(
          'label',
          { className: 'mh-field' },
          createEl('span', { className: 'mh-field-label' }, t('instructionsSelectLabel')),
          createEl(
            'select',
            {
              className: 'mh-select',
              value: selected,
              disabled: loading || saving,
              onChange: (event) => choose(event.target.value),
            },
            items.map((entry) => createEl(
              'option',
              { key: entry.path, value: entry.path },
              entry.label
                + (entry.exists ? '' : t('instructionsMissing'))
                + (entry.tooLarge ? t('instructionsTooLarge') : '')
                + (entry.dedupWith ? t('instructionsDedup') : ''),
            )),
          ),
        ),
        createEl(
          'div',
          { className: 'mh-actions', style: { margin: '10px 0 8px' } },
          createEl('button', { type: 'button', className: 'mh-btn', disabled: loading || saving, onClick: () => load(selected) }, t('instructionsRefresh')),
        ),
        current && current.dedupWith
          ? createEl('p', { className: 'mh-muted' }, t('instructionsDedupNote') + ' ' + current.dedupWith)
          : null,
        current && current.tooLarge
          ? createEl('p', { className: 'mh-error' }, t('instructionsTooLargeNote'))
          : null,
        budgetNote !== '' ? createEl('p', { className: 'mh-muted' }, budgetNote) : null,
        createEl('textarea', {
          className: 'mh-textarea',
          value: draft,
          spellCheck: false,
          disabled: loading || saving || (current !== null && current.tooLarge),
          onChange: (event) => setDraft(event.target.value),
        }),
        createEl(
          'div',
          { className: 'mh-actions' },
          createEl('button', { type: 'button', className: 'mh-btn mh-btn-primary', disabled: loading || saving || selected === '', onClick: () => save(false) }, saving ? t('instructionsSaving') : t('instructionsSave')),
          createEl('span', { className: 'mh-list-meta' }, bytes + ' ' + t('instructionsBytes')),
          status !== '' ? createEl('span', { className: 'mh-notice', role: 'status' }, status) : null,
        ),
        conflict !== null
          ? createEl(
              'div',
              { className: 'mh-actions' },
              createEl('button', { type: 'button', className: 'mh-btn', disabled: loading || saving, onClick: () => load(selected) }, t('instructionsConflictReload')),
              createEl('button', { type: 'button', className: 'mh-btn', disabled: loading || saving, onClick: () => save(true) }, t('instructionsConflictOverwrite')),
            )
          : null,
        error !== '' ? createEl('p', { className: 'mh-error' }, error) : null,
      )
    }

    function AboutPanel({ t }) {
      const block = (titleKey, bodyKey, href) => createEl(
        'div',
        { className: 'mh-about-block' },
        createEl('h3', null, t(titleKey)),
        createEl(
          'p',
          { className: 'mh-muted' },
          t(bodyKey) + ' ',
          href
            ? createEl('a', { className: 'mh-link', href, target: '_blank', rel: 'noopener noreferrer' }, href)
            : null,
        ),
      )
      return createEl(
        'div',
        { className: 'mh-scroll' },
        createEl(
          'section',
          { className: 'mh-card' },
          createEl('h2', null, t('aboutTitle')),
          createEl('p', { className: 'mh-muted' }, t('aboutIntro')),
          block('aboutMemoryTitle', 'aboutMemoryBody', 'https://github.com/AskTheWay/dsh-auto-memory'),
          block('aboutNotesTitle', 'aboutNotesBody', 'https://github.com/SivanCola/dsh-note'),
          block('aboutInstructionsTitle', 'aboutInstructionsBody', 'https://github.com/MaRi23333/dsh-agent-instructions-editor'),
          block('aboutLocalTitle', 'aboutLocalBody', null),
          createEl('p', { className: 'mh-muted' }, t('aboutLicense')),
        ),
      )
    }

    const PREF_GROUPS = {
      memory: [
        'maxBytes', 'enableUserScope', 'minImportance', 'staleAfterDays', 'autoSummarize', 'autoSummarizeMaxMemories', 'autoSummarizeMaxTokens', 'importSources',
        'memoryBodyChars', 'memoryDescriptionChars', 'memoryTitleChars', 'memoryKeywordCount', 'memoryKeywordChars',
        'snapshotLimit',
      ],
      handoff: ['handoffEnabled', 'handoffThresholdRatio', 'handoffThresholdTokens', 'handoffCooldownMs'],
      sessions: ['cleanupDays', 'sessionListLimit'],
      vault: ['backupEnabled', 'backupKeep', 'backupHourlyHours', 'backupDailyDays', 'backupIntervalMinutes'],
      general: ['recallReportLimit', 'recallEnabled', 'recallOnTurnEnd', 'recallInjectReminder', 'recallDedupe', 'autoWriteEnabled', 'autoWriteTargets', 'autoWriteMaxItems'],
    }
    const PREF_ORDER = Object.values(PREF_GROUPS).flat()

    function prefsEqual(a, b) {
      if (Array.isArray(a) || Array.isArray(b)) {
        return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => item === b[index])
      }
      return a === b
    }

    function HubPrefsPanel({ t, keys = PREF_ORDER, intro = '' }) {
      const fieldKeys = Array.isArray(keys) ? keys : PREF_ORDER
      const [fields, setFields] = React.useState(null)
      const [draft, setDraft] = React.useState(null)
      const [baseline, setBaseline] = React.useState(null)
      const [sources, setSources] = React.useState({})
      const [defaults, setDefaults] = React.useState({})
      const [overrides, setOverrides] = React.useState({})
      const [notice, setNotice] = React.useState('')
      const [busy, setBusy] = React.useState(false)

      const applySnapshot = (data, options = {}) => {
        const onlyKeys = Array.isArray(options.onlyKeys) ? options.onlyKeys : null
        if (options.clearNotice) setNotice('')
        if (data.fields) setFields(data.fields)
        setDefaults(data.defaults || {})
        setSources(data.sources || {})
        setOverrides(data.overrides || {})
        setBaseline((prev) => {
          const next = prev ? { ...prev } : {}
          const values = data.values || {}
          if (onlyKeys) {
            for (const key of onlyKeys) if (Object.prototype.hasOwnProperty.call(values, key)) next[key] = values[key]
          } else {
            for (const key of Object.keys(values)) next[key] = values[key]
          }
          return next
        })
        setDraft((prev) => {
          const values = data.values || {}
          if (onlyKeys && prev) {
            const next = { ...prev }
            for (const key of onlyKeys) if (Object.prototype.hasOwnProperty.call(values, key)) next[key] = values[key]
            return next
          }
          return { ...values }
        })
      }

      React.useEffect(() => {
        let cancelled = false
        const run = async () => {
          try {
            const res = await fetch('/api/memory-hub/settings', { credentials: 'same-origin', cache: 'no-store' })
            if (!res.ok) throw new Error('HTTP ' + res.status)
            const data = await res.json()
            if (cancelled || data.ok !== true) return
            setFields(data.fields || null)
            setDefaults(data.defaults || {})
            setSources(data.sources || {})
            setOverrides(data.overrides || {})
            const values = data.values ? { ...data.values } : {}
            setBaseline(values)
            setDraft({ ...values })
          } catch {
            if (!cancelled) setNotice(t('prefsLoadFailed'))
          }
        }
        run()
        return () => { cancelled = true }
      }, [t])

      const post = async (patch) => {
        if (busy) return null
        setBusy(true)
        setNotice('')
        try {
          const res = await fetch('/api/memory-hub/settings', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ patch }),
          })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          return data
        } catch (error) {
          setNotice(t('prefsSaveFailed') + '：' + (error && error.message ? error.message : String(error)))
          return null
        } finally {
          setBusy(false)
        }
      }

      // 只提交与载入基线不同、且属于本面板的字段；其他面板的字段绝不连带写入。
      const saveDraft = async () => {
        if (draft === null || baseline === null) return
        const patch = {}
        for (const key of fieldKeys) {
          if (!Object.prototype.hasOwnProperty.call(draft, key) || !Object.prototype.hasOwnProperty.call(baseline, key)) continue
          if (!prefsEqual(draft[key], baseline[key])) patch[key] = draft[key]
        }
        if (Object.keys(patch).length === 0) {
          setNotice(t('prefsNoChanges'))
          return
        }
        const data = await post(patch)
        if (data === null) return
        applySnapshot(data)
        setNotice(t('prefsSaved'))
      }

      // 逐字段恢复默认：立即只对这一个 key 发 null；保留本面板其他未保存改动。
      const resetField = async (key) => {
        const data = await post({ [key]: null })
        if (data === null) return
        applySnapshot(data, { onlyKeys: [key] })
        setNotice(t('prefsSaved'))
      }

      // 恢复本组：只把本面板里当前有覆盖的 key 置 null，不碰其他分组的覆盖值。
      const resetGroup = async () => {
        const patch = {}
        for (const key of fieldKeys) {
          if (Object.prototype.hasOwnProperty.call(overrides, key)) patch[key] = null
        }
        if (Object.keys(patch).length === 0) {
          setNotice(t('prefsNoChanges'))
          return
        }
        const data = await post(patch)
        if (data === null) return
        applySnapshot(data, { onlyKeys: fieldKeys })
        setNotice(t('prefsSaved'))
      }

      if (fields === null || draft === null || baseline === null) {
        return createEl('p', { className: 'mh-muted' }, notice !== '' ? notice : t('prefsLoading'))
      }

      const labelFor = (key) => ({
        maxBytes: t('prefsMaxBytes'),
        enableUserScope: t('prefsEnableUserScope'),
        minImportance: t('prefsMinImportance'),
        staleAfterDays: t('prefsStaleAfterDays'),
        autoSummarize: t('prefsAutoSummarize'),
        autoSummarizeMaxMemories: t('prefsAutoSummarizeMaxMemories'),
        autoSummarizeMaxTokens: t('prefsAutoSummarizeMaxTokens'),
        importSources: t('prefsImportSources'),
        memoryBodyChars: t('prefsBodyChars'),
        memoryDescriptionChars: t('prefsDescriptionChars'),
        memoryTitleChars: t('prefsTitleChars'),
        memoryKeywordCount: t('prefsKeywordCount'),
        memoryKeywordChars: t('prefsKeywordChars'),
        snapshotLimit: t('prefsSnapshotLimit'),
        cleanupDays: t('prefsCleanupDays'),
        sessionListLimit: t('prefsSessionListLimit'),
        recallReportLimit: t('prefsRecallReportLimit'),
        recallEnabled: t('prefsRecallEnabled'),
        recallOnTurnEnd: t('prefsRecallOnTurnEnd'),
        recallInjectReminder: t('prefsRecallInjectReminder'),
        recallDedupe: t('prefsRecallDedupe'),
        autoWriteEnabled: t('prefsAutoWriteEnabled'),
        autoWriteTargets: t('prefsAutoWriteTargets'),
        autoWriteMaxItems: t('prefsAutoWriteMaxItems'),
        backupEnabled: t('prefsBackupEnabled'),
        backupKeep: t('prefsBackupKeep'),
        backupHourlyHours: t('prefsBackupHourlyHours'),
        backupDailyDays: t('prefsBackupDailyDays'),
        backupIntervalMinutes: t('prefsBackupIntervalMinutes'),
        handoffEnabled: t('prefsHandoffEnabled'),
        handoffThresholdRatio: t('prefsHandoffRatio'),
        handoffThresholdTokens: t('prefsHandoffTokens'),
        handoffCooldownMs: t('prefsHandoffCooldown'),
      }[key] || key)

      const sourceMeta = (key) => {
        const source = sources[key] || 'default'
        const sourceLabel = source === 'override' ? t('prefsSourceOverride') : source === 'profile' ? t('prefsSourceProfile') : t('prefsSourceDefault')
        return createEl(
          'span',
          { className: 'mh-field-meta' },
          createEl('span', { className: 'mh-badge mh-badge-' + source }, sourceLabel),
          source === 'override'
            ? createEl('button', {
                type: 'button',
                className: 'mh-btn mh-btn-small',
                disabled: busy,
                onClick: () => { void resetField(key) },
              }, t('prefsResetField'))
            : null,
        )
      }

      const fieldHead = (key) => createEl(
        'span',
        { className: 'mh-field-head' },
        createEl('span', { className: 'mh-field-label' }, labelFor(key) + (fields[key] && fields[key].kind === 'array' ? '（每行一个）' : '')),
        sourceMeta(key),
      )

      return createEl(
        'form',
        {
          className: 'mh-form',
          onSubmit: (event) => { event.preventDefault(); void saveDraft() },
        },
        intro !== '' ? createEl('p', { className: 'mh-muted' }, intro) : null,
        fieldKeys.map((key) => {
          const spec = fields[key]
          if (!spec) return null
          if (spec.kind === 'boolean') {
            return createEl(
              'div',
              { key, className: 'mh-field-row' },
              createEl(
                'label',
                { className: 'mh-check' },
                createEl('input', {
                  type: 'checkbox',
                  checked: draft[key] === true,
                  disabled: busy,
                  onChange: (event) => setDraft({ ...draft, [key]: event.target.checked }),
                }),
                createEl('span', null, labelFor(key)),
              ),
              sourceMeta(key),
            )
          }
          if (spec.kind === 'array') {
            return createEl(
              'label',
              { key, className: 'mh-field' },
              fieldHead(key),
              createEl('textarea', {
                className: 'mh-textarea',
                style: { minHeight: '90px' },
                value: Array.isArray(draft[key]) ? draft[key].join('\n') : '',
                disabled: busy,
                onChange: (event) => setDraft({
                  ...draft,
                  [key]: String(event.target.value).split('\n').map((line) => line.trim()).filter((line) => line !== ''),
                }),
              }),
            )
          }
          return createEl(
            'label',
            { key, className: 'mh-field' },
            fieldHead(key),
            createEl('input', {
              className: 'mh-input',
              type: 'number',
              min: spec.min,
              max: spec.max,
              step: spec.step || 1,
              value: draft[key],
              disabled: busy,
              onChange: (event) => setDraft({ ...draft, [key]: spec.kind === 'number' ? Number(event.target.value) : Number(event.target.value) }),
            }),
          )
        }),
        createEl(
          'div',
          { className: 'mh-actions' },
          createEl('button', { type: 'submit', className: 'mh-btn mh-btn-primary', disabled: busy }, t('prefsSave')),
          createEl(
            'button',
            {
              type: 'button',
              className: 'mh-btn',
              disabled: busy,
              onClick: () => { void resetGroup() },
            },
            t('prefsReset'),
          ),
          notice !== '' ? createEl('span', { className: 'mh-notice', role: 'status' }, notice) : null,
        ),
      )
    }

    function StatusCard({ t }) {
      const [status, setStatus] = React.useState(null)
      const [notice, setNotice] = React.useState('')
      const [busy, setBusy] = React.useState(false)

      const load = async () => {
        setBusy(true)
        setNotice('')
        try {
          const res = await fetch('/api/memory-hub/status', { credentials: 'same-origin', cache: 'no-store' })
          if (!res.ok) throw new Error('HTTP ' + res.status)
          const data = await res.json()
          if (data && data.ok === true) setStatus(data)
          else setNotice(t('statusLoadFailed'))
        } catch {
          setNotice(t('statusLoadFailed'))
        } finally {
          setBusy(false)
        }
      }
      React.useEffect(() => { void load() }, [])

      const fmt = (ms) => { try { return new Date(ms).toLocaleString() } catch { return String(ms) } }
      const yesNo = (value) => value === true ? t('statusYes') : t('statusNo')
      const row = (label, value, rowKey) => createEl(
        'div',
        { key: rowKey || label, className: 'mh-status-row' },
        createEl('span', { className: 'mh-status-label' }, label),
        createEl('span', null, value),
      )

      if (status === null) {
        return createEl(
          'div',
          null,
          createEl('p', { className: 'mh-muted' }, notice !== '' ? notice : t('statusLoading')),
          createEl('button', { type: 'button', className: 'mh-btn', disabled: busy, onClick: () => { void load() } }, t('statusRefresh')),
        )
      }

      const modules = status.modules || {}
      const loaded = Object.values(modules).filter((m) => m && m.loaded).length
      const total = Object.keys(modules).length
      const settings = status.settings || {}
      const src = settings.sources || {}
      const handoff = status.handoff || {}
      const recall = status.recall || {}
      const maint = status.maintenance || {}
      const activity = status.activity || {}
      const lines = []
      if (activity.handoff) {
        const ratio = activity.handoff.ratio === null || activity.handoff.ratio === undefined ? '' : ' · ' + Math.round(Number(activity.handoff.ratio) * 100) + '%'
        lines.push(row(t('statusLastHandoff'), fmt(activity.handoff.at) + ' · ' + String(activity.handoff.sessionId || '') + ratio, 'handoff'))
      }
      if (activity.recall) {
        lines.push(row(t('statusLastRecall'), t('statusLastRecallValue')
          .replace('{time}', fmt(activity.recall.at))
          .replace('{reason}', String(activity.recall.reason || ''))
          .replace('{missing}', String(activity.recall.missing ?? '—'))
          .replace('{fresh}', String(activity.recall.fresh ?? '—'))
          .replace('{injected}', yesNo(activity.recall.injected)), 'recall'))
      }
      if (maint.lastRun) {
        lines.push(row(t('statusLastConsolidation'), t('statusLastConsolidationValue')
          .replace('{time}', fmt(maint.lastRun.at))
          .replace('{trigger}', String(maint.lastRun.trigger || ''))
          .replace('{outcome}', String(maint.lastRun.outcome || ''))
          .replace('{candidates}', String(maint.lastRun.candidates ?? '—'))
          .replace('{written}', String(maint.lastRun.written ?? '—')), 'consolidation'))
      }

      return createEl(
        'div',
        null,
        createEl('p', { className: 'mh-muted' }, t('statusIntro')),
        row(t('statusVersion'), String(status.version || '—')),
        row(t('statusModules'), loaded + '/' + total + ' · ' + Object.entries(modules).map(([k, m]) => k + (m && m.loaded ? '✓' : '✗')).join(' ')),
        row(t('statusSettings'), t('statusSettingsValue')
          .replace('{o}', String(src.override ?? 0))
          .replace('{p}', String(src.profile ?? 0))
          .replace('{d}', String(src.default ?? 0))
          .replace('{total}', String(settings.total ?? 0))),
        row(t('statusHandoff'), t('statusExtraLlm').replace('{n}', String(handoff.beforeHandoffExtraLlmCalls ?? 0))),
        row(t('statusRecall'), t('statusRecallValue')
          .replace('{enabled}', yesNo(recall.enabled))
          .replace('{turnEnd}', yesNo(recall.onTurnEnd))
          .replace('{beforeHandoff}', yesNo(recall.beforeHandoff))),
        row(t('statusMaintenance'), t('statusMaintenanceValue')
          .replace('{mode}', String(maint.mode || ''))
          .replace('{enabled}', maint.enabled ? t('statusMaintenanceOn') : t('statusMaintenanceOff'))
          .replace('{maxMemories}', String(maint.maxMemories ?? '—'))
          .replace('{maxTokens}', String(maint.maxTokens ?? '—'))),
        lines.length === 0 ? createEl('p', { className: 'mh-muted' }, t('statusNone')) : createEl('div', null, lines),
        createEl(
          'div',
          { className: 'mh-actions' },
          createEl('button', { type: 'button', className: 'mh-btn', disabled: busy, onClick: () => { void load() } }, t('statusRefresh')),
          notice !== '' ? createEl('span', { className: 'mh-notice', role: 'status' }, notice) : null,
        ),
      )
    }

    function formatVaultBytes(n) {
      const v = Number(n)
      if (!Number.isFinite(v)) return '—'
      if (v < 1024) return String(v) + ' B'
      if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB'
      return (v / 1024 / 1024).toFixed(2) + ' MB'
    }

    function VaultCard({ t }) {
      const [status, setStatus] = React.useState(null)
      const [notice, setNotice] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [confirming, setConfirming] = React.useState(false)
      const [dirDraft, setDirDraft] = React.useState('')

      const load = async () => {
        try {
          const res = await fetch('/api/memory-hub/vault', { credentials: 'same-origin', cache: 'no-store' })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          setStatus(data)
          setDirDraft(typeof data.configuredDir === 'string' ? data.configuredDir : '')
          return data
        } catch (error) {
          setNotice(t('vaultLoadFailed') + '：' + (error && error.message ? error.message : String(error)))
          return null
        }
      }

      React.useEffect(() => { load() }, [])

      const act = async (action, extra) => {
        if (busy) return
        setBusy(true)
        setNotice('')
        try {
          const res = await fetch('/api/memory-hub/vault', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ action, ...(extra || {}) }),
          })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          if (action === 'snapshot') {
            setNotice(data.result && data.result.created ? t('vaultSnapshotDone') : t('vaultSnapshotUpToDate'))
          } else if (action === 'verify') {
            const r = data.result || {}
            setNotice(r.ok
              ? t('vaultVerifyOk').replace('{n}', String(r.checked ?? 0))
              : t('vaultVerifyFailed').replace('{n}', String((r.problems && r.problems.length) || 0)))
          } else if (action === 'restore') {
            setNotice(t('vaultRestored').replace('{n}', String((data.result && data.result.restored) ?? 0)))
          } else if (action === 'set-dir') {
            setNotice(t('vaultDirSaved'))
            setTimeout(() => { load() }, 1500)
            return
          }
          await load()
        } catch (error) {
          setNotice(t('vaultActionFailed') + '：' + (error && error.message ? error.message : String(error)))
        } finally {
          setBusy(false)
        }
      }

      if (status === null) {
        return createEl('p', { className: 'mh-muted' }, notice !== '' ? notice : t('vaultLoading'))
      }

      const latest = status.latest
      const latestText = latest
        ? t('vaultLatestLine')
            .replace('{time}', new Date(latest.createdAtMs).toLocaleString())
            .replace('{reason}', String(latest.reason))
            .replace('{files}', String(latest.totalFiles))
            .replace('{size}', formatVaultBytes(latest.totalBytes))
        : t('vaultLatestNone')

      return createEl(
        'div',
        { className: 'mh-vault' },
        createEl('p', { className: 'mh-muted' }, t('vaultDesc')),
        createEl('div', { className: 'mh-list-meta' }, createEl('span', null, t('vaultDir') + '：' + status.dir)),
        status.dirSource
          ? createEl(
              'div',
              { className: 'mh-list-meta' },
              createEl(
                'span',
                null,
                t('vaultDirSource') + '：' + t(
                  status.dirSource === 'config'
                    ? 'vaultDirSourceConfig'
                    : status.dirSource === 'env'
                      ? 'vaultDirSourceEnv'
                      : 'vaultDirSourceDefault',
                ),
              ),
              createEl(
                'span',
                null,
                t('vaultDirWritable') + '：' + t(
                  status.writable === true
                    ? 'vaultDirWritableOk'
                    : status.writable === false
                      ? 'vaultDirWritableNo'
                      : 'vaultDirWritableUnknown',
                ),
              ),
            )
          : null,
        status.lastError
          ? createEl('p', { className: 'mh-notice', role: 'alert' }, t('vaultLastError') + '：' + status.lastError)
          : null,
        createEl(
          'div',
          { className: 'mh-list-meta' },
          createEl('span', null, t('vaultSnapshots') + '：' + String((status.snapshots || []).length)),
          createEl('span', null, t('vaultLatest') + '：' + latestText),
        ),
        status.lastRestoredAt
          ? createEl('p', { className: 'mh-notice' }, t('vaultLastRestored').replace('{time}', new Date(status.lastRestoredAt).toLocaleString()))
          : null,
        createEl(
          'div',
          { className: 'mh-actions' },
          createEl('button', { type: 'button', className: 'mh-btn mh-btn-primary', disabled: busy, onClick: () => act('snapshot') }, t('vaultSnapshotNow')),
          createEl('button', { type: 'button', className: 'mh-btn', disabled: busy, onClick: () => act('verify') }, t('vaultVerify')),
          createEl(
            'button',
            {
              type: 'button',
              className: 'mh-btn',
              disabled: busy,
              onClick: () => {
                if (!confirming) {
                  setConfirming(true)
                  setNotice(t('vaultRestoreConfirm'))
                  return
                }
                setConfirming(false)
                act('restore')
              },
            },
            confirming ? t('vaultRestoreConfirm') : t('vaultRestore'),
          ),
        ),
        createEl(
          'div',
          { className: 'mh-subsection' },
          createEl('label', { style: { fontWeight: 620, display: 'block', marginBottom: '4px' } }, t('vaultDirEditTitle')),
          createEl(
            'div',
            { className: 'mh-actions' },
            createEl('input', {
              type: 'text',
              value: dirDraft,
              placeholder: t('vaultDirEditPlaceholder'),
              disabled: busy,
              style: { minWidth: '360px', flex: '1' },
              onChange: (event) => setDirDraft(event.target.value),
            }),
            createEl('button', { type: 'button', className: 'mh-btn', disabled: busy, onClick: () => act('set-dir', { dir: dirDraft }) }, t('vaultDirSave')),
          ),
          createEl('p', { className: 'mh-muted', style: { fontSize: '12px' } }, t('vaultDirEditHint')),
        ),
        notice !== '' ? createEl('span', { className: 'mh-notice', role: 'status' }, notice) : null,
        createEl(
          'details',
          { className: 'mh-subsection' },
          createEl('summary', { style: { cursor: 'pointer', fontWeight: 620 } }, t('prefsVaultSettings')),
          createEl(HubPrefsPanel, { t, keys: PREF_GROUPS.vault, intro: t('prefsVaultIntro') }),
        ),
      )
    }

    function HubSettingsTab({ t, hub }) {
      return createEl(
        'div',
        { className: 'mh-scroll' },
        createEl(
          'section',
          { className: 'mh-card' },
          createEl('h2', null, t('prefsTitle')),
          createEl('p', { className: 'mh-muted' }, t('prefsDesc')),
          createEl(HubPrefsPanel, { t, keys: PREF_GROUPS.general }),
        ),
        createEl(
          'section',
          { className: 'mh-card mh-card-gap' },
          createEl('h2', null, t('vaultTitle')),
          createEl(VaultCard, { t }),
        ),
        createEl(
          'section',
          { className: 'mh-card mh-card-gap' },
          createEl('h2', null, t('instructionsTitle')),
          createEl('p', { className: 'mh-muted' }, t('instructionsDesc')),
          createEl(InstructionsEditor, { t, hub }),
        ),
        createEl(
          'section',
          { className: 'mh-card mh-card-gap' },
          createEl('h2', null, t('statusTitle')),
          createEl(StatusCard, { t }),
        ),
      )
    }

    function MemoryHubPage(props) {
      const { t, hub } = props
      const [tab, setTab] = React.useState(() => {
        const pending = hubPendingTab
        hubPendingTab = null
        return pending && HUB_TABS.some(([key]) => key === pending) ? pending : 'memory'
      })

      React.useEffect(() => {
        const onNav = (event) => {
          const next = event && event.detail && event.detail.tab
          if (typeof next === 'string' && HUB_TABS.some(([key]) => key === next)) {
            hubPendingTab = null
            setTab(next)
          }
        }
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('dsh-memory-hub:navigate', onNav)
          return () => window.removeEventListener('dsh-memory-hub:navigate', onNav)
        }
      }, [])

      const bridge = typeof hub.getBridge === 'function' ? hub.getBridge() : null
      const panes = [
        createEl(
          'div',
          { key: 'memory', className: 'mh-pane', role: 'tabpanel', style: { display: tab === 'memory' ? 'flex' : 'none' } },
          createEl(hub.MemoryPage, hub.memoryProps),
        ),
        createEl(
          'div',
          { key: 'notes', className: 'mh-pane', role: 'tabpanel', style: { display: tab === 'notes' ? 'flex' : 'none' } },
          bridge
            ? createEl(hub.NotesPage, { bridge })
            : createEl('div', { className: 'mh-scroll' }, createEl('p', { className: 'mh-muted' }, t('notesUnavailable'))),
        ),
      ]
      if (tab === 'sessions') {
        panes.push(
          createEl(
            'div',
            { key: 'sessions', className: 'mh-pane', role: 'tabpanel', style: { display: 'flex' } },
            createEl(SessionsPanel, { t, hub }),
          ),
        )
      }
      if (tab === 'handoff') {
        panes.push(
          createEl(
            'div',
            { key: 'handoff', className: 'mh-pane', role: 'tabpanel', style: { display: 'flex' } },
            createEl(HandoffPanel, { t, hub }),
          ),
        )
      }
      if (tab === 'settings') {
        panes.push(
          createEl(
            'div',
            { key: 'settings', className: 'mh-pane', role: 'tabpanel', style: { display: 'flex' } },
            createEl(HubSettingsTab, {
              t,
              hub,
              onOpenNotes: () => setTab('notes'),
              onOpenMemory: () => setTab('memory'),
            }),
          ),
        )
      }
      if (tab === 'about') {
        panes.push(
          createEl(
            'div',
            { key: 'about', className: 'mh-pane', role: 'tabpanel', style: { display: 'flex' } },
            createEl(AboutPanel, { t }),
          ),
        )
      }

      return createEl(
        'div',
        { className: 'mh-root' },
        createEl(
          'header',
          { className: 'mh-top' },
          createEl('h1', { className: 'mh-title' }, t('title')),
          createEl(
            'nav',
            { className: 'mh-tabs', role: 'tablist', 'aria-label': t('title') },
            HUB_TABS.map(([key, label]) => createEl(
              'button',
              {
                key,
                type: 'button',
                className: 'mh-tab',
                role: 'tab',
                'aria-selected': tab === key,
                onClick: () => setTab(key),
              },
              t(label),
            )),
          ),
        ),
        createEl('div', { className: 'mh-body' }, panes),
      )
    }

    // ---------------------------------------------------------------------------
    // v2.7.0：「结束即可见」——turn/end 自检后由宿主暂存一条提示，客户端在既有 2 秒轮询里顺带取回；
    // 当前会话的 composer 浮层（conversation.input.overlay 槽位）用官方 primitives 的 Toast 显示，
    // 点「查看报告」用官方 Modal 展示宿主返回的报告正文（不启动新的 step，不写会话日志）。
    // ---------------------------------------------------------------------------
    const RECALL_NOTICE_API = '/api/memory-hub/recall-notice'
    const RECALL_REPORT_API = '/api/memory-hub/recall-notice/report'
    const RECALL_TOAST_HOLD_MS = 8000
    const recallNoticeStore = { notices: [], listeners: new Set() }
    const shownRecallNoticeIds = new Set()

    function setRecallNotices(list) {
      recallNoticeStore.notices = Array.isArray(list) ? list : []
      for (const listener of [...recallNoticeStore.listeners]) {
        try { listener() } catch {}
      }
    }

    function subscribeRecallNotices(listener) {
      recallNoticeStore.listeners.add(listener)
      return () => { recallNoticeStore.listeners.delete(listener) }
    }

    function useRecallNotices() {
      const [, bump] = React.useState(0)
      React.useEffect(() => subscribeRecallNotices(() => bump((n) => n + 1)), [])
      return recallNoticeStore.notices
    }

    function RecallNoticeOverlay(props) {
      const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
      const t = props && typeof props.t === 'function' ? props.t : (key) => key
      const notices = useRecallNotices()
      const [active, setActive] = React.useState(null)
      const [reportView, setReportView] = React.useState(null)
      const [card, setCard] = React.useState(null)
      const probe = React.useCallback((node) => {
        setCard(node && typeof node.closest === 'function' ? node.closest('[data-composer-card]') : null)
      }, [])
      const primitives = React.useMemo(() => require('@deepseek-ai/dsh-client-ui-primitives/client'), [])

      // 只展示属于本会话、且本次页面生命周期内还没展示过的提示；展示即向宿主确认消费。
      React.useEffect(() => {
        if (active !== null || sessionId === '') return
        const next = notices.find((n) => n && n.sessionId === sessionId && !shownRecallNoticeIds.has(n.id))
        if (!next) return
        shownRecallNoticeIds.add(next.id)
        setActive(next)
        fetch(RECALL_NOTICE_API, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ action: 'consume', id: next.id }),
        }).catch(() => {})
      }, [notices, sessionId, active])

      const openReport = (notice) => {
        setReportView({ loading: true, text: '', error: false })
        fetch(RECALL_REPORT_API + '?sessionId=' + encodeURIComponent(notice.sessionId), {
          credentials: 'same-origin',
          cache: 'no-store',
        })
          .then((res) => { if (!res || !res.ok) throw new Error('HTTP'); return res.json() })
          .then((data) => setReportView(
            data && data.ok
              ? { loading: false, text: String(data.report || ''), error: false }
              : { loading: false, text: '', error: true },
          ))
          .catch(() => setReportView({ loading: false, text: '', error: true }))
      }

      let toast = null
      if (active !== null && primitives && primitives.Toast) {
        const text = t('recallToastText')
          .replace('{missing}', String(active.missing ?? 0))
          .replace('{fresh}', String(active.fresh ?? 0))
        toast = createEl(primitives.Toast, {
          key: active.id,
          text,
          anchor: card,
          holdMs: RECALL_TOAST_HOLD_MS,
          actions: [{ label: t('recallToastView'), prefix: ' ', onClick: () => openReport(active) }],
          onDone: () => setActive((cur) => (cur && cur.id === active.id ? null : cur)),
        })
      }

      let modal = null
      if (reportView !== null && primitives && primitives.Modal) {
        const body = reportView.loading
          ? createEl('p', { className: 'mh-muted' }, t('recallReportLoading'))
          : reportView.error
            ? createEl('p', { className: 'mh-error' }, t('recallReportFailed'))
            : createEl('pre', { className: 'mh-doc', style: { maxHeight: '52vh', margin: 0 } }, reportView.text)
        modal = createEl(primitives.Modal, {
          open: true,
          onClose: () => setReportView(null),
          title: t('recallReportTitle'),
          closeLabel: t('recallReportClose'),
        }, createEl('div', null, body))
      }

      return createEl(
        React.Fragment,
        null,
        createEl('span', { ref: probe, hidden: true }),
        toast,
        modal,
      )
    }

    function registerMemoryHub(ctx) {
      ctx.effect(() => ctx.locale.register(HUB_NS, { zh: HUB_ZH, en: HUB_EN }), 'dsh-memory-hub: dictionaries')
      ctx.effect(injectHubCss, 'dsh-memory-hub: styles')
      const t = ctx.locale.bind(HUB_NS)
      const memoryT = ctx.locale.bind(memories.NS)
      const memoryFace = memories.memoryFace(ctx)
      const hub = {
        MemoryPage: memories.MemoryPage,
        memoryProps: Object.assign(
          { t: memoryT, renderHubPrefs: () => createEl(HubPrefsPanel, { t, keys: PREF_GROUPS.memory, intro: t('prefsMemoryIntro') }) },
          memoryFace,
        ),
        NotesPage: notes.NotesPage,
        SettingsPanel: notes.SettingsPanel,
        getBridge: notes.getBridge,
        currentCwd: memoryFace.currentCwd,
      }
      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: HUB_PANEL_ID,
        locale: HUB_NS,
      }, (props) => createEl(MemoryHubPage, Object.assign({}, props, { hub }))))
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: HUB_PANEL_ID,
        order: 15,
        label: () => t('panel'),
        locale: HUB_NS,
      }, HubPanelIcon))
      // v2.7.0：当前会话的 composer 浮层里显示 turn/end 自检提示（每会话各自一份实例）。
      ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({
        name: 'conversation.input.overlay',
        id: 'memory-hub-recall-notice',
        order: 8,
        locale: HUB_NS,
      }, RecallNoticeOverlay))
    }

    function startAutoHandoffWatch(ctx) {
      if (typeof fetch !== 'function' || typeof setInterval !== 'function') return
      let busy = false
      // v2.7.0：在既有的 2 秒轮询里顺带取回 turn/end 自检的「结束即可见」提示（零新定时器）。
      const pollRecallNotices = async () => {
        try {
          const res = await fetch(RECALL_NOTICE_API, { credentials: 'same-origin', cache: 'no-store' })
          if (!res || !res.ok) return
          const data = await res.json()
          if (data && data.ok) setRecallNotices(data.notices)
        } catch {}
      }
      const tick = async () => {
        if (busy) return
        busy = true
        try {
          await pollRecallNotices()
          // v2.11.0：取当前工作区 cwd，只消费本工作区的待打开会话，避免多工作区并发交接时切错会话。
          let cwd = ''
          try {
            const face = memories.memoryFace(ctx)
            const value = face && typeof face.currentCwd === 'function' ? face.currentCwd() : ''
            if (typeof value === 'string') cwd = value
          } catch {}
          let url = '/api/memory-hub/handoff'
          if (cwd !== '') url += '?cwd=' + encodeURIComponent(cwd)
          const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' })
          if (!res || !res.ok) return
          const data = await res.json()
          const target = data && data.pending && data.pending.sessionId
          if (typeof target !== 'string' || target === '') return
          const ui = ctx.get && ctx.get('uiWorkspace') || ctx.uiWorkspace
          if (!ui || typeof ui.openSession !== 'function') return
          ui.openSession(target)
          await fetch('/api/memory-hub/handoff', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ action: 'consume', sessionId: target, cwd }),
          }).catch(() => {})
        } catch {}
        finally { busy = false }
      }
      ctx.effect?.(() => {
        const timer = setInterval(tick, 2000)
        if (timer && typeof timer.unref === 'function') timer.unref()
        return () => clearInterval(timer)
      })
    }

    // 从侧栏/任意入口打开会话也算「查看」：盯住主视图持有的会话 id，变化时上报一次。
    function startSessionViewWatch(ctx) {
      if (typeof fetch !== 'function') return
      let last = ''
      const report = () => {
        try {
          const store = ctx.sessions && ctx.sessions.list
          if (!store || typeof store.getSnapshot !== 'function') return
          const snapshot = store.getSnapshot()
          const rows = snapshot && snapshot.byId ? Object.values(snapshot.byId) : []
          const current = rows.find((row) => (row && row.retainedBy && row.retainedBy.mainView > 0))
          const id = current && typeof current.id === 'string' ? current.id : ''
          if (id === '' || id === last) return
          last = id
          fetch('/api/memory-hub/sessions/seen', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ sessionIds: [id] }),
          }).catch(() => {})
        } catch {}
      }
      ctx.effect?.(() => {
        let off = () => {}
        try { off = ctx.sessions.list.subscribe(report) ?? off } catch {}
        report()
        return () => { try { off() } catch {} }
      })
    }

    function apply(ctx) {
      memories.apply(ctx, { unified: true })
      notes.apply(ctx, { unified: true })
      startAutoHandoffWatch(ctx)
      startSessionViewWatch(ctx)
      registerMemoryHub(ctx)
    }

    return { inject: mergedInject, apply }
  },
})
