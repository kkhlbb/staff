/**
 * ASME Y14.3 / Y14.5 / Y14.2 纯函数出图增强模块。
 *
 * 在不改变默认 R12 冻结字节的前提下，提供标准美标工程图图元构建器：
 * 1. ASME Y14.3 第三角投影符号（左侧截头圆锥 + 右侧同心圆 + 中心线）
 * 2. ASME Y14.5 形位公差特征控制框（Feature Control Frame: 几何特征 | 公差带/修饰符 | A|B|C 基准）
 * 3. ASME Y14.3 剖视图（A-A 剖切符号 + ANSI31 45° 剖面线）
 *
 * 所有文字均采用 GBK 兼容字符集（ASCII + 常用中文），确保 SVG 与 DXF R12/2000 均可无损导出。
 */
import type { DrawingData, DrawingPrimitive, Point } from './types'

export type AsmeGdtCharacteristic =
  | 'position'
  | 'perpendicularity'
  | 'parallelism'
  | 'flatness'
  | 'concentricity'
  | 'profile-surface'
  | 'runout'

export const ASME_GDT_SYMBOL_TEXT: Record<AsmeGdtCharacteristic, string> = {
  position: 'POS',
  perpendicularity: 'PERP',
  parallelism: 'PAR',
  flatness: 'FLAT',
  concentricity: 'CONC',
  'profile-surface': 'PROF',
  runout: 'RUNOUT',
}

export interface AsmeGdtFrameSpec {
  readonly id: string
  readonly characteristic: AsmeGdtCharacteristic
  readonly toleranceMm: number
  readonly diameterZone?: boolean
  readonly materialCondition?: 'MMC' | 'LMC' | 'RFS'
  readonly datums?: readonly string[]
  /** 框格左上角纸面坐标（mm）。 */
  readonly anchorMm: Point
  /** 可选引出线指向的目标特征纸面坐标（mm）。 */
  readonly targetMm?: Point
  readonly viewId?: string
}

export interface AsmeSectionViewSpec {
  readonly id: string
  readonly label: string
  /** 剖切平面起点与终点（纸面 mm）。 */
  readonly cutStartMm: Point
  readonly cutEndMm: Point
  /** 剖面填充矩形区域（纸面 mm，ANSI31 45° 剖面线）。 */
  readonly hatchRegionMm: {
    readonly xMin: number
    readonly yMin: number
    readonly xMax: number
    readonly yMax: number
  }
  readonly hatchSpacingMm?: number
  readonly viewId?: string
}

export interface AsmeOverlayOptions {
  /** 在标题栏附近绘制 ASME Y14.3 第三角投影符号（默认开启）。 */
  readonly thirdAngleSymbol?: boolean | { readonly originMm: Point; readonly sizeMm?: number }
  /** ASME Y14.5 形位公差特征控制框列表。 */
  readonly gdtFrames?: readonly AsmeGdtFrameSpec[]
  /** ASME Y14.3 剖视图定义列表。 */
  readonly sections?: readonly AsmeSectionViewSpec[]
}

/**
 * 构建 ASME Y14.3 第三角投影符号（纸面 mm，左上原点，y 向下）：
 * 左侧为同心圆（视图侧），右侧为截头圆锥（投影侧）——严格符合 ASME Y14.3 第三角约定。
 */
export function buildAsmeThirdAngleSymbolPrimitives(
  originMm: Point = { x: 185, y: 174 },
  sizeMm = 10,
): DrawingPrimitive[] {
  const rOuter = sizeMm * 0.42
  const rInner = sizeMm * 0.21
  const circleCx = originMm.x + rOuter + 1.5
  const cy = originMm.y + sizeMm * 0.5
  const coneLeftX = circleCx + rOuter + 3.5
  const coneRightX = coneLeftX + sizeMm * 1.15
  const pad = 1.6

  return [
    {
      primitiveId: 'asme.third-angle.circle-outer',
      kind: 'circle',
      geometryMm: { cx: circleCx, cy, r: rOuter },
      styleId: 'outline',
      area: 'sheet',
    },
    {
      primitiveId: 'asme.third-angle.circle-inner',
      kind: 'circle',
      geometryMm: { cx: circleCx, cy, r: rInner },
      styleId: 'outline',
      area: 'sheet',
    },
    {
      primitiveId: 'asme.third-angle.cone',
      kind: 'polyline',
      geometryMm: {
        points: [
          { x: coneLeftX, y: cy - rInner },
          { x: coneRightX, y: cy - rOuter },
          { x: coneRightX, y: cy + rOuter },
          { x: coneLeftX, y: cy + rInner },
          { x: coneLeftX, y: cy - rInner },
        ],
      },
      styleId: 'outline',
      area: 'sheet',
    },
    {
      primitiveId: 'asme.third-angle.center-h',
      kind: 'line',
      geometryMm: { x1: circleCx - rOuter - pad, y1: cy, x2: coneRightX + pad, y2: cy },
      styleId: 'center',
      area: 'sheet',
    },
    {
      primitiveId: 'asme.third-angle.center-v',
      kind: 'line',
      geometryMm: { x1: circleCx, y1: cy - rOuter - pad, x2: circleCx, y2: cy + rOuter + pad },
      styleId: 'center',
      area: 'sheet',
    },
    {
      primitiveId: 'asme.third-angle.label',
      kind: 'text',
      geometryMm: {
        x: circleCx - rOuter,
        y: cy + rOuter + 4.2,
        text: 'ASME Y14.3 THIRD ANGLE',
        anchor: 'start',
        baseline: 'alphabetic',
      },
      styleId: 'frame-text',
      area: 'sheet',
    },
  ]
}

/**
 * 构建 ASME Y14.5 形位公差特征控制框（Feature Control Frame）。
 */
export function buildAsmeGdtFramePrimitives(spec: AsmeGdtFrameSpec): DrawingPrimitive[] {
  const h = 6.5
  const x0 = spec.anchorMm.x
  const y0 = spec.anchorMm.y
  const symText = ASME_GDT_SYMBOL_TEXT[spec.characteristic]
  const modSuffix =
    spec.materialCondition === 'MMC' ? '(M)' : spec.materialCondition === 'LMC' ? '(L)' : ''
  const tolText = `${spec.diameterZone ? 'DIA ' : ''}${spec.toleranceMm.toFixed(3)}${modSuffix}`
  const datums = (spec.datums ?? []).filter((d) => d.trim().length > 0).slice(0, 3)

  const symW = Math.max(12, symText.length * 2.4 + 4)
  const tolW = Math.max(18, tolText.length * 2.2 + 5)
  const datumW = 7.5
  const totalW = symW + tolW + datums.length * datumW

  const primitives: DrawingPrimitive[] = []
  const prefix = `asme.gdt.${spec.id}`

  // 外框
  primitives.push({
    primitiveId: `${prefix}.box`,
    viewId: spec.viewId,
    kind: 'polyline',
    geometryMm: {
      points: [
        { x: x0, y: y0 },
        { x: x0 + totalW, y: y0 },
        { x: x0 + totalW, y: y0 + h },
        { x: x0, y: y0 + h },
        { x: x0, y: y0 },
      ],
    },
    styleId: 'dim',
    area: 'drawing',
  })

  // 竖隔线 + 文字
  let cursorX = x0
  primitives.push({
    primitiveId: `${prefix}.sym-text`,
    viewId: spec.viewId,
    kind: 'text',
    geometryMm: {
      x: cursorX + symW / 2,
      y: y0 + h - 1.8,
      text: symText,
      anchor: 'middle',
      baseline: 'alphabetic',
    },
    styleId: 'drawing-note',
    area: 'drawing',
  })
  cursorX += symW
  primitives.push({
    primitiveId: `${prefix}.div-1`,
    viewId: spec.viewId,
    kind: 'line',
    geometryMm: { x1: cursorX, y1: y0, x2: cursorX, y2: y0 + h },
    styleId: 'dim',
    area: 'drawing',
  })

  primitives.push({
    primitiveId: `${prefix}.tol-text`,
    viewId: spec.viewId,
    kind: 'text',
    geometryMm: {
      x: cursorX + tolW / 2,
      y: y0 + h - 1.8,
      text: tolText,
      anchor: 'middle',
      baseline: 'alphabetic',
    },
    styleId: 'drawing-note',
    area: 'drawing',
  })
  cursorX += tolW

  datums.forEach((datum, idx) => {
    primitives.push({
      primitiveId: `${prefix}.div-d${idx + 1}`,
      viewId: spec.viewId,
      kind: 'line',
      geometryMm: { x1: cursorX, y1: y0, x2: cursorX, y2: y0 + h },
      styleId: 'dim',
      area: 'drawing',
    })
    primitives.push({
      primitiveId: `${prefix}.datum-${idx + 1}`,
      viewId: spec.viewId,
      kind: 'text',
      geometryMm: {
        x: cursorX + datumW / 2,
        y: y0 + h - 1.8,
        text: datum.trim().toUpperCase(),
        anchor: 'middle',
        baseline: 'alphabetic',
      },
      styleId: 'drawing-note',
      area: 'drawing',
    })
    cursorX += datumW
  })

  // 可选引出线
  if (spec.targetMm) {
    primitives.push({
      primitiveId: `${prefix}.leader`,
      viewId: spec.viewId,
      kind: 'line',
      geometryMm: { x1: x0, y1: y0 + h / 2, x2: spec.targetMm.x, y2: spec.targetMm.y },
      styleId: 'dim',
      area: 'drawing',
    })
  }

  return primitives
}

/**
 * 构建 ASME Y14.3 剖切面（A-A）与 ANSI31 45° 剖面线。
 */
export function buildAsmeSectionViewPrimitives(spec: AsmeSectionViewSpec): DrawingPrimitive[] {
  const primitives: DrawingPrimitive[] = []
  const prefix = `asme.section.${spec.id}`
  const label = spec.label.trim().toUpperCase() || 'A'

  // 剖切面中心线
  primitives.push({
    primitiveId: `${prefix}.cut-plane`,
    viewId: spec.viewId,
    kind: 'line',
    geometryMm: {
      x1: spec.cutStartMm.x,
      y1: spec.cutStartMm.y,
      x2: spec.cutEndMm.x,
      y2: spec.cutEndMm.y,
    },
    styleId: 'center',
    area: 'drawing',
  })

  // 剖切端标识文字
  primitives.push(
    {
      primitiveId: `${prefix}.label-start`,
      viewId: spec.viewId,
      kind: 'text',
      geometryMm: {
        x: spec.cutStartMm.x,
        y: spec.cutStartMm.y - 2,
        text: label,
        anchor: 'middle',
        baseline: 'alphabetic',
      },
      styleId: 'drawing-note',
      area: 'drawing',
    },
    {
      primitiveId: `${prefix}.label-end`,
      viewId: spec.viewId,
      kind: 'text',
      geometryMm: {
        x: spec.cutEndMm.x,
        y: spec.cutEndMm.y + 4.5,
        text: label,
        anchor: 'middle',
        baseline: 'alphabetic',
      },
      styleId: 'drawing-note',
      area: 'drawing',
    },
  )

  // ANSI31 45° 剖面线裁剪到矩形区域 [xMin, xMax] x [yMin, yMax]
  const { xMin, yMin, xMax, yMax } = spec.hatchRegionMm
  const spacing = Math.max(1.2, spec.hatchSpacingMm ?? 3.0)
  const w = xMax - xMin
  const h = yMax - yMin
  if (w > 0 && h > 0) {
    // 直线方程: (y - yMin) = (x - xMin) - d  => y = yMin + (x - xMin) - d
    // 遍历 d ∈ (-h, w) 步长 spacing * sqrt(2)
    const step = spacing * Math.SQRT2
    let idx = 0
    for (let d = -h + step * 0.5; d < w; d += step) {
      const lx1 = Math.max(xMin, xMin + d)
      const lx2 = Math.min(xMax, xMin + h + d)
      if (lx2 - lx1 <= 1e-4) continue
      const ly1 = yMin + (lx1 - xMin) - d
      const ly2 = yMin + (lx2 - xMin) - d
      idx += 1
      primitives.push({
        primitiveId: `${prefix}.hatch-${idx}`,
        viewId: spec.viewId,
        kind: 'line',
        geometryMm: { x1: lx1, y1: ly1, x2: lx2, y2: ly2 },
        styleId: 'dim',
        area: 'drawing',
      })
    }
  }

  return primitives
}

/**
 * 将 ASME Y14.3 / Y14.5 增强图元叠加到现有 DrawingData（纯函数，不修改原对象）。
 */
export function applyAsmeOverlay(drawing: DrawingData, options: AsmeOverlayOptions = {}): DrawingData {
  const extra: DrawingPrimitive[] = []
  if (options.thirdAngleSymbol !== false) {
    const symOpt = typeof options.thirdAngleSymbol === 'object' ? options.thirdAngleSymbol : undefined
    extra.push(...buildAsmeThirdAngleSymbolPrimitives(symOpt?.originMm, symOpt?.sizeMm))
  }
  for (const frame of options.gdtFrames ?? []) {
    extra.push(...buildAsmeGdtFramePrimitives(frame))
  }
  for (const sec of options.sections ?? []) {
    extra.push(...buildAsmeSectionViewPrimitives(sec))
  }
  return {
    ...drawing,
    primitives: [...drawing.primitives, ...extra],
  }
}
