import type { RefObject } from 'react'
import {
  formatPartialDrawingFailureMessage,
  type M2ArtifactSlotState,
  type M2DrawingAnnotationItem,
  type M2DrawingFailureNotice,
  type M2DrawingVector,
  type M2DrawingViewportState,
} from '../../m2WorkbenchBridge'
import { M2VectorDrawingViewport } from '../../M2VectorDrawingViewport'

export interface CanvasDrawingPaneProps {
  readonly drawing: M2ArtifactSlotState
  readonly drawingFailure: M2DrawingFailureNotice | null
  readonly drawingVector?: M2DrawingVector | null
  readonly annotations: readonly M2DrawingAnnotationItem[]
  readonly selectedAnnotationId: string | null
  readonly highlightedAnnotationIds: ReadonlySet<string>
  readonly drawingViewport: M2DrawingViewportState
  readonly onSelectAnnotation: (annotation: M2DrawingAnnotationItem) => void
  readonly onUpdateDrawingViewport: (
    updater: (prev: M2DrawingViewportState) => M2DrawingViewportState,
  ) => void
}

export function CanvasDrawingPane({
  drawing,
  drawingFailure,
  drawingVector = null,
  annotations,
  selectedAnnotationId,
  highlightedAnnotationIds,
  drawingViewport,
  onSelectAnnotation,
  onUpdateDrawingViewport,
}: CanvasDrawingPaneProps) {
  if (drawing.status === 'empty') {
    return (
      <div className="pa-viewport-empty">
        <p className="pa-muted">当前暂无二维图纸，等待投影完成后自动展示。</p>
      </div>
    )
  }

  return (
    <div className="pa-viewport-body">
      {drawingVector ? (
        <M2VectorDrawingViewport
          drawingVector={drawingVector}
          drawingRevision={drawing.revision}
          drawingFailure={drawingFailure}
          annotations={annotations}
          selectedAnnotationId={selectedAnnotationId}
          highlightedAnnotationIds={highlightedAnnotationIds}
          drawingViewport={drawingViewport}
          onSelectAnnotation={onSelectAnnotation}
          onUpdateDrawingViewport={onUpdateDrawingViewport}
        />
      ) : (
        <div className="pa-annotation-list" role="group" aria-label="图纸尺寸标注拾取区">
          {annotations.map((ann) => {
            const isSelected = selectedAnnotationId === ann.annotationId
            const isHighlighted = highlightedAnnotationIds.has(ann.annotationId)
            return (
              <button
                key={ann.annotationId}
                type="button"
                data-annotation-id={ann.annotationId}
                data-highlighted={isHighlighted ? 'true' : 'false'}
                aria-pressed={isSelected}
                className={`pa-canvas-chip ${isHighlighted ? 'pa-canvas-chip-highlighted' : ''} ${isSelected ? 'pa-canvas-chip-selected' : ''}`}
                onClick={() => onSelectAnnotation(ann)}
              >
                <span className="pa-chip-title">{ann.label}</span>
                <span className="pa-mono">{ann.valueText}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export interface CanvasDrawingFailureNoticeProps {
  readonly modelRevision: string | null
  readonly drawing: M2ArtifactSlotState
  readonly drawingFailure: M2DrawingFailureNotice | null
  readonly retryDrawingPending: boolean
  readonly retryDrawingFeedback: string | null
  readonly retryDrawingButtonRef?: RefObject<HTMLButtonElement | null>
  readonly onRetryDrawing: () => void
}

export function CanvasDrawingFailureNotice({
  modelRevision,
  drawing,
  drawingFailure,
  retryDrawingPending,
  retryDrawingFeedback,
  retryDrawingButtonRef,
  onRetryDrawing,
}: CanvasDrawingFailureNoticeProps) {
  if (drawingFailure) {
    return (
      <div
        className="pa-danger-box pa-partial-fail-strip"
        role="alert"
        aria-label="部分产物失败提示"
      >
        <div className="pa-header">
          <div className="pa-row">
            <strong>
              {formatPartialDrawingFailureMessage(
                modelRevision,
                drawingFailure,
                drawing.status === 'ready' ? drawing.revision : null,
              )}
            </strong>
            <span className="pa-muted">原因：{drawingFailure.reason}</span>
          </div>
          <button
            ref={retryDrawingButtonRef}
            type="button"
            className="pa-btn pa-btn-primary pa-btn-sm"
            disabled={retryDrawingPending}
            onClick={onRetryDrawing}
          >
            {retryDrawingPending ? '正在重试图纸…' : '重试图纸'}
          </button>
        </div>
        {retryDrawingFeedback ? (
          <span role="status" className="pa-muted">
            {retryDrawingFeedback}
          </span>
        ) : null}
      </div>
    )
  }

  if (retryDrawingFeedback) {
    return (
      <div className="pa-pass-box pa-canvas-alert-strip" role="status">
        <span>{retryDrawingFeedback}</span>
      </div>
    )
  }

  return null
}
