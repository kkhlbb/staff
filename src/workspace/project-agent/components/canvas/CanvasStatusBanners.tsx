import type { M2NaturalCompletionSummary } from '../../m2WorkbenchBridge'
import type { M2ArtifactStatusMeta } from './canvasArtifactStatus'

export interface CanvasNarrowStatusStripProps {
  readonly isNarrow: boolean
  readonly modelStatusMeta: M2ArtifactStatusMeta
  readonly drawingStatusMeta: M2ArtifactStatusMeta
}

export function CanvasNarrowStatusStrip({
  isNarrow,
  modelStatusMeta,
  drawingStatusMeta,
}: CanvasNarrowStatusStripProps) {
  if (!isNarrow) return null
  return (
    <div className="pa-canvas-narrow-strip" role="status" aria-label="窄屏标签页降级状态">
      <span className="pa-pill pa-tone-pending">⇄ 窄屏标签页模式</span>
      <span
        className={`pa-pill ${modelStatusMeta.toneClass}`}
        data-artifact-status={modelStatusMeta.stateKey}
      >
        <span aria-hidden="true">{modelStatusMeta.symbol}</span> {modelStatusMeta.text}
      </span>
      <span
        className={`pa-pill ${drawingStatusMeta.toneClass}`}
        data-artifact-status={drawingStatusMeta.stateKey}
      >
        <span aria-hidden="true">{drawingStatusMeta.symbol}</span> {drawingStatusMeta.text}
      </span>
    </div>
  )
}

export interface CanvasCompletionAndSelectionBannersProps {
  readonly naturalCompletionSummary: M2NaturalCompletionSummary | null
  readonly selectionInvalidated: boolean
  readonly invalidatedObjectLabel: string | null
  readonly onOpenCompletionView?: () => void
}

export function CanvasCompletionAndSelectionBanners({
  naturalCompletionSummary,
  selectionInvalidated,
  invalidatedObjectLabel,
  onOpenCompletionView,
}: CanvasCompletionAndSelectionBannersProps) {
  return (
    <>
      {naturalCompletionSummary ? (
        <div
          className={
            naturalCompletionSummary.allRequiredPassed &&
            !naturalCompletionSummary.isPendingChecksTerminal
              ? 'pa-pass-box pa-canvas-alert-strip'
              : 'pa-notice pa-canvas-alert-strip'
          }
          role="status"
          aria-label="自然完成摘要"
        >
          <div className="pa-header">
            <div className="pa-row">
              <strong>{naturalCompletionSummary.summaryText}</strong>
              <span className="pa-pill pa-tone-muted">
                {naturalCompletionSummary.isPendingChecksTerminal
                  ? naturalCompletionSummary.checksInProgress
                    ? '检查进行中 · 尚未满足正式保存条件'
                    : '等待检查结果 · 尚未满足正式保存条件'
                  : '尚未自动提交正式版本 · 需人工复核确认'}
              </span>
            </div>
            {onOpenCompletionView ? (
              <button
                type="button"
                className="pa-btn pa-btn-sm pa-btn-active"
                onClick={onOpenCompletionView}
              >
                前往复核与确认
              </button>
            ) : null}
          </div>
          <div className="pa-row">
            <span className="pa-pill pa-tone-action">
              要求 {naturalCompletionSummary.confirmedRequirements}/
              {naturalCompletionSummary.totalRequirements} 已确认
            </span>
            {naturalCompletionSummary.unmetRequiredCount > 0 ? (
              <span className="pa-pill pa-tone-pending">
                未满足必需要求 {naturalCompletionSummary.unmetRequiredCount}
              </span>
            ) : null}
            <span className="pa-pill pa-tone-pass">
              ✓ 通过 {naturalCompletionSummary.passCount}
            </span>
            {naturalCompletionSummary.failCount > 0 ? (
              <span className="pa-pill pa-tone-danger">
                ✕ 失败 {naturalCompletionSummary.failCount}
              </span>
            ) : null}
            {naturalCompletionSummary.needsClarificationCount > 0 ? (
              <span className="pa-pill pa-tone-pending">
                ? 待澄清 {naturalCompletionSummary.needsClarificationCount}
              </span>
            ) : null}
            {naturalCompletionSummary.uncoveredCount > 0 ? (
              <span className="pa-pill pa-tone-muted">
                ○ 未覆盖 {naturalCompletionSummary.uncoveredCount}
              </span>
            ) : null}
            {naturalCompletionSummary.executionFailedCount > 0 ? (
              <span className="pa-pill pa-tone-danger">
                ! 执行失败 {naturalCompletionSummary.executionFailedCount}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {selectionInvalidated ? (
        <div className="pa-notice pa-canvas-alert-strip" role="alert" aria-label="选中对象失效提示">
          <strong>选中对象已失效，请重新选择或重绑</strong>
          {invalidatedObjectLabel ? (
            <span className="pa-muted">（原对象：{invalidatedObjectLabel}）</span>
          ) : null}
        </div>
      ) : null}
    </>
  )
}
