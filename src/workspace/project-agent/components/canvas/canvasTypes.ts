import type { RefObject } from 'react'
import type {
  AssemblyFeatureSelectionItem,
  AssemblyGroup,
  AssemblyPhysicsSpec,
  CameraPresetId,
  CompliantModelSpec,
  ContextPillActionId,
  DatumDefinition,
  DeformationViewMode,
  GdtDisplayMode,
  GdtFeatureControl,
  MaterialSpec,
  MicMatrixPayloadV1,
  PartDisplacementField,
  PartMesh,
  PickedFeatureGeometryKind,
} from '../../assembly3dTypes'
import type { DatumLetter, GdtCalloutPatch } from '../../gdt3dMath'
import type {
  M2ArtifactSlotState,
  M2CameraState,
  M2DrawingAnnotationItem,
  M2DrawingFailureNotice,
  M2DrawingVector,
  M2DrawingViewportState,
  M2ModelFeatureItem,
  M2ModelMesh,
  M2NaturalCompletionSummary,
  M2SingleViewTab,
  M2ViewMode,
} from '../../m2WorkbenchBridge'
import type { AssemblyPickPayload, ViewportSnapshotHandle } from '../../M2ThreeMeshViewport'

export interface M2CenterCanvasProps {
  readonly viewMode: M2ViewMode
  readonly lastSingleTab: M2SingleViewTab
  readonly isNarrow: boolean
  readonly sidebarMode?: 'external' | 'builtin'
  readonly model: M2ArtifactSlotState
  readonly drawing: M2ArtifactSlotState
  readonly drawingFailure: M2DrawingFailureNotice | null
  readonly checksInProgress: boolean
  readonly naturalCompletionSummary?: M2NaturalCompletionSummary | null
  readonly features: readonly M2ModelFeatureItem[]
  readonly annotations: readonly M2DrawingAnnotationItem[]
  readonly modelMesh?: M2ModelMesh | null
  readonly drawingVector?: M2DrawingVector | null
  readonly selectedObjectId: string | null
  readonly selectedObjectIds?: readonly string[]
  readonly selectedAnnotationId: string | null
  readonly highlightedFeatureIds: ReadonlySet<string>
  readonly highlightedAnnotationIds: ReadonlySet<string>
  readonly selectionInvalidated: boolean
  readonly invalidatedObjectLabel: string | null
  readonly camera: M2CameraState
  readonly drawingViewport: M2DrawingViewportState
  readonly structureOpen: boolean
  readonly retryDrawingPending: boolean
  readonly retryDrawingFeedback: string | null
  readonly contextActionFeedback: string | null
  readonly previewMessage: string | null
  readonly theme?: 'light' | 'dark'
  readonly canvasRegionRef: RefObject<HTMLElement | null>
  readonly objectListRegionRef: RefObject<HTMLElement | null>
  readonly retryDrawingButtonRef?: RefObject<HTMLButtonElement | null>
  readonly onToggleStructure: () => void
  readonly onCloseStructure: () => void
  readonly onSelectFeature: (
    feature: M2ModelFeatureItem,
    options?: { readonly additive?: boolean },
  ) => void
  readonly onSelectAnnotation: (annotation: M2DrawingAnnotationItem) => void
  readonly onClearSelection: () => void
  readonly onBringIntoNextPrompt: () => void
  readonly onCopyToExternalSession: () => void
  readonly onRetryDrawing: () => void
  readonly onOpenCompletionView?: () => void
  readonly onChangeViewMode?: (mode: M2ViewMode) => void
  readonly onUpdateCamera: (updater: (prev: M2CameraState) => M2CameraState) => void
  readonly onUpdateDrawingViewport: (
    updater: (prev: M2DrawingViewportState) => M2DrawingViewportState,
  ) => void
  /** M1B 3D assembly extensions (disabled when FEATURE_3D_ASSEMBLY_M1 is false). */
  readonly feature3dAssemblyM1?: boolean
  readonly assemblyGroups?: readonly AssemblyGroup[]
  readonly partMeshes?: readonly PartMesh[]
  readonly hiddenPartIds?: ReadonlySet<string>
  readonly explosionFactor?: number
  readonly xrayMode?: boolean
  readonly selectedAssemblyItems?: readonly AssemblyFeatureSelectionItem[]
  readonly additivePickMode?: boolean
  readonly activeCameraPreset?: CameraPresetId
  readonly onTogglePartVisibility?: (partId: string) => void
  readonly onSetPartsVisibility?: (partIds: readonly string[], hidden: boolean) => void
  readonly onSelectPart?: (partId: string) => void
  readonly onChangeExplosionFactor?: (factor: number) => void
  readonly onToggleXrayMode?: () => void
  readonly onPickAssemblyFeature?: (payload: AssemblyPickPayload) => void
  readonly onExecuteAssemblyAction?: (actionId: ContextPillActionId) => void
  readonly onSelectCameraPreset?: (preset: CameraPresetId) => void
  /** M3G 3D GD&T & Datum overlays + inline micro-editing. */
  readonly datums?: readonly DatumDefinition[]
  readonly gdtControls?: readonly GdtFeatureControl[]
  readonly gdtPreviewControls?: readonly GdtFeatureControl[]
  readonly gdtPreviewDatums?: readonly DatumDefinition[]
  readonly gdtDisplayMode?: GdtDisplayMode
  readonly onChangeGdtDisplayMode?: (mode: GdtDisplayMode) => void
  readonly focusedLoopFeatureIds?: ReadonlySet<string>
  readonly goldenPulseFeatureIds?: ReadonlySet<string>
  readonly goldenPulseGdtIds?: ReadonlySet<string>
  readonly editingGdtId?: string | null
  readonly featureKindById?: ReadonlyMap<string, PickedFeatureGeometryKind>
  readonly onSelectGdtCallout?: (gdtId: string | null) => void
  readonly onHoverGdtCallout?: (
    target: {
      readonly gdtId?: string
      readonly datumId?: string
      readonly featureId: string
      readonly partId?: string
    } | null,
  ) => void
  readonly onAssignDatum?: (featureId: string, letter: DatumLetter) => void
  readonly onCreateGdtControl?: (control: GdtFeatureControl) => void
  readonly onUpdateGdtCallout?: (
    gdtId: string,
    patch: GdtCalloutPatch,
  ) => void
  readonly onDeleteGdtCallout?: (gdtId: string) => void
  /** Optional handle ref for capturing 3D viewport PNG snapshots during report export. */
  readonly snapshotHandleRef?: { current: ViewportSnapshotHandle | null }
  /** M4F1 compliant deformation viewport, assembly tree badges & physics popover bundle. */
  readonly physicsM4?: {
    readonly physicsSpec?: AssemblyPhysicsSpec
    readonly compliantPartIds?: ReadonlySet<string>
    readonly displacementFields?: readonly PartDisplacementField[]
    readonly deformationMode?: DeformationViewMode
    readonly onChangeDeformationMode?: (mode: DeformationViewMode) => void
    readonly exaggerationScale?: number
    readonly onChangeExaggerationScale?: (scale: number) => void
    readonly onSavePhysics?: (params: {
      readonly partId: string
      readonly partName: string
      readonly material: MaterialSpec
      readonly models: readonly CompliantModelSpec[]
    }) => void
    readonly onImportMicMatrix?: (params: {
      readonly fileName: string
      readonly payload: MicMatrixPayloadV1
    }) => Promise<void> | void
  }
}
