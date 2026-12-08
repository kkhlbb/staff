import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChatEngineId, CliAgentInfo } from '../../../transport/types'
import type {
  M1ClientConnectionState,
  M1ConnectionSource,
  M1ProjectAuthorizationState,
} from '../m1WorkbenchBridge'
import {
  formatRevisionDisplay,
  type M2HistoryEntry,
  type M2ViewMode,
} from '../m2WorkbenchBridge'
import type { M3FormalVersionItem, M3UncommittedDraftItem } from '../m3WorkbenchBridge'
import type { M2ArtifactStatusMeta } from '../M2CenterCanvas'
import {
  readWindowChromeInfo,
  resolveDesktopShellChrome,
  type WorkbenchTheme,
} from '../workbenchTheme'
import {
  formatClientConnectionLabel,
  formatSourceLabel,
  getClientConnectionTone,
  type WorkbenchLocalProject,
} from '../workbenchHelpers'
import { ExportHistoryModal } from './ExportHistoryModal'
import type { ReportExportMenuProps } from './ReportExportMenu'

export interface StartupTopBarProps {
  readonly theme: WorkbenchTheme
  readonly onToggleTheme: () => void
}

/**
 * Minimal 40px startup drag header rendered while OnboardingWizard is active:
 * preserves macOS/Windows safe-area insets, brand mark, and theme toggle without
 * leaking fake project names, revisions, connection badges, or export/save controls.
 */
export function StartupTopBar({ theme, onToggleTheme }: StartupTopBarProps) {
  const windowChrome = useMemo(() => readWindowChromeInfo(), [])
  const leftInsetPx =
    windowChrome?.hasCustomTitlebar && windowChrome.leftInsetPx > 0 ? windowChrome.leftInsetPx : 0
  const rightInsetPx =
    windowChrome?.hasCustomTitlebar && windowChrome.rightInsetPx > 0
      ? windowChrome.rightInsetPx
      : 0

  return (
    <header
      className="pa-workbench-topbar pa-startup-topbar"
      aria-label="启动顶栏"
      data-testid="startup-topbar"
      data-platform={windowChrome?.platform ?? 'web'}
      data-tauri-drag-region=""
    >
      <div
        className="pa-topbar-left"
        style={leftInsetPx > 0 ? { paddingLeft: `${leftInsetPx}px` } : undefined}
        data-left-inset-px={String(leftInsetPx)}
      >
        {leftInsetPx > 0 ? (
          <span
            className="pa-titlebar-inset-marker"
            data-testid="titlebar-left-inset"
            aria-hidden="true"
          />
        ) : null}

        <span className="pa-app-mark" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
            <rect
              x="2"
              y="2"
              width="12"
              height="12"
              rx="2"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <line x1="5" y1="8" x2="11" y2="8" stroke="currentColor" strokeWidth="1.5" />
            <circle cx="5.5" cy="8" r="1.2" fill="currentColor" />
            <circle cx="10.5" cy="8" r="1.2" fill="currentColor" />
          </svg>
        </span>
        <span className="pa-startup-brand">寸链</span>
      </div>

      <div className="pa-topbar-center" />

      <div className="pa-topbar-right">
        <div className={rightInsetPx > 0 ? 'pa-tb-tools pa-tb-tools-divided' : 'pa-tb-tools'}>
          <button
            type="button"
            data-testid="theme-toggle-btn"
            className="pa-tb-icon-btn"
            aria-label="切换浅色/深色主题"
            aria-pressed={theme === 'dark'}
            title="切换深浅色"
            onClick={onToggleTheme}
          >
            {theme === 'dark' ? '◐ 浅色' : '◑ 深色'}
          </button>
        </div>

        {rightInsetPx > 0 ? (
          <div
            className="pa-titlebar-right-inset"
            data-testid="titlebar-right-inset"
            style={{ width: `${rightInsetPx}px` }}
            aria-hidden="true"
          />
        ) : null}
      </div>
    </header>
  )
}

export interface WorkbenchTopBarProps {
  readonly projectId: string
  readonly projectName: string
  readonly baseRevision: string | null
  readonly draftRevision: string | null
  readonly workflowStep: 1 | 2 | 3
  readonly showOnboarding: boolean
  readonly effectiveViewMode: M2ViewMode
  readonly isNarrow: boolean
  readonly modelStatusMeta: M2ArtifactStatusMeta
  readonly drawingStatusMeta: M2ArtifactStatusMeta
  readonly onChangeViewMode: (mode: M2ViewMode) => void

  // Connection popover
  readonly connectionState: M1ClientConnectionState
  readonly connectionSource: M1ConnectionSource
  readonly clientName: string | null
  readonly apiModel: string
  readonly skippedConnection: boolean
  readonly compactConnectionLabel: string
  readonly authorizationState: M1ProjectAuthorizationState
  readonly connectionPopoverOpen: boolean
  readonly onToggleConnectionPopover: () => void
  readonly onCloseConnectionPopover: () => void
  readonly onToggleOnboardingFromPopover: () => void
  readonly cliAgents?: readonly CliAgentInfo[]
  readonly activeChatEngine?: ChatEngineId
  readonly onQuickSelectChatEngine?: (engineId: ChatEngineId) => void

  // Completion CTA
  readonly hasSaveableResult: boolean
  readonly showCompletionView: boolean
  readonly onToggleCompletionView: () => void

  // Integrated Project Menu
  readonly moreMenuOpen: boolean
  readonly theme: WorkbenchTheme
  readonly hasMigrationReport: boolean
  readonly localProjects?: readonly WorkbenchLocalProject[]
  readonly onToggleMoreMenu: () => void
  readonly onCloseMoreMenu: () => void
  readonly onToggleTheme: () => void
  readonly onOpenLocalProjectSelector: () => void
  readonly onOpenProjectFile?: () => void
  readonly onOpenLocalProject?: (item: WorkbenchLocalProject) => void
  readonly onImportStep?: () => void
  readonly onCreateNewBlock?: () => void
  readonly onOpenMigrationReport: () => void
  readonly reportExport?: Omit<ReportExportMenuProps, 'variant'>
  readonly formalVersions?: readonly M3FormalVersionItem[]
  readonly uncommittedDrafts?: readonly M3UncommittedDraftItem[]
  readonly history?: readonly M2HistoryEntry[]
}

/**
 * 40px integrated quiet topbar (Claude Code aesthetic):
 * - `-webkit-app-region: drag` across the bar, `no-drag` on all interactive controls
 * - Automatically reserves platform safe-area insets from `window.cunlianDesktop?.windowChrome`
 *   (macOS left traffic lights / Windows right 138px titleBarOverlay with 1px divider)
 * - Left: quiet geometric brand mark + integrated `项目名 ▾` dropdown menu + monospace revision tag
 * - Center: minimal underline view tabs (`模型` / `工程图`) with terracotta active underline
 * - Right: uniform quiet 26px controls (connection dot trigger, `浅色/深色`, `导出`)
 *   and sole terracotta `--accent` `保存` CTA
 */
export function WorkbenchTopBar({
  projectId,
  projectName,
  baseRevision,
  draftRevision,
  showOnboarding,
  effectiveViewMode,
  isNarrow,
  modelStatusMeta,
  drawingStatusMeta,
  onChangeViewMode,
  connectionState,
  connectionSource,
  clientName,
  apiModel,
  skippedConnection,
  compactConnectionLabel,
  connectionPopoverOpen,
  onToggleConnectionPopover,
  onCloseConnectionPopover,
  onToggleOnboardingFromPopover,
  cliAgents = [],
  activeChatEngine,
  onQuickSelectChatEngine,
  hasSaveableResult,
  showCompletionView,
  onToggleCompletionView,
  moreMenuOpen,
  theme,
  hasMigrationReport,
  localProjects = [],
  onToggleMoreMenu,
  onCloseMoreMenu,
  onToggleTheme,
  onOpenLocalProjectSelector,
  onOpenProjectFile,
  onOpenLocalProject,
  onImportStep,
  onCreateNewBlock,
  onOpenMigrationReport,
  reportExport,
  formalVersions,
  uncommittedDrafts,
  history,
}: WorkbenchTopBarProps) {
  const connPopoverAnchorRef = useRef<HTMLDivElement | null>(null)
  const projMenuAnchorRef = useRef<HTMLDivElement | null>(null)
  const [exportModalOpen, setExportModalOpen] = useState(false)

  const windowChrome = useMemo(
    () => resolveDesktopShellChrome().windowChrome ?? readWindowChromeInfo(),
    [],
  )
  const isMacPlatform = useMemo(() => {
    if (windowChrome?.platform) {
      return windowChrome.platform === 'darwin'
    }
    if (typeof navigator === 'undefined') return false
    if (/jsdom/i.test(navigator.userAgent ?? '')) return false
    return /mac|darwin/i.test(`${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`)
  }, [windowChrome])
  const formatModShortcut = (key: string): string => (isMacPlatform ? `⌘${key}` : `Ctrl+${key}`)
  const leftInsetPx =
    windowChrome?.hasCustomTitlebar && windowChrome.leftInsetPx > 0 ? windowChrome.leftInsetPx : 0
  const rightInsetPx =
    windowChrome?.hasCustomTitlebar && windowChrome.rightInsetPx > 0
      ? windowChrome.rightInsetPx
      : 0

  useEffect(() => {
    if (!connectionPopoverOpen && !moreMenuOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (connectionPopoverOpen) onCloseConnectionPopover()
        if (moreMenuOpen) onCloseMoreMenu()
      }
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (!(event.target instanceof Node)) return
      if (connectionPopoverOpen && connPopoverAnchorRef.current && !connPopoverAnchorRef.current.contains(event.target)) {
        onCloseConnectionPopover()
      }
      if (moreMenuOpen && projMenuAnchorRef.current && !projMenuAnchorRef.current.contains(event.target)) {
        onCloseMoreMenu()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('mousedown', handlePointerDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('mousedown', handlePointerDown)
    }
  }, [
    connectionPopoverOpen,
    moreMenuOpen,
    onCloseConnectionPopover,
    onCloseMoreMenu,
  ])

  const formatTopBarRevisionTag = (rev: string): string => {
    const trimmed = rev.trim()
    if (/^[0-9a-f]{16,}$/i.test(trimmed)) {
      return trimmed.slice(0, 8)
    }
    if (/^(v\d+|draft[-_\s]?\S+)/i.test(trimmed) && trimmed.length <= 24) {
      return trimmed
    }
    const display = formatRevisionDisplay(trimmed)
    return display.length > 24 ? `${display.slice(0, 16)}…` : display
  }

  const revisionSummary = draftRevision
    ? `草稿 ${formatTopBarRevisionTag(draftRevision)}`
    : baseRevision
      ? `已提交 ${formatTopBarRevisionTag(baseRevision)}`
      : '未提交'

  return (
    <header
      className="pa-workbench-topbar"
      aria-label="顶部连接状态栏"
      data-testid="workbench-topbar"
      data-platform={windowChrome?.platform ?? 'web'}
      data-tauri-drag-region=""
    >
      <div
        className="pa-topbar-left"
        style={leftInsetPx > 0 ? { paddingLeft: `${leftInsetPx}px` } : undefined}
        data-left-inset-px={String(leftInsetPx)}
      >
        {leftInsetPx > 0 ? (
          <span
            className="pa-titlebar-inset-marker"
            data-testid="titlebar-left-inset"
            aria-hidden="true"
          />
        ) : null}

        <span className="pa-app-mark" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
            <rect
              x="2"
              y="2"
              width="12"
              height="12"
              rx="2"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <line x1="5" y1="8" x2="11" y2="8" stroke="currentColor" strokeWidth="1.5" />
            <circle cx="5.5" cy="8" r="1.2" fill="currentColor" />
            <circle cx="10.5" cy="8" r="1.2" fill="currentColor" />
          </svg>
        </span>

        {/* Integrated Project & File Menu (replaces classic menu bar) */}
        <div className="pa-popover-anchor" ref={projMenuAnchorRef}>
          <button
            type="button"
            data-testid="more-menu-btn"
            className="pa-proj-trigger"
            aria-label={`项目菜单：${projectName}`}
            aria-haspopup="menu"
            aria-expanded={moreMenuOpen}
            onClick={() => {
              setExportModalOpen(false)
              onToggleMoreMenu()
            }}
          >
            <h1 className="pa-project-title">{projectName}</h1>
            <span className="pa-proj-caret" aria-hidden="true">
              ▾
            </span>
          </button>

          {moreMenuOpen ? (
            <div
              className="pa-proj-menu"
              role="menu"
              aria-label="项目与工作台菜单"
              data-testid="project-dropdown-menu"
            >
              <div className="pa-pm-label">项目与文件</div>
              <button
                type="button"
                role="menuitem"
                data-testid="menu-import-step"
                className="pa-pm-item"
                onClick={() => {
                  onCloseMoreMenu()
                  if (onImportStep) onImportStep()
                  else onOpenLocalProjectSelector()
                }}
              >
                <span>导入 STEP 装配…</span>
                <span className="pa-pm-k">{formatModShortcut('I')}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="menu-new-block"
                className="pa-pm-item"
                onClick={() => {
                  onCloseMoreMenu()
                  if (onCreateNewBlock) onCreateNewBlock()
                  else onOpenLocalProjectSelector()
                }}
              >
                <span>新建 .cunlian 项目</span>
                <span className="pa-pm-k">{formatModShortcut('N')}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="menu-open-project"
                className="pa-pm-item"
                onClick={() => {
                  onCloseMoreMenu()
                  if (onOpenProjectFile) onOpenProjectFile()
                  else onOpenLocalProjectSelector()
                }}
              >
                <span>打开 .cunlian 项目…</span>
                <span className="pa-pm-k">{formatModShortcut('O')}</span>
              </button>

              {localProjects.length > 0 ? (
                <>
                  <div className="pa-pm-sep" role="separator" />
                  <div className="pa-pm-label">内置示例模板</div>
                  {localProjects.map((tpl) => (
                    <button
                      key={tpl.projectId}
                      type="button"
                      role="menuitem"
                      data-testid={`menu-template-${tpl.projectId}`}
                      className="pa-pm-item"
                      onClick={() => {
                        onCloseMoreMenu()
                        if (onOpenLocalProject) onOpenLocalProject(tpl)
                        else onOpenLocalProjectSelector()
                      }}
                    >
                      <span>
                        {tpl.projectName}
                        {tpl.projectId === projectId ? '（当前）' : ''}
                      </span>
                    </button>
                  ))}
                </>
              ) : null}

              <div className="pa-pm-sep" role="separator" />
              <div className="pa-pm-label">连接与工具</div>
              <button
                type="button"
                role="menuitem"
                data-testid="menu-ai-config"
                className="pa-pm-item"
                onClick={() => {
                  onCloseMoreMenu()
                  onToggleOnboardingFromPopover()
                }}
              >
                <span>AI 连接与模型配置…</span>
                <span className="pa-pm-k">{formatModShortcut(',')}</span>
              </button>
              {hasMigrationReport ? (
                <button
                  type="button"
                  role="menuitem"
                  className="pa-pm-item"
                  onClick={onOpenMigrationReport}
                >
                  <span>查看旧项目迁移差异报告</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        <span
          className="pa-proj-rev pa-mono"
          aria-label="修订版本状态"
          title={`正式版 ${baseRevision ?? '无'} · 草稿 ${draftRevision ?? '无'}`}
        >
          {revisionSummary}
        </span>
      </div>

      {/* Center: Minimal underline view tabs */}
      <div className="pa-topbar-center">
        {!showOnboarding ? (
          <div className="pa-tb-tabs" role="tablist" aria-label="中央画布视图切换">
            <button
              type="button"
              role="tab"
              aria-selected={effectiveViewMode === 'model'}
              data-artifact-status={modelStatusMeta.stateKey}
              title={modelStatusMeta.text}
              className={effectiveViewMode === 'model' ? 'pa-tb-tab pa-btn-active' : 'pa-tb-tab'}
              onClick={() => onChangeViewMode('model')}
            >
              模型
              {isNarrow ? <span aria-hidden="true"> {modelStatusMeta.symbol}</span> : null}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveViewMode === 'drawing'}
              data-artifact-status={drawingStatusMeta.stateKey}
              title={drawingStatusMeta.text}
              className={effectiveViewMode === 'drawing' ? 'pa-tb-tab pa-btn-active' : 'pa-tb-tab'}
              onClick={() => onChangeViewMode('drawing')}
            >
              工程图
              {isNarrow ? <span aria-hidden="true"> {drawingStatusMeta.symbol}</span> : null}
            </button>
          </div>
        ) : null}
      </div>

      {/* Right: Quiet tools + integrated 本地浏览 & 导出 + optional Win11 native caption overlay inset */}
      <div className="pa-topbar-right">
        <div
          className={rightInsetPx > 0 ? 'pa-tb-tools pa-tb-tools-divided' : 'pa-tb-tools'}
        >
          {/* Quiet Connection & Authorization Popover Trigger */}
          <div className="pa-popover-anchor" ref={connPopoverAnchorRef}>
            <button
              type="button"
              data-testid="connection-capsule-btn"
              className="pa-tb-icon-btn pa-tb-conn-btn"
              aria-label="当前连接来源"
              aria-haspopup="dialog"
              aria-expanded={connectionPopoverOpen}
              onClick={() => {
                setExportModalOpen(false)
                onToggleConnectionPopover()
              }}
            >
              <span
                className={
                  connectionState === 'connected'
                    ? 'pa-conn-dot'
                    : connectionState === 'disconnected' && connectionSource !== 'none'
                      ? 'pa-conn-dot pa-conn-dot-offline'
                      : 'pa-conn-dot pa-conn-dot-idle'
                }
                aria-hidden="true"
              />
              <span>{compactConnectionLabel}</span>
            </button>

            {connectionPopoverOpen ? (
              <div className="pa-popover pa-conn-popover" role="dialog" aria-label="AI 连接状态">
                <div className="pa-header">
                  <strong className="pa-title">AI 连接状态</strong>
                  <button
                    type="button"
                    data-testid="close-connection-popover-btn"
                    className="pa-icon-btn"
                    aria-label="关闭 AI 连接状态"
                    title="关闭"
                    onClick={onCloseConnectionPopover}
                  >
                    ✕
                  </button>
                </div>
                <div className="pa-popover-meta">
                  <span className="pa-muted">
                    当前来源：{formatSourceLabel(connectionSource, clientName, apiModel, skippedConnection)}
                  </span>
                  <div className="pa-row">
                    <span
                      className={`pa-pill ${getClientConnectionTone(connectionState)}`}
                      aria-label="顶部客户端连接状态"
                    >
                      {formatClientConnectionLabel(connectionState, clientName)}
                    </span>
                  </div>
                </div>

                {onQuickSelectChatEngine && cliAgents.length > 0 ? (
                  <div className="pa-popover-engines" data-testid="popover-engine-switcher">
                    <span className="pa-card-label">快速切换对话引擎</span>
                    <div className="pa-list">
                      {cliAgents.map((agent) => (
                        <button
                          key={agent.id}
                          type="button"
                          data-testid={`popover-engine-${agent.id}`}
                          className={
                            activeChatEngine === agent.id
                              ? 'pa-btn pa-btn-active pa-btn-sm'
                              : 'pa-btn pa-btn-ghost pa-btn-sm'
                          }
                          onClick={() => onQuickSelectChatEngine(agent.id)}
                        >
                          <span>
                            {agent.installed ? '● ' : '○ '}
                            {agent.label}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="pa-popover-footer">
                  <button
                    type="button"
                    className="pa-btn pa-btn-ghost pa-btn-sm"
                    onClick={onCloseConnectionPopover}
                  >
                    关闭
                  </button>
                  <button
                    type="button"
                    className="pa-btn pa-btn-primary pa-btn-sm"
                    onClick={onToggleOnboardingFromPopover}
                  >
                    切换 / 配置连接
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            data-testid="theme-toggle-btn"
            className="pa-tb-icon-btn"
            aria-label="切换浅色/深色主题"
            aria-pressed={theme === 'dark'}
            title="切换深浅色"
            onClick={onToggleTheme}
          >
            {theme === 'dark' ? '◐ 浅色' : '◑ 深色'}
          </button>

          {reportExport ? (
            <button
              type="button"
              data-testid="topbar-export-btn"
              className="pa-tb-icon-btn pa-tb-bar-btn"
              aria-label="导出历史版本"
              aria-haspopup="dialog"
              aria-expanded={exportModalOpen}
              title="导出历史版本与工程报告"
              onClick={() => {
                onCloseMoreMenu()
                onCloseConnectionPopover()
                setExportModalOpen((prev) => !prev)
              }}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              <span>导出</span>
            </button>
          ) : null}

          {hasSaveableResult && !showOnboarding ? (
            <button
              type="button"
              data-testid="complete-and-save-btn"
              className="pa-tb-icon-btn pa-tb-icon-btn-accent"
              aria-expanded={showCompletionView}
              title={`确认并保存修订 (${formatModShortcut('S')})`}
              onClick={onToggleCompletionView}
            >
              保存
            </button>
          ) : null}
        </div>

        {rightInsetPx > 0 ? (
          <div
            className="pa-titlebar-right-inset"
            data-testid="titlebar-right-inset"
            style={{ width: `${rightInsetPx}px` }}
            aria-hidden="true"
          />
        ) : null}
      </div>

      {reportExport ? (
        <ExportHistoryModal
          open={exportModalOpen}
          onClose={() => setExportModalOpen(false)}
          reportExport={reportExport}
          formalVersions={formalVersions}
          uncommittedDrafts={uncommittedDrafts}
          history={history}
        />
      ) : null}
    </header>
  )
}
