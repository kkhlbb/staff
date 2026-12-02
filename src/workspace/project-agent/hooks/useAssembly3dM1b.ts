import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ElectronTransport } from '../../../transport/electronTransport'
import { CAMERA_PRESETS } from '../assembly3dMath'
import {
  callStageAssemblyPatch,
  hasAssemblyRuntimeMethod,
  type ImportStepToProjectSuccess,
  type StageAssemblyPatchRequest,
} from '../assemblyRuntimeAdapter'
import type {
  AiGdtDraftItem,
  AiMateDraftItem,
  AssemblyFeatureSelectionItem,
  AssemblyModelV1,
  CameraPresetId,
  DatumDefinition,
  GdtFeatureControl,
  PartMesh,
  SimulationLoopSpec,
} from '../assembly3dTypes'
import type { M2CameraState, M2DrawingVector, M2ModelFeatureItem } from '../m2WorkbenchBridge'
import { useAssemblyGdtState } from './assembly3d/useAssemblyGdtState'
import { createEmptyAssemblyModel, useAssemblyGeometry } from './assembly3d/useAssemblyGeometry'
import { useAssemblyMateActions } from './assembly3d/useAssemblyMateActions'
import { useAssemblySimulation } from './assembly3d/useAssemblySimulation'

export interface UseAssembly3dM1bOptions {
  readonly transport: ElectronTransport
  readonly projectId: string
  readonly projectPath?: string | null
  readonly hasActiveDesktopProject?: boolean
  readonly baseRevision?: string | null
  readonly draftRevision: string | null
  readonly writerEpoch?: number
  readonly feature3dAssemblyM1Prop?: boolean
  readonly initialAssembly3d?: AssemblyModelV1
  readonly initialPartMeshes?: readonly PartMesh[]
  readonly initialAiMateDrafts?: readonly AiMateDraftItem[]
  readonly initialAiGdtDrafts?: readonly AiGdtDraftItem[]
  readonly initialDatums?: readonly DatumDefinition[]
  readonly initialGdtControls?: readonly GdtFeatureControl[]
  readonly initialSimulationSpec?: SimulationLoopSpec
  readonly selectedObjectIds: readonly string[]
  readonly onSelectFeature: (
    feature: M2ModelFeatureItem,
    options?: { readonly additive?: boolean },
  ) => void
  readonly onClearSelection: () => void
  readonly onUpdateCamera: (updater: (prev: M2CameraState) => M2CameraState) => void
  readonly onSetContextFeedback: (message: string | null) => void
  readonly onDraftRevisionUpdated?: (nextDraftRevision: string) => void
  readonly onRuntimeDrawingUpdated?: (drawing: M2DrawingVector) => void
  readonly onBringTextToChat: (promptText: string) => void
}

/**
 * Manages M1B 3D assembly state gated strictly by `FEATURE_3D_ASSEMBLY_M1`:
 * - Multi-part visibility, camera presets, additive pick mode
 * - Dynamic context pill actions (datum, mates, 3D loop, AI prompt)
 * - AI-suggested mate drafts selection & one-click apply
 * - 3D simulation diagnostics & debounced What-If slider recalculation (<500ms)
 * - Bidirectional Pareto hover/click -> 3D feature highlight
 */
export function useAssembly3dM1b({
  transport,
  projectId,
  projectPath = null,
  baseRevision,
  draftRevision,
  writerEpoch,
  feature3dAssemblyM1Prop,
  initialAssembly3d,
  initialPartMeshes,
  initialAiMateDrafts,
  initialAiGdtDrafts,
  initialDatums,
  initialGdtControls,
  initialSimulationSpec,
  selectedObjectIds,
  onSelectFeature,
  onClearSelection,
  onUpdateCamera,
  onSetContextFeedback,
  onDraftRevisionUpdated,
  onRuntimeDrawingUpdated,
  onBringTextToChat,
}: UseAssembly3dM1bOptions) {
  const hasEvaluateRuntime = hasAssemblyRuntimeMethod(transport, 'evaluateAssemblyGeometry')
  const hasSuggestMatesRuntime = hasAssemblyRuntimeMethod(transport, 'suggestAssemblyMates')
  const hasSolverRuntime = hasAssemblyRuntimeMethod(transport, 'runAssemblySolver')

  const latestDraftRevisionRef = useRef<string | null>(draftRevision)
  useEffect(() => {
    latestDraftRevisionRef.current = draftRevision
  }, [draftRevision])

  const syncAssemblyGdtRef = useRef<
    (datums: readonly DatumDefinition[], gdt: readonly GdtFeatureControl[]) => void
  >(() => {})

  const geometry = useAssemblyGeometry({
    transport,
    projectId,
    projectPath,
    draftRevision,
    latestDraftRevisionRef,
    hasEvaluateRuntime,
    feature3dAssemblyM1Prop,
    initialAssembly3d,
    initialPartMeshes,
    onRuntimeDrawingUpdated,
    syncAssemblyGdtRef,
  })

  const {
    feature3dAssemblyM1,
    runtimePartMeshesRef,
    setRuntimePartMeshes,
    assemblyModel,
    assemblyModelRef,
    setAssemblyModel,
    assemblyGroups,
    partMeshes,
    assemblyFeatures,
    assemblyFeatureMap,
    featureKindById,
    featureLabelById,
    emitRuntimeDrawing,
    refreshAssemblyGeometry,
  } = geometry

  const [hiddenPartIds, setHiddenPartIds] = useState<ReadonlySet<string>>(() => new Set())
  const [additivePickMode, setAdditivePickMode] = useState(false)
  const [activeCameraPreset, setActiveCameraPreset] = useState<CameraPresetId>('iso')
  const [hoveredFeatureId, setHoveredFeatureId] = useState<string | null>(null)

  const togglePartVisibility = useCallback((partId: string) => {
    setHiddenPartIds((prev) => {
      const next = new Set(prev)
      if (next.has(partId)) next.delete(partId)
      else next.add(partId)
      return next
    })
  }, [])

  const setPartsVisibility = useCallback((partIds: readonly string[], hidden: boolean) => {
    if (partIds.length === 0) return
    setHiddenPartIds((prev) => {
      const next = new Set(prev)
      for (const partId of partIds) {
        if (hidden) next.add(partId)
        else next.delete(partId)
      }
      return next
    })
  }, [])

  const applyCameraPreset = useCallback(
    (preset: CameraPresetId) => {
      setActiveCameraPreset(preset)
      onUpdateCamera(() => ({ ...CAMERA_PRESETS[preset] }))
    },
    [onUpdateCamera],
  )

  const selectPart = useCallback(
    (partId: string) => {
      const part = partMeshes.find((p) => p.partId === partId)
      const firstFeature = part
        ? assemblyFeatures.find((f) => f.partName === part.displayName)
        : undefined
      if (firstFeature) onSelectFeature(firstFeature, { additive: false })
    },
    [partMeshes, assemblyFeatures, onSelectFeature],
  )

  const focusFeatureById = useCallback(
    (featureId: string) => {
      const found = assemblyFeatures.find((f) => f.objectId === featureId)
      if (found) onSelectFeature(found, { additive: false })
    },
    [assemblyFeatures, onSelectFeature],
  )

  const handlePickAssemblyFeature = useCallback(
    (payload: { readonly objectId: string; readonly additive: boolean }) => {
      const found = assemblyFeatures.find((f) => f.objectId === payload.objectId)
      if (!found) return
      const shouldAdd = payload.additive || additivePickMode
      onSelectFeature(found, { additive: shouldAdd })
      if (shouldAdd && additivePickMode) setAdditivePickMode(false)
    },
    [assemblyFeatures, additivePickMode, onSelectFeature],
  )

  const selectedAssemblyItems: readonly AssemblyFeatureSelectionItem[] = useMemo(() => {
    if (!feature3dAssemblyM1) return []
    const items: AssemblyFeatureSelectionItem[] = []
    for (const id of selectedObjectIds) {
      const item = assemblyFeatureMap.get(id)
      if (item && items.length < 2) items.push(item)
    }
    return items
  }, [feature3dAssemblyM1, selectedObjectIds, assemblyFeatureMap])

  const persistAssemblyPatch = useCallback(
    async (patch: Omit<StageAssemblyPatchRequest, 'projectId' | 'projectPath'>) => {
      if (!hasAssemblyRuntimeMethod(transport, 'stageAssemblyPatch')) return null
      const res = await callStageAssemblyPatch(transport, {
        projectId,
        projectPath,
        ...patch,
      })
      if (res?.ok && res.draftRevision) {
        latestDraftRevisionRef.current = res.draftRevision
        onDraftRevisionUpdated?.(res.draftRevision)
      }
      return res
    },
    [transport, projectId, projectPath, onDraftRevisionUpdated],
  )

  const gdtStateRef = useRef<{
    readonly datums: readonly DatumDefinition[]
    readonly gdtControls: readonly GdtFeatureControl[]
  }>({
    datums: initialDatums ?? initialAssembly3d?.datums ?? [],
    gdtControls: initialGdtControls ?? initialAssembly3d?.gdt ?? [],
  })

  const simulation = useAssemblySimulation({
    transport,
    projectId,
    projectPath,
    draftRevision,
    latestDraftRevisionRef,
    writerEpoch,
    hasSolverRuntime,
    initialSimulationSpec,
    initialDatums,
    initialGdtControls,
    initialAssembly3d,
    assemblyModelRef,
    gdtStateRef,
    featureKindById,
    featureLabelById,
    onSetContextFeedback,
  })

  const gdt = useAssemblyGdtState({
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
    toleranceOverrides: simulation.toleranceOverrides,
    scheduleSimulationRefresh: simulation.scheduleSimulationRefresh,
    setSimulationGdtWarnings: simulation.setSimulationGdtWarnings,
  })

  useEffect(() => {
    gdtStateRef.current = { datums: gdt.datums, gdtControls: gdt.gdtControls }
  }, [gdt.datums, gdt.gdtControls])

  useEffect(() => {
    syncAssemblyGdtRef.current = gdt.syncAssemblyGdt
  }, [gdt.syncAssemblyGdt])

  const mateActions = useAssemblyMateActions({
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
    assignDatum: gdt.assignDatum,
    onSetContextFeedback,
    onBringTextToChat,
    persistAssemblyPatch,
    toleranceOverrides: simulation.toleranceOverrides,
    gdtControls: gdt.gdtControls,
    datums: gdt.datums,
    scheduleSimulationRefresh: simulation.scheduleSimulationRefresh,
  })

  const { resetGdtState, syncAssemblyGdt, clearEditingGdt } = gdt
  const { resetMateDrafts, refreshMateDrafts } = mateActions
  const { resetSimulationState, triggerAssemblySolve, simulationSpec } = simulation

  const contextKeyRef = useRef<string>(
    `${projectId}:${simulationSpec?.id ?? 'none'}:${initialAssembly3d?.parts.length ?? 0}`,
  )

  useEffect(() => {
    const nextKey = `${projectId}:${simulationSpec?.id ?? 'none'}:${initialAssembly3d?.parts.length ?? 0}`
    if (contextKeyRef.current === nextKey) return
    contextKeyRef.current = nextKey
    const nextDatums = initialDatums ?? initialAssembly3d?.datums ?? []
    const nextControls = initialGdtControls ?? initialAssembly3d?.gdt ?? []
    setRuntimePartMeshes(null)
    setAssemblyModel(initialAssembly3d ?? createEmptyAssemblyModel())
    setHiddenPartIds(new Set())
    setHoveredFeatureId(null)
    resetGdtState(nextDatums, nextControls, initialAiGdtDrafts ?? [])
    resetMateDrafts(initialAiMateDrafts ?? [])
    resetSimulationState(nextControls, nextDatums)
  }, [
    projectId,
    simulationSpec,
    initialAssembly3d,
    initialDatums,
    initialGdtControls,
    initialAiMateDrafts,
    initialAiGdtDrafts,
    setRuntimePartMeshes,
    setAssemblyModel,
    resetGdtState,
    resetMateDrafts,
    resetSimulationState,
  ])

  const applyImportedStepResult = useCallback(
    (imported: ImportStepToProjectSuccess) => {
      runtimePartMeshesRef.current = imported.partMeshes
      setRuntimePartMeshes(imported.partMeshes)
      const nextAssembly = imported.assembly ?? assemblyModelRef.current
      if (imported.assembly) {
        setAssemblyModel(imported.assembly)
        syncAssemblyGdt(imported.assembly.datums, imported.assembly.gdt)
      }
      if (imported.draftRevision) {
        latestDraftRevisionRef.current = imported.draftRevision
        onDraftRevisionUpdated?.(imported.draftRevision)
      }
      emitRuntimeDrawing(imported.drawing, imported.draftRevision)
      void refreshMateDrafts()
      void triggerAssemblySolve(nextAssembly)
    },
    [
      runtimePartMeshesRef,
      setRuntimePartMeshes,
      assemblyModelRef,
      setAssemblyModel,
      syncAssemblyGdt,
      onDraftRevisionUpdated,
      emitRuntimeDrawing,
      refreshMateDrafts,
      triggerAssemblySolve,
    ],
  )

  const handleClearAssemblySelection = useCallback(() => {
    setAdditivePickMode(false)
    clearEditingGdt()
    onClearSelection()
  }, [clearEditingGdt, onClearSelection])

  return {
    feature3dAssemblyM1,
    assemblyModel,
    assemblyGroups,
    partMeshes,
    assemblyFeatures,
    featureKindById,
    refreshAssemblyGeometry,
    refreshMateDrafts,
    triggerAssemblySolve,
    applyImportedStepResult,
    hiddenPartIds,
    togglePartVisibility,
    setPartsVisibility,
    additivePickMode,
    activeCameraPreset,
    applyCameraPreset,
    hoveredFeatureId,
    setHoveredFeatureId,
    selectPart,
    focusFeatureById,
    handlePickAssemblyFeature,
    selectedAssemblyItems,
    executeContextAction: mateActions.executeContextAction,
    handleClearAssemblySelection,
    aiMateDrafts: mateActions.aiMateDrafts,
    appliedMatesCount: mateActions.appliedMatesCount,
    mateDraftsFeedback: mateActions.mateDraftsFeedback,
    toggleMateDraft: mateActions.toggleMateDraft,
    applySelectedMateDrafts: mateActions.applySelectedMateDrafts,
    // M3G GD&T & Datum state + actions
    datums: gdt.datums,
    gdtControls: gdt.gdtControls,
    gdtPreviewControls: gdt.gdtPreviewControls,
    gdtPreviewDatums: gdt.gdtPreviewDatums,
    gdtDisplayMode: gdt.gdtDisplayMode,
    setGdtDisplayMode: gdt.setGdtDisplayMode,
    editingGdtId: gdt.editingGdtId,
    handleSelectGdtCallout: gdt.handleSelectGdtCallout,
    focusedLoopFeatureIds: simulation.focusedLoopFeatureIds,
    goldenPulseFeatureIds: gdt.goldenPulseFeatureIds,
    goldenPulseGdtIds: gdt.goldenPulseGdtIds,
    fourWayTarget: gdt.fourWayTarget,
    setFourWayTarget: gdt.setFourWayTarget,
    assignDatum: gdt.assignDatum,
    createGdtControl: gdt.createGdtControl,
    updateGdtControl: gdt.updateGdtControl,
    deleteGdtControl: gdt.deleteGdtControl,
    aiGdtDrafts: gdt.aiGdtDrafts,
    appliedGdtCount: gdt.appliedGdtCount,
    gdtDraftsFeedback: gdt.gdtDraftsFeedback,
    toggleGdtDraft: gdt.toggleGdtDraft,
    applySelectedGdtDrafts: gdt.applySelectedGdtDrafts,
    hoveredGdtDraft: gdt.hoveredGdtDraft,
    setHoveredGdtDraft: gdt.setHoveredGdtDraft,
    simulationResult: simulation.simulationResult,
    simulationComputing: simulation.simulationComputing,
    updateWhatIfTolerance: simulation.updateWhatIfTolerance,
  }
}
