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
import { M2SidebarPanels, type M2SidebarPanelsProps } from '../M2SidebarPanels'
import { classifyAttachmentKind } from '../hooks/useChatComposer'
import { AiGdtDraftsCard } from './AiGdtDraftsCard'
import { AiMateDraftsCard } from './AiMateDraftsCard'
import { AiPhysicsDraftsCard } from './AiPhysicsDraftsCard'
import type { ReportExportMenuProps } from './ReportExportMenu'
import { SimulationWhatIfPanel } from './SimulationWhatIfPanel'
import { ChatComposerBox, type ChatComposerBoxProps } from './sidebar/ChatComposerBox'
import { ChatMessageList, type ChatMessageListProps } from './sidebar/ChatMessageList'

export interface CollaborationSidebarProps
  extends
    Required<Omit<M2SidebarPanelsProps, 'section'>>,
    Omit<ChatMessageListProps, 'cliAgents' | 'effectiveCanSend'>,
    Omit<
      ChatComposerBoxProps,
      'cliAgents' | 'activeChatEngine' | 'effectiveCanSend' | 'attachedFiles' | 'onFilesSelected'
    > {
  readonly sidebarWidth?: number
  readonly sidebarRegionRef: RefObject<HTMLElement | null>
  readonly sidebarSection: WorkbenchSidebarSection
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

  // Unified chat + CLI engine switcher props
  readonly cliAgents?: readonly CliAgentInfo[]
  readonly activeChatEngine?: ChatEngineId
  readonly selectedCliAgent?: CliAgentInfo | null
  readonly canSendWithActiveEngine?: boolean
  readonly attachedFiles?: readonly CliChatAttachment[]
  readonly onAddAttachedFiles?: (files: readonly CliChatAttachment[]) => void
  readonly builtinUnlocked?: boolean
  readonly hasBuiltinChatCapability?: boolean
  readonly onOpenModelApiOnboarding?: () => void
}

/**
 * Right collaboration sidebar with unified tabs (`对话` / `检查` / `历史`, plus `仿真` when 3D enabled),
 * inline external MCP activity timeline, local CLI engine switcher, and drag-and-drop taskbook composer.
 */
export function CollaborationSidebar(props: CollaborationSidebarProps) {
  const {
    sidebarWidth,
    sidebarRegionRef,
    sidebarSection,
    onSelectSidebarSection,
    checksSummaryCounts,
    feature3dAssemblyM1 = false,
    aiMateDrafts = [],
    appliedMatesCount = 0,
    mateDraftsFeedback = null,
    simulationResult,
    simulationComputing = false,
    activeAssemblyFeatureId = null,
    activeGdtId = null,
    datums = [],
    gdtControls = [],
    aiGdtDrafts = [],
    appliedGdtCount = 0,
    gdtDraftsFeedback = null,
    physicsM4,
    requirements,
    cliAgents = [],
    activeChatEngine = 'claude-code',
    selectedCliAgent = null,
    canSendWithActiveEngine,
    attachedFiles = [],
    onAddAttachedFiles,
  } = props

  const [isDragOver, setIsDragOver] = useState(false)
  const dragDepthRef = useRef(0)

  const effectiveCanSend =
    canSendWithActiveEngine !== undefined
      ? canSendWithActiveEngine
      : Boolean(selectedCliAgent?.installed)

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
    if (!isDragOver) setIsDragOver(true)
  }

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setIsDragOver(false)
  }

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    dragDepthRef.current = 0
    setIsDragOver(false)
    handleFilesSelected(event.dataTransfer?.files ?? null)
  }

  const renderSimulationPanel = (defaultExpanded: boolean, fullHeightInspector = false) =>
    simulationResult ? (
      <SimulationWhatIfPanel
        result={simulationResult}
        computing={simulationComputing}
        reportExport={props.reportExport}
        activeFeatureId={activeAssemblyFeatureId}
        activeGdtId={activeGdtId}
        gdtControls={gdtControls}
        datums={datums}
        includeCompliant={physicsM4?.includeCompliant}
        onToggleIncludeCompliant={physicsM4?.onToggleIncludeCompliant}
        physicsSpec={physicsM4?.physicsSpec}
        onChangeContributorTolerance={(id, val) => props.onChangeContributorTolerance?.(id, val)}
        onUpdateGdtControl={props.onUpdateGdtControl}
        onHoverContributor={props.onHoverContributor}
        onClickContributor={props.onClickContributor}
        defaultExpanded={defaultExpanded}
        fullHeightInspector={fullHeightInspector}
      />
    ) : null

  const reviewBadgeTone =
    checksSummaryCounts.failed > 0
      ? 'pa-tab-badge-fail'
      : checksSummaryCounts.pending > 0 ||
          requirements.some((r) => r.status === 'needsClarification' || r.status === 'conflict')
        ? 'pa-tab-badge-warn'
        : 'pa-tab-badge-pass'

  const reviewSelected = sidebarSection === 'checks' || sidebarSection === 'requirements'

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
            sidebarSection === 'conversation' ? 'pa-sidebar-tab pa-sidebar-tab-active' : 'pa-sidebar-tab'
          }
          onClick={() => onSelectSidebarSection('conversation')}
        >
          对话
        </button>
        <button
          type="button"
          role="tab"
          data-testid="sidebar-tab-review"
          aria-selected={reviewSelected}
          className={reviewSelected ? 'pa-sidebar-tab pa-sidebar-tab-active' : 'pa-sidebar-tab'}
          onClick={() => onSelectSidebarSection('checks')}
        >
          检查
          {checksSummaryCounts.total + requirements.length > 0 ? (
            <span className={`pa-tab-badge ${reviewBadgeTone}`} aria-hidden="true">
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
            sidebarSection === 'history' ? 'pa-sidebar-tab pa-sidebar-tab-active' : 'pa-sidebar-tab'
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
              sidebarSection === 'simulation' ? 'pa-sidebar-tab pa-sidebar-tab-active' : 'pa-sidebar-tab'
            }
            onClick={() => onSelectSidebarSection('simulation')}
          >
            仿真
          </button>
        ) : null}
      </div>

      {feature3dAssemblyM1 && sidebarSection === 'conversation' ? renderSimulationPanel(false) : null}

      {sidebarSection !== 'conversation' ? (
        <div key={sidebarSection} className="pa-sidebar-content pa-sidebar-panel-enter">
          {feature3dAssemblyM1 && sidebarSection === 'simulation' ? (
            simulationResult ? (
              renderSimulationPanel(true, true)
            ) : (
              <div className="pa-empty-guide" data-testid="simulation-empty-state">
                <p className="pa-muted">当前项目暂无公差仿真结果。请先导入 STEP 装配体并配置配合/测量后运行求解。</p>
              </div>
            )
          ) : null}

          {sidebarSection !== 'simulation' ? (
            <M2SidebarPanels {...props} section={sidebarSection} />
          ) : null}
        </div>
      ) : (
        <section
          className={
            isDragOver
              ? 'pa-chat-shell pa-chat-drop-active pa-sidebar-panel-enter'
              : 'pa-chat-shell pa-sidebar-panel-enter'
          }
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

          {selectedCliAgent && !selectedCliAgent.installed ? (
            <div className="pa-notice" role="status" data-testid="cli-uninstalled-hint">
              <p>
                <strong>{selectedCliAgent.label} 未安装</strong>：{selectedCliAgent.installHint}
              </p>
            </div>
          ) : null}

          <div className="pa-chat-scroll">
            {feature3dAssemblyM1 && aiMateDrafts.length > 0 ? (
              <AiMateDraftsCard
                drafts={aiMateDrafts}
                appliedCount={appliedMatesCount}
                feedbackMessage={mateDraftsFeedback}
                onToggleDraft={(id) => props.onToggleMateDraft?.(id)}
                onApplySelected={() => props.onApplySelectedMateDrafts?.()}
                onFocusFeature={props.onFocusAssemblyFeature}
              />
            ) : null}
            {feature3dAssemblyM1 && aiGdtDrafts.length > 0 ? (
              <AiGdtDraftsCard
                drafts={aiGdtDrafts}
                datums={datums}
                appliedCount={appliedGdtCount}
                feedbackMessage={gdtDraftsFeedback}
                activeFeatureId={activeAssemblyFeatureId}
                onToggleDraft={(id) => props.onToggleGdtDraft?.(id)}
                onApplySelected={() => props.onApplySelectedGdtDrafts?.()}
                onHoverDraft={props.onHoverGdtDraft}
                onFocusDraft={props.onFocusGdtDraft}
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

            <ChatMessageList
              {...props}
              cliAgents={cliAgents}
              effectiveCanSend={effectiveCanSend}
            />
          </div>

          <ChatComposerBox
            {...props}
            cliAgents={cliAgents}
            activeChatEngine={activeChatEngine}
            effectiveCanSend={effectiveCanSend}
            attachedFiles={attachedFiles}
            onFilesSelected={handleFilesSelected}
          />
        </section>
      )}
    </aside>
  )
}
