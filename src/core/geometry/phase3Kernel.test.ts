import DxfParser from 'dxf-parser'
import { describe, expect, it } from 'vitest'
// @ts-expect-error -- untyped ESM kernel module
import { computeAabbSignedClearanceMm, detectAssemblyInterference, extractAssemblyPartBounds } from './interferenceCheck.mjs'
import {
  computeLinearThermalExpansionMm,
  materialPresets,
  resolveMaterial,
} from '../solver/materials'
// @ts-expect-error -- untyped ESM kernel module
import { evaluateReviewGate } from '../solver/reviewGate.mjs'
// @ts-expect-error -- untyped ESM kernel module
import { analyzeThermalMultiCondition, classifyIso286Process, compareDesignScenarios, optimizeToleranceAllocation } from '../solver/toleranceOptimizer.mjs'
import { buildSpacerDrawing } from '../../drawing/spacerDrawing'
import { exportDxf } from '../../drawing/dxfExport'
import { renderDrawingSvg } from '../../drawing/renderDrawingSvg'
import type { DrawingPrimitive, ParameterSnapshotItem } from '../../drawing/types'

const SPACER_PARAMS: ParameterSnapshotItem[] = [
  {
    parameterId: 'param:spacer:inner-diameter',
    partId: 'builtin:shaft-demo:spacer',
    key: 'innerDiameter',
    valueQ: 200000,
    inputDecimals: 2,
    reviewStatus: 'confirmed',
  },
  {
    parameterId: 'param:spacer:outer-diameter',
    partId: 'builtin:shaft-demo:spacer',
    key: 'outerDiameter',
    valueQ: 320000,
    inputDecimals: 2,
    reviewStatus: 'confirmed',
  },
  {
    parameterId: 'param:spacer:length',
    partId: 'builtin:shaft-demo:spacer',
    key: 'length',
    valueQ: 120500,
    inputDecimals: 2,
    reviewStatus: 'confirmed',
  },
]

describe('Phase 3 Engineering Kernel & Production Wire-up', () => {
  it('detects nominal clearances, worst-case interferences, and extracts bounds from AssemblyModelV1', () => {
    const gap = computeAabbSignedClearanceMm(
      { min: [0, 0, 0], max: [40, 20, 10] },
      { min: [42, 0, 0], max: [80, 20, 10] },
    )
    expect(gap).toBeCloseTo(2, 4)

    const overlap = computeAabbSignedClearanceMm(
      { min: [0, 0, 0], max: [40, 20, 10] },
      { min: [38.5, 0, 0], max: [80, 20, 10] },
    )
    expect(overlap).toBeCloseTo(-1.5, 4)

    const stepAssembly = {
      schemaVersion: 1,
      units: 'mm',
      parts: [
        {
          id: 'step:housing',
          displayName: '壳体',
          color: '#8094a6',
          kind: 'imported-step',
          attachmentId: 'step:att1',
          solidIndex: 0,
          nominalTransform: [
            [1, 0, 0, 0],
            [0, 1, 0, 0],
            [0, 0, 1, 0],
            [0, 0, 0, 1],
          ],
        },
        {
          id: 'step:cover',
          displayName: '端盖',
          color: '#8094a6',
          kind: 'imported-step',
          attachmentId: 'step:att1',
          solidIndex: 1,
          nominalTransform: [
            [1, 0, 0, 40.4],
            [0, 1, 0, 0],
            [0, 0, 1, 0],
            [0, 0, 0, 1],
          ],
        },
        {
          id: 'prim:shaft',
          displayName: '主轴基板',
          color: '#6b7280',
          kind: 'parametric-primitive',
          baseKind: 'plate',
          sizeQ: { lengthQ: 400_000, widthQ: 100_000, thicknessQ: 60_000 },
          modifiers: [],
          nominalTransform: [
            [1, 0, 0, 10],
            [0, 1, 0, 5],
            [0, 0, 1, 2],
            [0, 0, 0, 1],
          ],
        },
      ],
      features: [
        {
          id: 'feat:h-e1',
          partId: 'step:housing',
          signature: 's1',
          kind: 'edge',
          curve: 'line',
          startQ: [0, 0, 0],
          endQ: [400_000, 200_000, 100_000],
        },
        {
          id: 'feat:c-e1',
          partId: 'step:cover',
          signature: 's2',
          kind: 'edge',
          curve: 'line',
          startQ: [0, 0, 0],
          endQ: [196_000, 200_000, 100_000],
        },
      ],
      mates: [],
      datums: [],
      gdt: [
        { id: 'g1', featureId: 'feat:h-e1', kind: 'profile-surface', toleranceQ: 6000, datumIds: [] },
        { id: 'g2', featureId: 'feat:c-e1', kind: 'profile-surface', toleranceQ: 5000, datumIds: [] },
      ],
      measurements: [],
    }

    const extracted = extractAssemblyPartBounds(stepAssembly)
    expect(extracted).toHaveLength(3)
    expect(extracted[0].bounds).toEqual({ min: [0, 0, 0], max: [40, 20, 10] })
    expect(extracted[1].bounds).toEqual({ min: [40.4, 0, 0], max: [60, 20, 10] })
    expect(extracted[2].bounds).toEqual({ min: [10, 5, 2], max: [50, 15, 8] })

    const report = detectAssemblyInterference(extracted, { warningThresholdMm: 0.5 })
    expect(report.ok).toBe(true)
    expect(report.pairCount).toBe(3)
    expect(report.hasInterference).toBe(true)
    expect(report.interferingCount).toBeGreaterThanOrEqual(2)
    const housingCover = report.pairs.find(
      (p: { partAId: string; partBId: string }) => p.partAId === 'step:housing' && p.partBId === 'step:cover',
    )
    expect(housingCover.nominalClearanceMm).toBeCloseTo(0.4, 4)
    expect(housingCover.worstCaseClearanceMm).toBeCloseTo(-0.15, 4)
    expect(housingCover.severity).toBe('worst-case-interference')
  })

  it('unifies mechanical material presets in materials.ts and computes linear thermal expansion', () => {
    expect(Object.keys(materialPresets).length).toBe(13)
    expect(materialPresets['al-7075-t6'].youngsModulusMpa).toBe(71_700)
    expect(materialPresets['al-7075-t6'].yieldStrengthMpa).toBe(503)
    expect(materialPresets['ti-6al-4v'].youngsModulusMpa).toBe(113_800)
    expect(materialPresets['ti-6al-4v'].thermalExpansionPerK).toBeCloseTo(8.6e-6, 10)
    expect(materialPresets['cast-iron-ht250'].youngsModulusMpa).toBe(120_000)
    expect(materialPresets['cast-iron-ht250'].poissonRatio).toBe(0.26)
    expect(materialPresets.pom.youngsModulusMpa).toBe(3_100)
    expect(materialPresets.pom.yieldStrengthMpa).toBe(68)

    const resolvedTi = resolveMaterial('part:ti', { presetId: 'ti-6al-4v', deltaTemperatureK: 45 })
    expect(resolvedTi.youngsModulusMpa).toBe(113_800)
    expect(resolvedTi.yieldStrengthMpa).toBe(880)
    expect(resolvedTi.deltaTemperatureK).toBe(45)

    const deltaAl = computeLinearThermalExpansionMm('al-6061', 100, 50)
    expect(deltaAl).toBeCloseTo(0.118, 6)

    const deltaPom = computeLinearThermalExpansionMm(materialPresets.pom, 80, 25)
    expect(deltaPom).toBeCloseTo(80 * 110e-6 * 25, 6)
  })

  it('exports true DXF ARC entities and SVG <path> arcs through production src/drawing exporters', () => {
    const baseDrawing = buildSpacerDrawing({
      projectId: 'project:arc-test',
      revisionId: 'rev-arc-1',
      drawingId: 'drawing:arc-test',
      parameters: SPACER_PARAMS,
      scale: { numerator: 1, denominator: 2 },
      frameFields: {
        partName: '带圆弧隔套',
        drawingNumber: 'ARC-001',
        version: 'v1',
        material: '7075-T6',
        tolerance: 'IT7',
        surface: 'Ra 1.6',
        drafter: '寸链',
        date: '2026-12-05',
      },
    })

    const arcPrimitive: DrawingPrimitive = {
      primitiveId: 'fillet.arc.1',
      viewId: 'axial',
      kind: 'arc',
      geometryMm: {
        kind: 'arc',
        center: { x: 75, y: 60 },
        radiusMm: 10,
        startAngleDeg: 0,
        endAngleDeg: 90,
        style: 'outline',
      },
      styleId: 'outline',
      area: 'drawing',
    }

    const drawingWithArc = {
      ...baseDrawing,
      primitives: [...baseDrawing.primitives, arcPrimitive],
    }

    // SVG export check
    const svg = renderDrawingSvg(drawingWithArc)
    expect(svg).toContain('<path d="M 85 60 A 10 10 0 0 1 75 70" class="s-outline"/>')

    // Production DXF R12 and 2000 export check (1:2 scale => k = 2, A4 height = 210)
    for (const version of ['r12', '2000'] as const) {
      const built = exportDxf(drawingWithArc, version)
      expect(built.counts.arc).toBe(1)
      expect(built.text).toContain('\r\n0\r\nARC\r\n')

      const decoded = new TextDecoder('gbk').decode(built.bytes)
      const parsed = new DxfParser().parseSync(decoded)
      expect(parsed).not.toBeNull()
      const arcs = (parsed!.entities ?? []).filter((e) => e.type === 'ARC') as unknown as {
        layer: string
        center: { x: number; y: number }
        radius: number
        startAngle: number
        endAngle: number
      }[]
      expect(arcs).toHaveLength(1)
      expect(arcs[0].layer).toBe('轮廓')
      expect(arcs[0].center.x).toBeCloseTo(150, 6)
      expect(arcs[0].center.y).toBeCloseTo((210 - 60) * 2, 6)
      expect(arcs[0].radius).toBeCloseTo(20, 6)
      // Paper Y-down clockwise 0 -> 90 maps to DXF Y-up CCW 270 -> 0
      expect(arcs[0].startAngle).toBeCloseTo((270 * Math.PI) / 180, 6)
      expect(arcs[0].endAngle).toBeCloseTo(0, 6)
    }
  })

  it('optimizes tolerance allocation deterministically to meet target Cpk while relaxing low-sensitivity costly items', () => {
    const res = optimizeToleranceAllocation({
      targetCpk: 1.33,
      lslMm: -0.25,
      uslMm: 0.25,
      items: [
        { id: 'a', name: '关键配合面', currentToleranceMm: 0.2, sensitivity: 1.3, costWeight: 1 },
        { id: 'b', name: '低敏感度定位件', currentToleranceMm: 0.025, sensitivity: 0.25, costWeight: 5 },
      ],
    })
    expect(res.ok).toBe(true)
    expect(res.feasible).toBe(true)
    expect(res.optimized.cpk).toBeGreaterThanOrEqual(1.329)
    expect(res.allocations[0].action).toBe('tighten')
    expect(res.allocations[1].action).toBe('relax')
    expect(res.allocations[0].currentItGrade).toMatch(/^IT\d+/)
    expect(res.allocations[0].recommendedItGrade).toMatch(/^IT\d+/)
    expect(typeof res.allocations[0].recommendedProcess).toBe('string')
    expect(typeof res.optimized.iso286CostDeltaPct).toBe('number')
  })

  it('classifies ISO 286 IT5-IT12 tolerance grades and manufacturing process cost indices', () => {
    const precision = classifyIso286Process(0.005, 50)
    expect(precision.itGrade).toBe('IT5')
    expect(precision.relativeCostIndex).toBeGreaterThanOrEqual(4)

    const cncFinish = classifyIso286Process(0.02, 50)
    expect(['IT7', 'IT8']).toContain(cncFinish.itGrade)

    const rough = classifyIso286Process(0.25, 50)
    expect(['IT11', 'IT12']).toContain(rough.itGrade)
    expect(rough.relativeCostIndex).toBeLessThan(precision.relativeCostIndex)
  })

  it('computes multi-temperature thermal-tolerance coupled stackup across -40/20/85C', () => {
    const thermal = analyzeThermalMultiCondition({
      referenceTempC: 20,
      temperaturesC: [-40, 20, 85],
      lslMm: -0.25,
      uslMm: 0.25,
      nominalClearanceMm: 0.05,
      parts: [
        { id: 'housing', name: '铝合金壳体', materialId: 'al-6061', lengthMm: 100, sign: 1, toleranceMm: 0.06 },
        { id: 'shaft', name: '45钢主轴', materialId: 'steel-45', lengthMm: 100, sign: -1, toleranceMm: 0.04 },
      ],
    })
    expect(thermal.ok).toBe(true)
    expect(thermal.conditions).toHaveLength(3)
    const cold = thermal.conditions.find((c: { temperatureC: number }) => c.temperatureC === -40)
    const ambient = thermal.conditions.find((c: { temperatureC: number }) => c.temperatureC === 20)
    const hot = thermal.conditions.find((c: { temperatureC: number }) => c.temperatureC === 85)
    expect(ambient.thermalShiftMm).toBeCloseTo(0, 6)
    // Al-6061 expands faster than Steel-45: at +85C (+65K), gap widens; at -40C (-60K), gap shrinks
    expect(hot.thermalShiftMm).toBeGreaterThan(0.05)
    expect(cold.thermalShiftMm).toBeLessThan(-0.05)
    expect(thermal.worstCaseCondition).toBeDefined()
    expect(thermal.worstCaseCondition.cpk).toBeLessThan(ambient.cpk)
  })

  it('compares multiple design scenarios and identifies Cost-vs-Cpk Pareto frontier', () => {
    const cmp = compareDesignScenarios({
      lslMm: -0.2,
      uslMm: 0.2,
      scenarios: [
        {
          id: 'low-cost',
          name: '经济CNC方案',
          items: [
            { id: 'a', name: '孔距', toleranceMm: 0.14, nominalMm: 50 },
            { id: 'b', name: '端面', toleranceMm: 0.12, nominalMm: 50 },
          ],
        },
        {
          id: 'dominated',
          name: '高成本低良率劣解',
          items: [
            { id: 'a', name: '孔距', toleranceMm: 0.16, nominalMm: 50 },
            { id: 'b', name: '端面', toleranceMm: 0.006, nominalMm: 50 },
          ],
        },
        {
          id: 'precision',
          name: '精磨高良率方案',
          items: [
            { id: 'a', name: '孔距', toleranceMm: 0.03, nominalMm: 50 },
            { id: 'b', name: '端面', toleranceMm: 0.03, nominalMm: 50 },
          ],
        },
      ],
    })
    expect(cmp.ok).toBe(true)
    expect(cmp.scenarios).toHaveLength(3)
    const byId = Object.fromEntries(cmp.scenarios.map((s: { id: string }) => [s.id, s]))
    expect(byId['low-cost'].paretoOptimal).toBe(true)
    expect(byId['precision'].paretoOptimal).toBe(true)
    expect(byId['precision'].cpk).toBeGreaterThan(byId['low-cost'].cpk)
    expect(byId['precision'].totalCostIndex).toBeGreaterThan(byId['low-cost'].totalCostIndex)
    expect(byId['dominated'].paretoOptimal).toBe(false)
    expect(cmp.paretoOptimalIds).toContain('low-cost')
    expect(cmp.paretoOptimalIds).toContain('precision')
    expect(cmp.paretoOptimalIds).not.toContain('dominated')
  })

  it('evaluates strict industrial Review Gate clauses with BLOCK, WARN, and PASS verdicts', () => {
    const blocked = evaluateReviewGate({
      checksetFingerprint: 'fp-test-1',
      checks: [{ checkId: 'c1', status: 'pass', required: true }],
      datums: [{ id: 'A', label: 'A' }],
      gdtControls: [{ id: 'g1', kind: 'position', datumIds: ['A', 'MISSING_B'] }],
      interference: { pairCount: 2, hasInterference: true, worstCaseClearanceMm: -0.08 },
      cpk: 0.85,
      toleranceItems: [{ id: 't1', name: '精密主轴', toleranceMm: 0.005, nominalMm: 50 }],
    })
    expect(blocked.ok).toBe(true)
    expect(blocked.decision).toBe('BLOCKED')
    expect(blocked.canRelease).toBe(false)
    expect(blocked.summary.block).toBeGreaterThanOrEqual(3)
    expect(blocked.summary.warn).toBeGreaterThanOrEqual(1)

    const clean = evaluateReviewGate({
      checksetFingerprint: 'fp-test-2',
      checks: [{ checkId: 'c1', status: 'pass', required: true }],
      datums: [{ id: 'A', label: 'A' }],
      gdtControls: [{ id: 'g1', kind: 'position', datumIds: ['A'] }],
      interference: { pairCount: 2, hasInterference: false, warningCount: 0 },
      cpk: 1.45,
      toleranceItems: [{ id: 't1', name: '端盖', toleranceMm: 0.03, nominalMm: 50 }],
    })
    expect(clean.decision).toBe('APPROVED_FOR_SIGNOFF')
    expect(clean.canRelease).toBe(true)
    expect(clean.summary.block).toBe(0)
  })
})
