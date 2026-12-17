# Changelog

All notable changes to **寸链 (Cunlian)** are documented in this file.

## v1.3.0 - 2026-12-05 (with post-tag main updates through 2026-12-08)

3D Cloud/AgentArts MCP expansion, ASME Y14 drawing & 4-dimension benchmark suite, thermal/ISO 286/Pareto optimization, strict 7-rule `reviewGate` & AgentArts RAG KB, structural preload/bridge/template refactors, and native CAD workbench UI overhaul.

### Added
- **Cloud / AgentArts 3D MCP & Deployment (`cloud/server/safeFetch.mjs`, `obsStorage.mjs`, `cloud/deploy/ecs-setup.sh`)**: Aligned 3D assembly MCP tools (`cloud/contracts/mcp-assembly-3d-tools.json`), added SSRF-safe dual input fetching, OBS storage adapter, and AgentArts ECS deployment scripts.
- **3D Interference Check, Thermal-Tolerance Coupling, ISO 286 & Pareto Optimization (`src/core/geometry/interferenceCheck.mjs`, `src/core/solver/toleranceOptimizer.mjs`)**: Added assembly bounding-box/interference checks, multi-temperature thermal-tolerance coupling (`-40/+20/+85℃`), ISO 286 tolerance reallocation, and cost-yield Pareto frontier analysis.
- **ASME Y14 Drawing Export & 4-Dimension Benchmark Suite (`src/drawing/asmeDrawing.ts`, `benchmarks/asme-suite/`)**: Added ASME Y14.3/Y14.5/Y14.2 third-angle DXF 2000 & SVG drawing export and the automated 4-dimension ASME benchmark suite (`npm run bench:asme` / `bench:asme:external`).
- **Strict Review Gate & AgentArts RAG Knowledge Base (`src/core/solver/reviewGate.mjs`, `cloud/agentarts/kb/`, post-tag `a928f7b`)**: Added 7 deterministic release gate rules (`GATE-EVID-01`..`GATE-ISO286-01`), 4 single-source-of-truth RAG knowledge-base documents, and review-note feedback capture in Cloud Web `ReviewPage`.
- **Cloud Web Console & Engineering Visuals (`cloud/web/src/ConsolePage.tsx`, `EngineeringVisuals.tsx`, `IndustrialBootSplash.tsx`)**: Added interactive cloud console, engineering charts, and industrial CAD motion/splash polish.

### Changed
- **Preload IPC, Bridge & Template Modularization (`566df4d`, `4e7826c`, `5710974`)**: Replaced hand-written preload IPC wrappers with declarative channel tables and unified `subscribeScoped`; extracted shared `bridgeProbe` and `modelProviderPresets`; isolated builtin mounting-plate and shaft-spacer demo templates into a declarative `templatePlugins` registry.
- **Native CAD Workbench UI Overhaul (`cfc7b50`, `932b526`, post-tag)**: Enforced text containment across panels/overlays, eliminated horizontal scrollbars, de-webified desktop CAD modals and inspectors, and transformed Cloud Web into a native 2-pane workbench.

### Removed
- **Legacy Module Pruning (`7a39919`)**: Removed unreachable legacy agent-tools, table-import, and old Three.js scene modules.

---

## v1.2.1 - 2026-12-01

Zero-demo empty projects, end-to-end 3D persistence & solver alignment, auto-saved new `.cunlian` drafts, unified CLI-first MCP with `import_step` & build-gate verification, V4.0 dead-code removal, and giant frontend component splits.

### Added
- **Auto-Saved New Projects (`channels.ts`)**: Creating a new project now immediately persists a real `.cunlian` draft under `~/Documents/Cunlian/` (with `Save As` relocation anytime), eliminating `projectPath === null` dead-ends for CLI/MCP tools.
- **Real 3D Assembly Persistence (`stageAssemblyPatch`)**: Wired `assembly:stage-patch` IPC end-to-end so 3D mates, measurements, accepted AI mate drafts, GD&T CRUD, datums, physics specs, and MIC matrices persist directly into `.cunlian`, while protecting `assembly3d` / `stepAttachments` / `micMatrixAttachments` from 1D overwrites.
- **Bidirectional STEP Import (`mcp/tools/import-step.ts` & Chat Drop)**: Added OCCT-powered `import_step` MCP tool (registered in both `cunlian` and `cunlian-local`) and automatic 3D import when dropping/picking `.step`/`.stp` files in the chat pane.
- **Packaged MCP Build Gate (`scripts/assert-packaged-mcp.mjs`)**: Automated post-package verification spawning the packaged `cunlian-mcp` binary and asserting `initialize`, `tools/list`, and LLM-compatible flat object schemas.

### Changed
- **CLI-First Convergence**: Removed the "内置模型 API" UI entry from Onboarding, TopBar, Sidebar, and `useChatComposer`, converging 100% onto Local Agent CLI + MCP; defaulted `FEATURE_3D_ASSEMBLY_M1` to `true` and unified all 21 tools in `cunlian-local` (`read_taskbook`, `calc_chain`, `check_requirement`, `render_drawing`, `render_preview_png`, `undo_draft`, `analyze_assembly_3d`, `import_step`, `stage_mate`, `stage_measurement`).
- **Frontend Modularization**: Split `useAssembly3dM1b.ts` (1,548 → 437 LOC), `CollaborationSidebar.tsx` (1,056 → 389 LOC), and `M2CenterCanvas.tsx` (1,019 → 394 LOC) into cohesive domain sub-hooks and sub-components.

### Fixed
- **Packaged MCP & Live CLI Execution (7 Root Causes Fixed)**:
  - Fixed `local-bridge.mjs` startup `ENOENT` crash (`plate.mjs` static JSON import), added standalone `occtLoader.mjs` for `../occt-unified/`, moved `analyze_assembly_3d` solver in-process, fixed ESM `pdf.worker.mjs` resolution, and flattened `analyze_assembly_3d` `inputSchema` (removing top-level `oneOf`/`allOf`).
  - Added `tryReadyFast(300)` non-launching socket probe so `tools/list` responds in <350ms without cold-launching Electron.
  - Fixed Antigravity (`agy`) CLI registration via `agy mcp add` + `agy mcp list` detection, NDJSON `event`/`step_update`/`result` parsing, `--dangerously-skip-permissions`, Codex `--skip-git-repo-check --dangerously-bypass-approvals-and-sandbox`, macOS GUI `PATH` enrichment, and CLI disk-edit `preserveBinding` auth preservation.
- **3D Solver, Lifecycle & Export Fixes**:
  - Fixed `runAssemblySolver` parameter derivation and What-If protocol alignment + `applyAssemblySolverResult` multivariate/histogram/pareto extraction.
  - Unblocked real-project checks, `.cunlian` `fileRevisions` formal commit persistence, checkpoint undo, and frictionless local-window write grants (`autoAcquireLocalWriter`).
  - Fixed Onboarding recent project opening, removed desktop TopBar demo templates, fixed swapped `triggerBrowserBlobDownload` arguments, and eliminated remaining empty-project demo fallbacks.

### Removed
- Deleted 21 dead V4.0 Agent/Intent/DXF files (-9,175 LOC), 7 dead `src/dxf-view/` files, and 7 dead M1 presentation files.

---

## v1.2.0 - 2026-12-01

Real OCCT 3D geometry & tolerance solver end-to-end IPC, zero-mock STEP E2E & 4-layer Electron UI audit, 32k+ lines of legacy redundancy cleanup, and live layout/STEP fixes.

### Added
- **Real OCCT Assembly Runtime IPC (`assemblyRuntimeChannels.ts`, `assemblyRuntimeAdapter.ts`)**: Wired 5 real desktop IPC channels (`importStepToProject`, `evaluateAssemblyGeometry`, `suggestAssemblyMates`, `runAssemblySolver`, `exportAssemblyCad`) through Electron preload, `electronTransport`, and the Project Agent workbench.
- **Zero-Mock STEP E2E & 4-Layer Electron Audit**:
  - Added `desktop/tests/realStepEndToEnd.test.ts` validating real OCCT STEP import, HLR projection, SE(3)+GD&T tolerance solving, and STEP/DXF/SVG export with zero mocks.
  - Added `npm run verify:app` (`desktop/tests/e2e/verify-app.mjs`) auditing the packaged Electron `.app` across 4 layers (runtime console/page errors, layout clipping/occlusion across `1280×720` & `1440×900` dark/light, real 3-part STEP import + CAD/ZIP export, and 28-step interactive modal/tab crawl).

### Changed
- **Removed Silent Demo Fallbacks & Fake Counters**: Eliminated silent `createDefaultM1bAssemblyFixture()` fallback and synthetic `appliedMatesCount` counters across viewport, physics, simulation, and export flows; `cliChatBridge.ts` now reloads active `.cunlian` disk snapshots before emitting `project-updated`.

### Fixed
- **Live Layout, Scroll & STEP Import Visibility Fixes (13 → 0 audit defects)**:
  - Constrained `.pa-desktop-shell` to `100vh; overflow: hidden` so error banners no longer push the bottom viewport toolbar off-screen.
  - Fixed sidebar flex-shrink and `.pa-chat-shell` overflow so chat scroll never overlaps `.pa-composer` or crushes draft cards.
  - Moved `.pa-preview-toast` to bottom-right (`pointer-events: none`) so it never occludes the top-left assembly tree.
  - Auto-enabled 3D assembly view on successful STEP import so imported parts render immediately.
  - Made `M3CompletionView` (`.pa-completion-shell`) scroll cleanly inside `1280×720` viewports.

### Removed
- **32k+ Lines of Legacy Redundancy**: Pruned 106+ dead files including legacy 1D Web IndexedDB pages (`src/pages/*`), orphan `src/components/*` and legacy hooks, M0/v40 test scaffolds, and deprecated component props, simplifying `src/App.tsx` directly to `DesktopAgentWorkspace`.

---

## v1.1.7 - 2026-12-01

Minimalist onboarding declutter, banner cleanup, and human-readable error messages.

### Changed
- **Minimalist Onboarding (`OnboardingWizard.tsx`, -303 lines)**:
  - Removed the `01 / 02` stepper, built-in example templates section (and all 3 template cards), redundant card/hero subtitles, local executable/config/backup file paths, manual MCP JSON copy blocks, internal authority state-machine panel, Model API probe explanation, 3D assembly checkbox, and `暂不连接` skip button.
  - Organized Step 2 into quiet mode tabs (`本地 Agent CLI` | `内置模型 API`), merging local CLI agents into a single unified list that displays **only detected/ready CLIs** (hiding uninstalled clients with a concise fallback hint when none are installed).
- **Clean Status Banners & Human-Readable Error Copy**:
  - Removed the developer-facing readonly-auth & takeover banner from `WorkbenchStatusBanners.tsx`, replacing genuine disconnects with a concise notice + `重试` button (preserving the `"3D 功能未启用，点此开启"` banner).
  - Mapped raw internal error codes (`AUTH_REQUIRED`, `INVALID_SCOPE`, `WRITER_REVOKED`, `WRITER_HELD`) in user-facing messages to short plain Chinese via `formatHumanWorkbenchError`.

---

## v1.1.6 - 2026-12-01

Unified 4-CLI streaming chat page, taskbook drag-and-drop/picker, MCP draft checkpoints/preview export, interference risk diagnostics, and Windows/CSS polish.

### Added
- **4-CLI Streaming Chat Bridge (`cliChatBridge.ts`)**: Pure Node `child_process.spawn` streaming integration for **Claude Code**, **Antigravity (`agy`)**, **Codex**, and **DSH (`dsh-run`)** with automatic `.cunlian` path / 3D selection / attached taskbook injection, NDJSON/line stream parsing, process-tree stop (`taskkill /T /F` on Windows), and live `project-updated` canvas refresh.
- **Unified「对话」Page & Taskbook Drag-and-Drop**: Merged passive `活动` and built-in chat into a single `对话` tab with a quiet composer engine switcher (`Claude Code` / `Antigravity` / `Codex` / `DSH` / `模型 API`), seamless post-onboarding auto-activation, drag-and-drop + `+ 添加任务书` file attachments (PDF/STEP/images), and inline collapsible external MCP activity items.
- **MCP Draft Checkpoints & Visual Preview**: Added bounded pre-write `.cunlian.checkpoints/` snapshots + post-write disk re-read validation to `stage_change`, plus new `undo_draft` and zero-native-dep `render_preview_png` MCP tools.
- **Simulation Interference Risk (`P(gap < 0)`)**: Added distinct `干涉风险` badge and Monte Carlo `P(gap < 0)` probability in `SimulationWhatIfPanel` when a gap interval crosses below `0`, distinguished from ordinary `间隙不足`.

### Fixed
- **CSS Theme & Narrow Topbar Polish**: Removed hardcoded `color-scheme: light;` from `src/index.css`, unified `--bg-surface` / `--surface` naming across `src/index.css` and `styles/tokens.css`, and added `@media (max-width: 1500px)` topbar anti-clipping rules.
- **Windows 3D Launcher Environment Hygiene**: Added `set ELECTRON_RUN_AS_NODE=` in `寸链-开启3D装配.cmd` to prevent silent exit when launched from parent shells with `ELECTRON_RUN_AS_NODE=1`.

---

## v1.1.5 - 2026-12-01

Startup flow decoupling, legacy route cleanup (-5,000+ lines), topbar/menu streamlining, and Antigravity + DSH local MCP auto-registration.

### Removed
- **Legacy Desktop Routes & Dead Code**: Removed `#/desktop-legacy` (`DesktopWorkspace`), `#/desktop-m0-preview` (`ProjectAgentM0Preview`), `#/desktop-m1-readonly` (`ProjectAgentM1ReadonlyEntry`), their tests, and legacy menu entries (`返回旧工作台`, `只读授权视图`).

### Changed
- **Decoupled Minimal Startup Screen**: When `showOnboarding === true`, renders only a minimal `StartupTopBar` (40px drag header with macOS/Win safe-area inset + brand + theme toggle) instead of workbench chrome; removed all Step 1 skip-to-workbench buttons and the fake "使用当前项目，前往第 2 步" card; prevented escaping into an empty workbench when no project is open; disabled Step `02` before project selection; simplified templates to single-click items.
- **Streamlined Topbar, Menus & Copy**: Removed redundant right-side `本地浏览` button and duplicate project menu items; gated `查看旧项目迁移差异报告` on `hasMigrationReport === true`; stripped internal jargon from the top-right connection popover and removed exposed `FEATURE_3D_ASSEMBLY_M1` flag strings from UI copy.

### Added
- **Antigravity & DSH Local MCP Auto-Detection**: Added automatic detection, config preview snippets, and atomic one-click registration for **Antigravity** (`~/.gemini/antigravity/mcp_config.json`) and **DSH (DeepSeek Harness)** (`~/.dsh/mcp.json`) in `m1AgentRegistration.ts` and `m1WorkbenchBridge.ts`.

---

## v1.1.4 - 2026-12-01

Claude Code workbench visual redesign, CSS `@layer` cascade inversion fix, project-first 2-step onboarding with recent projects, and arbitrary-path MCP project/draft workflows.

### Fixed
- **CSS `@layer` Cascade Inversion**: Removed `@layer` / `layer(...)` wrappers from `ProjectAgentPanel.css` (keeping all 14 modular `styles/*.css` files in ordered plain `@import`s) and added scoped bare-element resets (`button`, `input`, `select`, `textarea`, `h1..h3`) so unlayered `src/index.css` styles never override workbench controls. Added `CssCascadeGuard.test.ts` regression guard.

### Changed
- **Claude Code Workbench Visual Spec**: Aligned tokens and chrome to Warm Charcoal (`#141413` / `#1B1A19` / `#232220`) & Warm Parchment (`#F2F0E9` / `#FAF9F5` / `#FFFFFF`), `1px` translucent hairlines, single terracotta accent (`#D97757` / `#C6613F`), uniform 26px borderless bar controls (40px topbar / 32px viewport bar / 36px tab bar), slim top-right deformation legend, unboxed conversation stream, collapsible monospace MCP tool steps, single-layer monospace diff approval blocks, and unified `›` composer.
- **Project-First 2-Step Onboarding**: Reordered startup onboarding to Step 1 (Create/Open `.cunlian` / Import STEP / Recent Projects / Built-in Templates) → Step 2 (Optional Local Agent MCP / Model API connection + `FEATURE_3D_ASSEMBLY_M1` toggle).

### Added
- **Arbitrary-Path MCP Create / Read / Draft Staging**: Added `create_project` and `stage_change` MCP tools and enabled arbitrary absolute `.cunlian` paths across stdio MCP and `LocalM1Authority` without requiring pre-opened GUI readonly auth, while strictly preserving human-only confirmation (`HUMAN_CONFIRMATION_REQUIRED`) for formal version commits.

---

## v1.1.3 - 2026-12-01

Windows desktop polish, persistent 3D assembly feature toggle, and responsive onboarding layout release.

### Added
- **Persistent `FEATURE_3D_ASSEMBLY_M1` UI Toggle & Banner**:
  - Added a persistent `feature-flags.json` user preference store in the Electron main process (with `localStorage` fallback in web mode) and guarded IPC/preload APIs (`getFeatureFlags`, `setFeature3dAssemblyM1`), preserving env-var override priority and immediate runtime activation.
  - Added an accessible toggle in `OnboardingWizard` and an actionable `"3D 功能未启用，点此开启"` banner in `WorkbenchStatusBanners` so double-clicked desktop users can enable 3D/GD&T/compliance workflows without setting environment variables.
- **Windows 3D Assembly Launcher**:
  - Bundled `寸链-开启3D装配.cmd` (UTF-8 CRLF) in both the portable Windows ZIP and NSIS installer, plus a Start Menu shortcut `寸链（开启3D装配）.lnk`.

### Fixed
- **Windows Executable Metadata (`forge.config.ts`)**:
  - Embedded `appCopyright` and full `win32metadata` (`CompanyName: 寸链 (Cunlian)`, `ProductName: 寸链`, `FileDescription`, `OriginalFilename`, `InternalName`) in `寸链.exe`, replacing Electron's default `GitHub, Inc.` publisher metadata.
- **Onboarding Responsive Layout (`modals.css`)**:
  - Collapsed `.pa-onboarding-options-two` to single-column stacking at `@media (max-width: 1460px)` with viewport-clamped modal width and `min-width: 0` card protection, eliminating right-edge clipping on `<= 1454px` viewports.
- **Windows AV & Self-Signed Code Signing Docs**:
  - Documented 360/antivirus silent-block troubleshooting for non-user-directory portable `.zip` installs (recommending NSIS `%LOCALAPPDATA%` installer or AV whitelist) and self-signed `.pfx` -> `.cer` trust import in `README.md` and `docs/windows-code-signing.md`.

### Testing
- Added `desktop/tests/featureFlags.test.ts`, `src/workspace/project-agent/ProjectAgentFeature3dToggle.test.tsx`, and `src/workspace/project-agent/OnboardingResponsive.test.ts`.

---

## v1.1.2 - 2026-12-01

Architecture refactoring and workflow reliability release splitting workbench CSS and session hooks into modular layers, fixing core desktop workflow blockers, and adding comprehensive E2E and lifecycle test coverage.

### Refactored
- **Modular `@layer` Stylesheets (`ProjectAgentPanel.css` -> `styles/*.css`)**:
  - Split the monolithic 5,100+ line stylesheet into 14 focused `@layer` modules (`tokens`, `primitives`, `layout`, `topbar`, `sidebar`, `viewport`, `chat`, `review`, `assembly`, `drawing`, `gdt`, `simulation`, `modals`, `export-modal`) and pruned dead classes.
- **Single-Responsibility Domain Hooks (`useWorkbenchSession`)**:
  - Decomposed `useWorkbenchSession` into 12 cohesive domain hooks (`useAgentConnection`, `useChatComposer`, `useDraftHistoryAndMigration`, `useExternalActivities`, `useExternalNotifications`, `useLocalAgentMcp`, `useModelApiConfig`, `useProjectAuthority`, `useProjectSwitching`, `useReviewAndCommit`, `useWorkbenchEvents`, `useWorkbenchShell`).

### Fixed
- **Core Desktop Workflow & Export Reliability**:
  - Resolved `writerEpoch` deadlock during write-authority transitions, fixed onboarding model API authentication, hardened `.cunlian` file lifecycle handling, repaired CAD/ZIP/audit report exports (`ExportHistoryModal`, `ReportExportMenu`), and enabled generic 3D assembly commit pipelines (`m2/pipeline.ts`).
- **Native `.cunlian` Picker & macOS Titlebar Polish**:
  - Preserved M1 template/onboarding state across read-only exit, wired native `.cunlian` file picker invocation, and fixed legacy macOS titlebar insets.

### Testing
- Added frontend full-workflow E2E tests (`ProjectAgentFullWorkflowE2E.test.tsx`), `writerEpoch` and file lifecycle tests, domain hook unit tests (`useProjectAuthority`, `useReviewAndCommit`, `useWorkbenchShell`), export modal tests, and desktop full-lifecycle / onboarding / generic 3D commit integration tests.

---

## v1.1.1 - 2026-11-29

Workbench UI/UX polish release introducing a full-bleed viewport with floating compare window, 2D/3D anti-occlusion annotation layout, macOS topbar integration, a minimalist export/history modal, and a unified review tasks panel.

### Added & Changed
- **Full-Bleed Viewport & Floating Compare Window (`FloatingCompareWindow`)**:
  - Upgraded the central 3D/2D canvas to a full-bleed workspace layout with a draggable floating comparison window (`FloatingCompareWindow`) for side-by-side model and engineering drawing inspection without splitting away main canvas area.
- **2D/3D Anti-Occlusion Annotation Layout (`drawingAnnotationLayout` / `Gdt3dOverlayLayer`)**:
  - Added deterministic 2D engineering drawing annotation collision avoidance (`drawingAnnotationLayout.ts`) and enhanced 3D GD&T callout placement (`Gdt3dOverlayLayer.tsx`, `gdt3dMath.ts`) to prevent overlapping dimensions, leaders, and feature control frames.
- **macOS Topbar Integration (`WorkbenchTopBar`)**:
  - Refined the integrated 36px custom titlebar (`WorkbenchTopBar.tsx`) with streamlined view switching, quick local browse trigger, and native macOS traffic-light safe-area alignment.
- **Minimalist Export & History Modal (`ExportHistoryModal`)**:
  - Consolidated formal versions, uncommitted drafts, revision history, and offline audit report export (HTML / PDF / CSV / JSON) into a single clean modal (`ExportHistoryModal.tsx`).
- **Unified Review Tasks Panel (`ReviewTasksPanel`)**:
  - Unified review tasks, approval gates, and collaboration workflow controls into a dedicated `ReviewTasksPanel` component for clearer engineering sign-off.

---

## v1.1.0 - 2026-11-27

Desktop window chrome modernization and warm-neutral UI/UX redesign release aligned pixel-for-pixel to the v4 workbench prototype across Desktop and Cloud/Web.

### Added & Changed
- **Native Desktop Window Chrome & Dynamic Titlebar Theme Bridge**:
  - **Windows**: Removed the native menu bar (`setMenu(null)` / `autoHideMenuBar: true`) and enabled a 36px `titleBarOverlay` with real-time theme synchronization (`window.cunlianDesktop.setTitleBarTheme('dark' | 'light')`) and safe-area inset reporting (`windowChrome`).
  - **macOS**: Adopted `titleBarStyle: 'hiddenInset'` with `trafficLightPosition` tuned for the 36px custom top bar while keeping standard macOS application menus and keyboard shortcuts intact.
- **Warm-Neutral Design System & Site-Wide De-AI-Slop Polish**:
  - Aligned typography, warm-neutral dark/light palettes, hairline borders, and quiet visual hierarchy pixel-for-pixel to the v4 prototype, removing decorative gradients, glow effects, and noisy AI-badge chrome across the workbench.
- **36px Unified Top Bar, Integrated Project Menu & 5px Resizable Dual-Pane Layout**:
  - Consolidated project switching, templates, import/export, theme switching, and legacy workbench navigation into the 36px custom titlebar with automatic platform safe-area insets (`leftInsetPx` on macOS, `rightInsetPx` on Windows).
  - Added a persistent 5px draggable split handle (`useWorkbenchLayout`) between the 3D/2D viewport and the right-hand collaboration pane.
- **Decluttered 3D Viewport & Monochrome Warmth Displacement Heatmap**:
  - Cleared redundant floating chrome from the 3D canvas, refined assembly tree and context action pills, and upgraded compliant deformation visualization to a monochrome warm-amber heatmap.
- **Claude Code-Style Quiet Collaboration Stream & `cloud/web` Sync**:
  - Redesigned the right-hand agent/review stream for calm, scannable engineering telemetry and synchronized the warm-neutral visual system to the `cloud/web` review console.

---

## v1.0.3 - 2026-11-26

Repository slimming, dependency cleanup, cross-layer deduplication, and STEP/OCCT 7.8.1 compliance documentation refresh release.

### Changed & Cleaned Up
- **Repository Slimming (-1,913 files / -79.4 MB)**:
  - Pruned legacy Vitest/Vite configs, zero-reference historical scripts, outdated milestone E2E/evidence artifacts, and duplicate license copies, while archiving historical process docs under `docs/archive/` and keeping `benchmarks/` untouched.
- **Removed Deprecated `replicad-opencascadejs` (22.9 MB) & Fixed Cloud Dockerfile**:
  - Removed the deprecated `replicad-opencascadejs` production dependency along with obsolete M0 geometry probe code and updated `cloud/deploy/Dockerfile` accordingly.
- **Eliminated `m2`/`m3` Cross-Layer Duplication & Unified `mic-solver` Types**:
  - Deduplicated `m2WorkbenchBridge.ts` and `m3WorkbenchBridge.ts` cross-layer logic and consolidated `mic-solver.d.ts` into a single canonical definition at `src/types/mic-solver.d.ts`.
- **Refreshed Bundled STEP / OCCT 7.8.1 Compliance Documentation**:
  - Refreshed `NOTICE`, `THIRD-PARTY-NOTICES.md`, and `docs/step-*.md` to accurately reflect the unified OCCT 7.8.1 XCAF WASM runtime (`occt-unified/`) with full LGPL-2.1-only + OCCT Exception release gate verification.

---

## v1.0.2 - 2026-11-26

Benchmark-driven engineering upgrade release improving STEP import resilience, AI mate drafting precision/recall, and offline CSV audit report provenance.

### Fixed & Improved
- **STEP Partial Root Transfer Resilience (`NIST FTC-09`)**:
  - Updated `stepImport.mjs` / `topology.mjs` to gracefully accept partial OCCT STEP root transfer when valid solids/shapes are recovered instead of failing the entire import, lifting NIST MBE PMI STEP import and HLR orthographic projection coverage from `9/10` to `10/10`.
- **AI Mate Drafting Precision/Recall & DOF Accuracy (Suite B)**:
  - Upgraded `mateDrafts.ts` with 2D planar contact overlap area checks, cylindrical axial span verification, and floating-clearance detection across multi-part assemblies, raising Suite B mate recommendation to `100%` Precision / `100%` Recall / `100%` F1 with `0` residual DOF delta across all 5 local assembly benchmarks.
- **CSV Offline Audit Provenance (`EvidenceRef` Appendix) & Reproducibility**:
  - Added an RFC 4180 compliant `EvidenceRef` audit appendix to CSV report exports (`src/report/exportReport.ts`), achieving 3/3 format coverage (HTML, JSON, CSV) for Suite E (`E4` PASS) and synchronizing the source privacy manifest baseline so `evidenceRepro.test.ts` passes cleanly.

---

## v1.0.1 - 2026-11-26

Patch release fixing out-of-the-box desktop GA workflows, built-in template switching, read-only authorization ergonomics, and Windows P0 packaging/IPC reliability.

### Fixed
- **Desktop Out-of-the-Box 3D / GD&T / Compliant / Report GA**:
  - Enabled 3D assembly, 10-type GD&T, compliant physics, and audit reporting by default in the packaged desktop workbench.
  - Fixed offline PDF report printing via a hidden iframe (no external popups or network dependency) with clean HTML/CSV/JSON export fallbacks.
- **Built-in Templates & Warpage Displacement Field**:
  - Verified all 3 built-in templates (`builtin-mounting-plate`, `builtin-shaft-spacer`, `builtin-compliant-cover-warpage`) load distinct 3D assemblies and 2D drawings, with subdivided cover mesh geometry producing non-zero warpage displacement fields.
- **Read-Only Authorization Controls**:
  - Added direct read-only launch and full close/exit affordances (`×`, `取消/退出`, `Esc`, and backdrop click) on the authorization modal.
- **Windows P0 Fixes**:
  - Normalized Windows `file:///C:/...` and UNC paths in `rendererUrl.ts` for the IPC `SenderGuard` (resolving "没有 IPC 权限" errors on Windows).
  - Replaced macOS `ditto` with a UTF-8 clean Windows ZIP builder (`scripts/build-win-zip.mjs`, 100% UTF-8 flag bit `0x800` and 0 AppleDouble `._*` entries).
  - Added `startupDiagnostics.ts` crash logging and native error dialogs for startup failures.
  - Hardened the NSIS Windows x64 installer with PE `VersionInfo` (`1.0.1.0`), standard `zlib` compression, and an optional Authenticode RFC 3161 signing hook.

---

## [1.0.0] - 2026-11-26 (GA)

Official General Availability release completing the 3D assembly, full 10-type GD&T, compliant physics + MIC/FEA sidecar, offline audit reporting, and dual-mode Desktop + Cloud/AgentArts platform.

### Added
- **5 Advanced GD&T Controls (10 GD&T Types Total)**:
  - Surface Profile (`profile-surface`, including unequal bilateral `UZ` outer fraction), Circular Runout (`circular-runout`), Total Runout (`total-runout`), Cylindricity (`cylindricity`), and Composite Position (`composite-position` with upper/lower segments & pattern grouping), coupled with 3-2-1 DRF, MMC/LMC bonus, and datum shift.
  - 3D visual feature control frames & runout/profile overlays in both Desktop and Cloud/Web viewports.
- **Offline Audit Simulation Reports (`HTML` / `PDF` / `CSV` / `JSON`)**:
  - Self-contained offline report engine (`src/report/`) with zero external CDN links, embedding `projectId`, `revision`, `checksetFingerprint`, deterministic `seed`, SHA-256 digest, rigid-vs-compliant Cp/Cpk/PPM summary, sensitivity/Pareto charts, and full `EvidenceRef` provenance appendix.
  - Wired end-to-end across Desktop IPC (`exportSimulationReport`), MCP (`export_simulation_report`), Cloud REST (`POST /api/v1/projects/:id/report`), and Desktop/Cloud UI.
- **Dual-State GA Verification & Documentation**:
  - Extended `scripts/cloud-smoke.mjs` to verify both `FEATURE_3D_ASSEMBLY_M1=false` competition baseline and `FEATURE_3D_ASSEMBLY_M1=true` 3D + 10 GD&T + compliant + HTML/CSV/JSON report export.
  - Cloud / AgentArts deployment documentation (`docs/cloud-deployment.md`).

### Performance
- 50,000-sample 3D + 10 GD&T + 4 compliant physics Monte Carlo simulation completes in `< 1.0s` on Apple M4 (`< 2.2s` budget); incremental What-If completes in `< 260ms` (`< 350ms` budget).

---

## [0.8.0-beta] - 2026-11-26 (M4 Compliant Assembly & MIC/FEA)

### Added
- **4 Analytical Compliance Models**: Axial compression/preload springback (`axial-compression`), Kirchhoff thin-plate clamping warpage (`kirchhoff-plate`), Euler–Bernoulli beam bending (`euler-beam`), and uniform/bonded-layer thermal distortion (`thermal-expansion`), coupled directly into assembly Monte Carlo trials with common random draws.
- **MIC Influence Matrix & FEA Sidecar Protocol**: High-speed batch MIC evaluator (`50k` samples in `< 10ms`), `.mic.json` attachment canonicalization + SHA-256 provenance, and zero-bloat (`+0 MB` bundled binaries) FEA sidecar discovery protocol (`docs/fea-mic-plugin.md`).
- **3D Deformation Visualization**: Vertex-color displacement heatmaps, 60fps deformation animation, rigid-vs-compliant Cpk/PPM comparison, and `compliantSnapshot` in Cloud `GET /review`.
- **MCP & Cloud Tools**: `stage_physics`, `import_mic_matrix`, `analyze_compliant_stackup`, and `detectFeaSidecars`.

---

## [0.7.0-beta] - 2026-11-25 (M3 3D GD&T & Unified XCAF OCCT)

### Added
- **Core 3D GD&T Engine**: 3-2-1 Datum Reference Frames (A/B/C), MMC/LMC material bonus, datum shift, and 5 foundational GD&T controls (Position, Parallelism, Perpendicularity, Flatness, Coaxiality) in a resident solver worker.
- **Unified XCAF OCCT 7.8.1 WASM Kernel**: Consolidated single `cunlian_occt.wasm` with full LGPL-2.1-only + OCCT Exception compliance gate (`npm run check:release:step`), CycloneDX SBOM, and external replacement opt-in.
- **GD&T MCP & Cloud Wiring**: `stage_datum`, `stage_gdt`, `analyze_gdt_stackup`, and `gdtSnapshot` in Cloud `GET /review`.

---

## [0.5.0-beta] – [0.5.3-beta] - Mechanical Drawing Agent & Cloud Foundation

### Added
- Dual-entry mechanical drawing workbench (local `cunlian-local` stdio MCP bridge + 10 built-in OpenAI-compatible model API presets).
- Real 3D Three.js picking + real 2D SVG/DXF(R12/2000)/PDF orthographic drawings with bidirectional feature-to-dimension highlighting.
- Asynchronous drawing pipeline, out-of-order revision guards, single-writer lease protocol, human-confirmed atomic `.cunlian` commits, and legacy 1D integer-`q` spacer stackup compatibility.
- Cloud Streamable HTTP MCP + OpenAPI REST server (`cloud/server/`) and Windows x64 NSIS installer + macOS arm64 desktop packaging.
