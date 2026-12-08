import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DatumDefinition, GdtFeatureControl, GdtValidationWarning } from '../../../src/project-file/assembly3d'
import { createHttpTransport } from '../../../src/transport/httpTransport'
import type {
  CheckSet,
  CommitDraftResult,
  CompliantSimulationSummary,
  GdtContributionItem,
  PartDisplacementField,
  Transport,
} from '../../../src/transport/types'
import type {
  DeformationViewMode,
  GdtDisplayMode,
  PartMesh,
} from '../../../src/workspace/project-agent/assembly3dTypes'
import { formatFcfCells, GDT_KIND_META } from '../../../src/workspace/project-agent/gdt3dMath'
import { COMPLIANT_MODEL_LABELS } from '../../../src/workspace/project-agent/physics3dMath'
import { M2ThreeMeshViewport, type ViewportSnapshotHandle } from '../../../src/workspace/project-agent/M2ThreeMeshViewport'
import { M2VectorDrawingViewport } from '../../../src/workspace/project-agent/M2VectorDrawingViewport'
import { executeSimulationReportExport } from '../../../src/workspace/project-agent/components/ReportExportMenu'
import {
  DEFAULT_M2_CAMERA,
  DEFAULT_M2_DRAWING_VIEWPORT,
  normalizeM2ModelMesh,
  type M2CameraState,
  type M2CheckItem,
  type M2DrawingAnnotationItem,
  type M2DrawingViewportState,
  type M2MeshTriangleRange,
  type M2ModelMesh,
  type M2ViewMode,
} from '../../../src/workspace/project-agent/m2WorkbenchBridge'
import '../../../src/workspace/project-agent/ProjectAgentPanel.css'
import './review.css'
import {
  buildReviewDrawingModel,
  collectCheckEvidenceItems,
  extractWebhookStatus,
  getCheckStatusDisplay,
  isConflictErrorCode,
} from './reviewHelpers'
import { parseReviewRoute, type ParsedReviewRoute, type RouteLocationLike } from './router'
import { ConsolePage } from './ConsolePage'
// @ts-expect-error -- untyped ESM solver kernel
import { evaluateReviewGate } from '../../../src/core/solver/reviewGate.mjs'
import {
  AgentPipelineStepper,
  InterferenceAlertCard,
  MonteCarloHistogramCard,
  ParetoScenarioCard,
  ReviewGateChecklistCard,
  ToleranceOptimizerCard,
  type ReviewGateReport,
} from './components/EngineeringVisuals'

export interface ReviewAssemblyReadonlySnapshot {
  readonly partCount: number
  readonly featureCount: number
  readonly mateCount: number
  readonly measurementCount: number
  readonly parts: readonly { readonly id: string; readonly name: string; readonly fixed: boolean; readonly featureCount: number }[]
  readonly mates: readonly { readonly id: string; readonly kind: string; readonly fromFeatureId: string; readonly toFeatureId: string }[]
  readonly measurements: readonly { readonly id: string; readonly name: string; readonly kind: string }[]
}

export interface ReviewDiffSnapshot {
  readonly baseRevision: string | null
  readonly draftRevision: string
  readonly partsAdded: number
  readonly partsRemoved: number
  readonly matesAdded: number
  readonly matesRemoved: number
  readonly measurementsAdded: number
  readonly datumsAdded: number
  readonly gdtAdded: number
  readonly changedFields: readonly string[]
}

export interface ReviewInterferenceSnapshot {
  readonly pairCount: number
  readonly hasInterference: boolean
  readonly interferingCount: number
  readonly warningCount: number
  readonly criticalPair?: {
    readonly partAName: string
    readonly partBName: string
    readonly nominalClearanceMm: number
    readonly worstCaseClearanceMm: number
    readonly severity: 'interference' | 'worst-case-interference' | 'clearance-warning' | 'ok'
  } | null
}

export interface ReviewGdtReadonlySnapshot {
  readonly datums?: readonly DatumDefinition[]
  readonly gdt?: readonly GdtFeatureControl[]
  readonly gdtControls?: readonly GdtFeatureControl[]
  readonly contributions?: readonly GdtContributionItem[]
  readonly warnings?: readonly GdtValidationWarning[]
  readonly metrics?: {
    readonly cpk: number | null
    readonly ppm: number
    readonly threeSigmaIntervalMm: readonly [number, number]
  } | null
  readonly partMeshes?: readonly PartMesh[]
  /** M4F1 read-only compliant deformation summary & displacement fields. */
  readonly compliantSummary?: CompliantSimulationSummary
  readonly displacementFields?: readonly PartDisplacementField[]
}

export interface ReviewPageProps {
  /** Optional parsed route override; defaults to parsing `window.location`. */
  readonly route?: ParsedReviewRoute
  /** Optional location override for testing `/review/:projectId/:draftRev` routing. */
  readonly locationLike?: RouteLocationLike
  /** Optional Transport injection for unit tests; defaults to `createHttpTransport`. */
  readonly transport?: Transport
  /** Optional M3G 3D assembly GD&T read-only review flag & snapshot override. */
  readonly feature3dAssemblyM1?: boolean
  readonly initialGdtSnapshot?: ReviewGdtReadonlySnapshot
}

type LoadPhase = 'loading' | 'ready' | 'conflict' | 'committed' | 'error'
type InspectorTab = 'all' | 'gates' | 'tolerance' | 'trace'

const INSPECTOR_TABS: readonly { readonly id: InspectorTab; readonly label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'gates', label: '门禁 & 校核' },
  { id: 'tolerance', label: '公差 & 帕累托' },
  { id: 'trace', label: '变更 & 溯源' },
]

interface ReviewDataState {
  readonly review: CheckSet
  readonly summary: string
  readonly baseRevision: string | null
  readonly mesh: M2ModelMesh | null
  readonly drawingFingerprint: string | null
  readonly rawSvgAvailable: boolean
  readonly confirmationToken: string | null
  readonly gdtSnapshot: ReviewGdtReadonlySnapshot | null
  readonly assemblySnapshot: ReviewAssemblyReadonlySnapshot | null
  readonly diffSnapshot: ReviewDiffSnapshot | null
  readonly interferenceSnapshot: ReviewInterferenceSnapshot | null
  readonly gateReport?: ReviewGateReport | null
}

function createRequestToken(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function ReviewPage({
  route: routeProp,
  locationLike,
  transport: transportProp,
  feature3dAssemblyM1: feature3dAssemblyM1Prop,
  initialGdtSnapshot,
}: ReviewPageProps) {
  const route = useMemo<ParsedReviewRoute>(() => {
    if (routeProp) return routeProp
    if (locationLike) return parseReviewRoute(locationLike)
    if (typeof window !== 'undefined') {
      return parseReviewRoute(window.location)
    }
    return {
      matched: false,
      rawPath: '/',
      reason: '缺少浏览器路由上下文。',
    }
  }, [routeProp, locationLike])

  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    route.matched && route.theme ? route.theme : 'dark',
  )
  const [viewMode, setViewMode] = useState<M2ViewMode>('split')
  const [camera, setCamera] = useState<M2CameraState>(DEFAULT_M2_CAMERA)
  const [drawingViewport, setDrawingViewport] = useState<M2DrawingViewportState>(
    DEFAULT_M2_DRAWING_VIEWPORT,
  )

  const [phase, setPhase] = useState<LoadPhase>('loading')
  const [data, setData] = useState<ReviewDataState | null>(null)
  const [loadError, setLoadError] = useState<{ code: string; message: string; detail?: string } | null>(
    null,
  )

  const [selectedCheckId, setSelectedCheckId] = useState<string | null>(null)
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null)
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null)
  const [gdtDisplayMode, setGdtDisplayMode] = useState<GdtDisplayMode>('smart')
  const [activeGdtId, setActiveGdtId] = useState<string | null>(null)
  const [hoveredGdtFeatureId, setHoveredGdtFeatureId] = useState<string | null>(null)
  const [capability3dAssembly, setCapability3dAssembly] = useState<boolean>(false)
  const [reviewDeformationMode, setReviewDeformationMode] = useState<DeformationViewMode>('nominal')
  const [reviewIncludeCompliant, setReviewIncludeCompliant] = useState<boolean>(true)
  const [explosionFactor, setExplosionFactor] = useState<number>(0)
  const [xrayMode, setXrayMode] = useState<boolean>(false)
  const [animationPlaying, setAnimationPlaying] = useState<boolean>(false)
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('all')

  const [humanConfirmed, setHumanConfirmed] = useState(false)
  const [reviewNote, setReviewNote] = useState('')
  const [ragCopied, setRagCopied] = useState(false)
  const [approvalInput, setApprovalInput] = useState(() =>
    route.matched && route.approvalSecret ? route.approvalSecret : '',
  )
  const [webhookUrl, setWebhookUrl] = useState(() =>
    route.matched && route.webhookUrl ? route.webhookUrl : '',
  )
  const [committing, setCommitting] = useState(false)
  const [commitError, setCommitError] = useState<{
    readonly code: string
    readonly message: string
    readonly detail?: string
    readonly isConflict: boolean
  } | null>(null)
  const [commitResult, setCommitResult] = useState<CommitDraftResult | null>(null)
  const [exportingReport, setExportingReport] = useState(false)
  const [reportFeedback, setReportFeedback] = useState<{ readonly ok: boolean; readonly message: string } | null>(null)
  const snapshotHandleRef = useRef<ViewportSnapshotHandle | null>(null)

  const transport = useMemo<Transport | null>(() => {
    if (transportProp) return transportProp
    if (!route.matched) return null
    return createHttpTransport({
      baseUrl: route.apiBase,
      apiKey: route.apiKey,
      approvalSecret: route.approvalSecret,
    })
  }, [transportProp, route])

  const loadSeqRef = useRef(0)

  const fetchAllReviewData = useCallback(async () => {
    if (!route.matched || !transport) return
    const seq = loadSeqRef.current + 1
    loadSeqRef.current = seq

    setPhase('loading')
    setLoadError(null)
    setCommitError(null)
    setHumanConfirmed(false)

    const draftRef = {
      projectId: route.projectId,
      draftRevision: route.draftRevision,
    }

    const [reviewRes, meshRes, drawingRes, statusRes, capRes] = await Promise.all([
      transport.getReview(draftRef),
      transport.triangulate(draftRef),
      transport.getDrawing({ ...draftRef, format: 'svg' }),
      transport.getCommitStatus(draftRef),
      transport.capabilities().catch(() => ({
        ok: false as const,
        error: { code: 'CAP_UNAVAILABLE', message: 'capabilities unavailable' },
      })),
    ])

    if (loadSeqRef.current !== seq) return

    if (capRes.ok && capRes.value.FEATURE_3D_ASSEMBLY_M1) {
      setCapability3dAssembly(true)
    }

    const extractGdtSnapshot = (raw: unknown): ReviewGdtReadonlySnapshot | null => {
      if (!raw || typeof raw !== 'object') return null
      const rec = raw as {
        readonly gdtSnapshot?: ReviewGdtReadonlySnapshot
        readonly compliantSnapshot?: {
          readonly summary?: CompliantSimulationSummary | null
          readonly displacementFields?: readonly PartDisplacementField[]
        }
        readonly datums?: readonly DatumDefinition[]
        readonly gdt?: readonly GdtFeatureControl[]
        readonly gdtContributions?: readonly GdtContributionItem[]
        readonly gdtWarnings?: readonly GdtValidationWarning[]
        readonly compliantSummary?: CompliantSimulationSummary
        readonly displacementFields?: readonly PartDisplacementField[]
        readonly assembly3d?: {
          readonly datums?: readonly DatumDefinition[]
          readonly gdt?: readonly GdtFeatureControl[]
        }
      }
      const compliantSummary =
        rec.gdtSnapshot?.compliantSummary ??
        rec.compliantSnapshot?.summary ??
        rec.compliantSummary ??
        undefined
      const displacementFields =
        rec.gdtSnapshot?.displacementFields ??
        rec.compliantSnapshot?.displacementFields ??
        rec.displacementFields
      if (rec.gdtSnapshot) {
        return {
          ...rec.gdtSnapshot,
          ...(compliantSummary ? { compliantSummary } : {}),
          ...(displacementFields ? { displacementFields } : {}),
        }
      }
      const datums = rec.datums ?? rec.assembly3d?.datums
      const gdt = rec.gdt ?? rec.assembly3d?.gdt
      const contributions = rec.gdtContributions
      const warnings = rec.gdtWarnings
      if (!datums && !gdt && !contributions && !warnings && !compliantSummary && !displacementFields) {
        return null
      }
      return { datums, gdt, contributions, warnings, compliantSummary, displacementFields }
    }

    const normalizedMesh = meshRes.ok ? normalizeM2ModelMesh(meshRes.value) : null
    const drawingFp = drawingRes.ok ? drawingRes.value.fingerprint : null
    const rawSvgAvailable = drawingRes.ok && drawingRes.value.bytes.byteLength > 0
    const serverGdtSnapshot = reviewRes.ok ? extractGdtSnapshot(reviewRes.value) : null
    const rawReviewExtra = reviewRes.ok
      ? (reviewRes.value as {
          readonly assemblySnapshot?: ReviewAssemblyReadonlySnapshot | null
          readonly diffSnapshot?: ReviewDiffSnapshot | null
          readonly interferenceSnapshot?: ReviewInterferenceSnapshot | null
          readonly gateReport?: ReviewGateReport | null
        })
      : null
    const serverAssemblySnapshot = rawReviewExtra?.assemblySnapshot ?? null
    const serverDiffSnapshot = rawReviewExtra?.diffSnapshot ?? null
    const serverInterferenceSnapshot = rawReviewExtra?.interferenceSnapshot ?? null
    const serverGateReport = rawReviewExtra?.gateReport ?? null

    if (statusRes.ok && statusRes.value.state === 'committed') {
      const committed = statusRes.value.result
      const committedReview: CheckSet = reviewRes.ok
        ? reviewRes.value.review
        : {
            projectId: committed.projectId,
            draftRevision: committed.committedDraftRevision,
            checksetFingerprint: committed.checksetFingerprint,
            checks: [],
          }
      setData({
        review: committedReview,
        summary: reviewRes.ok ? reviewRes.value.summary : (committed.summary ?? '草稿已正式提交'),
        baseRevision: reviewRes.ok
          ? reviewRes.value.baseRevision
          : committed.previousBaseRevision,
        mesh: normalizedMesh,
        drawingFingerprint: drawingFp,
        rawSvgAvailable,
        confirmationToken: null,
        gdtSnapshot: serverGdtSnapshot,
        assemblySnapshot: serverAssemblySnapshot,
        diffSnapshot: serverDiffSnapshot,
        interferenceSnapshot: serverInterferenceSnapshot,
        gateReport: serverGateReport,
      })
      setSelectedCheckId(committedReview.checks[0]?.checkId ?? null)
      setSelectedObjectId(committedReview.checks[0]?.linkedFeatureIds[0] ?? null)
      setSelectedAnnotationId(committedReview.checks[0]?.linkedAnnotationIds[0] ?? null)
      setCommitResult(committed)
      setPhase('committed')
      return
    }

    if (!reviewRes.ok) {
      const conflict = isConflictErrorCode(reviewRes.error.code)
      setLoadError(reviewRes.error)
      setPhase(conflict ? 'conflict' : 'error')
      return
    }

    const reviewToken = (reviewRes.value as { readonly confirmationToken?: string }).confirmationToken
    const serverConfirmationToken = reviewToken?.trim() || route.confirmationToken || null

    const nextData: ReviewDataState = {
      review: reviewRes.value.review,
      summary: reviewRes.value.summary,
      baseRevision: reviewRes.value.baseRevision,
      mesh: normalizedMesh,
      drawingFingerprint: drawingFp,
      rawSvgAvailable,
      confirmationToken: serverConfirmationToken,
      gdtSnapshot: serverGdtSnapshot,
      assemblySnapshot: serverAssemblySnapshot,
      diffSnapshot: serverDiffSnapshot,
      interferenceSnapshot: serverInterferenceSnapshot,
      gateReport: serverGateReport,
    }
    setData(nextData)

    const firstProblem = reviewRes.value.review.checks.find(
      (c) => getCheckStatusDisplay(c.status).isProblem,
    )
    const initialCheck = firstProblem ?? reviewRes.value.review.checks[0] ?? null
    setSelectedCheckId(initialCheck?.checkId ?? null)
    setSelectedObjectId(initialCheck?.linkedFeatureIds[0] ?? null)
    setSelectedAnnotationId(initialCheck?.linkedAnnotationIds[0] ?? null)

    setCommitResult(null)
    setPhase('ready')
  }, [route, transport])

  useEffect(() => {
    if (!route.matched) return
    const handle = queueMicrotask(() => {
      void fetchAllReviewData()
    })
    void handle
  }, [route.matched, fetchAllReviewData])

  const checks = useMemo<readonly M2CheckItem[]>(
    () => data?.review.checks ?? [],
    [data],
  )

  const checkCounts = useMemo(() => {
    let pass = 0
    let fail = 0
    let pending = 0
    let other = 0
    for (const c of checks) {
      if (c.status === 'pass') pass += 1
      else if (c.status === 'fail' || c.status === 'executionFailed') fail += 1
      else if (c.status === 'needsClarification' || c.status === 'checking') pending += 1
      else other += 1
    }
    return { total: checks.length, pass, fail, pending, other }
  }, [checks])

  const blockingChecks = useMemo(
    () => checks.filter((c) => c.required && c.status !== 'pass'),
    [checks],
  )

  const failedFeatureIds = useMemo(() => {
    const ids = new Set<string>()
    for (const c of checks) {
      if (getCheckStatusDisplay(c.status).isProblem) {
        for (const fid of c.linkedFeatureIds) {
          ids.add(fid)
        }
      }
    }
    return ids
  }, [checks])

  const selectedCheck = useMemo(
    () => checks.find((c) => c.checkId === selectedCheckId) ?? null,
    [checks, selectedCheckId],
  )

  const effectiveGdtSnapshot = initialGdtSnapshot ?? data?.gdtSnapshot ?? null
  const showReadonlyGdt =
    (feature3dAssemblyM1Prop ?? (capability3dAssembly || effectiveGdtSnapshot !== null)) &&
    effectiveGdtSnapshot !== null
  const readonlyDatums = useMemo(
    () => (showReadonlyGdt ? (effectiveGdtSnapshot?.datums ?? []) : []),
    [showReadonlyGdt, effectiveGdtSnapshot],
  )
  const readonlyGdtControls = useMemo(
    () => (showReadonlyGdt ? (effectiveGdtSnapshot?.gdt ?? effectiveGdtSnapshot?.gdtControls ?? []) : []),
    [showReadonlyGdt, effectiveGdtSnapshot],
  )
  const readonlyGdtContributions = useMemo(
    () => (showReadonlyGdt ? (effectiveGdtSnapshot?.contributions ?? []) : []),
    [showReadonlyGdt, effectiveGdtSnapshot],
  )
  const readonlyGdtWarnings = useMemo(
    () => (showReadonlyGdt ? (effectiveGdtSnapshot?.warnings ?? []) : []),
    [showReadonlyGdt, effectiveGdtSnapshot],
  )
  const readonlyCompliantSummary = showReadonlyGdt
    ? (effectiveGdtSnapshot?.compliantSummary ?? null)
    : null
  const readonlyDisplacementFields = useMemo(
    () =>
      showReadonlyGdt && reviewIncludeCompliant
        ? (effectiveGdtSnapshot?.displacementFields ?? [])
        : [],
    [showReadonlyGdt, reviewIncludeCompliant, effectiveGdtSnapshot],
  )
  const showReadonlyDeformationHud =
    showReadonlyGdt &&
    ((effectiveGdtSnapshot?.displacementFields?.length ?? 0) > 0 || readonlyCompliantSummary !== null)

  const highlightedFeatureIds = useMemo(() => {
    const ids = new Set<string>(failedFeatureIds)
    if (selectedCheck) {
      for (const fid of selectedCheck.linkedFeatureIds) {
        ids.add(fid)
      }
    }
    if (selectedObjectId) {
      ids.add(selectedObjectId)
    }
    if (hoveredGdtFeatureId) {
      ids.add(hoveredGdtFeatureId)
    }
    return ids
  }, [failedFeatureIds, selectedCheck, selectedObjectId, hoveredGdtFeatureId])

  const goldenPulseFeatureIds = useMemo(() => {
    const ids = new Set<string>()
    if (hoveredGdtFeatureId) ids.add(hoveredGdtFeatureId)
    if (activeGdtId) {
      const matched = readonlyGdtControls.find((g) => g.id === activeGdtId)
      if (matched) ids.add(matched.featureId)
    }
    return ids
  }, [hoveredGdtFeatureId, activeGdtId, readonlyGdtControls])

  const goldenPulseGdtIds = useMemo(() => {
    const ids = new Set<string>()
    if (activeGdtId) ids.add(activeGdtId)
    return ids
  }, [activeGdtId])

  const highlightedAnnotationIds = useMemo(() => {
    const ids = new Set<string>()
    if (selectedCheck) {
      for (const aid of selectedCheck.linkedAnnotationIds) {
        ids.add(aid)
      }
    }
    if (selectedAnnotationId) {
      ids.add(selectedAnnotationId)
    }
    return ids
  }, [selectedCheck, selectedAnnotationId])

  const drawingModel = useMemo(
    () =>
      buildReviewDrawingModel({
        draftRevision: route.matched ? route.draftRevision : '',
        checks,
        mesh: data?.mesh ?? null,
      }),
    [route, checks, data?.mesh],
  )

  const evidenceItems = useMemo(() => {
    if (!selectedCheck) return []
    return collectCheckEvidenceItems(selectedCheck, data?.review.evidenceByCheckId)
  }, [selectedCheck, data?.review.evidenceByCheckId])

  const handleSelectCheck = useCallback((check: M2CheckItem) => {
    setSelectedCheckId(check.checkId)
    setSelectedObjectId(check.linkedFeatureIds[0] ?? null)
    setSelectedAnnotationId(check.linkedAnnotationIds[0] ?? null)
  }, [])

  const handlePick3dRange = useCallback(
    (range: M2MeshTriangleRange) => {
      setSelectedObjectId(range.objectId)
      const matchedCheck = checks.find((c) => c.linkedFeatureIds.includes(range.objectId))
      if (matchedCheck) {
        setSelectedCheckId(matchedCheck.checkId)
        setSelectedAnnotationId(matchedCheck.linkedAnnotationIds[0] ?? null)
      }
    },
    [checks],
  )

  const handleSelect2dAnnotation = useCallback(
    (annotation: M2DrawingAnnotationItem) => {
      setSelectedAnnotationId(annotation.annotationId)
      const firstFeature = annotation.linkedFeatureIds[0] ?? null
      if (firstFeature) {
        setSelectedObjectId(firstFeature)
      }
      const matchedCheck = checks.find(
        (c) =>
          c.linkedAnnotationIds.includes(annotation.annotationId) ||
          (firstFeature !== null && c.linkedFeatureIds.includes(firstFeature)),
      )
      if (matchedCheck) {
        setSelectedCheckId(matchedCheck.checkId)
      }
    },
    [checks],
  )

  const handleFocusFailedFeature = useCallback(
    (featureId: string) => {
      setSelectedObjectId(featureId)
      const matchedCheck = checks.find((c) => c.linkedFeatureIds.includes(featureId))
      if (matchedCheck) {
        setSelectedCheckId(matchedCheck.checkId)
        setSelectedAnnotationId(matchedCheck.linkedAnnotationIds[0] ?? null)
      }
    },
    [checks],
  )

  const webhookValidationError = useMemo(() => {
    const trimmed = webhookUrl.trim()
    if (!trimmed) return null
    if (!trimmed.startsWith('https://')) {
      return 'Webhook 地址必须使用 https:// 协议'
    }
    return null
  }, [webhookUrl])

  const canCommit =
    phase === 'ready' &&
    data !== null &&
    blockingChecks.length === 0 &&
    humanConfirmed &&
    !committing &&
    webhookValidationError === null

  const handleCommitDraft = useCallback(async () => {
    if (!route.matched || !transport || !data || !canCommit) return
    setCommitting(true)
    setCommitError(null)
    let resolvedToken = data.confirmationToken ?? route.confirmationToken ?? null
    if (!resolvedToken && approvalInput.trim()) {
      try {
        const base = (route.apiBase ?? '').replace(/\/+$/, '')
        const res = await fetch(
          `${base}/api/v1/projects/${encodeURIComponent(route.projectId)}/drafts/${encodeURIComponent(route.draftRevision)}/review`,
          {
            headers: {
              ...(route.apiKey ? { authorization: `Bearer ${route.apiKey}` } : {}),
              'x-cunlian-approval': approvalInput.trim(),
            },
          },
        )
        const issued = res.headers.get('x-cunlian-confirmation-token')
        if (res.ok && issued) {
          resolvedToken = issued
        } else if (!res.ok) {
          const errJson = await res.json().catch(() => ({}))
          setCommitError({
            code: errJson?.error?.code ?? 'APPROVAL_FORBIDDEN',
            message: errJson?.error?.message ?? '审批口令校验失败或未持有写入租约',
            isConflict: res.status === 409,
          })
          setCommitting(false)
          return
        }
      } catch (err) {
        setCommitError({
          code: 'APPROVAL_NETWORK_ERROR',
          message: err instanceof Error ? err.message : '无法连接服务端验证审批口令',
          isConflict: false,
        })
        setCommitting(false)
        return
      }
    }

    const trimmedWebhook = webhookUrl.trim()
    const trimmedReviewNote = reviewNote.trim()
    const confirmationToken = resolvedToken ?? ''
    const res = await transport.commitDraft({
      projectId: route.projectId,
      baseRevision: data.baseRevision,
      draftRevision: route.draftRevision,
      checksetFingerprint: data.review.checksetFingerprint,
      confirmationToken,
      requestId: createRequestToken('req-commit'),
      ...(trimmedWebhook ? { webhook: { url: trimmedWebhook } } : {}),
      ...(trimmedReviewNote ? { reviewNote: trimmedReviewNote } : {}),
    })

    setCommitting(false)

    if (!res.ok) {
      const conflict = isConflictErrorCode(res.error.code)
      setCommitError({
        code: res.error.code,
        message: res.error.message,
        detail: res.error.detail,
        isConflict: conflict,
      })
      if (conflict) {
        setPhase('conflict')
      }
      return
    }

    setCommitResult(res.value)
    setPhase('committed')
  }, [route, transport, data, canCommit, webhookUrl, approvalInput, reviewNote])

  const handleDownloadHtmlReport = useCallback(async () => {
    if (!route.matched || exportingReport) return
    setExportingReport(true)
    setReportFeedback(null)
    const outcome = await executeSimulationReportExport({
      transport,
      projectId: route.projectId,
      projectName: route.projectId,
      format: 'html',
      revision: route.draftRevision,
      checksetFingerprint: data?.review.checksetFingerprint ?? 'fp-review',
      captureSnapshots: () => snapshotHandleRef.current?.captureSnapshots() ?? {},
    })
    setExportingReport(false)
    setReportFeedback({ ok: outcome.ok, message: outcome.message })
  }, [route, exportingReport, transport, data])

  const handlePrintPdfReport = useCallback(() => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print()
      setReportFeedback({ ok: true, message: '已打开浏览器打印对话框，可选择「另存为 PDF」。' })
    }
  }, [])

  if (!route.matched) {
    return (
      <div className="pa-workbench cw-shell" data-theme={theme} data-testid="review-invalid-route">
        <div className="cw-invalid-route">
          <h1 className="pa-title">寸链 · 云端 3D 审核确认工作台</h1>
          <p className="pa-muted">{route.reason}</p>
          <p className="pa-mono">当前路径：{route.rawPath}</p>
          <p className="pa-muted">
            示例地址：
            <span className="pa-mono">/review/proj-demo/draft-1</span> 或{' '}
            <span className="pa-mono">#/review/proj-demo/draft-1</span>
          </p>
        </div>
      </div>
    )
  }

  const statusBadge = (() => {
    if (phase === 'loading') {
      return { text: '加载中', cls: 'pa-tone-action' }
    }
    if (phase === 'committed') {
      return { text: '已正式提交', cls: 'pa-tone-pass' }
    }
    if (phase === 'conflict') {
      return { text: '版本/指纹冲突', cls: 'pa-tone-danger' }
    }
    if (phase === 'error') {
      return { text: '加载失败', cls: 'pa-tone-execfail' }
    }
    if (blockingChecks.length > 0) {
      return { text: `存在 ${blockingChecks.length} 项阻塞`, cls: 'pa-tone-danger' }
    }
    return { text: '待人工确认', cls: 'pa-tone-pending' }
  })()

  const webhookView = commitResult
    ? extractWebhookStatus(commitResult, webhookUrl.trim() || undefined)
    : null

  return (
    <div className="pa-workbench cw-shell" data-theme={theme} data-testid="cloud-review-workbench">
      {/* 顶部极简审核栏 */}
      <header className="cw-topbar">
        <div className="cw-topbar-left">
          <span className="cw-brand">寸链审核台</span>
          <span className="cw-meta-chip pa-mono" data-testid="review-project-id">
            项目 {route.projectId}
          </span>
          <span className="cw-meta-chip pa-mono" data-testid="review-draft-rev">
            草稿 {route.draftRevision}
          </span>
          <span className={`pa-pill ${statusBadge.cls}`} data-testid="review-status-pill">
            {statusBadge.text}
          </span>
        </div>

        {/* 唯一一处居中三视图切换 */}
        <div className="cw-topbar-center">
          <div className="cw-segmented" role="group" aria-label="视图模式切换">
            <button
              type="button"
              aria-pressed={viewMode === 'model'}
              onClick={() => setViewMode('model')}
            >
              模型
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'drawing'}
              onClick={() => setViewMode('drawing')}
            >
              图纸
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'split'}
              onClick={() => setViewMode('split')}
            >
              并排
            </button>
          </div>
        </div>

        <div className="cw-topbar-right">
          <button
            type="button"
            className="cw-btn"
            data-testid="review-export-html-btn"
            onClick={() => void handleDownloadHtmlReport()}
            disabled={exportingReport || phase === 'loading'}
          >
            {exportingReport ? '导出中…' : '下载离线 HTML 报告'}
          </button>
          <button
            type="button"
            className="cw-btn"
            data-testid="review-print-pdf-btn"
            onClick={handlePrintPdfReport}
            disabled={phase === 'loading'}
          >
            打印 PDF
          </button>
          <button
            type="button"
            className="cw-btn"
            onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
          >
            {theme === 'dark' ? '浅色' : '深色'}
          </button>
          <button
            type="button"
            className="cw-btn"
            onClick={() => void fetchAllReviewData()}
            disabled={phase === 'loading'}
          >
            刷新
          </button>
        </div>
      </header>

      <AgentPipelineStepper
        activeStage={phase === 'committed' ? 'committed' : phase === 'loading' ? 'validation' : 'approval'}
        leaseLocked={committing}
        leaseLabel={phase === 'committed' ? '已定版（正式修订）' : '只读审阅 · 等待人工签核'}
      />

      {reportFeedback ? (
        <div
          className={`cw-report-feedback ${reportFeedback.ok ? 'cw-alert-pass' : 'cw-alert-danger'}`}
          role={reportFeedback.ok ? 'status' : 'alert'}
          data-testid="review-report-feedback"
        >
          <span>{reportFeedback.message}</span>
          <button
            type="button"
            className="cw-btn"
            onClick={() => setReportFeedback(null)}
          >
            关闭
          </button>
        </div>
      ) : null}

      {/* 主体：中央 3D/2D 视口 + 右侧检查溯源与人工确认 */}
      <main className="cw-main">
        <section className="cw-viewport-area" aria-label="三维模型与二维工程图视口">
          {loadError ? (
            <div className="cw-alert cw-alert-danger" role="alert" data-testid="review-load-error">
              <strong>
                加载审核数据失败（{loadError.code}）：{loadError.message}
              </strong>
              {loadError.detail ? <span className="pa-mono">{loadError.detail}</span> : null}
              <div>
                <button
                  type="button"
                  className="cw-btn"
                  onClick={() => void fetchAllReviewData()}
                >
                  重试加载
                </button>
              </div>
            </div>
          ) : null}

          <div
            className="cw-viewport-grid"
            data-testid="review-viewport-grid"
            data-view-mode={viewMode}
          >
            {(viewMode === 'model' || viewMode === 'split') && (
              <div
                className={`cw-stage-card ${failedFeatureIds.size > 0 ? 'cw-viewport-has-issues' : ''}`}
                data-testid="review-3d-card"
                data-has-failed-features={failedFeatureIds.size > 0 ? 'true' : 'false'}
              >
                <div className="cw-stage-header">
                  <span className="cw-stage-title">三维模型预览</span>
                  <div className="cw-stage-tools">
                    <button
                      type="button"
                      onClick={() =>
                        setCamera((prev) => ({
                          ...prev,
                          zoomPercent: Math.min(300, prev.zoomPercent + 20),
                        }))
                      }
                    >
                      放大
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCamera((prev) => ({
                          ...prev,
                          zoomPercent: Math.max(40, prev.zoomPercent - 20),
                        }))
                      }
                    >
                      缩小
                    </button>
                    <button type="button" onClick={() => setCamera(DEFAULT_M2_CAMERA)}>
                      适配视图
                    </button>
                  </div>
                </div>

                <div className="cw-stage-body">
                  {failedFeatureIds.size > 0 ? (
                    <div
                      className="cw-failed-overlay"
                      data-testid="review-failed-feature-overlay"
                      role="status"
                    >
                      <span>问题特征高亮：</span>
                      {Array.from(failedFeatureIds).map((fid) => (
                        <button
                          key={fid}
                          type="button"
                          className="cw-failed-chip pa-mono"
                          data-active={selectedObjectId === fid ? 'true' : 'false'}
                          onClick={() => handleFocusFailedFeature(fid)}
                        >
                          {fid}
                        </button>
                      ))}
                    </div>
                  ) : null}

                  {data?.mesh ? (
                    <>
                      <div className="cw-3d-controls" data-testid="review-3d-controls">
                        <label className="cw-3d-slider-label">
                          <span>爆炸视图</span>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            value={Math.round(explosionFactor * 100)}
                            onChange={(e) => setExplosionFactor(Number(e.target.value) / 100)}
                            data-testid="review-explode-slider"
                          />
                          <span className="pa-mono">{Math.round(explosionFactor * 100)}%</span>
                        </label>
                        <button
                          type="button"
                          className={`cw-btn${xrayMode ? ' cw-btn-primary' : ''}`}
                          onClick={() => setXrayMode((prev) => !prev)}
                          data-testid="review-xray-toggle"
                        >
                          {xrayMode ? 'X-Ray 透视：开' : 'X-Ray 透视'}
                        </button>
                        {showReadonlyDeformationHud ? (
                          <button
                            type="button"
                            className={`cw-btn${animationPlaying ? ' cw-btn-primary' : ''}`}
                            onClick={() => setAnimationPlaying((prev) => !prev)}
                            data-testid="review-deform-play-toggle"
                          >
                            {animationPlaying ? '暂停 ±3σ 形变' : '播放 ±3σ 形变'}
                          </button>
                        ) : null}
                      </div>
                      <M2ThreeMeshViewport
                        modelMesh={data.mesh}
                        camera={camera}
                        selectedObjectId={selectedObjectId}
                        highlightedFeatureIds={highlightedFeatureIds}
                        theme={theme}
                        onPickRange={handlePick3dRange}
                        onUpdateCamera={setCamera}
                        partMeshes={showReadonlyGdt ? effectiveGdtSnapshot?.partMeshes : undefined}
                        explosionFactor={explosionFactor}
                        xrayMode={xrayMode}
                        animationPlaying={animationPlaying}
                        onToggleAnimationPlaying={() => setAnimationPlaying((prev) => !prev)}
                        datums={showReadonlyGdt ? readonlyDatums : undefined}
                      gdtControls={showReadonlyGdt ? readonlyGdtControls : undefined}
                      gdtDisplayMode={showReadonlyGdt ? gdtDisplayMode : undefined}
                      onChangeGdtDisplayMode={showReadonlyGdt ? setGdtDisplayMode : undefined}
                      goldenPulseFeatureIds={showReadonlyGdt ? goldenPulseFeatureIds : undefined}
                      goldenPulseGdtIds={showReadonlyGdt ? goldenPulseGdtIds : undefined}
                      gdtReadOnly={true}
                      snapshotHandleRef={snapshotHandleRef}
                      displacementFields={showReadonlyDeformationHud ? readonlyDisplacementFields : undefined}
                      deformationMode={showReadonlyDeformationHud ? reviewDeformationMode : undefined}
                      onChangeDeformationMode={
                        showReadonlyDeformationHud ? setReviewDeformationMode : undefined
                      }
                      showDeformationControls={showReadonlyDeformationHud}
                      onSelectGdtCallout={
                        showReadonlyGdt
                          ? (gdtId) => {
                              setActiveGdtId(gdtId)
                              const matched = readonlyGdtControls.find((g) => g.id === gdtId)
                              if (matched) {
                                setSelectedObjectId(matched.featureId)
                              }
                            }
                          : undefined
                      }
                      onHoverGdtCallout={
                        showReadonlyGdt
                          ? (target) => {
                              setHoveredGdtFeatureId(target ? target.featureId : null)
                              setActiveGdtId(target?.gdtId ?? null)
                            }
                          : undefined
                      }
                      />
                    </>
                  ) : phase === 'loading' ? (
                    <div style={{ padding: 16, display: 'grid', gap: 10 }} data-testid="review-3d-skeleton">
                      <div className="cw-skeleton" style={{ height: 180 }} />
                      <div className="cw-skeleton" style={{ height: 18, width: '60%' }} />
                    </div>
                  ) : (
                    <div style={{ padding: 24 }} className="pa-muted">
                      当前草稿暂无三维网格数据
                    </div>
                  )}
                </div>
              </div>
            )}

            {(viewMode === 'drawing' || viewMode === 'split') && (
              <div className="cw-stage-card" data-testid="review-2d-card">
                <div className="cw-stage-header">
                  <span className="cw-stage-title">
                    二维工程图（SVG）
                    {data?.drawingFingerprint ? (
                      <span
                        className="pa-mono cw-drawing-fp"
                        title={data.drawingFingerprint}
                        data-testid="review-drawing-fingerprint"
                      >
                        {data.drawingFingerprint.slice(0, 12)}
                      </span>
                    ) : null}
                  </span>
                  <div className="cw-stage-tools">
                    <button
                      type="button"
                      onClick={() =>
                        setDrawingViewport((prev) => ({
                          ...prev,
                          zoomPercent: Math.min(300, prev.zoomPercent + 25),
                        }))
                      }
                    >
                      放大
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDrawingViewport((prev) => ({
                          ...prev,
                          zoomPercent: Math.max(50, prev.zoomPercent - 25),
                        }))
                      }
                    >
                      缩小
                    </button>
                    <button
                      type="button"
                      onClick={() => setDrawingViewport(DEFAULT_M2_DRAWING_VIEWPORT)}
                    >
                      适配图纸
                    </button>
                  </div>
                </div>

                <div className="cw-stage-body">
                  <M2VectorDrawingViewport
                    drawingVector={drawingModel.drawingVector}
                    drawingRevision={route.draftRevision}
                    drawingFailure={null}
                    annotations={drawingModel.annotations}
                    selectedAnnotationId={selectedAnnotationId}
                    highlightedAnnotationIds={highlightedAnnotationIds}
                    drawingViewport={drawingViewport}
                    onSelectAnnotation={handleSelect2dAnnotation}
                    onUpdateDrawingViewport={setDrawingViewport}
                  />
                </div>
              </div>
            )}
          </div>
        </section>

        {/* 右侧检视栏：顶部 34px 快捷过滤标签 + 中部流式检视区 + 底部常驻签核船坞 */}
        <aside className="cw-sidebar" aria-label="检查结果与人工确认栏">
          <div
            className="cw-inspector-tabs"
            role="tablist"
            aria-label="审核检视器分区过滤"
            data-testid="review-inspector-tabs"
          >
            {INSPECTOR_TABS.map((tab) => {
              const active = inspectorTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`cw-inspector-tab${active ? ' is-active' : ''}`}
                  data-testid={`review-tab-${tab.id}`}
                  onClick={() => setInspectorTab(tab.id)}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>

          <div className="cw-inspector-body" data-testid="review-inspector-body">
            {(inspectorTab === 'all' || inspectorTab === 'gates') && (
              <>
                {data ? (
                  <ReviewGateChecklistCard
                    report={
                      data.gateReport ??
                      (evaluateReviewGate({
                        checksetFingerprint: data.review.checksetFingerprint,
                        checks: data.review.checks,
                        datums: readonlyDatums,
                        gdtControls: readonlyGdtControls,
                        interference: data.interferenceSnapshot,
                        cpk: effectiveGdtSnapshot?.metrics?.cpk ?? null,
                        toleranceItems: readonlyGdtControls.map((g) => ({
                          id: g.id,
                          name: g.kind,
                          toleranceMm: typeof g.toleranceQ === 'number' ? g.toleranceQ / 10000 : 0.05,
                        })),
                      }) as ReviewGateReport)
                    }
                  />
                ) : null}

                {data?.interferenceSnapshot?.criticalPair &&
                data.interferenceSnapshot.criticalPair.severity !== 'ok' ? (
                  <div className="cw-panel-section">
                    <InterferenceAlertCard
                      pairLabel={`${data.interferenceSnapshot.criticalPair.partAName} ↔ ${data.interferenceSnapshot.criticalPair.partBName}`}
                      nominalClearanceMm={data.interferenceSnapshot.criticalPair.nominalClearanceMm}
                      worstCaseClearanceMm={data.interferenceSnapshot.criticalPair.worstCaseClearanceMm}
                      severity={data.interferenceSnapshot.criticalPair.severity}
                    />
                  </div>
                ) : null}

                <div className="cw-panel-section" data-testid="review-checks-section">
                  <h2 className="cw-section-title">
                    <span>确定性检查集</span>
                    <span className="pa-mono" data-testid="review-check-total">
                      共 {checkCounts.total} 项
                    </span>
                  </h2>
                  <div className="cw-counts" data-testid="review-check-counts">
                    <span className="pa-pill pa-tone-pass">✓ 通过 {checkCounts.pass}</span>
                    <span className="pa-pill pa-tone-danger">✕ 不通过 {checkCounts.fail}</span>
                    <span className="pa-pill pa-tone-pending">? 待澄清 {checkCounts.pending}</span>
                    {checkCounts.other > 0 ? (
                      <span className="pa-pill pa-tone-muted">○ 其他 {checkCounts.other}</span>
                    ) : null}
                  </div>

                  <div className="cw-check-list" role="list">
                    {checks.map((check) => {
                      const disp = getCheckStatusDisplay(check.status)
                      const isSelected = selectedCheckId === check.checkId
                      return (
                        <button
                          key={check.checkId}
                          type="button"
                          role="listitem"
                          className="cw-check-item"
                          data-testid={`review-check-item-${check.checkId}`}
                          data-selected={isSelected ? 'true' : 'false'}
                          data-problem={disp.isProblem ? 'true' : 'false'}
                          onClick={() => handleSelectCheck(check)}
                        >
                          <div className="cw-check-head">
                            <span className="cw-check-title">
                              {check.title}
                              {check.required ? '（必需）' : ''}
                            </span>
                            <span className={`pa-pill ${disp.toneClass}`}>
                              <span aria-hidden="true">{disp.icon}</span>
                              <span>{disp.label}</span>
                            </span>
                          </div>
                          <span className="cw-check-summary">{check.summary}</span>
                        </button>
                      )
                    })}
                    {checks.length === 0 && phase !== 'loading' ? (
                      <p className="pa-muted">当前草稿暂无检查条款。</p>
                    ) : null}
                  </div>
                </div>
              </>
            )}

            {(inspectorTab === 'all' || inspectorTab === 'tolerance') && (
              <>
                {effectiveGdtSnapshot?.metrics ? (
                  <MonteCarloHistogramCard
                    cpk={effectiveGdtSnapshot.metrics.cpk}
                    ppm={effectiveGdtSnapshot.metrics.ppm}
                    threeSigmaIntervalMm={effectiveGdtSnapshot.metrics.threeSigmaIntervalMm}
                  />
                ) : null}

                {showReadonlyGdt &&
                (readonlyGdtContributions.length > 0 || readonlyGdtWarnings.length > 0) ? (
                  <div className="cw-panel-section" data-testid="review-gdt-contributions">
                    <h2 className="cw-section-title">
                      <span>GD&amp;T 贡献度拆解（只读）</span>
                      <span className="pa-mono">{readonlyGdtContributions.length} 项</span>
                    </h2>
                    <div className="cw-gdt-contrib-list" role="list" aria-label="云端只读 GD&T 贡献度列表">
                      {readonlyGdtContributions.map((item) => {
                        const matchedControl = readonlyGdtControls.find((c) => c.id === item.gdtId)
                        const fcf = matchedControl
                          ? formatFcfCells(matchedControl, readonlyDatums)
                          : null
                        const isActive = activeGdtId === item.gdtId
                        return (
                          <button
                            key={item.gdtId}
                            type="button"
                            role="listitem"
                            className="cw-check-item cw-gdt-contrib-item"
                            data-testid={`review-gdt-contrib-${item.gdtId}`}
                            data-selected={isActive ? 'true' : 'false'}
                            onMouseEnter={() => {
                              setActiveGdtId(item.gdtId)
                              if (matchedControl) setHoveredGdtFeatureId(matchedControl.featureId)
                            }}
                            onMouseLeave={() => {
                              setHoveredGdtFeatureId(null)
                            }}
                            onClick={() => {
                              setActiveGdtId(item.gdtId)
                              if (matchedControl) setSelectedObjectId(matchedControl.featureId)
                            }}
                          >
                            <div className="cw-check-head">
                              <span className="cw-check-title">
                                {GDT_KIND_META[item.kind].symbol} {item.label}
                              </span>
                              <span className="pa-pill pa-tone-action pa-mono">
                                {item.varianceSharePct.toFixed(1)}%
                              </span>
                            </div>
                            {fcf ? <span className="pa-mono pa-muted">{fcf.summaryText}</span> : null}
                            <div className="cw-gdt-metrics">
                              <span className="pa-pill pa-tone-pass pa-mono">
                                MMC Bonus +{item.bonusMeanMm.toFixed(3)} mm
                              </span>
                              <span className="pa-pill pa-tone-muted pa-mono">
                                Datum Shift {item.datumShiftContributionPct.toFixed(1)}%
                              </span>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                    {readonlyGdtWarnings.length > 0 ? (
                      <div className="cw-alert" role="status" data-testid="review-gdt-warnings">
                        {readonlyGdtWarnings.map((w, idx) => (
                          <div key={`${w.code}-${idx}`}>
                            <span className="pa-mono">[{w.code}]</span> {w.message}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {readonlyCompliantSummary ? (
                  <div className="cw-panel-section" data-testid="review-compliant-comparison-card">
                    <h2 className="cw-section-title">
                      <span>刚体 vs 柔性对比（只读）</span>
                      <label className="cw-compliant-toggle">
                        <input
                          type="checkbox"
                          data-testid="review-toggle-rigid-baseline"
                          checked={reviewIncludeCompliant}
                          onChange={(e) => {
                            const next = e.target.checked
                            setReviewIncludeCompliant(next)
                            if (!next) setReviewDeformationMode('nominal')
                          }}
                        />
                        <span>计入柔性</span>
                      </label>
                    </h2>

                    {!reviewIncludeCompliant ? (
                      <div className="cw-alert cw-alert-danger" role="alert" data-testid="review-rigid-warning">
                        提示：当前正在查看纯刚体基线，忽略柔性形变将低估风险。
                      </div>
                    ) : null}

                    <div className="cw-compliant-grid">
                      <div
                        className={`cw-compliant-metric ${!reviewIncludeCompliant ? 'cw-compliant-metric-active' : ''}`}
                        data-testid="review-rigid-baseline-box"
                      >
                        <span className="cw-kv-label">纯刚体基线</span>
                        <strong className="pa-mono">
                          Cpk {readonlyCompliantSummary.rigidBaseline.cpk?.toFixed(2) ?? '—'}
                        </strong>
                        <span className="pa-mono pa-muted">
                          {readonlyCompliantSummary.rigidBaseline.ppm.toLocaleString('en-US')} PPM
                        </span>
                      </div>
                      <div
                        className={`cw-compliant-metric ${reviewIncludeCompliant ? 'cw-compliant-metric-active' : ''}`}
                        data-testid="review-compliant-result-box"
                      >
                        <span className="cw-kv-label">柔性耦合</span>
                        <strong className="pa-mono">
                          Cpk {readonlyCompliantSummary.compliantResult.cpk?.toFixed(2) ?? '—'}
                        </strong>
                        <span className="pa-mono pa-muted">
                          {readonlyCompliantSummary.compliantResult.ppm.toLocaleString('en-US')} PPM
                        </span>
                      </div>
                    </div>

                    {readonlyCompliantSummary.flexDeltaCpk !== null ? (
                      <div className="cw-check-head">
                        <span className="cw-kv-label">柔性 Cpk 变化量</span>
                        <span
                          className={`pa-pill pa-mono ${
                            readonlyCompliantSummary.flexDeltaCpk < 0 ? 'pa-tone-danger' : 'pa-tone-pass'
                          }`}
                          data-testid="review-flex-delta-cpk"
                        >
                          ΔCpk {readonlyCompliantSummary.flexDeltaCpk >= 0 ? '+' : ''}
                          {readonlyCompliantSummary.flexDeltaCpk.toFixed(2)}
                        </span>
                      </div>
                    ) : null}

                    {readonlyCompliantSummary.flexContributionItems.length > 0 ? (
                      <div className="cw-gdt-contrib-list" role="list" aria-label="柔性因素方差贡献">
                        {readonlyCompliantSummary.flexContributionItems.map((item) => (
                          <div
                            key={item.modelId}
                            role="listitem"
                            className="cw-check-item"
                            data-testid={`review-flex-contrib-${item.modelId}`}
                          >
                            <div className="cw-check-head">
                              <span className="cw-check-title">
                                <span className="pa-pill pa-tone-pending">
                                  {COMPLIANT_MODEL_LABELS[item.kind]}
                                </span>{' '}
                                {item.label}
                              </span>
                              <span className="pa-pill pa-tone-action pa-mono">
                                {item.varianceSharePct.toFixed(1)}%
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {readonlyGdtContributions.length > 0 ? (() => {
                  const optimizerSpecHalfWidth = effectiveGdtSnapshot?.metrics
                    ? Math.max(
                        0.05,
                        (effectiveGdtSnapshot.metrics.threeSigmaIntervalMm[1] -
                          effectiveGdtSnapshot.metrics.threeSigmaIntervalMm[0]) /
                          2,
                      )
                    : 0.2
                  const optimizerItems = readonlyGdtContributions.slice(0, 6).map((c) => {
                    const matchedControl = readonlyGdtControls.find((ctrl) => ctrl.id === c.gdtId)
                    const tolMm =
                      matchedControl?.toleranceQ !== undefined && matchedControl.toleranceQ > 0
                        ? matchedControl.toleranceQ / 10000
                        : 0.08
                    return {
                      id: c.gdtId,
                      name: c.label,
                      currentToleranceMm: tolMm,
                      sensitivity: Math.max(0.2, Math.sqrt(Math.max(1, c.varianceSharePct) / 10)),
                      costWeight: 1.5,
                    }
                  })
                  return (
                    <>
                      <ToleranceOptimizerCard
                        specHalfWidthMm={optimizerSpecHalfWidth}
                        items={optimizerItems}
                      />
                      <ParetoScenarioCard
                        specHalfWidthMm={optimizerSpecHalfWidth}
                        items={optimizerItems}
                      />
                    </>
                  )
                })() : null}

                {inspectorTab === 'tolerance' &&
                !effectiveGdtSnapshot?.metrics &&
                !(showReadonlyGdt && (readonlyGdtContributions.length > 0 || readonlyGdtWarnings.length > 0)) &&
                !readonlyCompliantSummary ? (
                  <div className="cw-panel-section" data-testid="review-tolerance-empty">
                    <p className="pa-muted">当前草稿未包含 3D 公差仿真或帕累托决策数据。</p>
                  </div>
                ) : null}
              </>
            )}

            {(inspectorTab === 'all' || inspectorTab === 'trace') && (
              <>
                {data?.assemblySnapshot ? (
                  <div className="cw-panel-section" data-testid="review-assembly-snapshot-card">
                    <h2 className="cw-section-title">3D 装配体摘要（STEP）</h2>
                    <div className="cw-kv-grid">
                      <span className="cw-kv-label">零件 / 特征</span>
                      <span className="cw-kv-value pa-mono">
                        {data.assemblySnapshot.partCount} 零件 · {data.assemblySnapshot.featureCount} 拓扑特征
                      </span>
                      <span className="cw-kv-label">配合 / 测量环</span>
                      <span className="cw-kv-value pa-mono">
                        {data.assemblySnapshot.mateCount} 配合 · {data.assemblySnapshot.measurementCount} 测量目标
                      </span>
                    </div>
                    {data.assemblySnapshot.parts.length > 0 ? (
                      <div className="cw-badge-list">
                        {data.assemblySnapshot.parts.map((part) => (
                          <span key={part.id} className="cw-badge pa-mono">
                            {part.name}（{part.featureCount} 特征{part.fixed ? ' · 固定' : ''}）
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {data?.diffSnapshot ? (
                  <div className="cw-panel-section" data-testid="review-diff-card">
                    <h2 className="cw-section-title">草稿 vs 正式版变更对比（Diff）</h2>
                    <div className="cw-kv-grid">
                      <span className="cw-kv-label">版本演进</span>
                      <span className="cw-kv-value pa-mono">
                        {data.diffSnapshot.baseRevision ?? '初始版本'} → {data.diffSnapshot.draftRevision}
                      </span>
                    </div>
                    {data.diffSnapshot.changedFields.length > 0 ? (
                      <ul className="cw-diff-list">
                        {data.diffSnapshot.changedFields.map((item, idx) => (
                          <li
                            key={item}
                            className="cw-diff-item"
                            style={{ animationDelay: `${idx * 45}ms` }}
                          >
                            {item}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="pa-muted">
                        当前草稿与基线相比暂无结构化字段差异。
                      </p>
                    )}
                  </div>
                ) : null}

                <div className="cw-panel-section" data-testid="review-evidence-panel">
                  <h2 className="cw-section-title">
                    <span>原文溯源（EvidenceRef）</span>
                    {selectedCheck ? (
                      <span className="pa-mono cw-evidence-id">
                        {selectedCheck.checkId}
                      </span>
                    ) : null}
                  </h2>
                  {evidenceItems.length > 0 ? (
                    evidenceItems.map((ev) => (
                      <div key={ev.key} className="cw-evidence-card" data-testid="review-evidence-item">
                        <div className="cw-check-head">
                          <span className="pa-pill pa-tone-action">{ev.badge}</span>
                          <span className="pa-muted">{ev.sourceLabel}</span>
                        </div>
                        <pre className="cw-evidence-excerpt">{ev.excerpt}</pre>
                        {ev.meta ? <span className="pa-muted pa-mono">{ev.meta}</span> : null}
                      </div>
                    ))
                  ) : (
                    <p className="pa-muted">点击检查条款查看对应任务书原文或人工确认依据。</p>
                  )}
                </div>
              </>
            )}
          </div>

          {/* 底部常驻人工签核与原子提交船坞 */}
          <div className="cw-commit-dock" data-testid="review-commit-panel">
            <h2 className="cw-section-title">人工确认与正式提交</h2>

            <div className="cw-kv-grid">
              <span className="cw-kv-label">项目 ID</span>
              <span className="cw-kv-value pa-mono">{route.projectId}</span>
              <span className="cw-kv-label">基准修订</span>
              <span className="cw-kv-value pa-mono">{data?.baseRevision ?? '（初始版本）'}</span>
              <span className="cw-kv-label">草稿修订</span>
              <span className="cw-kv-value pa-mono">{route.draftRevision}</span>
              <span className="cw-kv-label">检查集指纹</span>
              <span className="cw-kv-value pa-mono" data-testid="review-fingerprint">
                {data?.review.checksetFingerprint ?? '—'}
              </span>
              <span className="cw-kv-label">变更摘要</span>
              <span className="cw-kv-value" data-testid="review-summary">
                {data?.summary || '—'}
              </span>
            </div>

            {blockingChecks.length > 0 && phase !== 'committed' ? (
              <div
                className="cw-alert cw-alert-danger"
                role="alert"
                data-testid="review-blocking-alert"
              >
                <strong>存在必需项阻塞，暂不可正式提交：</strong>
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {blockingChecks.map((b) => (
                    <li key={b.checkId}>
                      {b.title}（{getCheckStatusDisplay(b.status).label}）：{b.summary}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {commitError ? (
              <div
                className="cw-alert cw-alert-danger"
                role="alert"
                data-testid={commitError.isConflict ? 'review-conflict-alert' : 'review-commit-error'}
              >
                <strong>
                  {commitError.isConflict
                    ? `指纹已过期或写入租约冲突（${commitError.code}）`
                    : `提交失败（${commitError.code}）`}
                </strong>
                <span>{commitError.message}</span>
                {commitError.detail ? <span className="pa-mono">{commitError.detail}</span> : null}
                {commitError.isConflict ? (
                  <div>
                    <button
                      type="button"
                      className="cw-btn"
                      onClick={() => void fetchAllReviewData()}
                    >
                      刷新最新草稿
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {phase === 'committed' && commitResult ? (
              <div
                className="cw-alert cw-alert-pass"
                role="status"
                data-testid="review-committed-card"
              >
                <strong>✓ 已完成带指纹原子提交</strong>
                <span className="pa-mono">
                  新正式修订号：{commitResult.committedRevision}
                </span>
                <span className="pa-mono">
                  校验指纹：{commitResult.checksetFingerprint}
                </span>
                {commitResult.summary ? <span>{commitResult.summary}</span> : null}
                {commitResult.ragLesson ? (
                  <div style={{ marginTop: 6 }} data-testid="review-rag-lesson-box">
                    <button
                      type="button"
                      className="cw-btn"
                      onClick={() => {
                        void navigator.clipboard?.writeText(commitResult.ragLesson!.ragMarkdown)
                        setRagCopied(true)
                        setTimeout(() => setRagCopied(false), 1800)
                      }}
                    >
                      {ragCopied ? '✓ 已复制 AgentArts RAG 经验条目' : '复制 AgentArts RAG 经验条目 (Markdown)'}
                    </button>
                  </div>
                ) : null}
                {webhookView ? (
                  <div data-testid="review-webhook-status">
                    <strong>Webhook 状态：{webhookView.label}</strong>
                    {webhookView.detail ? (
                      <div className="pa-mono">{webhookView.detail}</div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : (
              <>
                {!data?.confirmationToken && !route.confirmationToken ? (
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span className="cw-kv-label">人工审批口令（CUNLIAN_APPROVAL_SECRET，提交时自动换取签核令牌）</span>
                    <input
                      type="password"
                      className="cw-input pa-mono"
                      placeholder="输入云端审批口令（留空则使用已有令牌）"
                      value={approvalInput}
                      onChange={(e) => setApprovalInput(e.target.value)}
                      disabled={committing || blockingChecks.length > 0}
                      data-testid="review-approval-secret-input"
                    />
                  </label>
                ) : null}

                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span className="cw-kv-label">可选工艺/评审经验备注（签核后自动沉淀为 AgentArts RAG 知识条目）</span>
                  <input
                    type="text"
                    className="cw-input"
                    placeholder="例如：铝壳体+钢轴在-40℃收紧端盖位置度至 IT7 精镗后 Cpk 达 1.42"
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    disabled={committing || blockingChecks.length > 0}
                    data-testid="review-note-input"
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span className="cw-kv-label">可选 HTTPS Webhook 回调地址（AgentArts 恢复通知）</span>
                  <input
                    type="url"
                    className="cw-input pa-mono"
                    placeholder="https://example.com/agentarts/callback"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    disabled={committing || blockingChecks.length > 0}
                  />
                  {webhookValidationError ? (
                    <span style={{ color: 'var(--fail)', fontSize: 11.5 }}>
                      {webhookValidationError}
                    </span>
                  ) : null}
                </label>

                <label className="cw-checkbox-row">
                  <input
                    type="checkbox"
                    checked={humanConfirmed}
                    onChange={(e) => setHumanConfirmed(e.target.checked)}
                    disabled={blockingChecks.length > 0 || phase !== 'ready' || committing}
                  />
                  <span>
                    我已核对三维模型、二维工程图、确定性检查结果与原文溯源，确认以当前检查集指纹正式提交此草稿
                  </span>
                </label>

                <button
                  type="button"
                  className="cw-btn cw-btn-primary"
                  disabled={!canCommit}
                  onClick={() => void handleCommitDraft()}
                >
                  {committing ? '正在提交…' : '确认并提交'}
                </button>
              </>
            )}
          </div>
        </aside>
      </main>
    </div>
  )
}

export function CloudReviewApp() {
  const [route, setRoute] = useState<ParsedReviewRoute>(() => parseReviewRoute(window.location))

  useEffect(() => {
    const sync = () => setRoute(parseReviewRoute(window.location))
    window.addEventListener('popstate', sync)
    window.addEventListener('hashchange', sync)
    return () => {
      window.removeEventListener('popstate', sync)
      window.removeEventListener('hashchange', sync)
    }
  }, [])

  const isHomeRoute =
    !route.matched &&
    (window.location.pathname === '/' || window.location.pathname === '/index.html') &&
    (!window.location.hash || window.location.hash === '#' || window.location.hash === '#/')

  if (isHomeRoute) {
    return (
      <ConsolePage
        onOpenReview={(projectId, draftRevision, apiKey) => {
          const query = apiKey ? `?apiKey=${encodeURIComponent(apiKey)}` : ''
          const nextUrl = `/review/${encodeURIComponent(projectId)}/${encodeURIComponent(draftRevision)}${query}`
          window.history.pushState(null, '', nextUrl)
          setRoute(parseReviewRoute(window.location))
        }}
      />
    )
  }

  return <ReviewPage route={route} />
}
