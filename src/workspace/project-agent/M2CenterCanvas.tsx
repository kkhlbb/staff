import { useState } from 'react'
import type { DeformationViewMode } from './assembly3dTypes'
import {
  areArtifactsRevisionAligned,
  formatRevisionDisplay,
  resolveEffectiveViewMode,
  type M2MeshTriangleRange,
} from './m2WorkbenchBridge'
import { AssemblyTreeOverlay } from './components/AssemblyTreeOverlay'
import { ContextActionPill } from './components/ContextActionPill'
import {
  FloatingCompareWindow,
  type FloatingCompareViewKind,
} from './components/FloatingCompareWindow'
import {
  getArtifactStatusMeta,
  type M2ArtifactStatusMeta,
} from './components/canvas/canvasArtifactStatus'
import type { M2CenterCanvasProps } from './components/canvas/canvasTypes'
import {
  CanvasDrawingFailureNotice,
  CanvasDrawingPane,
} from './components/canvas/CanvasDrawingPane'
import { CanvasModelPane } from './components/canvas/CanvasModelPane'
import {
  CanvasCompletionAndSelectionBanners,
  CanvasNarrowStatusStrip,
} from './components/canvas/CanvasStatusBanners'
import {
  CanvasStageCompareOverlay,
  CanvasViewportToolbar,
} from './components/canvas/CanvasViewportToolbar'

// eslint-disable-next-line react-refresh/only-export-components
export { getArtifactStatusMeta, type M2ArtifactStatusMeta, type M2CenterCanvasProps }

export function M2CenterCanvas(props: M2CenterCanvasProps) {
  const {
    viewMode,
    lastSingleTab,
    isNarrow,
    sidebarMode = 'external',
    model,
    drawing,
    drawingFailure,
    checksInProgress,
    naturalCompletionSummary = null,
    features,
    annotations,
    modelMesh = null,
    drawingVector = null,
    selectedObjectId,
    selectedObjectIds,
    selectedAnnotationId,
    highlightedFeatureIds,
    highlightedAnnotationIds,
    selectionInvalidated,
    invalidatedObjectLabel,
    camera,
    drawingViewport,
    structureOpen,
    retryDrawingPending,
    retryDrawingFeedback,
    contextActionFeedback,
    previewMessage,
    theme = 'light',
    canvasRegionRef,
    objectListRegionRef,
    retryDrawingButtonRef,
    onToggleStructure,
    onCloseStructure,
    onSelectFeature,
    onSelectAnnotation,
    onClearSelection,
    onBringIntoNextPrompt,
    onCopyToExternalSession,
    onRetryDrawing,
    onOpenCompletionView,
    onChangeViewMode,
    onUpdateCamera,
    onUpdateDrawingViewport,
    feature3dAssemblyM1 = false,
    assemblyGroups,
    partMeshes = [],
    hiddenPartIds,
    explosionFactor = 0,
    xrayMode = false,
    selectedAssemblyItems = [],
    additivePickMode = false,
    activeCameraPreset = 'iso',
    onTogglePartVisibility,
    onSetPartsVisibility,
    onSelectPart,
    onChangeExplosionFactor,
    onToggleXrayMode,
    onPickAssemblyFeature,
    onExecuteAssemblyAction,
    onSelectCameraPreset,
    datums = [],
    gdtControls = [],
    gdtPreviewControls = [],
    gdtPreviewDatums = [],
    gdtDisplayMode = 'smart',
    onChangeGdtDisplayMode,
    focusedLoopFeatureIds,
    goldenPulseFeatureIds,
    goldenPulseGdtIds,
    editingGdtId = null,
    featureKindById,
    onSelectGdtCallout,
    onHoverGdtCallout,
    onAssignDatum,
    onCreateGdtControl,
    onUpdateGdtCallout,
    onDeleteGdtCallout,
    snapshotHandleRef,
    physicsM4,
  } = props

  const [animationPlaying, setAnimationPlaying] = useState(true)
  const [floatingView, setFloatingView] = useState<FloatingCompareViewKind | null>(null)
  const effectiveViewMode = resolveEffectiveViewMode(viewMode, isNarrow, lastSingleTab)
  const showModelPane = effectiveViewMode === 'model'
  const showDrawingPane = effectiveViewMode === 'drawing'
  const activeFloatingView: FloatingCompareViewKind | null =
    floatingView === null
      ? null
      : floatingView === effectiveViewMode
        ? effectiveViewMode === 'model'
          ? 'drawing'
          : 'model'
        : floatingView
  const complementaryView: FloatingCompareViewKind =
    effectiveViewMode === 'model' ? 'drawing' : 'model'
  const sameRevisionAligned = areArtifactsRevisionAligned(model, drawing)
  const isDraftDisplay = model.isDraft || drawing.isDraft
  const selectedFeature = features.find((f) => f.objectId === selectedObjectId) ?? null
  const modelStatusMeta = getArtifactStatusMeta(model, '模型')
  const drawingStatusMeta = getArtifactStatusMeta(drawing, '图纸', drawingFailure)
  const activeDeformationMode: DeformationViewMode = physicsM4?.deformationMode ?? 'nominal'
  const activeExaggerationScale = physicsM4?.exaggerationScale ?? 25
  const maxDisplacementMm =
    physicsM4?.displacementFields && physicsM4.displacementFields.length > 0
      ? Math.max(...physicsM4.displacementFields.map((field) => field.maxDisplacementMm))
      : null

  const handlePickMeshRange = (range: M2MeshTriangleRange) => {
    const matched =
      features.find((f) => f.objectId === range.objectId) ??
      (range.featureRef ? features.find((f) => f.featureRef === range.featureRef) : undefined)
    if (matched) {
      onSelectFeature(matched)
    }
  }

  const toggleAnimationPlaying = () => setAnimationPlaying((prev) => !prev)

  const modelPaneSharedProps = {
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
    displacementFields: physicsM4?.displacementFields,
    deformationMode: physicsM4?.deformationMode,
    onChangeDeformationMode: physicsM4?.onChangeDeformationMode,
    exaggerationScale: physicsM4?.exaggerationScale,
    onChangeExaggerationScale: physicsM4?.onChangeExaggerationScale,
    animationPlaying,
    onToggleAnimationPlaying: toggleAnimationPlaying,
    onPickMeshRange: handlePickMeshRange,
    onSelectFeature,
    onUpdateCamera,
    onPickAssemblyFeature,
    onChangeGdtDisplayMode,
    onSelectGdtCallout,
    onHoverGdtCallout,
    onUpdateGdtCallout,
    onDeleteGdtCallout,
  }

  const drawingPaneProps = {
    drawing,
    drawingFailure,
    drawingVector,
    annotations,
    selectedAnnotationId,
    highlightedAnnotationIds,
    drawingViewport,
    onSelectAnnotation,
    onUpdateDrawingViewport,
  }

  return (
    <section
      ref={canvasRegionRef}
      tabIndex={-1}
      className="pa-panel pa-canvas-column pa-focus-region"
      aria-label="中央画布"
      data-effective-view={effectiveViewMode}
      data-narrow-degraded={isNarrow && viewMode === 'split' ? 'true' : 'false'}
    >
      {/* Contextual Banners: 0 banners in normal state; appear ONLY on real exception / completion */}
      <CanvasNarrowStatusStrip
        isNarrow={isNarrow}
        modelStatusMeta={modelStatusMeta}
        drawingStatusMeta={drawingStatusMeta}
      />

      <CanvasDrawingFailureNotice
        modelRevision={model.revision}
        drawing={drawing}
        drawingFailure={drawingFailure}
        retryDrawingPending={retryDrawingPending}
        retryDrawingFeedback={retryDrawingFeedback}
        retryDrawingButtonRef={retryDrawingButtonRef}
        onRetryDrawing={onRetryDrawing}
      />

      <CanvasCompletionAndSelectionBanners
        naturalCompletionSummary={naturalCompletionSummary}
        selectionInvalidated={selectionInvalidated}
        invalidatedObjectLabel={invalidatedObjectLabel}
        onOpenCompletionView={onOpenCompletionView}
      />

      {/* Main Canvas Stage with Minimal Quiet Overlays */}
      <div className="pa-canvas-stage-wrap">
        {/* Top-Left Quiet Assembly Outline Trigger: ▸ 装配 (N) */}
        <div className="pa-canvas-overlay-tl">
          <AssemblyTreeOverlay
            features={features}
            selectedObjectId={selectedObjectId}
            selectedObjectIds={selectedObjectIds}
            highlightedFeatureIds={highlightedFeatureIds}
            structureOpen={structureOpen}
            objectListRegionRef={objectListRegionRef}
            onToggleStructure={onToggleStructure}
            onCloseStructure={onCloseStructure}
            onSelectFeature={onSelectFeature}
            showAssemblyControls={feature3dAssemblyM1}
            assemblyGroups={feature3dAssemblyM1 ? assemblyGroups : undefined}
            partMeshes={feature3dAssemblyM1 ? partMeshes : undefined}
            hiddenPartIds={hiddenPartIds}
            onTogglePartVisibility={onTogglePartVisibility}
            onSetPartsVisibility={onSetPartsVisibility}
            onSelectPart={onSelectPart}
            compliantPartIds={feature3dAssemblyM1 ? physicsM4?.compliantPartIds : undefined}
          />
          {checksInProgress ? (
            <span className="pa-stage-status-note" aria-label="检查进行中标识">
              检查中…
            </span>
          ) : null}
          <span className="pa-sr-only">
            <span>3D · {formatRevisionDisplay(model.revision)}</span>
            {isDraftDisplay ? <span aria-label="草稿预览标识">草稿</span> : null}
            {sameRevisionAligned ? <span aria-label="同版对齐标识">✓ 同版就绪</span> : null}
          </span>
        </div>

        {/* Top-Right Slim Deformation Legend & Pop-Out Comparison Window Button */}
        <CanvasStageCompareOverlay
          feature3dAssemblyM1={feature3dAssemblyM1}
          maxDisplacementMm={maxDisplacementMm}
          activeDeformationMode={activeDeformationMode}
          activeFloatingView={activeFloatingView}
          complementaryView={complementaryView}
          onToggleFloatingCompare={() =>
            setFloatingView((prev) => (prev === complementaryView ? null : complementaryView))
          }
        />

        {/* Full-Bleed Single View Canvas */}
        <div className="pa-canvas-split">
          {showModelPane ? (
            <section className="pa-viewport-card pa-viewport-clean pa-viewport-transition" aria-label="三维模型视图">
              <CanvasModelPane {...modelPaneSharedProps} inFloatingWindow={false} />
            </section>
          ) : null}

          {showDrawingPane ? (
            <section className="pa-viewport-card pa-viewport-clean pa-drawing-pane pa-viewport-transition" aria-label="二维图纸视图">
              <CanvasDrawingPane {...drawingPaneProps} />
            </section>
          ) : null}
        </div>

        {/* Independent Draggable & Resizable Floating Comparison Window */}
        {activeFloatingView ? (
          <FloatingCompareWindow
            viewKind={activeFloatingView}
            onDock={() => setFloatingView(null)}
            onSwap={
              onChangeViewMode
                ? () => {
                    const nextMain = activeFloatingView
                    const nextFloat: FloatingCompareViewKind =
                      nextMain === 'model' ? 'drawing' : 'model'
                    onChangeViewMode(nextMain)
                    setFloatingView(nextFloat)
                  }
                : undefined
            }
          >
            {activeFloatingView === 'model' ? (
              <section className="pa-viewport-card pa-viewport-clean" aria-label="三维模型对比视图">
                <CanvasModelPane {...modelPaneSharedProps} inFloatingWindow={true} />
              </section>
            ) : (
              <section
                className="pa-viewport-card pa-viewport-clean pa-drawing-pane"
                aria-label="二维图纸对比视图"
              >
                <CanvasDrawingPane {...drawingPaneProps} />
              </section>
            )}
          </FloatingCompareWindow>
        ) : null}

        {previewMessage ? (
          <div className="pa-preview-toast" role="status">
            <span>{previewMessage}</span>
          </div>
        ) : null}
      </div>

      {/* Flush 30px Selection Strip directly above Bottom Viewport Bar (100% hidden when 0 selected) */}
      <ContextActionPill
        selectedFeature={selectedFeature}
        sidebarMode={sidebarMode}
        contextActionFeedback={contextActionFeedback}
        onBringIntoNextPrompt={onBringIntoNextPrompt}
        onCopyToExternalSession={onCopyToExternalSession}
        onClearSelection={onClearSelection}
        assemblyMode={feature3dAssemblyM1}
        selectedAssemblyItems={feature3dAssemblyM1 ? selectedAssemblyItems : undefined}
        additivePickMode={feature3dAssemblyM1 ? additivePickMode : false}
        onExecuteAssemblyAction={feature3dAssemblyM1 ? onExecuteAssemblyAction : undefined}
        datums={feature3dAssemblyM1 ? datums : undefined}
        featureKindById={feature3dAssemblyM1 ? featureKindById : undefined}
        onAssignDatum={feature3dAssemblyM1 ? onAssignDatum : undefined}
        onCreateGdtControl={feature3dAssemblyM1 ? onCreateGdtControl : undefined}
        currentPhysics={feature3dAssemblyM1 ? physicsM4?.physicsSpec : undefined}
        onSavePhysics={feature3dAssemblyM1 ? physicsM4?.onSavePhysics : undefined}
        onImportMicMatrix={feature3dAssemblyM1 ? physicsM4?.onImportMicMatrix : undefined}
      />

      {/* Unified 30px Borderless Bottom Viewport Control Bar */}
      <CanvasViewportToolbar
        showModelPane={showModelPane}
        showDrawingPane={showDrawingPane}
        camera={camera}
        drawingViewport={drawingViewport}
        feature3dAssemblyM1={feature3dAssemblyM1}
        explosionFactor={explosionFactor}
        xrayMode={xrayMode}
        gdtDisplayMode={gdtDisplayMode}
        activeCameraPreset={activeCameraPreset}
        activeDeformationMode={activeDeformationMode}
        activeExaggerationScale={activeExaggerationScale}
        animationPlaying={animationPlaying}
        onToggleAnimationPlaying={toggleAnimationPlaying}
        onChangeDeformationMode={physicsM4?.onChangeDeformationMode}
        onChangeExaggerationScale={physicsM4?.onChangeExaggerationScale}
        onChangeExplosionFactor={onChangeExplosionFactor}
        onToggleXrayMode={onToggleXrayMode}
        onChangeGdtDisplayMode={onChangeGdtDisplayMode}
        onSelectCameraPreset={onSelectCameraPreset}
        onUpdateCamera={onUpdateCamera}
        onUpdateDrawingViewport={onUpdateDrawingViewport}
      />
    </section>
  )
}
