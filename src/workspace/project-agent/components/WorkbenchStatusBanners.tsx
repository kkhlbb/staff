import type { RefObject } from 'react'
import type {
  M1ConnectionSource,
  M1ProjectAuthorizationState,
} from '../m1WorkbenchBridge'
import {
  formatRevisionDisplay,
  type M2ArtifactSlotState,
  type M2CheckItem,
} from '../m2WorkbenchBridge'
import { M3CompletionView } from '../M3CompletionView'
import { M3MigrationBanner } from '../M3MigrationBanner'
import type { ReportExportMenuProps } from './ReportExportMenu'
import type {
  M3BoundConfirmation,
  M3CompletionReadiness,
  M3ExternalProjectEvent,
  M3MigrationReport,
} from '../m3WorkbenchBridge'

export interface WorkbenchStatusBannersProps {
  // External project notifications
  readonly externalNotifications: readonly M3ExternalProjectEvent[]
  readonly externalOpenPendingId: string | null
  readonly externalOpenFeedback: string | null
  readonly onOpenExternalProjectResult: (item: M3ExternalProjectEvent) => void
  readonly onDismissExternalNotification: (eventId: string) => void

  // Legacy migration banner
  readonly migrationReport: M3MigrationReport | null
  readonly migrationDrawerOpen: boolean
  readonly onToggleMigrationDrawer: () => void

  // Completion view
  readonly showCompletionView: boolean
  readonly partName: string
  readonly projectName: string
  readonly baseRevision: string | null
  readonly draftRevision: string | null
  readonly modelSlot: M2ArtifactSlotState
  readonly drawingSlot: M2ArtifactSlotState
  readonly checkSetFingerprint: string
  readonly completionReadiness: M3CompletionReadiness
  readonly activePendingConfirmation: M3BoundConfirmation | null
  readonly effectiveInvalidatedConfirmationNotice: string | null
  readonly commitPending: boolean
  readonly commitFeedback: { readonly ok: boolean; readonly message: string } | null
  readonly canUndoInCompletionView: boolean
  readonly undoPending: boolean
  readonly undoFeedback: string | null
  readonly onCloseCompletionView: () => void
  readonly onKeepDraft: () => void
  readonly onUndoBlockedDraft: () => void
  readonly onLocateCheckSource: (check: M2CheckItem) => void
  readonly onStartOneTimeConfirm: () => void
  readonly onCancelOneTimeConfirm: () => void
  readonly onConfirmCommitFormal: () => void
  readonly reportExport?: Omit<ReportExportMenuProps, 'variant'>

  // Disconnect & takeover banner
  readonly showDisconnectBanner: boolean
  readonly scopeEpoch: number
  readonly writerEpoch: number
  readonly reconnectButtonRef: RefObject<HTMLButtonElement | null>
  readonly takeoverPending: boolean
  readonly authorizationState: M1ProjectAuthorizationState
  readonly readonlyAuthPending: boolean
  readonly connectionSource: M1ConnectionSource
  readonly selectedTakeoverTarget: 'local-agent' | 'model-api' | ''
  readonly onReconnect: () => void
  readonly onRequestReadonlyAuthorization: () => void
  readonly onChangeSelectedTakeoverTarget: (value: 'local-agent' | 'model-api' | '') => void
  readonly onTakeoverDraft: () => void
  readonly onOpenOnboarding: () => void

  // Inline status strips
  readonly readonlyAuthNotice: string | null
  readonly readonlyAuthError: string | null
  readonly takeoverNotice: string | null
  readonly takeoverError: string | null
  readonly discardedStaleCount: number

  // Non-intrusive 3D assembly feature flag banner
  readonly showFeature3dDisabledBanner?: boolean
  readonly feature3dEnablePending?: boolean
  readonly onEnableFeature3dAssemblyM1?: () => void
}

/**
 * Contextual banners & modals rendered between the top bar and the main body:
 * - External project modification notifications
 * - Legacy `.cunlian` migration banner
 * - M3 Completion view & bound one-time commit dialog
 * - Disconnect & takeover banner
 * - Inline auth / takeover / stale-discard status strips
 */
export function WorkbenchStatusBanners({
  externalNotifications,
  externalOpenPendingId,
  externalOpenFeedback,
  onOpenExternalProjectResult,
  onDismissExternalNotification,
  migrationReport,
  migrationDrawerOpen,
  onToggleMigrationDrawer,
  showCompletionView,
  partName,
  projectName,
  baseRevision,
  draftRevision,
  modelSlot,
  drawingSlot,
  checkSetFingerprint,
  completionReadiness,
  activePendingConfirmation,
  effectiveInvalidatedConfirmationNotice,
  commitPending,
  commitFeedback,
  canUndoInCompletionView,
  undoPending,
  undoFeedback,
  onCloseCompletionView,
  onKeepDraft,
  onUndoBlockedDraft,
  onLocateCheckSource,
  onStartOneTimeConfirm,
  onCancelOneTimeConfirm,
  onConfirmCommitFormal,
  reportExport,
  showDisconnectBanner,
  reconnectButtonRef,
  takeoverPending,
  onReconnect,
  readonlyAuthNotice,
  readonlyAuthError,
  takeoverNotice,
  takeoverError,
  discardedStaleCount,
  showFeature3dDisabledBanner = false,
  feature3dEnablePending = false,
  onEnableFeature3dAssemblyM1,
}: WorkbenchStatusBannersProps) {
  return (
    <>
      {/* Non-disruptive External Project Modification Notifications */}
      {externalNotifications.length > 0 ? (
        <section
          className="pa-external-notification"
          role="status"
          aria-label="外部项目修改结果通知"
        >
          {externalNotifications.map((item) => (
            <div key={item.eventId} className="pa-header">
              <div className="pa-row">
                <span className="pa-pill pa-tone-action">外部 Agent 修改完成</span>
                <strong>{item.projectName}</strong>
                <span className="pa-pill pa-tone-muted pa-mono">
                  {formatRevisionDisplay(item.draftRevision)}（{item.draftRevision}）
                </span>
                <span className="pa-muted">{item.summary}</span>
              </div>
              <div className="pa-controls">
                <button
                  type="button"
                  className="pa-btn pa-btn-active pa-btn-sm"
                  disabled={externalOpenPendingId === item.eventId}
                  onClick={() => onOpenExternalProjectResult(item)}
                >
                  {externalOpenPendingId === item.eventId ? '正在打开…' : '打开查看'}
                </button>
                <button
                  type="button"
                  className="pa-btn pa-btn-sm"
                  onClick={() => onDismissExternalNotification(item.eventId)}
                >
                  稍后查看
                </button>
              </div>
            </div>
          ))}
          {externalOpenFeedback ? (
            <p className="pa-muted" role="alert">
              {externalOpenFeedback}
            </p>
          ) : null}
        </section>
      ) : externalOpenFeedback ? (
        <div className="pa-notice" role="alert">
          {externalOpenFeedback}
        </div>
      ) : null}

      {/* Legacy .cunlian Migration Diff Banner / Drawer (A10) */}
      {migrationReport ? (
        <M3MigrationBanner
          report={migrationReport}
          drawerOpen={migrationDrawerOpen}
          onToggleDrawer={onToggleMigrationDrawer}
        />
      ) : null}

      {/* Completion View & Bound One-Time Formal Commit (A11 / A04) */}
      {showCompletionView ? (
        <div className="pa-completion-shell">
          <M3CompletionView
            partName={partName}
            projectName={projectName}
            baseRevision={baseRevision}
            draftRevision={draftRevision}
            model={modelSlot}
            drawing={drawingSlot}
            checkSetFingerprint={checkSetFingerprint}
            readiness={completionReadiness}
            pendingConfirmation={activePendingConfirmation}
            invalidatedConfirmationNotice={effectiveInvalidatedConfirmationNotice}
            commitPending={commitPending}
            commitFeedback={commitFeedback}
            canUndoBlockedDraft={canUndoInCompletionView}
            undoPending={undoPending}
            undoFeedback={undoFeedback}
            onClose={onCloseCompletionView}
            onKeepDraft={onKeepDraft}
            onUndoBlockedDraft={onUndoBlockedDraft}
            onLocateCheckSource={onLocateCheckSource}
            onStartOneTimeConfirm={onStartOneTimeConfirm}
            onCancelOneTimeConfirm={onCancelOneTimeConfirm}
            onConfirmCommitFormal={onConfirmCommitFormal}
            reportExport={reportExport}
          />
        </div>
      ) : null}

      {/* Contextual Disconnect Banner: appears ONLY when disconnected */}
      {showDisconnectBanner ? (
        <section
          className="pa-notice pa-disconnect-banner"
          role="alert"
          aria-label="连接状态提示"
        >
          <div className="pa-header">
            <div className="pa-row">
              <span>当前连接已断开，请重试。</span>
            </div>
            <div className="pa-controls">
              <button
                ref={reconnectButtonRef}
                type="button"
                className="pa-btn pa-btn-primary pa-btn-sm"
                disabled={takeoverPending}
                onClick={onReconnect}
              >
                重试
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {readonlyAuthNotice ? (
        <div className="pa-pass-box pa-inline-status-strip" role="status">
          <span>{readonlyAuthNotice}</span>
        </div>
      ) : null}

      {readonlyAuthError ? (
        <div className="pa-danger-box pa-inline-status-strip" role="alert">
          <span>{readonlyAuthError}</span>
        </div>
      ) : null}

      {takeoverNotice ? (
        <div className="pa-pass-box pa-inline-status-strip" role="status">
          <span>{takeoverNotice}</span>
        </div>
      ) : null}

      {takeoverError ? (
        <div className="pa-danger-box pa-inline-status-strip" role="alert">
          <span>{takeoverError}</span>
        </div>
      ) : null}

      {discardedStaleCount > 0 ? (
        <div className="pa-notice pa-inline-status-strip" role="status">
          已丢弃来自旧代际/先前客户端的迟到响应或事件（共{' '}
          <span className="pa-mono">{discardedStaleCount}</span> 条）。
        </div>
      ) : null}

      {showFeature3dDisabledBanner && onEnableFeature3dAssemblyM1 ? (
        <section
          className="pa-notice pa-inline-status-strip"
          role="status"
          aria-label="3D 装配功能未启用提示"
          data-testid="feature-3d-disabled-banner"
        >
          <div className="pa-header">
            <div className="pa-row">
              <span>当前处于单件基线模式，3D 装配与 GD&amp;T/柔性公差功能未启用。</span>
            </div>
            <div className="pa-controls">
              <button
                type="button"
                className="pa-btn pa-btn-primary pa-btn-sm"
                data-testid="enable-feature-3d-banner-btn"
                disabled={feature3dEnablePending}
                onClick={onEnableFeature3dAssemblyM1}
              >
                {feature3dEnablePending ? '正在开启…' : '3D 功能未启用，点此开启'}
              </button>
            </div>
          </div>
        </section>
      ) : null}
    </>
  )
}
