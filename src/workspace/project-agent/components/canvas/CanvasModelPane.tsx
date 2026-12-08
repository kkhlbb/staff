import type {
  DatumDefinition,
  DeformationViewMode,
  GdtDisplayMode,
  GdtFeatureControl,
  PartDisplacementField,
  PartMesh,
} from '../../assembly3dTypes'
import type { GdtCalloutPatch } from '../../gdt3dMath'
import type {
  M2ArtifactSlotState,
  M2CameraState,
  M2MeshTriangleRange,
  M2ModelFeatureItem,
  M2ModelMesh,
} from '../../m2WorkbenchBridge'
import {
  M2ThreeMeshViewport,
  type AssemblyPickPayload,
  type ViewportSnapshotHandle,
} from '../../M2ThreeMeshViewport'

const EMPTY_ASSEMBLY_FALLBACK_MESH: M2ModelMesh = {
  positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
  indices: [0, 1, 2],
  triangleRanges: [],
  bounds: { min: [0, 0, 0], max: [1, 1, 1] },
}

export interface CanvasModelPaneProps {
  readonly inFloatingWindow?: boolean
  readonly model: M2ArtifactSlotState
  readonly features: readonly M2ModelFeatureItem[]
  readonly modelMesh: M2ModelMesh | null
  readonly camera: M2CameraState
  readonly selectedObjectId: string | null
  readonly selectedObjectIds?: readonly string[]
  readonly highlightedFeatureIds: ReadonlySet<string>
  readonly theme: 'light' | 'dark'
  readonly feature3dAssemblyM1: boolean
  readonly partMeshes: readonly PartMesh[]
  readonly hiddenPartIds?: ReadonlySet<string>
  readonly explosionFactor: number
  readonly xrayMode: boolean
  readonly additivePickMode: boolean
  readonly datums: readonly DatumDefinition[]
  readonly gdtControls: readonly GdtFeatureControl[]
  readonly gdtPreviewControls: readonly GdtFeatureControl[]
  readonly gdtPreviewDatums: readonly DatumDefinition[]
  readonly gdtDisplayMode: GdtDisplayMode
  readonly focusedLoopFeatureIds?: ReadonlySet<string>
  readonly goldenPulseFeatureIds?: ReadonlySet<string>
  readonly goldenPulseGdtIds?: ReadonlySet<string>
  readonly editingGdtId: string | null
  readonly snapshotHandleRef?: { current: ViewportSnapshotHandle | null }
  readonly displacementFields?: readonly PartDisplacementField[]
  readonly deformationMode?: DeformationViewMode
  readonly onChangeDeformationMode?: (mode: DeformationViewMode) => void
  readonly exaggerationScale?: number
  readonly onChangeExaggerationScale?: (scale: number) => void
  readonly animationPlaying: boolean
  readonly onToggleAnimationPlaying: () => void
  readonly onPickMeshRange: (range: M2MeshTriangleRange) => void
  readonly onSelectFeature: (
    feature: M2ModelFeatureItem,
    options?: { readonly additive?: boolean },
  ) => void
  readonly onUpdateCamera: (updater: (prev: M2CameraState) => M2CameraState) => void
  readonly onPickAssemblyFeature?: (payload: AssemblyPickPayload) => void
  readonly onChangeGdtDisplayMode?: (mode: GdtDisplayMode) => void
  readonly onSelectGdtCallout?: (gdtId: string | null) => void
  readonly onHoverGdtCallout?: (
    target: {
      readonly gdtId?: string
      readonly datumId?: string
      readonly featureId: string
      readonly partId?: string
    } | null,
  ) => void
  readonly onUpdateGdtCallout?: (gdtId: string, patch: GdtCalloutPatch) => void
  readonly onDeleteGdtCallout?: (gdtId: string) => void
}

export function CanvasModelPane({
  inFloatingWindow = false,
  model,
  features,
  modelMesh,
  camera,
  selectedObjectId,
  selectedObjectIds,
  highlightedFeatureIds,
  theme,
  feature3dAssemblyM1,
  partMeshes,
  hiddenPartIds,
  explosionFactor,
  xrayMode,
  additivePickMode,
  datums,
  gdtControls,
  gdtPreviewControls,
  gdtPreviewDatums,
  gdtDisplayMode,
  focusedLoopFeatureIds,
  goldenPulseFeatureIds,
  goldenPulseGdtIds,
  editingGdtId,
  snapshotHandleRef,
  displacementFields,
  deformationMode,
  onChangeDeformationMode,
  exaggerationScale,
  onChangeExaggerationScale,
  animationPlaying,
  onToggleAnimationPlaying,
  onPickMeshRange,
  onSelectFeature,
  onUpdateCamera,
  onPickAssemblyFeature,
  onChangeGdtDisplayMode,
  onSelectGdtCallout,
  onHoverGdtCallout,
  onUpdateGdtCallout,
  onDeleteGdtCallout,
}: CanvasModelPaneProps) {
  const isEmpty3dAssembly =
    feature3dAssemblyM1 && !modelMesh && partMeshes.length === 0 && features.length === 0

  if (
    (model.status === 'empty' && !(feature3dAssemblyM1 && partMeshes.length > 0)) ||
    isEmpty3dAssembly
  ) {
    return (
      <div className="pa-viewport-empty" data-testid="viewport-empty-state">
        <p className="pa-muted">
          {feature3dAssemblyM1
            ? '当前项目暂无 3D 模型 — 导入 STEP 或在右侧对话中创建'
            : '尚未生成三维模型，可在右侧对话中描述需求开始建模。'}
        </p>
      </div>
    )
  }

  const hasStageCompareBtn = !inFloatingWindow
  const suppressDuplicateHeatScale =
    feature3dAssemblyM1 &&
    !inFloatingWindow &&
    Boolean(displacementFields && displacementFields.length > 0)

  return (
    <div
      className="pa-viewport-body"
      data-has-stage-compare-btn={hasStageCompareBtn ? 'true' : undefined}
      data-suppress-duplicate-heat-scale={suppressDuplicateHeatScale ? 'true' : undefined}
    >
      {modelMesh || (feature3dAssemblyM1 && partMeshes.length > 0) ? (
        <M2ThreeMeshViewport
          modelMesh={modelMesh ?? EMPTY_ASSEMBLY_FALLBACK_MESH}
          camera={camera}
          selectedObjectId={selectedObjectId}
          selectedObjectIds={selectedObjectIds}
          highlightedFeatureIds={highlightedFeatureIds}
          theme={theme}
          onPickRange={onPickMeshRange}
          onUpdateCamera={onUpdateCamera}
          partMeshes={feature3dAssemblyM1 ? partMeshes : undefined}
          explosionFactor={feature3dAssemblyM1 ? explosionFactor : 0}
          xrayMode={feature3dAssemblyM1 ? xrayMode : false}
          hiddenPartIds={feature3dAssemblyM1 ? hiddenPartIds : undefined}
          additivePickMode={feature3dAssemblyM1 ? additivePickMode : false}
          onPickAssemblyFeature={feature3dAssemblyM1 ? onPickAssemblyFeature : undefined}
          datums={feature3dAssemblyM1 ? datums : undefined}
          gdtControls={feature3dAssemblyM1 ? gdtControls : undefined}
          gdtPreviewControls={feature3dAssemblyM1 ? gdtPreviewControls : undefined}
          gdtPreviewDatums={feature3dAssemblyM1 ? gdtPreviewDatums : undefined}
          gdtDisplayMode={feature3dAssemblyM1 ? gdtDisplayMode : undefined}
          onChangeGdtDisplayMode={feature3dAssemblyM1 ? onChangeGdtDisplayMode : undefined}
          focusedLoopFeatureIds={feature3dAssemblyM1 ? focusedLoopFeatureIds : undefined}
          goldenPulseFeatureIds={feature3dAssemblyM1 ? goldenPulseFeatureIds : undefined}
          goldenPulseGdtIds={feature3dAssemblyM1 ? goldenPulseGdtIds : undefined}
          editingGdtId={feature3dAssemblyM1 ? editingGdtId : null}
          onSelectGdtCallout={feature3dAssemblyM1 ? onSelectGdtCallout : undefined}
          onHoverGdtCallout={feature3dAssemblyM1 ? onHoverGdtCallout : undefined}
          onUpdateGdtCallout={feature3dAssemblyM1 ? onUpdateGdtCallout : undefined}
          onDeleteGdtCallout={feature3dAssemblyM1 ? onDeleteGdtCallout : undefined}
          snapshotHandleRef={inFloatingWindow ? undefined : snapshotHandleRef}
          displacementFields={feature3dAssemblyM1 ? displacementFields : undefined}
          deformationMode={feature3dAssemblyM1 ? deformationMode : undefined}
          onChangeDeformationMode={feature3dAssemblyM1 ? onChangeDeformationMode : undefined}
          exaggerationScale={feature3dAssemblyM1 ? exaggerationScale : undefined}
          onChangeExaggerationScale={feature3dAssemblyM1 ? onChangeExaggerationScale : undefined}
          showDeformationControls={feature3dAssemblyM1 && !inFloatingWindow}
          hideDeformationControlsInViewport={feature3dAssemblyM1}
          hideGdtModeToggle={feature3dAssemblyM1}
          animationPlaying={animationPlaying}
          onToggleAnimationPlaying={onToggleAnimationPlaying}
        />
      ) : (
        <div className="pa-feature-canvas" role="group" aria-label="三维模型特征拾取区">
          {features.map((feat) => {
            const isSelected = selectedObjectId === feat.objectId
            const isHighlighted = highlightedFeatureIds.has(feat.objectId)
            return (
              <button
                key={feat.objectId}
                type="button"
                data-feature-id={feat.objectId}
                data-highlighted={isHighlighted ? 'true' : 'false'}
                aria-pressed={isSelected}
                className={`pa-canvas-chip ${isHighlighted ? 'pa-canvas-chip-highlighted' : ''} ${isSelected ? 'pa-canvas-chip-selected' : ''}`}
                onClick={() => onSelectFeature(feat)}
              >
                <span className="pa-chip-title">{feat.breadcrumb}</span>
                <span className="pa-mono pa-muted">{feat.featureRef}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
