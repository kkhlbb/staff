import {
  formatRevisionDisplay,
  type M2CheckItem,
  type M2EvidenceResult,
  type M2HistoryEntry,
  type M2RequirementItem,
} from './m2WorkbenchBridge'
import type {
  M3FormalVersionItem,
  M3MigrationReport,
  M3ReopenRestoreStatus,
  M3UncommittedDraftItem,
} from './m3WorkbenchBridge'
import { ReviewTasksPanel } from './components/ReviewTasksPanel'

export interface M2SidebarPanelsProps {
  readonly section: 'requirements' | 'checks' | 'history'
  readonly requirements: readonly M2RequirementItem[]
  readonly checks: readonly M2CheckItem[]
  readonly checksInProgress: boolean
  readonly history: readonly M2HistoryEntry[]
  readonly formalVersions?: readonly M3FormalVersionItem[]
  readonly uncommittedDrafts?: readonly M3UncommittedDraftItem[]
  readonly restoreStatus?: M3ReopenRestoreStatus | null
  readonly migrationReport?: M3MigrationReport | null
  readonly migrationLoading?: boolean
  readonly migrationNotice?: string | null
  readonly canUndoBlockedDraft?: boolean
  readonly undoPending?: boolean
  readonly undoFeedback?: string | null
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
  readonly onUndoBlockedDraft?: () => void
  readonly onLoadMigrationReport?: () => void
  readonly onOpenMigrationDrawer?: () => void
}

export function M2SidebarPanels({
  section,
  requirements,
  checks,
  checksInProgress,
  history,
  formalVersions = [],
  uncommittedDrafts = [],
  restoreStatus = null,
  migrationReport = null,
  migrationLoading = false,
  migrationNotice = null,
  canUndoBlockedDraft = false,
  undoPending = false,
  undoFeedback = null,
  activeCheckId,
  activeEvidence,
  evidenceLoading,
  evidenceNotice,
  clarificationFeedback,
  clarificationPendingId,
  onSelectCheck,
  onSelectRequirement,
  onSubmitClarification,
  onUndoBlockedDraft,
  onLoadMigrationReport,
  onOpenMigrationDrawer,
}: M2SidebarPanelsProps) {
  if (section === 'requirements' || section === 'checks') {
    return (
      <ReviewTasksPanel
        requirements={requirements}
        checks={checks}
        checksInProgress={checksInProgress}
        activeCheckId={activeCheckId}
        activeEvidence={activeEvidence}
        evidenceLoading={evidenceLoading}
        evidenceNotice={evidenceNotice}
        clarificationFeedback={clarificationFeedback}
        clarificationPendingId={clarificationPendingId}
        onSelectCheck={onSelectCheck}
        onSelectRequirement={onSelectRequirement}
        onSubmitClarification={onSubmitClarification}
      />
    )
  }

  // History panel (Timeline: formal versions, uncommitted drafts, contextual undo, restore & migration)
  const formatShortRevisionDisplay = (rev: string | null | undefined): string => {
    if (!rev) return '无'
    const trimmed = rev.trim()
    if (/^[0-9a-f]{16,}$/i.test(trimmed)) {
      return `版本 #${trimmed.slice(0, 8)}`
    }
    const display = formatRevisionDisplay(trimmed)
    return display.length > 16 ? `${display.slice(0, 10)}…` : display
  }

  const formatShortRawRevision = (rev: string): string =>
    rev.length > 16 ? rev.slice(0, 10) : rev

  const formatDraftStatus = (status: M3UncommittedDraftItem['status']) => {
    if (status === 'passed') return { label: '✓ 可提交', tone: 'pa-tone-pass' }
    if (status === 'blocked') return { label: '✕ 已阻塞', tone: 'pa-tone-danger' }
    return { label: '◌ 生成/检查中', tone: 'pa-tone-action' }
  }

  return (
    <section className="pa-list" aria-label="修订与事件历史面板">
      {restoreStatus ? (
        <section className="pa-card" aria-label="重开项目恢复状态">
          <div className="pa-header">
            <span className="pa-card-label">重开项目恢复状态</span>
            <span
              className={`pa-pill ${
                restoreStatus.viewsConsistentWithSnapshot ? 'pa-tone-pass' : 'pa-tone-pending'
              }`}
            >
              {restoreStatus.viewsConsistentWithSnapshot
                ? '✓ 视图与提交快照一致'
                : '○ 待同步最新快照'}
            </span>
          </div>
          <div className="pa-row pa-mono">
            <span title={restoreStatus.baseRevision ?? '无'}>
              正式版：{formatShortRevisionDisplay(restoreStatus.baseRevision)}
            </span>
            <span title={restoreStatus.draftRevision ?? '无'}>
              · 草稿：{formatShortRevisionDisplay(restoreStatus.draftRevision)}
            </span>
            <span>· 已恢复来源证据：{restoreStatus.restoredSourceCount} 条</span>
          </div>
          <p className="pa-muted">{restoreStatus.summary}</p>
        </section>
      ) : null}

      {/* Formal Versions List */}
      <section className="pa-card" aria-label="正式版本列表">
        <div className="pa-header">
          <h3 className="pa-title">正式版本（{formalVersions.length}）</h3>
        </div>
        {formalVersions.length === 0 ? (
          <p className="pa-muted">暂无已提交的正式版本。</p>
        ) : (
          <ul className="pa-list">
            {formalVersions.map((ver) => (
              <li key={ver.revision} className="pa-check">
                <div>
                  <div className="pa-row">
                    <strong className="pa-mono" title={ver.revision}>
                      {formatShortRevisionDisplay(ver.revision)}
                    </strong>
                    <span className="pa-muted pa-mono" title={ver.revision}>
                      {formatShortRawRevision(ver.revision)}
                    </span>
                    {ver.isCurrent ? (
                      <span className="pa-pill pa-tone-pass">当前正式版</span>
                    ) : null}
                  </div>
                  <p className="pa-muted">
                    {ver.summary}
                    {ver.checkSummary ? ` · ${ver.checkSummary}` : ''}
                  </p>
                </div>
                <span className="pa-muted pa-mono">{ver.committedAtLabel}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Independent Uncommitted Drafts List — Undo shown prominently ONLY when blocked draft exists */}
      <section className="pa-card" aria-label="独立未提交草稿列表">
        <div className="pa-header">
          <h3 className="pa-title">独立未提交草稿（{uncommittedDrafts.length}）</h3>
          {onUndoBlockedDraft && canUndoBlockedDraft ? (
            <button
              type="button"
              className="pa-btn pa-btn-primary pa-btn-sm"
              disabled={undoPending}
              onClick={onUndoBlockedDraft}
            >
              {undoPending ? '正在撤销…' : '撤销被阻塞修改'}
            </button>
          ) : null}
        </div>
        {undoFeedback ? (
          <p className="pa-muted" role="status">
            {undoFeedback}
          </p>
        ) : null}
        {uncommittedDrafts.length === 0 ? (
          <p className="pa-muted">暂无独立未提交草稿。</p>
        ) : (
          <ul className="pa-list">
            {uncommittedDrafts.map((draft) => {
              const badge = formatDraftStatus(draft.status)
              return (
                <li key={draft.draftRevision} className="pa-check">
                  <div>
                    <div className="pa-row">
                      <strong className="pa-mono" title={draft.draftRevision}>
                        {formatShortRevisionDisplay(draft.draftRevision)}
                      </strong>
                      <span className={`pa-pill ${badge.tone}`}>{badge.label}</span>
                      <span className="pa-muted pa-mono" title={draft.baseRevision ?? '无'}>
                        基线：{formatShortRevisionDisplay(draft.baseRevision)}
                      </span>
                    </div>
                    <p className="pa-muted">{draft.summary}</p>
                  </div>
                  <span className="pa-muted pa-mono">{draft.updatedAtLabel}</span>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {/* Legacy Migration Report Entry: compact when loaded or notice active */}
      {migrationReport || migrationNotice ? (
        <section className="pa-card" aria-label="旧项目迁移报告入口">
          <div className="pa-header">
            <span className="pa-card-label">旧项目迁移差异与兼容报告</span>
            <div className="pa-controls">
              {migrationReport && onOpenMigrationDrawer ? (
                <button
                  type="button"
                  className="pa-btn pa-btn-sm pa-btn-active"
                  onClick={onOpenMigrationDrawer}
                >
                  展开迁移差异抽屉
                </button>
              ) : null}
              {onLoadMigrationReport ? (
                <button
                  type="button"
                  className="pa-btn pa-btn-sm"
                  disabled={migrationLoading}
                  onClick={onLoadMigrationReport}
                >
                  {migrationLoading ? '读取中…' : '刷新迁移报告'}
                </button>
              ) : null}
            </div>
          </div>
          {migrationReport ? (
            <p className="pa-muted">
              格式：{migrationReport.sourceFormat} · 未解释旧字段{' '}
              {migrationReport.unexplainedLegacyFields.length} 项 · 受限操作{' '}
              {migrationReport.restrictedOperations.length} 项
            </p>
          ) : null}
          {migrationNotice ? (
            <p className="pa-muted" role="status">
              {migrationNotice}
            </p>
          ) : null}
        </section>
      ) : null}

      {/* M2 Event History */}
      <div className="pa-header">
        <h3 className="pa-title">修订与产物历史（{history.length}）</h3>
      </div>
      {history.length === 0 ? (
        <p className="pa-muted">暂无历史修订或迟到事件记录。</p>
      ) : (
        <ul className="pa-list" aria-label="历史事件列表">
          {history.map((entry) => (
            <li key={entry.id} className="pa-card">
              <div className="pa-header">
                <strong>{entry.title}</strong>
                {entry.isLateStale ? (
                  <span className="pa-pill pa-tone-pending">旧修订迟到（未覆盖当前）</span>
                ) : entry.status === 'failed' ? (
                  <span className="pa-pill pa-tone-danger">失败</span>
                ) : (
                  <span className="pa-pill pa-tone-muted pa-mono" title={entry.revision ?? undefined}>
                    {formatShortRevisionDisplay(entry.revision)} · #{entry.sequence}
                  </span>
                )}
              </div>
              <p className="pa-muted">{entry.detail}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
