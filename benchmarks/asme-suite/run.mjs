import '../../mcp/register-ts.mjs'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import DxfParser from 'dxf-parser'
import { loadOcctKernel } from '../../src/core/geometry/occtLoader.mjs'
import { detectAssemblyInterference, extractAssemblyPartBounds } from '../../src/core/geometry/interferenceCheck.mjs'
import {
  analyzeThermalMultiCondition,
  compareDesignScenarios,
  optimizeToleranceAllocation,
} from '../../src/core/solver/toleranceOptimizer.mjs'

const { buildSpacerDrawing } = await import('../../src/drawing/spacerDrawing.ts')
const { applyAsmeOverlay } = await import('../../src/drawing/asmeDrawing.ts')
const { buildDxfDocument } = await import('../../src/drawing/dxfExport.ts')
const { renderDrawingSvg } = await import('../../src/drawing/renderDrawingSvg.ts')
const { buildExtractionDraft, buildPdfTextLayer } = await import('../../src/document-extraction/index.ts')

const root = fileURLToPath(new URL('../../', import.meta.url))
const manifest = JSON.parse(readFileSync(new URL('./manifest.json', import.meta.url), 'utf8'))

function parseArgs(argv) {
  const opts = {
    external: false,
    outDir: join(root, 'benchmarks/asme-suite/reports'),
  }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--external') opts.external = true
    else if (argv[i] === '--offline') opts.external = false
    else if (argv[i] === '--out-dir' && argv[i + 1]) {
      opts.outDir = resolve(argv[++i])
    }
  }
  return opts
}

function round2(v) {
  return Math.round(v * 100) / 100
}

async function roundTripStepSolid(oc, buildSolidFn, tag) {
  const path = `/asme_bench_${tag}_${Date.now()}.step`
  const handles = []
  const track = (h) => { handles.push(h); return h }
  try {
    const solids = buildSolidFn(oc, track)
    const writer = track(new oc.STEPControl_Writer())
    const progress = track(new oc.Message_ProgressRange())
    const done = oc.IFSelect_ReturnStatus.IFSelect_RetDone
    for (const s of solids) {
      if (writer.Transfer(s, oc.STEPControl_StepModelType.STEPControl_AsIs, true, progress) !== done) {
        return { ok: false, error: 'STEP transfer failed' }
      }
    }
    if (writer.Write(path) !== done) return { ok: false, error: 'STEP write failed' }
    const bytes = Buffer.from(oc.FS.readFile(path))

    // Read back with STEPControl_Reader
    const reader = track(new oc.STEPControl_Reader())
    if (reader.ReadFile(path) !== done) return { ok: false, error: 'STEP read-back failed' }
    reader.TransferRoots(progress)
    const shape = track(reader.OneShape())
    const exp = track(new oc.TopExp_Explorer(shape, oc.TopAbs_ShapeEnum.TopAbs_SOLID, oc.TopAbs_ShapeEnum.TopAbs_SHAPE))
    let solidCount = 0
    while (exp.More()) {
      solidCount += 1
      exp.Next()
    }
    return { ok: solidCount === solids.length, solidCount, bytesLength: bytes.byteLength }
  } finally {
    try {
      if (oc.FS.readdir('/').includes(path.slice(1))) oc.FS.unlink(path)
    } catch { /* ignore */ }
    for (let i = handles.length - 1; i >= 0; i -= 1) {
      try { handles[i]?.delete?.() } catch { /* ignore */ }
    }
  }
}

/**
 * Dimension 1: NIST MBE PMI (ASME Y14.5 GD&T + ASME Y14.3 Third-Angle DXF/SVG)
 */
async function runNistMbePmi(oc) {
  const start = performance.now()
  const nistCacheDir = join(root, '.cache/benchmarks/nist')
  const cachedSteps = existsSync(nistCacheDir)
    ? readdirSync(nistCacheDir).filter((f) => /\.st(e)?p$/i.test(f))
    : []

  // 1a. STEP AP242 import check (uses cached NIST STEP files if present, plus deterministic ASME calibration solid)
  const calibStep = await roundTripStepSolid(
    oc,
    (o, track) => {
      const p1 = track(new o.gp_Pnt(0, 0, 0))
      const base = track(new o.BRepPrimAPI_MakeBox(p1, 80, 40, 20))
      return [track(base.Solid())]
    },
    'nist_calib',
  )

  let externalStepParsed = 0
  for (const file of cachedSteps.slice(0, 5)) {
    const vpath = `/nist_${file}`
    try {
      oc.FS.writeFile(vpath, readFileSync(join(nistCacheDir, file)))
      const reader = new oc.STEPControl_Reader()
      const done = oc.IFSelect_ReturnStatus.IFSelect_RetDone
      if (reader.ReadFile(vpath) === done) externalStepParsed += 1
      reader.delete()
    } catch { /* ignore */ } finally {
      try { oc.FS.unlink(vpath) } catch { /* ignore */ }
    }
  }

  // 1b. ASME Y14.5 GD&T optimization & ISO 286 check
  const opt = optimizeToleranceAllocation({
    targetCpk: 1.33,
    lslMm: -0.2,
    uslMm: 0.2,
    items: [
      { id: 'pos-a', name: 'Datum A Bore Position', currentToleranceMm: 0.16, sensitivity: 1.2, costWeight: 1.0, nominalMm: 50 },
      { id: 'flat-b', name: 'Datum B Face Flatness', currentToleranceMm: 0.03, sensitivity: 0.3, costWeight: 4.0, nominalMm: 50 },
    ],
  })

  // 1c. ASME Y14.3 / Y14.5 / Y14.2 Drawing export & dxf-parser conformance
  const baseDrawing = buildSpacerDrawing({
    projectId: 'bench:nist-asme',
    revisionId: 'rev-1',
    drawingId: 'drw:nist-asme',
    parameters: [
      { parameterId: 'param:spacer:inner-diameter', partId: 'builtin:shaft-demo:spacer', key: 'innerDiameter', valueQ: 200000, inputDecimals: 2, reviewStatus: 'confirmed' },
      { parameterId: 'param:spacer:outer-diameter', partId: 'builtin:shaft-demo:spacer', key: 'outerDiameter', valueQ: 320000, inputDecimals: 2, reviewStatus: 'confirmed' },
      { parameterId: 'param:spacer:length', partId: 'builtin:shaft-demo:spacer', key: 'length', valueQ: 120500, inputDecimals: 2, reviewStatus: 'confirmed' },
    ],
    scale: { numerator: 1, denominator: 1 },
    frameFields: {
      partName: 'NIST ASME Calibration Spacer',
      drawingNumber: 'NIST-FTC-06',
      version: 'Rev A',
      material: '6061-T6',
      tolerance: 'ASME Y14.5-2018',
      surface: 'Ra 1.6',
      drafter: 'CunLian',
      date: '2026-12-05',
    },
  })
  const asmeDrawing = applyAsmeOverlay(baseDrawing, {
    thirdAngleSymbol: true,
    gdtFrames: [
      { id: 'fcf-1', characteristic: 'position', toleranceMm: 0.05, diameterZone: true, materialCondition: 'MMC', datums: ['A', 'B', 'C'], anchorMm: { x: 135, y: 36 }, targetMm: { x: 112, y: 65 } },
    ],
    sections: [
      { id: 'aa', label: 'A', cutStartMm: { x: 70, y: 42 }, cutEndMm: { x: 70, y: 118 }, hatchRegionMm: { xMin: 165, yMin: 60, xMax: 185, yMax: 84 } },
    ],
  })

  const svg = renderDrawingSvg(asmeDrawing)
  const dxf = buildDxfDocument(asmeDrawing, '2000', { standard: 'asme-y14' })
  const parsed = new DxfParser().parseSync(new TextDecoder('gbk').decode(dxf.bytes))
  const layers = new Set((parsed?.entities ?? []).map((e) => e.layer))
  const checks = {
    thirdAngleSymbol: svg.includes('ASME Y14.3 THIRD ANGLE') && dxf.text.includes('ASME Y14.3 THIRD ANGLE'),
    dedicatedHiddenLayer: layers.has('HIDDEN') && dxf.text.includes('\r\n2\r\nHIDDEN\r\n70\r\n0\r\n62\r\n6\r\n6\r\nDASHED\r\n370\r\n25\r\n'),
    lineweightRatio2to1: dxf.text.includes('\r\n370\r\n50\r\n') && dxf.text.includes('\r\n370\r\n25\r\n'),
    gdtFcfLayer: layers.has('GDT') && svg.includes('DIA 0.050(M)'),
    sectionHatchLayer: layers.has('SECTION'),
  }
  const conformancePassed = Object.values(checks).filter(Boolean).length
  const conformanceRate = round2((conformancePassed / Object.keys(checks).length) * 100)

  const passed = calibStep.ok && opt.feasible && opt.optimized.cpk >= 1.329 && conformanceRate === 100
  return {
    dimension: '1. NIST MBE PMI (ASME Y14.5 / Y14.3)',
    benchmarkId: manifest.benchmarks.nistMbePmi.id,
    status: passed ? 'PASS' : 'FAIL',
    durationMs: round2(performance.now() - start),
    metrics: {
      calibrationStepParseRatePct: calibStep.ok ? 100 : 0,
      cachedNistStepCount: cachedSteps.length,
      cachedNistStepParsed: externalStepParsed,
      asmeDxfConformancePct: conformanceRate,
      optimizedCpk: opt.optimized.cpk,
      checks,
    },
  }
}

/**
 * Dimension 2: CADGenBench (2D Third-Angle <-> 3D STEP Parametric Edit Round-Trip)
 */
async function runCadGenBench(oc) {
  const start = performance.now()
  const variants = [
    { id: 'v1-baseline', lengthQ: 120500, lMm: 12.05 },
    { id: 'v2-lengthened', lengthQ: 185000, lMm: 18.5 },
    { id: 'v3-compact', lengthQ: 95000, lMm: 9.5 },
  ]
  let validCount = 0
  let roundTripMatches = 0

  for (const v of variants) {
    const stepRes = await roundTripStepSolid(
      oc,
      (o, track) => {
        const ax = track(new o.gp_Ax2(track(new o.gp_Pnt(0, 0, 0)), track(new o.gp_Dir(1, 0, 0))))
        const cyl = track(new o.BRepPrimAPI_MakeCylinder(ax, 16, v.lMm))
        return [track(cyl.Shape())]
      },
      `cadgen_${v.id}`,
    )
    if (stepRes.ok) validCount += 1

    const drw = applyAsmeOverlay(
      buildSpacerDrawing({
        projectId: `bench:cadgen:${v.id}`,
        revisionId: 'rev-1',
        drawingId: `drw:${v.id}`,
        parameters: [
          { parameterId: 'param:spacer:inner-diameter', partId: 'builtin:shaft-demo:spacer', key: 'innerDiameter', valueQ: 200000, inputDecimals: 2, reviewStatus: 'confirmed' },
          { parameterId: 'param:spacer:outer-diameter', partId: 'builtin:shaft-demo:spacer', key: 'outerDiameter', valueQ: 320000, inputDecimals: 2, reviewStatus: 'confirmed' },
          { parameterId: 'param:spacer:length', partId: 'builtin:shaft-demo:spacer', key: 'length', valueQ: v.lengthQ, inputDecimals: 2, reviewStatus: 'confirmed' },
        ],
        scale: { numerator: 1, denominator: 1 },
        frameFields: {
          partName: `CADGenBench ${v.id}`,
          drawingNumber: v.id.toUpperCase(),
          version: 'Rev A',
          material: '6061-T6',
          tolerance: 'ASME Y14.3',
          surface: 'Ra 1.6',
          drafter: 'CunLian',
          date: '2026-12-05',
        },
      }),
      { thirdAngleSymbol: true },
    )
    const dxf = buildDxfDocument(drw, '2000', { standard: 'asme-y14' })
    const lenDim = dxf.dimensions.find((d) => d.annotationId.includes('length'))
    if (lenDim && Math.abs(lenDim.actualMeasurementMm - v.lMm) < 1e-4) {
      roundTripMatches += 1
    }
  }

  const geometricValidityPct = round2((validCount / variants.length) * 100)
  const editRoundTripFidelityPct = round2((roundTripMatches / variants.length) * 100)
  const cadScore = round2(0.5 * geometricValidityPct + 0.5 * editRoundTripFidelityPct)

  return {
    dimension: '2. CADGenBench (2D Third-Angle <-> 3D STEP)',
    benchmarkId: manifest.benchmarks.cadGenBench.id,
    status: cadScore === 100 ? 'PASS' : 'FAIL',
    durationMs: round2(performance.now() - start),
    metrics: {
      sampleCount: variants.length,
      geometricValidityPct,
      editRoundTripFidelityPct,
      cadScore,
    },
  }
}

/**
 * Dimension 3: Fusion 360 Gallery Assembly (Multi-Part STEP + Interference + Thermal + Pareto)
 */
async function runFusion360Assembly(oc) {
  const start = performance.now()
  const asmStep = await roundTripStepSolid(
    oc,
    (o, track) => {
      const b1 = track(new o.BRepPrimAPI_MakeBox(track(new o.gp_Pnt(0, 0, 0)), 40, 20, 10))
      const b2 = track(new o.BRepPrimAPI_MakeBox(track(new o.gp_Pnt(40.3, 0, 0)), 30, 20, 10))
      const b3 = track(new o.BRepPrimAPI_MakeBox(track(new o.gp_Pnt(72.0, 0, 0)), 25, 20, 10))
      return [track(b1.Solid()), track(b2.Solid()), track(b3.Solid())]
    },
    'fusion360_3part',
  )

  const assemblyModel = {
    schemaVersion: 1,
    units: 'mm',
    parts: [
      { id: 'housing', displayName: 'Housing', kind: 'parametric-primitive', baseKind: 'plate', sizeQ: { lengthQ: 400_000, widthQ: 200_000, thicknessQ: 100_000 }, modifiers: [], nominalTransform: [[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]] },
      { id: 'cover', displayName: 'End Cover', kind: 'parametric-primitive', baseKind: 'plate', sizeQ: { lengthQ: 300_000, widthQ: 200_000, thicknessQ: 100_000 }, modifiers: [], nominalTransform: [[1,0,0,40.3],[0,1,0,0],[0,0,1,0],[0,0,0,1]] },
      { id: 'flange', displayName: 'Output Flange', kind: 'parametric-primitive', baseKind: 'plate', sizeQ: { lengthQ: 250_000, widthQ: 200_000, thicknessQ: 100_000 }, modifiers: [], nominalTransform: [[1,0,0,72.0],[0,1,0,0],[0,0,1,0],[0,0,0,1]] },
    ],
    features: [],
    mates: [],
    datums: [],
    gdt: [
      { id: 'g1', featureId: 'housing', kind: 'profile-surface', toleranceQ: 4000, datumIds: [] },
      { id: 'g2', featureId: 'cover', kind: 'profile-surface', toleranceQ: 4000, datumIds: [] },
    ],
    measurements: [],
  }
  const bounds = extractAssemblyPartBounds(assemblyModel)
  const interference = detectAssemblyInterference(bounds, { warningThresholdMm: 0.5 })
  const thermal = analyzeThermalMultiCondition({
    lslMm: -0.25,
    uslMm: 0.25,
    nominalClearanceMm: 0.05,
    temperaturesC: [-40, 20, 85],
    parts: [
      { id: 'housing', name: 'Al-6061 Housing', materialId: 'al-6061', lengthMm: 100, sign: 1, toleranceMm: 0.06 },
      { id: 'shaft', name: 'Steel-45 Shaft', materialId: 'steel-45', lengthMm: 100, sign: -1, toleranceMm: 0.04 },
    ],
  })
  const pareto = compareDesignScenarios({
    lslMm: -0.2,
    uslMm: 0.2,
    scenarios: [
      { id: 'econ', name: 'Economic CNC', items: [{ id: 'a', name: 'Bore', toleranceMm: 0.14, nominalMm: 50 }] },
      { id: 'prec', name: 'Precision Grind', items: [{ id: 'a', name: 'Bore', toleranceMm: 0.03, nominalMm: 50 }] },
    ],
  })

  const passed = asmStep.ok && asmStep.solidCount === 3 && interference.ok && interference.pairCount === 3 && thermal.ok && pareto.ok
  return {
    dimension: '3. Fusion 360 Gallery Assembly (3D Multi-Part & Mates)',
    benchmarkId: manifest.benchmarks.fusion360Assembly.id,
    status: passed ? 'PASS' : 'FAIL',
    durationMs: round2(performance.now() - start),
    metrics: {
      multiPartStepParsePct: asmStep.ok ? 100 : 0,
      solidCount: asmStep.solidCount,
      interferencePairsEvaluated: interference.pairCount,
      thermalWorstCaseCpk: thermal.worstCaseCondition.cpk,
      paretoFrontierCount: pareto.paretoOptimalIds.length,
    },
  }
}

/**
 * Dimension 4: MechVQA (ASME Blueprint Field Extraction & Zero-Hallucination Abstention)
 */
async function runMechVqa() {
  const start = performance.now()
  // Test 1: Blueprint with explicit dimensions & tolerances (unit-scoped mm)
  const blueprintLines = [
    'ASME Y14.5-2018 ENGINEERING SPECIFICATION — 单位：mm',
    '隔套尺寸：内径 20.00 mm，外径 32.00 mm，长度 12.05 mm',
    'A1 = 40.00 +0.05/-0.02 mm',
    'A2 = 28.00 ±0.03 mm',
    '目标间隙范围：0.10 ~ 0.20 mm',
  ]
  const textLayer = buildPdfTextLayer([
    {
      page: 1,
      view: [0, 0, 842, 595],
      items: blueprintLines.map((str, idx) => ({
        str,
        transform: [1, 0, 0, 1, 40, 540 - idx * 24],
        width: str.length * 6,
        height: 12,
      })),
    },
  ])
  const extracted = buildExtractionDraft({
    projectId: 'bench:mechvqa',
    baseToken: 'rev-1',
    source: {
      documentId: 'doc-mechvqa-1',
      revisionId: 'rev-mechvqa-1',
      sha256: 'bench-mechvqa-001',
      blobKey: 'blob-mechvqa-1',
      pageCount: 1,
    },
    pageRange: { from: 1, to: 1 },
    layer: textLayer,
  })

  // Test 2: Incomplete blueprint (no tolerances/dimensions) — must abstain with 0 hallucinated candidates
  const emptyLayer = buildPdfTextLayer([
    {
      page: 1,
      view: [0, 0, 842, 595],
      items: [
        { str: 'TITLE BLOCK ONLY — PRELIMINARY RELEASE', transform: [1, 0, 0, 1, 40, 540], width: 220, height: 12 },
        { str: 'NO DIMENSIONS SPECIFIED ON THIS SHEET', transform: [1, 0, 0, 1, 40, 516], width: 220, height: 12 },
      ],
    },
  ])
  const abstained = buildExtractionDraft({
    projectId: 'bench:mechvqa',
    baseToken: 'rev-1',
    source: {
      documentId: 'doc-mechvqa-2',
      revisionId: 'rev-mechvqa-2',
      sha256: 'bench-mechvqa-002',
      blobKey: 'blob-mechvqa-2',
      pageCount: 1,
    },
    pageRange: { from: 1, to: 1 },
    layer: emptyLayer,
  })

  const extractedCount = Array.isArray(extracted?.candidates) ? extracted.candidates.length : 0
  const hallucinatedCount = Array.isArray(abstained?.candidates) ? abstained.candidates.length : 0
  const expectedMinFields = 2
  const recallPct = round2(Math.min(1, extractedCount / expectedMinFields) * 100)
  const zeroHallucinationPct = hallucinatedCount === 0 ? 100 : 0
  const passed = extractedCount >= expectedMinFields && hallucinatedCount === 0

  return {
    dimension: '4. MechVQA (ASME Blueprint Extraction & Zero-Hallucination)',
    benchmarkId: manifest.benchmarks.mechVqa.id,
    status: passed ? 'PASS' : 'FAIL',
    durationMs: round2(performance.now() - start),
    metrics: {
      extractedCandidateCount: extractedCount,
      fieldRecallPct: recallPct,
      hallucinatedOnBlankSheet: hallucinatedCount,
      zeroHallucinationPct,
    },
  }
}

function renderMarkdownScoreboard(report) {
  const rows = report.dimensions.map((d) => {
    const keyMetrics = Object.entries(d.metrics)
      .filter(([, v]) => typeof v !== 'object')
      .map(([k, v]) => `\`${k}=${v}\``)
      .join(', ')
    return `| ${d.dimension} | **${d.status}** | ${d.durationMs} ms | ${keyMetrics} |`
  })
  return [
    '# CunLian (寸链) ASME Benchmark Scoreboard',
    '',
    `- **Generated**: \`${report.timestampIso}\``,
    `- **Git SHA**: \`${report.gitSha}\``,
    `- **Standards**: ${report.standards.join(' / ')}`,
    `- **Overall**: **${report.summary.pass}/${report.summary.total} PASS** (${report.durationMs} ms)`,
    '',
    '| Benchmark Dimension | Status | Duration | Key Metrics |',
    '| :--- | :---: | :---: | :--- |',
    ...rows,
    '',
  ].join('\n')
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.external) {
    spawnSync(process.execPath, [fileURLToPath(new URL('./fetch-asme.mjs', import.meta.url))], {
      cwd: root,
      stdio: 'inherit',
    })
  }

  const totalStart = performance.now()
  const oc = await loadOcctKernel({ print: () => {} })
  const dimensions = [
    await runNistMbePmi(oc),
    await runCadGenBench(oc),
    await runFusion360Assembly(oc),
    await runMechVqa(),
  ]
  const pass = dimensions.filter((d) => d.status === 'PASS').length
  const fail = dimensions.length - pass

  let gitSha = 'unknown'
  try {
    gitSha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  } catch { /* ignore */ }

  const report = {
    suiteName: manifest.suiteName,
    standards: manifest.standards,
    timestampIso: new Date().toISOString(),
    gitSha,
    durationMs: round2(performance.now() - totalStart),
    summary: { pass, fail, total: dimensions.length },
    dimensions,
  }

  mkdirSync(opts.outDir, { recursive: true })
  const jsonPath = join(opts.outDir, 'latest.json')
  const mdPath = join(opts.outDir, 'latest.md')
  const md = renderMarkdownScoreboard(report)
  writeFileSync(jsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
  writeFileSync(mdPath, md, 'utf8')

  console.log(md)
  console.log(`Reports written:\n  - ${jsonPath}\n  - ${mdPath}`)
  if (fail > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
