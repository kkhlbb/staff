import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react'
import type { ElectronTransport } from '../../../../transport/electronTransport'
import type { GdtWhatIfEdit } from '../../../../transport/types'
import type { StageAssemblyPatchRequest } from '../../assemblyRuntimeAdapter'
import { formatFcfCells, type DatumLetter } from '../../gdt3dMath'
import type {
  AiGdtDraftItem,
  AssemblyModelV1,
  DatumDefinition,
  EvidenceRef,
  FourWayHighlightTarget,
  GdtDisplayMode,
  GdtFeatureControl,
  GdtMaterialModifier,
  PickedFeatureGeometryKind,
  SimulationDiagnosticResult,
} from '../../assembly3dTypes'

function createUserAttestationEvidence(
  statement: string,
  fieldPath: string,
  sessionSeq: number,
): EvidenceRef {
  return {
    kind: 'user-attestation',
    actorId: 'workbench-user',
    at: new Date().toISOString(),
    sessionSeq,
    sessionLabel: '3D 装配工作台交互',
    statement,
    fieldPath,
  }
}

export interface UseAssemblyGdtStateOptions {
  readonly transport: ElectronTransport
  readonly projectId: string
  readonly baseRevision?: string | null
  readonly writerEpoch?: number
  readonly latestDraftRevisionRef: MutableRefObject<string | null>
  readonly initialAssembly3d?: AssemblyModelV1
  readonly initialDatums?: readonly DatumDefinition[]
  readonly initialGdtControls?: readonly GdtFeatureControl[]
  readonly initialAiGdtDrafts?: readonly AiGdtDraftItem[]
  readonly assemblyModelRef: MutableRefObject<AssemblyModelV1>
  readonly setAssemblyModel: Dispatch<SetStateAction<AssemblyModelV1>>
  readonly featureKindById: ReadonlyMap<string, PickedFeatureGeometryKind>
  readonly featureLabelById: ReadonlyMap<string, string>
  readonly hoveredFeatureId: string | null
  readonly focusFeatureById: (featureId: string) => void
  readonly onSetContextFeedback: (message: string | null) => void
  readonly onDraftRevisionUpdated?: (nextDraftRevision: string) => void
  readonly persistAssemblyPatch: (
    patch: Omit<StageAssemblyPatchRequest, 'projectId' | 'projectPath'>,
  ) => Promise<unknown>
  readonly toleranceOverrides: Readonly<Record<string, number>>
  readonly scheduleSimulationRefresh: (
    nextOverrides: Readonly<Record<string, number>>,
    nextControls: readonly GdtFeatureControl[],
    nextDatums: readonly DatumDefinition[],
    gdtEdits?: readonly GdtWhatIfEdit[],
    nextAssembly?: AssemblyModelV1,
  ) => void
  readonly setSimulationGdtWarnings: (
    warnings: NonNullable<SimulationDiagnosticResult['gdtWarnings']>,
  ) => void
}

export function useAssemblyGdtState({
  transport,
  projectId,
  baseRevision,
  writerEpoch,
  latestDraftRevisionRef,
  initialAssembly3d,
  initialDatums,
  initialGdtControls,
  initialAiGdtDrafts,
  assemblyModelRef,
  setAssemblyModel,
  featureKindById,
  featureLabelById,
  hoveredFeatureId,
  focusFeatureById,
  onSetContextFeedback,
  onDraftRevisionUpdated,
  persistAssemblyPatch,
  toleranceOverrides,
  scheduleSimulationRefresh,
  setSimulationGdtWarnings,
}: UseAssemblyGdtStateOptions) {
  const [datums, setDatums] = useState<readonly DatumDefinition[]>(() =>
    initialDatums ?? initialAssembly3d?.datums ?? [],
  )
  const [gdtControls, setGdtControls] = useState<readonly GdtFeatureControl[]>(() =>
    initialGdtControls ?? initialAssembly3d?.gdt ?? [],
  )
  const [gdtDisplayMode, setGdtDisplayMode] = useState<GdtDisplayMode>('smart')
  const [editingGdtId, setEditingGdtId] = useState<string | null>(null)
  const [fourWayTarget, setFourWayTarget] = useState<FourWayHighlightTarget | null>(null)
  const [hoveredGdtDraft, setHoveredGdtDraft] = useState<AiGdtDraftItem | null>(null)
  const [aiGdtDrafts, setAiGdtDrafts] = useState<readonly AiGdtDraftItem[]>(() =>
    initialAiGdtDrafts ?? [],
  )
  const [gdtDraftsFeedback, setGdtDraftsFeedback] = useState<string | null>(null)
  const [appliedGdtCount, setAppliedGdtCount] = useState<number>(0)
  const gdtSeqRef = useRef<number>(0)

  const syncAssemblyGdt = useCallback(
    (nextDatums: readonly DatumDefinition[], nextControls: readonly GdtFeatureControl[]) => {
      setDatums(nextDatums)
      setGdtControls(nextControls)
    },
    [],
  )

  const resetGdtState = useCallback(
    (
      nextDatums: readonly DatumDefinition[],
      nextControls: readonly GdtFeatureControl[],
      nextAiGdtDrafts: readonly AiGdtDraftItem[],
    ) => {
      setEditingGdtId(null)
      setFourWayTarget(null)
      setDatums(nextDatums)
      setGdtControls(nextControls)
      setAiGdtDrafts(nextAiGdtDrafts)
      setGdtDraftsFeedback(null)
      setAppliedGdtCount(0)
    },
    [],
  )

  const stageDatumToTransport = useCallback(
    async (
      items: readonly { readonly value: DatumDefinition; readonly evidence: readonly EvidenceRef[] }[],
      onFailure?: (message: string) => void,
    ) => {
      if (items.length === 0 || typeof transport.stageDatum !== 'function') return null
      gdtSeqRef.current += 1
      const seq = gdtSeqRef.current
      try {
        const res = await transport.stageDatum({
          projectId,
          expectedWriterEpoch: writerEpoch ?? 0,
          baseRevision: baseRevision ?? 'v1',
          expectedDraftRevision: latestDraftRevisionRef.current,
          idempotencyKey: `ui-stage-datum-${projectId}-${seq}-${items.map((i) => i.value.id).join(',')}`,
          items,
        })
        if (res.ok) {
          latestDraftRevisionRef.current = res.value.draftRevision
          onDraftRevisionUpdated?.(res.value.draftRevision)
          if (res.value.warnings.length > 0) {
            setSimulationGdtWarnings(res.value.warnings)
          }
        } else if (res.error.code === 'AUTH_REQUIRED') {
          onFailure?.('基准仅作本地预览：请先保存项目后再修改。')
        } else if (res.error.code === 'WRITER_REVOKED' || res.error.code === 'WRITER_HELD') {
          onFailure?.('基准仅作本地预览：项目正被其他客户端编辑，请稍后重试。')
        } else if (
          res.error.code !== 'BACKEND_UNAVAILABLE' &&
          res.error.code !== 'FEATURE_DISABLED'
        ) {
          onFailure?.(`基准保存失败：${res.error.message}`)
        }
        return res
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        onFailure?.(`基准暂存异常：${message}`)
        return null
      }
    },
    [
      transport,
      projectId,
      baseRevision,
      writerEpoch,
      latestDraftRevisionRef,
      onDraftRevisionUpdated,
      setSimulationGdtWarnings,
    ],
  )

  const stageGdtToTransport = useCallback(
    async (
      items: readonly {
        readonly value: GdtFeatureControl
        readonly evidence: readonly EvidenceRef[]
      }[],
      onFailure?: (message: string) => void,
    ) => {
      if (items.length === 0 || typeof transport.stageGdt !== 'function') return null
      gdtSeqRef.current += 1
      const seq = gdtSeqRef.current
      try {
        const res = await transport.stageGdt({
          projectId,
          expectedWriterEpoch: writerEpoch ?? 0,
          baseRevision: baseRevision ?? 'v1',
          expectedDraftRevision: latestDraftRevisionRef.current,
          idempotencyKey: `ui-stage-gdt-${projectId}-${seq}-${items.map((i) => i.value.id).join(',')}`,
          items,
        })
        if (res.ok) {
          latestDraftRevisionRef.current = res.value.draftRevision
          onDraftRevisionUpdated?.(res.value.draftRevision)
          if (res.value.warnings.length > 0) {
            setSimulationGdtWarnings(res.value.warnings)
          }
        } else if (res.error.code === 'AUTH_REQUIRED') {
          onFailure?.('GD&T 仅作本地预览：请先保存项目后再修改。')
        } else if (res.error.code === 'WRITER_REVOKED' || res.error.code === 'WRITER_HELD') {
          onFailure?.('GD&T 仅作本地预览：项目正被其他客户端编辑，请稍后重试。')
        } else if (
          res.error.code !== 'BACKEND_UNAVAILABLE' &&
          res.error.code !== 'FEATURE_DISABLED'
        ) {
          onFailure?.(`GD&T 保存失败：${res.error.message}`)
        }
        return res
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        onFailure?.(`GD&T 暂存异常：${message}`)
        return null
      }
    },
    [
      transport,
      projectId,
      baseRevision,
      writerEpoch,
      latestDraftRevisionRef,
      onDraftRevisionUpdated,
      setSimulationGdtWarnings,
    ],
  )

  const assignDatum = useCallback(
    (featureId: string, letter: DatumLetter) => {
      const nextDatum: DatumDefinition = {
        id: `datum-${letter}`,
        label: letter,
        featureId,
        ...(featureKindById.get(featureId) === 'cylindrical-hole-axis'
          ? { sizeToleranceQ: { lowerQ: -300, upperQ: 300 } }
          : {}),
      }
      const nextDatums = [...datums.filter((d) => d.label !== letter), nextDatum].sort((a, b) =>
        a.label.localeCompare(b.label),
      )
      setDatums(nextDatums)
      const nextAssembly: AssemblyModelV1 = {
        ...assemblyModelRef.current,
        datums: nextDatums,
      }
      setAssemblyModel(nextAssembly)
      const label = featureLabelById.get(featureId) ?? featureId
      onSetContextFeedback(`已将「${label}」设为装配基准 ${letter}。`)
      void persistAssemblyPatch({ datums: nextDatums })
      void stageDatumToTransport(
        [
          {
            value: nextDatum,
            evidence: [
              createUserAttestationEvidence(
                `将「${label}」设为装配基准 ${letter}`,
                `assembly3d.datums.${nextDatum.id}`,
                gdtSeqRef.current + 1,
              ),
            ],
          },
        ],
        onSetContextFeedback,
      )
      scheduleSimulationRefresh(toleranceOverrides, gdtControls, nextDatums, undefined, nextAssembly)
    },
    [
      datums,
      assemblyModelRef,
      setAssemblyModel,
      featureKindById,
      featureLabelById,
      onSetContextFeedback,
      persistAssemblyPatch,
      stageDatumToTransport,
      scheduleSimulationRefresh,
      toleranceOverrides,
      gdtControls,
    ],
  )

  const createGdtControl = useCallback(
    (control: GdtFeatureControl) => {
      const nextControls = [...gdtControls, control]
      setGdtControls(nextControls)
      const nextAssembly: AssemblyModelV1 = {
        ...assemblyModelRef.current,
        gdt: nextControls,
      }
      setAssemblyModel(nextAssembly)
      const summary = formatFcfCells(control, datums, featureKindById.get(control.featureId)).summaryText
      const label = featureLabelById.get(control.featureId) ?? control.featureId
      onSetContextFeedback(`已为「${label}」贴附 GD&T 框格 ${summary}。`)
      void persistAssemblyPatch({ gdt: nextControls })
      void stageGdtToTransport(
        [
          {
            value: control,
            evidence: [
              createUserAttestationEvidence(
                `为「${label}」贴附 GD&T 框格 ${summary}`,
                `assembly3d.gdt.${control.id}`,
                gdtSeqRef.current + 1,
              ),
            ],
          },
        ],
        onSetContextFeedback,
      )
      scheduleSimulationRefresh(toleranceOverrides, nextControls, datums, undefined, nextAssembly)
    },
    [
      gdtControls,
      datums,
      assemblyModelRef,
      setAssemblyModel,
      featureKindById,
      featureLabelById,
      onSetContextFeedback,
      persistAssemblyPatch,
      stageGdtToTransport,
      scheduleSimulationRefresh,
      toleranceOverrides,
    ],
  )

  const updateGdtControl = useCallback(
    (
      gdtId: string,
      patch: {
        readonly toleranceQ?: number
        readonly modifier?: GdtMaterialModifier
        readonly unequalProfileOuterFraction?: number
        readonly lowerSegment?: GdtFeatureControl['lowerSegment']
      },
    ) => {
      let updatedControl: GdtFeatureControl | null = null
      const nextControls = gdtControls.map((c) => {
        if (c.id !== gdtId) return c
        const next: GdtFeatureControl = {
          ...c,
          ...(patch.toleranceQ !== undefined ? { toleranceQ: patch.toleranceQ } : {}),
          ...(patch.modifier !== undefined ? { modifier: patch.modifier } : {}),
          ...(patch.unequalProfileOuterFraction !== undefined
            ? { unequalProfileOuterFraction: patch.unequalProfileOuterFraction }
            : {}),
          ...(patch.lowerSegment !== undefined ? { lowerSegment: patch.lowerSegment } : {}),
        }
        updatedControl = next
        return next
      })
      setGdtControls(nextControls)
      const nextAssembly: AssemblyModelV1 = {
        ...assemblyModelRef.current,
        gdt: nextControls,
      }
      setAssemblyModel(nextAssembly)
      void persistAssemblyPatch({ gdt: nextControls })
      if (updatedControl) {
        const controlToStage: GdtFeatureControl = updatedControl
        const label = featureLabelById.get(controlToStage.featureId) ?? controlToStage.featureId
        void stageGdtToTransport(
          [
            {
              value: controlToStage,
              evidence: [
                createUserAttestationEvidence(
                  `调整「${label}」GD&T 控制项 ${controlToStage.id}`,
                  `assembly3d.gdt.${controlToStage.id}`,
                  gdtSeqRef.current + 1,
                ),
              ],
            },
          ],
          onSetContextFeedback,
        )
      }
      const edits: GdtWhatIfEdit[] =
        patch.toleranceQ !== undefined || patch.modifier !== undefined
          ? [
              {
                gdtId,
                ...(patch.toleranceQ !== undefined ? { toleranceQ: patch.toleranceQ } : {}),
                ...(patch.modifier !== undefined ? { modifier: patch.modifier } : {}),
              },
            ]
          : []
      scheduleSimulationRefresh(toleranceOverrides, nextControls, datums, edits, nextAssembly)
    },
    [
      gdtControls,
      assemblyModelRef,
      setAssemblyModel,
      featureLabelById,
      persistAssemblyPatch,
      stageGdtToTransport,
      onSetContextFeedback,
      toleranceOverrides,
      datums,
      scheduleSimulationRefresh,
    ],
  )

  const deleteGdtControl = useCallback(
    (gdtId: string) => {
      const nextControls = gdtControls.filter((c) => c.id !== gdtId)
      setGdtControls(nextControls)
      const nextAssembly: AssemblyModelV1 = {
        ...assemblyModelRef.current,
        gdt: nextControls,
      }
      setAssemblyModel(nextAssembly)
      setEditingGdtId((prev) => (prev === gdtId ? null : prev))
      void persistAssemblyPatch({ gdt: nextControls })
      scheduleSimulationRefresh(toleranceOverrides, nextControls, datums, undefined, nextAssembly)
    },
    [
      gdtControls,
      assemblyModelRef,
      setAssemblyModel,
      persistAssemblyPatch,
      toleranceOverrides,
      datums,
      scheduleSimulationRefresh,
    ],
  )

  const toggleGdtDraft = useCallback((draftId: string) => {
    setAiGdtDrafts((prev) =>
      prev.map((item) =>
        item.id === draftId && !item.applied ? { ...item, selected: !item.selected } : item,
      ),
    )
  }, [])

  const applySelectedGdtDrafts = useCallback(() => {
    const toApply = aiGdtDrafts.filter((item) => item.selected && !item.applied)
    if (toApply.length === 0) return

    let nextDatums = [...datums]
    let nextControls = [...gdtControls]
    const datumItemsToStage: { readonly value: DatumDefinition; readonly evidence: readonly EvidenceRef[] }[] = []
    const gdtItemsToStage: { readonly value: GdtFeatureControl; readonly evidence: readonly EvidenceRef[] }[] = []

    for (const draft of toApply) {
      if (draft.draftKind === 'datum' && draft.datum) {
        nextDatums = [...nextDatums.filter((d) => d.label !== draft.datum!.label), draft.datum]
        datumItemsToStage.push({
          value: draft.datum,
          evidence:
            draft.evidenceRefs.length > 0
              ? draft.evidenceRefs
              : [
                  createUserAttestationEvidence(
                    `应用 AI 基准草案：${draft.title}`,
                    `assembly3d.datums.${draft.datum.id}`,
                    gdtSeqRef.current + 1,
                  ),
                ],
        })
      }
      if (draft.draftKind === 'gdt' && draft.gdt) {
        nextControls = [...nextControls.filter((g) => g.id !== draft.gdt!.id), draft.gdt]
        gdtItemsToStage.push({
          value: draft.gdt,
          evidence:
            draft.evidenceRefs.length > 0
              ? draft.evidenceRefs
              : [
                  createUserAttestationEvidence(
                    `应用 AI GD&T 草案：${draft.title}`,
                    `assembly3d.gdt.${draft.gdt.id}`,
                    gdtSeqRef.current + 1,
                  ),
                ],
        })
      }
    }

    setDatums(nextDatums)
    setGdtControls(nextControls)
    const nextAssembly: AssemblyModelV1 = {
      ...assemblyModelRef.current,
      datums: nextDatums,
      gdt: nextControls,
    }
    setAssemblyModel(nextAssembly)
    setAiGdtDrafts((prev) =>
      prev.map((item) => (item.selected && !item.applied ? { ...item, applied: true } : item)),
    )
    setAppliedGdtCount((prev) => prev + toApply.length)
    setHoveredGdtDraft(null)
    setGdtDraftsFeedback(`已确认并应用 ${toApply.length} 条 AI 建议基准/GD&T 草案。`)

    void persistAssemblyPatch({
      ...(datumItemsToStage.length > 0 ? { datums: nextDatums } : {}),
      ...(gdtItemsToStage.length > 0 ? { gdt: nextControls } : {}),
    })

    void (async () => {
      if (datumItemsToStage.length > 0) {
        await stageDatumToTransport(datumItemsToStage, setGdtDraftsFeedback)
      }
      if (gdtItemsToStage.length > 0) {
        await stageGdtToTransport(gdtItemsToStage, setGdtDraftsFeedback)
      }
    })()

    scheduleSimulationRefresh(toleranceOverrides, nextControls, nextDatums, undefined, nextAssembly)
  }, [
    aiGdtDrafts,
    datums,
    gdtControls,
    assemblyModelRef,
    setAssemblyModel,
    persistAssemblyPatch,
    stageDatumToTransport,
    stageGdtToTransport,
    scheduleSimulationRefresh,
    toleranceOverrides,
  ])

  const gdtPreviewControls = useMemo(
    () => (hoveredGdtDraft?.draftKind === 'gdt' && hoveredGdtDraft.gdt ? [hoveredGdtDraft.gdt] : []),
    [hoveredGdtDraft],
  )
  const gdtPreviewDatums = useMemo(
    () =>
      hoveredGdtDraft?.draftKind === 'datum' && hoveredGdtDraft.datum ? [hoveredGdtDraft.datum] : [],
    [hoveredGdtDraft],
  )

  const goldenPulseFeatureIds = useMemo(() => {
    const set = new Set<string>()
    if (hoveredFeatureId) set.add(hoveredFeatureId)
    if (fourWayTarget?.featureId) set.add(fourWayTarget.featureId)
    if (hoveredGdtDraft?.featureId) set.add(hoveredGdtDraft.featureId)
    return set
  }, [hoveredFeatureId, fourWayTarget, hoveredGdtDraft])

  const goldenPulseGdtIds = useMemo(() => {
    const set = new Set<string>()
    if (fourWayTarget?.gdtId) set.add(fourWayTarget.gdtId)
    if (editingGdtId) set.add(editingGdtId)
    return set
  }, [fourWayTarget, editingGdtId])

  const handleSelectGdtCallout = useCallback(
    (gdtId: string | null) => {
      setEditingGdtId(gdtId)
      if (!gdtId) return
      const found = gdtControls.find((c) => c.id === gdtId)
      if (found) {
        setFourWayTarget({ featureId: found.featureId, gdtId: found.id })
        focusFeatureById(found.featureId)
      }
    },
    [gdtControls, focusFeatureById],
  )

  const clearEditingGdt = useCallback(() => {
    setEditingGdtId(null)
  }, [])

  return {
    datums,
    gdtControls,
    gdtPreviewControls,
    gdtPreviewDatums,
    gdtDisplayMode,
    setGdtDisplayMode,
    editingGdtId,
    handleSelectGdtCallout,
    goldenPulseFeatureIds,
    goldenPulseGdtIds,
    fourWayTarget,
    setFourWayTarget,
    assignDatum,
    createGdtControl,
    updateGdtControl,
    deleteGdtControl,
    aiGdtDrafts,
    appliedGdtCount,
    gdtDraftsFeedback,
    toggleGdtDraft,
    applySelectedGdtDrafts,
    hoveredGdtDraft,
    setHoveredGdtDraft,
    syncAssemblyGdt,
    resetGdtState,
    clearEditingGdt,
  }
}
