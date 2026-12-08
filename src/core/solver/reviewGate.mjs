import { classifyIso286Process } from './toleranceOptimizer.mjs'

/**
 * 寸链（CunLian）工业级严格审查与放行门禁引擎（纯函数、确定性、无副作用）。
 *
 * 对标标准：
 * - CunLian ADR-001（证据溯源与指纹绑定）
 * - ASME Y14.5-2018（GD&T 3-2-1 基准系与 3D 装配干涉）
 * - ASME Y14.3 / Y14.2（工程图必检项）
 * - ISO 22514（Cpk 过程能力）
 * - ISO 286-1:2010（IT5–IT12 工艺可制造性与成本跳变预警）
 * - AEC-Q / 工业多温区热失配（-40℃ / +20℃ / +85℃）
 */

export function evaluateReviewGate(input = {}) {
  const clauses = []

  // 1. GATE-EVID-01: Evidence provenance & checksetFingerprint binding (CunLian ADR-001)
  const checksetFingerprint = typeof input.checksetFingerprint === 'string' ? input.checksetFingerprint.trim() : ''
  if (checksetFingerprint.length > 0) {
    clauses.push({
      gateId: 'GATE-EVID-01',
      standard: 'CunLian ADR-001',
      title: '证据链与检查集指纹绑定',
      severity: 'BLOCK',
      status: 'pass',
      detail: `已绑定确定性检查集指纹 ${checksetFingerprint.slice(0, 16)}…`,
      remediation: null,
    })
  } else {
    clauses.push({
      gateId: 'GATE-EVID-01',
      standard: 'CunLian ADR-001',
      title: '证据链与检查集指纹绑定',
      severity: 'BLOCK',
      status: 'block',
      detail: '缺少有效 checksetFingerprint，无法保证草稿与审签结果同源一致。',
      remediation: '请先运行云端/本地确定性校核并生成检查集指纹后再申请签发。',
    })
  }

  // 2. GATE-DRAW-01: Required checkset items (ASME Y14.3 / Y14.2)
  const checks = Array.isArray(input.checks) ? input.checks : []
  const blockedChecks = checks.filter((c) => c?.required !== false && c?.status && c.status !== 'pass')
  if (blockedChecks.length === 0) {
    clauses.push({
      gateId: 'GATE-DRAW-01',
      standard: 'ASME Y14.3 / Y14.2',
      title: '工程图与必需校核条款',
      severity: 'BLOCK',
      status: 'pass',
      detail: checks.length > 0 ? `全部 ${checks.length} 项必需校核条款均已通过。` : '当前无阻塞的必需校核项。',
      remediation: null,
    })
  } else {
    const names = blockedChecks.map((c) => `${c.checkId ?? c.id ?? 'unknown'}(${c.status})`).join(', ')
    clauses.push({
      gateId: 'GATE-DRAW-01',
      standard: 'ASME Y14.3 / Y14.2',
      title: '工程图与必需校核条款',
      severity: 'BLOCK',
      status: 'block',
      detail: `存在 ${blockedChecks.length} 项必需条款未通过：${names}`,
      remediation: '逐项修复失败或待澄清条款并重新运行确定性校核。',
    })
  }

  // 3. GATE-ASME-01: 3-2-1 Datum Reference Frame & GD&T datum validity (ASME Y14.5-2018 §4.11)
  const datums = Array.isArray(input.datums) ? input.datums : []
  const gdtControls = Array.isArray(input.gdtControls) ? input.gdtControls : []
  const datumIds = new Set(datums.map((d) => String(d?.id ?? d?.label ?? '')))
  const dangling = []
  for (const ctrl of gdtControls) {
    const refs = Array.isArray(ctrl?.datumIds) ? ctrl.datumIds : []
    for (const ref of refs) {
      if (ref && !datumIds.has(String(ref))) {
        dangling.push(`${ctrl.id ?? ctrl.kind}→${ref}`)
      }
    }
  }
  if (dangling.length > 0) {
    clauses.push({
      gateId: 'GATE-ASME-01',
      standard: 'ASME Y14.5-2018 §4.11',
      title: 'GD&T 3-2-1 基准参考系完整性',
      severity: 'BLOCK',
      status: 'block',
      detail: `检测到 ${dangling.length} 处悬空基准引用：${dangling.join(', ')}`,
      remediation: '请先通过 stage_datum 完整定义 A/B/C 基准，再绑定 GD&T 特征控制框。',
    })
  } else {
    clauses.push({
      gateId: 'GATE-ASME-01',
      standard: 'ASME Y14.5-2018 §4.11',
      title: 'GD&T 3-2-1 基准参考系完整性',
      severity: 'BLOCK',
      status: 'pass',
      detail:
        gdtControls.length > 0
          ? `${datums.length} 个基准与 ${gdtControls.length} 条 GD&T 标注引用完整无悬空。`
          : '无悬空 GD&T 基准引用。',
      remediation: null,
    })
  }

  // 4. GATE-INTF-01: 3D Interference Check (ASME Y14.5 §2.7)
  const intf = input.interference ?? null
  if (intf && (intf.hasInterference === true || (typeof intf.worstCaseClearanceMm === 'number' && intf.worstCaseClearanceMm < 0))) {
    const minWc =
      typeof intf.criticalPair?.worstCaseClearanceMm === 'number'
        ? intf.criticalPair.worstCaseClearanceMm
        : intf.worstCaseClearanceMm
    clauses.push({
      gateId: 'GATE-INTF-01',
      standard: 'ASME Y14.5 §2.7 / 3D Assembly',
      title: '三维装配干涉硬拦截',
      severity: 'BLOCK',
      status: 'block',
      detail: `检测到三维干涉风险（最坏情况间隙 ${typeof minWc === 'number' ? minWc.toFixed(3) : '< 0'} mm）。`,
      remediation: '调整配合名义间隙或收紧关键配合面公差，确保最坏情况间隙 ≥ 0 mm。',
    })
  } else if (intf && Number(intf.warningCount ?? 0) > 0) {
    clauses.push({
      gateId: 'GATE-INTF-01',
      standard: 'ASME Y14.5 §2.7 / 3D Assembly',
      title: '三维装配间隙预警',
      severity: 'WARN',
      status: 'warn',
      detail: `存在 ${intf.warningCount} 对零件间隙低于安全预警阈值，但尚未发生负间隙干涉。`,
      remediation: '建议结合热膨胀与柔性变形复核最小动态间隙。',
    })
  } else {
    clauses.push({
      gateId: 'GATE-INTF-01',
      standard: 'ASME Y14.5 §2.7 / 3D Assembly',
      title: '三维装配干涉硬拦截',
      severity: 'BLOCK',
      status: 'pass',
      detail: intf ? `已完成 ${intf.pairCount ?? 0} 对零件三维干涉校核，无干涉。` : '未发现三维干涉风险。',
      remediation: null,
    })
  }

  // 5. GATE-CPK-01: Statistical capability (ISO 22514 / Six Sigma)
  const cpk = typeof input.cpk === 'number' && Number.isFinite(input.cpk) ? input.cpk : null
  const targetCpk = typeof input.targetCpk === 'number' && Number.isFinite(input.targetCpk) ? input.targetCpk : 1.33
  if (cpk !== null) {
    if (cpk < 1.0) {
      clauses.push({
        gateId: 'GATE-CPK-01',
        standard: 'ISO 22514-1',
        title: '统计过程能力（Cpk）门禁',
        severity: 'BLOCK',
        status: 'block',
        detail: `当前 Cpk = ${cpk.toFixed(3)} < 1.00，批量装配不良率超标，禁止放行。`,
        remediation: '调用 optimize_tolerance_allocation 收紧高方差贡献项，将 Cpk 提升至 ≥ 1.33。',
      })
    } else if (cpk < targetCpk - 1e-4) {
      clauses.push({
        gateId: 'GATE-CPK-01',
        standard: 'ISO 22514-1',
        title: '统计过程能力（Cpk）门禁',
        severity: 'WARN',
        status: 'warn',
        detail: `当前 Cpk = ${cpk.toFixed(3)}，满足 1.00 底线但低于目标值 ${targetCpk.toFixed(2)}。`,
        remediation: '建议执行公差优化重分配以提升量产良率裕度。',
      })
    } else {
      clauses.push({
        gateId: 'GATE-CPK-01',
        standard: 'ISO 22514-1',
        title: '统计过程能力（Cpk）门禁',
        severity: 'BLOCK',
        status: 'pass',
        detail: `当前 Cpk = ${cpk.toFixed(3)} ≥ 目标值 ${targetCpk.toFixed(2)}，满足量产良率要求。`,
        remediation: null,
      })
    }
  }

  // 6. GATE-THERM-01: Multi-temperature thermal-tolerance check (-40/+20/+85C)
  const thermal = input.thermal ?? null
  if (thermal) {
    if (thermal.hasThermalInterferenceRisk === true || thermal.worstCaseCondition?.interferenceRisk === true) {
      clauses.push({
        gateId: 'GATE-THERM-01',
        standard: 'AEC-Q / -40~+85℃ 热耦合',
        title: '多温区热失配干涉门禁',
        severity: 'BLOCK',
        status: 'block',
        detail: `在 ${thermal.worstCaseCondition?.label ?? '极端温区'} 发生热失配干涉（最坏情况间隙 ${thermal.worstCaseCondition?.worstCaseMinMm ?? '< 0'} mm）。`,
        remediation: '增大常温名义间隙或替换热膨胀系数更接近的配对材料（如改用钢/钛合金/玻纤增强 PA66）。',
      })
    } else if (typeof thermal.worstCaseCondition?.cpk === 'number' && thermal.worstCaseCondition.cpk < targetCpk) {
      clauses.push({
        gateId: 'GATE-THERM-01',
        standard: 'AEC-Q / -40~+85℃ 热耦合',
        title: '多温区热失配良率预警',
        severity: 'WARN',
        status: 'warn',
        detail: `最劣温区 ${thermal.worstCaseCondition.label} 下 Cpk 降至 ${thermal.worstCaseCondition.cpk.toFixed(3)}（< ${targetCpk.toFixed(2)}）。`,
        remediation: '建议复核异种材料热膨胀补偿余量。',
      })
    } else {
      clauses.push({
        gateId: 'GATE-THERM-01',
        standard: 'AEC-Q / -40~+85℃ 热耦合',
        title: '多温区热失配干涉门禁',
        severity: 'BLOCK',
        status: 'pass',
        detail: `全温区无热干涉，最劣工况 Cpk = ${thermal.worstCaseCondition?.cpk ?? 'N/A'}。`,
        remediation: null,
      })
    }
  }

  // 7. GATE-ISO286-01: ISO 286 manufacturability & ultra-precision cost jump warning
  const tolItems = Array.isArray(input.toleranceItems) ? input.toleranceItems : []
  if (tolItems.length > 0) {
    const costly = []
    for (const item of tolItems) {
      const tol = Number(item?.toleranceMm ?? item?.currentToleranceMm)
      if (!Number.isFinite(tol) || tol <= 0) continue
      const cls = classifyIso286Process(tol, Number(item?.nominalMm ?? 50))
      if (cls.itGrade === 'IT5' || cls.itGrade === 'IT6') {
        costly.push(`${item?.name ?? item?.id ?? '特征'}(${cls.itGrade}·${cls.processZh})`)
      }
    }
    if (costly.length > 0) {
      clauses.push({
        gateId: 'GATE-ISO286-01',
        standard: 'ISO 286-1:2010 / DFM',
        title: 'ISO 286 工艺可制造性与成本预警',
        severity: 'WARN',
        status: 'warn',
        detail: `检测到 ${costly.length} 项超高精度磨削特征：${costly.join('、')}，加工成本指数 ≥ 3.6x。`,
        remediation: '建议运行 compare_design_scenarios 核对帕累托降本方案，确认是否可放宽至 IT7/IT8。',
      })
    } else {
      clauses.push({
        gateId: 'GATE-ISO286-01',
        standard: 'ISO 286-1:2010 / DFM',
        title: 'ISO 286 工艺可制造性与成本预警',
        severity: 'WARN',
        status: 'pass',
        detail: `全部 ${tolItems.length} 项公差均位于常规 CNC/精车经济工艺区间（IT7–IT12）。`,
        remediation: null,
      })
    }
  }

  const blockCount = clauses.filter((c) => c.status === 'block').length
  const warnCount = clauses.filter((c) => c.status === 'warn').length
  const passCount = clauses.filter((c) => c.status === 'pass').length
  const decision =
    blockCount > 0 ? 'BLOCKED' : warnCount > 0 ? 'APPROVED_WITH_WARNINGS' : 'APPROVED_FOR_SIGNOFF'

  return {
    ok: true,
    standardSuite: 'ASME Y14.5-2018 / ASME Y14.3 / ISO 286-1 / CunLian ADR-001',
    decision,
    canRelease: blockCount === 0,
    summary: {
      pass: passCount,
      warn: warnCount,
      block: blockCount,
      total: clauses.length,
    },
    clauses,
  }
}
