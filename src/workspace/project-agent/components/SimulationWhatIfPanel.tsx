import { useState } from 'react'
import {
  formatInterferenceProbability,
  resolveSimulationInterferenceRisk,
} from '../assembly3dMath'
import type {
  AssemblyPhysicsSpec,
  CompliantSimulationSummary,
  DatumDefinition,
  GdtFeatureControl,
  GdtMaterialModifier,
  SimulationDiagnosticResult,
} from '../assembly3dTypes'
import { formatFcfCells, GDT_KIND_META, GDT_MODIFIER_LABELS, mmToToleranceQ } from '../gdt3dMath'
import { buildUnifiedParetoItems } from '../physics3dMath'
import { ReportExportMenu, type ReportExportMenuProps } from './ReportExportMenu'

export interface SimulationWhatIfPanelProps {
  readonly result: SimulationDiagnosticResult
  readonly computing?: boolean
  readonly activeFeatureId?: string | null
  readonly activeGdtId?: string | null
  readonly gdtControls?: readonly GdtFeatureControl[]
  readonly datums?: readonly DatumDefinition[]
  /** M4F1 rigid-vs-compliant comparison & unified Pareto props. */
  readonly includeCompliant?: boolean
  readonly onToggleIncludeCompliant?: (next: boolean) => void
  readonly physicsSpec?: AssemblyPhysicsSpec
  /** Optional external FEA plugin solver name when an external sidecar (e.g. calculix) produced the compliant result. */
  readonly feaPluginSolver?: string | null
  readonly onChangeContributorTolerance: (contributorId: string, nextTolMm: number) => void
  readonly onUpdateGdtControl?: (
    gdtId: string,
    patch: {
      readonly toleranceQ?: number
      readonly modifier?: GdtMaterialModifier
      readonly unequalProfileOuterFraction?: number
      readonly lowerSegment?: GdtFeatureControl['lowerSegment']
    },
  ) => void
  readonly onHoverContributor?: (
    target: { readonly featureId: string; readonly partId?: string; readonly gdtId?: string } | null,
  ) => void
  readonly onClickContributor?: (target: {
    readonly featureId: string
    readonly partId?: string
    readonly gdtId?: string
  }) => void
  /** V100 one-click engineering simulation report export props. */
  readonly reportExport?: Omit<ReportExportMenuProps, 'variant' | 'simulationResult'>
  /** Default collapsed 36px 1-line readout bar (v4); pass true when opened in dedicated tab. */
  readonly defaultExpanded?: boolean
  /** When mounted in dedicated 仿真 sidebar tab, expand naturally without a nested 340px scrollbox. */
  readonly fullHeightInspector?: boolean
}

const GDT_QUICK_MODIFIERS: readonly GdtMaterialModifier[] = ['RFS', 'MMC', 'LMC']

function formatStatusLabel(
  result: SimulationDiagnosticResult,
  hasInterferenceRisk: boolean,
): {
  readonly text: string
  readonly toneClass: string
  readonly riskKind: 'interference' | 'insufficient-clearance' | 'pass' | 'warn' | 'out-of-spec'
} {
  if (hasInterferenceRisk) {
    return { text: '干涉风险', toneClass: 'pa-tone-danger', riskKind: 'interference' }
  }
  if (result.threeSigmaLowMm >= 0 && result.threeSigmaLowMm < result.lslMm) {
    return { text: '间隙不足', toneClass: 'pa-tone-pending', riskKind: 'insufficient-clearance' }
  }
  if (result.status === 'pass') {
    return { text: '稳健达标', toneClass: 'pa-tone-pass', riskKind: 'pass' }
  }
  if (result.status === 'warn') {
    return { text: '临界风险', toneClass: 'pa-tone-pending', riskKind: 'warn' }
  }
  return { text: '超差风险', toneClass: 'pa-tone-danger', riskKind: 'out-of-spec' }
}

type CompliantEngineKind = 'analytical' | 'mic-matrix' | 'analytical+mic' | 'external-fea'

interface CompliantEngineNotice {
  readonly kind: CompliantEngineKind
  readonly badge: string
  readonly note: string
}

function resolveCompliantEngineNotice(
  physicsSpec: AssemblyPhysicsSpec | undefined,
  compliantSummary: CompliantSimulationSummary | undefined,
  feaPluginSolver: string | null | undefined,
): CompliantEngineNotice {
  const trimmedSolver = feaPluginSolver?.trim()
  if (trimmedSolver) {
    return {
      kind: 'external-fea',
      badge: `外部 FEA 插件 (${trimmedSolver})`,
      note: '当前由本机外部 FEA 插件求解（非内置 3D FEM）',
    }
  }
  const hasMic =
    Boolean(physicsSpec?.micMatrixRef) ||
    Boolean(compliantSummary?.flexContributionItems.some((item) => item.kind === 'mic-matrix'))
  const hasAnalytical =
    Boolean(physicsSpec?.compliantModels && physicsSpec.compliantModels.length > 0) ||
    Boolean(compliantSummary?.flexContributionItems.some((item) => item.kind !== 'mic-matrix'))

  if (hasMic && hasAnalytical) {
    return {
      kind: 'analytical+mic',
      badge: '解析力学 + MIC 矩阵',
      note: '内置梁/板/热膨胀解析模型与导入 MIC 柔度矩阵耦合（非内置 3D FEM）',
    }
  }
  if (hasMic) {
    return {
      kind: 'mic-matrix',
      badge: '导入 MIC 柔度矩阵',
      note: '基于外部导入的 MIC 柔度影响系数矩阵计算（非内置 3D FEM）',
    }
  }
  return {
    kind: 'analytical',
    badge: '内置解析力学模型',
    note: '内置梁/板/热膨胀解析柔度模型（非内置 3D FEM；复杂形变需导入 MIC 矩阵或外部 FEA 插件）',
  }
}

/**
 * Right-sidebar 3D closed-loop simulation diagnostics & live What-If panel:
 * - KPI cards: Nominal, ±3σ interval, Cp / Cpk, predicted PPM
 * - Pure SVG distribution histogram with LSL / USL tolerance limit lines
 * - Descending Pareto variance contribution bars
 * - Per-contributor What-If slider (<500ms refresh) & bidirectional 3D feature highlight
 */
export function SimulationWhatIfPanel({
  result,
  computing = false,
  activeFeatureId = null,
  activeGdtId = null,
  gdtControls = [],
  datums = [],
  includeCompliant,
  onToggleIncludeCompliant,
  physicsSpec,
  feaPluginSolver = null,
  onChangeContributorTolerance,
  onUpdateGdtControl,
  onHoverContributor,
  onClickContributor,
  reportExport,
  defaultExpanded = false,
  fullHeightInspector = false,
}: SimulationWhatIfPanelProps) {
  const [drawerOpen, setDrawerOpen] = useState(defaultExpanded)
  const interferenceRisk = resolveSimulationInterferenceRisk(result)
  const interferenceProbLabel = formatInterferenceProbability(
    interferenceRisk.interferenceProbability,
  )
  const statusMeta = formatStatusLabel(result, interferenceRisk.hasInterferenceRisk)
  const cpkToneClass =
    result.cpk >= 1.33 ? 'pa-readout-ok' : result.cpk >= 0.95 ? 'pa-readout-warn' : 'pa-readout-bad'
  const gdtById = new Map(gdtControls.map((g) => [g.id, g]))
  const gdtContributions = result.gdtContributions ?? []
  const gdtWarnings = result.gdtWarnings ?? []
  const compliantSummary = result.compliantSummary
  const effectiveIncludeCompliant = includeCompliant ?? result.includeCompliant ?? true
  const hasCompliantComparison = Boolean(
    compliantSummary &&
      (compliantSummary.flexContributionItems.length > 0 ||
        compliantSummary.flexDeltaCpk !== 0 ||
        onToggleIncludeCompliant),
  )
  const showCompliantEngineNotice = Boolean(
    effectiveIncludeCompliant &&
      (hasCompliantComparison ||
        Boolean(physicsSpec?.micMatrixRef) ||
        Boolean(physicsSpec?.compliantModels && physicsSpec.compliantModels.length > 0) ||
        Boolean(feaPluginSolver?.trim())),
  )
  const compliantEngineNotice = showCompliantEngineNotice
    ? resolveCompliantEngineNotice(physicsSpec, compliantSummary, feaPluginSolver)
    : null
  const unifiedPareto = buildUnifiedParetoItems(result, {
    includeCompliant: effectiveIncludeCompliant,
    gdtControls,
    physics: physicsSpec,
  })

  const histWidth = 260
  const histHeight = 84
  const padX = 8
  const padTop = 10
  const padBottom = 18
  const plotWidth = histWidth - padX * 2
  const plotHeight = histHeight - padTop - padBottom

  const minMm = result.histogram[0]?.startMm ?? result.lslMm
  const maxMm = result.histogram[result.histogram.length - 1]?.endMm ?? result.uslMm
  const spanMm = Math.max(maxMm - minMm, 1e-6)
  const mapX = (valueMm: number) =>
    padX + Math.max(0, Math.min(1, (valueMm - minMm) / spanMm)) * plotWidth
  const lslX = mapX(result.lslMm)
  const uslX = mapX(result.uslMm)
  const limitsClose = Math.abs(uslX - lslX) < 48
  let lslAnchor: 'start' | 'middle' | 'end' =
    lslX < 34 ? 'start' : lslX > histWidth - 34 ? 'end' : 'middle'
  let uslAnchor: 'start' | 'middle' | 'end' =
    uslX > histWidth - 34 ? 'end' : uslX < 34 ? 'start' : 'middle'
  let lslLabelX = Math.max(4, Math.min(histWidth - 4, lslX))
  let uslLabelX = Math.max(4, Math.min(histWidth - 4, uslX))
  if (limitsClose && lslX <= uslX) {
    if (lslX >= 42 && uslX <= histWidth - 42) {
      lslAnchor = 'end'
      uslAnchor = 'start'
      lslLabelX = Math.max(4, lslX - 3)
      uslLabelX = Math.min(histWidth - 4, uslX + 3)
    } else if (lslX < 42) {
      lslAnchor = 'start'
      uslAnchor = 'start'
      lslLabelX = Math.max(4, lslX)
      uslLabelX = Math.min(histWidth - 36, Math.max(uslX + 3, lslLabelX + 48))
    } else {
      lslAnchor = 'end'
      uslAnchor = 'end'
      uslLabelX = Math.min(histWidth - 4, uslX)
      lslLabelX = Math.max(36, Math.min(lslX - 3, uslLabelX - 48))
    }
  }
  const barGap = 2
  const barWidth = Math.max(
    4,
    (plotWidth - barGap * Math.max(0, result.histogram.length - 1)) /
      Math.max(1, result.histogram.length),
  )

  return (
    <section
      className={
        fullHeightInspector
          ? 'pa-sim-panel pa-readout-bar pa-sim-panel-full'
          : 'pa-sim-panel pa-readout-bar'
      }
      aria-label="3D 仿真诊断与 What-If 面板"
      data-testid="simulation-whatif-panel"
      data-expanded={drawerOpen ? 'true' : 'false'}
      data-full-height={fullHeightInspector ? 'true' : 'false'}
      data-solver-source={result.source ?? 'local'}
    >
      {/* 36px 1-line monospace summary bar (default collapsed in conversation view) */}
      <button
        type="button"
        className="pa-readout-summary"
        data-testid="simulation-readout-summary"
        aria-expanded={drawerOpen}
        aria-controls="pa-sim-readout-drawer"
        onClick={() => setDrawerOpen((prev) => !prev)}
      >
        <span className="pa-readout-nums pa-mono">
          <span data-testid="readout-sum-range">
            间隙 {result.threeSigmaLowMm.toFixed(2)}–{result.threeSigmaHighMm.toFixed(2)}
          </span>
          <span className={cpkToneClass} data-testid="readout-sum-cpk">
            Cpk {result.cpk.toFixed(2)}
          </span>
          <span className="pa-readout-ppm" data-testid="readout-sum-ppm">
            {result.ppm.toLocaleString('en-US')} ppm
          </span>
          {interferenceRisk.hasInterferenceRisk && !drawerOpen ? (
            <span
              className="pa-pill pa-tone-danger"
              data-testid="readout-interference-badge"
            >
              干涉风险
            </span>
          ) : null}
        </span>
        <span className="pa-readout-hint" data-testid="simulation-readout-toggle-hint">
          {drawerOpen ? '收起 ▴' : '调参 ▾'}
        </span>
      </button>

      {drawerOpen ? (
        <div
          id="pa-sim-readout-drawer"
          className={
            fullHeightInspector
              ? 'pa-readout-drawer pa-readout-drawer-full'
              : 'pa-readout-drawer'
          }
          data-testid="simulation-readout-drawer"
        >
      {/* Closed-loop KPI Summary */}
      <div className="pa-sim-kpi-block">
        <div className="pa-header">
          <strong>封闭环：{result.title}</strong>
          <div className="pa-row">
            {onToggleIncludeCompliant ? (
              <label className="pa-toggle pa-sim-compliant-toggle">
                <input
                  type="checkbox"
                  data-testid="toggle-include-compliant"
                  checked={effectiveIncludeCompliant}
                  onChange={(e) => onToggleIncludeCompliant(e.target.checked)}
                />
                <span>计入柔性形变</span>
              </label>
            ) : null}
            <span
              className={`pa-pill ${statusMeta.toneClass}`}
              data-testid="sim-status-pill"
              data-risk-kind={statusMeta.riskKind}
            >
              {statusMeta.text}
            </span>
          </div>
        </div>

        {interferenceRisk.hasInterferenceRisk ? (
          <div
            className="pa-danger-box"
            role="alert"
            data-testid="sim-interference-alert"
          >
            <strong className="pa-mono" data-testid="sim-interference-prob">
              {interferenceProbLabel}
            </strong>
            <span> · 间隙下界低于 0 mm（过盈），存在装配干涉风险</span>
          </div>
        ) : null}

        {onToggleIncludeCompliant && !effectiveIncludeCompliant ? (
          <div
            className="pa-danger-box pa-rigid-warning-banner"
            role="alert"
            data-testid="rigid-assumption-warning"
          >
            提示：当前为纯刚体假设，忽略形变将低估风险
          </div>
        ) : null}

        {hasCompliantComparison && compliantSummary ? (
          <div
            className="pa-sim-compliant-compare"
            data-testid="rigid-vs-compliant-card"
            aria-label="纯刚体与柔性形变结果对比"
          >
            <div className="pa-sim-compare-col">
              <span className="pa-sim-kpi-label">纯刚体基线</span>
              <span className="pa-mono" data-testid="compare-rigid-cpk">
                Cpk {compliantSummary.rigidBaseline.cpk?.toFixed(2) ?? '—'} ·{' '}
                {compliantSummary.rigidBaseline.ppm.toLocaleString('en-US')} PPM
              </span>
            </div>
            <div className="pa-sim-compare-col">
              <span className="pa-sim-kpi-label">柔性耦合</span>
              <span className="pa-mono" data-testid="compare-compliant-cpk">
                Cpk {compliantSummary.compliantResult.cpk?.toFixed(2) ?? '—'} ·{' '}
                {compliantSummary.compliantResult.ppm.toLocaleString('en-US')} PPM
              </span>
            </div>
            {compliantSummary.flexDeltaCpk !== null ? (
              <span
                className={`pa-pill pa-mono ${
                  compliantSummary.flexDeltaCpk < 0 ? 'pa-tone-danger' : 'pa-tone-pass'
                }`}
                data-testid="compare-flex-delta-cpk"
              >
                ΔCpk {compliantSummary.flexDeltaCpk >= 0 ? '+' : ''}
                {compliantSummary.flexDeltaCpk.toFixed(2)}
              </span>
            ) : null}
          </div>
        ) : null}

        {compliantEngineNotice ? (
          <div
            className="pa-notice pa-sim-engine-notice"
            role="note"
            data-testid="compliant-engine-notice"
            data-engine-kind={compliantEngineNotice.kind}
          >
            <span
              className="pa-pill pa-tone-action"
              data-testid="compliant-engine-badge"
            >
              {compliantEngineNotice.badge}
            </span>{' '}
            <span className="pa-muted">{compliantEngineNotice.note}</span>
          </div>
        ) : null}

        <div className="pa-sim-spec-meta">
          <span>
            公差要求：<span className="pa-mono">{result.lslMm.toFixed(2)} ~ {result.uslMm.toFixed(2)} mm</span>
          </span>
          <span className="pa-mono pa-muted">
            {computing ? '重算中…' : `${result.computeMs.toFixed(1)} ms`}
          </span>
        </div>

        <div className="pa-sim-kpi-grid">
          <div className="pa-sim-kpi-box">
            <span className="pa-sim-kpi-label">名义值</span>
            <strong className="pa-sim-kpi-val pa-mono" data-testid="sim-kpi-nominal">
              {result.nominalMm.toFixed(3)} mm
            </strong>
          </div>
          <div className="pa-sim-kpi-box">
            <span className="pa-sim-kpi-label">±3σ 区间</span>
            <strong className="pa-sim-kpi-val pa-mono" data-testid="sim-kpi-3sigma">
              {result.threeSigmaLowMm.toFixed(3)}~{result.threeSigmaHighMm.toFixed(3)}
            </strong>
          </div>
          <div className="pa-sim-kpi-box">
            <span className="pa-sim-kpi-label">Cp / Cpk</span>
            <strong className="pa-sim-kpi-val pa-mono" data-testid="sim-kpi-cpk">
              {result.cp.toFixed(2)} / {result.cpk.toFixed(2)}
            </strong>
          </div>
          <div className="pa-sim-kpi-box">
            <span className="pa-sim-kpi-label">预测不良率 PPM</span>
            <strong className="pa-sim-kpi-val pa-mono" data-testid="sim-kpi-ppm">
              {result.ppm.toLocaleString('en-US')}
            </strong>
          </div>
        </div>

        {/* Pure SVG Distribution Histogram with LSL / USL lines */}
        <div className="pa-sim-histogram-wrap">
          <svg
            className="pa-sim-histogram-svg"
            data-testid="simulation-histogram-svg"
            viewBox={`0 0 ${histWidth} ${histHeight}`}
            role="img"
            aria-label={`3D 封闭环分布直方图，LSL ${result.lslMm.toFixed(2)} mm，USL ${result.uslMm.toFixed(2)} mm`}
          >
            {result.histogram.map((bin, idx) => {
              const bh = Math.max(2, bin.ratio * plotHeight)
              const x = padX + idx * (barWidth + barGap)
              const y = padTop + (plotHeight - bh)
              return (
                <rect
                  key={idx}
                  x={x.toFixed(1)}
                  y={y.toFixed(1)}
                  width={barWidth.toFixed(1)}
                  height={bh.toFixed(1)}
                  rx={1.5}
                  data-out-of-spec={bin.outOfSpec ? 'true' : 'false'}
                  className={
                    bin.outOfSpec ? 'pa-sim-hist-bar pa-sim-hist-bar-oos' : 'pa-sim-hist-bar'
                  }
                />
              )
            })}
            <line
              x1={lslX.toFixed(1)}
              y1={padTop - 3}
              x2={lslX.toFixed(1)}
              y2={padTop + plotHeight + 2}
              className="pa-sim-limit-line"
              data-testid="sim-hist-lsl-line"
            />
            <line
              x1={uslX.toFixed(1)}
              y1={padTop - 3}
              x2={uslX.toFixed(1)}
              y2={padTop + plotHeight + 2}
              className="pa-sim-limit-line"
              data-testid="sim-hist-usl-line"
            />
            <text x={lslLabelX.toFixed(1)} y={histHeight - 4} textAnchor={lslAnchor} className="pa-sim-axis-text">
              LSL {result.lslMm.toFixed(2)}
            </text>
            <text x={uslLabelX.toFixed(1)} y={histHeight - 4} textAnchor={uslAnchor} className="pa-sim-axis-text">
              USL {result.uslMm.toFixed(2)}
            </text>
          </svg>
        </div>
      </div>

      {/* M4F1 Unified Pareto (Flex + GD&T ranked descending by variance share) */}
      {effectiveIncludeCompliant &&
      compliantSummary &&
      compliantSummary.flexContributionItems.length > 0 ? (
        <div
          className="pa-sim-pareto-section pa-sim-unified-pareto"
          data-testid="unified-pareto-section"
        >
          <div className="pa-header">
            <span className="pa-card-label">柔性 + GD&amp;T 统一贡献度帕累托</span>
            <span className="pa-mono pa-muted">{unifiedPareto.length} 项</span>
          </div>
          <ul
            className="pa-sim-pareto-list"
            data-testid="unified-pareto-list"
            aria-label="柔性因素与 GD&T 统一帕累托排名"
          >
            {unifiedPareto.map((item, rank) => {
              const isHighlighted =
                (item.gdtId !== undefined && activeGdtId === item.gdtId) ||
                (item.featureId !== undefined && activeFeatureId === item.featureId)
              return (
                <li
                  key={item.id}
                  data-testid={`unified-pareto-item-${item.id}`}
                  data-kind={item.kind}
                  data-rank={String(rank + 1)}
                  data-share-pct={item.varianceSharePct.toFixed(1)}
                  data-highlighted={isHighlighted ? 'true' : 'false'}
                  className={`pa-sim-pareto-item ${isHighlighted ? 'pa-sim-pareto-item-active pa-fourway-highlighted' : ''}`}
                  onMouseEnter={() => {
                    if (item.featureId) {
                      onHoverContributor?.({
                        featureId: item.featureId,
                        partId: item.partId,
                        gdtId: item.gdtId,
                      })
                    }
                  }}
                  onMouseLeave={() => onHoverContributor?.(null)}
                >
                  <button
                    type="button"
                    className="pa-sim-pareto-head"
                    onClick={() => {
                      if (item.featureId) {
                        onClickContributor?.({
                          featureId: item.featureId,
                          partId: item.partId,
                          gdtId: item.gdtId,
                        })
                      }
                    }}
                  >
                    <span>
                      <strong>{rank + 1}.</strong>{' '}
                      <span
                        className={`pa-pill ${
                          item.kind === 'flex' ? 'pa-tone-pending' : 'pa-tone-action'
                        }`}
                      >
                        {item.badge}
                      </span>{' '}
                      {item.label}
                    </span>
                    <span className="pa-mono pa-sim-share-pct">
                      {item.varianceSharePct.toFixed(1)}%
                    </span>
                  </button>
                  <div className="pa-pareto-bar-track" aria-hidden="true">
                    <div
                      className={`pa-pareto-bar-fill ${
                        item.kind === 'flex' ? 'pa-pareto-fill-mid' : 'pa-pareto-fill-high'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(2, item.varianceSharePct))}%` }}
                    />
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}

      {/* Top Contributors Pareto + What-If Sliders */}
      <div className="pa-sim-pareto-section">
        <div className="pa-header">
          <span className="pa-card-label">Top 贡献度帕累托 · What-If 实时试算</span>
        </div>

        <ul className="pa-sim-pareto-list" aria-label="公差贡献度帕累托列表">
          {result.pareto.map((item, rank) => {
            const isHighlighted = activeFeatureId === item.featureId
            const barTone =
              item.varianceSharePercent >= 45
                ? 'pa-pareto-fill-high'
                : item.varianceSharePercent >= 25
                  ? 'pa-pareto-fill-mid'
                  : 'pa-pareto-fill-low'
            return (
              <li
                key={item.contributorId}
                data-testid={`pareto-item-${item.contributorId}`}
                data-rank={String(rank + 1)}
                data-feature-id={item.featureId}
                data-highlighted={isHighlighted ? 'true' : 'false'}
                className={`pa-sim-pareto-item ${isHighlighted ? 'pa-sim-pareto-item-active' : ''}`}
                onMouseEnter={() =>
                  onHoverContributor?.({ featureId: item.featureId, partId: item.partId })
                }
                onMouseLeave={() => onHoverContributor?.(null)}
              >
                <button
                  type="button"
                  className="pa-sim-pareto-head"
                  onClick={() =>
                    onClickContributor?.({ featureId: item.featureId, partId: item.partId })
                  }
                >
                  <span>
                    <strong>{rank + 1}.</strong> {item.label}
                  </span>
                  <span
                    className="pa-mono pa-sim-share-pct"
                    data-testid={`pareto-pct-${item.contributorId}`}
                  >
                    {item.varianceSharePercent.toFixed(1)}%
                  </span>
                </button>

                <div className="pa-pareto-bar-track" aria-hidden="true">
                  <div
                    className={`pa-pareto-bar-fill ${barTone}`}
                    style={{ width: `${Math.min(100, Math.max(2, item.varianceSharePercent))}%` }}
                  />
                </div>

                <label className="pa-whatif-slider-row">
                  <span>试调</span>
                  <input
                    type="range"
                    data-testid={`whatif-slider-${item.contributorId}`}
                    aria-label={`${item.label} What-If 公差滑块`}
                    min={item.minTolMm}
                    max={item.maxTolMm}
                    step={item.stepMm}
                    value={item.currentTolMm}
                    onChange={(event) => {
                      onChangeContributorTolerance(item.contributorId, Number(event.target.value))
                    }}
                  />
                  <span className="pa-mono pa-whatif-val" data-testid={`whatif-val-${item.contributorId}`}>
                    {item.formatPrefix}
                    {item.currentTolMm.toFixed(3)} mm
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
      </div>

      {/* M3G GD&T Contributions (Variance Share, MMC Bonus, Datum Shift) & What-If */}
      {gdtContributions.length > 0 ? (
        <div
          className="pa-sim-pareto-section pa-sim-gdt-section"
          data-testid="sim-gdt-contributions-section"
        >
          <div className="pa-header">
            <span className="pa-card-label">GD&amp;T 贡献度 · MMC 补偿与基准偏移</span>
            <span className="pa-mono pa-muted">{gdtContributions.length} 条</span>
          </div>

          <ul className="pa-sim-pareto-list" aria-label="GD&T 公差贡献度明细">
            {gdtContributions.map((item) => {
              const control = gdtById.get(item.gdtId)
              const fcf = control ? formatFcfCells(control, datums) : null
              const isHighlighted =
                activeGdtId === item.gdtId ||
                (control !== undefined && activeFeatureId === control.featureId)
              const tolMm = control ? control.toleranceQ / 10000 : 0.1
              const currentMod: GdtMaterialModifier = control?.modifier ?? 'RFS'
              return (
                <li
                  key={item.gdtId}
                  data-testid={`gdt-contrib-item-${item.gdtId}`}
                  data-gdt-id={item.gdtId}
                  data-highlighted={isHighlighted ? 'true' : 'false'}
                  className={`pa-sim-pareto-item pa-sim-gdt-item ${isHighlighted ? 'pa-sim-pareto-item-active pa-fourway-highlighted' : ''}`}
                  onMouseEnter={() => {
                    if (control) {
                      onHoverContributor?.({
                        featureId: control.featureId,
                        gdtId: control.id,
                      })
                    }
                  }}
                  onMouseLeave={() => onHoverContributor?.(null)}
                >
                  <button
                    type="button"
                    className="pa-sim-pareto-head"
                    onClick={() => {
                      if (control) {
                        onClickContributor?.({
                          featureId: control.featureId,
                          gdtId: control.id,
                        })
                      }
                    }}
                  >
                    <span>
                      <strong>{GDT_KIND_META[item.kind].symbol}</strong> {item.label}
                    </span>
                    <span
                      className="pa-mono pa-sim-share-pct"
                      data-testid={`gdt-contrib-pct-${item.gdtId}`}
                    >
                      {item.varianceSharePct.toFixed(1)}%
                    </span>
                  </button>

                  {fcf ? <div className="pa-mono pa-muted pa-sim-fcf-line">{fcf.summaryText}</div> : null}

                  <div className="pa-sim-gdt-metrics">
                    <span
                      className="pa-pill pa-tone-pass pa-mono"
                      data-testid={`gdt-bonus-${item.gdtId}`}
                    >
                      MMC Bonus +{item.bonusMeanMm.toFixed(3)} mm
                    </span>
                    <span
                      className="pa-pill pa-tone-action pa-mono"
                      data-testid={`gdt-shift-${item.gdtId}`}
                    >
                      Datum Shift {item.datumShiftContributionPct.toFixed(1)}%
                    </span>
                  </div>

                  {control && onUpdateGdtControl ? (
                    <div className="pa-sim-gdt-whatif">
                      <label className="pa-whatif-slider-row">
                        <span>试调</span>
                        <input
                          type="range"
                          data-testid={`gdt-whatif-slider-${item.gdtId}`}
                          aria-label={`${item.label} GD&T What-If 滑块`}
                          min={0.01}
                          max={0.5}
                          step={0.01}
                          value={Number(tolMm.toFixed(3))}
                          onChange={(event) => {
                            onUpdateGdtControl(control.id, {
                              toleranceQ: mmToToleranceQ(Number(event.target.value)),
                            })
                          }}
                        />
                        <span className="pa-mono pa-whatif-val">{tolMm.toFixed(2)} mm</span>
                      </label>
                      <div className="pa-gdt-inline-mods" role="group" aria-label={`${item.label} 实体条件切换`}>
                        {GDT_QUICK_MODIFIERS.map((mod) => (
                          <button
                            key={mod}
                            type="button"
                            data-testid={`gdt-whatif-mod-${item.gdtId}-${mod}`}
                            aria-pressed={currentMod === mod}
                            className={
                              currentMod === mod
                                ? 'pa-btn pa-btn-primary pa-btn-sm'
                                : 'pa-btn pa-btn-ghost pa-btn-sm'
                            }
                            onClick={() => onUpdateGdtControl(control.id, { modifier: mod })}
                          >
                            {GDT_MODIFIER_LABELS[mod]}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}

      {/* GD&T Validation Warnings */}
      {gdtWarnings.length > 0 ? (
        <div className="pa-notice pa-sim-gdt-warnings" role="status" data-testid="sim-gdt-warnings">
          <strong>GD&amp;T 工程校验提示（{gdtWarnings.length}）</strong>
          <ul className="pa-sim-warning-list">
            {gdtWarnings.map((w, idx) => (
              <li key={`${w.code}-${w.gdtId}-${idx}`} data-warning-code={w.code}>
                <span className="pa-mono">[{w.code}]</span> {w.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* One-Click Engineering Simulation Report Export */}
      {reportExport ? (
        <ReportExportMenu {...reportExport} simulationResult={result} variant="card" />
      ) : null}
        </div>
      ) : null}
    </section>
  )
}
