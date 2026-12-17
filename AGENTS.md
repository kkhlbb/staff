# AGENTS.md

本仓库实现「寸链（Cunlian）」机械制图与三维装配公差 Agent 工作台（当前基线 `v1.3.0`，涵盖桌面端 Electron、云端 / AgentArts Streamable HTTP MCP 与 OpenAPI REST、统一 OCCT 7.8.1 XCAF WASM 内核、10 类 GD&T 6-DOF 与柔性形变仿真、PDF 任务书抽取及离线审计报告）。

历史早期一维隔套 MVP 规格已归档于 `docs/archive/MVP开发文档.md`；现行架构决策、基准与合规边界见 `README.md`、`docs/adr/`、`docs/BENCHMARK.md` 与 `docs/step-license-provenance.md`。

## 核心工程红线

- **确定性内核唯一实现**：一维公差计算内核（`src/domain`）、三维装配/GD&T/柔性/门禁求解内核（`src/core/solver`）与 OCCT 几何内核（`src/core/geometry`）是唯一的计算与几何实现，不依赖 UI、存储或 AI；UI 与 AI 不得另写公式、不得自行判定合规。
- **整数单位 `q` 精度边界**：一维隔套与整数尺寸链数值一律使用整数单位 `q`（`1q = 0.0001 mm`），禁止以 `parseFloat * 10000` 作为唯一转换；不破坏既有公式、输入精度、确定性随机种子或验收结果。
- **人机审签与零静默改图**：AI 仅负责理解需求与生成草稿；写入授权、接管与正式提交均须经人工确认、校验修订指纹（`checksetFingerprint`）与 `reviewGate` 放行门禁，禁止绕过安全边界。
- **OCCT 7.8.1 LGPL-2.1 资产与合规门禁**：`vendor/occt-unified/` 资产哈希以 `desktop/main/cad/stepAssetManifest.ts` 与 `STEP-NARROW-SBOM.cdx.json` 为准，修改许可材料或资产后必须通过 `npm run check:release:step` 与 `npm run test:step-license`。
- **可核实依据与验证**：重要功能或重构开工前，需核实可靠参考样本（官方文档、工程标准或成熟开源项目），并在 PR / 提交说明中写明参考来源；合入前运行 `npm run check:ci`（或对应的静态检查与测试门禁）。

## 协作与发布纪律

- **开发分支**：功能与修复在独立分支（如 `agent/dsh-<任务号>`、`agent/gpt-<任务号>` 或 `fix/<主题>`）推进，不在 `main` 上直接提交。
- **审批边界**：推送远端（`git push`）、删除分支/历史重写、对外发布需经仓库所有者本人明确批准。
