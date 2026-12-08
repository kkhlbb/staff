import { useEffect, useMemo, useState } from 'react'
// @ts-expect-error -- untyped ESM deterministic solver module
import { compareDesignScenarios, optimizeToleranceAllocation } from '../../../../src/core/solver/toleranceOptimizer.mjs'

export type PipelineStage = 'requirements' | 'design' | 'validation' | 'approval' | 'committed'

export interface AgentPipelineStepperProps {
  readonly activeStage: PipelineStage
  readonly leaseLocked?: boolean
  readonly leaseLabel?: string
}

const PIPELINE_STEPS: readonly { readonly id: Exclude<PipelineStage, 'committed'>; readonly num: string; readonly label: string }[] = [
  { id: 'requirements', num: '1', label: '需求解析' },
  { id: 'design', num: '2', label: '装配设计' },
  { id: 'validation', num: '3', label: '仿真验证' },
  { id: 'approval', num: '4', label: '人工签核' },
]

function stageIndex(stage: PipelineStage): number {
  if (stage === 'committed') return 4
  return PIPELINE_STEPS.findIndex((s) => s.id === stage)
}

export function AgentPipelineStepper({
  activeStage,
  leaseLocked = false,
  leaseLabel,
}: AgentPipelineStepperProps) {
  const currentIdx = stageIndex(activeStage)
  return (
    <div className="cw-pipeline" data-testid="agent-pipeline-stepper" aria-label="AgentArts 四角色工作流状态">
      <div className="cw-pipeline-steps">
        {PIPELINE_STEPS.map((step, idx) => {
          const isDone = idx < currentIdx
          const isActive = idx === currentIdx
          return (
            <span key={step.id} className="cw-pipeline-item">
              <span
                className={`cw-pipeline-step${isDone ? ' is-done' : ''}${isActive ? ' is-active' : ''}`}
                data-stage={step.id}
                data-status={isDone ? 'done' : isActive ? 'active' : 'pending'}
              >
                <span className="cw-step-dot" aria-hidden="true">
                  {isDone ? (
                    <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
                      <path
                        d="M2.2 6.2L4.8 8.8L9.8 3.2"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="cw-check-path"
                      />
                    </svg>
                  ) : (
                    step.num
                  )}
                </span>
                <span className="cw-pipeline-label">{step.label}</span>
              </span>
              {idx < PIPELINE_STEPS.length - 1 ? (
                <span className="cw-pipeline-arrow" aria-hidden="true">/</span>
              ) : null}
            </span>
          )
        })}
      </div>
      <span
        className={`cw-lease-pill${leaseLocked ? ' is-locked' : ''}`}
        data-testid="writer-lease-pill"
      >
        <span className="cw-lease-dot" aria-hidden="true" />
        <span className="cw-lease-text">
          {leaseLabel ?? (leaseLocked ? '写锁锁定中（design）' : '写锁空闲 / 只读审阅')}
        </span>
      </span>
    </div>
  )
}

function useCountUp(target: number | null, durationMs = 360): number | null {
  const [display, setDisplay] = useState<number | null>(target)
  useEffect(() => {
    if (target === null || !Number.isFinite(target)) {
      queueMicrotask(() => setDisplay(null))
      return
    }
    if (
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      queueMicrotask(() => setDisplay(target))
      return
    }
    let raf = 0
    const start = performance.now()
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs)
      const eased = 1 - Math.pow(1 - t, 3)
      setDisplay(target * eased)
      if (t < 1) raf = window.requestAnimationFrame(tick)
    }
    raf = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(raf)
  }, [target, durationMs])
  return display
}

export interface MonteCarloHistogramCardProps {
  readonly cpk: number | null
  readonly ppm: number
  readonly threeSigmaIntervalMm: readonly [number, number]
}

export function MonteCarloHistogramCard({
  cpk,
  ppm,
  threeSigmaIntervalMm,
}: MonteCarloHistogramCardProps) {
  const animatedCpk = useCountUp(cpk)
  const animatedPpm = useCountUp(ppm)

  const { bars, curvePath, lslX, uslX } = useMemo(() => {
    const low = threeSigmaIntervalMm[0]
    const high = threeSigmaIntervalMm[1]
    const mean = (low + high) / 2
    const sigma = Math.max(0.001, (high - low) / 6)
    const specHalf = cpk && cpk > 0 ? 3 * sigma * cpk : 3.2 * sigma
    const lsl = mean - specHalf
    const usl = mean + specHalf

    const minX = Math.min(low - sigma, lsl - sigma * 0.6)
    const maxX = Math.max(high + sigma, usl + sigma * 0.6)
    const span = Math.max(0.001, maxX - minX)
    const width = 280
    const height = 74
    const binCount = 24
    const toX = (v: number) => ((v - minX) / span) * width

    const pdf = (x: number) => Math.exp(-0.5 * Math.pow((x - mean) / sigma, 2))
    const computedBars = Array.from({ length: binCount }, (_, i) => {
      const x0 = minX + (i / binCount) * span
      const x1 = minX + ((i + 1) / binCount) * span
      const mid = (x0 + x1) / 2
      const density = pdf(mid)
      const barH = Math.max(2, density * (height - 10))
      const outOfSpec = mid < lsl || mid > usl
      return {
        x: (i / binCount) * width + 1,
        y: height - barH,
        w: width / binCount - 2,
        h: barH,
        outOfSpec,
      }
    })

    const pts = Array.from({ length: 48 }, (_, i) => {
      const v = minX + (i / 47) * span
      const px = toX(v)
      const py = height - pdf(v) * (height - 10)
      return `${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`
    }).join(' ')

    return {
      bars: computedBars,
      curvePath: pts,
      lslX: toX(lsl),
      uslX: toX(usl),
    }
  }, [cpk, threeSigmaIntervalMm])

  const histWidth = 280
  const limitsClose = Math.abs(uslX - lslX) < 48
  let lslAnchor: 'start' | 'middle' | 'end' =
    lslX < 34 ? 'start' : lslX > histWidth - 34 ? 'end' : 'middle'
  let uslAnchor: 'start' | 'middle' | 'end' =
    uslX > histWidth - 34 ? 'end' : uslX < 34 ? 'start' : 'middle'
  let lslLabelX = Math.max(4, Math.min(histWidth - 4, lslX))
  let uslLabelX = Math.max(4, Math.min(histWidth - 4, uslX))
  if (limitsClose && lslX <= uslX) {
    if (lslX >= 36 && uslX <= histWidth - 36) {
      lslAnchor = 'end'
      uslAnchor = 'start'
      lslLabelX = Math.max(4, lslX - 3)
      uslLabelX = Math.min(histWidth - 4, uslX + 3)
    } else if (lslX < 36) {
      lslAnchor = 'start'
      uslAnchor = 'start'
      lslLabelX = Math.max(4, lslX)
      uslLabelX = Math.min(histWidth - 28, Math.max(uslX + 3, lslLabelX + 48))
    } else {
      lslAnchor = 'end'
      uslAnchor = 'end'
      uslLabelX = Math.min(histWidth - 4, uslX)
      lslLabelX = Math.max(28, Math.min(lslX - 3, uslLabelX - 48))
    }
  }

  return (
    <div className="cw-panel-section" data-testid="monte-carlo-histogram-card">
      <h2 className="cw-section-title">3D 蒙特卡洛公差分布</h2>
      <div className="cw-vis-metrics">
        <div className="cw-vis-kpi">
          <span className="cw-vis-kpi-label">Cpk</span>
          <span className="cw-vis-kpi-val">
            {animatedCpk !== null ? animatedCpk.toFixed(2) : '—'}
          </span>
        </div>
        <div className="cw-vis-kpi">
          <span className="cw-vis-kpi-label">预计 PPM</span>
          <span className="cw-vis-kpi-val">
            {animatedPpm !== null ? Math.round(animatedPpm).toLocaleString() : '—'}
          </span>
        </div>
        <div className="cw-vis-kpi">
          <span className="cw-vis-kpi-label">±3σ 区间 (mm)</span>
          <span
            className="cw-vis-kpi-val"
            style={{ fontSize: 12, whiteSpace: 'nowrap' }}
            title={`[${threeSigmaIntervalMm[0].toFixed(3)}, ${threeSigmaIntervalMm[1].toFixed(3)}] mm`}
          >
            {threeSigmaIntervalMm[0].toFixed(2)}~{threeSigmaIntervalMm[1].toFixed(2)}
          </span>
        </div>
      </div>
      <svg
        viewBox="0 0 280 88"
        width="100%"
        height="88"
        role="img"
        aria-label="蒙特卡洛公差分布直方图与规格限"
      >
        {bars.map((b, idx) => (
          <rect
            key={idx}
            x={b.x}
            y={b.y}
            width={Math.max(1, b.w)}
            height={b.h}
            rx="1.5"
            fill={b.outOfSpec ? 'rgba(239, 68, 68, 0.45)' : 'rgba(59, 130, 246, 0.42)'}
          />
        ))}
        <path d={curvePath} fill="none" stroke="#3b82f6" strokeWidth="1.6" />
        <line x1={lslX} y1="4" x2={lslX} y2="76" stroke="#ef4444" strokeWidth="1.2" strokeDasharray="3 2" />
        <line x1={uslX} y1="4" x2={uslX} y2="76" stroke="#ef4444" strokeWidth="1.2" strokeDasharray="3 2" />
        <text x={lslLabelX.toFixed(1)} y="86" fill="#ef4444" fontSize="9" textAnchor={lslAnchor}>LSL</text>
        <text x={uslLabelX.toFixed(1)} y="86" fill="#ef4444" fontSize="9" textAnchor={uslAnchor}>USL</text>
      </svg>
    </div>
  )
}

export interface ToleranceOptimizerCardProps {
  readonly items: readonly {
    readonly id: string
    readonly name: string
    readonly currentToleranceMm: number
    readonly sensitivity: number
    readonly costWeight?: number
  }[]
  readonly specHalfWidthMm: number
  readonly defaultTargetCpk?: number
}

interface OptimizerAllocationRow {
  readonly id: string
  readonly name: string
  readonly currentToleranceMm: number
  readonly recommendedToleranceMm: number
  readonly action: 'tighten' | 'relax' | 'keep'
  readonly currentItGrade: string
  readonly recommendedItGrade: string
  readonly currentProcess: string
  readonly recommendedProcess: string
}

interface OptimizerOutput {
  readonly feasible: boolean
  readonly baseline: { readonly cpk: number; readonly ppm: number }
  readonly optimized: {
    readonly cpk: number
    readonly ppm: number
    readonly estimatedCostDeltaPct: number
    readonly iso286CostDeltaPct: number
  }
  readonly allocations: readonly OptimizerAllocationRow[]
  readonly recommendationSummary: string
}

export function ToleranceOptimizerCard({
  items,
  specHalfWidthMm,
  defaultTargetCpk = 1.33,
}: ToleranceOptimizerCardProps) {
  const [targetCpk, setTargetCpk] = useState<number>(defaultTargetCpk)
  const [result, setResult] = useState<OptimizerOutput | null>(null)

  const handleOptimize = () => {
    if (items.length === 0) return
    const out = optimizeToleranceAllocation({
      targetCpk,
      specHalfWidthMm,
      items: items.map((item) => ({
        id: item.id,
        name: item.name,
        currentToleranceMm: item.currentToleranceMm,
        sensitivity: item.sensitivity,
        costWeight: item.costWeight ?? 1.5,
      })),
    }) as OptimizerOutput
    setResult(out)
  }

  if (items.length === 0) return null

  const tightenRows = result?.allocations.filter((a) => a.action === 'tighten') ?? []
  const relaxRows = result?.allocations.filter((a) => a.action === 'relax') ?? []

  return (
    <div className="cw-panel-section cw-vis-card" data-testid="tolerance-optimizer-card">
      <div className="cw-vis-head">
        <h2 className="cw-section-title cw-vis-title">AI 公差反算与降本分配</h2>
        <div className="cw-vis-actions">
          <label className="cw-vis-input-label">
            <span>目标 Cpk</span>
            <input
              type="number"
              step="0.05"
              min="0.5"
              max="3.0"
              value={targetCpk}
              onChange={(e) => setTargetCpk(Number(e.target.value) || 1.33)}
              className="cw-input pa-mono cw-vis-cpk-input"
            />
          </label>
          <button
            type="button"
            className="cw-btn cw-btn-primary"
            onClick={handleOptimize}
            data-testid="run-tolerance-optimizer-btn"
          >
            一键反算
          </button>
        </div>
      </div>

      {result ? (
        <div className="cw-vis-result-body">
          <div className="cw-vis-metrics">
            <div className="cw-vis-kpi">
              <span className="cw-vis-kpi-label">Cpk 提升</span>
              <span className="cw-vis-kpi-val">
                {result.baseline.cpk.toFixed(2)} → {result.optimized.cpk.toFixed(2)}
              </span>
            </div>
            <div className="cw-vis-kpi">
              <span className="cw-vis-kpi-label">预计 PPM</span>
              <span className="cw-vis-kpi-val">{Math.round(result.optimized.ppm)}</span>
            </div>
            <div className="cw-vis-kpi">
              <span className="cw-vis-kpi-label">ISO 286 工艺成本</span>
              <span className="cw-vis-kpi-val">
                {result.optimized.iso286CostDeltaPct >= 0 ? '+' : ''}
                {result.optimized.iso286CostDeltaPct}%
              </span>
            </div>
          </div>

          <div className="cw-opt-grid">
            <div className="cw-opt-col is-tighten">
              <strong>收紧保良率（{tightenRows.length}）</strong>
              {tightenRows.length === 0 ? (
                <div className="pa-muted cw-opt-row">无需收紧</div>
              ) : (
                tightenRows.map((row) => (
                  <div key={row.id} className="pa-mono cw-opt-row">
                    <div>{row.name}: ±{row.currentToleranceMm} → ±{row.recommendedToleranceMm}</div>
                    <div className="pa-muted cw-opt-row-sub">
                      {row.currentItGrade}({row.currentProcess}) → {row.recommendedItGrade}({row.recommendedProcess})
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="cw-opt-col is-relax">
              <strong>放宽降本（{relaxRows.length}）</strong>
              {relaxRows.length === 0 ? (
                <div className="pa-muted cw-opt-row">无可放宽项</div>
              ) : (
                relaxRows.map((row) => (
                  <div key={row.id} className="pa-mono cw-opt-row">
                    <div>{row.name}: ±{row.currentToleranceMm} → ±{row.recommendedToleranceMm}</div>
                    <div className="pa-muted cw-opt-row-sub">
                      {row.currentItGrade}({row.currentProcess}) → {row.recommendedItGrade}({row.recommendedProcess})
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : (
        <p className="pa-muted cw-vis-empty">
          点击「一键反算」，基于敏感度与成本权重自动计算最优公差分配方案。
        </p>
      )}
    </div>
  )
}

export interface InterferenceAlertCardProps {
  readonly pairLabel: string
  readonly nominalClearanceMm: number
  readonly worstCaseClearanceMm: number
  readonly severity: 'interference' | 'worst-case-interference' | 'clearance-warning'
}

export function InterferenceAlertCard({
  pairLabel,
  nominalClearanceMm,
  worstCaseClearanceMm,
  severity,
}: InterferenceAlertCardProps) {
  return (
    <div className="cw-interference-card" role="alert" data-testid="interference-alert-card">
      <div className="cw-interference-title">
        {severity === 'interference'
          ? '检测到 3D 实体名义干涉'
          : severity === 'worst-case-interference'
            ? '检测到最坏公差工况（Worst-Case）干涉风险'
            : '检测到最小间隙低于安全阈值'}
      </div>
      <div className="pa-mono cw-interference-meta">
        危险零件对：{pairLabel}
      </div>
      <div className="pa-mono cw-interference-meta">
        名义间隙：{nominalClearanceMm.toFixed(3)} mm · 最坏工况：{worstCaseClearanceMm.toFixed(3)} mm
      </div>
    </div>
  )
}

export interface ParetoScenarioCardProps {
  readonly items: readonly {
    readonly id: string
    readonly name: string
    readonly currentToleranceMm: number
    readonly sensitivity: number
    readonly costWeight?: number
  }[]
  readonly specHalfWidthMm: number
}

interface EvaluatedScenarioRow {
  readonly id: string
  readonly name: string
  readonly cpk: number
  readonly ppm: number
  readonly totalCostIndex: number
  readonly worstCaseMinClearanceMm: number
  readonly paretoOptimal: boolean
}

interface ScenarioCompareOutput {
  readonly recommendedScenarioId: string
  readonly recommendationSummary: string
  readonly scenarios: readonly EvaluatedScenarioRow[]
}

export function ParetoScenarioCard({ items, specHalfWidthMm }: ParetoScenarioCardProps) {
  const [comparison, setComparison] = useState<ScenarioCompareOutput | null>(null)

  if (items.length === 0) return null

  const handleCompare = () => {
    const optimized = optimizeToleranceAllocation({
      targetCpk: 1.33,
      specHalfWidthMm,
      items: items.map((it) => ({ ...it, costWeight: it.costWeight ?? 1.5 })),
    }) as OptimizerOutput

    const out = compareDesignScenarios({
      lslMm: -specHalfWidthMm,
      uslMm: specHalfWidthMm,
      nominalClearanceMm: 0,
      targetCpk: 1.33,
      scenarios: [
        {
          id: 'baseline',
          name: '当前基线方案',
          items: items.map((it) => ({
            id: it.id,
            name: it.name,
            toleranceMm: it.currentToleranceMm,
            sensitivity: it.sensitivity,
            costWeight: it.costWeight ?? 1.5,
          })),
        },
        {
          id: 'low-cost',
          name: '低成本放宽方案 (+25%)',
          items: items.map((it) => ({
            id: it.id,
            name: it.name,
            toleranceMm: Number((it.currentToleranceMm * 1.25).toFixed(4)),
            sensitivity: it.sensitivity,
            costWeight: it.costWeight ?? 1.5,
          })),
        },
        {
          id: 'pareto-opt',
          name: '帕累托平衡方案 (Cpk≥1.33)',
          items: optimized.allocations.map((row, idx) => ({
            id: row.id,
            name: row.name,
            toleranceMm: row.recommendedToleranceMm,
            sensitivity: items[idx]?.sensitivity ?? 1,
            costWeight: items[idx]?.costWeight ?? 1.5,
          })),
        },
      ],
    }) as ScenarioCompareOutput
    setComparison(out)
  }

  return (
    <div className="cw-panel-section cw-vis-card" data-testid="pareto-scenario-card">
      <div className="cw-vis-head">
        <h2 className="cw-section-title cw-vis-title">多方案帕累托对比（成本 vs 良率）</h2>
        <button
          type="button"
          className="cw-btn cw-btn-primary"
          onClick={handleCompare}
          data-testid="run-pareto-compare-btn"
        >
          生成三方案对比
        </button>
      </div>
      {comparison ? (
        <div className="cw-pareto-list">
          {comparison.scenarios.map((sc) => {
            const isRec = sc.id === comparison.recommendedScenarioId
            const cpkPct = Math.max(8, Math.min(100, Math.round((sc.cpk / 2.0) * 100)))
            return (
              <div
                key={sc.id}
                className={`cw-pareto-row${isRec ? ' is-recommended' : ''}`}
                data-pareto={sc.paretoOptimal ? 'true' : 'false'}
              >
                <div className="cw-pareto-head">
                  <strong>{sc.name}</strong>
                  <span className={`pa-pill pa-mono ${isRec ? 'pa-tone-pass' : sc.paretoOptimal ? 'pa-tone-action' : 'pa-tone-muted'}`}>
                    {isRec ? '推荐 · ' : ''}
                    {sc.paretoOptimal ? '帕累托最优' : '非最优'}
                  </span>
                </div>
                <div className="pa-mono pa-muted cw-pareto-metrics">
                  Cpk {sc.cpk.toFixed(2)} · PPM {Math.round(sc.ppm)} · 成本指数 {sc.totalCostIndex.toFixed(2)}
                </div>
                <div className="cw-pareto-bar-track" aria-hidden="true">
                  <div className="cw-pareto-bar-fill" style={{ width: `${cpkPct}%` }} />
                </div>
              </div>
            )
          })}
          <p className="pa-muted cw-pareto-summary">
            {comparison.recommendationSummary}
          </p>
        </div>
      ) : (
        <p className="pa-muted cw-vis-empty">
          一键并行求解当前基线、低成本放宽与帕累托平衡三套方案，对比工艺成本指数与装配良率。
        </p>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  6. Industrial Strict Review Gate Checklist (BLOCK / WARN / PASS)  */
/* ------------------------------------------------------------------ */

export interface ReviewGateClause {
  readonly gateId: string
  readonly standard: string
  readonly title: string
  readonly severity: 'BLOCK' | 'WARN' | 'PASS'
  readonly status: 'pass' | 'warn' | 'block'
  readonly detail: string
  readonly remediation: string | null
}

export interface ReviewGateReport {
  readonly ok: boolean
  readonly standardSuite: string
  readonly decision: 'BLOCKED' | 'APPROVED_WITH_WARNINGS' | 'APPROVED_FOR_SIGNOFF'
  readonly canRelease: boolean
  readonly summary: {
    readonly pass: number
    readonly warn: number
    readonly block: number
    readonly total: number
  }
  readonly clauses: readonly ReviewGateClause[]
}

export function ReviewGateChecklistCard({ report }: { readonly report: ReviewGateReport }) {
  const decisionLabel =
    report.decision === 'BLOCKED'
      ? '硬拦截 · 禁止放行'
      : report.decision === 'APPROVED_WITH_WARNINGS'
        ? '带预警 · 审慎签发'
        : '全项合规 · 准予签发'

  const decisionTone =
    report.decision === 'BLOCKED'
      ? 'pa-tone-danger'
      : report.decision === 'APPROVED_WITH_WARNINGS'
        ? 'pa-tone-warn'
        : 'pa-tone-pass'

  return (
    <div
      className="cw-panel-section cw-vis-card"
      data-testid="review-gate-checklist-card"
      data-decision={report.decision}
    >
      <div className="cw-vis-head">
        <h2 className="cw-section-title cw-vis-title">
          工业标准严格审查门禁（Gate Checklist）
        </h2>
        <span className={`pa-pill pa-mono ${decisionTone}`} data-testid="review-gate-decision">
          {decisionLabel}
        </span>
      </div>
      <div className="pa-mono pa-muted cw-gate-meta">
        {report.standardSuite} · PASS {report.summary.pass} / WARN {report.summary.warn} / BLOCK {report.summary.block}
      </div>
      <div className="cw-gate-list">
        {report.clauses.map((c) => {
          const pillTone =
            c.status === 'block'
              ? 'pa-tone-danger'
              : c.status === 'warn'
                ? 'pa-tone-warn'
                : 'pa-tone-pass'
          const badge = c.status === 'block' ? 'BLOCK' : c.status === 'warn' ? 'WARN' : 'PASS'
          return (
            <div
              key={c.gateId}
              className="cw-gate-row"
              data-gate-id={c.gateId}
              data-status={c.status}
            >
              <div className="cw-gate-head">
                <span className="cw-gate-title">
                  <strong className="pa-mono">{c.gateId}</strong> · {c.title}
                </span>
                <span className={`pa-pill pa-mono ${pillTone}`}>
                  {badge}
                </span>
              </div>
              <div className="pa-muted cw-gate-detail">
                <span className="pa-mono cw-gate-std">[{c.standard}]</span>
                {c.detail}
              </div>
              {c.remediation ? (
                <div className="cw-gate-remediation">
                  <strong>整改建议：</strong>
                  {c.remediation}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}
