import DxfParser from 'dxf-parser'
import { describe, expect, it } from 'vitest'
import {
  applyAsmeOverlay,
  buildAsmeGdtFramePrimitives,
  buildAsmeSectionViewPrimitives,
  buildAsmeThirdAngleSymbolPrimitives,
} from './asmeDrawing'
import { ASME_DXF_LAYERS, buildDxfDocument } from './dxfExport'
import { renderDrawingSvg } from './renderDrawingSvg'
import { buildSpacerDrawing } from './spacerDrawing'
import type { ParameterSnapshotItem } from './types'

const PARAMS: ParameterSnapshotItem[] = [
  { parameterId: 'param:spacer:inner-diameter', partId: 'builtin:shaft-demo:spacer', key: 'innerDiameter', valueQ: 200000, inputDecimals: 2, reviewStatus: 'confirmed' },
  { parameterId: 'param:spacer:outer-diameter', partId: 'builtin:shaft-demo:spacer', key: 'outerDiameter', valueQ: 320000, inputDecimals: 2, reviewStatus: 'confirmed' },
  { parameterId: 'param:spacer:length', partId: 'builtin:shaft-demo:spacer', key: 'length', valueQ: 120500, inputDecimals: 2, reviewStatus: 'confirmed' },
]

const FRAME = {
  partName: 'ASME Spacer',
  drawingNumber: 'ASME-FTC-01',
  version: 'Rev A',
  material: '6061-T6',
  tolerance: 'ASME Y14.5-2018',
  surface: 'Ra 1.6',
  drafter: 'CunLian',
  date: '2026-12-05',
}

describe('ASME Y14.3 / Y14.5 / Y14.2 Drawing & DXF 2000 Compliance', () => {
  it('builds ASME Y14.3 third-angle projection symbol, Y14.5 GD&T FCF, and ANSI31 section hatch primitives', () => {
    const symbol = buildAsmeThirdAngleSymbolPrimitives()
    expect(symbol.some((p) => p.primitiveId === 'asme.third-angle.circle-outer')).toBe(true)
    expect(symbol.some((p) => p.primitiveId === 'asme.third-angle.cone')).toBe(true)

    const fcf = buildAsmeGdtFramePrimitives({
      id: 'pos-1',
      characteristic: 'position',
      toleranceMm: 0.05,
      diameterZone: true,
      materialCondition: 'MMC',
      datums: ['A', 'B', 'C'],
      anchorMm: { x: 140, y: 40 },
      targetMm: { x: 120, y: 55 },
    })
    expect(fcf.some((p) => p.primitiveId === 'asme.gdt.pos-1.box')).toBe(true)
    expect(fcf.some((p) => p.primitiveId === 'asme.gdt.pos-1.leader')).toBe(true)
    expect(fcf.filter((p) => p.primitiveId.includes('.datum-'))).toHaveLength(3)

    const sec = buildAsmeSectionViewPrimitives({
      id: 'aa',
      label: 'A',
      cutStartMm: { x: 60, y: 30 },
      cutEndMm: { x: 60, y: 120 },
      hatchRegionMm: { xMin: 180, yMin: 50, xMax: 210, yMax: 90 },
      hatchSpacingMm: 3,
    })
    const hatchLines = sec.filter((p) => p.primitiveId.includes('.hatch-'))
    expect(hatchLines.length).toBeGreaterThanOrEqual(8)
  })

  it('exports ASME Y14 DXF 2000 with dedicated HIDDEN layer, 2:1 lineweights (50/25), GDT/SECTION layers, and valid SVG', () => {
    const base = buildSpacerDrawing({
      projectId: 'proj:asme-1',
      revisionId: 'rev-1',
      drawingId: 'drw:asme-1',
      parameters: PARAMS,
      scale: { numerator: 1, denominator: 1 },
      frameFields: FRAME,
    })

    const asmeDrawing = applyAsmeOverlay(base, {
      thirdAngleSymbol: true,
      gdtFrames: [
        {
          id: 'pos-bore',
          characteristic: 'position',
          toleranceMm: 0.05,
          diameterZone: true,
          materialCondition: 'MMC',
          datums: ['A', 'B'],
          anchorMm: { x: 135, y: 36 },
          targetMm: { x: 112, y: 65 },
        },
      ],
      sections: [
        {
          id: 'aa',
          label: 'A',
          cutStartMm: { x: 70, y: 42 },
          cutEndMm: { x: 70, y: 118 },
          hatchRegionMm: { xMin: 165, yMin: 60, xMax: 185, yMax: 84 },
        },
      ],
    })

    const svg = renderDrawingSvg(asmeDrawing)
    expect(svg).toContain('ASME Y14.3 THIRD ANGLE')
    expect(svg).toContain('DIA 0.050(M)')

    const dxf = buildDxfDocument(asmeDrawing, '2000', { standard: 'asme-y14' })
    expect(dxf.layers.map((l) => l.name)).toEqual(ASME_DXF_LAYERS.map((l) => l.name))

    // Verify 2:1 lineweight (370 group code: 50 for VISIBLE/FRAME, 25 for HIDDEN/CENTER/DIM/SECTION/GDT)
    expect(dxf.text).toContain('\r\n2\r\nVISIBLE\r\n70\r\n0\r\n62\r\n7\r\n6\r\nCONTINUOUS\r\n370\r\n50\r\n')
    expect(dxf.text).toContain('\r\n2\r\nHIDDEN\r\n70\r\n0\r\n62\r\n6\r\n6\r\nDASHED\r\n370\r\n25\r\n')
    expect(dxf.text).toContain('\r\n2\r\nGDT\r\n70\r\n0\r\n62\r\n5\r\n6\r\nCONTINUOUS\r\n370\r\n25\r\n')
    expect(dxf.text).toContain('\r\n2\r\nSECTION\r\n70\r\n0\r\n62\r\n8\r\n6\r\nCONTINUOUS\r\n370\r\n25\r\n')
    expect(dxf.text).toContain('ASME Y14.3 THIRD ANGLE')

    // Round-trip parse with dxf-parser
    const decoded = new TextDecoder('gbk').decode(dxf.bytes)
    const parsed = new DxfParser().parseSync(decoded)
    expect(parsed).not.toBeNull()
    const entityLayers = new Set((parsed!.entities ?? []).map((e) => e.layer))
    expect(entityLayers.has('VISIBLE')).toBe(true)
    expect(entityLayers.has('HIDDEN')).toBe(true)
    expect(entityLayers.has('GDT')).toBe(true)
    expect(entityLayers.has('SECTION')).toBe(true)
  })
})
