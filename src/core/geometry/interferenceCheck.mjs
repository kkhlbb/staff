/**
 * 3D Solid Interference & Minimum Clearance Detector.
 *
 * Supports:
 * 1. Exact OCCT B-Rep distance via BRepExtrema_DistShapeShape when OCCT shapes are provided.
 * 2. Deterministic AABB / transformed bounding-box clearance & overlap calculation for
 *    nominal and worst-case tolerance states across multi-part assemblies.
 */

function round4(v) {
  return Math.round(v * 10000) / 10000
}

const Q_PER_MM = 10000

function applyTransform(matrix, point) {
  if (!Array.isArray(matrix) || matrix.length < 3 || !Array.isArray(matrix[0]) || matrix[0].length < 4) {
    return [point[0], point[1], point[2]]
  }
  const [x, y, z] = point
  return [
    matrix[0][0] * x + matrix[0][1] * y + matrix[0][2] * z + matrix[0][3],
    matrix[1][0] * x + matrix[1][1] * y + matrix[1][2] * z + matrix[1][3],
    matrix[2][0] * x + matrix[2][1] * y + matrix[2][2] * z + matrix[2][3],
  ]
}

function boxCorners(min, max) {
  const out = []
  for (const x of [min[0], max[0]]) {
    for (const y of [min[1], max[1]]) {
      for (const z of [min[2], max[2]]) {
        out.push([x, y, z])
      }
    }
  }
  return out
}

function qVecToMm(qVec) {
  return [qVec[0] / Q_PER_MM, qVec[1] / Q_PER_MM, qVec[2] / Q_PER_MM]
}

function cylinderSamplePointsMm(originMm, axis, radiusMm) {
  const len = Math.hypot(axis[0], axis[1], axis[2])
  if (!(len > 1e-12) || !(radiusMm > 0)) return [originMm]
  const n = [axis[0] / len, axis[1] / len, axis[2] / len]
  const ref = Math.abs(n[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]
  const ux = n[1] * ref[2] - n[2] * ref[1]
  const uy = n[2] * ref[0] - n[0] * ref[2]
  const uz = n[0] * ref[1] - n[1] * ref[0]
  const uLen = Math.hypot(ux, uy, uz)
  const u = [ux / uLen, uy / uLen, uz / uLen]
  const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]]
  return [
    [originMm[0] + radiusMm * u[0], originMm[1] + radiusMm * u[1], originMm[2] + radiusMm * u[2]],
    [originMm[0] - radiusMm * u[0], originMm[1] - radiusMm * u[1], originMm[2] - radiusMm * u[2]],
    [originMm[0] + radiusMm * v[0], originMm[1] + radiusMm * v[1], originMm[2] + radiusMm * v[2]],
    [originMm[0] - radiusMm * v[0], originMm[1] - radiusMm * v[1], originMm[2] - radiusMm * v[2]],
  ]
}

/**
 * Extract world-space 3D [min, max] bounding boxes for all parts in an AssemblyModelV1
 * (supporting part.bounds, part.mesh.positions, parametric-primitive sizeQ, and imported-step B-Rep features).
 */
export function extractAssemblyPartBounds(assembly) {
  const rawParts = Array.isArray(assembly) ? assembly : Array.isArray(assembly?.parts) ? assembly.parts : []
  const features = Array.isArray(assembly?.features) ? assembly.features : []
  const gdtControls = Array.isArray(assembly?.gdt) ? assembly.gdt : []

  const featuresByPart = new Map()
  const featureToPart = new Map()
  for (const f of features) {
    if (!f?.partId) continue
    featureToPart.set(f.id, f.partId)
    let list = featuresByPart.get(f.partId)
    if (!list) {
      list = []
      featuresByPart.set(f.partId, list)
    }
    list.push(f)
  }

  const maxHalfTolByPart = new Map()
  for (const ctrl of gdtControls) {
    const partId = featureToPart.get(ctrl?.featureId)
    if (!partId || !Number.isFinite(ctrl?.toleranceQ)) continue
    const halfTolMm = (ctrl.toleranceQ / Q_PER_MM) / 2
    const prev = maxHalfTolByPart.get(partId) ?? 0
    if (halfTolMm > prev) maxHalfTolByPart.set(partId, halfTolMm)
  }

  const results = []
  for (const part of rawParts) {
    if (!part?.id) continue
    const worldPoints = []
    const transform = part.mesh?.nominalTransform ?? part.nominalTransform

    if (part.bounds?.min && part.bounds?.max) {
      if (part.nominalTransform) {
        for (const corner of boxCorners(part.bounds.min, part.bounds.max)) {
          worldPoints.push(applyTransform(part.nominalTransform, corner))
        }
      } else {
        worldPoints.push([...part.bounds.min], [...part.bounds.max])
      }
    } else if (part.mesh?.positions && part.mesh.positions.length >= 3) {
      const pos = part.mesh.positions
      for (let i = 0; i + 2 < pos.length; i += 3) {
        worldPoints.push(applyTransform(transform, [pos[i], pos[i + 1], pos[i + 2]]))
      }
    } else {
      const localPoints = []
      if (part.kind === 'parametric-primitive' && part.sizeQ) {
        const s = part.sizeQ
        if (part.baseKind === 'plate') {
          localPoints.push(...boxCorners([0, 0, 0], [s.lengthQ / Q_PER_MM, s.widthQ / Q_PER_MM, s.thicknessQ / Q_PER_MM]))
        } else if (part.baseKind === 'cylinder-spacer') {
          const r = (s.outerDiameterQ / Q_PER_MM) / 2
          localPoints.push(...boxCorners([-r, -r, 0], [r, r, s.lengthQ / Q_PER_MM]))
        } else if (part.baseKind === 'l-bracket' || part.baseKind === 'thin-shell') {
          localPoints.push(...boxCorners([0, 0, 0], [s.lengthQ / Q_PER_MM, s.widthQ / Q_PER_MM, s.heightQ / Q_PER_MM]))
        }
      }

      for (const f of featuresByPart.get(part.id) ?? []) {
        if (f.kind === 'edge') {
          if (Array.isArray(f.startQ)) localPoints.push(qVecToMm(f.startQ))
          if (Array.isArray(f.endQ)) localPoints.push(qVecToMm(f.endQ))
        } else if (f.kind === 'face' && Array.isArray(f.originQ)) {
          localPoints.push(qVecToMm(f.originQ))
        } else if (f.kind === 'point' && Array.isArray(f.positionQ)) {
          localPoints.push(qVecToMm(f.positionQ))
        } else if (f.kind === 'cone' && Array.isArray(f.apexQ)) {
          localPoints.push(qVecToMm(f.apexQ))
        } else if (f.kind === 'cylindrical-hole-axis' && Array.isArray(f.originQ)) {
          const originMm = qVecToMm(f.originQ)
          localPoints.push(originMm)
          if (Number.isFinite(f.radiusQ) && Array.isArray(f.axis)) {
            localPoints.push(...cylinderSamplePointsMm(originMm, f.axis, f.radiusQ / Q_PER_MM))
          }
        }
      }

      for (const pt of localPoints) {
        worldPoints.push(applyTransform(transform, pt))
      }
    }

    if (worldPoints.length === 0) continue
    let minX = Infinity
    let minY = Infinity
    let minZ = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    let maxZ = -Infinity
    for (const [x, y, z] of worldPoints) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (z < minZ) minZ = z
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      if (z > maxZ) maxZ = z
    }
    if (!Number.isFinite(minX)) continue

    const worstCaseEnvelopeMm = Number.isFinite(part.worstCaseEnvelopeMm)
      ? Number(part.worstCaseEnvelopeMm)
      : (maxHalfTolByPart.get(part.id) ?? 0)

    results.push({
      id: part.id,
      name: part.displayName ?? part.name ?? part.id,
      bounds: {
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
      },
      worstCaseEnvelopeMm,
      ...(part.occtShape ? { occtShape: part.occtShape } : {}),
    })
  }
  return results
}

/**
 * Compute signed clearance between two axis-aligned bounding boxes:
 * - > 0: separated minimum Euclidean gap (mm)
 * - = 0: touching
 * - < 0: negative penetration depth (interference)
 */
export function computeAabbSignedClearanceMm(a, b) {
  const dx = Math.max(a.min[0] - b.max[0], b.min[0] - a.max[0])
  const dy = Math.max(a.min[1] - b.max[1], b.min[1] - a.max[1])
  const dz = Math.max(a.min[2] - b.max[2], b.min[2] - a.max[2])

  if (dx > 0 || dy > 0 || dz > 0) {
    const gx = Math.max(0, dx)
    const gy = Math.max(0, dy)
    const gz = Math.max(0, dz)
    return Math.sqrt(gx * gx + gy * gy + gz * gz)
  }
  // Overlapping on all 3 axes: signed penetration depth is the smallest overlap (negative)
  const ox = Math.min(a.max[0], b.max[0]) - Math.max(a.min[0], b.min[0])
  const oy = Math.min(a.max[1], b.max[1]) - Math.max(a.min[1], b.min[1])
  const oz = Math.min(a.max[2], b.max[2]) - Math.max(a.min[2], b.min[2])
  return -Math.min(ox, oy, oz)
}

/**
 * Exact B-Rep minimum distance using OCCT BRepExtrema_DistShapeShape (when available in WASM).
 * Returns { ok: true, distanceMm } or { ok: false } if unavailable.
 */
export function tryOcctExactDistanceMm(oc, shapeA, shapeB) {
  if (!oc || !shapeA || !shapeB || typeof oc.BRepExtrema_DistShapeShape !== 'function') {
    return { ok: false }
  }
  let extrema
  try {
    extrema = new oc.BRepExtrema_DistShapeShape(shapeA, shapeB)
    if (typeof extrema.Perform === 'function') extrema.Perform()
    if (typeof extrema.IsDone === 'function' && extrema.IsDone()) {
      const value = Number(extrema.Value())
      if (Number.isFinite(value)) {
        return { ok: true, distanceMm: value }
      }
    }
    return { ok: false }
  } catch {
    return { ok: false }
  } finally {
    try {
      extrema?.delete?.()
    } catch {
      // ignore
    }
  }
}

/**
 * Detect pairwise clearances & interferences across assembly parts.
 *
 * @param {Array<{ id: string, name?: string, bounds: { min: [number,number,number], max: [number,number,number] }, worstCaseEnvelopeMm?: number, occtShape?: any }>} parts
 * @param {{ warningThresholdMm?: number, oc?: any }} [options]
 */
export function detectAssemblyInterference(parts, options = {}) {
  const warningThresholdMm = Number(options.warningThresholdMm ?? 0.2)
  const oc = options.oc ?? null
  const pairs = []

  for (let i = 0; i < parts.length; i += 1) {
    for (let j = i + 1; j < parts.length; j += 1) {
      const a = parts[i]
      const b = parts[j]
      if (!a?.bounds || !b?.bounds) continue

      let nominalClearanceMm = computeAabbSignedClearanceMm(a.bounds, b.bounds)
      let method = 'aabb'

      if (oc && a.occtShape && b.occtShape && nominalClearanceMm >= 0) {
        const exact = tryOcctExactDistanceMm(oc, a.occtShape, b.occtShape)
        if (exact.ok) {
          nominalClearanceMm = exact.distanceMm
          method = 'occt-extrema'
        }
      }

      const envA = Math.max(0, Number(a.worstCaseEnvelopeMm ?? 0))
      const envB = Math.max(0, Number(b.worstCaseEnvelopeMm ?? 0))
      const worstCaseClearanceMm = nominalClearanceMm - envA - envB

      const nominalInterfering = nominalClearanceMm < -1e-6
      const worstCaseInterfering = worstCaseClearanceMm < -1e-6
      const severity = nominalInterfering
        ? 'interference'
        : worstCaseInterfering
          ? 'worst-case-interference'
          : worstCaseClearanceMm < warningThresholdMm
            ? 'clearance-warning'
            : 'ok'

      pairs.push({
        partAId: a.id,
        partAName: a.name ?? a.id,
        partBId: b.id,
        partBName: b.name ?? b.id,
        method,
        nominalClearanceMm: round4(nominalClearanceMm),
        worstCaseClearanceMm: round4(worstCaseClearanceMm),
        nominalInterfering,
        worstCaseInterfering,
        severity,
      })
    }
  }

  pairs.sort((x, y) => x.worstCaseClearanceMm - y.worstCaseClearanceMm)
  const interferingPairs = pairs.filter((p) => p.nominalInterfering || p.worstCaseInterfering)
  const warningPairs = pairs.filter((p) => p.severity === 'clearance-warning')

  return {
    ok: true,
    pairCount: pairs.length,
    hasInterference: interferingPairs.length > 0,
    interferingCount: interferingPairs.length,
    warningCount: warningPairs.length,
    minNominalClearanceMm: pairs.length > 0 ? Math.min(...pairs.map((p) => p.nominalClearanceMm)) : null,
    minWorstCaseClearanceMm: pairs.length > 0 ? pairs[0].worstCaseClearanceMm : null,
    criticalPair: pairs[0] ?? null,
    pairs,
  }
}
