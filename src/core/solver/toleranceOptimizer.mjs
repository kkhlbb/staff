import { computeLinearThermalExpansionMm, materialPresets } from './materials.ts'

/**
 * Deterministic engineering tolerance allocation, ISO 286 process-cost mapping,
 * multi-temperature thermal-tolerance coupling, and Pareto scenario comparison.
 */

export const ISO_286_GRADES = Object.freeze([
  Object.freeze({ grade: 'IT5', factorI: 7, processZh: '精密研磨 / 珩磨', relativeCostIndex: 5.8 }),
  Object.freeze({ grade: 'IT6', factorI: 10, processZh: '外圆/内孔精磨', relativeCostIndex: 3.6 }),
  Object.freeze({ grade: 'IT7', factorI: 16, processZh: '精车 / 精镗', relativeCostIndex: 2.2 }),
  Object.freeze({ grade: 'IT8', factorI: 25, processZh: '精铣 / 半精车', relativeCostIndex: 1.45 }),
  Object.freeze({ grade: 'IT9', factorI: 40, processZh: '半精铣 / 钻铰', relativeCostIndex: 1.15 }),
  Object.freeze({ grade: 'IT10', factorI: 64, processZh: '普通铣削 / 车削', relativeCostIndex: 1.0 }),
  Object.freeze({ grade: 'IT11', factorI: 100, processZh: '粗铣 / 冲压', relativeCostIndex: 0.82 }),
  Object.freeze({ grade: 'IT12', factorI: 160, processZh: '粗加工 / 铸锻', relativeCostIndex: 0.68 }),
])

function erfApprox(x) {
  const sign = x < 0 ? -1 : 1
  const ax = Math.abs(x)
  const t = 1 / (1 + 0.3275911 * ax)
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t) *
      Math.exp(-ax * ax)
  return sign * y
}

function estimatePpmFromCpk(cpk) {
  if (!Number.isFinite(cpk) || cpk <= 0) return 1_000_000
  const z = 3 * cpk
  const tail = 0.5 * (1 - erfApprox(z / Math.SQRT2))
  return Math.max(0, Math.round(2 * tail * 1_000_000 * 100) / 100)
}

function round4(value) {
  return Math.round(value * 10000) / 10000
}

/**
 * Map a bilateral half-tolerance (±halfToleranceMm) at a nominal dimension (mm)
 * to its ISO 286 IT grade (IT5–IT12), representative manufacturing process, and relative cost index.
 */
export function classifyIso286Process(halfToleranceMm, nominalMm = 50) {
  const d = Math.max(1, Number.isFinite(nominalMm) && nominalMm > 0 ? nominalMm : 50)
  // ISO 286 standard tolerance factor i in micrometers: i = 0.45 * D^(1/3) + 0.001 * D
  const iUm = 0.45 * Math.cbrt(d) + 0.001 * d
  const totalBandUm = Math.max(0.5, Number(halfToleranceMm) * 2 * 1000)

  for (const row of ISO_286_GRADES) {
    const bandLimitUm = row.factorI * iUm
    if (totalBandUm <= bandLimitUm * 1.05) {
      return {
        itGrade: row.grade,
        processZh: row.processZh,
        relativeCostIndex: row.relativeCostIndex,
        standardBandMm: round4(bandLimitUm / 1000),
      }
    }
  }
  const coarsest = ISO_286_GRADES[ISO_286_GRADES.length - 1]
  return {
    itGrade: coarsest.grade,
    processZh: coarsest.processZh,
    relativeCostIndex: coarsest.relativeCostIndex,
    standardBandMm: round4((coarsest.factorI * iUm) / 1000),
  }
}

export function optimizeToleranceAllocation(input) {
  const targetCpk = Number(input?.targetCpk ?? 1.33)
  if (!Number.isFinite(targetCpk) || targetCpk <= 0 || targetCpk > 10) {
    throw new Error('targetCpk must be a positive number <= 10')
  }

  let specHalfWidthMm = Number(input?.specHalfWidthMm)
  if (!Number.isFinite(specHalfWidthMm) || specHalfWidthMm <= 0) {
    const lsl = Number(input?.lslMm)
    const usl = Number(input?.uslMm)
    if (Number.isFinite(lsl) && Number.isFinite(usl) && usl > lsl) {
      specHalfWidthMm = (usl - lsl) / 2
    } else {
      throw new Error('Provide either positive specHalfWidthMm or valid lslMm < uslMm')
    }
  }

  const rawItems = Array.isArray(input?.items) ? input.items : []
  if (rawItems.length === 0) {
    throw new Error('items must be a non-empty array of tolerance contributors')
  }

  const items = rawItems.map((item, idx) => {
    const id = String(item?.id ?? `item-${idx + 1}`)
    const name = String(item?.name ?? id)
    const nominalMm = Number(item?.nominalMm ?? 50)
    const currentToleranceMm = Number(item?.currentToleranceMm)
    if (!Number.isFinite(currentToleranceMm) || currentToleranceMm <= 0) {
      throw new Error(`Invalid currentToleranceMm for ${id}`)
    }
    const sensitivity = Math.abs(Number(item?.sensitivity ?? 1))
    if (!Number.isFinite(sensitivity) || sensitivity <= 0) {
      throw new Error(`Invalid sensitivity for ${id}`)
    }
    const costWeight = Number(item?.costWeight ?? 1)
    if (!Number.isFinite(costWeight) || costWeight <= 0) {
      throw new Error(`Invalid costWeight for ${id}`)
    }
    const minToleranceMm = Number(item?.minToleranceMm ?? Math.max(0.002, currentToleranceMm * 0.2))
    const maxToleranceMm = Number(item?.maxToleranceMm ?? currentToleranceMm * 2.5)
    if (
      !Number.isFinite(minToleranceMm) ||
      !Number.isFinite(maxToleranceMm) ||
      minToleranceMm <= 0 ||
      minToleranceMm > maxToleranceMm
    ) {
      throw new Error(`Invalid tolerance bounds for ${id}`)
    }
    return {
      id,
      name,
      nominalMm: Number.isFinite(nominalMm) && nominalMm > 0 ? nominalMm : 50,
      currentToleranceMm,
      sensitivity,
      costWeight,
      minToleranceMm,
      maxToleranceMm,
    }
  })

  const targetHalfBand = specHalfWidthMm / targetCpk
  const targetBudgetSq = targetHalfBand * targetHalfBand

  const computeStats = (tols) => {
    let varSq = 0
    let cost = 0
    let isoCost = 0
    for (let i = 0; i < items.length; i += 1) {
      const contrib = items[i].sensitivity * tols[i]
      varSq += contrib * contrib
      cost += items[i].costWeight / (tols[i] * tols[i])
      isoCost += classifyIso286Process(tols[i], items[i].nominalMm).relativeCostIndex * items[i].costWeight
    }
    const threeSigma = Math.sqrt(varSq)
    const sigma = threeSigma / 3
    const cpk = threeSigma > 0 ? specHalfWidthMm / threeSigma : 10
    return { varSq, threeSigma, sigma, cpk, ppm: estimatePpmFromCpk(cpk), cost, isoCost }
  }

  const currentTols = items.map((item) => item.currentToleranceMm)
  const baseline = computeStats(currentTols)

  const allocated = new Array(items.length).fill(0)
  const fixed = new Array(items.length).fill(false)

  for (let iter = 0; iter < items.length + 2; iter += 1) {
    let usedSq = 0
    let freeWeightSum = 0
    const rawRatio = new Array(items.length).fill(0)

    for (let i = 0; i < items.length; i += 1) {
      if (fixed[i]) {
        const c = items[i].sensitivity * allocated[i]
        usedSq += c * c
      } else {
        rawRatio[i] = Math.pow(items[i].costWeight / (items[i].sensitivity * items[i].sensitivity), 0.25)
        freeWeightSum += items[i].sensitivity * Math.sqrt(items[i].costWeight)
      }
    }

    const remainingSq = targetBudgetSq - usedSq
    if (freeWeightSum <= 0) break

    let clampedAny = false
    if (remainingSq <= 0) {
      for (let i = 0; i < items.length; i += 1) {
        if (!fixed[i]) {
          allocated[i] = items[i].minToleranceMm
          fixed[i] = true
        }
      }
      break
    }

    const scale = Math.sqrt(remainingSq / freeWeightSum)
    for (let i = 0; i < items.length; i += 1) {
      if (fixed[i]) continue
      const candidate = rawRatio[i] * scale
      if (candidate < items[i].minToleranceMm) {
        allocated[i] = items[i].minToleranceMm
        fixed[i] = true
        clampedAny = true
      } else if (candidate > items[i].maxToleranceMm) {
        allocated[i] = items[i].maxToleranceMm
        fixed[i] = true
        clampedAny = true
      } else {
        allocated[i] = candidate
      }
    }
    if (!clampedAny) break
  }

  const finalTols = allocated.map((val, i) =>
    Math.min(items[i].maxToleranceMm, Math.max(items[i].minToleranceMm, round4(val))),
  )
  const optimized = computeStats(finalTols)
  const feasible = optimized.cpk >= targetCpk - 1e-3

  const allocations = items.map((item, i) => {
    const rec = finalTols[i]
    const deltaMm = round4(rec - item.currentToleranceMm)
    const relChange = (rec - item.currentToleranceMm) / item.currentToleranceMm
    const action = relChange < -0.02 ? 'tighten' : relChange > 0.02 ? 'relax' : 'keep'
    const beforeShare = baseline.varSq > 0 ? ((item.sensitivity * item.currentToleranceMm) ** 2) / baseline.varSq : 0
    const afterShare = optimized.varSq > 0 ? ((item.sensitivity * rec) ** 2) / optimized.varSq : 0
    const beforeProc = classifyIso286Process(item.currentToleranceMm, item.nominalMm)
    const afterProc = classifyIso286Process(rec, item.nominalMm)
    return {
      id: item.id,
      name: item.name,
      nominalMm: item.nominalMm,
      currentToleranceMm: round4(item.currentToleranceMm),
      recommendedToleranceMm: rec,
      deltaMm,
      action,
      sensitivity: item.sensitivity,
      costWeight: item.costWeight,
      beforeContributionPct: Math.round(beforeShare * 1000) / 10,
      afterContributionPct: Math.round(afterShare * 1000) / 10,
      currentItGrade: beforeProc.itGrade,
      recommendedItGrade: afterProc.itGrade,
      currentProcess: beforeProc.processZh,
      recommendedProcess: afterProc.processZh,
      processChanged: beforeProc.itGrade !== afterProc.itGrade,
      relativeCostIndexBefore: beforeProc.relativeCostIndex,
      relativeCostIndexAfter: afterProc.relativeCostIndex,
    }
  })

  const costDeltaPct =
    baseline.cost > 0 ? Math.round(((optimized.cost - baseline.cost) / baseline.cost) * 1000) / 10 : 0
  const iso286CostDeltaPct =
    baseline.isoCost > 0 ? Math.round(((optimized.isoCost - baseline.isoCost) / baseline.isoCost) * 1000) / 10 : 0

  return {
    ok: true,
    feasible,
    targetCpk: round4(targetCpk),
    specHalfWidthMm: round4(specHalfWidthMm),
    baseline: {
      cpk: round4(baseline.cpk),
      ppm: baseline.ppm,
      threeSigmaMm: round4(baseline.threeSigma),
      sigmaMm: round4(baseline.sigma),
      iso286CostIndex: round4(baseline.isoCost),
    },
    optimized: {
      cpk: round4(optimized.cpk),
      ppm: optimized.ppm,
      threeSigmaMm: round4(optimized.threeSigma),
      sigmaMm: round4(optimized.sigma),
      estimatedCostDeltaPct: costDeltaPct,
      iso286CostIndex: round4(optimized.isoCost),
      iso286CostDeltaPct,
    },
    tightenCount: allocations.filter((a) => a.action === 'tighten').length,
    relaxCount: allocations.filter((a) => a.action === 'relax').length,
    allocations,
    recommendationSummary: feasible
      ? `可达成目标 Cpk ≥ ${round4(targetCpk)}（实得 ${round4(optimized.cpk)}，PPM ≈ ${optimized.ppm}）：建议收紧 ${allocations.filter((a) => a.action === 'tighten').length} 项关键公差、放宽 ${allocations.filter((a) => a.action === 'relax').length} 项低敏感度公差（ISO 286 工艺成本变化 ${iso286CostDeltaPct >= 0 ? '+' : ''}${iso286CostDeltaPct}%）。`
      : `在当前工艺极限下最高仅能达到 Cpk = ${round4(optimized.cpk)}（低于目标 ${round4(targetCpk)}），建议放宽装配规格带宽或优化结构敏感度。`,
  }
}

/**
 * Automotive / industrial multi-temperature thermal-tolerance coupled stackup solver.
 * Reuses `src/core/solver/materials.ts` (`materialPresets` & `computeLinearThermalExpansionMm`).
 */
export function analyzeThermalMultiCondition(input) {
  const referenceTempC = Number(input?.referenceTempC ?? 20)
  const temperaturesC =
    Array.isArray(input?.temperaturesC) && input.temperaturesC.length > 0
      ? input.temperaturesC.map(Number)
      : [-40, 20, 85]
  const lslMm = Number(input?.lslMm)
  const uslMm = Number(input?.uslMm)
  if (!Number.isFinite(lslMm) || !Number.isFinite(uslMm) || uslMm <= lslMm) {
    throw new Error('Provide valid lslMm < uslMm for thermal stackup analysis')
  }
  const nominalClearanceMm = Number(input?.nominalClearanceMm ?? (lslMm + uslMm) / 2)
  const rawParts = Array.isArray(input?.parts) ? input.parts : []
  if (rawParts.length === 0) {
    throw new Error('parts must be a non-empty array for thermal stackup analysis')
  }

  const parts = rawParts.map((part, idx) => {
    const id = String(part?.id ?? `part-${idx + 1}`)
    const name = String(part?.name ?? id)
    const materialId = String(part?.materialId ?? 'steel-45')
    if (!Object.hasOwn(materialPresets, materialId)) {
      throw new Error(`Unknown materialId "${materialId}" for part ${id}`)
    }
    const lengthMm = Number(part?.lengthMm)
    if (!Number.isFinite(lengthMm) || lengthMm <= 0) {
      throw new Error(`Invalid lengthMm for part ${id}`)
    }
    const sign = Number(part?.sign ?? 1) >= 0 ? 1 : -1
    const toleranceMm = Math.max(0, Number(part?.toleranceMm ?? 0.05))
    return { id, name, materialId, lengthMm, sign, toleranceMm }
  })

  const rssThreeSigmaMm = Math.sqrt(parts.reduce((acc, p) => acc + p.toleranceMm * p.toleranceMm, 0))
  const worstCaseHalfBandMm = parts.reduce((acc, p) => acc + p.toleranceMm, 0)
  const sigmaMm = rssThreeSigmaMm / 3

  const conditions = temperaturesC.map((tempC) => {
    const deltaTempC = tempC - referenceTempC
    const partThermalDeltas = parts.map((part) => {
      const expansionMm = computeLinearThermalExpansionMm(part.materialId, part.lengthMm, deltaTempC)
      const signedDeltaMm = part.sign * expansionMm
      return {
        partId: part.id,
        name: part.name,
        materialId: part.materialId,
        expansionMm: round4(expansionMm),
        signedDeltaMm: round4(signedDeltaMm),
      }
    })
    const thermalShiftMm = partThermalDeltas.reduce((sum, row) => sum + row.signedDeltaMm, 0)
    const shiftedNominalMm = nominalClearanceMm + thermalShiftMm
    const worstCaseMinMm = shiftedNominalMm - worstCaseHalfBandMm
    const worstCaseMaxMm = shiftedNominalMm + worstCaseHalfBandMm
    const cpk =
      sigmaMm > 0
        ? Math.min((uslMm - shiftedNominalMm) / (3 * sigmaMm), (shiftedNominalMm - lslMm) / (3 * sigmaMm))
        : shiftedNominalMm >= lslMm && shiftedNominalMm <= uslMm
          ? 10
          : 0
    const clampedCpk = Math.max(0, cpk)
    const ppm = estimatePpmFromCpk(clampedCpk)
    const interferenceRisk = worstCaseMinMm < 0
    const status = interferenceRisk || clampedCpk < 1.0 ? 'fail' : clampedCpk < 1.33 ? 'warning' : 'pass'

    return {
      temperatureC: tempC,
      label: tempC < 0 ? `低温 ${tempC}℃` : tempC === referenceTempC ? `常温 ${tempC}℃` : `高温 +${tempC}℃`,
      deltaTempC,
      thermalShiftMm: round4(thermalShiftMm),
      shiftedNominalMm: round4(shiftedNominalMm),
      worstCaseMinMm: round4(worstCaseMinMm),
      worstCaseMaxMm: round4(worstCaseMaxMm),
      rssThreeSigmaMm: round4(rssThreeSigmaMm),
      cpk: round4(clampedCpk),
      ppm,
      interferenceRisk,
      status,
      partThermalDeltas,
    }
  })

  const worstCaseCondition = [...conditions].sort((a, b) => a.cpk - b.cpk || a.worstCaseMinMm - b.worstCaseMinMm)[0]

  return {
    ok: true,
    referenceTempC,
    lslMm: round4(lslMm),
    uslMm: round4(uslMm),
    nominalClearanceMm: round4(nominalClearanceMm),
    hasThermalInterferenceRisk: conditions.some((c) => c.interferenceRisk),
    worstCaseCondition: {
      temperatureC: worstCaseCondition.temperatureC,
      label: worstCaseCondition.label,
      cpk: worstCaseCondition.cpk,
      ppm: worstCaseCondition.ppm,
      worstCaseMinMm: worstCaseCondition.worstCaseMinMm,
      interferenceRisk: worstCaseCondition.interferenceRisk,
    },
    conditions,
  }
}

/**
 * Multi-scenario What-If solver with Cost-vs-Yield Pareto frontier identification.
 */
export function compareDesignScenarios(input) {
  const lslMm = Number(input?.lslMm)
  const uslMm = Number(input?.uslMm)
  if (!Number.isFinite(lslMm) || !Number.isFinite(uslMm) || uslMm <= lslMm) {
    throw new Error('Provide valid lslMm < uslMm for scenario comparison')
  }
  const nominalClearanceMm = Number(input?.nominalClearanceMm ?? (lslMm + uslMm) / 2)
  const targetCpk = Number(input?.targetCpk ?? 1.33)
  const rawScenarios = Array.isArray(input?.scenarios) ? input.scenarios : []
  if (rawScenarios.length < 2) {
    throw new Error('Provide at least 2 design scenarios to compare')
  }

  const evaluated = rawScenarios.map((sc, sIdx) => {
    const id = String(sc?.id ?? `scenario-${sIdx + 1}`)
    const name = String(sc?.name ?? id)
    const items = Array.isArray(sc?.items) ? sc.items : []
    if (items.length === 0) throw new Error(`Scenario ${id} must contain at least one item`)

    let varSq = 0
    let worstHalf = 0
    let totalCostIndex = 0
    const processSummary = []

    for (const item of items) {
      const tol = Number(item?.toleranceMm ?? item?.currentToleranceMm)
      if (!Number.isFinite(tol) || tol <= 0) throw new Error(`Invalid toleranceMm in scenario ${id}`)
      const sens = Math.abs(Number(item?.sensitivity ?? 1))
      const nominalMm = Number(item?.nominalMm ?? 50)
      const weight = Number(item?.costWeight ?? 1)
      varSq += (sens * tol) ** 2
      worstHalf += sens * tol
      const proc = classifyIso286Process(tol, nominalMm)
      totalCostIndex += proc.relativeCostIndex * weight
      processSummary.push({
        id: String(item?.id ?? ''),
        name: String(item?.name ?? item?.id ?? ''),
        toleranceMm: round4(tol),
        itGrade: proc.itGrade,
        processZh: proc.processZh,
      })
    }

    let minCpk = Math.max(
      0,
      Math.min((uslMm - nominalClearanceMm) / Math.sqrt(varSq), (nominalClearanceMm - lslMm) / Math.sqrt(varSq)),
    )
    let worstCaseMinClearanceMm = nominalClearanceMm - worstHalf

    if (Array.isArray(sc?.temperaturesC) && sc.temperaturesC.length > 0 && items.some((it) => it?.materialId)) {
      const thermal = analyzeThermalMultiCondition({
        referenceTempC: sc?.referenceTempC ?? 20,
        temperaturesC: sc.temperaturesC,
        lslMm,
        uslMm,
        nominalClearanceMm,
        parts: items.map((it, idx) => ({
          id: String(it?.id ?? `p-${idx + 1}`),
          name: String(it?.name ?? `p-${idx + 1}`),
          materialId: String(it?.materialId ?? 'steel-45'),
          lengthMm: Number(it?.lengthMm ?? it?.nominalMm ?? 50),
          sign: Number(it?.sign ?? 1),
          toleranceMm: Number(it?.toleranceMm ?? it?.currentToleranceMm),
        })),
      })
      minCpk = thermal.worstCaseCondition.cpk
      worstCaseMinClearanceMm = thermal.worstCaseCondition.worstCaseMinMm
    }

    const ppm = estimatePpmFromCpk(minCpk)
    return {
      id,
      name,
      cpk: round4(minCpk),
      ppm,
      meetsTargetCpk: minCpk >= targetCpk - 1e-3,
      totalCostIndex: round4(totalCostIndex),
      worstCaseMinClearanceMm: round4(worstCaseMinClearanceMm),
      interferenceRisk: worstCaseMinClearanceMm < 0,
      paretoOptimal: false,
      processSummary,
    }
  })

  // 2D Pareto frontier: minimize totalCostIndex, maximize cpk
  for (let i = 0; i < evaluated.length; i += 1) {
    const a = evaluated[i]
    const dominated = evaluated.some(
      (b, j) =>
        j !== i &&
        b.totalCostIndex <= a.totalCostIndex + 1e-6 &&
        b.cpk >= a.cpk - 1e-6 &&
        (b.totalCostIndex < a.totalCostIndex - 1e-6 || b.cpk > a.cpk + 1e-6),
    )
    a.paretoOptimal = !dominated
  }

  const paretoOptimalIds = evaluated.filter((s) => s.paretoOptimal).map((s) => s.id)
  const qualifying = evaluated.filter((s) => s.meetsTargetCpk && !s.interferenceRisk)
  const recommended =
    qualifying.length > 0
      ? [...qualifying].sort((a, b) => a.totalCostIndex - b.totalCostIndex || b.cpk - a.cpk)[0]
      : [...evaluated].sort((a, b) => b.cpk - a.cpk || a.totalCostIndex - b.totalCostIndex)[0]

  return {
    ok: true,
    targetCpk: round4(targetCpk),
    lslMm: round4(lslMm),
    uslMm: round4(uslMm),
    scenarioCount: evaluated.length,
    paretoOptimalIds,
    recommendedScenarioId: recommended.id,
    recommendationSummary: recommended.meetsTargetCpk
      ? `推荐方案「${recommended.name}」：在满足 Cpk ≥ ${round4(targetCpk)}（实得 ${recommended.cpk}，PPM ≈ ${recommended.ppm}）的前提下综合工艺成本指数最低（${recommended.totalCostIndex}）。`
      : `当前备选方案均未达目标 Cpk ${round4(targetCpk)}，相对最优为「${recommended.name}」（Cpk = ${recommended.cpk}，成本指数 ${recommended.totalCostIndex}）。`,
    scenarios: evaluated,
  }
}
