// @vitest-environment node
/**
 * Track 4 — ZERO-MOCK real OCCT WASM + Solver + MCP + CAD Export E2E test.
 *
 * Strictly exercises real modules end-to-end with zero mocks of OCCT WASM,
 * geometryManager, solverScheduler, mateDrafts, orthographic, or MCP stage_change.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadKernel } from '../main/geometry-prototype/plate.mjs'
// @ts-expect-error -- untyped ESM primitive builder
import { buildPrimitive } from '../../src/core/geometry/primitives.mjs'
import type { AssemblyModelV1, PersistentFeature } from '../../src/project-file/assembly3d'
import type { GdtStackupMetrics } from '../../src/transport/types'
import {
  IPC_CHANNELS,
  type EvaluateAssemblyGeometryResult,
  type ExportAssemblyCadResult,
  type ImportStepToProjectResult,
  type RunAssemblySolverResult,
  type StageAssemblyPatchResult,
  type SuggestAssemblyMatesResult,
} from '../shared/contracts'
import type { M2DrawingVector } from '../shared/project-agent/m2-preview'
import {
  installAssemblyRuntimeChannels,
  type AssemblyRuntimeService,
} from '../main/project-agent/assemblyRuntimeChannels'
import { runStageChange } from '../../mcp/tools/stage-draft'
import { createHarness, type Harness } from './helpers/a04'

interface OcctHandle {
  delete?: () => void
}

interface OcctKernelLike {
  gp_Trsf: new () => OcctHandle & {
    SetValues: (
      a11: number, a12: number, a13: number, a14: number,
      a21: number, a22: number, a23: number, a24: number,
      a31: number, a32: number, a33: number, a34: number,
    ) => void
  }
  BRepBuilderAPI_Transform: new (
    shape: OcctHandle,
    trsf: OcctHandle,
    copy: boolean,
    copyMesh: boolean,
  ) => OcctHandle & { Shape: () => OcctHandle }
  TopoDS_Builder: new () => OcctHandle & {
    MakeCompound: (compound: OcctHandle) => void
    Add: (compound: OcctHandle, shape: OcctHandle) => void
  }
  TopoDS_Compound: new () => OcctHandle
  STEPControl_Writer: new () => OcctHandle & {
    Transfer: (shape: OcctHandle, mode: unknown, compgraph: boolean, progress: OcctHandle) => unknown
    Write: (fileName: string) => unknown
  }
  Message_ProgressRange: new () => OcctHandle
  IFSelect_ReturnStatus: { IFSelect_RetDone: unknown }
  STEPControl_StepModelType: { STEPControl_AsIs: unknown }
  FS: {
    readFile: (fileName: string) => Uint8Array
    readdir: (dir: string) => string[]
    unlink: (fileName: string) => void
  }
}

interface RuntimePartMesh {
  positions: Float32Array | number[]
  normals: Float32Array | number[]
  indices: Uint32Array | number[]
}

interface RuntimeMateDraft {
  mate: AssemblyModelV1['mates'][number]
}

interface RuntimeSe3Solution {
  status: string
  parts: readonly { partId: string; nominalTransform: unknown }[]
}

interface RuntimeMultivariateResult {
  status: string
}

interface RuntimeGdtResult {
  baseline: GdtStackupMetrics
}

const q = (mm: number) => Math.round(mm * 10_000)
const pose = (x = 0, y = 0, z = 0): AssemblyModelV1['parts'][number]['nominalTransform'] => [
  [1, 0, 0, x],
  [0, 1, 0, y],
  [0, 0, 1, z],
  [0, 0, 0, 1],
]

/**
 * Generates a real 2-part multi-solid STEP file on disk using real OCCT WASM:
 * - Part 1: hollow cylinder spacer (length 5 mm, ID 6 mm, OD 20 mm), z in [0, 5]
 * - Part 2: hollow cylinder spacer (length 8 mm, ID 6 mm, OD 16 mm), z in [5, 13]
 *
 * Positioned so Part 1 top plane and Part 2 bottom plane are coplanar at z = 5,
 * and both bores share a coaxial Z axis (radius 3 mm) for real mate discovery.
 */
async function generateRealTwoPartStepFile(targetPath: string): Promise<Uint8Array> {
  const oc = (await loadKernel({ print: () => {} })) as unknown as OcctKernelLike
  const cleanup: OcctHandle[] = []
  const track = <T extends OcctHandle>(handle: T): T => {
    cleanup.push(handle)
    return handle
  }

  const outVfs = `/e2e-two-part-${Date.now()}.step`
  try {
    const part1Spec = {
      kind: 'parametric-primitive' as const,
      id: 'spacer-lower',
      displayName: '下垫圈',
      color: '#5b8def',
      baseKind: 'cylinder-spacer' as const,
      sizeQ: { lengthQ: q(5), innerDiameterQ: q(6), outerDiameterQ: q(20) },
      modifiers: [],
      nominalTransform: pose(0, 0, 0),
    }
    const part2Spec = {
      kind: 'parametric-primitive' as const,
      id: 'spacer-upper',
      displayName: '上垫圈',
      color: '#7aa6c2',
      baseKind: 'cylinder-spacer' as const,
      sizeQ: { lengthQ: q(8), innerDiameterQ: q(6), outerDiameterQ: q(16) },
      modifiers: [],
      nominalTransform: pose(0, 0, 5),
    }

    const solid1 = track(buildPrimitive(oc, part1Spec, []) as OcctHandle)
    const rawSolid2 = track(buildPrimitive(oc, part2Spec, []) as OcctHandle)

    const trsf = track(new oc.gp_Trsf())
    trsf.SetValues(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 5)
    const transformed = track(new oc.BRepBuilderAPI_Transform(rawSolid2, trsf, true, false))
    const solid2 = track(transformed.Shape())

    const builder = track(new oc.TopoDS_Builder())
    const compound = track(new oc.TopoDS_Compound())
    builder.MakeCompound(compound)
    builder.Add(compound, solid1)
    builder.Add(compound, solid2)

    const writer = track(new oc.STEPControl_Writer())
    const progress = track(new oc.Message_ProgressRange())
    const done = oc.IFSelect_ReturnStatus.IFSelect_RetDone
    const asIs = oc.STEPControl_StepModelType.STEPControl_AsIs

    expect(writer.Transfer(compound, asIs, true, progress)).toBe(done)
    expect(writer.Write(outVfs)).toBe(done)

    const bytes = Uint8Array.from(oc.FS.readFile(outVfs))
    await writeFile(targetPath, bytes)
    return bytes
  } finally {
    try {
      if (oc.FS.readdir('/').includes(outVfs.slice(1))) oc.FS.unlink(outVfs)
    } catch {
      // ignore VFS cleanup error
    }
    for (let i = cleanup.length - 1; i >= 0; i -= 1) {
      try {
        cleanup[i]?.delete?.()
      } catch {
        // ignore handle cleanup error
      }
    }
  }
}

function findPlanarFace(
  features: readonly PersistentFeature[],
  partId: string,
  zPredicate: (zMm: number) => boolean,
): PersistentFeature {
  const match = features.find(
    (f) =>
      f.partId === partId &&
      f.kind === 'face' &&
      f.surface === 'plane' &&
      zPredicate(f.originQ[2] / 10_000),
  )
  if (!match) {
    throw new Error(`No matching planar face found for part ${partId}`)
  }
  return match
}

describe('Zero-Mock Real OCCT + Solver + MCP + CAD Export End-to-End', () => {
  let harness: Harness | undefined
  let runtime: AssemblyRuntimeService | undefined
  let tempDir: string | undefined

  afterEach(async () => {
    if (runtime) {
      await runtime.dispose()
      runtime = undefined
    }
    if (harness) {
      await harness.dispose()
      harness = undefined
    }
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true })
      tempDir = undefined
    }
  })

  it(
    'executes Redlines 1-4: real STEP import -> HLR -> mates + GD&T solver -> MCP disk stage_change -> STEP/DXF/SVG export',
    async () => {
      tempDir = await mkdtemp(path.join(tmpdir(), 'cunlian-real-e2e-'))
      const stepPath = path.join(tempDir, 'two-part-assembly.step')
      const stepBytes = await generateRealTwoPartStepFile(stepPath)
      expect(stepBytes.byteLength).toBeGreaterThan(2000)

      // Open a real .cunlian project on disk via real ProjectService + SessionController
      harness = await createHarness({ choices: ['discard'] })
      const opened = await harness.openSample()
      const projectPath = opened.path
      expect(projectPath).toBeTruthy()
      if (!projectPath) throw new Error('Expected opened project path')

      runtime = installAssemblyRuntimeChannels(harness.ipc as never, {
        guard: harness.guard,
        controller: harness.controller,
        projectService: harness.projectService,
      })

      // -----------------------------------------------------------------------
      // REDLINE 1: Real multi-part STEP -> real OCCT partMeshes + HLR 2D lines
      // -----------------------------------------------------------------------
      const imported = (await harness.ipc.invoke(IPC_CHANNELS.importStepToProject, {
        stepPath,
      })) as unknown as ImportStepToProjectResult
      if (!imported.ok) throw new Error(`importStepToProject failed: ${imported.code} ${imported.message}`)
      expect(imported.ok).toBe(true)

      const importedAssembly = imported.assembly as AssemblyModelV1
      const importedMeshes = imported.partMeshes as readonly RuntimePartMesh[]
      const importedDrawing = imported.drawing as (M2DrawingVector & { algorithm?: string }) | null

      expect(importedAssembly.parts).toHaveLength(2)
      expect(importedMeshes).toHaveLength(2)

      let totalVertices = 0
      let totalTriangles = 0
      for (const mesh of importedMeshes) {
        expect(mesh.positions.length).toBeGreaterThan(0)
        expect(mesh.positions.length % 3).toBe(0)
        expect(mesh.normals.length).toBe(mesh.positions.length)
        expect(mesh.indices.length).toBeGreaterThan(0)
        expect(mesh.indices.length % 3).toBe(0)
        totalVertices += mesh.positions.length / 3
        totalTriangles += mesh.indices.length / 3
      }
      expect(totalVertices).toBeGreaterThan(0)
      expect(totalTriangles).toBeGreaterThan(0)

      expect(importedDrawing).not.toBeNull()
      expect(importedDrawing?.algorithm).toBe('OCCT HLRBRep_Algo')
      const hlrViews = importedDrawing?.views ?? []
      expect(hlrViews.length).toBeGreaterThanOrEqual(3)
      const totalHlrVisibleLines = hlrViews.reduce((sum, view) => sum + view.lines.length, 0)
      const totalHlrHiddenLines = hlrViews.reduce((sum, view) => sum + view.hiddenLines.length, 0)
      const totalHlrEdges = totalHlrVisibleLines + totalHlrHiddenLines
      expect(totalHlrEdges).toBeGreaterThan(0)

      // -----------------------------------------------------------------------
      // REDLINE 2: Real topology mates -> apply mates + GD&T -> real SE(3) & MC solver
      // -----------------------------------------------------------------------
      const suggested = (await harness.ipc.invoke(IPC_CHANNELS.suggestAssemblyMates, {
        projectPath,
      })) as unknown as SuggestAssemblyMatesResult
      if (!suggested.ok) throw new Error(`suggestAssemblyMates failed: ${suggested.code} ${suggested.message}`)
      expect(suggested.ok).toBe(true)
      const suggestedDrafts = suggested.drafts as readonly RuntimeMateDraft[]
      expect(suggestedDrafts.length).toBeGreaterThan(0)

      const part1Id = importedAssembly.parts[0]!.id
      const part2Id = importedAssembly.parts[1]!.id
      const datumAFace = findPlanarFace(importedAssembly.features, part1Id, (z) => Math.abs(z - 0) < 0.1)
      const targetTopFace = findPlanarFace(importedAssembly.features, part2Id, (z) => Math.abs(z - 13) < 0.1)

      // Apply discovered mate candidates + datum + GD&T + gap measurement to the real assembly
      const appliedMates = suggestedDrafts.slice(0, 2).map((draft) => draft.mate)
      const assemblyWithMatesAndGdt: AssemblyModelV1 = {
        ...importedAssembly,
        mates: appliedMates,
        datums: [
          { id: 'A', label: 'A', featureId: datumAFace.id },
        ],
        gdt: [
          {
            id: 'gdt-par-top',
            featureId: targetTopFace.id,
            kind: 'parallelism',
            toleranceQ: q(0.1),
            datumIds: ['A'],
          },
        ],
        measurements: [
          {
            id: 'meas-stack-height',
            kind: 'gap',
            featureIds: [datumAFace.id, targetTopFace.id],
          },
        ],
      }

      // Persist the mated + GD&T assembly via stageAssemblyPatch IPC (ISSUE-03)
      const patched = (await harness.ipc.invoke(IPC_CHANNELS.stageAssemblyPatch, {
        mates: appliedMates,
        datums: assemblyWithMatesAndGdt.datums,
        gdt: assemblyWithMatesAndGdt.gdt,
        measurements: assemblyWithMatesAndGdt.measurements,
      })) as unknown as StageAssemblyPatchResult
      if (!patched.ok) throw new Error(`stageAssemblyPatch failed: ${patched.code} ${patched.message}`)
      expect(patched.ok).toBe(true)
      expect(patched.saved).toBe(true)

      // Verify ISSUE-01: 1D stageFromDto cannot clobber assembly3d or stepAttachments
      const session = harness.controller.sessionFor(1)
      expect(session).not.toBeNull()
      if (!session) throw new Error('Expected active session')
      const dtoWithout3d = {
        ...session.snapshot,
        project: {
          ...session.snapshot.project,
          name: 'Renamed 1D Draft',
          assembly3d: undefined,
          stepAttachments: undefined,
        },
      }
      const dtoOnly = { ...dtoWithout3d }
      delete (dtoOnly as Record<string, unknown>).attachments
      const staged1d = await harness.projectService.stageFromDto(
        session.sessionId,
        session.acceptedSeq + 1,
        dtoOnly,
      )
      expect(staged1d.ok).toBe(true)
      expect(session.snapshot.project.assembly3d?.mates).toHaveLength(appliedMates.length)
      expect(session.snapshot.project.stepAttachments?.length).toBeGreaterThan(0)
      const savedAfter1d = await harness.projectService.save(session.sessionId, {
        editSeq: session.acceptedSeq,
        expectedFingerprint: session.fingerprint,
      })
      expect(savedAfter1d.ok).toBe(true)

      const solvedBefore = (await harness.ipc.invoke(IPC_CHANNELS.runAssemblySolver, {
        projectPath,
        samples: 1000,
        seed: 42,
      })) as unknown as RunAssemblySolverResult
      if (!solvedBefore.ok) throw new Error(`runAssemblySolver failed: ${solvedBefore.code} ${solvedBefore.message}`)
      expect(solvedBefore.ok).toBe(true)

      // Verify ISSUE-04: derived parameters + What-If toleranceOverrides succeed without Stale simulation baseline
      const mvBeforeRaw = solvedBefore.multivariate as {
        status: string
        measurements?: Array<{
          sigma: number
          histogram?: { counts: number[] }
          contributions?: Array<{ parameterId: string; fraction: number }>
        }>
      } | null
      expect(mvBeforeRaw?.measurements?.[0]?.histogram?.counts.length).toBeGreaterThan(0)
      expect(mvBeforeRaw?.measurements?.[0]?.contributions?.length).toBeGreaterThan(0)
      const firstParamId = mvBeforeRaw!.measurements![0]!.contributions![0]!.parameterId
      const solvedWhatIf = (await harness.ipc.invoke(IPC_CHANNELS.runAssemblySolver, {
        projectPath,
        samples: 1000,
        seed: 42,
        incremental: { toleranceOverrides: { [firstParamId]: 0.25 } },
      })) as unknown as RunAssemblySolverResult
      if (!solvedWhatIf.ok) {
        throw new Error(`What-If runAssemblySolver failed: ${solvedWhatIf.code} ${solvedWhatIf.message}`)
      }
      const mvWhatIf = solvedWhatIf.multivariate as {
        status: string
        measurements?: Array<{ sigma: number }>
      } | null
      expect(mvWhatIf?.status).toBe('ok')
      expect(mvWhatIf?.measurements?.[0]?.sigma).toBeGreaterThan(
        mvBeforeRaw!.measurements![0]!.sigma,
      )

      const se3Before = solvedBefore.se3 as RuntimeSe3Solution | null
      const mvBefore = solvedBefore.multivariate as RuntimeMultivariateResult | null
      const gdtBefore = solvedBefore.gdt as RuntimeGdtResult | null

      expect(se3Before).not.toBeNull()
      expect(se3Before?.parts).toHaveLength(2)
      expect(mvBefore?.status).toBe('ok')
      expect(gdtBefore).not.toBeNull()
      const baselineBefore = gdtBefore!.baseline
      expect(Number.isFinite(baselineBefore.ppm)).toBe(true)
      expect(baselineBefore.ppm).toBeGreaterThanOrEqual(0)
      expect(baselineBefore.threeSigmaIntervalMm).toHaveLength(2)
      expect(
        baselineBefore.threeSigmaIntervalMm[1] - baselineBefore.threeSigmaIntervalMm[0],
      ).toBeGreaterThan(0)
      if (baselineBefore.cpk !== null) {
        expect(Number.isFinite(baselineBefore.cpk)).toBe(true)
      }

      // -----------------------------------------------------------------------
      // REDLINE 3: Real MCP stage_change on .cunlian on disk -> reload & re-solve
      // -----------------------------------------------------------------------
      const mcpStageResult = await runStageChange({
        path: projectPath,
        operation: 'stage_gdt',
        controls: [
          {
            id: 'gdt-par-top',
            featureId: targetTopFace.id,
            kind: 'parallelism',
            toleranceQ: q(0.35),
            datumIds: ['A'],
          },
          {
            id: 'gdt-flat-top',
            featureId: targetTopFace.id,
            kind: 'flatness',
            toleranceQ: q(0.08),
            datumIds: [],
          },
        ],
      })
      expect(mcpStageResult).toMatchObject({
        ok: true,
        tool: 'stage_change',
        draftStaged: true,
        formalVersionCommitted: false,
      })

      const evaluatedAfter = (await harness.ipc.invoke(IPC_CHANNELS.evaluateAssemblyGeometry, {
        projectPath,
      })) as unknown as EvaluateAssemblyGeometryResult
      if (!evaluatedAfter.ok) {
        throw new Error(`evaluateAssemblyGeometry failed: ${evaluatedAfter.code} ${evaluatedAfter.message}`)
      }
      expect(evaluatedAfter.ok).toBe(true)
      const evaluatedAssembly = evaluatedAfter.assembly as AssemblyModelV1 | null
      const evaluatedDrawing = evaluatedAfter.drawing as M2DrawingVector | null
      expect(evaluatedAssembly?.gdt).toHaveLength(2)
      expect(
        evaluatedAssembly?.gdt.find((c) => c.id === 'gdt-par-top')?.toleranceQ,
      ).toBe(q(0.35))
      expect(evaluatedAfter.partMeshes).toHaveLength(2)
      expect(evaluatedDrawing?.views.length).toBeGreaterThanOrEqual(3)

      const solvedAfter = (await harness.ipc.invoke(IPC_CHANNELS.runAssemblySolver, {
        projectPath,
        samples: 1000,
        seed: 42,
      })) as unknown as RunAssemblySolverResult
      if (!solvedAfter.ok) {
        throw new Error(`runAssemblySolver after MCP stage_change failed: ${solvedAfter.code} ${solvedAfter.message}`)
      }
      expect(solvedAfter.ok).toBe(true)
      const se3After = solvedAfter.se3 as RuntimeSe3Solution | null
      const mvAfter = solvedAfter.multivariate as RuntimeMultivariateResult | null
      const gdtAfter = solvedAfter.gdt as RuntimeGdtResult | null
      expect(mvAfter?.status).toBe('ok')
      expect(gdtAfter).not.toBeNull()
      const baselineAfter = gdtAfter!.baseline
      const spanBefore = baselineBefore.threeSigmaIntervalMm[1] - baselineBefore.threeSigmaIntervalMm[0]
      const spanAfter = baselineAfter.threeSigmaIntervalMm[1] - baselineAfter.threeSigmaIntervalMm[0]
      // Updating parallelism to 0.35 mm + adding 0.08 mm flatness changes the solved 3-sigma band
      expect(Math.abs(spanAfter - spanBefore)).toBeGreaterThan(0.01)

      // -----------------------------------------------------------------------
      // REDLINE 4: Real CAD export ('step', 'dxf-2000', 'svg')
      // -----------------------------------------------------------------------
      const dxfExport = (await harness.ipc.invoke(IPC_CHANNELS.exportAssemblyCad, {
        projectPath,
        format: 'dxf-2000',
      })) as unknown as ExportAssemblyCadResult
      if (!dxfExport.ok) throw new Error(`DXF-2000 export failed: ${dxfExport.code} ${dxfExport.message}`)
      expect(dxfExport.ok).toBe(true)
      expect(dxfExport.byteLength).toBeGreaterThan(0)
      expect(dxfExport.content).toContain('SECTION')
      expect(dxfExport.content).toContain('ENTITIES')

      const svgExport = (await harness.ipc.invoke(IPC_CHANNELS.exportAssemblyCad, {
        projectPath,
        format: 'svg',
      })) as unknown as ExportAssemblyCadResult
      if (!svgExport.ok) throw new Error(`SVG export failed: ${svgExport.code} ${svgExport.message}`)
      expect(svgExport.ok).toBe(true)
      expect(svgExport.byteLength).toBeGreaterThan(0)
      expect(svgExport.content).toContain('<svg')

      const stepExport = (await harness.ipc.invoke(IPC_CHANNELS.exportAssemblyCad, {
        projectPath,
        format: 'step',
      })) as unknown as ExportAssemblyCadResult
      if (!stepExport.ok) throw new Error(`STEP export failed: ${stepExport.code} ${stepExport.message}`)
      expect(stepExport.ok).toBe(true)
      expect(stepExport.byteLength).toBeGreaterThan(0)
      expect(stepExport.content).toContain('ISO-10303-21')

      console.info(
        JSON.stringify({
          e2eMetrics: {
            parts: importedMeshes.length,
            totalVertices,
            totalTriangles,
            hlrVisibleLines: totalHlrVisibleLines,
            hlrHiddenLines: totalHlrHiddenLines,
            totalHlrEdges,
            suggestedMateCount: suggestedDrafts.length,
            appliedMateCount: appliedMates.length,
            solverBefore: {
              se3Status: se3Before?.status,
              cpk: baselineBefore.cpk,
              ppm: baselineBefore.ppm,
              pGapLt0: baselineBefore.ppm / 1_000_000,
              threeSigmaIntervalMm: baselineBefore.threeSigmaIntervalMm,
            },
            solverAfterMcp: {
              se3Status: se3After?.status,
              cpk: baselineAfter.cpk,
              ppm: baselineAfter.ppm,
              pGapLt0: baselineAfter.ppm / 1_000_000,
              threeSigmaIntervalMm: baselineAfter.threeSigmaIntervalMm,
            },
            exports: {
              stepBytes: stepExport.byteLength,
              dxf2000Bytes: dxfExport.byteLength,
              svgBytes: svgExport.byteLength,
            },
          },
        }),
      )
    },
    120_000,
  )
})
