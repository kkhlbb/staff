import {
  useMemo,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react'
import {
  buildAntiOccludedDrawingPlan,
  formatDrawingCompactRevision,
  toSvgPoint,
  VIEW_LABELS,
} from './drawingAnnotationLayout'
import {
  formatRevisionDisplay,
  type M2DrawingAnnotationItem,
  type M2DrawingFailureNotice,
  type M2DrawingVector,
  type M2DrawingViewportState,
} from './m2WorkbenchBridge'

export interface M2VectorDrawingViewportProps {
  readonly drawingVector: M2DrawingVector
  readonly drawingRevision: string | null
  readonly drawingFailure: M2DrawingFailureNotice | null
  readonly annotations: readonly M2DrawingAnnotationItem[]
  readonly selectedAnnotationId: string | null
  readonly highlightedAnnotationIds: ReadonlySet<string>
  readonly drawingViewport: M2DrawingViewportState
  readonly onSelectAnnotation: (annotation: M2DrawingAnnotationItem) => void
  readonly onUpdateDrawingViewport: (
    updater: (prev: M2DrawingViewportState) => M2DrawingViewportState,
  ) => void
}

export function M2VectorDrawingViewport({
  drawingVector,
  drawingRevision,
  drawingFailure,
  annotations,
  selectedAnnotationId,
  highlightedAnnotationIds,
  drawingViewport,
  onSelectAnnotation,
  onUpdateDrawingViewport,
}: M2VectorDrawingViewportProps) {
  const rawRevision = drawingRevision ?? drawingVector.revision
  const displayRev = useMemo(() => {
    const formatted = formatRevisionDisplay(rawRevision)
    return formatDrawingCompactRevision(formatted)
  }, [rawRevision])

  const plan = useMemo(
    () => buildAntiOccludedDrawingPlan(drawingVector, annotations, 2.6, displayRev),
    [drawingVector, annotations, displayRev],
  )
  const { layout, annotations: renderableAnnotations } = plan

  const scale = Math.max(0.5, Math.min(3, drawingViewport.zoomPercent / 100))
  const vbWidth = plan.viewBoxWidth / scale
  const vbHeight = plan.viewBoxHeight / scale
  const vbX = plan.viewBoxMinX + (plan.viewBoxWidth - vbWidth) / 2 - drawingViewport.panX
  const vbY = plan.viewBoxMinY + (plan.viewBoxHeight - vbHeight) / 2 - drawingViewport.panY
  const viewBoxStr = `${vbX.toFixed(2)} ${vbY.toFixed(2)} ${vbWidth.toFixed(2)} ${vbHeight.toFixed(2)}`

  const dragRef = useRef<{ x: number; y: number } | null>(null)

  const handleMouseDown = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (event.button !== 0) return
    dragRef.current = { x: event.clientX, y: event.clientY }
  }

  const handleMouseMove = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (!dragRef.current) return
    const dx = event.clientX - dragRef.current.x
    const dy = event.clientY - dragRef.current.y
    dragRef.current = { x: event.clientX, y: event.clientY }
    if (dx === 0 && dy === 0) return
    onUpdateDrawingViewport((prev) => ({
      ...prev,
      panX: Math.round((prev.panX + dx * 0.5) * 10) / 10,
      panY: Math.round((prev.panY + dy * 0.5) * 10) / 10,
    }))
  }

  const handleMouseUp = () => {
    dragRef.current = null
  }

  const handleWheel = (event: ReactWheelEvent<SVGSVGElement>) => {
    const delta = event.deltaY < 0 ? 25 : -25
    onUpdateDrawingViewport((prev) => ({
      ...prev,
      zoomPercent: Math.max(50, Math.min(300, prev.zoomPercent + delta)),
    }))
  }

  const handleAnnotationKeyDown = (
    event: ReactKeyboardEvent<SVGGElement>,
    item: M2DrawingAnnotationItem,
  ) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onSelectAnnotation(item)
    }
  }

  return (
    <div
      className="pa-drawing-svg-stage"
      data-testid="m2-drawing-vector-stage"
      data-drawing-revision={drawingRevision ?? drawingVector.revision}
      data-old-drawing-fallback={drawingFailure ? 'true' : 'false'}
    >
      <svg
        data-testid="m2-drawing-svg"
        className="pa-drawing-svg"
        viewBox={viewBoxStr}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={`二维矢量工程图（${displayRev}，单位 ${drawingVector.unit}）`}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onWheel={handleWheel}
      >
        {/* Engineering Sheet Border Frame (fit-to-content edge-to-edge) */}
        <rect
          x={(plan.viewBoxMinX + 1.2).toFixed(2)}
          y={(plan.viewBoxMinY + 1.2).toFixed(2)}
          width={Math.max(10, plan.viewBoxWidth - 2.4).toFixed(2)}
          height={Math.max(10, plan.viewBoxHeight - 2.4).toFixed(2)}
          rx="1.2"
          className="pa-svg-frame"
        />

        {/* Title / Unit / Revision Header */}
        <g data-testid="m2-drawing-header">
          <text x="5" y="9" className="pa-svg-header-text">
            工程图 · 修订：{displayRev} · 单位：{drawingVector.unit}
          </text>
          {drawingFailure ? (
            <text x="5" y="16" className="pa-svg-fallback-text" data-testid="m2-drawing-fallback-badge">
              旧图回退：保留 {displayRev} 矢量与标注（新修订图纸失败）
            </text>
          ) : null}
        </g>

        {/* Orthographic Views (front / top / side) */}
        {layout.orderedViews.map((pv) => {
          const title = pv.view.title ?? VIEW_LABELS[pv.view.id]
          return (
            <g key={pv.view.id} data-view-id={pv.view.id}>
              <text
                x={pv.originX}
                y={pv.originY - 3.6}
                className="pa-svg-view-title"
                data-view-title={pv.view.id}
              >
                {title} ({pv.view.id})
              </text>

              {/* Solid outline lines */}
              {pv.view.lines.map((line, idx) => {
                const [x1, y1] = toSvgPoint(pv, line.x1, line.y1)
                const [x2, y2] = toSvgPoint(pv, line.x2, line.y2)
                return (
                  <line
                    key={`line-${pv.view.id}-${idx}`}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    className="pa-svg-outline"
                    data-primitive="line"
                  />
                )
              })}

              {/* Circles */}
              {pv.view.circles.map((circle, idx) => {
                const [cx, cy] = toSvgPoint(pv, circle.cx, circle.cy)
                return (
                  <circle
                    key={`circle-${pv.view.id}-${idx}`}
                    cx={cx}
                    cy={cy}
                    r={circle.r}
                    className="pa-svg-circle"
                    data-primitive="circle"
                  />
                )
              })}

              {/* Hidden dashed lines */}
              {pv.view.hiddenLines.map((line, idx) => {
                const [x1, y1] = toSvgPoint(pv, line.x1, line.y1)
                const [x2, y2] = toSvgPoint(pv, line.x2, line.y2)
                return (
                  <line
                    key={`hidden-${pv.view.id}-${idx}`}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    strokeDasharray="3 2"
                    className="pa-svg-hidden"
                    data-primitive="hidden-line"
                  />
                )
              })}
            </g>
          )
        })}

        {/* Feature-bound Dimension Annotations (anti-occluded bounding-box layout) */}
        <g data-testid="m2-drawing-annotations">
          {renderableAnnotations.map((entry) => {
            const isSelected = selectedAnnotationId === entry.item.annotationId
            const isHighlighted = highlightedAnnotationIds.has(entry.item.annotationId)
            return (
              <g
                key={entry.item.annotationId}
                role="button"
                tabIndex={0}
                data-svg-annotation-id={entry.item.annotationId}
                data-annotation-id={entry.item.annotationId}
                data-highlighted={isHighlighted ? 'true' : 'false'}
                data-selected={isSelected ? 'true' : 'false'}
                data-label-rect={`${entry.labelRect.x.toFixed(1)},${entry.labelRect.y.toFixed(1)},${entry.labelRect.width.toFixed(1)},${entry.labelRect.height.toFixed(1)}`}
                aria-pressed={isSelected}
                aria-label={`${entry.item.label} ${entry.item.valueText}`}
                className={
                  isSelected
                    ? 'pa-svg-annotation pa-svg-annotation-selected'
                    : isHighlighted
                      ? 'pa-svg-annotation pa-svg-annotation-highlighted'
                      : 'pa-svg-annotation'
                }
                onClick={(event) => {
                  event.stopPropagation()
                  onSelectAnnotation(entry.item)
                }}
                onKeyDown={(event) => handleAnnotationKeyDown(event, entry.item)}
              >
                {entry.witness1 ? (
                  <line
                    x1={entry.witness1[0]}
                    y1={entry.witness1[1]}
                    x2={entry.witness1[2]}
                    y2={entry.witness1[3]}
                    className="pa-svg-dim-witness"
                  />
                ) : null}
                {entry.witness2 ? (
                  <line
                    x1={entry.witness2[0]}
                    y1={entry.witness2[1]}
                    x2={entry.witness2[2]}
                    y2={entry.witness2[3]}
                    className="pa-svg-dim-witness"
                  />
                ) : null}
                {entry.leaderPoints ? (
                  <polyline
                    points={entry.leaderPoints}
                    fill="none"
                    className="pa-svg-dim-witness"
                  />
                ) : null}
                <line
                  x1={entry.dimX1}
                  y1={entry.dimY1}
                  x2={entry.dimX2}
                  y2={entry.dimY2}
                  className="pa-svg-dim-line"
                />
                <rect
                  x={entry.labelRect.x}
                  y={entry.labelRect.y}
                  width={entry.labelRect.width}
                  height={entry.labelRect.height}
                  rx="1.2"
                  className="pa-svg-dim-bg"
                />
                <text
                  x={entry.textX}
                  y={entry.textY}
                  textAnchor={entry.textAnchor}
                  className="pa-svg-dim-text"
                >
                  {entry.displayText}
                </text>
              </g>
            )
          })}
        </g>

        {/* Compact Non-Overlapping Legend Block */}
        <g data-testid="m2-drawing-legend">
          <title>{rawRevision}</title>
          <rect
            x={layout.legendRect.x}
            y={layout.legendRect.y}
            width={layout.legendRect.width}
            height={layout.legendRect.height}
            rx="1.2"
            className="pa-svg-legend-box"
          />
          <text
            x={layout.legendRect.x + 2.5}
            y={layout.legendRect.y + 4.8}
            className="pa-svg-legend-title"
          >
            {displayRev} · 1:1
          </text>
          <text
            x={layout.legendRect.x + 2.5}
            y={layout.legendRect.y + 9.4}
            className="pa-svg-legend-meta"
          >
            单位: {drawingVector.unit}
          </text>
        </g>
      </svg>
    </div>
  )
}
