// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CheckSet, Transport } from '../../../../src/transport/types'
import { ConsolePage } from '../ConsolePage'
import { ReviewPage, type ReviewInterferenceSnapshot } from '../ReviewPage'
import {
  AgentPipelineStepper,
  InterferenceAlertCard,
  MonteCarloHistogramCard,
  ParetoScenarioCard,
  ToleranceOptimizerCard,
} from './EngineeringVisuals'

afterEach(() => {
  cleanup()
})

function createMinimalReviewTransport(options: {
  readonly review: CheckSet
  readonly interferenceSnapshot?: ReviewInterferenceSnapshot | null
}): Transport {
  const unimpl = async () => ({
    ok: false as const,
    error: { code: 'NOT_IMPLEMENTED', message: 'not used in test' },
  })
  return {
    listProjects: unimpl,
    createProject: unimpl,
    importProject: unimpl,
    getProject: unimpl,
    readAttachmentBytes: unimpl,
    capabilities: vi.fn(async () => ({
      ok: false as const,
      error: { code: 'CAP_UNAVAILABLE', message: 'not needed' },
    })),
    uploadAttachment: unimpl,
    buildGeometry: unimpl,
    triangulate: vi.fn(async () => ({
      ok: false as const,
      error: { code: 'NO_MESH', message: 'no mesh' },
    })),
    runChecks: unimpl,
    runSimulation: unimpl,
    getDrawing: vi.fn(async () => ({
      ok: true as const,
      value: {
        bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
        fingerprint: 'drw-fp-vis',
      },
    })),
    acquireWriter: unimpl,
    takeOverWriter: unimpl,
    revokeWriter: unimpl,
    readWriterContext: unimpl,
    stageChange: unimpl,
    commitDraft: unimpl,
    authorizeProject: unimpl,
    getContext: unimpl,
    getExternalActivities: unimpl,
    readProjectEvents: unimpl,
    getReview: vi.fn(async () => ({
      ok: true as const,
      value: {
        review: options.review,
        summary: '3D 装配公差校核',
        baseRevision: 'rev-1',
        ...(options.interferenceSnapshot !== undefined
          ? { interferenceSnapshot: options.interferenceSnapshot }
          : {}),
      },
    })),
    getCommitStatus: vi.fn(async () => ({
      ok: true as const,
      value: { state: 'awaiting-confirmation' as const },
    })),
    getConnectionStatus: unimpl,
    testModelConnection: unimpl,
    listModels: unimpl,
  }
}

describe('Cloud Web Engineering Visuals & Console Theme', () => {
  it('renders AgentPipelineStepper with done SVG checks, active stage, and writer lease pill', () => {
    render(<AgentPipelineStepper activeStage="validation" leaseLocked={true} />)
    const stepper = screen.getByTestId('agent-pipeline-stepper')
    expect(stepper.querySelector('[data-stage="requirements"]')?.getAttribute('data-status')).toBe('done')
    expect(stepper.querySelector('[data-stage="design"]')?.getAttribute('data-status')).toBe('done')
    expect(stepper.querySelector('[data-stage="validation"]')?.getAttribute('data-status')).toBe('active')
    expect(stepper.querySelector('[data-stage="approval"]')?.getAttribute('data-status')).toBe('pending')
    expect(screen.getByTestId('writer-lease-pill').className).toContain('is-locked')
  })

  it('renders MonteCarloHistogramCard SVG bars and LSL/USL lines', () => {
    render(<MonteCarloHistogramCard cpk={1.42} ppm={18} threeSigmaIntervalMm={[-0.12, 0.12]} />)
    const card = screen.getByTestId('monte-carlo-histogram-card')
    expect(card.textContent).toContain('LSL')
    expect(card.textContent).toContain('USL')
    expect(card.querySelectorAll('rect').length).toBeGreaterThanOrEqual(20)
  })

  it('runs deterministic ToleranceOptimizerCard and displays tighten vs relax columns', () => {
    render(
      <ToleranceOptimizerCard
        specHalfWidthMm={0.2}
        items={[
          { id: 't1', name: '壳体基准面', currentToleranceMm: 0.16, sensitivity: 1.2, costWeight: 1.0 },
          { id: 't2', name: '垫片厚度', currentToleranceMm: 0.03, sensitivity: 0.3, costWeight: 4.0 },
        ]}
      />,
    )
    fireEvent.click(screen.getByTestId('run-tolerance-optimizer-btn'))
    const card = screen.getByTestId('tolerance-optimizer-card')
    expect(card.textContent).toContain('收紧保良率')
    expect(card.textContent).toContain('放宽降本')
    expect(card.textContent).toContain('壳体基准面')
    expect(card.textContent).toContain('垫片厚度')
    expect(card.textContent).toMatch(/IT\d+/)
  })

  it('runs ParetoScenarioCard and renders 3-scenario Cost-vs-Cpk Pareto comparison table', () => {
    render(
      <ParetoScenarioCard
        specHalfWidthMm={0.2}
        items={[
          { id: 't1', name: '壳体基准面', currentToleranceMm: 0.14, sensitivity: 1.2, costWeight: 1.0 },
          { id: 't2', name: '垫片厚度', currentToleranceMm: 0.04, sensitivity: 0.3, costWeight: 3.5 },
        ]}
      />,
    )
    fireEvent.click(screen.getByTestId('run-pareto-compare-btn'))
    const card = screen.getByTestId('pareto-scenario-card')
    expect(card.textContent).toContain('当前基线方案')
    expect(card.textContent).toContain('低成本放宽方案')
    expect(card.textContent).toContain('帕累托平衡方案')
    expect(card.querySelectorAll('[data-pareto="true"]').length).toBeGreaterThanOrEqual(1)
  })

  it('renders InterferenceAlertCard with pulsing alert role', () => {
    render(
      <InterferenceAlertCard
        pairLabel="壳体 ↔ 端盖"
        nominalClearanceMm={0.4}
        worstCaseClearanceMm={-0.15}
        severity="worst-case-interference"
      />,
    )
    const card = screen.getByTestId('interference-alert-card')
    expect(card.getAttribute('role')).toBe('alert')
    expect(card.textContent).toContain('壳体 ↔ 端盖')
    expect(card.textContent).toContain('-0.150 mm')
  })

  it('wires ReviewPage GdtContributionItem + toleranceQ into ToleranceOptimizerCard without duplicate bar chart, and renders InterferenceAlertCard from interferenceSnapshot', async () => {
    const review: CheckSet = {
      projectId: 'proj-vis',
      draftRevision: 'draft-vis',
      checksetFingerprint: 'csfp-vis-01',
      checks: [],
    }
    const transport = createMinimalReviewTransport({
      review,
      interferenceSnapshot: {
        pairCount: 2,
        hasInterference: true,
        interferingCount: 1,
        warningCount: 0,
        criticalPair: {
          partAName: '减速器壳体',
          partBName: '轴承端盖',
          nominalClearanceMm: 0.18,
          worstCaseClearanceMm: -0.06,
          severity: 'worst-case-interference',
        },
      },
    })

    render(
      <ReviewPage
        locationLike={{ pathname: '/review/proj-vis/draft-vis' }}
        transport={transport}
        feature3dAssemblyM1={true}
        initialGdtSnapshot={{
          datums: [{ id: 'datum-A', label: 'A', featureId: 'feat-a' }],
          gdt: [
            {
              id: 'gdt-1',
              featureId: 'feat-hole',
              kind: 'position',
              toleranceQ: 1800,
              datumIds: ['datum-A'],
            },
            {
              id: 'gdt-2',
              featureId: 'feat-face',
              kind: 'flatness',
              toleranceQ: 300,
              datumIds: [],
            },
          ],
          contributions: [
            {
              gdtId: 'gdt-1',
              label: '定位孔位置度',
              kind: 'position',
              varianceSharePct: 82.0,
              bonusMeanMm: 0,
              datumShiftContributionPct: 0,
            },
            {
              gdtId: 'gdt-2',
              label: '安装面平面度',
              kind: 'flatness',
              varianceSharePct: 18.0,
              bonusMeanMm: 0,
              datumShiftContributionPct: 0,
            },
          ],
        }}
      />,
    )

    const alertCard = await screen.findByTestId('interference-alert-card')
    expect(alertCard.textContent).toContain('减速器壳体 ↔ 轴承端盖')
    expect(alertCard.textContent).toContain('-0.060 mm')

    const gateCard = screen.getByTestId('review-gate-checklist-card')
    expect(gateCard.getAttribute('data-decision')).toBe('BLOCKED')
    expect(gateCard.textContent).toContain('GATE-INTF-01')
    expect(gateCard.textContent).toContain('硬拦截')

    expect(screen.getByTestId('review-gdt-contributions')).toBeTruthy()
    expect(screen.queryByTestId('contribution-bar-chart')).toBeNull()

    fireEvent.click(screen.getByTestId('run-tolerance-optimizer-btn'))
    const optCard = screen.getByTestId('tolerance-optimizer-card')
    expect(optCard.textContent).toContain('定位孔位置度')
    expect(optCard.textContent).toContain('±0.18')
  })

  it('toggles ConsolePage between dark and light design-system themes and renders 2-pane desktop console', () => {
    render(<ConsolePage onOpenReview={() => {}} />)
    const root = screen.getByTestId('cloud-console-page')
    expect(root.getAttribute('data-theme')).toBe('dark')
    expect(screen.getByTestId('console-workspace')).toBeTruthy()
    expect(screen.getByTestId('console-project-sidebar')).toBeTruthy()
    expect(screen.getByTestId('console-detail-pane')).toBeTruthy()
    fireEvent.click(screen.getByTestId('console-theme-toggle'))
    expect(root.getAttribute('data-theme')).toBe('light')
  })
})
