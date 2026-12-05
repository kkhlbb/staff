/**
 * Deterministic cost-optimal tolerance allocation solver (RSS + Cpk target).
 *
 * Minimizes total manufacturing cost sum_i (costWeight_i / t_i^2)
 * subject to:
 *   sqrt(sum_i (sensitivity_i * (t_i / 3))^2) <= specHalfWidth / (3 * targetCpk)
 *   minToleranceMm_i <= t_i <= maxToleranceMm_i
 *
 * Uses closed-form Lagrange multiplier allocation (t_i* proportional to (w_i / s_i^2)^(1/4))
 * with iterative active-set clamping for manufacturing bounds.
 */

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
    return { id, name, currentToleranceMm, sensitivity, costWeight, minToleranceMm, maxToleranceMm }
  })

  // Target RSS variance for 3-sigma half-tolerance: sum_i (s_i * t_i)^2 <= (specHalfWidth / targetCpk)^2
  const targetHalfBand = specHalfWidthMm / targetCpk
  const targetBudgetSq = targetHalfBand * targetHalfBand

  const computeStats = (tols) => {
    let varSq = 0
    let cost = 0
    for (let i = 0; i < items.length; i += 1) {
      const contrib = items[i].sensitivity * tols[i]
      varSq += contrib * contrib
      cost += items[i].costWeight / (tols[i] * tols[i])
    }
    const threeSigma = Math.sqrt(varSq)
    const sigma = threeSigma / 3
    const cpk = threeSigma > 0 ? specHalfWidthMm / threeSigma : 10
    return { varSq, threeSigma, sigma, cpk, ppm: estimatePpmFromCpk(cpk), cost }
  }

  const currentTols = items.map((item) => item.currentToleranceMm)
  const baseline = computeStats(currentTols)

  // Iterative active-set Lagrange allocation:
  // Minimize sum w_i / t_i^2 s.t. sum s_i^2 * t_i^2 <= B
  // => t_i* = (w_i / s_i^2)^(1/4) * scale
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
        // s_i^2 * (w_i / s_i^2)^(1/2) = s_i * sqrt(w_i)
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
    return {
      id: item.id,
      name: item.name,
      currentToleranceMm: round4(item.currentToleranceMm),
      recommendedToleranceMm: rec,
      deltaMm,
      action,
      sensitivity: item.sensitivity,
      costWeight: item.costWeight,
      beforeContributionPct: Math.round(beforeShare * 1000) / 10,
      afterContributionPct: Math.round(afterShare * 1000) / 10,
    }
  })

  const costDeltaPct =
    baseline.cost > 0 ? Math.round(((optimized.cost - baseline.cost) / baseline.cost) * 1000) / 10 : 0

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
    },
    optimized: {
      cpk: round4(optimized.cpk),
      ppm: optimized.ppm,
      threeSigmaMm: round4(optimized.threeSigma),
      sigmaMm: round4(optimized.sigma),
      estimatedCostDeltaPct: costDeltaPct,
    },
    tightenCount: allocations.filter((a) => a.action === 'tighten').length,
    relaxCount: allocations.filter((a) => a.action === 'relax').length,
    allocations,
    recommendationSummary: feasible
      ? `可达成目标 Cpk ≥ ${round4(targetCpk)}（实得 ${round4(optimized.cpk)}，PPM ≈ ${optimized.ppm}）：建议收紧 ${allocations.filter((a) => a.action === 'tighten').length} 项关键公差、放宽 ${allocations.filter((a) => a.action === 'relax').length} 项低敏感度公差以平衡加工成本（综合成本变化 ${costDeltaPct >= 0 ? '+' : ''}${costDeltaPct}%）。`
      : `在当前工艺极限下最高仅能达到 Cpk = ${round4(optimized.cpk)}（低于目标 ${round4(targetCpk)}），建议放宽装配规格带宽或优化结构敏感度。`,
  }
}
