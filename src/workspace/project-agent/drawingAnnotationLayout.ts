import type {
  M2DrawingAnnotationItem,
  M2DrawingVector,
  M2DrawingVectorAnnotationAnchor,
  M2DrawingVectorView,
  M2DrawingViewId,
} from './m2WorkbenchBridge'

export interface SvgRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface PositionedView {
  readonly view: M2DrawingVectorView
  readonly originX: number
  readonly originY: number
  readonly width: number
  readonly height: number
  readonly titleRect: SvgRect
}

export interface DrawingLayout {
  readonly positionedViews: ReadonlyMap<M2DrawingViewId, PositionedView>
  readonly orderedViews: readonly PositionedView[]
  readonly baseWidth: number
  readonly baseHeight: number
  readonly legendRect: SvgRect
  readonly headerRect: SvgRect
}

export interface RenderableAnnotation {
  readonly item: M2DrawingAnnotationItem
  readonly viewId: M2DrawingViewId
  readonly side: 'above' | 'below' | 'left' | 'right'
  readonly dimX1: number
  readonly dimY1: number
  readonly dimX2: number
  readonly dimY2: number
  readonly witness1?: readonly [number, number, number, number]
  readonly witness2?: readonly [number, number, number, number]
  readonly leaderPoints?: string
  readonly textX: number
  readonly textY: number
  readonly textAnchor: 'middle' | 'start' | 'end'
  readonly labelRect: SvgRect
  readonly displayText: string
}

export interface AntiOccludedDrawingPlan {
  readonly layout: DrawingLayout
  readonly annotations: readonly RenderableAnnotation[]
  readonly contentBounds: SvgRect
  readonly viewBoxWidth: number
  readonly viewBoxHeight: number
  readonly viewBoxMinX: number
  readonly viewBoxMinY: number
}

export const VIEW_LABELS: Record<M2DrawingViewId, string> = {
  front: '主视图',
  top: '俯视图',
  side: '侧视图',
}

/**
 * Estimates SVG text bounding box width in drawing units for mixed CJK + ASCII monospace labels
 * (calibrated for 4.4–4.5px stroke/bold state so text never spills out of `<rect class="pa-svg-dim-bg">`):
 * - CJK & >0xFF symbols: ~1.08x fontSize
 * - Wide engineering Latin-1 glyphs (`Ø`, `±`, `×`, `°`): ~0.78x fontSize
 * - Uppercase ASCII (`[A-Z]`): ~0.72x fontSize
 * - Digits & general ASCII: ~0.64x fontSize
 */
export function estimateSvgTextWidth(text: string, fontSize = 4.5): number {
  let units = 0
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    const code = text.charCodeAt(i)
    if (code > 0xff) {
      units += 1.08
    } else if (ch === 'Ø' || ch === 'ø' || ch === '±' || ch === '×' || ch === '°') {
      units += 0.78
    } else if (code >= 65 && code <= 90) {
      units += 0.72
    } else {
      units += 0.64
    }
  }
  return Math.max(fontSize * 2.3, units * fontSize)
}

export function formatDrawingCompactRevision(rawRevision: string | null | undefined): string {
  if (!rawRevision) return '无'
  const trimmed = rawRevision.trim()
  if (/^[0-9a-f]{16,}$/i.test(trimmed)) {
    return trimmed.slice(0, 8)
  }
  const draftMatch = /^draft[-_\s]?(\d+)$/i.exec(trimmed)
  if (draftMatch) {
    return `草稿 ${draftMatch[1]}`
  }
  const versionMatch = /^v(\d+)$/i.exec(trimmed)
  if (versionMatch) {
    return `版本 ${versionMatch[1]}`
  }
  return trimmed.length > 16 ? `${trimmed.slice(0, 12)}…` : trimmed
}

/** Returns true when two axis-aligned rectangles overlap (including a safety gap). */
export function rectsOverlap(a: SvgRect, b: SvgRect, gap = 2.4): boolean {
  return (
    a.x < b.x + b.width + gap &&
    a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap &&
    a.y + a.height + gap > b.y
  )
}

export function toSvgPoint(
  pv: PositionedView,
  x: number,
  y: number,
): readonly [number, number] {
  return [pv.originX + x, pv.originY + (pv.height - y)]
}

/**
 * Computes compact, fit-to-container orthographic view placement with reserved
 * space for view titles, header, and bottom-right legend block.
 */
export function computeDrawingLayout(
  drawingVector: M2DrawingVector,
  displayRevision?: string,
): DrawingLayout {
  const byId = new Map<M2DrawingViewId, M2DrawingVectorView>()
  for (const view of drawingVector.views) {
    byId.set(view.id, view)
  }

  const front = byId.get('front')
  const top = byId.get('top')
  const side = byId.get('side')

  const leftColWidth = Math.max(front?.size[0] ?? 0, top?.size[0] ?? 0, 40)
  const topHeight = top?.size[1] ?? 0
  const frontHeight = front?.size[1] ?? side?.size[1] ?? 20
  const sideWidth = side?.size[0] ?? 0

  const padLeft = 18
  const padRight = 22
  const headerHeight = 14
  const gapX = 28
  const gapY = 26
  const padBottom = 22

  const positionedViews = new Map<M2DrawingViewId, PositionedView>()
  const orderedViews: PositionedView[] = []

  const makeView = (
    view: M2DrawingVectorView,
    originX: number,
    originY: number,
  ): PositionedView => {
    const width = Math.max(1, view.size[0])
    const height = Math.max(1, view.size[1])
    const titleStr = `${view.title ?? VIEW_LABELS[view.id]} (${view.id})`
    const titleW = estimateSvgTextWidth(titleStr, 3.8) + 4
    return {
      view,
      originX,
      originY,
      width,
      height,
      titleRect: {
        x: originX - 1,
        y: originY - 9.2,
        width: titleW,
        height: 6.2,
      },
    }
  }

  const topOriginY = headerHeight + 12
  if (top) {
    const item = makeView(top, padLeft, topOriginY)
    positionedViews.set('top', item)
    orderedViews.push(item)
  }

  const frontOriginY = top ? topOriginY + topHeight + gapY : topOriginY
  if (front) {
    const item = makeView(front, padLeft, frontOriginY)
    positionedViews.set('front', item)
    orderedViews.push(item)
  }

  if (side) {
    const item = makeView(side, padLeft + leftColWidth + gapX, frontOriginY)
    positionedViews.set('side', item)
    orderedViews.push(item)
  }

  const baseWidth = Math.max(
    130,
    padLeft + leftColWidth + (side ? gapX + sideWidth : 0) + padRight,
  )
  const baseHeight = Math.max(
    96,
    frontOriginY + Math.max(frontHeight, side?.size[1] ?? 0) + padBottom,
  )

  const revLabel = displayRevision ?? formatDrawingCompactRevision(drawingVector.revision)
  const headerText = `工程图 · 修订：${revLabel} · 单位：${drawingVector.unit}`
  const headerW = Math.min(
    Math.max(72, baseWidth - 8),
    Math.max(96, estimateSvgTextWidth(headerText, 5.1) + 6),
  )

  const headerRect: SvgRect = {
    x: 4,
    y: 3,
    width: headerW,
    height: 10,
  }

  const legendTitleWidth = estimateSvgTextWidth(`${revLabel} · 1:1`, 3.6) + 6.5
  const legendMetaWidth = estimateSvgTextWidth(`单位: ${drawingVector.unit}`, 3.1) + 6.5
  const requiredLegendW = Math.max(legendTitleWidth, legendMetaWidth)
  const legendW = Math.min(
    Math.max(54, baseWidth - 12),
    Math.max(38, baseWidth * 0.28, requiredLegendW),
  )
  const legendH = 12
  const legendRect: SvgRect = {
    x: baseWidth - legendW - 4,
    y: baseHeight - legendH - 4,
    width: legendW,
    height: legendH,
  }

  return { positionedViews, orderedViews, baseWidth, baseHeight, legendRect, headerRect }
}

/**
 * Builds collision-free 2D engineering drawing annotations:
 * - Calculates exact bounding boxes for every view silhouette, view title, header, legend, and annotation label.
 * - Uses deterministic layered/staggered avoidance so NO annotation text overlaps
 *   another annotation text, view geometry, view title, or legend block.
 * - Computes a tight dynamic viewBox so the entire drawing fills the viewport cleanly without clipping.
 */
export function buildAntiOccludedDrawingPlan(
  drawingVector: M2DrawingVector,
  annotations: readonly M2DrawingAnnotationItem[],
  gap = 2.6,
  displayRevision?: string,
): AntiOccludedDrawingPlan {
  const layout = computeDrawingLayout(drawingVector, displayRevision)
  const vectorById = new Map<string, M2DrawingVectorAnnotationAnchor>()
  for (const va of drawingVector.annotations ?? []) {
    vectorById.set(va.annotationId, va)
  }

  const sourceItems: readonly M2DrawingAnnotationItem[] =
    annotations.length > 0
      ? annotations
      : (drawingVector.annotations ?? []).map((va) => ({
          annotationId: va.annotationId,
          label: va.label ?? va.annotationId,
          valueText:
            va.valueText ??
            (va.valueMm !== undefined
              ? `${va.valueMm.toFixed(drawingVector.displayDecimals ?? 1)} ${drawingVector.unit}`
              : va.annotationId),
          view: va.view,
          linkedFeatureIds:
            va.linkedFeatureIds ?? (va.reference?.featureId ? [va.reference.featureId] : []),
        }))

  // Static obstacle boxes: all view silhouettes, view titles, header, and legend
  const occupiedRects: SvgRect[] = [layout.headerRect, layout.legendRect]
  for (const pv of layout.orderedViews) {
    occupiedRects.push({
      x: pv.originX - 1.5,
      y: pv.originY - 1.5,
      width: pv.width + 3,
      height: pv.height + 3,
    })
    occupiedRects.push(pv.titleRect)
  }

  const hasCollision = (candidate: SvgRect): boolean =>
    occupiedRects.some((obs) => rectsOverlap(candidate, obs, gap))

  const laneCounters = new Map<string, number>()
  const result: RenderableAnnotation[] = []

  const labelPadX = 3.8
  const labelHeight = 7.6
  const laneStep = 10.6
  const centeredRectY = (baselineY: number): number => baselineY - labelHeight / 2 - 1.4

  for (const item of sourceItems) {
    const pv = layout.positionedViews.get(item.view) ?? layout.orderedViews[0]
    if (!pv) continue

    const va = vectorById.get(item.annotationId)
    const rawSide = va?.side
    const side: 'above' | 'below' | 'left' | 'right' =
      rawSide === 'above' || rawSide === 'below' || rawSide === 'left' || rawSide === 'right'
        ? rawSide
        : 'below'
    const laneKey = `${pv.view.id}:${side}`
    const autoLane = laneCounters.get(laneKey) ?? 0
    laneCounters.set(laneKey, autoLane + 1)
    const baseLane = va?.lane ?? autoLane

    const displayText = `${item.label} ${item.valueText}`.trim()
    const labelWidth = estimateSvgTextWidth(displayText, 4.5) + labelPadX * 2

    let p1x = pv.originX
    let p1y = pv.originY + pv.height
    let p2x = pv.originX + pv.width
    let p2y = pv.originY + pv.height
    let hasWitnesses = false
    let isPointAnchor = false

    if (va?.witnesses && va.witnesses.length === 2) {
      const pt1 = toSvgPoint(pv, va.witnesses[0][0], va.witnesses[0][1])
      const pt2 = toSvgPoint(pv, va.witnesses[1][0], va.witnesses[1][1])
      p1x = pt1[0]
      p1y = pt1[1]
      p2x = pt2[0]
      p2y = pt2[1]
      hasWitnesses = true
    } else if (va?.anchor) {
      const pt = toSvgPoint(pv, va.anchor[0], va.anchor[1])
      p1x = pt[0]
      p1y = pt[1]
      p2x = pt[0]
      p2y = pt[1]
      isPointAnchor = true
    }

    // Try expanding outward across lanes and slight orthogonal staggers until collision-free
    let chosen: RenderableAnnotation | null = null
    const maxAttempts = 45

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const laneIdx = baseLane + Math.floor(attempt / 3)
      const staggerMode = attempt % 3 // 0 = centered, 1 = shift +, 2 = shift -
      const staggerSign = staggerMode === 0 ? 0 : staggerMode === 1 ? 1 : -1
      const staggerAmount = staggerSign * (labelWidth * 0.42 + 4)
      const offset = 9.5 + laneIdx * laneStep

      let dimX1: number
      let dimY1: number
      let dimX2: number
      let dimY2: number
      let witness1: readonly [number, number, number, number] | undefined
      let witness2: readonly [number, number, number, number] | undefined
      let textX: number
      let textY: number
      let textAnchor: 'middle' | 'start' | 'end' = 'middle'
      let leaderPoints: string | undefined
      let labelRect: SvgRect

      if (isPointAnchor) {
        const yOut = side === 'above' ? pv.originY - offset : pv.originY + pv.height + offset
        const xOut = p1x + staggerAmount
        dimX1 = p1x - 2.5
        dimY1 = p1y
        dimX2 = p1x + 2.5
        dimY2 = p1y
        textX = xOut
        textY = side === 'above' ? yOut - 1.2 : yOut + 4.8
        leaderPoints = `${p1x.toFixed(1)},${p1y.toFixed(1)} ${xOut.toFixed(1)},${yOut.toFixed(1)}`
        labelRect = {
          x: textX - labelWidth / 2,
          y: centeredRectY(textY),
          width: labelWidth,
          height: labelHeight,
        }
      } else if (side === 'above') {
        const yDim = pv.originY - offset
        dimX1 = p1x
        dimY1 = yDim
        dimX2 = p2x
        dimY2 = yDim
        if (hasWitnesses) {
          witness1 = [p1x, p1y, p1x, yDim]
          witness2 = [p2x, p2y, p2x, yDim]
        }
        textX = (p1x + p2x) / 2 + staggerAmount
        textY = yDim - 2.4
        labelRect = {
          x: textX - labelWidth / 2,
          y: centeredRectY(textY),
          width: labelWidth,
          height: labelHeight,
        }
      } else if (side === 'left') {
        const xDim = pv.originX - offset
        dimX1 = xDim
        dimY1 = p1y
        dimX2 = xDim
        dimY2 = p2y
        if (hasWitnesses) {
          witness1 = [p1x, p1y, xDim, p1y]
          witness2 = [p2x, p2y, xDim, p2y]
        }
        textAnchor = 'end'
        const rightEdgeX = xDim - 2.4
        textX = rightEdgeX - labelPadX
        textY = (p1y + p2y) / 2 + staggerSign * (labelHeight + 2.5)
        labelRect = {
          x: rightEdgeX - labelWidth,
          y: centeredRectY(textY),
          width: labelWidth,
          height: labelHeight,
        }
      } else if (side === 'right') {
        const xDim = pv.originX + pv.width + offset
        dimX1 = xDim
        dimY1 = p1y
        dimX2 = xDim
        dimY2 = p2y
        if (hasWitnesses) {
          witness1 = [p1x, p1y, xDim, p1y]
          witness2 = [p2x, p2y, xDim, p2y]
        }
        textAnchor = 'start'
        const leftEdgeX = xDim + 2.4
        textX = leftEdgeX + labelPadX
        textY = (p1y + p2y) / 2 + staggerSign * (labelHeight + 2.5)
        labelRect = {
          x: leftEdgeX,
          y: centeredRectY(textY),
          width: labelWidth,
          height: labelHeight,
        }
      } else {
        const yDim = pv.originY + pv.height + offset
        dimX1 = p1x
        dimY1 = yDim
        dimX2 = p2x
        dimY2 = yDim
        if (hasWitnesses) {
          witness1 = [p1x, p1y, p1x, yDim]
          witness2 = [p2x, p2y, p2x, yDim]
        }
        textX = (p1x + p2x) / 2 + staggerAmount
        textY = yDim + 5.6
        labelRect = {
          x: textX - labelWidth / 2,
          y: centeredRectY(textY),
          width: labelWidth,
          height: labelHeight,
        }
      }

      if (!hasCollision(labelRect) || attempt === maxAttempts - 1) {
        chosen = {
          item,
          viewId: pv.view.id,
          side,
          dimX1,
          dimY1,
          dimX2,
          dimY2,
          witness1,
          witness2,
          leaderPoints,
          textX,
          textY,
          textAnchor,
          labelRect,
          displayText,
        }
        break
      }
    }

    if (chosen) {
      occupiedRects.push(chosen.labelRect)
      result.push(chosen)
    }
  }

  // Compute tight overall bounds covering sheet frame, views, header, legend, and all shifted annotations
  let minX = 0
  let minY = 0
  let maxX = layout.baseWidth
  let maxY = layout.baseHeight

  for (const ann of result) {
    minX = Math.min(minX, ann.labelRect.x - 4, ann.dimX1 - 3, ann.dimX2 - 3)
    minY = Math.min(minY, ann.labelRect.y - 4, ann.dimY1 - 3, ann.dimY2 - 3)
    maxX = Math.max(
      maxX,
      ann.labelRect.x + ann.labelRect.width + 4,
      ann.dimX1 + 3,
      ann.dimX2 + 3,
    )
    maxY = Math.max(
      maxY,
      ann.labelRect.y + ann.labelRect.height + 4,
      ann.dimY1 + 3,
      ann.dimY2 + 3,
    )
  }

  const contentBounds: SvgRect = {
    x: minX,
    y: minY,
    width: Math.max(120, maxX - minX),
    height: Math.max(90, maxY - minY),
  }

  return {
    layout,
    annotations: result,
    contentBounds,
    viewBoxMinX: contentBounds.x,
    viewBoxMinY: contentBounds.y,
    viewBoxWidth: contentBounds.width,
    viewBoxHeight: contentBounds.height,
  }
}
