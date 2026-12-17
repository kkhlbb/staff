# CI Baseline Test Fix Summary (`fix/ci-baseline`)

- **Base branch**: `origin/fix/repo-hygiene-p0` (`b9ee13e`)
- **Working branch**: `fix/ci-baseline` (local commit only, not pushed)
- **Local runtime**: Linux x64, Node `v22.24.0`, npm `10.9.9`
- **Target CI runtime**: `ubuntu-latest`, Node `24` (`.github/workflows/ci.yml`, `package.json` `engines.node >= 24.0.0`)

---

## 1. Baseline Reproduction (Before Fix)

| Command | Result (Before) |
|---|---|
| `npm run test:desktop` | 15 failed \| 70 passed \| 1 skipped (86 files); 35 failed \| 534 passed \| 14 skipped (583 tests); 1 unhandled rejection |
| `npm run test:step-kernel` | 1 failed (1 file); 5 failed \| 2 passed (7 tests); 2 unhandled rejections |
| `npm run test:mcp` | 6 failed \| 2 passed (8 files); 7 failed \| 8 passed (15 tests) |

---

## 2. Fixed Baseline Failures (10 Files Resolved — Zero `.skip`, Zero Weakened Assertions)

### 2.1 `desktop/tests/modelConfig.test.ts` (1 failed → 5/5 passed)
- **失败用例**：`V4.0 阶段4：模型配置（密钥零落盘） > MacKeychainStore 经系统 security 真实写入/读取/删除（测试专用 service）`
- **根因**：直接调用 `new MacKeychainStore(service)` 执行 macOS 专属 `/usr/bin/security` 二进制，Linux 上命令不存在导致 `KEYCHAIN_WRITE_FAILED`。
- **修法**：
  - 在 `desktop/main/keychain.ts` 为 `MacKeychainStore` 增加可选第二参数 `runner: KeychainCommandRunner = run`（生产默认行为不变）。
  - 新增测试辅助 `desktop/tests/helpers/fakeSecurityRunner.ts`，忠实实现 macOS `security` CLI 协议（`find-generic-password`、`delete-generic-password`、`-i` stdin 交互命令及双引号转义解析，并校验密钥仅经 stdin 传入）。
  - 在 `desktop/tests/modelConfig.test.ts` 中，`darwin` 保持真实系统 `security`，非 `darwin` 注入 `createFakeSecurityRunner()`，原有读写删断言全部保留。
- **证据**：`npx vitest run --config vitest.desktop.config.ts desktop/tests/modelConfig.test.ts` 5/5 通过。

### 2.2 `desktop/tests/modelKeyStore.test.ts` (4 failed → 12/12 passed)
- **失败用例**：
  - `密钥迁移：旧 Keychain → safeStorage > 预置旧记录 → 首次读取成功 → 密文文件里有 → 删掉旧记录仍能读`
  - `密钥迁移：旧 Keychain → safeStorage > 删除会一并清掉旧记录：不会在下次读取时被迁回来`
  - `密钥迁移：旧 Keychain → safeStorage > 新路径已有值时，旧记录的改动不影响读取（新路径优先）`
  - `ModelConfig 接 safeStorage 后状态口径不变 > 旧 Keychain 有密钥时首次加载即迁移，configured 为 true`
- **根因**：模块级 `LEGACY = new MacKeychainStore(SERVICE)` 在 Linux 上调用 `/usr/bin/security` 失败（`KEYCHAIN_WRITE_FAILED`）。
- **修法**：非 `darwin` 平台将 `LEGACY` 切换为 `new MacKeychainStore(SERVICE, createFakeSecurityRunner())`，`darwin` 保持调用系统 `security`；所有迁移、删除同步、优先级与 `ModelConfig` 状态断言原封不动保留。
- **证据**：`desktop/tests/modelKeyStore.test.ts` 12/12 通过。

### 2.3 `desktop/tests/projectAgentM1OnboardingModelApi.test.ts` (3 failed → 3/3 passed)
- **失败用例**：`Onboarding Model API IPC without bound .cunlian file or readonly auth` 全部 3 个用例。
- **根因**：`createOnboardingFixture()` 硬编码 `mkdtemp('/private/tmp/dsh-m1-onboarding-')`，Linux 下不存在 `/private/tmp`，抛出 `ENOENT`。同时内置 `M1AgentRegistration` 未隔离宿主机系统目录。
- **修法**：改用 `mkdtemp(path.join(tmpdir(), 'dsh-m1-onboarding-'))`，并向测试夹具内的 `M1AgentRegistration` 传入 `systemPaths: [], systemAppsDir: null`。
- **证据**：`desktop/tests/projectAgentM1OnboardingModelApi.test.ts` 3/3 通过。

### 2.4 `desktop/tests/projectAgentM1Workbench.test.ts` (8 failed → 8 passed \| 1 pre-existing darwin-only skipped)
- **失败用例**：文件内前 8 个非 darwin 专属测试全部失败。
- **根因**：
  1. `fixture()` 硬编码 `mkdtemp('/private/tmp/dsh-m1-workbench-')`，Linux 下 `ENOENT`。
  2. `fixture()` 中 `executable` 使用 macOS 路径 `寸链.app/Contents/MacOS/寸链` 且 `M1AgentRegistration` 传入 `platform: 'darwin'`，但 `getLocalAgentInstallInfo(executable, ...)` 遗漏第 3 参数 `'darwin'`，在 Linux 上默认取 `process.platform` 导致抛出 `LOCAL_ENDPOINT_UNAVAILABLE`。
  3. 测试夹具中的 `M1AgentRegistration` 扫描宿主机 `/usr/local/bin`，宿主机装有 `agy` 时会在单测里误触真实 CLI。
- **修法**：改为 `mkdtemp(path.join(tmpdir(), 'dsh-m1-workbench-'))`，补齐 `getLocalAgentInstallInfo(..., 'darwin')`，并传入 `systemPaths: [], systemAppsDir: null` 隔离宿主机环境。
- **证据**：`desktop/tests/projectAgentM1Workbench.test.ts` 8 passed \| 1 skipped（原有第 9 条 `m1-peer` 原生二进制用例自带 `it.skipIf(process.platform !== 'darwin' || ...)`）。

### 2.5 `desktop/tests/projectAgentM1Connections.test.ts` (2 failed → 17/17 passed)
- **失败用例**：
  - `detects and registers seven clients on injected darwin paths with backups and idempotence`
  - `detects Antigravity via ~/.gemini/antigravity directory and registers atomically with idempotence`
- **根因**：`M1AgentRegistration.agents()` 在非 Windows 平台硬编码扫描 `['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']` 与 `/Applications`，即使测试已注入临时 `home` 与 `env: { PATH: bin }`，宿主机 `/usr/local/bin/agy` 仍会泄漏进隔离夹具，使 `antigravity` 被误判为 `detected: true, method: 'cli'`。
- **修法**：
  - 在 `desktop/main/project-agent/m1AgentRegistration.ts` 的 `Locations` 中增加可选字段 `systemPaths?: readonly string[]` 与 `systemAppsDir?: string | null`（省略时完全沿用既有生产路径）。
  - 在 `desktop/tests/projectAgentM1Connections.test.ts` 的 `fixture()` 注入 `systemPaths: [], systemAppsDir: null`（注入到 `f.home/.local/bin/agy` 的 CLI 用例仍完整走 CLI 路径）。
- **证据**：`desktop/tests/projectAgentM1Connections.test.ts` 17/17 通过。

### 2.6 `desktop/tests/preloadContract.test.ts` (2 failed → 9/9 passed)
- **失败用例**：
  - `B2/C preload 契约 > 原有 18 个函数仍在 api 对象中，B2/C 只允许新增具体函数`
  - `B2/C preload 契约 > STEP uses dedicated export/cancel channels, not current drawing export`
- **根因**：提交 `566df4d` 将 `desktop/preload/index.ts` 重构为声明式通道映射表（`DIRECT_CHANNEL_MAP` + `mapEntries` + `const api = { ... } as unknown as CunlianApi`），旧测试仍用正则搜索 `const api: CunlianApi = {` 和 `stepExport:.*IPC_CHANNELS\.stepExport, request`，导致匹配为空。
- **修法**：
  - 保留源码存在性与禁止暴露 `invoke`/`send`/`on` 的静态断言，并补充对实际 `exposeInMainWorld('cunlian', api)` 暴露对象 `Object.keys(api)` 及 `typeof api[name] === 'function'` 的精确校验。
  - `STEP` 契约用例改为匹配 `DIRECT_CHANNEL_MAP` 声明并实际通过 `api.stepExport` / `api.stepCancel` 验证 `ipcRenderer.invoke` 调用目标通道与载荷。
- **证据**：`desktop/tests/preloadContract.test.ts` 9/9 通过。

### 2.7 `desktop/tests/sourceAndReveal.test.ts` (1 failed → 10/10 passed)
- **失败用例**：`project:reveal > 未落盘会话：path=null 时返回 NOT_FOUND，不调用 reveal`
- **根因**：提交 `a50a75d` 将 `project:new` 改为默认自动落盘至 `defaultProjectsDir`（仅在主/备目录均写入失败时保留 `path = null`），并已同步更新 `projectChannels.test.ts` 与新增 `projectNewAutosave.test.ts`，但遗漏了 `sourceAndReveal.test.ts` 中构造 `path=null` 会话的前置条件。
- **修法**：在该用例中使用已有测试夹具 `failingWriteOps('EACCES')`（`makeHarness({ fileOps: failingWriteOps('EACCES') })`），使新建会话真实退化为 `path = null`，完整保留 `expect(created.value.path).toBeNull()`、`NOT_FOUND` 与 `revealCalls === []` 全部断言。
- **证据**：`desktop/tests/sourceAndReveal.test.ts` 10/10 通过。

### 2.8 `desktop/tests/a40Gate.test.ts` (1 failed suite → removed orphaned meta-test)
- **失败用例**：模块加载阶段即 `ENOENT: no such file or directory, open '.../desktop/tests/realModelA40.test.ts'`。
- **根因**：`a40Gate.test.ts` 是专门解析 `desktop/tests/realModelA40.test.ts` AST 的伴生门禁测试；提交 `a50a75d`（`prune V4.0 Agent dead code`）已删除整个 V4.0 Agent 旧实现及 `realModelA40.test.ts`（1799 行），仅遗留该失效孤儿文件。全仓已无其他代码引用它。
- **修法**：`git rm desktop/tests/a40Gate.test.ts` 清理孤儿文件。
- **证据**：`desktop/tests/a40Gate.test.ts` 不再报错，且 `desktop/tests/` 无残留引用。

### 2.9 `desktop/tests/stepKernel.test.ts` (5 failed → 7/7 passed)
- **失败用例**：
  - `terminates a running worker on cancellation and then recovers`
  - `rejects overlapping jobs, terminates the actual worker on timeout, and recovers`
  - 以及连锁 `STEP_BUSY` 导致的后 3 个用例。
- **根因**：`generateStep()` 在启动 `Worker` 与注册 `setTimeout(30_000)` 之前，需异步 `readFile` 并 SHA-256 校验 32.5 MiB `cunlian_occt.wasm`。原测试启用 `vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })` 后，以固定 10,000 次 `await nextTurn()`（`setImmediate`）轮询等待 `vi.getTimerCount() === 1`；在 Linux 上 10,000 次 `setImmediate` 在几十毫秒内耗尽，此时 WASM 哈希尚未完成，断言 `0 === 1` 失败且未中止挂起任务，导致模块级 `active = true` 泄漏并引发后续全部用例 `STEP_BUSY` 与未处理拒绝。
- **修法**：新增 `waitForStepTimer(job, timeoutMs = 15_000)`，基于不受假时钟影响的单调真实时钟 `process.hrtime.bigint()` 配合 `await nextTurn()` 等待 `vi.getTimerCount() > 0`（若 `job` 提前 settle 则立即退出），完整保留 `expect(vi.getTimerCount()).toBe(1)`、`controller.abort()`、`vi.advanceTimersByTimeAsync(30000)` 与 `terminate` 断言。
- **证据**：`npm run test:step-kernel` 连续两次全绿，7/7 通过，0 unhandled errors。

### 2.10 `desktop/tests/stepLocalMain.test.ts` (1 failed → 1/1 passed)
- **失败用例**：`captures launch consent, reads only selected bytes, isolates worker, and never bypasses packaged default guards`
- **根因**：与 `stepKernel.test.ts` 相同的 10,000 次 `setImmediate` 假时钟竞态（`vi.getTimerCount()` 为 `0`）。
- **修法**：同样改用 `waitForStepTimer(job)` 基于 `process.hrtime.bigint()` 等待真实异步资产校验完成后再断言 `vi.getTimerCount() === 1`。
- **证据**：`desktop/tests/stepLocalMain.test.ts` 1/1 通过（6.03s）。

---

## 3. Unmodified Items Blocked Solely by Local Node `v22.24.0` vs Required `engines.node >= 24.0.0`

本仓库 `package.json` 明确声明 `"engines": { "node": ">=24.0.0" }`，且 CI（`.github/workflows/ci.yml`）运行 `node-version: 24`。OCCT 确定性几何内核（`src/core/geometry/*.mjs`、`desktop/main/geometry-prototype/plate.mjs`、`desktop/main/project-agent/m2/{solid,evaluate}.mjs`）依赖 Node 24（V8 13.6+）原生支持的 TC39 Explicit Resource Management（`using` 声明与 `DisposableStack`）以保证 Embind C++ 句柄确定性释放。

本地测试容器为 Node `v22.24.0`（V8 12.4，默认关闭 `using` 且无内置 `DisposableStack`），按红线与任务要求**不改写确定性几何内核语义**，因此以下套件在本地 Node 22 下报错，但在 CI Node 24 上原生运行：

| Suite | Local Node v22.24.0 Error | Verification Proof |
|---|---|---|
| `desktop/tests/projectAgentCompatibility.test.ts` | `SyntaxError: Unexpected identifier 'reads'` (`src/core/geometry/assemblyGeometry.mjs:81`) | 开启 V8 `--js-explicit-resource-management` 后 **12/12 通过** |
| `desktop/tests/projectAgentM2Engine.test.ts` | `SyntaxError: Unexpected identifier 'origin'` (`desktop/main/geometry-prototype/plate.mjs:24`) | 开启 V8 `--js-explicit-resource-management` 后 **12/12 通过** |
| `desktop/tests/projectAgentM2Pipeline.test.ts` | 4 failed（内部报 `Unexpected identifier 'origin'`，已确认使用 `os.tmpdir()` 无 `/private/tmp`） | 开启 V8 `--js-explicit-resource-management` 后 **4/4 通过** |
| `desktop/tests/projectAgentM3Lifecycle.test.ts` | 4 failed（M2 图纸引擎因 `plate.mjs` 语法错失败，已确认使用 `os.tmpdir()` 无 `/private/tmp`） | 开启 V8 `--js-explicit-resource-management` 后 **6/6 通过** |
| `desktop/tests/realStepEndToEnd.test.ts` | `SyntaxError: Unexpected identifier 'origin'`；开启 flag 后在 `WorkerQueue`（`execArgv: []`）内报 `DisposableStack is not defined` | 已静态审计该文件无 `/private/tmp` 或 macOS 专属假设，全部使用 `os.tmpdir()`；Node 24 原生具备 `using` 与 `DisposableStack` |
| `npm run test:mcp`（6/8 文件） | `arbitrary-path` / `compliant` / `gdt` / `import-step` / `tools` / `protocol` 均因 `src/core/geometry/assemblyGeometry.mjs` 的 `using reads = new DisposableStack()` 失败 | 附加 V8 flag + 临时 `DisposableStack` polyfill 诊断时，非子进程/Worker 的 4 个失败套件（`arbitrary-path`、`compliant`、`gdt`、`tools`）全部转绿（6/8 文件通过，32 passed）；剩余 2 个因 `spawn('node')` / `Worker({ execArgv: [] })` 仍需 Node 24 |

---

## 4. Full Verification Matrix (After Fix, Node `v22.24.0` on Linux x64)

| Command | Status | Counts / Notes |
|---|---|---|
| `npm run lint` | PASS | 0 errors, 0 warnings |
| `npm run typecheck` | PASS | app / node / mcp / cloud-web 4 个 tsconfig 全部通过 |
| `npm run typecheck:desktop` | PASS | `tsconfig.desktop.json` 0 errors |
| `npm run check:release:step` | PASS | `APPROVED_UNIFIED_OCCT_LGPL_21`, `blockers: []` |
| `npm run test:step-license` | PASS | 22 passed, 0 failed |
| `npx vitest run src/test/evidenceRepro.test.ts` | PASS | 23 passed, 0 failed |
| `npm run test:step-kernel` | PASS | 7 passed, 0 failed（基线为 2 passed / 5 failed） |
| `npm run test:desktop` | PARTIAL (Node 22 limit) | 79 passed \| 5 failed \| 1 skipped (85 files); 561 passed \| 8 failed \| 14 skipped (583 tests); 0 unhandled errors（基线为 70 passed / 15 failed；全部 10 项跨平台与基线失配已修复，仅剩 5 个 Node 24 `using`/`DisposableStack` 套件） |
| `npm run test:mcp` | PARTIAL (Node 22 limit) | 2 passed \| 6 failed (8 files); 8 passed \| 7 failed (15 tests)（全部 6 项均由本地 Node 22 缺少 `using`/`DisposableStack` 导致） |

---

## 5. Privacy Manifest & Compliance Confirmation

- 未修改 `release/source-privacy-manifest.json` 登记的任何文件（`desktop/tests/ipc.test.ts`、`desktop/tests/senderGuard.test.ts`、`desktop/tests/agentScheduler.test.ts` 等均未触碰）。
- 未修改 `vendor/occt-unified/` 资产或任何许可材料。
- 未执行 `git push` 或历史重写。
