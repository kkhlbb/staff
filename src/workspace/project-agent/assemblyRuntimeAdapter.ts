import type {
  AiMateDraftItem,
  AiMateDraftKind,
  AssemblyMate,
  AssemblyModelV1,
  CompliantSimulationSummary,
  EvidenceRef,
  GdtContributionItem,
  GdtValidationWarning,
  HistogramBin,
  ParetoContributionItem,
  PartDisplacementField,
  PartMesh,
  SimulationDiagnosticResult,
} from './assembly3dTypes'
import type {
  M2DrawingVector,
  M2DrawingVectorLine,
  M2DrawingVectorView,
  M2DrawingViewId,
} from './m2WorkbenchBridge'

export interface ImportStepToProjectRequest {
  readonly stepPath?: string
  readonly projectId?: string
}

export interface ImportStepToProjectSuccess {
  readonly ok: true
  readonly assembly: AssemblyModelV1 | null
  readonly partMeshes: readonly PartMesh[]
  readonly drawing?: unknown
  readonly projectPath?: string | null
  readonly draftRevision?: string | null
  readonly fileName?: string
}

export interface EvaluateAssemblyGeometryRequest {
  readonly projectId?: string
  readonly projectPath?: string | null
}

export interface EvaluateAssemblyGeometrySuccess {
  readonly ok: true
  readonly assembly: AssemblyModelV1 | null
  readonly partMeshes: readonly PartMesh[]
  readonly drawing?: unknown
}

export interface SuggestAssemblyMatesRequest {
  readonly projectId?: string
  readonly projectPath?: string | null
}

export interface SuggestAssemblyMatesSuccess {
  readonly ok: true
  readonly drafts: readonly unknown[]
}

export interface RunAssemblySolverRequest {
  readonly projectId?: string
  readonly projectPath?: string | null
  readonly assembly?: AssemblyModelV1 | null
  readonly samples?: number
  readonly seed?: number
  readonly gdtEdits?: readonly unknown[]
  readonly physics?: unknown
  readonly incremental?: unknown
}

export interface RunAssemblySolverSuccess {
  readonly ok: true
  readonly se3?: Record<string, unknown> | null
  readonly multivariate?: Record<string, unknown> | null
  readonly gdt?: Record<string, unknown> | null
  readonly compliant?: Record<string, unknown> | null
  readonly displacementFields?: readonly PartDisplacementField[] | null
}

export type AssemblyCadExportFormat = 'step' | 'dxf-r12' | 'dxf-2000' | 'svg' | 'pdf'

export interface ExportAssemblyCadRequest {
  readonly projectId?: string
  readonly projectPath?: string | null
  readonly format: AssemblyCadExportFormat
}

export interface ExportAssemblyCadSuccess {
  readonly ok: true
  readonly fileName: string
  readonly format: AssemblyCadExportFormat | string
  readonly content?: string
  readonly savedPath?: string
  readonly byteLength: number
}

export interface StageAssemblyPatchRequest {
  readonly projectId?: string
  readonly projectPath?: string | null
  readonly mates?: readonly unknown[]
  readonly measurements?: readonly unknown[]
  readonly datums?: readonly unknown[]
  readonly gdt?: readonly unknown[]
  readonly physics?: unknown
  readonly micAttachments?: readonly unknown[]
}

export interface StageAssemblyPatchSuccess {
  readonly ok: true
  readonly assembly: AssemblyModelV1 | null
  readonly draftRevision: string | null
  readonly saved: boolean
}

export interface AssemblyRuntimeFailure {
  readonly ok: false
  readonly code: string
  readonly message: string
}

export type AssemblyRuntimeResult<T extends { readonly ok: true }> = T | AssemblyRuntimeFailure

export interface AssemblyRuntimeTransportExtensions {
  importStepToProject?(
    req?: ImportStepToProjectRequest,
  ): Promise<unknown>
  evaluateAssemblyGeometry?(
    req?: EvaluateAssemblyGeometryRequest,
  ): Promise<unknown>
  suggestAssemblyMates?(
    req?: SuggestAssemblyMatesRequest,
  ): Promise<unknown>
  runAssemblySolver?(
    req?: RunAssemblySolverRequest,
  ): Promise<unknown>
  exportAssemblyCad?(
    req: ExportAssemblyCadRequest,
  ): Promise<unknown>
  stageAssemblyPatch?(
    req: StageAssemblyPatchRequest,
  ): Promise<unknown>
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null
}

function normalizeFailure(raw: Record<string, unknown>, fallbackMessage: string): AssemblyRuntimeFailure {
  const errObj = asRecord(raw.error)
  const code =
    typeof raw.code === 'string'
      ? raw.code
      : typeof errObj?.code === 'string'
        ? errObj.code
        : 'RUNTIME_ERROR'
  const message =
    typeof raw.message === 'string'
      ? raw.message
      : typeof errObj?.message === 'string'
        ? errObj.message
        : fallbackMessage
  return { ok: false, code, message }
}

function unwrapOkPayload(raw: unknown): { ok: true; data: Record<string, unknown> } | AssemblyRuntimeFailure {
  const rec = asRecord(raw)
  if (!rec) {
    return { ok: false, code: 'INVALID_RESPONSE', message: '后端返回了无效的响应格式。' }
  }
  if (rec.ok !== true) {
    return normalizeFailure(rec, '后端装配运行时调用失败。')
  }
  const inner = asRecord(rec.value)
  if (inner) {
    return { ok: true, data: inner }
  }
  return { ok: true, data: rec }
}

function asRuntimeExtensions(candidate: unknown): AssemblyRuntimeTransportExtensions | null {
  const rec = asRecord(candidate)
  return rec ? (rec as unknown as AssemblyRuntimeTransportExtensions) : null
}

export function hasAssemblyRuntimeMethod(
  candidate: unknown,
  method: keyof AssemblyRuntimeTransportExtensions,
): boolean {
  const ext = asRuntimeExtensions(candidate)
  return typeof ext?.[method] === 'function'
}

export async function callImportStepToProject(
  transport: unknown,
  req: ImportStepToProjectRequest = {},
): Promise<AssemblyRuntimeResult<ImportStepToProjectSuccess> | null> {
  const ext = asRuntimeExtensions(transport)
  if (typeof ext?.importStepToProject !== 'function') return null
  try {
    const raw = await ext.importStepToProject(req)
    const unwrapped = unwrapOkPayload(raw)
    if (!unwrapped.ok) return unwrapped
    const data = unwrapped.data
    return {
      ok: true,
      assembly: (data.assembly as AssemblyModelV1 | null | undefined) ?? null,
      partMeshes: Array.isArray(data.partMeshes) ? (data.partMeshes as readonly PartMesh[]) : [],
      drawing: data.drawing,
      projectPath: typeof data.projectPath === 'string' ? data.projectPath : null,
      draftRevision: typeof data.draftRevision === 'string' ? data.draftRevision : null,
      fileName: typeof data.fileName === 'string' ? data.fileName : undefined,
    }
  } catch (err) {
    return {
      ok: false,
      code: 'IMPORT_STEP_EXCEPTION',
      message: err instanceof Error ? err.message : String(err),
    }
  }
}

export async function callEvaluateAssemblyGeometry(
  transport: unknown,
  req: EvaluateAssemblyGeometryRequest = {},
): Promise<AssemblyRuntimeResult<EvaluateAssemblyGeometrySuccess> | null> {
  const ext = asRuntimeExtensions(transport)
  if (typeof ext?.evaluateAssemblyGeometry !== 'function') return null
  try {
    const raw = await ext.evaluateAssemblyGeometry(req)
    const unwrapped = unwrapOkPayload(raw)
    if (!unwrapped.ok) return unwrapped
    const data = unwrapped.data
    return {
      ok: true,
      assembly: (data.assembly as AssemblyModelV1 | null | undefined) ?? null,
      partMeshes: Array.isArray(data.partMeshes) ? (data.partMeshes as readonly PartMesh[]) : [],
      drawing: data.drawing,
    }
  } catch (err) {
    return {
      ok: false,
      code: 'EVALUATE_GEOMETRY_EXCEPTION',
      message: err instanceof Error ? err.message : String(err),
    }
  }
}

export async function callSuggestAssemblyMates(
  transport: unknown,
  req: SuggestAssemblyMatesRequest = {},
): Promise<AssemblyRuntimeResult<SuggestAssemblyMatesSuccess> | null> {
  const ext = asRuntimeExtensions(transport)
  if (typeof ext?.suggestAssemblyMates !== 'function') return null
  try {
    const raw = await ext.suggestAssemblyMates(req)
    const unwrapped = unwrapOkPayload(raw)
    if (!unwrapped.ok) return unwrapped
    const data = unwrapped.data
    return {
      ok: true,
      drafts: Array.isArray(data.drafts) ? data.drafts : [],
    }
  } catch (err) {
    return {
      ok: false,
      code: 'SUGGEST_MATES_EXCEPTION',
      message: err instanceof Error ? err.message : String(err),
    }
  }
}

export async function callRunAssemblySolver(
  transport: unknown,
  req: RunAssemblySolverRequest = {},
): Promise<AssemblyRuntimeResult<RunAssemblySolverSuccess> | null> {
  const ext = asRuntimeExtensions(transport)
  if (typeof ext?.runAssemblySolver !== 'function') return null
  try {
    const raw = await ext.runAssemblySolver(req)
    const unwrapped = unwrapOkPayload(raw)
    if (!unwrapped.ok) return unwrapped
    const data = unwrapped.data
    return {
      ok: true,
      se3: asRecord(data.se3),
      multivariate: asRecord(data.multivariate),
      gdt: asRecord(data.gdt),
      compliant: asRecord(data.compliant),
      displacementFields: Array.isArray(data.displacementFields)
        ? (data.displacementFields as readonly PartDisplacementField[])
        : null,
    }
  } catch (err) {
    return {
      ok: false,
      code: 'SOLVER_EXCEPTION',
      message: err instanceof Error ? err.message : String(err),
    }
  }
}

export async function callExportAssemblyCad(
  transport: unknown,
  req: ExportAssemblyCadRequest,
): Promise<AssemblyRuntimeResult<ExportAssemblyCadSuccess> | null> {
  const ext = asRuntimeExtensions(transport)
  if (typeof ext?.exportAssemblyCad !== 'function') return null
  try {
    const raw = await ext.exportAssemblyCad(req)
    const unwrapped = unwrapOkPayload(raw)
    if (!unwrapped.ok) return unwrapped
    const data = unwrapped.data
    return {
      ok: true,
      fileName: typeof data.fileName === 'string' ? data.fileName : `assembly.${req.format}`,
      format: typeof data.format === 'string' ? data.format : req.format,
      content: typeof data.content === 'string' ? data.content : undefined,
      savedPath: typeof data.savedPath === 'string' ? data.savedPath : undefined,
      byteLength:
        typeof data.byteLength === 'number' && Number.isFinite(data.byteLength)
          ? data.byteLength
          : typeof data.content === 'string'
            ? new TextEncoder().encode(data.content).byteLength
            : 0,
    }
  } catch (err) {
    return {
      ok: false,
      code: 'EXPORT_CAD_EXCEPTION',
      message: err instanceof Error ? err.message : String(err),
    }
  }
}

export async function callStageAssemblyPatch(
  transport: unknown,
  req: StageAssemblyPatchRequest,
): Promise<AssemblyRuntimeResult<StageAssemblyPatchSuccess> | null> {
  const ext = asRuntimeExtensions(transport)
  if (typeof ext?.stageAssemblyPatch !== 'function') return null
  try {
    const raw = await ext.stageAssemblyPatch(req)
    const unwrapped = unwrapOkPayload(raw)
    if (!unwrapped.ok) return unwrapped
    const data = unwrapped.data
    return {
      ok: true,
      assembly: (data.assembly as AssemblyModelV1 | null | undefined) ?? null,
      draftRevision: typeof data.draftRevision === 'string' ? data.draftRevision : null,
      saved: data.saved === true,
    }
  } catch (err) {
    return {
      ok: false,
      code: 'STAGE_ASSEMBLY_PATCH_EXCEPTION',
      message: err instanceof Error ? err.message : String(err),
    }
  }
}

function mapViewId(rawId: unknown): M2DrawingViewId {
  if (rawId === 'front' || rawId === 'top' || rawId === 'side') return rawId
  if (rawId === 'left' || rawId === 'right') return 'side'
  return 'front'
}

/**
 * Normalizes either a pre-formatted `M2DrawingVector` or an OCCT HLR orthographic
 * projection (`{ algorithm, views: [{ id, u, v, geometry: [{ kind, style, points }] }] }`)
 * into `M2DrawingVector` for `M2VectorDrawingViewport`.
 */
export function normalizeRuntimeDrawing(
  rawDrawing: unknown,
  revision = 'draft-1',
): M2DrawingVector | null {
  const rec = asRecord(rawDrawing)
  if (!rec || !Array.isArray(rec.views) || rec.views.length === 0) return null

  const firstView = asRecord(rec.views[0])
  if (firstView && Array.isArray(firstView.lines) && Array.isArray(firstView.size)) {
    return rawDrawing as M2DrawingVector
  }

  const normalizedViews: M2DrawingVectorView[] = []
  for (const rawView of rec.views) {
    const viewRec = asRecord(rawView)
    if (!viewRec || !Array.isArray(viewRec.geometry)) continue
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    const rawVisible: M2DrawingVectorLine[] = []
    const rawHidden: M2DrawingVectorLine[] = []

    for (const rawEdge of viewRec.geometry) {
      const edgeRec = asRecord(rawEdge)
      if (!edgeRec || !Array.isArray(edgeRec.points) || edgeRec.points.length < 2) continue
      const style = edgeRec.style === 'hidden' ? 'hidden' : 'visible'
      const pts: Array<[number, number]> = []
      for (const pt of edgeRec.points) {
        if (Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
          const x = Number(pt[0])
          const y = Number(pt[1])
          pts.push([x, y])
          if (x < minX) minX = x
          if (y < minY) minY = y
          if (x > maxX) maxX = x
          if (y > maxY) maxY = y
        }
      }
      for (let i = 0; i + 1 < pts.length; i += 1) {
        const seg: M2DrawingVectorLine = {
          x1: pts[i][0],
          y1: pts[i][1],
          x2: pts[i + 1][0],
          y2: pts[i + 1][1],
        }
        if (style === 'hidden') rawHidden.push(seg)
        else rawVisible.push(seg)
      }
    }

    if (!Number.isFinite(minX) || !Number.isFinite(minY)) continue
    const width = Math.max(1, maxX - minX)
    const height = Math.max(1, maxY - minY)
    const shift = (seg: M2DrawingVectorLine): M2DrawingVectorLine => ({
      x1: seg.x1 - minX,
      y1: maxY - seg.y1,
      x2: seg.x2 - minX,
      y2: maxY - seg.y2,
    })

    const id = mapViewId(viewRec.id)
    normalizedViews.push({
      id,
      title: id === 'front' ? '主视图' : id === 'top' ? '俯视图' : '左视图',
      size: [width, height],
      u: typeof viewRec.u === 'string' ? viewRec.u : undefined,
      v: typeof viewRec.v === 'string' ? viewRec.v : undefined,
      lines: rawVisible.map(shift),
      circles: [],
      hiddenLines: rawHidden.map(shift),
    })
  }

  if (normalizedViews.length === 0) return null
  return {
    unit: 'mm',
    revision,
    displayDecimals: 2,
    convention: 'OCCT HLR',
    views: normalizedViews,
  }
}

const MATE_KIND_LABEL: Record<AiMateDraftKind, string> = {
  'face-contact': '面贴合',
  coaxial: '同轴配合',
  'floating-clearance': '浮动间隙',
  parallel: '平行配合',
  distance: '距离对齐',
}

function normalizeMateKind(raw: unknown): AiMateDraftKind {
  if (
    raw === 'face-contact' ||
    raw === 'coaxial' ||
    raw === 'floating-clearance' ||
    raw === 'parallel' ||
    raw === 'distance'
  ) {
    return raw
  }
  return 'face-contact'
}

/**
 * Converts real `suggestAssemblyMates` output (either `mateDrafts.ts` `{ mate, confidence, basis, evidenceRefs }`
 * or already-normalized `AiMateDraftItem` records) into UI `AiMateDraftItem[]`.
 */
export function normalizeRuntimeMateDrafts(
  rawDrafts: readonly unknown[],
  featureLabelById: ReadonlyMap<string, string>,
): readonly AiMateDraftItem[] {
  const result: AiMateDraftItem[] = []
  for (let idx = 0; idx < rawDrafts.length; idx += 1) {
    const rec = asRecord(rawDrafts[idx])
    if (!rec) continue

    // Already in AiMateDraftItem shape
    if (typeof rec.id === 'string' && Array.isArray(rec.featureIds) && rec.featureIds.length === 2) {
      const kind = normalizeMateKind(rec.kind)
      const f0 = String(rec.featureIds[0])
      const f1 = String(rec.featureIds[1])
      result.push({
        id: rec.id,
        kind,
        mateTypeLabel: typeof rec.mateTypeLabel === 'string' ? rec.mateTypeLabel : MATE_KIND_LABEL[kind],
        featureIds: [f0, f1],
        featureLabels:
          Array.isArray(rec.featureLabels) && rec.featureLabels.length === 2
            ? [String(rec.featureLabels[0]), String(rec.featureLabels[1])]
            : [featureLabelById.get(f0) ?? f0, featureLabelById.get(f1) ?? f1],
        confidencePercent:
          typeof rec.confidencePercent === 'number'
            ? rec.confidencePercent
            : typeof rec.confidence === 'number'
              ? Math.round(rec.confidence <= 1 ? rec.confidence * 100 : rec.confidence)
              : 85,
        rationale: typeof rec.rationale === 'string' ? rec.rationale : '拓扑几何自动推断配合',
        evidenceRefs: Array.isArray(rec.evidenceRefs) ? (rec.evidenceRefs as readonly EvidenceRef[]) : [],
        selected: typeof rec.selected === 'boolean' ? rec.selected : true,
        applied: typeof rec.applied === 'boolean' ? rec.applied : false,
      })
      continue
    }

    // Raw mateDrafts.ts shape: { mate: AssemblyMate, confidence, basis, evidenceRefs }
    const mateRec = asRecord(rec.mate)
    if (!mateRec || !Array.isArray(mateRec.featureIds) || mateRec.featureIds.length < 2) continue
    const kind = normalizeMateKind(mateRec.kind)
    const f0 = String(mateRec.featureIds[0])
    const f1 = String(mateRec.featureIds[1])
    const basis = asRecord(rec.basis)
    const rawConfidence = typeof rec.confidence === 'number' ? rec.confidence : 0.85
    result.push({
      id: typeof mateRec.id === 'string' ? mateRec.id : `mate-draft-${idx + 1}`,
      kind,
      mateTypeLabel: MATE_KIND_LABEL[kind],
      featureIds: [f0, f1],
      featureLabels: [featureLabelById.get(f0) ?? f0, featureLabelById.get(f1) ?? f1],
      confidencePercent: Math.round(rawConfidence <= 1 ? rawConfidence * 100 : rawConfidence),
      rationale:
        typeof basis?.explanation === 'string'
          ? basis.explanation
          : 'OCCT 拓扑特征几何推断配合',
      evidenceRefs: Array.isArray(rec.evidenceRefs) ? (rec.evidenceRefs as readonly EvidenceRef[]) : [],
      selected: true,
      applied: false,
    })
  }
  return result
}

export function buildAssemblyMateFromDraft(draft: AiMateDraftItem): AssemblyMate {
  if (draft.kind === 'floating-clearance') {
    return {
      id: draft.id,
      kind: 'floating-clearance',
      featureIds: [draft.featureIds[0], draft.featureIds[1]],
      constrainedDofs: ['rx', 'ry'],
      minQ: 0,
      maxQ: 2000,
    }
  }
  if (draft.kind === 'distance') {
    return {
      id: draft.id,
      kind: 'distance',
      featureIds: [draft.featureIds[0], draft.featureIds[1]],
      constrainedDofs: ['tz'],
      distanceQ: 0,
    }
  }
  const constrainedDofs: AssemblyMate['constrainedDofs'] =
    draft.kind === 'coaxial'
      ? ['tx', 'ty', 'rx', 'ry']
      : draft.kind === 'parallel'
        ? ['rx', 'ry']
        : ['tz', 'rx', 'ry']
  return {
    id: draft.id,
    kind: draft.kind,
    featureIds: [draft.featureIds[0], draft.featureIds[1]],
    constrainedDofs,
  }
}

function readFiniteNumber(obj: Record<string, unknown> | null, key: string): number | null {
  if (!obj) return null
  const v = obj[key]
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function readInterval(obj: Record<string, unknown> | null, key: string): readonly [number, number] | null {
  if (!obj) return null
  const v = obj[key]
  if (
    Array.isArray(v) &&
    v.length >= 2 &&
    typeof v[0] === 'number' &&
    Number.isFinite(v[0]) &&
    typeof v[1] === 'number' &&
    Number.isFinite(v[1])
  ) {
    return [v[0], v[1]]
  }
  return null
}

/**
 * Merges a real `runAssemblySolver` response (`{ se3, multivariate, gdt, compliant, displacementFields }`)
 * into `SimulationDiagnosticResult` + optional `CompliantSimulationSummary` / `PartDisplacementField[]`.
 */
export function applyAssemblySolverResult(
  prev: SimulationDiagnosticResult | null,
  solver: RunAssemblySolverSuccess,
): {
  readonly simulationResult: SimulationDiagnosticResult
  readonly compliantSummary?: CompliantSimulationSummary
  readonly displacementFields?: readonly PartDisplacementField[]
} {
  const base: SimulationDiagnosticResult = prev ?? {
    loopId: 'runtime-assembly-loop',
    title: '装配公差链',
    nominalMm: 0,
    meanMm: 0,
    sigmaMm: 0,
    threeSigmaLowMm: 0,
    threeSigmaHighMm: 0,
    lslMm: 0,
    uslMm: 0,
    cp: 0,
    cpk: 0,
    ppm: 0,
    status: 'pass',
    sampleCount: 10000,
    histogram: [],
    pareto: [],
    computeMs: 0,
    source: 'transport',
  }
  const gdt = solver.gdt ?? null
  const gdtMetrics = asRecord(gdt?.whatIf) ?? asRecord(gdt?.baseline) ?? gdt
  const se3 = solver.se3 ?? null
  const multi = solver.multivariate ?? null
  const compliant = solver.compliant ?? null
  const firstMeasurement =
    Array.isArray(multi?.measurements) && multi.measurements.length > 0
      ? asRecord(multi.measurements[0])
      : null

  const threeSigmaObj = asRecord(firstMeasurement?.threeSigma)
  const multiThreeSigmaMin = readFiniteNumber(threeSigmaObj, 'min')
  const multiThreeSigmaMax = readFiniteNumber(threeSigmaObj, 'max')
  const multiThreeSigmaInterval: readonly [number, number] | null =
    multiThreeSigmaMin !== null && multiThreeSigmaMax !== null
      ? [multiThreeSigmaMin, multiThreeSigmaMax]
      : null

  const interval =
    readInterval(gdtMetrics, 'threeSigmaIntervalMm') ??
    multiThreeSigmaInterval ??
    readInterval(se3, 'threeSigmaIntervalMm') ??
    readInterval(multi, 'threeSigmaIntervalMm')

  const nominalMm = readFiniteNumber(firstMeasurement, 'nominal') ?? base.nominalMm

  const meanMm =
    readFiniteNumber(firstMeasurement, 'mean') ??
    readFiniteNumber(se3, 'meanMm') ??
    readFiniteNumber(multi, 'meanMm') ??
    (interval ? (interval[0] + interval[1]) / 2 : base.meanMm)

  const sigmaMm =
    readFiniteNumber(firstMeasurement, 'sigma') ??
    readFiniteNumber(se3, 'sigmaMm') ??
    readFiniteNumber(se3, 'stdDevMm') ??
    readFiniteNumber(multi, 'sigmaMm') ??
    (interval ? Math.max(0, (interval[1] - interval[0]) / 6) : base.sigmaMm)

  const threeSigmaLowMm = interval ? interval[0] : meanMm - 3 * sigmaMm
  const threeSigmaHighMm = interval ? interval[1] : meanMm + 3 * sigmaMm

  const cpk =
    readFiniteNumber(firstMeasurement, 'cpk') ??
    readFiniteNumber(gdtMetrics, 'cpk') ??
    readFiniteNumber(se3, 'cpk') ??
    readFiniteNumber(multi, 'cpk') ??
    base.cpk

  const cp =
    readFiniteNumber(firstMeasurement, 'cp') ??
    readFiniteNumber(gdtMetrics, 'cp') ??
    readFiniteNumber(se3, 'cp') ??
    readFiniteNumber(multi, 'cp') ??
    base.cp

  const ppm =
    readFiniteNumber(firstMeasurement, 'ppm') ??
    readFiniteNumber(gdtMetrics, 'ppm') ??
    readFiniteNumber(se3, 'ppm') ??
    readFiniteNumber(multi, 'ppm') ??
    base.ppm

  const sampleCount = readFiniteNumber(multi, 'samples') ?? base.sampleCount

  const loopId =
    typeof firstMeasurement?.measurementId === 'string' && firstMeasurement.measurementId
      ? firstMeasurement.measurementId
      : base.loopId

  // Extract real histogram from multivariate.measurements[0].histogram
  let histogram: readonly HistogramBin[] = base.histogram
  const rawHist = asRecord(firstMeasurement?.histogram)
  if (rawHist && Array.isArray(rawHist.counts) && rawHist.counts.length > 0) {
    const counts = rawHist.counts.map((c) => (typeof c === 'number' && Number.isFinite(c) ? c : 0))
    const hMin = readFiniteNumber(rawHist, 'min') ?? threeSigmaLowMm
    const hMax = readFiniteNumber(rawHist, 'max') ?? threeSigmaHighMm
    const hWidth =
      readFiniteNumber(rawHist, 'width') ??
      (counts.length > 0 ? Math.max(1e-9, (hMax - hMin) / counts.length) : 1)
    const maxBinCount = Math.max(1, ...counts)
    const hasSpecLimits = base.uslMm > base.lslMm
    histogram = counts.map((count, idx) => {
      const startMm = hMin + idx * hWidth
      const endMm = startMm + hWidth
      const mid = (startMm + endMm) / 2
      return {
        startMm,
        endMm,
        count,
        ratio: count / maxBinCount,
        outOfSpec: hasSpecLimits ? mid < base.lslMm || mid > base.uslMm : false,
      }
    })
  }

  // Extract real pareto from multivariate.measurements[0].contributions
  let pareto: readonly ParetoContributionItem[] = base.pareto
  if (Array.isArray(firstMeasurement?.contributions) && firstMeasurement.contributions.length > 0) {
    const prevByContributorId = new Map(base.pareto.map((p) => [p.contributorId, p]))
    const prevByFeatureId = new Map(base.pareto.map((p) => [p.featureId, p]))
    const parsedPareto: ParetoContributionItem[] = []
    for (const rawItem of firstMeasurement.contributions) {
      const rec = asRecord(rawItem)
      if (!rec) continue
      const parameterId = typeof rec.parameterId === 'string' ? rec.parameterId : ''
      const partId = typeof rec.partId === 'string' ? rec.partId : ''
      const featureId = typeof rec.featureId === 'string' ? rec.featureId : ''
      const fraction = readFiniteNumber(rec, 'fraction') ?? 0
      if (!parameterId) continue
      const existing = prevByContributorId.get(parameterId) ?? prevByFeatureId.get(featureId)
      parsedPareto.push({
        contributorId: parameterId,
        label: existing?.label ?? (partId && featureId ? `${partId} · ${featureId}` : parameterId),
        partId: existing?.partId ?? partId,
        featureId: existing?.featureId ?? featureId,
        currentTolMm: existing?.currentTolMm ?? 0.05,
        minTolMm: existing?.minTolMm ?? 0.005,
        maxTolMm: existing?.maxTolMm ?? 0.5,
        stepMm: existing?.stepMm ?? 0.005,
        formatPrefix: existing?.formatPrefix ?? '±',
        varianceSharePercent: Math.round(Math.max(0, Math.min(1, fraction)) * 1000) / 10,
      })
    }
    if (parsedPareto.length > 0) {
      pareto = parsedPareto
    }
  }

  const interferenceProbability =
    readFiniteNumber(se3, 'interferenceProbability') ??
    readFiniteNumber(multi, 'interferenceProbability') ??
    base.interferenceProbability

  const status: SimulationDiagnosticResult['status'] =
    cpk >= 1.33 ? 'pass' : cpk >= 1.0 ? 'warn' : 'fail'

  const gdtContributions = Array.isArray(gdtMetrics?.contributions)
    ? (gdtMetrics.contributions as readonly GdtContributionItem[])
    : base.gdtContributions

  const gdtWarnings = Array.isArray(gdtMetrics?.warnings)
    ? (gdtMetrics.warnings as readonly GdtValidationWarning[])
    : base.gdtWarnings

  const compliantSummary =
    compliant && asRecord(compliant.summary)
      ? (compliant.summary as unknown as CompliantSimulationSummary)
      : compliant && asRecord(compliant.rigidBaseline) && asRecord(compliant.compliantResult)
        ? (compliant as unknown as CompliantSimulationSummary)
        : undefined

  const displacementFields =
    solver.displacementFields && solver.displacementFields.length > 0
      ? solver.displacementFields
      : compliant && Array.isArray(compliant.displacementFields)
        ? (compliant.displacementFields as readonly PartDisplacementField[])
        : undefined

  const simulationResult: SimulationDiagnosticResult = {
    ...base,
    loopId,
    nominalMm,
    meanMm,
    sigmaMm,
    threeSigmaLowMm,
    threeSigmaHighMm,
    cp,
    cpk,
    ppm,
    status,
    sampleCount,
    histogram,
    pareto,
    ...(interferenceProbability !== undefined ? { interferenceProbability } : {}),
    hasInterferenceRisk:
      threeSigmaLowMm < 0 || (interferenceProbability !== undefined && interferenceProbability > 0),
    ...(gdtContributions ? { gdtContributions } : {}),
    ...(gdtWarnings ? { gdtWarnings } : {}),
    ...(compliantSummary ? { compliantSummary } : {}),
    source: 'transport',
  }

  return {
    simulationResult,
    ...(compliantSummary ? { compliantSummary } : {}),
    ...(displacementFields ? { displacementFields } : {}),
  }
}
