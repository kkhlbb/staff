import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { lstat, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import {
  IPC_CHANNELS,
  type AssemblyCadExportFormat,
  type EvaluateAssemblyGeometryRequest,
  type EvaluateAssemblyGeometryResult,
  type ExportAssemblyCadRequest,
  type ExportAssemblyCadResult,
  type ImportStepToProjectRequest,
  type ImportStepToProjectResult,
  type RunAssemblySolverRequest,
  type RunAssemblySolverResult,
  type StageAssemblyPatchRequest,
  type StageAssemblyPatchResult,
  type SuggestAssemblyMatesRequest,
  type SuggestAssemblyMatesResult,
} from '../../shared/contracts'
import type { M2DrawingVector, M2DrawingVectorLine, M2DrawingVectorView } from '../../shared/project-agent/m2-preview'
// @ts-expect-error -- untyped ESM geometry worker manager
import { createGeometryManager } from '../../../src/core/geometry/geometryManager.mjs'
import { createSolverScheduler, type ToleranceParameter } from '../../../src/core/solver/solverScheduler.mjs'
import { recoverCandidates, stepAttachmentHashes, suggestMateDrafts } from '../../../src/core/solver/mateDrafts'
import { decodeProjectFile } from '../../../src/project-file/codec'
import { assemblyModelV1Schema, type AssemblyModelV1, type PersistentFeature } from '../../../src/project-file/assembly3d'
import { PROJECT_FILE_MAX_SOURCE_BYTES, type ProjectFileSnapshot } from '../../../src/project-file/types'
import { toSenderInfo } from '../ipc'
import type { ProjectService, ProjectSession } from '../projectService'
import type { SenderGuard } from '../senderGuard'
import type { SessionController } from '../sessionController'
import { desktopGdtWorkerUrl } from './gdtTools'

const MAX_STEP_BYTES = 50 * 1024 * 1024

interface RawGeometryEdge {
  featureId: string
  curve: 'line' | 'circle' | 'other'
  points: [number, number, number][]
}

interface RawGeometryFaceRange {
  featureId: string
  firstTriangle: number
  triangleCount: number
}

interface RawGeometryPart {
  features: PersistentFeature[]
  faces: { featureId: string; surface: string; areaMm2: number }[]
  volumeMm3: number
  mesh: {
    partId: string
    nominalTransform: AssemblyModelV1['parts'][number]['nominalTransform']
    positions: Float64Array | number[]
    normals: Float64Array | number[]
    indices: Uint32Array | number[]
    faceTriangleRanges: RawGeometryFaceRange[]
    edgeSegments: RawGeometryEdge[]
  }
}

interface RawProjectionView {
  id: 'front' | 'top' | 'left'
  u: string
  v: string
  geometry: {
    kind: 'line' | 'polyline'
    style: 'visible' | 'hidden'
    points: [number, number][]
  }[]
}

interface RawGeometryReport {
  assembly?: AssemblyModelV1
  sha256?: string
  parts: RawGeometryPart[]
  features: PersistentFeature[]
  candidates: {
    coplanar: [string, string][]
    coaxial: [string, string][]
    clearance?: [string, string][]
  }
  projection?: {
    algorithm: string
    views: RawProjectionView[]
  }
  exports?: {
    svg: string
    dxf: string | { text: string; bytes: Uint8Array }
  }
}

interface GeometryManagerLike {
  importStep(
    attachment: { id: string; blobKey: string; fileName: string; bytes: Uint8Array; sha256: string },
    options: {
      jobId: string
      attempt: number
      projectId?: string
      revision?: string
      drawing?: { export?: boolean; dxfVersion?: 'r12' | '2000' }
    },
  ): Promise<{ report: RawGeometryReport }>
  rebuildAssembly(
    model: AssemblyModelV1,
    options: {
      jobId: string
      attempt: number
      projectId?: string
      revision?: string
      attachments?: { id: string; blobKey: string; fileName: string; bytes: Uint8Array; sha256: string }[]
      drawing?: { export?: boolean; dxfVersion?: 'r12' | '2000' }
    },
  ): Promise<{ report: RawGeometryReport }>
  close(): Promise<void>
}

export interface AssemblyRuntimePorts {
  guard: SenderGuard
  controller: Pick<SessionController, 'sessionFor'>
  projectService: Pick<ProjectService, 'stage' | 'save'>
  geometryWorkerUrl?: URL
  solverWorkerUrl?: URL
  isPackaged?: boolean
  pickStepPath?: (windowId: number) => Promise<string | null>
  pickExportPath?: (windowId: number, format: AssemblyCadExportFormat, suggestedName: string) => Promise<string | null>
  renderPdf?: (svg: string, title: string) => Promise<Uint8Array>
}

const importStepRequestSchema = z
  .object({
    stepPath: z.string().min(1).max(4096).optional(),
    projectId: z.string().min(1).max(240).optional(),
  })
  .strict()
  .optional()

const evaluateRequestSchema = z
  .object({
    projectId: z.string().min(1).max(240).optional(),
    projectPath: z.string().min(1).max(4096).nullable().optional(),
  })
  .strict()
  .optional()

const suggestMatesRequestSchema = evaluateRequestSchema

const runSolverRequestSchema = z
  .object({
    projectId: z.string().min(1).max(240).optional(),
    projectPath: z.string().min(1).max(4096).nullable().optional(),
    assembly: z.unknown().optional(),
    samples: z.number().int().min(1).max(50_000).optional(),
    seed: z.number().int().optional(),
    gdtEdits: z.array(z.unknown()).optional(),
    physics: z.unknown().optional(),
    incremental: z.unknown().optional(),
  })
  .strict()

const exportCadRequestSchema = z
  .object({
    projectId: z.string().min(1).max(240).optional(),
    projectPath: z.string().min(1).max(4096).nullable().optional(),
    format: z.enum(['step', 'dxf-r12', 'dxf-2000', 'svg', 'pdf']),
  })
  .strict()

const stageAssemblyPatchRequestSchema = z
  .object({
    projectId: z.string().min(1).max(240).optional(),
    projectPath: z.string().min(1).max(4096).nullable().optional(),
    mates: z.array(z.unknown()).optional(),
    measurements: z.array(z.unknown()).optional(),
    datums: z.array(z.unknown()).optional(),
    gdt: z.array(z.unknown()).optional(),
    physics: z.unknown().optional(),
    micAttachments: z.array(z.unknown()).optional(),
  })
  .strict()

const DEFAULT_BILATERAL_TOL_MM = 0.05

function dominantAxisDof(feature: PersistentFeature): 'tx' | 'ty' | 'tz' {
  if (feature.kind === 'face') {
    const [nx, ny, nz] = feature.normal
    const ax = Math.abs(nx)
    const ay = Math.abs(ny)
    const az = Math.abs(nz)
    if (ax >= ay && ax >= az) return 'tx'
    if (ay >= az) return 'ty'
    return 'tz'
  }
  if (feature.kind === 'cylindrical-hole-axis' || feature.kind === 'cone') {
    const [dx, dy, dz] = feature.axis
    const ax = Math.abs(dx)
    const ay = Math.abs(dy)
    const az = Math.abs(dz)
    // Perturb transverse to cylinder/cone axis so coaxiality / center-distance responds
    if (ax >= ay && ax >= az) return 'ty'
    return 'tx'
  }
  return 'tz'
}

function deriveToleranceParameters(
  assembly: AssemblyModelV1,
  toleranceOverrides?: Readonly<Record<string, number>>,
): ToleranceParameter[] {
  const featureById = new Map(assembly.features.map((f) => [f.id, f]))
  const gdtByFeatureId = new Map<string, number>()
  for (const control of assembly.gdt) {
    if (control.toleranceQ > 0 && !gdtByFeatureId.has(control.featureId)) {
      gdtByFeatureId.set(control.featureId, control.toleranceQ / 10_000 / 2)
    }
  }
  const datumTolByFeatureId = new Map<string, number>()
  for (const datum of assembly.datums) {
    if (datum.sizeToleranceQ && !datumTolByFeatureId.has(datum.featureId)) {
      const halfMm = (datum.sizeToleranceQ.upperQ - datum.sizeToleranceQ.lowerQ) / 2 / 10_000
      if (halfMm > 0) datumTolByFeatureId.set(datum.featureId, halfMm)
    }
  }

  const candidateFeatureIds: string[] = []
  const seen = new Set<string>()
  const pushFeature = (fid: string) => {
    if (seen.has(fid) || !featureById.has(fid)) return
    seen.add(fid)
    candidateFeatureIds.push(fid)
  }

  for (const m of assembly.measurements) {
    pushFeature(m.featureIds[0])
    pushFeature(m.featureIds[1])
  }
  for (const mate of assembly.mates) {
    if (mate.kind === '3-2-1') {
      for (const [f0, f1] of mate.contactPairs) {
        pushFeature(f0)
        pushFeature(f1)
      }
    } else {
      pushFeature(mate.featureIds[0])
      pushFeature(mate.featureIds[1])
    }
  }
  for (const g of assembly.gdt) {
    pushFeature(g.featureId)
  }
  for (const d of assembly.datums) {
    pushFeature(d.featureId)
  }

  const parameters: ToleranceParameter[] = []
  for (const featureId of candidateFeatureIds) {
    if (parameters.length >= 128) break
    const feature = featureById.get(featureId)
    if (!feature) continue
    const dof = dominantAxisDof(feature)
    const id = `tol:${feature.id}:${dof}`

    let tolMm =
      gdtByFeatureId.get(feature.id) ??
      datumTolByFeatureId.get(feature.id) ??
      DEFAULT_BILATERAL_TOL_MM

    if (toleranceOverrides) {
      const overrideVal =
        toleranceOverrides[id] ??
        toleranceOverrides[feature.id] ??
        toleranceOverrides[feature.partId]
      if (typeof overrideVal === 'number' && Number.isFinite(overrideVal) && overrideVal > 0) {
        tolMm = overrideVal
      }
    }

    const halfQ = Math.max(1, Math.round(tolMm * 10_000))
    const sigmaQ = Math.max(1, Math.round(halfQ / 3))
    parameters.push({
      id,
      partId: feature.partId,
      featureId: feature.id,
      dof,
      sigmaQ,
      lowerQ: -halfQ,
      upperQ: halfQ,
    })
  }
  return parameters
}

function isNativeIncremental(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  const rec = value as Record<string, unknown>
  return (
    typeof rec.baselineRevision === 'string' &&
    rec.baselineRevision.length > 0 &&
    (rec.parameter !== undefined ||
      (Array.isArray(rec.edits) && rec.edits.length > 0) ||
      rec.physics !== undefined)
  )
}

function extractWhatIfFromIncremental(value: unknown): {
  toleranceOverrides?: Record<string, number>
  physicsWhatIf?: Record<string, unknown>
} {
  if (!value || typeof value !== 'object') return {}
  const rec = value as Record<string, unknown>
  const result: {
    toleranceOverrides?: Record<string, number>
    physicsWhatIf?: Record<string, unknown>
  } = {}
  if (rec.toleranceOverrides && typeof rec.toleranceOverrides === 'object') {
    const cleaned: Record<string, number> = {}
    for (const [k, v] of Object.entries(rec.toleranceOverrides as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
        cleaned[k] = v
      }
    }
    if (Object.keys(cleaned).length > 0) result.toleranceOverrides = cleaned
  }
  if (rec.physicsWhatIf && typeof rec.physicsWhatIf === 'object') {
    result.physicsWhatIf = rec.physicsWhatIf as Record<string, unknown>
  }
  return result
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

function defaultGeometryWorkerUrl(): URL | undefined {
  if (!process.versions.electron || typeof __dirname !== 'string') return undefined
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  const directory =
    resourcesPath && __dirname.includes('app.asar')
      ? path.join(resourcesPath, 'app.asar.unpacked', '.vite', 'build')
      : __dirname
  const worker = path.join(directory, 'm2-worker', 'm2-geometry-worker.mjs')
  return existsSync(worker) ? pathToFileURL(worker) : undefined
}

function featureLabel(feature: PersistentFeature | undefined, surface?: string): string {
  if (!feature) return surface === 'plane' ? '平面' : '表面'
  if (feature.kind === 'cylindrical-hole-axis') return '圆柱面'
  if (feature.kind === 'cone') return '圆锥面'
  if (feature.kind === 'face') return feature.surface === 'plane' ? '平面' : '曲面'
  if (feature.kind === 'edge') return feature.curve === 'circle' ? '圆边' : '边线'
  return '特征'
}

function computeBounds(positions: ArrayLike<number>): {
  min: [number, number, number]
  max: [number, number, number]
  centroid: [number, number, number]
} {
  if (positions.length < 3) {
    return { min: [0, 0, 0], max: [0, 0, 0], centroid: [0, 0, 0] }
  }
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]
    const y = positions[i + 1]
    const z = positions[i + 2]
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (z < minZ) minZ = z
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
    if (z > maxZ) maxZ = z
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    centroid: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
  }
}

function convertPartMeshes(assembly: AssemblyModelV1, rawParts: readonly RawGeometryPart[]) {
  const partById = new Map(assembly.parts.map((part) => [part.id, part]))
  return rawParts.map((rawPart) => {
    const partMeta = partById.get(rawPart.mesh.partId)
    const displayName = partMeta?.displayName ?? rawPart.mesh.partId
    const color = partMeta?.color ?? '#8094a6'
    const featureById = new Map(rawPart.features.map((feature) => [feature.id, feature]))
    const faceSurfaceById = new Map(rawPart.faces.map((face) => [face.featureId, face.surface]))

    const positions = new Float32Array(rawPart.mesh.positions)
    const normals = new Float32Array(rawPart.mesh.normals)
    const indices = new Uint32Array(rawPart.mesh.indices)
    const { min, max, centroid } = computeBounds(positions)

    const faceTriangleRanges = rawPart.mesh.faceTriangleRanges.map((range) => {
      const feature = featureById.get(range.featureId)
      const label = featureLabel(feature, faceSurfaceById.get(range.featureId))
      const geometryKind =
        feature?.kind === 'cylindrical-hole-axis' ? ('cylindrical-hole-axis' as const) : ('face' as const)
      return {
        startTriangle: range.firstTriangle,
        endTriangle: range.firstTriangle + range.triangleCount,
        objectId: range.featureId,
        partId: rawPart.mesh.partId,
        featureRef: `${rawPart.mesh.partId}/${range.featureId}`,
        role: label,
        label,
        partName: displayName,
        geometryKind,
      }
    })

    const edgeSegments = rawPart.mesh.edgeSegments.map((edge) => {
      const flatPoints: number[] = []
      for (let i = 0; i + 1 < edge.points.length; i += 1) {
        const a = edge.points[i]
        const b = edge.points[i + 1]
        flatPoints.push(a[0], a[1], a[2], b[0], b[1], b[2])
      }
      return {
        featureId: edge.featureId,
        partId: rawPart.mesh.partId,
        label: edge.curve === 'circle' ? '圆边' : '边线',
        kind: 'edge' as const,
        points: flatPoints,
      }
    })

    return {
      partId: rawPart.mesh.partId,
      displayName,
      color,
      ...(partMeta && 'groupId' in partMeta && partMeta.groupId ? { groupId: partMeta.groupId } : {}),
      positions,
      normals,
      indices,
      faceTriangleRanges,
      edgeSegments,
      nominalTransform: rawPart.mesh.nominalTransform,
      bounds: { min, max },
      centroid,
    }
  })
}

const VIEW_TITLE_MAP = {
  front: '主视图',
  top: '俯视图',
  side: '左视图',
} as const

function convertProjectionToDrawing(
  projection: RawGeometryReport['projection'],
  revision: string,
): (M2DrawingVector & { readonly algorithm: string }) | null {
  if (!projection || !Array.isArray(projection.views) || projection.views.length === 0) {
    return null
  }
  const views: M2DrawingVectorView[] = projection.views.map((view) => {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const item of view.geometry) {
      for (const [x, y] of item.points) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
    const hasExtent = Number.isFinite(minX) && Number.isFinite(minY)
    const offsetX = hasExtent ? minX : 0
    const offsetY = hasExtent ? minY : 0
    const width = hasExtent ? Math.max(1, maxX - minX) : 100
    const height = hasExtent ? Math.max(1, maxY - minY) : 100

    const lines: M2DrawingVectorLine[] = []
    const hiddenLines: M2DrawingVectorLine[] = []
    for (const item of view.geometry) {
      const target = item.style === 'hidden' ? hiddenLines : lines
      for (let i = 0; i + 1 < item.points.length; i += 1) {
        const [x1, y1] = item.points[i]
        const [x2, y2] = item.points[i + 1]
        target.push({
          x1: x1 - offsetX,
          y1: y1 - offsetY,
          x2: x2 - offsetX,
          y2: y2 - offsetY,
        })
      }
    }

    const mappedId: 'front' | 'top' | 'side' = view.id === 'left' ? 'side' : view.id
    return {
      id: mappedId,
      title: VIEW_TITLE_MAP[mappedId],
      size: [width, height],
      u: view.u,
      v: view.v,
      lines,
      circles: [],
      hiddenLines,
    }
  })

  return {
    unit: 'mm',
    revision,
    algorithm: projection.algorithm,
    views,
  }
}

function collectStepAttachments(snapshot: ProjectFileSnapshot) {
  const bytesByBlobKey = new Map(snapshot.attachments.map((item) => [item.blobKey, item.bytes]))
  const shaByBlobKey = new Map(snapshot.blobs.map((item) => [item.blobKey, item.sha256]))
  const result: { id: string; blobKey: string; fileName: string; bytes: Uint8Array; sha256: string }[] = []
  for (const stepAtt of snapshot.project.stepAttachments ?? []) {
    const bytes = bytesByBlobKey.get(stepAtt.blobKey)
    if (!bytes) continue
    const sha256 = shaByBlobKey.get(stepAtt.blobKey) ?? createHash('sha256').update(bytes).digest('hex')
    result.push({
      id: stepAtt.id,
      blobKey: stepAtt.blobKey,
      fileName: stepAtt.fileName,
      bytes,
      sha256,
    })
  }
  return result
}

function collectMicPayloads(snapshot: ProjectFileSnapshot): Record<string, unknown> | undefined {
  const micAttachments = snapshot.project.micMatrixAttachments
  if (!micAttachments || micAttachments.length === 0) return undefined
  const bytesByBlobKey = new Map(snapshot.attachments.map((item) => [item.blobKey, item.bytes]))
  const payloads: Record<string, unknown> = {}
  let count = 0
  for (const att of micAttachments) {
    const bytes = bytesByBlobKey.get(att.blobKey)
    if (!bytes) continue
    try {
      payloads[att.id] = JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown
      count += 1
    } catch {
      // Ignore malformed MIC attachment bytes
    }
  }
  return count > 0 ? payloads : undefined
}

function resolveOcctDirectory(isPackaged: boolean): string {
  const candidates: string[] = []
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (isPackaged && resourcesPath) {
    candidates.push(path.join(resourcesPath, 'occt-unified'))
  }
  candidates.push(path.resolve(process.cwd(), 'vendor/occt-unified'))
  if (typeof __dirname === 'string') {
    candidates.push(path.resolve(__dirname, '../../../vendor/occt-unified'))
    candidates.push(path.resolve(__dirname, '../../vendor/occt-unified'))
    candidates.push(path.resolve(__dirname, '../../../../vendor/occt-unified'))
  }
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'cunlian_occt.mjs')) && existsSync(path.join(dir, 'cunlian_occt.wasm'))) {
      return dir
    }
  }
  throw new Error('OCCT unified kernel files not found')
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type OcctInstance = any

async function loadOcctKernelDirect(isPackaged: boolean): Promise<OcctInstance> {
  const dir = resolveOcctDirectory(isPackaged)
  const moduleUrl = pathToFileURL(path.join(dir, 'cunlian_occt.mjs')).href
  const { default: initialize } = (await import(/* @vite-ignore */ moduleUrl)) as {
    default: (opts: { print: () => void; printErr: () => void; wasmBinary: Buffer }) => Promise<OcctInstance>
  }
  return initialize({
    print: () => {},
    printErr: () => {},
    wasmBinary: readFileSync(path.join(dir, 'cunlian_occt.wasm')),
  })
}

function exportAssemblyToStepBytes(
  oc: OcctInstance,
  assembly: AssemblyModelV1,
  stepAttachments: readonly { id: string; bytes: Uint8Array }[],
): Uint8Array {
  const attById = new Map(stepAttachments.map((item) => [item.id, item.bytes]))
  const parsedSolidsByAtt = new Map<string, OcctInstance[]>()
  const cleanupHandles: { delete?: () => void }[] = []
  const track = <T extends { delete?: () => void }>(handle: T): T => {
    cleanupHandles.push(handle)
    return handle
  }

  const readSolids = (attachmentId: string): OcctInstance[] => {
    const cached = parsedSolidsByAtt.get(attachmentId)
    if (cached) return cached
    const bytes = attById.get(attachmentId)
    if (!bytes) throw new Error(`STEP attachment unavailable: ${attachmentId}`)
    const tempPath = `/in_${randomUUID().slice(0, 8)}.step`
    oc.FS.writeFile(tempPath, bytes)
    try {
      const reader = track(new oc.STEPControl_Reader())
      const progress = track(new oc.Message_ProgressRange())
      if (reader.ReadFile(tempPath) !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) {
        throw new Error(`Failed to read STEP attachment: ${attachmentId}`)
      }
      reader.TransferRoots(progress)
      const oneShape = track(reader.OneShape())
      const solids: OcctInstance[] = []
      const explorer = track(
        new oc.TopExp_Explorer(oneShape, oc.TopAbs_ShapeEnum.TopAbs_SOLID, oc.TopAbs_ShapeEnum.TopAbs_SHAPE),
      )
      while (explorer.More()) {
        solids.push(track(explorer.Current().clone()))
        explorer.Next()
      }
      parsedSolidsByAtt.set(attachmentId, solids)
      return solids
    } finally {
      try {
        oc.FS.unlink(tempPath)
      } catch {
        // ignore
      }
    }
  }

  const buildPrimitiveShape = (part: Extract<AssemblyModelV1['parts'][number], { kind: 'parametric-primitive' }>): OcctInstance => {
    const mm = (q: number) => q / 10_000
    if (part.baseKind === 'plate') {
      const origin = track(new oc.gp_Pnt(0, 0, 0))
      const maker = track(new oc.BRepPrimAPI_MakeBox(origin, mm(part.sizeQ.lengthQ), mm(part.sizeQ.widthQ), mm(part.sizeQ.thicknessQ)))
      return track(maker.Solid())
    }
    if (part.baseKind === 'cylinder-spacer') {
      const origin = track(new oc.gp_Pnt(0, 0, 0))
      const dir = track(new oc.gp_Dir(0, 0, 1))
      const axis = track(new oc.gp_Ax2(origin, dir))
      const outer = track(new oc.BRepPrimAPI_MakeCylinder(axis, mm(part.sizeQ.outerDiameterQ) / 2, mm(part.sizeQ.lengthQ)))
      const outerShape = track(outer.Shape())
      const inner = track(new oc.BRepPrimAPI_MakeCylinder(axis, mm(part.sizeQ.innerDiameterQ) / 2, mm(part.sizeQ.lengthQ)))
      const innerShape = track(inner.Shape())
      const progress = track(new oc.Message_ProgressRange())
      const cut = track(new oc.BRepAlgoAPI_Cut(outerShape, innerShape, progress))
      if (!cut.IsDone() || cut.HasErrors()) throw new Error('OCCT cylinder-spacer cut failed')
      return track(cut.Shape())
    }
    if (part.baseKind === 'l-bracket') {
      const origin = track(new oc.gp_Pnt(0, 0, 0))
      const base = track(new oc.BRepPrimAPI_MakeBox(origin, mm(part.sizeQ.lengthQ), mm(part.sizeQ.widthQ), mm(part.sizeQ.thicknessQ)))
      const wall = track(new oc.BRepPrimAPI_MakeBox(origin, mm(part.sizeQ.thicknessQ), mm(part.sizeQ.widthQ), mm(part.sizeQ.heightQ)))
      const progress = track(new oc.Message_ProgressRange())
      const fuse = track(new oc.BRepAlgoAPI_Fuse(track(base.Shape()), track(wall.Shape()), progress))
      if (!fuse.IsDone() || fuse.HasErrors()) throw new Error('OCCT l-bracket fuse failed')
      return track(fuse.Shape())
    }
    // thin-shell
    const origin = track(new oc.gp_Pnt(0, 0, 0))
    const outer = track(new oc.BRepPrimAPI_MakeBox(origin, mm(part.sizeQ.lengthQ), mm(part.sizeQ.widthQ), mm(part.sizeQ.heightQ)))
    const wall = mm(part.sizeQ.wallQ)
    const innerOrigin = track(new oc.gp_Pnt(wall, wall, wall))
    const inner = track(
      new oc.BRepPrimAPI_MakeBox(
        innerOrigin,
        Math.max(0.1, mm(part.sizeQ.lengthQ) - 2 * wall),
        Math.max(0.1, mm(part.sizeQ.widthQ) - 2 * wall),
        Math.max(0.1, mm(part.sizeQ.heightQ)),
      ),
    )
    const progress = track(new oc.Message_ProgressRange())
    const cut = track(new oc.BRepAlgoAPI_Cut(track(outer.Shape()), track(inner.Shape()), progress))
    if (!cut.IsDone() || cut.HasErrors()) throw new Error('OCCT thin-shell cut failed')
    return track(cut.Shape())
  }

  const outPath = `/export_${randomUUID().slice(0, 8)}.step`
  try {
    const builder = track(new oc.TopoDS_Builder())
    const compound = track(new oc.TopoDS_Compound())
    builder.MakeCompound(compound)

    for (const part of assembly.parts) {
      let baseShape: OcctInstance
      if (part.kind === 'imported-step') {
        const solids = readSolids(part.attachmentId)
        const solid = solids[part.solidIndex]
        if (!solid) throw new Error(`STEP solid index unavailable: ${part.solidIndex}`)
        baseShape = solid
      } else {
        baseShape = buildPrimitiveShape(part)
      }
      const trsf = track(new oc.gp_Trsf())
      const m = part.nominalTransform
      trsf.SetValues(
        m[0][0], m[0][1], m[0][2], m[0][3],
        m[1][0], m[1][1], m[1][2], m[1][3],
        m[2][0], m[2][1], m[2][2], m[2][3],
      )
      const transformed = track(new oc.BRepBuilderAPI_Transform(baseShape, trsf, true, false))
      builder.Add(compound, track(transformed.Shape()))
    }

    const writer = track(new oc.STEPControl_Writer())
    const progress = track(new oc.Message_ProgressRange())
    const done = oc.IFSelect_ReturnStatus.IFSelect_RetDone
    if (
      writer.Transfer(compound, oc.STEPControl_StepModelType.STEPControl_AsIs, true, progress) !== done ||
      writer.Write(outPath) !== done
    ) {
      throw new Error('OCCT STEP export failed')
    }
    return Uint8Array.from(oc.FS.readFile(outPath))
  } finally {
    try {
      if (oc.FS.readdir('/').includes(outPath.slice(1))) oc.FS.unlink(outPath)
    } catch {
      // ignore
    }
    for (let i = cleanupHandles.length - 1; i >= 0; i -= 1) {
      try {
        cleanupHandles[i]?.delete?.()
      } catch {
        // ignore
      }
    }
  }
}

export interface AssemblyRuntimeService {
  importStepToProject(windowId: number, req?: ImportStepToProjectRequest): Promise<ImportStepToProjectResult>
  evaluateAssemblyGeometry(windowId: number, req?: EvaluateAssemblyGeometryRequest): Promise<EvaluateAssemblyGeometryResult>
  suggestAssemblyMates(windowId: number, req?: SuggestAssemblyMatesRequest): Promise<SuggestAssemblyMatesResult>
  runAssemblySolver(windowId: number, req: RunAssemblySolverRequest): Promise<RunAssemblySolverResult>
  exportAssemblyCad(windowId: number, req: ExportAssemblyCadRequest): Promise<ExportAssemblyCadResult>
  stageAssemblyPatch(windowId: number, req: StageAssemblyPatchRequest): Promise<StageAssemblyPatchResult>
  dispose(): Promise<void>
}

export function createAssemblyRuntimeService(ports: AssemblyRuntimePorts): AssemblyRuntimeService {
  let geometryManager: GeometryManagerLike | null = null
  let solverScheduler: ReturnType<typeof createSolverScheduler> | null = null
  let occtKernelPromise: Promise<OcctInstance> | null = null

  function getGeometryManager(): GeometryManagerLike {
    if (!geometryManager) {
      const workerUrl = ports.geometryWorkerUrl ?? defaultGeometryWorkerUrl()
      geometryManager = createGeometryManager(workerUrl) as GeometryManagerLike
    }
    return geometryManager
  }

  function getSolverScheduler() {
    if (!solverScheduler) {
      const workerUrl = ports.solverWorkerUrl ?? desktopGdtWorkerUrl()
      solverScheduler = createSolverScheduler(workerUrl)
    }
    return solverScheduler
  }

  function getOcctKernel(): Promise<OcctInstance> {
    if (!occtKernelPromise) {
      occtKernelPromise = loadOcctKernelDirect(ports.isPackaged ?? false)
    }
    return occtKernelPromise
  }

  async function resolveSnapshot(
    windowId: number,
    req?: { projectId?: string; projectPath?: string | null },
  ): Promise<
    | { ok: true; snapshot: ProjectFileSnapshot; session: ProjectSession | null; projectPath: string | null }
    | { ok: false; code: string; message: string }
  > {
    const session = ports.controller.sessionFor(windowId)
    if (req?.projectPath) {
      try {
        const info = await lstat(req.projectPath)
        if (info.isSymbolicLink() || !info.isFile()) {
          return { ok: false, code: 'INVALID_REQUEST', message: '项目路径必须是常规文件' }
        }
        if (info.size > PROJECT_FILE_MAX_SOURCE_BYTES) {
          return { ok: false, code: 'TOO_LARGE', message: '项目文件超过大小上限' }
        }
        const rawBytes = await readFile(req.projectPath)
        const bytes = new Uint8Array(rawBytes)
        const decoded = await decodeProjectFile(bytes)
        if (!decoded.ok) {
          return { ok: false, code: decoded.error.code, message: decoded.error.message }
        }
        if (session && session.path === req.projectPath && session.acceptedSeq === session.savedSeq) {
          session.snapshot = decoded.value.snapshot
          session.fingerprint = createHash('sha256').update(bytes).digest('hex')
        }
        return { ok: true, snapshot: decoded.value.snapshot, session, projectPath: req.projectPath }
      } catch (error) {
        return { ok: false, code: 'READ_FAILED', message: errorMessage(error, '无法读取项目文件') }
      }
    }

    if (session) {
      return { ok: true, snapshot: session.snapshot, session, projectPath: session.path }
    }

    return { ok: false, code: 'NO_PROJECT', message: '当前没有活动项目或项目文件路径' }
  }

  async function importStepToProject(
    windowId: number,
    req?: ImportStepToProjectRequest,
  ): Promise<ImportStepToProjectResult> {
    let stepPath = req?.stepPath
    if (!stepPath) {
      if (!ports.pickStepPath) {
        return { ok: false, code: 'INVALID_REQUEST', message: '未提供 STEP 文件路径' }
      }
      const picked = await ports.pickStepPath(windowId)
      if (!picked) {
        return { ok: false, code: 'CANCELLED', message: '已取消选择 STEP 文件' }
      }
      stepPath = picked
    }

    let bytes: Uint8Array
    try {
      const info = await lstat(stepPath)
      if (info.isSymbolicLink() || !info.isFile()) {
        return { ok: false, code: 'INVALID_REQUEST', message: 'STEP 文件必须是常规文件' }
      }
      if (info.size === 0) {
        return { ok: false, code: 'INVALID_STEP', message: 'STEP 文件为空' }
      }
      if (info.size > MAX_STEP_BYTES) {
        return { ok: false, code: 'TOO_LARGE', message: 'STEP 文件超过 50 MiB 上限' }
      }
      bytes = new Uint8Array(await readFile(stepPath))
    } catch (error) {
      return { ok: false, code: 'READ_FAILED', message: errorMessage(error, '读取 STEP 文件失败') }
    }

    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const fileName = path.basename(stepPath)
    const attachmentId = `step:${sha256.slice(0, 16)}`
    const blobKey = `step-${sha256.slice(0, 24)}`
    const session = ports.controller.sessionFor(windowId)
    const projectId = req?.projectId ?? session?.snapshot.project.id ?? 'step-import'
    const revision = `step-${sha256.slice(0, 12)}`

    try {
      const { report } = await getGeometryManager().importStep(
        { id: attachmentId, blobKey, fileName, bytes, sha256 },
        { jobId: randomUUID(), attempt: 1, projectId, revision, drawing: { export: false } },
      )
      const assembly = report.assembly
      if (!assembly) {
        return { ok: false, code: 'STEP_IMPORT_FAILED', message: 'STEP 导入未生成有效装配模型' }
      }

      const partMeshes = convertPartMeshes(assembly, report.parts)
      const drawing = convertProjectionToDrawing(report.projection, revision)

      let draftRevision = revision
      if (session) {
        const current = session.snapshot
        const existingStepAtts = (current.project.stepAttachments ?? []).filter((item) => item.id !== attachmentId)
        const existingBlobs = current.blobs.filter((item) => item.blobKey !== blobKey)
        const existingAttachments = current.attachments.filter((item) => item.blobKey !== blobKey)
        const nextSnapshot: ProjectFileSnapshot = {
          ...current,
          project: {
            ...current.project,
            updatedAt: new Date().toISOString(),
            stepAttachments: [...existingStepAtts, { id: attachmentId, blobKey, fileName }],
            assembly3d: assembly,
          },
          blobs: [
            ...existingBlobs,
            {
              blobKey,
              projectId: current.project.id,
              sha256,
              byteSize: bytes.byteLength,
            },
          ],
          attachments: [...existingAttachments, { blobKey, bytes }],
        }
        const nextSeq = session.acceptedSeq + 1
        const staged = await ports.projectService.stage(session.sessionId, nextSeq, nextSnapshot)
        if (staged.ok) {
          draftRevision = `draft-${staged.value.acceptedSeq}`
          if (session.path) {
            await ports.projectService.save(session.sessionId, {
              editSeq: staged.value.acceptedSeq,
              expectedFingerprint: session.fingerprint,
            })
          }
        }
      }

      return {
        ok: true,
        assembly,
        partMeshes,
        drawing,
        projectPath: session?.path ?? null,
        draftRevision,
      }
    } catch (error) {
      return { ok: false, code: 'STEP_IMPORT_FAILED', message: errorMessage(error, 'STEP 几何解析失败') }
    }
  }

  async function evaluateAssemblyGeometry(
    windowId: number,
    req?: EvaluateAssemblyGeometryRequest,
  ): Promise<EvaluateAssemblyGeometryResult> {
    const resolved = await resolveSnapshot(windowId, req)
    if (!resolved.ok) return resolved

    const assembly = resolved.snapshot.project.assembly3d
    if (!assembly || assembly.parts.length === 0) {
      return { ok: true, assembly: null, partMeshes: [], drawing: null }
    }

    const stepAttachments = collectStepAttachments(resolved.snapshot)
    const revision = `${resolved.snapshot.project.currentRevisionId}-${Date.now()}`
    try {
      const { report } = await getGeometryManager().rebuildAssembly(assembly, {
        jobId: randomUUID(),
        attempt: 1,
        projectId: resolved.snapshot.project.id,
        revision,
        attachments: stepAttachments,
        drawing: { export: false },
      })
      const updatedAssembly: AssemblyModelV1 = {
        ...assembly,
        features: report.features,
      }
      const partMeshes = convertPartMeshes(updatedAssembly, report.parts)
      const drawing = convertProjectionToDrawing(report.projection, revision)
      return {
        ok: true,
        assembly: updatedAssembly,
        partMeshes,
        drawing,
      }
    } catch (error) {
      return { ok: false, code: 'GEOMETRY_FAILED', message: errorMessage(error, '装配几何求值失败') }
    }
  }

  async function suggestAssemblyMates(
    windowId: number,
    req?: SuggestAssemblyMatesRequest,
  ): Promise<SuggestAssemblyMatesResult> {
    const resolved = await resolveSnapshot(windowId, req)
    if (!resolved.ok) return resolved

    let assembly = resolved.snapshot.project.assembly3d
    if (!assembly || assembly.parts.length === 0) {
      return { ok: true, drafts: [] }
    }

    try {
      if (assembly.features.length === 0) {
        const stepAttachments = collectStepAttachments(resolved.snapshot)
        const { report } = await getGeometryManager().rebuildAssembly(assembly, {
          jobId: randomUUID(),
          attempt: 1,
          projectId: resolved.snapshot.project.id,
          revision: `${resolved.snapshot.project.currentRevisionId}-mates`,
          attachments: stepAttachments,
        })
        assembly = { ...assembly, features: report.features }
      }
      const candidates = recoverCandidates(assembly)
      const result = suggestMateDrafts(
        assembly,
        candidates,
        undefined,
        stepAttachmentHashes(resolved.snapshot),
      )
      return { ok: true, drafts: result.drafts }
    } catch (error) {
      return { ok: false, code: 'MATE_SUGGEST_FAILED', message: errorMessage(error, '装配配合推导失败') }
    }
  }

  async function runAssemblySolver(
    windowId: number,
    req: RunAssemblySolverRequest,
  ): Promise<RunAssemblySolverResult> {
    const nativeIncremental = isNativeIncremental(req.incremental)
    const whatIf = nativeIncremental ? {} : extractWhatIfFromIncremental(req.incremental)

    let snapshot: ProjectFileSnapshot | null = null
    let assembly: AssemblyModelV1 | null = null

    if (req.assembly !== undefined && req.assembly !== null) {
      const parsed = assemblyModelV1Schema.safeParse(req.assembly)
      if (!parsed.success) {
        return {
          ok: false,
          code: 'INVALID_ASSEMBLY',
          message: parsed.error.issues[0]?.message ?? '装配模型结构无效',
        }
      }
      assembly = parsed.data
      const resolved = await resolveSnapshot(windowId, req)
      if (resolved.ok) snapshot = resolved.snapshot
    } else if (!nativeIncremental) {
      const resolved = await resolveSnapshot(windowId, req)
      if (!resolved.ok) return resolved
      snapshot = resolved.snapshot
      assembly = resolved.snapshot.project.assembly3d ?? null
    } else {
      const resolved = await resolveSnapshot(windowId, req)
      if (resolved.ok) snapshot = resolved.snapshot
    }

    const micPayloads = snapshot ? collectMicPayloads(snapshot) : undefined

    if (nativeIncremental) {
      try {
        const inputs = {
          incremental: req.incremental,
          ...(micPayloads ? { micPayloads } : {}),
        }
        const multivariate = await getSolverScheduler().run({
          kind: 'multivariate',
          inputs: inputs as never,
        })
        return {
          ok: true,
          se3: null,
          multivariate,
          gdt: multivariate.status === 'ok' ? (multivariate.gdt ?? null) : null,
          compliant: multivariate.status === 'ok' ? (multivariate.compliant ?? null) : null,
          displacementFields: multivariate.status === 'ok' ? (multivariate.displacementFields ?? []) : [],
        }
      } catch (error) {
        return { ok: false, code: 'SOLVER_FAILED', message: errorMessage(error, '增量公差求解失败') }
      }
    }

    if (!assembly || assembly.parts.length === 0) {
      return { ok: false, code: 'NO_ASSEMBLY', message: '当前项目没有可求解的 3D 装配体' }
    }

    const reqPhysicsPatch =
      req.physics !== undefined && req.physics !== null && typeof req.physics === 'object'
        ? (req.physics as NonNullable<AssemblyModelV1['physics']>)
        : undefined
    const whatIfPhysicsPatch = whatIf.physicsWhatIf as NonNullable<AssemblyModelV1['physics']> | undefined
    const effectiveAssembly: AssemblyModelV1 =
      reqPhysicsPatch || whatIfPhysicsPatch
        ? {
            ...assembly,
            physics: {
              ...assembly.physics,
              ...(reqPhysicsPatch ?? {}),
              ...(whatIfPhysicsPatch ?? {}),
            },
          }
        : assembly

    try {
      const scheduler = getSolverScheduler()
      const se3 = await scheduler.run({
        kind: 'se3',
        inputs: { assembly: effectiveAssembly },
      })

      if (se3.status === 'overconstrained') {
        return {
          ok: true,
          se3,
          multivariate: null,
          gdt: null,
          compliant: null,
          displacementFields: [],
        }
      }

      const samples = req.samples ?? 10_000
      const seed = req.seed ?? 42
      const parameters: ToleranceParameter[] = deriveToleranceParameters(
        effectiveAssembly,
        whatIf.toleranceOverrides,
      )
      const gdtDistribution: 'normal' | undefined =
        samples < 10_000 || effectiveAssembly.gdt.length > 0 ? 'normal' : undefined

      const multivariateInputs: Record<string, unknown> = {
        assembly: effectiveAssembly,
        samples,
        seed,
        parameters,
        ...(gdtDistribution ? { gdtDistribution } : {}),
        ...(req.gdtEdits && req.gdtEdits.length > 0 ? { gdtEdits: req.gdtEdits } : {}),
        ...(micPayloads ? { micPayloads } : {}),
      }

      const multivariate = await scheduler.run({
        kind: 'multivariate',
        inputs: multivariateInputs as never,
      })

      return {
        ok: true,
        se3,
        multivariate,
        gdt: multivariate.status === 'ok' ? (multivariate.gdt ?? null) : null,
        compliant: multivariate.status === 'ok' ? (multivariate.compliant ?? null) : null,
        displacementFields: multivariate.status === 'ok' ? (multivariate.displacementFields ?? []) : [],
      }
    } catch (error) {
      return { ok: false, code: 'SOLVER_FAILED', message: errorMessage(error, '3D 装配公差求解失败') }
    }
  }

  async function stageAssemblyPatch(
    windowId: number,
    req: StageAssemblyPatchRequest,
  ): Promise<StageAssemblyPatchResult> {
    const session = ports.controller.sessionFor(windowId)
    if (!session) {
      return { ok: false, code: 'NO_PROJECT', message: '当前没有活动项目会话' }
    }

    const current = session.snapshot
    const baseAssembly: AssemblyModelV1 = current.project.assembly3d ?? {
      schemaVersion: 1,
      units: 'mm',
      parts: [],
      features: [],
      mates: [],
      datums: [],
      gdt: [],
      measurements: [],
    }

    let nextMicAttachments = [...(current.project.micMatrixAttachments ?? [])]
    let nextBlobs = [...current.blobs]
    let nextAttachments = [...current.attachments]
    let latestMicId: string | undefined

    if (Array.isArray(req.micAttachments) && req.micAttachments.length > 0) {
      for (const rawItem of req.micAttachments) {
        if (!rawItem || typeof rawItem !== 'object') continue
        const rec = rawItem as Record<string, unknown>
        if ('payload' in rec && rec.payload !== undefined) {
          const jsonText = JSON.stringify(rec.payload)
          const bytes = new Uint8Array(Buffer.from(jsonText, 'utf8'))
          const sha256 = createHash('sha256').update(bytes).digest('hex')
          const fileName =
            typeof rec.fileName === 'string' && rec.fileName.trim() ? rec.fileName.trim() : 'mic-matrix.json'
          const id =
            typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `mic:${sha256.slice(0, 16)}`
          const blobKey = `mic-${sha256.slice(0, 24)}`
          nextMicAttachments = [...nextMicAttachments.filter((a) => a.id !== id), { id, blobKey, fileName }]
          nextBlobs = [
            ...nextBlobs.filter((b) => b.blobKey !== blobKey),
            { blobKey, projectId: current.project.id, sha256, byteSize: bytes.byteLength },
          ]
          nextAttachments = [...nextAttachments.filter((a) => a.blobKey !== blobKey), { blobKey, bytes }]
          latestMicId = id
        } else if (
          typeof rec.id === 'string' &&
          typeof rec.blobKey === 'string' &&
          typeof rec.fileName === 'string'
        ) {
          nextMicAttachments = [
            ...nextMicAttachments.filter((a) => a.id !== rec.id),
            { id: rec.id, blobKey: rec.blobKey, fileName: rec.fileName },
          ]
          latestMicId = rec.id
        }
      }
    }

    const mergedPhysics =
      req.physics === null
        ? undefined
        : req.physics !== undefined && typeof req.physics === 'object'
          ? {
              ...(baseAssembly.physics ?? {}),
              ...(req.physics as NonNullable<AssemblyModelV1['physics']>),
              ...(latestMicId && !(req.physics as Record<string, unknown>).micMatrixRef
                ? { micMatrixRef: latestMicId }
                : {}),
            }
          : latestMicId
            ? { ...(baseAssembly.physics ?? {}), enabled: true, micMatrixRef: latestMicId }
            : baseAssembly.physics

    const candidateAssembly: Record<string, unknown> = {
      ...baseAssembly,
      ...(req.mates !== undefined ? { mates: req.mates } : {}),
      ...(req.measurements !== undefined ? { measurements: req.measurements } : {}),
      ...(req.datums !== undefined ? { datums: req.datums } : {}),
      ...(req.gdt !== undefined ? { gdt: req.gdt } : {}),
    }
    if (mergedPhysics !== undefined) {
      candidateAssembly.physics = mergedPhysics
    } else {
      delete candidateAssembly.physics
    }

    const parsed = assemblyModelV1Schema.safeParse(candidateAssembly)
    if (!parsed.success) {
      return {
        ok: false,
        code: 'INVALID_ASSEMBLY',
        message: parsed.error.issues[0]?.message ?? '装配补丁结构无效',
      }
    }

    const nextSnapshot: ProjectFileSnapshot = {
      ...current,
      project: {
        ...current.project,
        updatedAt: new Date().toISOString(),
        assembly3d: parsed.data,
        ...(nextMicAttachments.length > 0 ? { micMatrixAttachments: nextMicAttachments } : {}),
      },
      blobs: nextBlobs,
      attachments: nextAttachments,
    }

    const nextSeq = session.acceptedSeq + 1
    const staged = await ports.projectService.stage(session.sessionId, nextSeq, nextSnapshot)
    if (!staged.ok) {
      return {
        ok: false,
        code: staged.error.code,
        message: staged.error.message,
      }
    }

    let saved = false
    if (session.path) {
      const saveResult = await ports.projectService.save(session.sessionId, {
        editSeq: staged.value.acceptedSeq,
        expectedFingerprint: session.fingerprint,
      })
      saved = saveResult.ok
    }

    return {
      ok: true,
      assembly: parsed.data,
      draftRevision: `draft-${staged.value.acceptedSeq}`,
      saved,
    }
  }

  async function exportAssemblyCad(
    windowId: number,
    req: ExportAssemblyCadRequest,
  ): Promise<ExportAssemblyCadResult> {
    const resolved = await resolveSnapshot(windowId, req)
    if (!resolved.ok) return resolved

    const assembly = resolved.snapshot.project.assembly3d
    if (!assembly || assembly.parts.length === 0) {
      return { ok: false, code: 'NO_ASSEMBLY', message: '当前项目没有可导出的 3D 装配体' }
    }

    const baseName =
      resolved.snapshot.project.name
        .replace(/[\\/:*?"<>|]/g, '_')
        .trim() || 'assembly'
    const stepAttachments = collectStepAttachments(resolved.snapshot)

    try {
      let bytes: Uint8Array
      let content: string
      let ext: string

      if (req.format === 'step') {
        const oc = await getOcctKernel()
        bytes = exportAssemblyToStepBytes(oc, assembly, stepAttachments)
        content = Buffer.from(bytes).toString('utf8')
        ext = 'step'
      } else {
        const dxfVersion = req.format === 'dxf-2000' ? '2000' : 'r12'
        const { report } = await getGeometryManager().rebuildAssembly(assembly, {
          jobId: randomUUID(),
          attempt: 1,
          projectId: resolved.snapshot.project.id,
          revision: `${resolved.snapshot.project.currentRevisionId}-export-${req.format}`,
          attachments: stepAttachments,
          drawing: { export: true, dxfVersion },
        })
        if (!report.exports) {
          return { ok: false, code: 'EXPORT_FAILED', message: '正交投影导出未生成图纸数据' }
        }
        if (req.format === 'svg') {
          content = report.exports.svg
          bytes = Buffer.from(content, 'utf8')
          ext = 'svg'
        } else if (req.format === 'dxf-r12' || req.format === 'dxf-2000') {
          const rawDxf = report.exports.dxf
          if (typeof rawDxf === 'string') {
            content = rawDxf
            bytes = Buffer.from(rawDxf, 'utf8')
          } else {
            content = rawDxf.text
            bytes = rawDxf.bytes
          }
          ext = 'dxf'
        } else {
          // pdf
          if (!ports.renderPdf) {
            return { ok: false, code: 'PDF_UNAVAILABLE', message: '当前运行环境不支持 PDF 打印导出' }
          }
          bytes = await ports.renderPdf(report.exports.svg, baseName)
          content = Buffer.from(bytes).toString('base64')
          ext = 'pdf'
        }
      }

      const defaultFileName = `${baseName}.${ext}`
      let savedPath: string | null = null
      let fileName = defaultFileName

      if (ports.pickExportPath) {
        const picked = await ports.pickExportPath(windowId, req.format, defaultFileName)
        if (!picked) {
          return { ok: false, code: 'CANCELLED', message: '已取消导出' }
        }
        await writeFile(picked, bytes)
        savedPath = picked
        fileName = path.basename(picked)
      }

      return {
        ok: true,
        fileName,
        format: req.format,
        content,
        savedPath,
        byteLength: bytes.byteLength,
      }
    } catch (error) {
      return { ok: false, code: 'EXPORT_FAILED', message: errorMessage(error, 'CAD 导出失败') }
    }
  }

  async function dispose(): Promise<void> {
    const tasks: Promise<unknown>[] = []
    if (geometryManager) {
      const gm = geometryManager
      geometryManager = null
      tasks.push(gm.close().catch(() => {}))
    }
    if (solverScheduler) {
      const ss = solverScheduler
      solverScheduler = null
      tasks.push(ss.close().catch(() => {}))
    }
    await Promise.allSettled(tasks)
  }

  return {
    importStepToProject,
    evaluateAssemblyGeometry,
    suggestAssemblyMates,
    runAssemblySolver,
    exportAssemblyCad,
    stageAssemblyPatch,
    dispose,
  }
}

type RawIpcHandle = {
  handle(channel: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>): void
}

export function installAssemblyRuntimeChannels(
  ipc: RawIpcHandle,
  ports: AssemblyRuntimePorts,
): AssemblyRuntimeService {
  const service = createAssemblyRuntimeService(ports)

  const verify = (event: IpcMainInvokeEvent) => {
    const senderInfo = toSenderInfo(event)
    if (!ports.guard.verify(senderInfo).ok) {
      return null
    }
    return senderInfo
  }

  ipc.handle(IPC_CHANNELS.importStepToProject, async (event, raw, ...extra) => {
    const sender = verify(event)
    if (!sender) return { ok: false, code: 'FORBIDDEN_SENDER', message: '当前调用方没有 IPC 权限' }
    if (extra.length > 0) return { ok: false, code: 'INVALID_REQUEST', message: '参数数量无效' }
    const parsed = importStepRequestSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, code: 'INVALID_REQUEST', message: 'STEP 导入请求格式无效' }
    return service.importStepToProject(sender.webContentsId, parsed.data)
  })

  ipc.handle(IPC_CHANNELS.evaluateAssemblyGeometry, async (event, raw, ...extra) => {
    const sender = verify(event)
    if (!sender) return { ok: false, code: 'FORBIDDEN_SENDER', message: '当前调用方没有 IPC 权限' }
    if (extra.length > 0) return { ok: false, code: 'INVALID_REQUEST', message: '参数数量无效' }
    const parsed = evaluateRequestSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, code: 'INVALID_REQUEST', message: '几何求值请求格式无效' }
    return service.evaluateAssemblyGeometry(sender.webContentsId, parsed.data)
  })

  ipc.handle(IPC_CHANNELS.suggestAssemblyMates, async (event, raw, ...extra) => {
    const sender = verify(event)
    if (!sender) return { ok: false, code: 'FORBIDDEN_SENDER', message: '当前调用方没有 IPC 权限' }
    if (extra.length > 0) return { ok: false, code: 'INVALID_REQUEST', message: '参数数量无效' }
    const parsed = suggestMatesRequestSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, code: 'INVALID_REQUEST', message: '配合推导请求格式无效' }
    return service.suggestAssemblyMates(sender.webContentsId, parsed.data)
  })

  ipc.handle(IPC_CHANNELS.runAssemblySolver, async (event, raw, ...extra) => {
    const sender = verify(event)
    if (!sender) return { ok: false, code: 'FORBIDDEN_SENDER', message: '当前调用方没有 IPC 权限' }
    if (extra.length > 0) return { ok: false, code: 'INVALID_REQUEST', message: '参数数量无效' }
    const parsed = runSolverRequestSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, code: 'INVALID_REQUEST', message: '装配求解请求格式无效' }
    return service.runAssemblySolver(sender.webContentsId, parsed.data)
  })

  ipc.handle(IPC_CHANNELS.exportAssemblyCad, async (event, raw, ...extra) => {
    const sender = verify(event)
    if (!sender) return { ok: false, code: 'FORBIDDEN_SENDER', message: '当前调用方没有 IPC 权限' }
    if (extra.length > 0) return { ok: false, code: 'INVALID_REQUEST', message: '参数数量无效' }
    const parsed = exportCadRequestSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, code: 'INVALID_REQUEST', message: 'CAD 导出请求格式无效' }
    return service.exportAssemblyCad(sender.webContentsId, parsed.data)
  })

  ipc.handle(IPC_CHANNELS.stageAssemblyPatch, async (event, raw, ...extra) => {
    const sender = verify(event)
    if (!sender) return { ok: false, code: 'FORBIDDEN_SENDER', message: '当前调用方没有 IPC 权限' }
    if (extra.length > 0) return { ok: false, code: 'INVALID_REQUEST', message: '参数数量无效' }
    const parsed = stageAssemblyPatchRequestSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, code: 'INVALID_REQUEST', message: '装配草稿补丁请求格式无效' }
    return service.stageAssemblyPatch(sender.webContentsId, parsed.data)
  })

  return service
}
