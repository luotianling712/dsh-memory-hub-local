# test/stubs — 单元测试用的 DSH 依赖替身

这 4 个最小替身（版本 `0.0.0-test`）原本只在开发机的 `node_modules/@deepseek-ai/` 里，未入库；
v2.0.0 拆包时把它们纳入仓库并通过根 package.json 的 `devDependencies: file:...` 安装，
这样新克隆执行 `npm install` 后 `npm test` 可复现（不需要从 DSH 安装目录拷文件）：

- `dsh-atomic-write`：单进程顺序写替身（`writeFileAtomic` / `withFileLock`）
- `dsh-home-paths`：`resolveDshHome()` 回退到临时目录，避免测试碰真实家目录
- `dsh-llm`：`createUserMessage` / `BlockAssembler` 最小行为
- `dsh-tools`：`defineTool` 透传

真实的 `@deepseek-ai/schemastery`（3.19.0）与 `yaml`（2.9.1）列为 devDependencies，由 npm 安装。
**插件运行时**不使用这些替身：安装到 DSH profile 后解析的是宿主安装目录里的真实包。
