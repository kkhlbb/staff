import { useRef, useState, type DragEvent, type RefObject } from 'react'
import type { ChatEngineId, CliAgentInfo, CliChatAttachment } from '../../../transport/types'
import type {
  AiGdtDraftItem,
  AiMateDraftItem,
  AiPhysicsDraftItem,
  AssemblyPhysicsSpec,
  DatumDefinition,
  GdtFeatureControl,
  GdtMaterialModifier,
  SimulationDiagnosticResult,
  WorkbenchSidebarSection,
} from '../assembly3dTypes'
import {
  formatChatToolCallItem,
  MAX_M1_CHAT_ATTACHMENTS,
  type M1ExternalActivityItem,
  type M1SelectedObjectRef,
  type M1TaskbookReference,
} from '../m1WorkbenchBridge'
import type {
  M2CheckItem,
  M2EvidenceResult,
  M2HistoryEntry,
  M2RequirementItem,
} from '../m2WorkbenchBridge'
import { M2SidebarPanels } from '../M2SidebarPanels'
import type {
  M3FormalVersionItem,
  M3MigrationReport,
  M3ReopenRestoreStatus,
  M3UncommittedDraftItem,
} from '../m3WorkbenchBridge'
import {
  formatActivityStatusLabel,
  formatQuestionReason,
  STARTER_PROMPTS,
  type SidebarTab,
} from '../workbenchHelpers'
import {
  classifyAttachmentKind,
  formatAttachmentChipLabel,
  type UnifiedChatMessage,
} from '../hooks/useChatComposer'
import { AiGdtDraftsCard } from './AiGdtDraftsCard'
import { AiMateDraftsCard } from './AiMateDraftsCard'
import { AiPhysicsDraftsCard } from './AiPhysicsDraftsCard'
import type { ReportExportMenuProps } from './ReportExportMenu'
import { SimulationWhatIfPanel } from './SimulationWhatIfPanel'

export interface CollaborationSidebarProps {
  readonly sidebarWidth?: number
  readonly sidebarRegionRef: RefObject<HTMLElement | null>
  readonly chatInputRef: RefObject<HTMLTextAreaElement | null>
  readonly retryChatButtonRef: RefObject<HTMLButtonElement | null>

  readonly sidebarSection: WorkbenchSidebarSection
  readonly sidebarTab: SidebarTab
  readonly onSelectSidebarSection: (section: WorkbenchSidebarSection) => void
  readonly checksSummaryCounts: {
    readonly total: number
    readonly failed: number
    readonly pending: number
    readonly passed: number
  }

  /** M1B 3D assembly AI mate drafts & simulation What-If props. */
  readonly feature3dAssemblyM1?: boolean
  readonly aiMateDrafts?: readonly AiMateDraftItem[]
  readonly appliedMatesCount?: number
  readonly mateDraftsFeedback?: string | null
  readonly onToggleMateDraft?: (draftId: string) => void
  readonly onApplySelectedMateDrafts?: () => void
  readonly onFocusAssemblyFeature?: (featureId: string) => void
  readonly simulationResult?: SimulationDiagnosticResult
  readonly simulationComputing?: boolean
  readonly activeAssemblyFeatureId?: string | null
  readonly activeGdtId?: string | null
  readonly datums?: readonly DatumDefinition[]
  readonly gdtControls?: readonly GdtFeatureControl[]
  readonly aiGdtDrafts?: readonly AiGdtDraftItem[]
  readonly appliedGdtCount?: number
  readonly gdtDraftsFeedback?: string | null
  readonly onToggleGdtDraft?: (draftId: string) => void
  readonly onApplySelectedGdtDrafts?: () => void
  readonly onHoverGdtDraft?: (draft: AiGdtDraftItem | null) => void
  readonly onFocusGdtDraft?: (draft: AiGdtDraftItem) => void
  readonly onUpdateGdtControl?: (
    gdtId: string,
    patch: {
      readonly toleranceQ?: number
      readonly modifier?: GdtMaterialModifier
      readonly unequalProfileOuterFraction?: number
      readonly lowerSegment?: GdtFeatureControl['lowerSegment']
    },
  ) => void
  readonly onChangeContributorTolerance?: (contributorId: string, nextTolMm: number) => void
  readonly onHoverContributor?: (
    target: { readonly featureId: string; readonly partId?: string; readonly gdtId?: string } | null,
  ) => void
  readonly onClickContributor?: (target: {
    readonly featureId: string
    readonly partId?: string
    readonly gdtId?: string
  }) => void
  /** M4F1 compliant physics comparison & AI physics drafts bundle. */
  readonly physicsM4?: {
    readonly physicsSpec?: AssemblyPhysicsSpec
    readonly includeCompliant?: boolean
    readonly onToggleIncludeCompliant?: (next: boolean) => void
    readonly aiPhysicsDrafts?: readonly AiPhysicsDraftItem[]
    readonly appliedPhysicsCount?: number
    readonly physicsDraftsFeedback?: string | null
    readonly activePartId?: string | null
    readonly onTogglePhysicsDraft?: (draftId: string) => void
    readonly onApplySelectedPhysicsDrafts?: () => void
    readonly onHoverPhysicsDraft?: (draft: AiPhysicsDraftItem | null) => void
    readonly onFocusPhysicsDraft?: (draft: AiPhysicsDraftItem) => void
  }
  /** V100 one-click engineering simulation report export props. */
  readonly reportExport?: Omit<ReportExportMenuProps, 'variant' | 'simulationResult'>

  // M2SidebarPanels props
  readonly requirements: readonly M2RequirementItem[]
  readonly checks: readonly M2CheckItem[]
  readonly checksInProgress: boolean
  readonly history: readonly M2HistoryEntry[]
  readonly formalVersions: readonly M3FormalVersionItem[]
  readonly uncommittedDrafts: readonly M3UncommittedDraftItem[]
  readonly restoreStatus: M3ReopenRestoreStatus | null
  readonly migrationReport: M3MigrationReport | null
  readonly migrationLoading: boolean
  readonly migrationNotice: string | null
  readonly canUndoBlockedDraft: boolean
  readonly undoPending: boolean
  readonly undoFeedback: string | null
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
  readonly onUndoBlockedDraft: () => void
  readonly onLoadMigrationReport: () => void
  readonly onOpenMigrationDrawer: () => void

  // External MCP activity props (rendered inline in unified 对话 timeline)
  readonly activities: readonly M1ExternalActivityItem[]
  readonly activitiesNotice: string | null
  readonly objectRefCopyFeedback: string | null
  readonly draftRevision: string | null
  readonly onRefreshExternalActivities: () => void
  readonly onSetPreviewMessage: (message: string) => void

  // Unified chat + CLI engine switcher props
  readonly cliAgents?: readonly CliAgentInfo[]
  readonly activeChatEngine?: ChatEngineId
  readonly selectedCliAgent?: CliAgentInfo | null
  readonly canSendWithActiveEngine?: boolean
  readonly onSelectChatEngine?: (engineId: ChatEngineId) => void
  readonly attachedFiles?: readonly CliChatAttachment[]
  readonly onAddAttachedFiles?: (files: readonly CliChatAttachment[]) => void
  readonly onRemoveAttachedFile?: (nameOrPath: string) => void

  readonly builtinUnlocked: boolean
  readonly hasBuiltinChatCapability: boolean
  readonly messages: readonly UnifiedChatMessage[]
  readonly lastFailedTurn: unknown
  readonly chatPending: boolean
  readonly chatNotice: string | null
  readonly chatInput: string
  readonly attachedTaskbooks: readonly M1TaskbookReference[]
  readonly availableTaskbooks: readonly M1TaskbookReference[]
  readonly attachedRefIds: readonly string[]
  readonly includeSelectedInChat: boolean
  readonly selectedObject: M1SelectedObjectRef | null
  readonly attachPopoverOpen: boolean
  readonly onOpenModelApiOnboarding: () => void
  readonly onChangeChatInput: (value: string) => void
  readonly onSendChat: () => void
  readonly onStopChat: () => void
  readonly onRetryChat: () => void
  readonly onToggleAttachPopover: () => void
  readonly onCloseAttachPopover: () => void
  readonly onToggleTaskbookAttachment: (refId: string) => void
  readonly onChangeIncludeSelectedInChat: (checked: boolean) => void
}

function formatEngineDisplayName(engineId: ChatEngineId | undefined, cliAgents: readonly CliAgentInfo[]): string {
  if (!engineId || engineId === 'model-api') return '寸链助手'
  const found = cliAgents.find((a) => a.id === engineId)
  return found ? found.label : engineId
}

/**
 * Right collaboration sidebar with unified tabs (`对话` / `检查` / `历史`, plus `仿真` when 3D enabled),
 * inline external MCP activity timeline, CLI/Model-API engine switcher, and drag-and-drop taskbook composer.
 */
export function CollaborationSidebar({
  sidebarWidth,
  sidebarRegionRef,
  chatInputRef,
  retryChatButtonRef,
  sidebarSection,
  onSelectSidebarSection,
  checksSummaryCounts,
  feature3dAssemblyM1 = false,
  aiMateDrafts = [],
  appliedMatesCount = 0,
  mateDraftsFeedback = null,
  onToggleMateDraft,
  onApplySelectedMateDrafts,
  onFocusAssemblyFeature,
  simulationResult,
  simulationComputing = false,
  activeAssemblyFeatureId = null,
  activeGdtId = null,
  datums = [],
  gdtControls = [],
  aiGdtDrafts = [],
  appliedGdtCount = 0,
  gdtDraftsFeedback = null,
  onToggleGdtDraft,
  onApplySelectedGdtDrafts,
  onHoverGdtDraft,
  onFocusGdtDraft,
  onUpdateGdtControl,
  onChangeContributorTolerance,
  onHoverContributor,
  onClickContributor,
  physicsM4,
  reportExport,
  requirements,
  checks,
  checksInProgress,
  history,
  formalVersions,
  uncommittedDrafts,
  restoreStatus,
  migrationReport,
  migrationLoading,
  migrationNotice,
  canUndoBlockedDraft,
  undoPending,
  undoFeedback,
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
  activities,
  activitiesNotice,
  objectRefCopyFeedback,
  draftRevision,
  onRefreshExternalActivities,
  onSetPreviewMessage,
  cliAgents = [],
  activeChatEngine = 'model-api',
  selectedCliAgent = null,
  canSendWithActiveEngine,
  onSelectChatEngine,
  attachedFiles = [],
  onAddAttachedFiles,
  onRemoveAttachedFile,
  builtinUnlocked,
  hasBuiltinChatCapability,
  messages,
  lastFailedTurn,
  chatPending,
  chatNotice,
  chatInput,
  attachedTaskbooks,
  availableTaskbooks,
  attachedRefIds,
  includeSelectedInChat,
  selectedObject,
  attachPopoverOpen,
  onOpenModelApiOnboarding,
  onChangeChatInput,
  onSendChat,
  onStopChat,
  onRetryChat,
  onToggleAttachPopover,
  onCloseAttachPopover,
  onToggleTaskbookAttachment,
  onChangeIncludeSelectedInChat,
}: CollaborationSidebarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [isDragOver, setIsDragOver] = useState(false)
  const dragDepthRef = useRef(0)

  const effectiveCanSend =
    canSendWithActiveEngine !== undefined ? canSendWithActiveEngine : builtinUnlocked

  const handleFilesSelected = (fileList: FileList | readonly File[] | null) => {
    if (!fileList || fileList.length === 0 || !onAddAttachedFiles) return
    const items: CliChatAttachment[] = []
    for (let i = 0; i < fileList.length; i += 1) {
      const file = fileList[i]
      if (!file) continue
      const filePath = (file as File & { readonly path?: string }).path
      items.push({
        name: file.name,
        ...(filePath ? { path: filePath } : {}),
        kind: classifyAttachmentKind(file.name),
      })
    }
    if (items.length > 0) {
      onAddAttachedFiles(items)
    }
  }

  const handleDragEnter = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    dragDepthRef.current += 1
    setIsDragOver(true)
  }

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    if (!isDragOver) {
      setIsDragOver(true)
    }
  }

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) {
      setIsDragOver(false)
    }
  }

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    dragDepthRef.current = 0
    setIsDragOver(false)
    handleFilesSelected(event.dataTransfer?.files ?? null)
  }

  return (
    <aside
      ref={sidebarRegionRef}
      tabIndex={-1}
      className="pa-panel pa-sidebar-column pa-focus-region"
      aria-label="主工作台侧栏"
      style={sidebarWidth ? { width: `${sidebarWidth}px` } : undefined}
      data-sidebar-width={sidebarWidth ? String(sidebarWidth) : undefined}
    >
      <div className="pa-sidebar-tabs" role="tablist" aria-label="侧栏功能切换">
        <button
          type="button"
          role="tab"
          data-testid="sidebar-tab-conversation"
          aria-selected={sidebarSection === 'conversation'}
          className={
            sidebarSection === 'conversation'
              ? 'pa-sidebar-tab pa-sidebar-tab-active'
              : 'pa-sidebar-tab'
          }
          onClick={() => onSelectSidebarSection('conversation')}
        >
          对话
        </button>
        <button
          type="button"
          role="tab"
          data-testid="sidebar-tab-review"
          aria-selected={sidebarSection === 'checks' || sidebarSection === 'requirements'}
          className={
            sidebarSection === 'checks' || sidebarSection === 'requirements'
              ? 'pa-sidebar-tab pa-sidebar-tab-active'
              : 'pa-sidebar-tab'
          }
          onClick={() => onSelectSidebarSection('checks')}
        >
          检查
          {checksSummaryCounts.total + requirements.length > 0 ? (
            <span
              className={`pa-tab-badge ${
                checksSummaryCounts.failed > 0
                  ? 'pa-tab-badge-fail'
                  : checksSummaryCounts.pending > 0 ||
                      requirements.some(
                        (r) => r.status === 'needsClarification' || r.status === 'conflict',
                      )
                    ? 'pa-tab-badge-warn'
                    : 'pa-tab-badge-pass'
              }`}
              aria-hidden="true"
            >
              {checksSummaryCounts.total + requirements.length}
            </span>
          ) : null}
        </button>
        <button
          type="button"
          role="tab"
          data-testid="sidebar-tab-history"
          aria-selected={sidebarSection === 'history'}
          className={
            sidebarSection === 'history'
              ? 'pa-sidebar-tab pa-sidebar-tab-active'
              : 'pa-sidebar-tab'
          }
          onClick={() => onSelectSidebarSection('history')}
        >
          历史
        </button>
        {feature3dAssemblyM1 ? (
          <button
            type="button"
            role="tab"
            data-testid="sidebar-tab-simulation"
            aria-selected={sidebarSection === 'simulation'}
            className={
              sidebarSection === 'simulation'
                ? 'pa-sidebar-tab pa-sidebar-tab-active'
                : 'pa-sidebar-tab'
            }
            onClick={() => onSelectSidebarSection('simulation')}
          >
            仿真
          </button>
        ) : null}
      </div>

      {feature3dAssemblyM1 && sidebarSection === 'conversation' && simulationResult ? (
        <SimulationWhatIfPanel
          result={simulationResult}
          computing={simulationComputing}
          reportExport={reportExport}
          activeFeatureId={activeAssemblyFeatureId}
          activeGdtId={activeGdtId}
          gdtControls={gdtControls}
          datums={datums}
          includeCompliant={physicsM4?.includeCompliant}
          onToggleIncludeCompliant={physicsM4?.onToggleIncludeCompliant}
          physicsSpec={physicsM4?.physicsSpec}
          onChangeContributorTolerance={(id, val) => onChangeContributorTolerance?.(id, val)}
          onUpdateGdtControl={onUpdateGdtControl}
          onHoverContributor={onHoverContributor}
          onClickContributor={onClickContributor}
          defaultExpanded={false}
        />
      ) : null}

      {sidebarSection !== 'conversation' ? (
        <div className="pa-sidebar-content">
          {feature3dAssemblyM1 && sidebarSection === 'simulation' ? (
            simulationResult ? (
              <SimulationWhatIfPanel
                result={simulationResult}
                computing={simulationComputing}
                reportExport={reportExport}
                activeFeatureId={activeAssemblyFeatureId}
                activeGdtId={activeGdtId}
                gdtControls={gdtControls}
                datums={datums}
                includeCompliant={physicsM4?.includeCompliant}
                onToggleIncludeCompliant={physicsM4?.onToggleIncludeCompliant}
                physicsSpec={physicsM4?.physicsSpec}
                onChangeContributorTolerance={(id, val) => onChangeContributorTolerance?.(id, val)}
                onUpdateGdtControl={onUpdateGdtControl}
                onHoverContributor={onHoverContributor}
                onClickContributor={onClickContributor}
                defaultExpanded={true}
              />
            ) : (
              <div className="pa-empty-guide" data-testid="simulation-empty-state">
                <p className="pa-muted">当前项目暂无公差仿真结果。请先导入 STEP 装配体并配置配合/测量后运行求解。</p>
              </div>
            )
          ) : null}

          {sidebarSection !== 'simulation' ? (
            <M2SidebarPanels
              section={sidebarSection}
              requirements={requirements}
              checks={checks}
              checksInProgress={checksInProgress}
              history={history}
              formalVersions={formalVersions}
              uncommittedDrafts={uncommittedDrafts}
              restoreStatus={restoreStatus}
              migrationReport={migrationReport}
              migrationLoading={migrationLoading}
              migrationNotice={migrationNotice}
              canUndoBlockedDraft={canUndoBlockedDraft}
              undoPending={undoPending}
              undoFeedback={undoFeedback}
              activeCheckId={activeCheckId}
              activeEvidence={activeEvidence}
              evidenceLoading={evidenceLoading}
              evidenceNotice={evidenceNotice}
              clarificationFeedback={clarificationFeedback}
              clarificationPendingId={clarificationPendingId}
              onSelectCheck={onSelectCheck}
              onSelectRequirement={onSelectRequirement}
              onSubmitClarification={onSubmitClarification}
              onUndoBlockedDraft={onUndoBlockedDraft}
              onLoadMigrationReport={onLoadMigrationReport}
              onOpenMigrationDrawer={onOpenMigrationDrawer}
            />
          ) : null}
        </div>
      ) : (
        /* Unified 对话 Page (CLI + Model API + inline passive external MCP activity timeline) */
        <section
          className={isDragOver ? 'pa-chat-shell pa-chat-drop-active' : 'pa-chat-shell'}
          aria-label="内置模式多轮对话侧栏"
          data-testid="unified-chat-pane"
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
            {isDragOver ? (
              <div className="pa-dropzone-banner" data-testid="chat-dropzone-highlight" role="status">
                松开以附加任务书（.pdf）、模型（.step/.stp）或图片
              </div>
            ) : null}

            {activeChatEngine === 'model-api' && !builtinUnlocked ? (
              <div className="pa-notice" role="alert">
                <p>
                  内置对话尚未解锁：需先在「使用模型 API」中完成配置并通过真实工具往返测试，或直接在下方切换至已安装的本地 CLI 引擎。
                </p>
                <button
                  type="button"
                  className="pa-btn pa-btn-primary pa-btn-sm"
                  onClick={onOpenModelApiOnboarding}
                >
                  前往配置模型 API
                </button>
              </div>
            ) : null}

            {activeChatEngine === 'model-api' && builtinUnlocked && !hasBuiltinChatCapability ? (
              <div className="pa-notice" role="alert">
                后端尚未接线/不可用（缺失方法：
                <span className="pa-mono">sendM1ChatMessage</span>）。
              </div>
            ) : null}

            {activeChatEngine !== 'model-api' && selectedCliAgent && !selectedCliAgent.installed ? (
              <div className="pa-notice" role="status" data-testid="cli-uninstalled-hint">
                <p>
                  <strong>{selectedCliAgent.label} 未安装</strong>：{selectedCliAgent.installHint}
                </p>
              </div>
            ) : null}

            {/* Unified Chat & Inline External Activity Stream */}
            <div className="pa-chat-scroll">
              {feature3dAssemblyM1 && aiMateDrafts.length > 0 ? (
                <AiMateDraftsCard
                  drafts={aiMateDrafts}
                  appliedCount={appliedMatesCount}
                  feedbackMessage={mateDraftsFeedback}
                  onToggleDraft={(id) => onToggleMateDraft?.(id)}
                  onApplySelected={() => onApplySelectedMateDrafts?.()}
                  onFocusFeature={onFocusAssemblyFeature}
                />
              ) : null}
              {feature3dAssemblyM1 && aiGdtDrafts.length > 0 ? (
                <AiGdtDraftsCard
                  drafts={aiGdtDrafts}
                  datums={datums}
                  appliedCount={appliedGdtCount}
                  feedbackMessage={gdtDraftsFeedback}
                  activeFeatureId={activeAssemblyFeatureId}
                  onToggleDraft={(id) => onToggleGdtDraft?.(id)}
                  onApplySelected={() => onApplySelectedGdtDrafts?.()}
                  onHoverDraft={onHoverGdtDraft}
                  onFocusDraft={onFocusGdtDraft}
                />
              ) : null}
              {feature3dAssemblyM1 && (physicsM4?.aiPhysicsDrafts?.length ?? 0) > 0 ? (
                <AiPhysicsDraftsCard
                  drafts={physicsM4!.aiPhysicsDrafts!}
                  appliedCount={physicsM4?.appliedPhysicsCount ?? 0}
                  feedbackMessage={physicsM4?.physicsDraftsFeedback ?? null}
                  activePartId={physicsM4?.activePartId ?? null}
                  onToggleDraft={(id) => physicsM4?.onTogglePhysicsDraft?.(id)}
                  onApplySelected={() => physicsM4?.onApplySelectedPhysicsDrafts?.()}
                  onHoverDraft={physicsM4?.onHoverPhysicsDraft}
                  onFocusDraft={physicsM4?.onFocusPhysicsDraft}
                />
              ) : null}

              {objectRefCopyFeedback ? (
                <p className="pa-muted" role="status">
                  {objectRefCopyFeedback}
                </p>
              ) : null}

              {activitiesNotice ? (
                <div className="pa-notice" role="status">
                  {activitiesNotice}
                </div>
              ) : null}

              {messages.length === 0 && activities.length === 0 ? (
                <div className="pa-empty-guide" aria-label="新手引导示例">
                  <p className="pa-muted">试试直接描述你的设计或修改需求，或拖入任务书 PDF：</p>
                  <div className="pa-starter-list">
                    {STARTER_PROMPTS.map((promptText) => (
                      <button
                        key={promptText}
                        type="button"
                        className="pa-starter-chip"
                        disabled={!effectiveCanSend}
                        onClick={() => {
                          onChangeChatInput(promptText)
                          chatInputRef.current?.focus()
                        }}
                      >
                        {promptText}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {messages.length > 0 ? (
                <ul className="pa-chat-list" aria-label="内置对话记录">
                  {messages.map((msg) => (
                    <li
                      key={msg.id}
                      className={`pa-chat-bubble ${msg.role === 'user' ? 'pa-chat-user' : 'pa-chat-assistant'}`}
                    >
                      <div className="pa-header">
                        <strong>
                          {msg.role === 'user'
                            ? '设计师'
                            : formatEngineDisplayName(msg.engineId, cliAgents)}
                        </strong>
                        <div className="pa-row">
                          {msg.streaming ? (
                            <span className="pa-pill pa-tone-action pa-mono">◌ 生成中…</span>
                          ) : null}
                          {msg.draftRevision ? (
                            <span className="pa-pill pa-tone-action pa-mono">
                              草稿 {msg.draftRevision}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      {msg.content ? <p>{msg.content}</p> : null}
                      {msg.fileAttachments && msg.fileAttachments.length > 0 ? (
                        <div className="pa-row">
                          {msg.fileAttachments.map((att) => (
                            <span
                              key={att.path || att.name}
                              className="pa-pill pa-tone-muted pa-mono"
                            >
                              {formatAttachmentChipLabel(att)}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      {msg.attachments && msg.attachments.length > 0 ? (
                        <div className="pa-row">
                          {msg.attachments.map((att) => (
                            <span key={att.refId} className="pa-pill pa-tone-muted pa-mono">
                              引用：{att.documentName} · P{att.page}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      {msg.selectedObject ? (
                        <span className="pa-pill pa-tone-action">
                          对象：{msg.selectedObject.breadcrumb}
                        </span>
                      ) : null}
                      {msg.cliToolSteps && msg.cliToolSteps.length > 0 ? (
                        <div className="pa-tool-steps" data-testid={`cli-tool-steps-${msg.id}`}>
                          {msg.cliToolSteps.map((step) => {
                            const statusGlyph =
                              step.toolStatus === 'error'
                                ? '✕'
                                : step.toolStatus === 'running'
                                  ? '◌'
                                  : '✓'
                            return (
                              <details
                                key={step.id}
                                className="pa-tool-step"
                                data-testid={`cli-tool-step-${step.id}`}
                              >
                                <summary className="pa-mono">
                                  <span className="pa-t-dot" aria-hidden="true" />
                                  <span aria-hidden="true">▸</span>
                                  <span>{step.toolName}</span>
                                  <span
                                    className={
                                      step.toolStatus === 'error' ? 'pa-d-del' : 'pa-d-add'
                                    }
                                    style={{ marginLeft: 'auto' }}
                                    aria-hidden="true"
                                  >
                                    {statusGlyph}
                                  </span>
                                </summary>
                                <div className="pa-tool-detail pa-mono">
                                  {step.toolSummary ?? `状态：${step.toolStatus}`}
                                </div>
                              </details>
                            )
                          })}
                        </div>
                      ) : null}
                      {msg.toolCalls && msg.toolCalls.length > 0 ? (
                        <div className="pa-tool-steps" data-testid={`tool-steps-${msg.id}`}>
                          {msg.toolCalls.map((tc, index) => {
                            const display = formatChatToolCallItem(tc)
                            const statusText =
                              typeof tc === 'string'
                                ? '✓'
                                : tc.status === 'failed'
                                  ? '✕'
                                  : '✓'
                            return (
                              <details
                                key={`${msg.id}-tool-${index}`}
                                className="pa-tool-step"
                                data-testid={`tool-step-${msg.id}-${index}`}
                              >
                                <summary className="pa-mono">
                                  <span className="pa-t-dot" aria-hidden="true" />
                                  <span aria-hidden="true">▸</span>
                                  <span>{display.label}</span>
                                  <span
                                    className="pa-d-add"
                                    style={{ marginLeft: 'auto' }}
                                    aria-hidden="true"
                                  >
                                    {statusText}
                                  </span>
                                </summary>
                                <div className="pa-tool-detail pa-mono">
                                  {typeof tc === 'string'
                                    ? '已完成调用'
                                    : 'summary' in tc && tc.summary && tc.summary !== display.label
                                      ? tc.summary
                                      : `状态：${tc.status ?? 'ok'}`}
                                </div>
                              </details>
                            )
                          })}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}

              {/* Inline Passive External MCP Activity Events (quiet collapsible items) */}
              {activities.length > 0 ? (
                <section
                  className="pa-ext-inline-block"
                  aria-label="外部 Agent 任务活动流"
                  data-testid="inline-external-activities"
                >
                  <div className="pa-header">
                    <span className="pa-card-label">外部 MCP 活动（{activities.length}）</span>
                    <button
                      type="button"
                      className="pa-btn pa-btn-ghost pa-btn-sm"
                      aria-label="刷新外部活动"
                      onClick={onRefreshExternalActivities}
                    >
                      ↻ 刷新
                    </button>
                  </div>
                  <div className="pa-tool-steps">
                    {activities.map((item) => {
                      const badge = formatActivityStatusLabel(item.status)
                      return (
                        <details
                          key={item.taskId}
                          className="pa-tool-step pa-ext-activity-step"
                          open={Boolean(item.question)}
                        >
                          <summary className="pa-mono">
                            <span className="pa-t-dot" aria-hidden="true" />
                            <span aria-hidden="true">▸</span>
                            <span className="pa-ext-activity-title">{item.title}</span>
                            <span
                              className={`pa-pill ${badge.tone}`}
                              style={{ marginLeft: 'auto' }}
                            >
                              {badge.label}
                            </span>
                          </summary>
                          <div className="pa-tool-detail pa-mono">
                            {item.lastStep ? <p className="pa-muted">{item.lastStep}</p> : null}
                            {item.draftRevision ? (
                              <div className="pa-d-add">+ 关联草稿：{item.draftRevision}</div>
                            ) : null}
                            {item.question ? (
                              <div className="pa-notice" aria-label="待回答问题">
                                <span className="pa-pill pa-tone-pending">
                                  {formatQuestionReason(item.question.reason)}
                                </span>{' '}
                                <span>{item.question.prompt}</span>
                                {item.question.sourceExcerpt ? (
                                  <p className="pa-muted">依据：{item.question.sourceExcerpt}</p>
                                ) : null}
                              </div>
                            ) : null}
                            <div className="pa-ext-activity-actions">
                              <button
                                type="button"
                                className="pa-btn pa-btn-sm"
                                onClick={() =>
                                  onSetPreviewMessage(
                                    `正在预览外部任务 ${item.taskId} 的产物（草稿 ${item.draftRevision ?? draftRevision ?? '无'}）${item.previewSummary ? `：${item.previewSummary}` : ''}。`,
                                  )
                                }
                              >
                                预览结果
                              </button>
                              <button
                                type="button"
                                className="pa-btn pa-btn-ghost pa-btn-sm"
                                onClick={() =>
                                  onSetPreviewMessage(
                                    `已打开任务 ${item.taskId} 的复核确认视图（草稿 ${item.draftRevision ?? draftRevision ?? '无'}，正式保存需服务端复核确认）。`,
                                  )
                                }
                              >
                                复核与确认
                              </button>
                            </div>
                          </div>
                        </details>
                      )
                    })}
                  </div>
                </section>
              ) : null}

              {lastFailedTurn && !chatPending ? (
                <div className="pa-retry-row">
                  <button
                    ref={retryChatButtonRef}
                    type="button"
                    className="pa-btn pa-btn-sm"
                    onClick={onRetryChat}
                  >
                    重试
                  </button>
                </div>
              ) : null}

              {chatNotice ? (
                <div className="pa-notice" role="status">
                  {chatNotice}
                </div>
              ) : null}
            </div>

            {/* Quiet Claude Code Single-Box Composer: attachment chips + › input + engine switcher & + 添加任务书 */}
            <div className="pa-composer">
              {attachedFiles.length > 0 ||
              attachedTaskbooks.length > 0 ||
              (includeSelectedInChat && selectedObject) ? (
                <div className="pa-composer-tags">
                  {includeSelectedInChat && selectedObject ? (
                    <span className="pa-composer-tag pa-composer-tag-obj">
                      {selectedObject.breadcrumb}
                    </span>
                  ) : null}
                  {attachedFiles.map((att) => (
                    <span
                      key={att.path || att.name}
                      className="pa-composer-tag pa-composer-tag-file pa-mono"
                      data-testid="file-attachment-chip"
                    >
                      {formatAttachmentChipLabel(att)}
                      <button
                        type="button"
                        className="pa-tag-remove"
                        aria-label={`移除附件 ${att.name}`}
                        onClick={() => onRemoveAttachedFile?.(att.path || att.name)}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  {attachedTaskbooks.map((tb) => (
                    <span key={tb.refId} className="pa-composer-tag pa-mono">
                      {tb.documentName} · P{tb.page}
                      <button
                        type="button"
                        className="pa-tag-remove"
                        aria-label={`移除引用 ${tb.documentName} P${tb.page}`}
                        onClick={() => onToggleTaskbookAttachment(tb.refId)}
                      >
                        ✕
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="pa-composer-box">
                <span className="pa-composer-caret" aria-hidden="true">
                  ›
                </span>
                <textarea
                  ref={chatInputRef}
                  rows={1}
                  aria-label="内置对话输入框"
                  className="pa-composer-input"
                  placeholder="描述公差、配合或修改需求，或拖入任务书 PDF…"
                  value={chatInput}
                  disabled={!effectiveCanSend || chatPending}
                  onChange={(event) => onChangeChatInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault()
                      if (effectiveCanSend && !chatPending && chatInput.trim().length > 0) {
                        onSendChat()
                      }
                    }
                  }}
                />
                {chatPending ? (
                  <button type="button" className="pa-send-btn pa-stop-btn" onClick={onStopChat}>
                    停止
                  </button>
                ) : (
                  <button
                    type="button"
                    className="pa-send-btn"
                    aria-label="发送"
                    title="发送 (Enter)"
                    disabled={!effectiveCanSend || chatInput.trim().length === 0}
                    onClick={onSendChat}
                  >
                    ↵
                  </button>
                )}
              </div>

              <div className="pa-composer-toolbar">
                <select
                  data-testid="chat-engine-select"
                  aria-label="切换对话引擎"
                  className="pa-engine-select pa-mono"
                  value={activeChatEngine}
                  disabled={chatPending}
                  onChange={(event) =>
                    onSelectChatEngine?.(event.target.value as ChatEngineId)
                  }
                >
                  {cliAgents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.installed ? `● ${agent.label}` : `○ ${agent.label} (未安装)`}
                    </option>
                  ))}
                  <option value="model-api">模型 API</option>
                </select>

                <div className="pa-composer-toolbar-actions">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".pdf,.step,.stp,.png,.jpg,.jpeg"
                    data-testid="chat-file-input"
                    aria-label="选择任务书或模型附件"
                    style={{ display: 'none' }}
                    onChange={(event) => {
                      handleFilesSelected(event.target.files)
                      event.target.value = ''
                    }}
                  />
                  <button
                    type="button"
                    data-testid="add-taskbook-btn"
                    className="pa-composer-attach-btn"
                    aria-label="添加任务书"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    + 添加任务书
                  </button>

                  <div className="pa-popover-anchor">
                    <button
                      type="button"
                      data-testid="attach-ref-btn"
                      className="pa-composer-attach-btn"
                      aria-label="附加任务书引用"
                      aria-expanded={attachPopoverOpen}
                      onClick={onToggleAttachPopover}
                    >
                      + 引用{attachedTaskbooks.length > 0 ? `(${attachedTaskbooks.length})` : ''}
                    </button>

                    {attachPopoverOpen ? (
                      <div
                        className="pa-popover pa-attach-popover"
                        role="dialog"
                        aria-label="对话上下文附加"
                      >
                        <div className="pa-header">
                          <span className="pa-card-label">
                            附加任务书引用（{attachedTaskbooks.length}/{MAX_M1_CHAT_ATTACHMENTS}）
                          </span>
                          <button
                            type="button"
                            className="pa-icon-btn"
                            aria-label="关闭引用选择"
                            onClick={onCloseAttachPopover}
                          >
                            ✕
                          </button>
                        </div>
                        {availableTaskbooks.length === 0 ? (
                          <p className="pa-muted">当前项目上下文暂无可附加的真实任务书引用。</p>
                        ) : (
                          <div className="pa-list">
                            {availableTaskbooks.map((tb) => {
                              const active = attachedRefIds.includes(tb.refId)
                              return (
                                <button
                                  key={tb.refId}
                                  type="button"
                                  className={
                                    active
                                      ? 'pa-btn pa-btn-active pa-btn-sm'
                                      : 'pa-btn pa-btn-sm'
                                  }
                                  aria-pressed={active}
                                  onClick={() => onToggleTaskbookAttachment(tb.refId)}
                                >
                                  {active ? '✓ ' : '+ '}
                                  {tb.documentName} · P{tb.page}
                                </button>
                              )
                            })}
                          </div>
                        )}
                        <label className="pa-toggle">
                          <input
                            type="checkbox"
                            checked={includeSelectedInChat}
                            onChange={(event) =>
                              onChangeIncludeSelectedInChat(event.target.checked)
                            }
                          />
                          带入当前选中对象上下文
                        </label>
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          </section>
      )}
    </aside>
  )
}
