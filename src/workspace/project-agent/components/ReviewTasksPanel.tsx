import { useMemo, useState } from 'react'
import {
  getCheckStatusMeta,
  type M2CheckItem,
  type M2EvidenceResult,
  type M2RequirementItem,
} from '../m2WorkbenchBridge'

export type ReviewCardCategory = 'pass' | 'clarify' | 'fail' | 'warn' | 'pending'

export interface UnifiedReviewTaskCard {
  readonly id: string
  readonly code: string
  readonly source: 'check' | 'requirement'
  readonly category: ReviewCardCategory
  readonly title: string
  readonly badgeSymbol: string
  readonly badgeLabel: string
  readonly description: string
  readonly anchorText?: string
  readonly clarificationReason?: 'missing' | 'conflict' | 'ambiguousReference'
  readonly clarificationPrompt?: string
  readonly check?: M2CheckItem
  readonly requirement?: M2RequirementItem
}

export interface ReviewTasksPanelProps {
  readonly requirements: readonly M2RequirementItem[]
  readonly checks: readonly M2CheckItem[]
  readonly checksInProgress: boolean
  readonly activeCheckId: string | null
  readonly activeEvidence: M2EvidenceResult | null
  readonly evidenceLoading: boolean
  readonly evidenceNotice: string | null
  readonly clarificationFeedback: Record<string, { readonly ok: boolean; readonly message: string }>
  readonly clarificationPendingId: string | null
  readonly onSelectCheck: (check: M2CheckItem) => void
  readonly onSelectRequirement: (req: M2RequirementItem) => void
  readonly onSubmitClarification: (params: {
    readonly targetId: string
    readonly mode: 'answer' | 'correct_interpretation'
    readonly content: string
  }) => void
}

function formatClarificationReason(reason?: 'missing' | 'conflict' | 'ambiguousReference'): string {
  switch (reason) {
    case 'missing':
      return '信息缺失'
    case 'conflict':
      return '来源冲突'
    case 'ambiguousReference':
      return '引用歧义'
    default:
      return '待澄清'
  }
}

const CATEGORY_ORDER: Record<ReviewCardCategory, number> = {
  clarify: 0,
  fail: 1,
  warn: 2,
  pending: 3,
  pass: 4,
}

/**
 * Merges taskbook requirements and engineering checks into unified review task cards,
 * partitioning passed items (collapsed by default) from active non-passed items.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function buildUnifiedReviewCards(
  requirements: readonly M2RequirementItem[],
  checks: readonly M2CheckItem[],
): {
  readonly passed: readonly UnifiedReviewTaskCard[]
  readonly others: readonly UnifiedReviewTaskCard[]
  readonly total: number
} {
  const cards: UnifiedReviewTaskCard[] = []
  let seq = 0

  for (const check of checks) {
    seq += 1
    const meta = getCheckStatusMeta(check.status)
    let category: ReviewCardCategory
    if (check.status === 'pass') category = 'pass'
    else if (check.status === 'needsClarification') category = 'clarify'
    else if (check.status === 'fail' || check.status === 'executionFailed') category = 'fail'
    else if (check.status === 'uncovered') category = 'warn'
    else category = 'pending'

    cards.push({
      id: check.checkId,
      code: `C-${String(seq).padStart(2, '0')}`,
      source: 'check',
      category,
      title: check.title,
      badgeSymbol: meta.symbol,
      badgeLabel: meta.label,
      description: check.summary,
      clarificationReason: check.clarificationReason,
      clarificationPrompt: check.clarificationPrompt,
      check,
    })
  }

  let reqSeq = 0
  for (const req of requirements) {
    reqSeq += 1
    let category: ReviewCardCategory = 'pass'
    let badgeSymbol = '✓'
    let badgeLabel = '通过'
    if (req.status === 'needsClarification' || req.status === 'conflict') {
      category = 'clarify'
      badgeSymbol = '?'
      badgeLabel = '待澄清'
    } else if (req.status === 'uncovered') {
      category = 'warn'
      badgeSymbol = '○'
      badgeLabel = '待确认'
    }

    cards.push({
      id: req.requirementId,
      code: `R-${String(reqSeq).padStart(2, '0')}`,
      source: 'requirement',
      category,
      title: req.title,
      badgeSymbol,
      badgeLabel,
      description: req.interpretation,
      anchorText: `${req.anchor.documentName} · 第 ${req.anchor.page} 页 — ${req.anchor.excerpt}`,
      clarificationReason: req.clarificationReason,
      clarificationPrompt: req.clarificationPrompt,
      requirement: req,
    })
  }

  const passed = cards.filter((c) => c.category === 'pass')
  const others = cards
    .filter((c) => c.category !== 'pass')
    .sort((a, b) => CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category])

  return { passed, others, total: cards.length }
}

/**
 * Unified "审查" panel (merging former "要求" and "检查" tabs):
 * - Passed task cards are collapsed by default in a compact top drawer, expanding only on click
 * - Non-passed task cards (待澄清, 未通过, 待确认, 审查中) appear directly below
 * - Preserves full clarification submission & inline source evidence localization
 */
export function ReviewTasksPanel({
  requirements,
  checks,
  checksInProgress,
  activeCheckId,
  activeEvidence,
  evidenceLoading,
  evidenceNotice,
  clarificationFeedback,
  clarificationPendingId,
  onSelectCheck,
  onSelectRequirement,
  onSubmitClarification,
}: ReviewTasksPanelProps) {
  const [passedExpanded, setPassedExpanded] = useState(false)
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>({})

  const { passed, others, total } = useMemo(
    () => buildUnifiedReviewCards(requirements, checks),
    [requirements, checks],
  )

  const updateDraftAnswer = (targetId: string, value: string) => {
    setDraftAnswers((prev) => ({ ...prev, [targetId]: value }))
  }

  const submitAnswer = (targetId: string, mode: 'answer' | 'correct_interpretation') => {
    const text = (draftAnswers[targetId] ?? '').trim()
    if (!text) return
    onSubmitClarification({ targetId, mode, content: text })
  }

  const handleCardSelect = (card: UnifiedReviewTaskCard) => {
    if (card.check) {
      onSelectCheck(card.check)
    } else if (card.requirement) {
      onSelectRequirement(card.requirement)
    }
  }

  const renderCard = (card: UnifiedReviewTaskCard) => {
    const isSelected = card.check ? activeCheckId === card.check.checkId : false
    const feedback = clarificationFeedback[card.id]
    const answerValue = draftAnswers[card.id] ?? ''
    const isClarify = card.category === 'clarify'

    return (
      <li
        key={`${card.source}-${card.id}`}
        className={`pa-review-card pa-review-card-${card.category} ${isSelected ? 'pa-card-selected' : ''}`}
        data-testid={`review-card-${card.id}`}
        data-review-category={card.category}
        data-check-status={card.check?.status}
      >
        <button
          type="button"
          className="pa-check-trigger"
          aria-pressed={isSelected}
          aria-label={
            card.source === 'requirement'
              ? `定位关联特征与原文：${card.title}`
              : `${card.title}（${card.badgeLabel}）`
          }
          onClick={() => handleCardSelect(card)}
        >
          <div className="pa-review-card-top">
            <div className="pa-review-card-head">
              <span className="pa-review-code pa-mono">{card.code}</span>
              <strong className="pa-review-card-title">{card.title}</strong>
            </div>
            <span
              className={`pa-review-badge pa-review-badge-${card.category}`}
              aria-label={`检查状态：${card.badgeLabel}`}
            >
              <span aria-hidden="true">{card.badgeSymbol}</span> {card.badgeLabel}
            </span>
          </div>
          <p className="pa-muted pa-review-card-desc">{card.description}</p>
          {card.anchorText ? (
            <p className="pa-muted pa-mono pa-review-card-anchor">原文：{card.anchorText}</p>
          ) : null}
        </button>

        {isClarify ? (
          <div className="pa-review-clarify-box" aria-label={`待澄清项 ${card.title}`}>
            <span className="pa-pill pa-tone-pending">
              ? 待回答/待澄清 · {formatClarificationReason(card.clarificationReason)}
            </span>
            {card.clarificationPrompt ? <p>{card.clarificationPrompt}</p> : null}
            <label className="pa-field">
              回答或纠正解释
              <input
                type="text"
                className="pa-input"
                aria-label={
                  card.source === 'requirement'
                    ? `回答或纠正 ${card.title}`
                    : `澄清输入 ${card.title}`
                }
                placeholder="输入澄清回答或纠正后的要求解释"
                value={answerValue}
                onChange={(e) => updateDraftAnswer(card.id, e.target.value)}
              />
            </label>
            <div className="pa-controls">
              <button
                type="button"
                className="pa-btn pa-btn-active pa-btn-sm"
                disabled={
                  clarificationPendingId === card.id || answerValue.trim().length === 0
                }
                onClick={() => submitAnswer(card.id, 'answer')}
              >
                提交回答
              </button>
              <button
                type="button"
                className="pa-btn pa-btn-sm"
                disabled={
                  clarificationPendingId === card.id || answerValue.trim().length === 0
                }
                onClick={() => submitAnswer(card.id, 'correct_interpretation')}
              >
                纠正解释
              </button>
            </div>
            {feedback ? (
              <p className="pa-muted" role="status">
                {feedback.message}
              </p>
            ) : null}
          </div>
        ) : feedback ? (
          <p className="pa-muted" role="status">
            {feedback.message}
          </p>
        ) : null}
      </li>
    )
  }

  return (
    <section className="pa-list pa-review-panel" aria-label="审查任务面板" data-testid="review-tasks-panel">
      <div className="pa-header">
        <div className="pa-row">
          <h3 className="pa-title">审查（{total}）</h3>
          {checksInProgress ? <span className="pa-pill pa-tone-action">◌ 审查中</span> : null}
        </div>
      </div>

      {/* Collapsed-by-default drawer for passed task cards */}
      <div
        className={`pa-review-passed-drawer ${passedExpanded ? 'expanded' : ''}`}
        data-testid="review-passed-drawer"
      >
        <button
          type="button"
          className="pa-review-passed-toggle"
          data-testid="review-passed-toggle"
          aria-expanded={passedExpanded}
          onClick={() => setPassedExpanded((prev) => !prev)}
        >
          <span className="pa-review-passed-left">
            <span className="pa-review-pass-dot" aria-hidden="true">
              ✓
            </span>
            <span className="pa-review-passed-title">已通过任务卡</span>
            <span className="pa-review-passed-count pa-mono" data-testid="review-passed-count">
              {passed.length}
            </span>
          </span>
          <span className="pa-review-toggle-lbl">
            {passedExpanded ? '收起 ▴' : '展开 ▾'}
          </span>
        </button>

        {passedExpanded ? (
          <ul
            className="pa-list pa-review-passed-list"
            aria-label="已通过审查任务卡"
            data-testid="review-passed-list"
          >
            {passed.length === 0 ? (
              <li className="pa-muted">暂无已通过任务卡。</li>
            ) : (
              passed.map(renderCard)
            )}
          </ul>
        ) : null}
      </div>

      {/* Show latest clarification status feedback when a clarified card moves into the collapsed passed drawer */}
      {!passedExpanded
        ? passed
            .filter((card) => Boolean(clarificationFeedback[card.id]))
            .map((card) => (
              <p key={`fb-${card.id}`} className="pa-muted" role="status">
                {clarificationFeedback[card.id].message}
              </p>
            ))
        : null}

      {/* Non-passed task cards shown directly below */}
      {total === 0 ? (
        <p className="pa-muted">暂无审查任务卡。</p>
      ) : others.length > 0 ? (
        <ul
          className="pa-list pa-review-active-list"
          aria-label="待处理审查任务卡"
          data-testid="review-active-cards"
        >
          {others.map(renderCard)}
        </ul>
      ) : (
        <p className="pa-muted" data-testid="review-all-passed-note">
          当前全部任务卡均已通过，可点击上方收纳条展开查看。
        </p>
      )}

      {/* Inline Evidence / Source Localization Card */}
      <section className="pa-card pa-evidence-card" aria-label="来源定位证据">
        <div className="pa-header">
          <span className="pa-card-label">来源定位与原文依据</span>
          {evidenceLoading ? <span className="pa-pill pa-tone-action">定位中…</span> : null}
        </div>

        {evidenceNotice ? (
          <div className="pa-notice" role="status">
            {evidenceNotice}
          </div>
        ) : null}

        {activeEvidence ? (
          <div className="pa-list">
            {activeEvidence.anchors.map((anc, idx) => (
              <div key={`${anc.documentRef}-${anc.page}-${idx}`} className="pa-pdf-excerpt-box">
                <div className="pa-row">
                  <strong className="pa-mono">
                    {anc.documentName} · 第 {anc.page} 页
                  </strong>
                  {anc.region ? (
                    <span className="pa-pill pa-tone-muted pa-mono">
                      选区 ({anc.region.x}, {anc.region.y}, {anc.region.width}×{anc.region.height})
                    </span>
                  ) : null}
                </div>
                <p>{anc.excerpt}</p>
              </div>
            ))}
            {activeEvidence.thresholdText ? (
              <p className="pa-muted pa-mono">阈值要求：{activeEvidence.thresholdText}</p>
            ) : null}
            {activeEvidence.inputs && activeEvidence.inputs.length > 0 ? (
              <div className="pa-row">
                {activeEvidence.inputs.map((inp) => (
                  <span key={inp.name} className="pa-pill pa-tone-muted pa-mono">
                    {inp.name}: {inp.valueText}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ) : !evidenceNotice ? (
          <p className="pa-muted">
            点击上方任意任务卡，即可同步高亮模型特征、图纸标注并定位任务书原文页与选区片段。
          </p>
        ) : null}
      </section>
    </section>
  )
}
