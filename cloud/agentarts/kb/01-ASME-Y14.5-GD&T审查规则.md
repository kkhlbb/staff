# 01 · ASME Y14.5-2018 GD&T 与工程图严格审查规则

> **适用范围**：寸链（CunLian）需求解析、设计建模、公差校验与审签放行多智能体 RAG 检索。
> **规范依据**：ASME Y14.5-2018、ASME Y14.3（第三角投影）、ASME Y14.2（线型与线宽）、NIST MBE PMI Validation & Conformance Test Suite（FTC 06–11 / CTC 01–05）。

---

## RULE-ASME-01 · 3-2-1 基准参考系（DRF）完整性审查
- **门禁级别**：`BLOCK`（不满足禁止放行）
- **标准条款**：ASME Y14.5-2018 §4.11（Datum Reference Frame）
- **审查要求**：
  1. 任何位置度（`position`）、垂直度（`perpendicularity`）、平行度（`parallelism`）、同轴度（`concentricity`）、跳动（`runout` / `total-runout`）特征控制框必须引用已在装配体中定义的有效基准（`A | B | C`）。
  2. 第一基准（Primary）约束 3 个自由度（通常为大平面），第二基准（Secondary）约束 2 个自由度，第三基准（Tertiary）约束 1 个自由度；禁止三基准共面或基准轴线退化重合。
  3. 形状公差（平面度 `flatness`、圆柱度 `cylindricity`）禁止附加外部基准引用。
- **对应寸链工具**：`stage_datum`、`stage_gdt`、`analyze_gdt_stackup`、`evaluate_review_gate`

---

## RULE-ASME-02 · 实体条件修饰符（MMC / LMC / RFS）合法性审查
- **门禁级别**：`BLOCK`
- **标准条款**：ASME Y14.5-2018 §2.7 & §2.8（Rule #1 & Material Condition Modifiers）
- **审查要求**：
  1. `MMC (M)`（最大实体条件）与 `LMC (L)`（最小实体条件）**仅允许**应用于尺寸要素（Feature of Size，如孔、轴、槽宽），严禁应用于单一表面（如平面度、单面轮廓度）。
  2. 启用 MMC 时允许计算 Bonus 补偿公差与共享基准偏移（Datum Shift）；若未显式声明修饰符，默认按 RFS（独立原则）执行，禁止 AI 擅自假设 MMC 补偿。
- **对应寸链工具**：`stage_gdt`、`analyze_gdt_stackup`

---

## RULE-ASME-03 · 10 类 GD&T 6-DOF 小位移旋量（SDT）仿真校核
- **门禁级别**：`BLOCK`（`Cpk < 1.0` 硬拦截）/ `WARN`（`1.0 ≤ Cpk < 1.33` 预警）
- **标准条款**：ASME Y14.5-2018 / ISO 22514-1
- **审查要求**：
  - 寸链确定性内核支持 10 类 GD&T 耦合仿真：位置度、平行度、垂直度、平面度、同轴度、轮廓度（含不等双边 `UZ`）、圆跳动、全跳动、圆柱度、复合位置度。
  - **禁止大模型心算或口头估算 Cpk/PPM**，必须调用 `analyze_gdt_stackup` 或 `optimize_tolerance_allocation` 返回确定性数值结果与方差贡献度排序。
- **对应寸链工具**：`analyze_gdt_stackup`、`optimize_tolerance_allocation`

---

## RULE-ASME-04 · ASME Y14.3 第三角投影与 ASME Y14.2 工程图出图合规
- **门禁级别**：`BLOCK`
- **标准条款**：ASME Y14.3（第三角投影）、ASME Y14.2（`2:1` 线宽比）
- **审查要求**：
  1. 工程图必须采用第三角投影（`third-angle`）并在标题栏区域明确标注第三角投影符号（左侧同心圆 + 右侧截头圆锥）。
  2. DXF 2000 导出须具备独立分层：`VISIBLE`（实线 `0.50 mm` / `370=50`）、`HIDDEN`（虚线 `DASHED` `0.25 mm` / `370=25`）、`CENTER`（点划线 `0.25 mm`）、`DIM`、`GDT`、`SECTION`（ANSI31 45° 剖面线），粗细线宽严格满足 `2:1`。
  3. 导出产物必须附带确定性 `drawingFingerprint` 供审签比对。
- **对应寸链工具**：`render_drawing`、`render_preview_png`
