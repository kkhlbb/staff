import {
  useCallback,
  useEffect,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react'
import type { ElectronTransport } from '../../../../transport/electronTransport'
import type { GdtWhatIfEdit } from '../../../../transport/types'
import { formatHumanReadableFeatureLabel } from '../../assembly3dMath'
import {
  buildAssemblyMateFromDraft,
  callSuggestAssemblyMates,
  normalizeRuntimeMateDrafts,
  type StageAssemblyPatchRequest,
} from '../../assemblyRuntimeAdapter'
import type { DatumLetter } from '../../gdt3dMath'
import type {
  AiMateDraftItem,
  AssemblyFeatureSelectionItem,
  AssemblyMate,
  AssemblyModelV1,
  ContextPillActionId,
  DatumDefinition,
  GdtFeatureControl,
  MeasurementSpec,
} from '../../assembly3dTypes'

export interface UseAssemblyMateActionsOptions {
  readonly transport: ElectronTransport
  readonly projectId: string
  readonly projectPath: string | null
  readonly feature3dAssemblyM1: boolean
  readonly hasSuggestMatesRuntime: boolean
  readonly initialAiMateDrafts?: readonly AiMateDraftItem[]
  readonly assemblyModel: AssemblyModelV1
  readonly assemblyModelRef: MutableRefObject<AssemblyModelV1>
  readonly setAssemblyModel: Dispatch<SetStateAction<AssemblyModelV1>>
  readonly featureLabelById: ReadonlyMap<string, string>
  readonly selectedAssemblyItems: readonly AssemblyFeatureSelectionItem[]
  readonly additivePickMode: boolean
  readonly setAdditivePickMode: Dispatch<SetStateAction<boolean>>
  readonly assignDatum: (featureId: string, letter: DatumLetter) => void
  readonly onSetContextFeedback: (message: string | null) => void
  readonly onBringTextToChat: (promptText: string) => void
  readonly persistAssemblyPatch: (
    patch: Omit<StageAssemblyPatchRequest, 'projectId' | 'projectPath'>,
  ) => Promise<unknown>
  readonly toleranceOverrides: Readonly<Record<string, number>>
  readonly gdtControls: readonly GdtFeatureControl[]
  readonly datums: readonly DatumDefinition[]
  readonly scheduleSimulationRefresh: (
    nextOverrides: Readonly<Record<string, number>>,
    nextControls: readonly GdtFeatureControl[],
    nextDatums: readonly DatumDefinition[],
    gdtEdits?: readonly GdtWhatIfEdit[],
    nextAssembly?: AssemblyModelV1,
  ) => void
}

export function useAssemblyMateActions({
  transport,
  projectId,
  projectPath,
  feature3dAssemblyM1,
  hasSuggestMatesRuntime,
  initialAiMateDrafts,
  assemblyModel,
  assemblyModelRef,
  setAssemblyModel,
  featureLabelById,
  selectedAssemblyItems,
  additivePickMode,
  setAdditivePickMode,
  assignDatum,
  onSetContextFeedback,
  onBringTextToChat,
  persistAssemblyPatch,
  toleranceOverrides,
  gdtControls,
  datums,
  scheduleSimulationRefresh,
}: UseAssemblyMateActionsOptions) {
  const [aiMateDrafts, setAiMateDrafts] = useState<readonly AiMateDraftItem[]>(() =>
    initialAiMateDrafts ?? [],
  )
  const [mateDraftsFeedback, setMateDraftsFeedback] = useState<string | null>(null)
  const appliedMatesCount = assemblyModel.mates.length

  const resetMateDrafts = useCallback((nextDrafts: readonly AiMateDraftItem[]) => {
    setAiMateDrafts(nextDrafts)
    setMateDraftsFeedback(null)
  }, [])

  const refreshMateDrafts = useCallback(async () => {
    if (!feature3dAssemblyM1 || !hasSuggestMatesRuntime) return
    const res = await callSuggestAssemblyMates(transport, {
      projectId,
      projectPath,
    })
    if (res?.ok) {
      setAiMateDrafts(normalizeRuntimeMateDrafts(res.drafts, featureLabelById))
    }
  }, [feature3dAssemblyM1, hasSuggestMatesRuntime, transport, projectId, projectPath, featureLabelById])

  // Track 3: Load real mate drafts from suggestAssemblyMates when available
  useEffect(() => {
    if (!feature3dAssemblyM1 || !hasSuggestMatesRuntime || initialAiMateDrafts !== undefined) return
    let active = true
    void callSuggestAssemblyMates(transport, {
      projectId,
      projectPath,
    }).then((res) => {
      if (!active || !res?.ok) return
      setAiMateDrafts(normalizeRuntimeMateDrafts(res.drafts, featureLabelById))
    })
    return () => {
      active = false
    }
  }, [
    feature3dAssemblyM1,
    hasSuggestMatesRuntime,
    initialAiMateDrafts,
    transport,
    projectId,
    projectPath,
    featureLabelById,
  ])

  const toggleMateDraft = useCallback((draftId: string) => {
    setAiMateDrafts((prev) =>
      prev.map((item) =>
        item.id === draftId && !item.applied ? { ...item, selected: !item.selected } : item,
      ),
    )
  }, [])

  const executeContextAction = useCallback(
    (actionId: ContextPillActionId) => {
      if (selectedAssemblyItems.length === 0) return
      const labels = selectedAssemblyItems.map(formatHumanReadableFeatureLabel)

      switch (actionId) {
        case 'set-datum':
          assignDatum(selectedAssemblyItems[0].featureId, 'A')
          return
        case 'add-second-feature':
          setAdditivePickMode((prev) => !prev)
          onSetContextFeedback(
            !additivePickMode
              ? '请点击 3D 画布中的第二个特征以完成双选。'
              : '已退出加选模式。',
          )
          return
        case 'create-face-contact':
        case 'create-coaxial':
        case 'create-distance-align': {
          if (selectedAssemblyItems.length < 2) return
          const f0 = selectedAssemblyItems[0].featureId
          const f1 = selectedAssemblyItems[1].featureId
          const mateKind =
            actionId === 'create-face-contact'
              ? 'face-contact'
              : actionId === 'create-coaxial'
                ? 'coaxial'
                : 'distance'
          const mateId = `mate-${mateKind}-${assemblyModelRef.current.mates.length + 1}`
          const newMate: AssemblyMate =
            mateKind === 'distance'
              ? {
                  id: mateId,
                  kind: 'distance',
                  featureIds: [f0, f1],
                  constrainedDofs: ['tz'],
                  distanceQ: 0,
                }
              : {
                  id: mateId,
                  kind: mateKind,
                  featureIds: [f0, f1],
                  constrainedDofs:
                    mateKind === 'coaxial' ? ['tx', 'ty', 'rx', 'ry'] : ['tz', 'rx', 'ry'],
                }
          const nextAssembly: AssemblyModelV1 = {
            ...assemblyModelRef.current,
            mates: [...assemblyModelRef.current.mates, newMate],
          }
          setAssemblyModel(nextAssembly)
          const mateLabel =
            actionId === 'create-face-contact'
              ? '面贴合'
              : actionId === 'create-coaxial'
                ? '同轴'
                : '距离/对齐'
          onSetContextFeedback(`已建立${mateLabel}配合：${labels[0]} ↔ ${labels[1]}。`)
          void persistAssemblyPatch({ mates: nextAssembly.mates })
          scheduleSimulationRefresh(toleranceOverrides, gdtControls, datums, undefined, nextAssembly)
          return
        }
        case 'create-3d-loop': {
          if (selectedAssemblyItems.length < 2) return
          const f0 = selectedAssemblyItems[0].featureId
          const f1 = selectedAssemblyItems[1].featureId
          const newMeasurement: MeasurementSpec = {
            id: `meas-loop-${assemblyModelRef.current.measurements.length + 1}`,
            kind: 'gap',
            featureIds: [f0, f1],
          }
          const nextAssembly: AssemblyModelV1 = {
            ...assemblyModelRef.current,
            measurements: [...assemblyModelRef.current.measurements, newMeasurement],
          }
          setAssemblyModel(nextAssembly)
          onSetContextFeedback(`已设为 3D 封闭环测量目标：${labels[0]} 与 ${labels[1]}。`)
          void persistAssemblyPatch({ measurements: nextAssembly.measurements })
          scheduleSimulationRefresh(toleranceOverrides, gdtControls, datums, undefined, nextAssembly)
          return
        }
        case 'send-to-ai':
          onBringTextToChat(
            labels.length === 2
              ? `请分析「${labels[0]}」与「${labels[1]}」之间的配合与 3D 公差封闭环。`
              : `请针对「${labels[0]}」给出公差与装配基准建议。`,
          )
          onSetContextFeedback(`已将「${labels.join('、')}」带入 AI 对话。`)
          return
      }
    },
    [
      selectedAssemblyItems,
      additivePickMode,
      setAdditivePickMode,
      assignDatum,
      assemblyModelRef,
      setAssemblyModel,
      onSetContextFeedback,
      onBringTextToChat,
      persistAssemblyPatch,
      scheduleSimulationRefresh,
      toleranceOverrides,
      gdtControls,
      datums,
    ],
  )

  const applySelectedMateDrafts = useCallback(() => {
    const toApply = aiMateDrafts.filter((item) => item.selected && !item.applied)
    if (toApply.length === 0) return
    const existingIds = new Set(assemblyModelRef.current.mates.map((m) => m.id))
    const newMates = toApply
      .map(buildAssemblyMateFromDraft)
      .filter((mate) => !existingIds.has(mate.id))
    const nextAssembly: AssemblyModelV1 = {
      ...assemblyModelRef.current,
      mates: [...assemblyModelRef.current.mates, ...newMates],
    }
    setAssemblyModel(nextAssembly)
    setAiMateDrafts((prev) =>
      prev.map((item) =>
        item.selected && !item.applied ? { ...item, applied: true } : item,
      ),
    )
    setMateDraftsFeedback(
      `已确认并应用 ${toApply.length} 条 AI 建议配合（${toApply.map((m) => m.mateTypeLabel).join('、')}）。`,
    )
    void persistAssemblyPatch({ mates: nextAssembly.mates })
    scheduleSimulationRefresh(toleranceOverrides, gdtControls, datums, undefined, nextAssembly)
  }, [
    aiMateDrafts,
    assemblyModelRef,
    setAssemblyModel,
    persistAssemblyPatch,
    scheduleSimulationRefresh,
    toleranceOverrides,
    gdtControls,
    datums,
  ])

  return {
    aiMateDrafts,
    appliedMatesCount,
    mateDraftsFeedback,
    refreshMateDrafts,
    toggleMateDraft,
    applySelectedMateDrafts,
    executeContextAction,
    resetMateDrafts,
  }
}
