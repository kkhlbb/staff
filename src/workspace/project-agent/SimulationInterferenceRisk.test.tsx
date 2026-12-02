// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  computeInterferenceProbabilityFromNormal,
  computeLocalSimulationDiagnostics,
  formatInterferenceProbability,
  resolveSimulationInterferenceRisk,
} from './assembly3dMath'
import type { SimulationDiagnosticResult, SimulationLoopSpec } from './assembly3dTypes'
import { SimulationWhatIfPanel } from './components/SimulationWhatIfPanel'

function buildLoopSpec(overrides: Partial<SimulationLoopSpec> = {}): SimulationLoopSpec {
  return {
    id: 'loop-gap-test',
    title: '盖板-底座残余间隙',
    measurementKind: 'gap',
    nominalMm: 0.06,
    lslMm: 0.05,
    uslMm: 0.35,
    sampleCount: 4000,
    seed: 20261201,
    contributors: [
      {
        id: 'contrib-a',
        label: '支架底面平面度',
        partId: 'part-bracket',
        featureId: 'feat-bracket-bottom-face',
        partName: '盖板支架',
        featureLabel: '底贴合面',
        currentTolMm: 0.12,
        minTolMm: 0.01,
        maxTolMm: 0.3,
        stepMm: 0.01,
        sensitivity: 1,
        sign: 1,
        formatPrefix: '±',
      },
    ],
    ...overrides,
  }
}

describe('Simulation interference risk vs insufficient clearance', () => {
  it('shows 干涉风险 badge and P(gap < 0) when gap lower bound crosses below 0', () => {
    // nominal 0.05 mm, tol ±0.12 mm => sigma = 0.04 mm, 3σ low = -0.07 mm (< 0), P(gap < 0) ≈ 10.6%
    const spec = buildLoopSpec({ nominalMm: 0.05, lslMm: 0.02, uslMm: 0.3 })
    const diag = computeLocalSimulationDiagnostics(spec)

    expect(diag.threeSigmaLowMm).toBeLessThan(0)
    expect(diag.hasInterferenceRisk).toBe(true)
    expect(diag.interferenceProbability).toBeDefined()
    expect(diag.interferenceProbability!).toBeGreaterThan(0.05)
    expect(diag.interferenceProbability!).toBeLessThan(0.2)

    render(
      <SimulationWhatIfPanel
        result={diag}
        defaultExpanded={true}
        onChangeContributorTolerance={vi.fn()}
      />,
    )

    const statusPill = screen.getByTestId('sim-status-pill')
    expect(statusPill).toHaveTextContent('干涉风险')
    expect(statusPill).toHaveAttribute('data-risk-kind', 'interference')
    expect(statusPill.className).toContain('pa-tone-danger')

    const probEl = screen.getByTestId('sim-interference-prob')
    expect(probEl.textContent).toMatch(/^P\(gap < 0\) = \d+\.\d%$/)
    expect(screen.getByTestId('sim-interference-alert')).toBeInTheDocument()
    expect(screen.queryByText('间隙不足')).not.toBeInTheDocument()
  })

  it('shows 干涉风险 badge in collapsed summary bar when gap crosses below 0', () => {
    const spec = buildLoopSpec({ nominalMm: 0.04, lslMm: 0.02, uslMm: 0.3 })
    const diag = computeLocalSimulationDiagnostics(spec)

    render(
      <SimulationWhatIfPanel
        result={diag}
        defaultExpanded={false}
        onChangeContributorTolerance={vi.fn()}
      />,
    )

    expect(screen.getByTestId('readout-interference-badge')).toHaveTextContent('干涉风险')
  })

  it('shows ordinary 间隙不足 and does NOT show 干涉风险 when 0 <= gap < lslMm', () => {
    // nominal 0.09 mm, tol ±0.045 mm => sigma = 0.015 mm, 3σ low = +0.045 mm (0 <= 0.045 < 0.08 lslMm)
    // mean / sigma = 6.0 => 0 Monte Carlo samples < 0
    const spec = buildLoopSpec({
      nominalMm: 0.09,
      lslMm: 0.08,
      uslMm: 0.35,
      contributors: [
        {
          id: 'contrib-tight',
          label: '隔套高度公差',
          partId: 'part-spacer',
          featureId: 'feat-spacer-top-face',
          partName: '弹性隔套',
          featureLabel: '上支撑面',
          currentTolMm: 0.045,
          minTolMm: 0.01,
          maxTolMm: 0.2,
          stepMm: 0.005,
          sensitivity: 1,
          sign: 1,
          formatPrefix: '±',
        },
      ],
    })
    const diag = computeLocalSimulationDiagnostics(spec)

    expect(diag.threeSigmaLowMm).toBeGreaterThanOrEqual(0)
    expect(diag.threeSigmaLowMm).toBeLessThan(diag.lslMm)
    expect(diag.interferenceProbability).toBe(0)
    expect(diag.hasInterferenceRisk).toBe(false)

    render(
      <SimulationWhatIfPanel
        result={diag}
        defaultExpanded={true}
        onChangeContributorTolerance={vi.fn()}
      />,
    )

    const statusPill = screen.getByTestId('sim-status-pill')
    expect(statusPill).toHaveTextContent('间隙不足')
    expect(statusPill).toHaveAttribute('data-risk-kind', 'insufficient-clearance')
    expect(statusPill.className).toContain('pa-tone-pending')

    expect(screen.queryByText('干涉风险')).not.toBeInTheDocument()
    expect(screen.queryByTestId('sim-interference-alert')).not.toBeInTheDocument()
    expect(screen.queryByTestId('sim-interference-prob')).not.toBeInTheDocument()
  })

  it('falls back to normal CDF when diagnostic result has no precomputed interferenceProbability', () => {
    const baseWithoutSamples: SimulationDiagnosticResult = {
      loopId: 'loop-transport',
      title: '端面残余间隙',
      nominalMm: 0.05,
      meanMm: 0.05,
      sigmaMm: 0.03,
      threeSigmaLowMm: -0.04,
      threeSigmaHighMm: 0.14,
      lslMm: 0.02,
      uslMm: 0.25,
      cp: 1.28,
      cpk: 0.33,
      ppm: 158655,
      status: 'fail',
      sampleCount: 10000,
      histogram: [],
      pareto: [],
      computeMs: 4.2,
      source: 'transport',
    }

    const resolved = resolveSimulationInterferenceRisk(baseWithoutSamples)
    expect(resolved.hasInterferenceRisk).toBe(true)
    expect(resolved.interferenceProbability).toBeCloseTo(
      computeInterferenceProbabilityFromNormal(0.05, 0.03),
      5,
    )
    expect(formatInterferenceProbability(0.00005)).toBe('P(gap < 0) < 0.01%')
    expect(formatInterferenceProbability(0.124)).toBe('P(gap < 0) = 12.4%')

    render(
      <SimulationWhatIfPanel
        result={baseWithoutSamples}
        defaultExpanded={true}
        onChangeContributorTolerance={vi.fn()}
      />,
    )

    expect(screen.getByTestId('sim-status-pill')).toHaveTextContent('干涉风险')
    expect(screen.getByTestId('sim-interference-prob')).toHaveTextContent('P(gap < 0) = 4.8%')
  })

  it('does not falsely flag 干涉风险 on normal-CDF fallback when threeSigmaLowMm >= 0', () => {
    const positiveGapNoSamples: SimulationDiagnosticResult = {
      loopId: 'loop-transport-pos',
      title: '端面残余间隙',
      nominalMm: 0.065,
      meanMm: 0.065,
      sigmaMm: 0.015,
      threeSigmaLowMm: 0.02,
      threeSigmaHighMm: 0.11,
      lslMm: 0.05,
      uslMm: 0.25,
      cp: 2.22,
      cpk: 0.33,
      ppm: 158655,
      status: 'fail',
      sampleCount: 10000,
      histogram: [],
      pareto: [],
      computeMs: 3.1,
      source: 'transport',
    }

    const resolved = resolveSimulationInterferenceRisk(positiveGapNoSamples)
    expect(resolved.hasInterferenceRisk).toBe(false)

    render(
      <SimulationWhatIfPanel
        result={positiveGapNoSamples}
        defaultExpanded={true}
        onChangeContributorTolerance={vi.fn()}
      />,
    )

    expect(screen.getByTestId('sim-status-pill')).toHaveTextContent('间隙不足')
    expect(screen.queryByText('干涉风险')).not.toBeInTheDocument()
    expect(screen.queryByTestId('sim-interference-alert')).not.toBeInTheDocument()
  })
})

describe('SimulationWhatIfPanel compliant engine capability notice (ISSUE-14)', () => {
  const baseCompliantResult = (
    kinds: Array<'beam-bending' | 'plate-clamping' | 'thermal-expansion' | 'mic-matrix'>,
  ): SimulationDiagnosticResult => ({
    loopId: 'loop-compliant-notice',
    title: '柔性装配间隙',
    nominalMm: 0.2,
    meanMm: 0.19,
    sigmaMm: 0.02,
    threeSigmaLowMm: 0.13,
    threeSigmaHighMm: 0.25,
    lslMm: 0.05,
    uslMm: 0.35,
    cp: 2.5,
    cpk: 2.33,
    ppm: 0,
    status: 'pass',
    sampleCount: 2000,
    histogram: [],
    pareto: [],
    computeMs: 2.0,
    source: 'transport',
    includeCompliant: true,
    compliantSummary: {
      rigidBaseline: { cpk: 2.5, ppm: 0, threeSigmaIntervalMm: [0.14, 0.26] },
      compliantResult: { cpk: 2.33, ppm: 0, threeSigmaIntervalMm: [0.13, 0.25] },
      flexDeltaCpk: -0.17,
      flexContributionItems: kinds.map((kind, i) => ({
        modelId: `m-${i}`,
        kind,
        label: `模型 ${i}`,
        varianceSharePct: 100 / kinds.length,
      })),
    },
  })

  it('displays analytical compliance engine notice (not built-in 3D FEM) when analytical model is active', () => {
    render(
      <SimulationWhatIfPanel
        result={baseCompliantResult(['beam-bending'])}
        includeCompliant={true}
        defaultExpanded={true}
        onChangeContributorTolerance={vi.fn()}
      />,
    )

    const notice = screen.getByTestId('compliant-engine-notice')
    expect(notice).toHaveAttribute('data-engine-kind', 'analytical')
    expect(screen.getByTestId('compliant-engine-badge')).toHaveTextContent('内置解析力学模型')
    expect(notice).toHaveTextContent('非内置 3D FEM')
  })

  it('displays imported MIC matrix notice when only MIC matrix is active', () => {
    render(
      <SimulationWhatIfPanel
        result={baseCompliantResult(['mic-matrix'])}
        includeCompliant={true}
        physicsSpec={{ micMatrixRef: 'mic-1' }}
        defaultExpanded={true}
        onChangeContributorTolerance={vi.fn()}
      />,
    )

    const notice = screen.getByTestId('compliant-engine-notice')
    expect(notice).toHaveAttribute('data-engine-kind', 'mic-matrix')
    expect(screen.getByTestId('compliant-engine-badge')).toHaveTextContent('导入 MIC 柔度矩阵')
    expect(notice).toHaveTextContent('非内置 3D FEM')
  })

  it('displays external FEA plugin notice when feaPluginSolver is provided', () => {
    render(
      <SimulationWhatIfPanel
        result={baseCompliantResult(['beam-bending'])}
        includeCompliant={true}
        feaPluginSolver="calculix"
        defaultExpanded={true}
        onChangeContributorTolerance={vi.fn()}
      />,
    )

    const notice = screen.getByTestId('compliant-engine-notice')
    expect(notice).toHaveAttribute('data-engine-kind', 'external-fea')
    expect(screen.getByTestId('compliant-engine-badge')).toHaveTextContent('外部 FEA 插件 (calculix)')
  })

  it('hides compliant engine notice when compliant mode is toggled off', () => {
    render(
      <SimulationWhatIfPanel
        result={baseCompliantResult(['beam-bending'])}
        includeCompliant={false}
        onToggleIncludeCompliant={vi.fn()}
        defaultExpanded={true}
        onChangeContributorTolerance={vi.fn()}
      />,
    )

    expect(screen.queryByTestId('compliant-engine-notice')).not.toBeInTheDocument()
  })
})
