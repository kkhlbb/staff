import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Transport } from '../../../transport/types'
import type {
  AiPhysicsDraftItem,
  AssemblyModelV1,
  AssemblyPhysicsSpec,
  CompliantModelSpec,
  CompliantSimulationSummary,
  DeformationViewMode,
  EvidenceRef,
  MaterialSpec,
  MicMatrixPayloadV1,
  PartDisplacementField,
  PartMesh,
  PhysicsPatch,
  SimulationDiagnosticResult,
} from '../assembly3dTypes'
import {
  applyAssemblySolverResult,
  callRunAssemblySolver,
  callStageAssemblyPatch,
  hasAssemblyRuntimeMethod,
} from '../assemblyRuntimeAdapter'
import {
  collectCompliantPartIds,
  computeLocalCompliantDiagnostics,
} from '../physics3dMath'

export interface UsePhysicsM4f1Options {
  readonly transport: Transport
  readonly enabled: boolean
  readonly projectId: string
  readonly projectPath?: string | null
  readonly assembly?: AssemblyModelV1 | null
  readonly baseRevision?: string | null
  readonly draftRevision: string | null
  readonly writerEpoch?: number
  readonly partMeshes: readonly PartMesh[]
  readonly baseSimulationResult: SimulationDiagnosticResult | null
  readonly initialPhysics?: AssemblyPhysicsSpec
  readonly hasExplicitAssembly?: boolean
  readonly initialAiPhysicsDrafts?: readonly AiPhysicsDraftItem[]
  readonly initialDisplacementFields?: readonly PartDisplacementField[]
  readonly onSetContextFeedback: (message: string | null) => void
  readonly onDraftRevisionUpdated?: (nextDraftRevision: string) => void
}

function createPhysicsEvidence(
  statement: string,
  fieldPath: string,
  sessionSeq: number,
): EvidenceRef {
  return {
    kind: 'user-attestation',
    actorId: 'workbench-user',
    at: new Date().toISOString(),
    sessionSeq,
    sessionLabel: '柔性形变配置交互',
    statement,
    fieldPath,
  }
}

/**
 * Encapsulates all M4F1 compliant deformation state, transport calls (`stagePhysics`,
 * `importMicMatrix`, `analyzeCompliantStackup`), 3D heatmap/animation view state,
 * rigid-vs-compliant comparison, and AI physics drafts — keeping
 * `ProjectAgentM1Workbench.tsx` strictly < 800 lines.
 */
export function usePhysicsM4f1({
  transport,
  enabled,
  projectId,
  projectPath = null,
  assembly = null,
  baseRevision,
  draftRevision,
  writerEpoch,
  partMeshes,
  baseSimulationResult,
  initialPhysics,
  hasExplicitAssembly = false,
  initialAiPhysicsDrafts,
  initialDisplacementFields,
  onSetContextFeedback,
  onDraftRevisionUpdated,
}: UsePhysicsM4f1Options) {
  const resolvedInitialPhysics = initialPhysics

  const [physicsSpec, setPhysicsSpec] = useState<AssemblyPhysicsSpec | undefined>(() =>
    resolvedInitialPhysics,
  )
  const [userEditedPhysics, setUserEditedPhysics] = useState<boolean>(
    () => initialPhysics !== undefined,
  )
  const [includeCompliant, setIncludeCompliant] = useState<boolean>(() => {
    const src = resolvedInitialPhysics
    return Boolean(
      src &&
        src.enabled !== false &&
        ((src.compliantModels?.length ?? 0) > 0 || Boolean(src.micMatrixRef)),
    )
  })
  const [deformationMode, setDeformationMode] = useState<DeformationViewMode>('nominal')
  const [exaggerationScale, setExaggerationScale] = useState<number>(25)
  const [transportSummary, setTransportSummary] = useState<CompliantSimulationSummary | null>(null)
  const [transportFields, setTransportFields] = useState<readonly PartDisplacementField[] | null>(
    () => (initialDisplacementFields ? [...initialDisplacementFields] : null),
  )
  const [compliantComputing, setCompliantComputing] = useState(false)

  // AI Physics Drafts state (populated only from explicit props or real agent drafts)
  const [aiPhysicsDrafts, setAiPhysicsDrafts] = useState<readonly AiPhysicsDraftItem[]>(() =>
    initialAiPhysicsDrafts ?? [],
  )
  const [appliedPhysicsCount, setAppliedPhysicsCount] = useState<number>(0)
  const [physicsDraftsFeedback, setPhysicsDraftsFeedback] = useState<string | null>(null)
  const [hoveredPhysicsDraft, setHoveredPhysicsDraft] = useState<AiPhysicsDraftItem | null>(null)

  const seqRef = useRef(0)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latestDraftRevRef = useRef<string | null>(draftRevision)
  const prevProjectKeyRef = useRef<string>(`${projectId}:${hasExplicitAssembly ? '1' : '0'}:${Boolean(initialPhysics)}`)

  useEffect(() => {
    latestDraftRevRef.current = draftRevision
  }, [draftRevision])

  useEffect(() => {
    const nextKey = `${projectId}:${hasExplicitAssembly ? '1' : '0'}:${Boolean(initialPhysics)}`
    if (prevProjectKeyRef.current === nextKey) return
    prevProjectKeyRef.current = nextKey
    setPhysicsSpec(resolvedInitialPhysics)
    setUserEditedPhysics(initialPhysics !== undefined)
    setIncludeCompliant(
      Boolean(
        resolvedInitialPhysics &&
          resolvedInitialPhysics.enabled !== false &&
          ((resolvedInitialPhysics.compliantModels?.length ?? 0) > 0 ||
            Boolean(resolvedInitialPhysics.micMatrixRef)),
      ),
    )
    setDeformationMode('nominal')
    setTransportSummary(null)
    setTransportFields(initialDisplacementFields ? [...initialDisplacementFields] : null)
    setAiPhysicsDrafts(initialAiPhysicsDrafts ?? [])
    setAppliedPhysicsCount(0)
    setPhysicsDraftsFeedback(null)
  }, [projectId, hasExplicitAssembly, initialPhysics, resolvedInitialPhysics, initialDisplacementFields, initialAiPhysicsDrafts])

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [])

  const compliantPartIds = useMemo(
    () => (enabled ? collectCompliantPartIds(physicsSpec) : new Set<string>()),
    [enabled, physicsSpec],
  )

  const localComputed = useMemo(
    () =>
      baseSimulationResult
        ? computeLocalCompliantDiagnostics(
            baseSimulationResult,
            partMeshes,
            enabled ? physicsSpec : undefined,
            includeCompliant,
          )
        : null,
    [baseSimulationResult, partMeshes, enabled, physicsSpec, includeCompliant],
  )

  const effectiveSummary: CompliantSimulationSummary | undefined =
    transportSummary ?? localComputed?.summary

  const effectiveSimulationResult: SimulationDiagnosticResult | undefined = useMemo(() => {
    if (!baseSimulationResult) return undefined
    if (!enabled) return baseSimulationResult
    if (!transportSummary) {
      if (baseSimulationResult.source === 'transport' && !userEditedPhysics) {
        return {
          ...baseSimulationResult,
          ...(localComputed ? { compliantSummary: localComputed.summary } : {}),
          includeCompliant,
        }
      }
      return localComputed?.result ?? baseSimulationResult
    }

    const activeMetrics = includeCompliant
      ? transportSummary.compliantResult
      : transportSummary.rigidBaseline
    const activeCpk = activeMetrics.cpk ?? baseSimulationResult.cpk
    const activeStatus: SimulationDiagnosticResult['status'] =
      activeCpk >= 1.33 ? 'pass' : activeCpk >= 1.0 ? 'warn' : 'fail'

    return {
      ...baseSimulationResult,
      meanMm: (activeMetrics.threeSigmaIntervalMm[0] + activeMetrics.threeSigmaIntervalMm[1]) / 2,
      sigmaMm: Math.max(
        1e-6,
        (activeMetrics.threeSigmaIntervalMm[1] - activeMetrics.threeSigmaIntervalMm[0]) / 6,
      ),
      threeSigmaLowMm: activeMetrics.threeSigmaIntervalMm[0],
      threeSigmaHighMm: activeMetrics.threeSigmaIntervalMm[1],
      cpk: activeCpk,
      ppm: activeMetrics.ppm,
      status: activeStatus,
      compliantSummary: transportSummary,
      includeCompliant,
      source: 'transport',
    }
  }, [enabled, baseSimulationResult, transportSummary, localComputed, includeCompliant, userEditedPhysics])

  const displacementFields: readonly PartDisplacementField[] = useMemo(() => {
    if (!enabled) return []
    if (!includeCompliant) return []
    if (transportFields && transportFields.length > 0) return transportFields
    return localComputed?.displacementFields ?? []
  }, [enabled, includeCompliant, transportFields, localComputed])

  const scheduleCompliantAnalysis = useCallback(
    (whatIfPatch?: PhysicsPatch) => {
      if (!enabled) return
      if (debounceRef.current) clearTimeout(debounceRef.current)
      const hasSolverRuntime = hasAssemblyRuntimeMethod(transport, 'runAssemblySolver')
      if (!hasSolverRuntime && typeof transport.analyzeCompliantStackup !== 'function') {
        setTransportSummary(null)
        return
      }
      setCompliantComputing(true)
      seqRef.current += 1
      const callSeq = seqRef.current

      debounceRef.current = setTimeout(() => {
        debounceRef.current = null
        const activeDraftRevision = latestDraftRevRef.current ?? draftRevision ?? 'draft-1'

        const runLegacyCompliant = () => {
          if (typeof transport.analyzeCompliantStackup !== 'function') {
            setCompliantComputing(false)
            setTransportSummary(null)
            return
          }
          void transport
            .analyzeCompliantStackup({
              projectId,
              draftRevision: activeDraftRevision,
              expectedWriterEpoch: writerEpoch ?? 0,
              monteCarlo: {
                distribution: 'normal',
                seed: 20261126,
                samples: 10000,
              },
              ...(whatIfPatch ? { whatIf: whatIfPatch } : {}),
            })
            .then((res) => {
              if (callSeq !== seqRef.current) return
              setCompliantComputing(false)
              if (res.ok) {
                setTransportSummary(res.value.summary)
                setTransportFields(res.value.displacementFields)
              } else {
                setTransportSummary(null)
              }
            })
            .catch(() => {
              if (callSeq !== seqRef.current) return
              setCompliantComputing(false)
              setTransportSummary(null)
            })
        }

        // Track 3: Prefer real runAssemblySolver when available
        if (hasSolverRuntime) {
          const mergedPhysics: AssemblyPhysicsSpec | undefined = whatIfPatch
            ? { ...(physicsSpec ?? {}), ...whatIfPatch }
            : physicsSpec
          void callRunAssemblySolver(transport, {
            projectId,
            projectPath,
            assembly,
            samples: 10000,
            seed: 20261126,
            ...(mergedPhysics ? { physics: mergedPhysics } : {}),
          })
            .then((res) => {
              if (callSeq !== seqRef.current) return
              if (res?.ok) {
                setCompliantComputing(false)
                const applied = applyAssemblySolverResult(baseSimulationResult, res)
                if (applied.compliantSummary) {
                  setTransportSummary(applied.compliantSummary)
                }
                if (applied.displacementFields) {
                  setTransportFields(applied.displacementFields)
                }
                return
              }
              if (!res || res.code === 'BACKEND_UNAVAILABLE' || res.code === 'SOLVER_FAILED') {
                runLegacyCompliant()
                return
              }
              setCompliantComputing(false)
              setTransportSummary(null)
            })
            .catch(() => {
              if (callSeq !== seqRef.current) return
              if (typeof transport.analyzeCompliantStackup === 'function') {
                runLegacyCompliant()
                return
              }
              setCompliantComputing(false)
              setTransportSummary(null)
            })
          return
        }

        runLegacyCompliant()
      }, 40)
    },
    [enabled, transport, projectId, projectPath, assembly, physicsSpec, baseSimulationResult, draftRevision, writerEpoch],
  )

  const stagePhysicsPatch = useCallback(
    async (
      patch: PhysicsPatch,
      evidenceByField: Readonly<Record<string, readonly EvidenceRef[]>>,
      feedbackPrefix: string,
      onFeedback?: (msg: string) => void,
    ) => {
      const notify = onFeedback ?? onSetContextFeedback
      let persistedViaAssemblyPatch = false
      if (hasAssemblyRuntimeMethod(transport, 'stageAssemblyPatch')) {
        const patchRes = await callStageAssemblyPatch(transport, {
          projectId,
          projectPath,
          physics: patch,
        })
        if (patchRes?.ok) {
          persistedViaAssemblyPatch = true
          if (patchRes.draftRevision) {
            latestDraftRevRef.current = patchRes.draftRevision
            onDraftRevisionUpdated?.(patchRes.draftRevision)
          }
        }
      }
      if (typeof transport.stagePhysics !== 'function') {
        notify(
          persistedViaAssemblyPatch
            ? `${feedbackPrefix}（已写入项目草稿）。`
            : `${feedbackPrefix}（仅本地预览，后端未连接）。`,
        )
        scheduleCompliantAnalysis(patch)
        return
      }
      seqRef.current += 1
      const seq = seqRef.current
      try {
        const res = await transport.stagePhysics({
          projectId,
          expectedWriterEpoch: writerEpoch ?? 0,
          baseRevision: baseRevision ?? 'v1',
          expectedDraftRevision: latestDraftRevRef.current,
          idempotencyKey: `ui-stage-physics-${projectId}-${seq}`,
          physics: patch,
          evidenceByField,
        })
        if (res.ok) {
          latestDraftRevRef.current = res.value.draftRevision
          onDraftRevisionUpdated?.(res.value.draftRevision)
          setPhysicsSpec(res.value.physics)
          notify(`${feedbackPrefix}（已写入草稿 ${res.value.draftRevision}）。`)
        } else if (persistedViaAssemblyPatch) {
          notify(`${feedbackPrefix}（已写入项目草稿）。`)
        } else if (res.error.code === 'AUTH_REQUIRED') {
          notify('柔性配置仅作本地预览：请先保存项目后再修改。')
        } else if (res.error.code === 'WRITER_REVOKED' || res.error.code === 'WRITER_HELD') {
          notify('柔性配置仅作本地预览：项目正被其他客户端编辑，请稍后重试。')
        } else if (
          res.error.code === 'BACKEND_UNAVAILABLE' ||
          res.error.code === 'FEATURE_DISABLED'
        ) {
          notify(`${feedbackPrefix}（仅本地预览，服务未连接）。`)
        } else {
          notify(`柔性配置保存失败：${res.error.message}`)
        }
      } catch (err) {
        if (persistedViaAssemblyPatch) {
          notify(`${feedbackPrefix}（已写入项目草稿）。`)
        } else {
          const msg = err instanceof Error ? err.message : String(err)
          notify(`柔性配置暂存异常（仅保留本地预览）：${msg}`)
        }
      }
      scheduleCompliantAnalysis(patch)
    },
    [
      transport,
      projectId,
      projectPath,
      baseRevision,
      writerEpoch,
      onSetContextFeedback,
      onDraftRevisionUpdated,
      scheduleCompliantAnalysis,
    ],
  )

  const savePartPhysics = useCallback(
    (params: {
      readonly partId: string
      readonly partName: string
      readonly material: MaterialSpec
      readonly models: readonly CompliantModelSpec[]
    }) => {
      const prevMaterials = (physicsSpec?.materials ?? []).filter((m) => m.partId !== params.partId)
      const prevModels = (physicsSpec?.compliantModels ?? []).filter((m) =>
        m.kind === 'thermal-expansion' ? !m.partIds.includes(params.partId) : m.partId !== params.partId,
      )
      const nextMaterials = [...prevMaterials, params.material]
      const nextModels = [...prevModels, ...params.models]
      const nextPatch: PhysicsPatch = {
        enabled: true,
        materials: nextMaterials,
        compliantModels: nextModels,
      }
      setPhysicsSpec((prev) => ({
        ...prev,
        ...nextPatch,
      }))
      setUserEditedPhysics(true)
      setIncludeCompliant(true)
      setTransportSummary(null)

      const ev = createPhysicsEvidence(
        `为「${params.partName}」配置材料 ${params.material.name ?? params.material.presetId ?? '自定义'} 与 ${params.models.length} 项柔性模型`,
        `/materials/${params.partId}`,
        seqRef.current + 1,
      )
      void stagePhysicsPatch(
        nextPatch,
        {
          '/materials': [ev],
          '/compliantModels': [ev],
        },
        `已保存「${params.partName}」柔性形变配置`,
      )
    },
    [physicsSpec, stagePhysicsPatch],
  )

  const importMicMatrix = useCallback(
    async (params: { readonly fileName: string; readonly payload: MicMatrixPayloadV1 }) => {
      const ev = createPhysicsEvidence(
        `导入 MIC 影响系数矩阵 ${params.fileName}（零件 ${params.payload.partId}）`,
        '/micMatrixRef',
        seqRef.current + 1,
      )
      let persistedViaAssemblyPatch = false
      let persistedMicRef: string | undefined
      if (hasAssemblyRuntimeMethod(transport, 'stageAssemblyPatch')) {
        const patchRes = await callStageAssemblyPatch(transport, {
          projectId,
          projectPath,
          physics: { enabled: true },
          micAttachments: [{ fileName: params.fileName, payload: params.payload }],
        })
        if (patchRes?.ok) {
          persistedViaAssemblyPatch = true
          persistedMicRef = patchRes.assembly?.physics?.micMatrixRef
          if (patchRes.draftRevision) {
            latestDraftRevRef.current = patchRes.draftRevision
            onDraftRevisionUpdated?.(patchRes.draftRevision)
          }
        }
      }
      if (typeof transport.importMicMatrix !== 'function') {
        const localRef = persistedMicRef ?? `mic-local-${params.payload.partId}`
        setPhysicsSpec((prev) => ({ ...prev, enabled: true, micMatrixRef: localRef }))
        setIncludeCompliant(true)
        onSetContextFeedback(
          persistedViaAssemblyPatch
            ? `已导入并保存 MIC 影响系数矩阵：${params.fileName}。`
            : `已在本地预览载入 MIC 影响系数矩阵：${params.fileName}（未写入后端）。`,
        )
        scheduleCompliantAnalysis()
        return
      }

      seqRef.current += 1
      const seq = seqRef.current
      try {
        const res = await transport.importMicMatrix({
          projectId,
          expectedWriterEpoch: writerEpoch ?? 0,
          baseRevision: baseRevision ?? 'v1',
          expectedDraftRevision: latestDraftRevRef.current,
          idempotencyKey: `ui-import-mic-${projectId}-${seq}`,
          fileName: params.fileName,
          payload: params.payload,
          evidence: [ev],
        })
        if (res.ok) {
          latestDraftRevRef.current = res.value.draftRevision
          onDraftRevisionUpdated?.(res.value.draftRevision)
          setPhysicsSpec((prev) => ({
            ...prev,
            enabled: true,
            micMatrixRef: res.value.attachment.revisionId,
          }))
          setIncludeCompliant(true)
          onSetContextFeedback(
            `已导入 MIC 影响系数矩阵「${params.fileName}」（草稿 ${res.value.draftRevision}）。`,
          )
          scheduleCompliantAnalysis()
        } else if (persistedViaAssemblyPatch) {
          setPhysicsSpec((prev) => ({
            ...prev,
            enabled: true,
            micMatrixRef: persistedMicRef ?? `mic-local-${params.payload.partId}`,
          }))
          setIncludeCompliant(true)
          onSetContextFeedback(`已导入并保存 MIC 影响系数矩阵「${params.fileName}」。`)
          scheduleCompliantAnalysis()
        } else if (res.error.code === 'AUTH_REQUIRED') {
          onSetContextFeedback('MIC 矩阵未保存：请先保存项目后再修改。')
        } else if (res.error.code === 'WRITER_REVOKED' || res.error.code === 'WRITER_HELD') {
          onSetContextFeedback('MIC 矩阵未保存：项目正被其他客户端编辑，请稍后重试。')
        } else if (
          res.error.code === 'BACKEND_UNAVAILABLE' ||
          res.error.code === 'FEATURE_DISABLED'
        ) {
          setPhysicsSpec((prev) => ({
            ...prev,
            enabled: true,
            micMatrixRef: `mic-local-${params.payload.partId}`,
          }))
          setIncludeCompliant(true)
          onSetContextFeedback(
            `已在本地预览载入 MIC 影响系数矩阵：${params.fileName}（仅本地预览，未保存）。`,
          )
          scheduleCompliantAnalysis()
        } else {
          onSetContextFeedback(`MIC 矩阵导入失败：${res.error.message}`)
        }
      } catch (err) {
        if (persistedViaAssemblyPatch) {
          setPhysicsSpec((prev) => ({
            ...prev,
            enabled: true,
            micMatrixRef: persistedMicRef ?? `mic-local-${params.payload.partId}`,
          }))
          setIncludeCompliant(true)
          onSetContextFeedback(`已导入并保存 MIC 影响系数矩阵「${params.fileName}」。`)
          scheduleCompliantAnalysis()
        } else {
          const msg = err instanceof Error ? err.message : String(err)
          onSetContextFeedback(`MIC 矩阵导入异常：${msg}`)
        }
      }
    },
    [
      transport,
      projectId,
      projectPath,
      baseRevision,
      writerEpoch,
      onSetContextFeedback,
      onDraftRevisionUpdated,
      scheduleCompliantAnalysis,
    ],
  )

  const toggleIncludeCompliant = useCallback(
    (next: boolean) => {
      setUserEditedPhysics(true)
      setIncludeCompliant(next)
      if (!next) {
        setDeformationMode('nominal')
      }
      scheduleCompliantAnalysis({ enabled: next })
    },
    [scheduleCompliantAnalysis],
  )

  const togglePhysicsDraft = useCallback((draftId: string) => {
    setAiPhysicsDrafts((prev) =>
      prev.map((item) =>
        item.id === draftId && !item.applied ? { ...item, selected: !item.selected } : item,
      ),
    )
  }, [])

  const applySelectedPhysicsDrafts = useCallback(() => {
    const toApply = aiPhysicsDrafts.filter((item) => item.selected && !item.applied)
    if (toApply.length === 0) return

    let nextMaterials = [...(physicsSpec?.materials ?? [])]
    let nextModels = [...(physicsSpec?.compliantModels ?? [])]
    const evidenceList: EvidenceRef[] = []

    for (const draft of toApply) {
      for (const mat of draft.physicsPatch.materials ?? []) {
        nextMaterials = [...nextMaterials.filter((m) => m.partId !== mat.partId), mat]
      }
      for (const model of draft.physicsPatch.compliantModels ?? []) {
        nextModels = [...nextModels.filter((m) => m.id !== model.id), model]
      }
      if (draft.evidenceRefs.length > 0) {
        evidenceList.push(...draft.evidenceRefs)
      } else {
        evidenceList.push(
          createPhysicsEvidence(`应用 AI 柔性草案：${draft.title}`, '/compliantModels', seqRef.current + 1),
        )
      }
    }

    const mergedPatch: PhysicsPatch = {
      enabled: true,
      materials: nextMaterials,
      compliantModels: nextModels,
    }
    setPhysicsSpec((prev) => ({ ...prev, ...mergedPatch }))
    setIncludeCompliant(true)
    setTransportSummary(null)
    setAiPhysicsDrafts((prev) =>
      prev.map((item) => (item.selected && !item.applied ? { ...item, applied: true } : item)),
    )
    setAppliedPhysicsCount((prev) => prev + toApply.length)
    setHoveredPhysicsDraft(null)
    setPhysicsDraftsFeedback(`已确认并应用 ${toApply.length} 条 AI 建议柔性形变草案。`)

    void stagePhysicsPatch(
      mergedPatch,
      { '/materials': evidenceList, '/compliantModels': evidenceList },
      `已确认并应用 ${toApply.length} 条 AI 建议柔性形变草案`,
      setPhysicsDraftsFeedback,
    )
  }, [aiPhysicsDrafts, physicsSpec, stagePhysicsPatch])

  return {
    physicsSpec,
    compliantPartIds,
    includeCompliant,
    toggleIncludeCompliant,
    deformationMode,
    setDeformationMode,
    exaggerationScale,
    setExaggerationScale,
    displacementFields,
    compliantSummary: effectiveSummary,
    simulationResult: effectiveSimulationResult,
    compliantComputing,
    scheduleCompliantAnalysis,
    savePartPhysics,
    importMicMatrix,
    aiPhysicsDrafts,
    appliedPhysicsCount,
    physicsDraftsFeedback,
    hoveredPhysicsDraft,
    setHoveredPhysicsDraft,
    togglePhysicsDraft,
    applySelectedPhysicsDrafts,
    canvasBundle: {
      physicsSpec,
      compliantPartIds,
      displacementFields,
      deformationMode,
      onChangeDeformationMode: setDeformationMode,
      exaggerationScale,
      onChangeExaggerationScale: setExaggerationScale,
      onSavePhysics: savePartPhysics,
      onImportMicMatrix: importMicMatrix,
    },
  }
}
