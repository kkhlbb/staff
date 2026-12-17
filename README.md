# 寸链（Cunlian）· 机械制图与三维装配公差 Agent 工作台

> **最新版本**：[`v1.3.0`](https://github.com/kkhlbb/staff/releases/tag/v1.3.0)（[Latest Release](https://github.com/kkhlbb/staff/releases/latest)）｜**实测基准**：[`Cunlian-Bench v1`：25 PASS / 4 FAIL / 4 SKIP](docs/BENCHMARK.md#cunlian-bench-v1-全链路实测成绩单)｜**美标 ASME 基准**：[`ASME-Suite`：4/4 PASS](benchmarks/asme-suite/reports/latest.md)
> **技术架构**：Electron + React + TypeScript + Open CASCADE 7.8.1 Unified XCAF WASM
> **开源许可**：MIT（Open CASCADE LGPL-2.1-only + OCCT Exception 与第三方组件许可见 [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md)）

**寸链**是一个面向机械设计与装配变更的**工业级严格审查与放行工作台**（桌面 + 云端双模）：**AI 负责理解需求与提议，所有精确几何与公差操作必须通过 Open CASCADE 7.8.1 + ASME Y14.5 / Y14.3 / ISO 286 确定性内核与指纹绑定人机审签门禁逐项审查，做到零幻觉、零静默改图、不合规绝不放行。**

---

## 一、核心能力（`v1.3.0`）

| 能力领域 | `v1.3.0` 实装能力 |
|---|---|
| **统一 OCCT 7.8.1 XCAF WASM 几何内核** | 单一统一 `cunlian_occt.wasm`（Open CASCADE 7.8.1，LGPL-2.1 + OCCT Exception，支持动态替换与完整源码/SBOM 溯源），覆盖 STEP AP214/AP203 装配导入、XCAF 装配树与特征提取、三维构形、**2D HLR 矢量工程图**与 AP214 STEP / SVG / DXF / PDF 导出，内置 Three.js 真 3D 拾取。 |
| **10 类 GD&T 6-DOF 小位移旋量（SDT）与柔性形变公差仿真** | 支持 3-2-1 基准参考系（DRF A/B/C）、MMC/LMC 实体补偿与共享基准偏移（Datum Shift），覆盖 **10 类 GD&T**：位置度、平行度、垂直度、平面度、同轴度、轮廓度（含不等双边 `UZ`）、圆跳动、全跳动、圆柱度、复合位置度。<br>原生耦合 **4 类解析柔性模型**（轴向压紧回弹、Kirchhoff 薄板压装变形、Euler–Bernoulli 悬臂/简支梁弯曲、热膨胀/双层热翘曲）与 **MIC 刚度/影响系数矩阵** 批量评估（+0 MB 内置 FEA 二进制），支持 CalculiX / Code_Aster / ANSYS / Abaqus 外置 FEA Sidecar 协议与 **3D 变形云图动画**（刚性 vs 柔性 Cp/Cpk/PPM 对比）。 |
| **AI 装配配合关系草稿与人机确认闭环** | 基于装配几何特征自动生成配合关系草稿（面接触、同轴、浮动间隙等），经 SE(3) 求解器执行收敛性与欠约束诊断；**零静默改图**——必需条款未通过严禁提交正式版，所有写入授权、接管与正式提交均须人工确认并校验修订指纹（`checksetFingerprint`）。 |
| **离线工程审计报告（HTML / PDF / CSV / JSON）** | 一键导出四格式自包含离线报告（零外部 CDN/字体依赖），内置 `EvidenceRef` 完整溯源、`appVersion` 版本标识、`projectId`、`revision`、`checksetFingerprint`、确定性随机种子 `seed`、SHA-256 摘要及 GD&T/柔性贡献度图表；桌面 IPC、MCP（`export_simulation_report`）与 Cloud REST 全链路同源一致。 |
| **工业级严格审查门禁与 AgentArts RAG 知识库** | 内置 7 项带标准条款编号的确定性放行门禁（`evaluate_review_gate`：`GATE-EVID-01`、`GATE-DRAW-01`、`GATE-ASME-01`、`GATE-INTF-01`、`GATE-CPK-01`、`GATE-THERM-01`、`GATE-ISO286-01`），在云端 Web 审阅台（`ReviewPage`）显式展示 `BLOCK`（硬拦截）/ `WARN`（预警）/ `PASS` 清单；配套 4 份单一真源 AgentArts RAG 知识库（[`cloud/agentarts/kb/`](cloud/agentarts/kb/)），支持审签备注 `reviewNote` 自动沉淀 `ragLesson` Markdown 回流知识库。 |
| **双模部署：桌面端 + 云端 / AgentArts** | **桌面端**：一键检测并配置 Claude Code / Antigravity / Codex / DSH / Claude Desktop / Cursor / Windsurf 的 `cunlian-local` stdio MCP 桥接与本地 CLI 对话工作流（自 `v1.2.1` 起桌面 UI 已收敛至本地 Agent CLI + MCP，不再内置模型 API 表单）。<br>**云端 / AgentArts**：支持 **33 个**扁平 Schema Streamable HTTP MCP 工具、4 角色最小权限 ACL、OpenAPI REST、写入租约（Writer Lease）、多温区热-公差耦合（`-40/+20/+85℃`）、ISO 286 工艺成本优化与帕累托多方案对比。 |
| **旧项目数据兼容** | 完整兼容旧版 `.cunlian` 隔套一维整数 `q`（`1q = 0.0001 mm`）尺寸链项目与安装板任务书项目存档，统一在现代化 M1 双入口工作台内打开与编辑。 |

---

## 二、权威基准实测（Cunlian-Bench v1）

完整评测口径、逐项状态、实测缺陷与数据归属见 [`docs/BENCHMARK.md`](docs/BENCHMARK.md)，机器可读逐项指标见 [`docs/benchmarks/cunlian-bench-v1-report.json`](docs/benchmarks/cunlian-bench-v1-report.json)。

- **External 模式总成绩（最近一次全量外部实测基线：`v1.0.2`，待接入 CI 刷新至 `v1.3.0`）**：**`25 PASS / 4 FAIL / 4 SKIP`**（共 33 项；较 `v1.0.1` 的 `19 PASS / 10 FAIL / 4 SKIP` 提升 **+6 PASS**，冷缓存离线模式 `18 PASS / 1 FAIL / 14 SKIP`）。
- **测试环境与口径**：产品版本 `1.0.2`（实测源码 SHA `23499df`），Apple M4（10 逻辑核心、16 GiB、macOS arm64、Node `v26.12.1`），固定随机种子 `20261126`，统计仿真 `50,000` 样本。

| 评测套件 | External 结果 (PASS/FAIL/SKIP) | 关键实测指标（严格对照 `cunlian-bench-v1-report.json`） |
|---|---:|---|
| **Suite A · NIST STEP 导入与 HLR** | `8 / 4 / 0` | NIST STEP 导入 **10/10 (100%)**、三视图 HLR 投影 **10/10 (100%)**；导入耗时 p50 / p95 **`733.82 / 1458.85 ms`**，HLR 耗时 p50 / p95 **`388.18 / 2394.78 ms`**；本地双件 XCAF 夹具（`A3-LOCAL-XCAF`）与 10 轮加载/释放内存门禁（`A5`）均 PASS。 |
| **Suite B · AI 装配配合草稿与 SE(3) 求解** | `5 / 0 / 1` | Precision **100%** / Recall **100%** / F1 **100%**（`TP/FP/FN = 31/0/0`），求解收敛率 **100%**，欠约束分类准确率 **100%**，剩余自由度误差全 **0**，平均求解耗时 **2.05 ms**。 |
| **Suite C · 公差求解精度与性能（10 类 GD&T）** | `6 / 0 / 0` | 轴向极值误差 **0 q**（50k MC vs RSS 相对误差 **0.27%**）；MMC 补偿与共享基准偏移相对误差 **0.0062%**；同轴度/跳动最大相对误差 **0.00028%**（序违例 **0**）；不等轮廓度相对误差 **0.055%**；50,000 样本 3D 全算 **642.27 ms**，MMC / RFS 增量 What-If **3.21 / 2.59 ms**。 |
| **Suite D · 柔性形变仿真与 MIC 矩阵** | `4 / 0 / 1` | 轴向压紧、悬臂/简支梁弯曲、热膨胀/双层热翘曲解析对比最大相对误差 **`< 1e-15`**（轴向 `0`、悬臂梁 `1.25e-16`、热弯曲 `2.54e-16`）；MIC 矩阵最大相对误差 **`0`**，`16×6`（50,000 样本）批处理 **`7.73 ms`**，4 类柔性 + 10 类 GD&T 全耦合 **`874.11 ms`**。 |
| **Suite E · 离线报告审计与工程安全合规** | `2 / 0 / 2` | `E3` 退化基准 / 非法修饰符 / 写入租约冲突 / 过期指纹提交拦截全 PASS；`E4` 自动化校验覆盖 HTML / CSV / JSON 三格式 `EvidenceRef` 与审计字段 **`3/3`**（产品导出四格式 HTML / PDF / CSV / JSON 均内置 `EvidenceRef` 与 `appVersion`），12 条报告结论按种子精确复现零偏差。 |

> **诚实说明（剩余 FAIL 与 SKIP 原因）**
> - **4 项 FAIL（`A3-FTC-07/08/09/10`）**：NIST 官方这 4 个 FTC STEP 源文件本身为单零件文件（`assemblyOccurrences = 0`），不满足多件装配门禁 `≥ 2` occurrence 的阈值；4 个文件均已成功导入实体并完成三视图投影（NIST 导入 `10/10`、投影 `10/10`），属外部测试数据特性而非导入失败，本地双件 XCAF 夹具（`A3-LOCAL-XCAF`）已 PASS。
> - **4 项 SKIP**：`B-FUSION360`（缺少符合许可且带固定校验和的研究子集）、`D4`（四角夹紧单调性已执行，缺 CalculiX 与独立参考位移场）、`E1`（缺 6 份外部真 PDF，不以历史数据顶替）、`E2`（关闭 `FEATURE_3D_ASSEMBLY_M1` 时云端按预期返回 `FEATURE_DISABLED`，开启态数值零偏差）。

**本地一行复现**（需 Node.js 24+）：

```bash
# External 模式（自动下载并按 SHA-256 校验 NIST 样本）
npm run bench:v1:external -- --out /tmp/cunlian-bench-v1-external.json

# 或冷缓存离线模式
npm run bench:v1 -- --out /tmp/cunlian-bench-v1-offline.json
```

### 美标 ASME 外部权威 Benchmark 对标（`ASME Y14.5-2018 / Y14.3 / Y14.2`）

寸链制图与公差分析引擎全面对齐美标 ASME 体系（默认 `third-angle` 第三角投影，支持 DXF 2000 独立 `HIDDEN` 虚线层、ASME Y14.2 `2:1` 线宽 `0.50/0.25 mm`、第三角投影符号、ASME Y14.5 GD&T 特征控制框与 ANSI31 45° 剖面线），并通过 [`benchmarks/asme-suite/`](benchmarks/asme-suite/) 自动化对接四套国际权威基准（完整报告见 [`benchmarks/asme-suite/reports/latest.md`](benchmarks/asme-suite/reports/latest.md) 与 [`latest.json`](benchmarks/asme-suite/reports/latest.json)）：

- **离线快速回归总成绩**：**`4/4 PASS`**（总耗时 **`334.19 ms`**，覆盖 OCCT STEP 解析、ASME DXF/SVG 读回、多温区热耦合、帕累托多方案决策与零幻觉蓝图抽取）。

| 评测维度 | 对标权威 Benchmark | 实测状态 | 耗时 | 关键实测指标（对照 `benchmarks/asme-suite/reports/latest.json`） |
|---|---|:---:|---:|---|
| **1. GD&T 与工程图合规** | **NIST MBE PMI**（ASME Y14.5 / Y14.3） | **PASS** | `172.62 ms` | STEP 校准解析 **100%**；ASME Y14.3/Y14.5/Y14.2 DXF 2000 五项合规 **100%**（第三角符号、独立 `HIDDEN` 虚线层、`2:1` 线宽 `370=50/25`、`GDT` 框格、`SECTION` 剖面线）；ISO 286 公差重分配 **Cpk = 1.33** |
| **2. 2D 工程图 ↔ 3D 模型** | **CADGenBench**（第三角多视图 ↔ STEP） | **PASS** | `32.55 ms` | 3 组参数化 3D 变体几何有效性 **100%**，改图回环尺寸保真度 **100%**，综合 **CAD Score = 100** |
| **3. 多零件 3D 装配与多物理场** | **Fusion 360 Gallery Assembly** | **PASS** | `29.88 ms` | 3 零件装配 STEP 解析 **100%**，装配体包围盒干涉配对全检（3 对），`-40 / +20 / +85℃` 多温区热耦合最劣工况 **Cpk = 1.7002**，成本-良率帕累托前沿 **2** 个非支配解 |
| **4. 机械蓝图读图与防幻觉** | **MechVQA** | **PASS** | `16.57 ms` | 生产提取器字段召回率 **100%**（3/3 候选组），空白/缺参图纸幻觉候选 **0**（**零幻觉率 100%**） |

```bash
# 一键运行 4 维度 ASME 离线基准并刷新 latest.json / latest.md
npm run bench:asme

# 拉取外部官方 NIST STEP 样本（含 SHA-256 校验）并运行全量 ASME 基准
npm run bench:asme:external
```

---

## 三、下载与体验（`v1.3.0`）

前往 **[GitHub Releases `v1.3.0`](https://github.com/kkhlbb/staff/releases/tag/v1.3.0)** 或 **[Latest Release](https://github.com/kkhlbb/staff/releases/latest)** 下载对应平台安装包，并对照 `SHA256SUMS.txt` 校验文件完整性：

| 平台 | 发布包 | 说明 |
|---|---|---|
| **macOS (Apple Silicon / arm64)** | `cunlian-v1.3.0-macOS-arm64.zip` | 解压拖入 `/Applications` 使用 |
| **Windows x64（安装程序，推荐）** | `cunlian-v1.3.0-windows-x64-setup.exe` | NSIS 每用户安装程序（安装至 `%LOCALAPPDATA%`），内置命名管道、`cunlian-mcp.cmd` 桥接与「开启 3D 装配」开始菜单入口 |
| **Windows x64（便携版）** | `cunlian-v1.3.0-windows-x64.zip` | 免安装解压即用，内置 `寸链-开启3D装配.cmd`（以 `FEATURE_3D_ASSEMBLY_M1=true` 启动） |
| **校验清单** | `SHA256SUMS.txt` | 所有发布包 SHA-256 校验和 |

### 签名与首次启动说明

- **macOS arm64**：当前为 ad-hoc 签名、未公证；下载解压后首次打开若遇 Gatekeeper 提示，可执行：
  ```bash
  xattr -dr com.apple.quarantine /Applications/寸链.app
  ```
- **Windows x64**：当前社区版未附商业代码签名，首次下载运行前请先对照 `SHA256SUMS.txt` 校验完整性：
  ```cmd
  certutil -hashfile cunlian-v1.3.0-windows-x64-setup.exe SHA256
  ```
  校验一致后，若遇 Windows SmartScreen 拦截提示，点击「更多信息」→「仍要运行」。
  - **杀毒软件拦截 / 双击无响应排查**：便携版 `.zip` 若解压至非用户目录或数据盘（如 `D:\`、`E:\`），可能被 360 安全卫士等杀软主动防御静默拦截而出现「双击无响应」。**建议优先使用 NSIS 安装程序（自动安装至 `%LOCALAPPDATA%`）**，或将解压目录加入安全软件白名单/信任区后重试；如需启用三维装配工作流，可直接双击目录内 `寸链-开启3D装配.cmd`（或开始菜单「寸链（开启3D装配）」）。
  - **代码签名与自签名证书信任**：如需配置 Authenticode 代码签名（SignPath.io / Azure Trusted Signing / 本地 PFX）或在企业内网导入自签名 PFX 证书信任（`certutil` / `mmc`），详见 [`docs/windows-code-signing.md`](docs/windows-code-signing.md)。

---

## 四、Agent 权限与安全边界

- **本地 & 云端 MCP 工具**：涵盖项目授权与写入租约（`capabilities`、`authorizeProject`、`acquireWriter`、`takeOverWriter`、`revokeWriter`、`readWriterContext`）、草稿与尺寸链计算（`stageChange`、`moveRightHoleX`、`calc_chain`、`check_requirement`、`render_drawing`、`read_taskbook`、`describe_project`）、三维 GD&T 与柔性分析（`stage_datum`、`stage_gdt`、`analyze_gdt_stackup`、`stage_physics`、`import_mic_matrix`、`analyze_compliant_stackup`）及离线审计报告（`export_simulation_report`）。
- **硬架构边界**：模型不直接算数、不自行判定合规、不执行任意代码、拿不到主进程或人工签发的正式提交授权；写入授权、接管与正式提交均须人工确认并校验文件绑定与修订指纹。详见 [`ADR-001`](docs/adr/ADR-001-证据模型.md)。

---

## 五、本地验证与构建

需要 Node.js 24+。

```bash
npm ci

# 一键运行 CI 核心静态检查、合规门禁与全部单元/桌面/MCP/云端/STEP 测试
npm run check:ci

# 或按模块分步运行：
# 代码、类型与 LGPL 2.1 / XCAF 合规门禁
npm run lint
npm run typecheck
npm run typecheck:desktop
npm run check:release:step

# 全量自动化测试套件
npx vitest run --pool=forks --maxWorkers=1
npm run test:desktop
npm run test:mcp
npm run test:cloud
npm run test:step-kernel
npm run test:step-license
node --import ./mcp/register-ts.mjs --test src/core/solver/test/*.node.test.mjs
node src/core/solver/test/advancedGdtBenchmark.mjs
npm run cloud:smoke

# 生产构建与多平台打包
npm run build
npx vite build --config cloud/web/vite.config.ts
npm run package:desktop -- --arch=arm64                 # macOS arm64
npm run package:desktop -- --platform=win32 --arch=x64  # Windows x64
```

---

## 六、数据与隐私

- 几何构形、STEP XCAF 导入/导出、二维投影、10 类 GD&T 与柔性装配仿真、HTML/PDF/CSV/JSON 报告与 SVG/DXF 渲染全部在**本机完成，不联网**。
- 项目存档保存在你指定的 `.cunlian` 文件（ZIP：项目数据、来源附件与 MIC 矩阵原始字节、版本、事件日志与快照）。
- 唯一外发网络请求来自你主动调用的本地 Agent CLI 工具或自托管云端实例；凭据经系统钥匙串 / Electron `safeStorage` 加密保存，明文不落盘。

---

## 七、仓库目录结构

```text
src/core/solver/              3D 装配求解器、10 类 GD&T 引擎、4 类解析柔性模型与 MIC 批量评估器
src/core/geometry/            统一 XCAF OCCT WASM 装配几何提取与构形 worker
src/report/                   离线 HTML/PDF/CSV/JSON 仿真审计报告引擎
src/transport/                桌面 IPC / 云端 HTTP 双模统一传输层
src/workspace/project-agent/  主工作台（双入口向导、3D 热力图/GD&T 框格、2D SVG 画布与报告导出）
desktop/                      Electron 主进程、Preload 受控桥接与本地 MCP 端点
cloud/                        Cloud / AgentArts Streamable HTTP MCP、OpenAPI REST 服务与只读审查 Web UI
mcp/                          本地桥接 cunlian-local 与只读/计算 MCP 服务
benchmarks/                   Cunlian-Bench v1 与美标 ASME 4 维度自动化基准测试套件
docs/                         架构决策（ADR）、基准成绩单（BENCHMARK）、MIC/FEA 插件协议与验收文档
```
