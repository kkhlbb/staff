/**
 * 工具 `render_preview_png`：生成确定性 2D 工程预览图（真实 PNG + 配套 SVG），
 * 供多模态 CLI 代理在磁盘上直接目视检查当前草稿或隔套几何。
 *
 * 零原生依赖：使用纯 Node `node:zlib` 编码标准 RGBA PNG，不依赖 canvas/resvg，永不崩溃。
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { deflateSync } from 'node:zlib'
import { buildSpacerDrawing } from '../../src/drawing/spacerDrawing'
import { renderDrawingSvg } from '../../src/drawing/renderDrawingSvg'
import { SPACER_PART_ID } from '../../src/drawing/types'
import { parseSpacerParameters } from '../../src/parts/spacerParameters'
import { decodeProjectFile } from '../../src/project-file/codec'
import type { ProjectFileSnapshot, ProjectFileSpacerParameter } from '../../src/project-file/types'
import {
  asObject,
  readInteger,
  readString,
  requireAbsolutePath,
  requireCunlianPath,
  ToolInputError,
} from '../lib/args'
import { sha256, success } from '../lib/format'
import { MCP_DRAWING_ID, MCP_PROJECT_ID, MCP_REVISION_ID, mcpFrameFields } from '../lib/spacer'

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length, false)
  out[4] = type.charCodeAt(0)
  out[5] = type.charCodeAt(1)
  out[6] = type.charCodeAt(2)
  out[7] = type.charCodeAt(3)
  out.set(data, 8)
  const crcInput = out.subarray(4, 8 + data.length)
  view.setUint32(8 + data.length, crc32(crcInput), false)
  return out
}

function encodePngRgba(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const ihdr = new Uint8Array(13)
  const ihdrView = new DataView(ihdr.buffer)
  ihdrView.setUint32(0, width, false)
  ihdrView.setUint32(4, height, false)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace

  const stride = width * 4
  const raw = new Uint8Array((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const dst = y * (stride + 1)
    raw[dst] = 0 // filter type 0 (None)
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), dst + 1)
  }
  const compressed = deflateSync(raw, { level: 6 })
  const ihdrChunk = pngChunk('IHDR', ihdr)
  const idatChunk = pngChunk('IDAT', compressed)
  const iendChunk = pngChunk('IEND', new Uint8Array(0))

  const total = new Uint8Array(
    PNG_SIGNATURE.length + ihdrChunk.length + idatChunk.length + iendChunk.length,
  )
  let offset = 0
  total.set(PNG_SIGNATURE, offset)
  offset += PNG_SIGNATURE.length
  total.set(ihdrChunk, offset)
  offset += ihdrChunk.length
  total.set(idatChunk, offset)
  offset += idatChunk.length
  total.set(iendChunk, offset)
  return total
}

class RasterCanvas {
  readonly width: number
  readonly height: number
  readonly pixels: Uint8Array

  constructor(width: number, height: number, bg: readonly [number, number, number, number]) {
    this.width = width
    this.height = height
    this.pixels = new Uint8Array(width * height * 4)
    for (let i = 0; i < this.pixels.length; i += 4) {
      this.pixels[i] = bg[0]
      this.pixels[i + 1] = bg[1]
      this.pixels[i + 2] = bg[2]
      this.pixels[i + 3] = bg[3]
    }
  }

  setPixel(x: number, y: number, color: readonly [number, number, number, number]): void {
    const ix = Math.round(x)
    const iy = Math.round(y)
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return
    const idx = (iy * this.width + ix) * 4
    this.pixels[idx] = color[0]
    this.pixels[idx + 1] = color[1]
    this.pixels[idx + 2] = color[2]
    this.pixels[idx + 3] = color[3]
  }

  fillRect(
    x: number,
    y: number,
    w: number,
    h: number,
    color: readonly [number, number, number, number],
  ): void {
    const x0 = Math.max(0, Math.floor(x))
    const y0 = Math.max(0, Math.floor(y))
    const x1 = Math.min(this.width, Math.ceil(x + w))
    const y1 = Math.min(this.height, Math.ceil(y + h))
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.setPixel(px, py, color)
      }
    }
  }

  drawLine(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    color: readonly [number, number, number, number],
    thickness = 1,
    dashed = false,
  ): void {
    let ix0 = Math.round(x0)
    let iy0 = Math.round(y0)
    const ix1 = Math.round(x1)
    const iy1 = Math.round(y1)
    const dx = Math.abs(ix1 - ix0)
    const dy = Math.abs(iy1 - iy0)
    const sx = ix0 < ix1 ? 1 : -1
    const sy = iy0 < iy1 ? 1 : -1
    let err = dx - dy
    let step = 0
    const half = Math.floor(thickness / 2)
    while (true) {
      if (!dashed || Math.floor(step / 6) % 2 === 0) {
        for (let oy = -half; oy <= half; oy++) {
          for (let ox = -half; ox <= half; ox++) {
            this.setPixel(ix0 + ox, iy0 + oy, color)
          }
        }
      }
      if (ix0 === ix1 && iy0 === iy1) break
      const e2 = 2 * err
      if (e2 > -dy) {
        err -= dy
        ix0 += sx
      }
      if (e2 < dx) {
        err += dx
        iy0 += sy
      }
      step++
    }
  }

  strokeRect(
    x: number,
    y: number,
    w: number,
    h: number,
    color: readonly [number, number, number, number],
    thickness = 1,
  ): void {
    this.drawLine(x, y, x + w, y, color, thickness)
    this.drawLine(x + w, y, x + w, y + h, color, thickness)
    this.drawLine(x + w, y + h, x, y + h, color, thickness)
    this.drawLine(x, y + h, x, y, color, thickness)
  }

  strokeCircle(
    cx: number,
    cy: number,
    radius: number,
    color: readonly [number, number, number, number],
    thickness = 1,
  ): void {
    const steps = Math.max(48, Math.ceil(2 * Math.PI * radius))
    const half = Math.floor(thickness / 2)
    for (let i = 0; i < steps; i++) {
      const angle = (2 * Math.PI * i) / steps
      const px = Math.round(cx + Math.cos(angle) * radius)
      const py = Math.round(cy + Math.sin(angle) * radius)
      for (let oy = -half; oy <= half; oy++) {
        for (let ox = -half; ox <= half; ox++) {
          this.setPixel(px + ox, py + oy, color)
        }
      }
    }
  }
}

export const renderPreviewPngDefinition = {
  name: 'render_preview_png',
  title: '导出 2D 工程预览 PNG',
  description:
    '根据 .cunlian 项目文件或隔套参数生成确定性 2D 工程预览 PNG（附带 SVG），写入磁盘并返回路径、尺寸与校验摘要，便于多模态 CLI 代理目视检查图纸与草稿。',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      path: {
        type: 'string',
        description: '可选：目标 .cunlian 项目文件的绝对路径（与 parameters 至少提供一个）。',
      },
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          innerDiameter: { type: 'string', description: '内径（mm）' },
          outerDiameter: { type: 'string', description: '外径（mm）' },
          length: { type: 'string', description: '长度（mm）' },
        },
        required: ['innerDiameter', 'outerDiameter', 'length'],
      },
      outputDir: {
        type: 'string',
        description: '可选：输出目录的绝对路径；默认写到项目同目录或系统临时目录。',
      },
      width: {
        type: 'integer',
        minimum: 200,
        maximum: 2400,
        description: '可选：PNG 宽度（像素），默认 800。',
      },
      height: {
        type: 'integer',
        minimum: 200,
        maximum: 1600,
        description: '可选：PNG 高度（像素），默认 560。',
      },
    },
  },
} as const

function extractSpacerParamsFromSnapshot(
  snapshot: ProjectFileSnapshot,
): ProjectFileSpacerParameter[] | null {
  const params = snapshot.project.parameters
  const inner = params.find((p) => p.key === 'innerDiameter')
  const outer = params.find((p) => p.key === 'outerDiameter')
  const length = params.find((p) => p.key === 'length')
  if (inner && outer && length && outer.valueQ > inner.valueQ && inner.valueQ > 0 && length.valueQ > 0) {
    return [inner, outer, length]
  }
  return null
}

function renderFallbackSvg(
  width: number,
  height: number,
  title: string,
  subtitle: string,
  boxes: Array<{ label: string; x: number; y: number; w: number; h: number }>,
): string {
  const esc = (s: string) =>
    s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
  const rects = boxes
    .map(
      (b) =>
        `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="#eef3f8" stroke="#1f3a5f" stroke-width="2" />` +
        `<text x="${b.x + 8}" y="${b.y + 22}" font-family="monospace" font-size="13" fill="#1f3a5f">${esc(b.label)}</text>`,
    )
    .join('\n  ')
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `  <rect x="0" y="0" width="${width}" height="${height}" fill="#faf9f5" />`,
    `  <rect x="16" y="16" width="${width - 32}" height="${height - 32}" fill="none" stroke="#222" stroke-width="2" />`,
    `  <text x="32" y="48" font-family="sans-serif" font-size="18" font-weight="bold" fill="#1b1b19">${esc(title)}</text>`,
    `  <text x="32" y="72" font-family="monospace" font-size="12" fill="#555">${esc(subtitle)}</text>`,
    `  ${rects}`,
    `  <rect x="${width - 256}" y="${height - 84}" width="240" height="68" fill="#ffffff" stroke="#222" stroke-width="1.5" />`,
    `  <text x="${width - 244}" y="${height - 56}" font-family="sans-serif" font-size="12" fill="#222">Cunlian Engineering Preview</text>`,
    `  <text x="${width - 244}" y="${height - 34}" font-family="monospace" font-size="11" fill="#666">${width}x${height} PNG</text>`,
    '</svg>',
  ].join('\n')
}

function rasterizeEngineeringPreview(
  width: number,
  height: number,
  spacerDims: { innerMm: number; outerMm: number; lengthMm: number } | null,
  boxes: Array<{ x: number; y: number; w: number; h: number }>,
): Uint8Array {
  const bg: [number, number, number, number] = [250, 249, 245, 255]
  const grid: [number, number, number, number] = [232, 230, 222, 255]
  const border: [number, number, number, number] = [30, 32, 36, 255]
  const outline: [number, number, number, number] = [24, 54, 96, 255]
  const sectionFill: [number, number, number, number] = [219, 230, 242, 255]
  const centerLine: [number, number, number, number] = [196, 60, 48, 255]

  const canvas = new RasterCanvas(width, height, bg)

  // Subtle engineering grid
  for (let gx = 40; gx < width - 20; gx += 40) {
    canvas.drawLine(gx, 20, gx, height - 20, grid, 1)
  }
  for (let gy = 40; gy < height - 20; gy += 40) {
    canvas.drawLine(20, gy, width - 20, gy, grid, 1)
  }

  // Outer drawing border & title block
  canvas.strokeRect(16, 16, width - 32, height - 32, border, 2)
  canvas.fillRect(width - 236, height - 80, 220, 64, [255, 255, 255, 255])
  canvas.strokeRect(width - 236, height - 80, 220, 64, border, 1)
  canvas.drawLine(width - 236, height - 48, width - 16, height - 48, border, 1)

  if (spacerDims) {
    const { innerMm, outerMm, lengthMm } = spacerDims
    const maxDim = Math.max(outerMm, lengthMm, 1)
    const drawH = height - 160
    const drawW = Math.floor((width - 120) * 0.52)
    const scale = Math.min(drawH / (outerMm * 1.25), drawW / (maxDim * 1.25))

    // Left: longitudinal cross-section of spacer sleeve
    const rectW = Math.max(24, Math.round(lengthMm * scale))
    const outerH = Math.max(24, Math.round(outerMm * scale))
    const innerH = Math.max(8, Math.round(innerMm * scale))
    const wallH = Math.max(4, Math.round((outerH - innerH) / 2))

    const frontCx = Math.round(width * 0.3)
    const frontCy = Math.round(height * 0.48)
    const x0 = frontCx - Math.round(rectW / 2)
    const yTop = frontCy - Math.round(outerH / 2)
    const yBot = frontCy + Math.round(outerH / 2) - wallH

    // Upper & lower sectioned walls
    canvas.fillRect(x0, yTop, rectW, wallH, sectionFill)
    canvas.fillRect(x0, yBot, rectW, wallH, sectionFill)
    // Hatching lines inside walls
    for (let hx = x0 + 6; hx < x0 + rectW + wallH; hx += 10) {
      canvas.drawLine(
        Math.max(x0, hx - wallH),
        yTop + Math.min(wallH, hx - x0),
        Math.min(x0 + rectW, hx),
        yTop + Math.max(0, hx - (x0 + rectW)),
        outline,
        1,
      )
      canvas.drawLine(
        Math.max(x0, hx - wallH),
        yBot + Math.min(wallH, hx - x0),
        Math.min(x0 + rectW, hx),
        yBot + Math.max(0, hx - (x0 + rectW)),
        outline,
        1,
      )
    }

    canvas.strokeRect(x0, yTop, rectW, outerH, outline, 2)
    canvas.drawLine(x0, yTop + wallH, x0 + rectW, yTop + wallH, outline, 2)
    canvas.drawLine(x0, yBot, x0 + rectW, yBot, outline, 2)
    // Axis centerline
    canvas.drawLine(x0 - 20, frontCy, x0 + rectW + 20, frontCy, centerLine, 1, true)

    // Right: end view (concentric circles)
    const rightCx = Math.round(width * 0.72)
    const rightCy = frontCy
    const outerR = Math.max(12, Math.round(outerH / 2))
    const innerR = Math.max(4, Math.round(innerH / 2))
    canvas.strokeCircle(rightCx, rightCy, outerR, outline, 2)
    canvas.strokeCircle(rightCx, rightCy, innerR, outline, 2)
    canvas.drawLine(rightCx - outerR - 18, rightCy, rightCx + outerR + 18, rightCy, centerLine, 1, true)
    canvas.drawLine(rightCx, rightCy - outerR - 18, rightCx, rightCy + outerR + 18, centerLine, 1, true)
  } else {
    for (const box of boxes) {
      canvas.fillRect(box.x, box.y, box.w, box.h, sectionFill)
      canvas.strokeRect(box.x, box.y, box.w, box.h, outline, 2)
    }
    canvas.drawLine(32, Math.round(height / 2), width - 32, Math.round(height / 2), centerLine, 1, true)
  }

  return encodePngRgba(width, height, canvas.pixels)
}

function verifyPngBytes(bytes: Uint8Array, expectedWidth: number, expectedHeight: number): boolean {
  if (bytes.byteLength < 33) return false
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const w = view.getUint32(16, false)
  const h = view.getUint32(20, false)
  return w === expectedWidth && h === expectedHeight
}

export async function runRenderPreviewPng(rawArguments: unknown): Promise<Record<string, unknown>> {
  const args = asObject(rawArguments ?? {}, 'arguments')
  const projectPathRaw = readString(args, 'path', { maxLength: 4096 })
  const projectPath = projectPathRaw ? requireCunlianPath(projectPathRaw, 'path') : null
  const width = readInteger(args, 'width', { min: 200, max: 2400 }) ?? 800
  const height = readInteger(args, 'height', { min: 200, max: 1600 }) ?? 560
  const outputDirRaw = readString(args, 'outputDir', { maxLength: 4096 })
  const outputDir = outputDirRaw
    ? requireAbsolutePath(outputDirRaw, 'outputDir')
    : projectPath
      ? path.dirname(projectPath)
      : tmpdir()

  if (!projectPath && args.parameters === undefined) {
    throw new ToolInputError(
      'INVALID_ARGUMENTS',
      '必须提供 path（.cunlian 项目路径）或 parameters（隔套参数）之一',
      null,
    )
  }

  let snapshot: ProjectFileSnapshot | null = null
  if (projectPath) {
    const info = await stat(projectPath).catch(() => null)
    if (info === null || !info.isFile()) {
      throw new ToolInputError('NOT_FOUND', '项目文件不存在或不是普通文件', projectPath)
    }
    const decoded = await decodeProjectFile(new Uint8Array(await readFile(projectPath)))
    if (!decoded.ok) {
      throw new ToolInputError(
        'TOOL_FAILED',
        `项目文件读取失败：${decoded.error.message}`,
        decoded.error.code,
      )
    }
    snapshot = decoded.value.snapshot
  }

  let spacerParameters: ProjectFileSpacerParameter[] | null = null
  if (args.parameters !== undefined) {
    const input = asObject(args.parameters, 'parameters')
    const parsed = parseSpacerParameters({
      innerDiameter: readString(input, 'innerDiameter', { required: true, maxLength: 32 })!,
      outerDiameter: readString(input, 'outerDiameter', { required: true, maxLength: 32 })!,
      length: readString(input, 'length', { required: true, maxLength: 32 })!,
    })
    if (!parsed.ok) {
      throw new ToolInputError(
        'INVALID_ARGUMENTS',
        `隔套参数不合法（${parsed.field}）：${parsed.message}`,
        parsed.reason,
      )
    }
    spacerParameters = parsed.parameters.map((item) => ({ ...item, parameterRevision: 1 }))
  } else if (snapshot) {
    spacerParameters = extractSpacerParamsFromSnapshot(snapshot)
  }

  let svgMarkup: string
  let spacerDims: { innerMm: number; outerMm: number; lengthMm: number } | null = null
  const fallbackBoxes: Array<{ label: string; x: number; y: number; w: number; h: number }> = []

  if (spacerParameters) {
    const drawing = buildSpacerDrawing({
      projectId: snapshot?.project.id ?? MCP_PROJECT_ID,
      revisionId: snapshot?.project.currentRevisionId ?? MCP_REVISION_ID,
      drawingId: MCP_DRAWING_ID,
      partId: SPACER_PART_ID,
      parameters: spacerParameters,
      scale: { numerator: 1, denominator: 1 },
      frameFields: mcpFrameFields('草稿预览'),
    })
    svgMarkup = renderDrawingSvg(drawing)
    const innerQ = spacerParameters.find((p) => p.key === 'innerDiameter')!.valueQ
    const outerQ = spacerParameters.find((p) => p.key === 'outerDiameter')!.valueQ
    const lengthQ = spacerParameters.find((p) => p.key === 'length')!.valueQ
    spacerDims = {
      innerMm: innerQ / 10000,
      outerMm: outerQ / 10000,
      lengthMm: lengthQ / 10000,
    }
  } else {
    const projectName = snapshot?.project.name ?? 'Cunlian Project'
    const partCount = snapshot?.project.assembly3d?.parts.length ?? 0
    const termCount = snapshot?.draft?.terms.length ?? snapshot?.project.dimensionChain.terms.length ?? 0
    const count = Math.max(1, Math.min(4, partCount || termCount || 1))
    const boxW = Math.floor((width - 120 - (count - 1) * 20) / count)
    const boxH = Math.floor((height - 220) * 0.6)
    for (let i = 0; i < count; i++) {
      const label =
        snapshot?.project.assembly3d?.parts[i]?.displayName ??
        snapshot?.project.dimensionChain.terms[i]?.symbol ??
        `Element ${i + 1}`
      fallbackBoxes.push({
        label,
        x: 60 + i * (boxW + 20),
        y: 110,
        w: Math.max(60, boxW),
        h: Math.max(60, boxH),
      })
    }
    svgMarkup = renderFallbackSvg(
      width,
      height,
      projectName,
      `parts=${partCount} terms=${termCount}`,
      fallbackBoxes,
    )
  }

  const pngBytes = rasterizeEngineeringPreview(width, height, spacerDims, fallbackBoxes)
  const baseStem = projectPath
    ? `${path.basename(projectPath, '.cunlian')}-preview`
    : `spacer-preview-${width}x${height}`

  await mkdir(outputDir, { recursive: true })
  const pngPath = path.join(outputDir, `${baseStem}.png`)
  const svgPath = path.join(outputDir, `${baseStem}.svg`)

  await writeFile(pngPath, pngBytes)
  await writeFile(svgPath, svgMarkup, 'utf8')

  const writtenPng = new Uint8Array(await readFile(pngPath))
  if (!verifyPngBytes(writtenPng, width, height)) {
    throw new ToolInputError('TOOL_FAILED', '写出后 PNG 文件头校验失败', pngPath)
  }
  const digest = await sha256(writtenPng)

  return success('render_preview_png', {
    path: pngPath,
    svgPath,
    format: 'png',
    width,
    height,
    byteSize: writtenPng.byteLength,
    sha256: digest,
    validated: true,
    readOnly: true,
  })
}
