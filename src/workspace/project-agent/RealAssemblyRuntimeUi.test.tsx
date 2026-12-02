// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElectronTransport } from '../../transport/electronTransport'
import type { CliChatEvent } from '../../transport/types'
import { createDefaultM1bAssemblyFixture } from './assembly3dMath'
import { applyAssemblySolverResult } from './assemblyRuntimeAdapter'
import type { AssemblyModelV1 } from './assembly3dTypes'
import { ExportHistoryModal } from './components/ExportHistoryModal'
import { ProjectAgentM1Workbench } from './ProjectAgentM1Workbench'

function createMinimalAssembly(): AssemblyModelV1 {
  return {
    schemaVersion: 1,
    units: 'mm',
    parts: [
      {
        id: 'part-real-1',
        displayName: '实测支架',
        color: '#4e8cff',
        kind: 'imported-step',
        attachmentId: 'att-step-1',
        solidIndex: 0,
        nominalTransform: [
          [1, 0, 0, 0],
          [0, 1, 0, 0],
          [0, 0, 1, 0],
          [0, 0, 0, 1],
        ],
      },
    ],
    features: [],
    mates: [],
    datums: [],
    gdt: [],
    measurements: [],
  }
}

describe('Tracks 2, 3 & 4: Real OCCT geometry, solver, mate drafts, CAD export & CLI live refresh', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('Track 2: empty project with 0 parts does not silently render fake defaultFixture boxes and shows quiet empty canvas state', async () => {
    const evaluateAssemblyGeometry = vi.fn().mockResolvedValue({
      ok: true,
      assembly: {
        schemaVersion: 1,
        units: 'mm',
        parts: [],
        features: [],
        mates: [],
        datums: [],
        gdt: [],
        measurements: [],
      },
      partMeshes: [],
      drawing: null,
    })
    const baseTransport = createElectronTransport({ feature3dAssemblyM1: true })
    const transport = Object.assign({}, baseTransport, { evaluateAssemblyGeometry })

    render(
      <ProjectAgentM1Workbench
        transport={transport}
        feature3dAssemblyM1={true}
        initialShowOnboarding={false}
        initialHasActiveProject={true}
        initialProjectId="proj-empty-real"
        initialProjectName="空白装配项目"
      />,
    )

    await waitFor(() => {
      expect(evaluateAssemblyGeometry).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'proj-empty-real' }),
      )
    })

    const emptyState = await screen.findByTestId('viewport-empty-state')
    expect(emptyState.textContent).toContain('当前项目暂无 3D 模型 — 导入 STEP 或在右侧对话中创建')
  })

  it('Track 2 & 3: hydrates real partMeshes + HLR drawing, loads real mate drafts, mutates AssemblyModelV1 & calls runAssemblySolver', async () => {
    const user = userEvent.setup()
    const sampleMeshes = createDefaultM1bAssemblyFixture().partMeshes.slice(0, 1)
    const assembly = createMinimalAssembly()

    const evaluateAssemblyGeometry = vi.fn().mockResolvedValue({
      ok: true,
      assembly,
      partMeshes: sampleMeshes,
      drawing: {
        algorithm: 'OCCT HLRBRep_Algo',
        views: [
          {
            id: 'front',
            u: '+X',
            v: '+Z',
            geometry: [
              { kind: 'line', style: 'visible', points: [[0, 0], [100, 0]] },
              { kind: 'line', style: 'hidden', points: [[10, 5], [90, 5]] },
            ],
          },
        ],
      },
    })

    const suggestAssemblyMates = vi.fn().mockResolvedValue({
      ok: true,
      drafts: [
        {
          mate: {
            id: 'mate-real-1',
            kind: 'face-contact',
            featureIds: ['plate-top-face', 'plate-bot-face'],
            constrainedDofs: ['tz', 'rx', 'ry'],
          },
          status: 'draft',
          confidence: 0.92,
          basis: { explanation: 'OCCT 对向共面实测推断' },
          evidenceRefs: [],
        },
      ],
    })

    const runAssemblySolver = vi.fn().mockResolvedValue({
      ok: true,
      se3: {
        meanMm: 0.42,
        sigmaMm: 0.03,
        threeSigmaIntervalMm: [0.33, 0.51],
        cp: 1.85,
        cpk: 1.62,
        ppm: 12,
      },
    })
    const stageAssemblyPatch = vi.fn().mockResolvedValue({
      ok: true,
      assembly,
      draftRevision: 'draft-2',
      saved: true,
    })

    const baseTransport = createElectronTransport({ feature3dAssemblyM1: true })
    const transport = Object.assign({}, baseTransport, {
      evaluateAssemblyGeometry,
      suggestAssemblyMates,
      runAssemblySolver,
      stageAssemblyPatch,
    })

    render(
      <ProjectAgentM1Workbench
        transport={transport}
        feature3dAssemblyM1={true}
        initialShowOnboarding={false}
        initialHasActiveProject={true}
        initialProjectId="proj-real-step"
        initialProjectName="实测 STEP 装配"
      />,
    )

    await waitFor(() => {
      expect(evaluateAssemblyGeometry).toHaveBeenCalled()
      expect(suggestAssemblyMates).toHaveBeenCalled()
    })

    // Confirm real AI mate draft from suggestAssemblyMates is rendered & applying it mutates real assembly + invokes runAssemblySolver
    const applyBtn = await screen.findByTestId('apply-mate-drafts-btn')
    await user.click(applyBtn)

    await waitFor(() => {
      expect(runAssemblySolver).toHaveBeenCalled()
      expect(stageAssemblyPatch).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: 'proj-real-step',
          mates: expect.arrayContaining([expect.objectContaining({ id: 'mate-real-1' })]),
        }),
      )
    })

    const solverCallArg = runAssemblySolver.mock.calls[0]?.[0] as { assembly?: AssemblyModelV1 }
    expect(solverCallArg.assembly?.mates.length).toBe(1)
    expect(solverCallArg.assembly?.mates[0]?.id).toBe('mate-real-1')

    await waitFor(() => {
      const panel = screen.getByTestId('simulation-whatif-panel')
      expect(panel.getAttribute('data-solver-source')).toBe('transport')
    })
  })

  it('Track 3: ExportHistoryModal prefers transport.exportAssemblyCad for STEP/DXF/SVG/PDF', async () => {
    const user = userEvent.setup()
    const exportAssemblyCad = vi.fn().mockResolvedValue({
      ok: true,
      fileName: 'real-assembly.step',
      format: 'step',
      savedPath: '/tmp/real-assembly.step',
      byteLength: 4096,
    })
    const onExportComplete = vi.fn()
    const baseTransport = createElectronTransport({ feature3dAssemblyM1: true })
    const transport = Object.assign({}, baseTransport, { exportAssemblyCad })

    render(
      <ExportHistoryModal
        open={true}
        onClose={vi.fn()}
        reportExport={{
          transport,
          projectId: 'proj-cad-export',
          projectName: '真实导出测试',
          baseRevision: 'v1',
          draftRevision: 'draft-1',
          simulationResult: {
            loopId: 'loop-1',
            title: '间隙',
            nominalMm: 0.5,
            meanMm: 0.5,
            sigmaMm: 0.05,
            threeSigmaLowMm: 0.35,
            threeSigmaHighMm: 0.65,
            lslMm: 0.1,
            uslMm: 0.9,
            cp: 2.0,
            cpk: 2.0,
            ppm: 0,
            status: 'pass',
            sampleCount: 1000,
            histogram: [],
            pareto: [],
            computeMs: 1.2,
            source: 'transport',
          },
          onExportComplete,
        }}
      />,
    )

    await user.click(screen.getByTestId('export-action-dropdown-btn'))
    await user.click(screen.getByTestId('topbar-export-cad-step'))

    await waitFor(() => {
      expect(exportAssemblyCad).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: 'proj-cad-export',
          format: 'step',
        }),
      )
    })
    expect(onExportComplete).toHaveBeenCalledWith(
      expect.stringContaining('real-assembly.step'),
    )
  })

  it('Track 4: CLI project-updated event triggers both evaluateAssemblyGeometry and runAssemblySolver', async () => {
    let cliListener: ((event: CliChatEvent) => void) | null = null
    const evaluateAssemblyGeometry = vi.fn().mockResolvedValue({
      ok: true,
      assembly: createMinimalAssembly(),
      partMeshes: createDefaultM1bAssemblyFixture().partMeshes.slice(0, 1),
      drawing: null,
    })
    const runAssemblySolver = vi.fn().mockResolvedValue({
      ok: true,
      se3: {
        meanMm: 0.38,
        sigmaMm: 0.025,
        threeSigmaIntervalMm: [0.305, 0.455],
        cp: 2.1,
        cpk: 1.9,
        ppm: 1,
      },
    })

    const baseTransport = createElectronTransport({ feature3dAssemblyM1: true })
    const transport = Object.assign({}, baseTransport, {
      evaluateAssemblyGeometry,
      runAssemblySolver,
      onCliChatEvent: (listener: (event: CliChatEvent) => void) => {
        cliListener = listener
        return () => {
          cliListener = null
        }
      },
    })

    render(
      <ProjectAgentM1Workbench
        transport={transport}
        feature3dAssemblyM1={true}
        initialShowOnboarding={false}
        initialHasActiveProject={true}
        initialProjectId="proj-cli-live"
        initialProjectPath="/tmp/proj-cli-live.cunlian"
      />,
    )

    await waitFor(() => {
      expect(cliListener).not.toBeNull()
    })

    const evalCallsBefore = evaluateAssemblyGeometry.mock.calls.length
    const solverCallsBefore = runAssemblySolver.mock.calls.length

    cliListener!({
      type: 'project-updated',
      turnId: 'turn-1',
      engineId: 'claude-code',
    })

    await waitFor(() => {
      expect(evaluateAssemblyGeometry.mock.calls.length).toBeGreaterThan(evalCallsBefore)
      expect(runAssemblySolver.mock.calls.length).toBeGreaterThan(solverCallsBefore)
    })
  })

  it('ISSUE-04: applyAssemblySolverResult extracts multivariate.measurements[0] metrics, histogram, and pareto', () => {
    const applied = applyAssemblySolverResult(null, {
      ok: true,
      multivariate: {
        status: 'ok',
        samples: 2000,
        measurements: [
          {
            measurementId: 'meas-stack-height',
            kind: 'gap',
            unit: 'mm',
            nominal: 13.0,
            mean: 13.002,
            sigma: 0.025,
            threeSigma: { min: 12.927, max: 13.077 },
            cp: 1.8,
            cpk: 1.72,
            ppm: 4,
            histogram: { min: 12.9, max: 13.1, width: 0.05, counts: [120, 880, 860, 140] },
            contributions: [
              { parameterId: 'tol:f1:tz', partId: 'part-1', featureId: 'f1', variance: 0.0004, fraction: 0.64 },
              { parameterId: 'tol:f2:tz', partId: 'part-2', featureId: 'f2', variance: 0.000225, fraction: 0.36 },
            ],
          },
        ],
      },
    })

    const sim = applied.simulationResult
    expect(sim.loopId).toBe('meas-stack-height')
    expect(sim.meanMm).toBeCloseTo(13.002, 4)
    expect(sim.sigmaMm).toBeCloseTo(0.025, 4)
    expect(sim.threeSigmaLowMm).toBeCloseTo(12.927, 4)
    expect(sim.threeSigmaHighMm).toBeCloseTo(13.077, 4)
    expect(sim.cp).toBeCloseTo(1.8, 4)
    expect(sim.cpk).toBeCloseTo(1.72, 4)
    expect(sim.ppm).toBe(4)
    expect(sim.sampleCount).toBe(2000)
    expect(sim.histogram).toHaveLength(4)
    expect(sim.histogram[1]?.ratio).toBe(1)
    expect(sim.pareto).toHaveLength(2)
    expect(sim.pareto[0]?.contributorId).toBe('tol:f1:tz')
    expect(sim.pareto[0]?.varianceSharePercent).toBe(64)
  })
})
