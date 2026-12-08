import { useEffect, useState, type RefObject } from 'react'
import type { CliAgentInfo, CliEngineId } from '../../../transport/types'
import {
  M1_MODEL_API_PROVIDER_PRESETS,
  type M1DetectedLocalAgent,
  type M1LocalAgentId,
  type M1ModelApiProviderPreset,
  type M1ModelApiProviderPresetId,
  type M1ModelApiTestResult,
  type M1OutgoingContextSummary,
} from '../m1WorkbenchBridge'
import {
  type OnboardingChoice,
  type WorkbenchLocalProject,
} from '../workbenchHelpers'
import { formatRevisionDisplay } from '../m2WorkbenchBridge'
import type { OnboardingStep } from '../hooks/useWorkbenchShell'
import { OnboardingCadBackdrop } from './OnboardingCadBackdrop'

function formatCompactOnboardingRevision(revision: string | null | undefined): string {
  if (!revision) return '无'
  const trimmed = revision.trim()
  if (/^[0-9a-f]{16,}$/i.test(trimmed)) {
    return trimmed.slice(0, 8)
  }
  const display = formatRevisionDisplay(trimmed)
  return display.length > 16 ? `${display.slice(0, 12)}…` : display
}

export interface OnboardingProjectActionFeedback {
  readonly ok: boolean
  readonly message: string
}

export interface RecentProjectRecord {
  readonly projectId: string
  readonly projectName: string
  readonly filePath?: string | null
  readonly baseRevision: string | null
  readonly draftRevision: string | null
  readonly lastOpenedAt: number
  readonly isSample?: boolean
  readonly templateId?: WorkbenchLocalProject['templateId']
}

export const RECENT_PROJECTS_STORAGE_KEY = 'cunlian.workbench.recentProjects.v1'
const MAX_RECENT_PROJECTS = 6

// eslint-disable-next-line react-refresh/only-export-components
export function readRecentProjects(): readonly RecentProjectRecord[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return []
    }
    const raw = window.localStorage.getItem(RECENT_PROJECTS_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const items: RecentProjectRecord[] = []
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue
      const rec = entry as Record<string, unknown>
      if (typeof rec.projectId !== 'string' || !rec.projectId.trim()) continue
      if (typeof rec.projectName !== 'string' || !rec.projectName.trim()) continue
      items.push({
        projectId: rec.projectId,
        projectName: rec.projectName,
        filePath: typeof rec.filePath === 'string' ? rec.filePath : null,
        baseRevision: typeof rec.baseRevision === 'string' ? rec.baseRevision : null,
        draftRevision: typeof rec.draftRevision === 'string' ? rec.draftRevision : null,
        lastOpenedAt: typeof rec.lastOpenedAt === 'number' && Number.isFinite(rec.lastOpenedAt)
          ? rec.lastOpenedAt
          : 0,
        isSample: rec.isSample === true ? true : undefined,
        templateId: typeof rec.templateId === 'string'
          ? (rec.templateId as WorkbenchLocalProject['templateId'])
          : undefined,
      })
    }
    return items.slice(0, MAX_RECENT_PROJECTS)
  } catch {
    return []
  }
}

// eslint-disable-next-line react-refresh/only-export-components
export function recordRecentProject(
  entry: Omit<RecentProjectRecord, 'lastOpenedAt'> & { readonly lastOpenedAt?: number },
): readonly RecentProjectRecord[] {
  const existing = readRecentProjects()
  const nextItem: RecentProjectRecord = {
    projectId: entry.projectId,
    projectName: entry.projectName,
    filePath: entry.filePath ?? null,
    baseRevision: entry.baseRevision,
    draftRevision: entry.draftRevision,
    lastOpenedAt: entry.lastOpenedAt ?? Date.now(),
    isSample: entry.isSample,
    templateId: entry.templateId,
  }
  const deduped = [
    nextItem,
    ...existing.filter((item) => item.projectId !== nextItem.projectId),
  ].slice(0, MAX_RECENT_PROJECTS)
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(RECENT_PROJECTS_STORAGE_KEY, JSON.stringify(deduped))
    }
  } catch {
    // Ignore storage quota or restricted storage errors
  }
  return deduped
}

// eslint-disable-next-line react-refresh/only-export-components
export function clearRecentProjects(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(RECENT_PROJECTS_STORAGE_KEY)
    }
  } catch {
    // Ignore restricted storage errors
  }
}

export interface LocalAgentRegisterFeedback {
  readonly ok: boolean
  readonly agentId: M1LocalAgentId
  readonly agentName: string
  readonly message: string
  readonly configPath?: string | null
  readonly backupPath?: string | null
  readonly requiresRestart?: boolean
}

export interface ModelApiFailureNotice {
  readonly title: string
  readonly detail: string
  readonly code?: string
}

export interface OnboardingWizardProps {
  readonly asModal?: boolean
  readonly onboardingStep: OnboardingStep
  readonly onChangeStep: (step: OnboardingStep) => void
  readonly onboardingChoice?: OnboardingChoice
  readonly onSelectChoice?: (choice: OnboardingChoice) => void
  readonly onClose: () => void
  readonly canDismissOnboarding?: boolean

  // Active project summary & Step 1 project-first actions
  readonly projectId: string
  readonly projectName: string
  readonly baseRevision: string | null
  readonly draftRevision: string | null
  readonly projectActionPending?: 'new' | 'open' | 'import' | null
  readonly projectActionFeedback?: OnboardingProjectActionFeedback | null
  readonly onNewProject: () => void
  readonly onOpenProjectFile: () => void
  readonly onImportStep: () => void

  // Capabilities
  readonly hasDetectLocalAgents: boolean
  readonly hasModelApiTest?: boolean

  // Local Agent state & handlers
  readonly detectingLocalAgents: boolean
  readonly localAgentDetectCompleted: boolean
  readonly localAgentDetectError: string | null
  readonly sortedDetectedLocalAgents: {
    readonly detected: readonly M1DetectedLocalAgent[]
    readonly undetected: readonly M1DetectedLocalAgent[]
  }
  readonly registeringAgentId: M1LocalAgentId | null
  readonly registerFeedback: LocalAgentRegisterFeedback | null
  readonly localAgentNotice: string | null
  readonly onDetectLocalAgents: () => void
  readonly onRegisterLocalAgent: (agent: M1DetectedLocalAgent) => void
  readonly onEnterWorkbenchExternal: () => void

  // Direct CLI Chat engines (seamless post-onboarding launch)
  readonly cliAgents?: readonly CliAgentInfo[]
  readonly onConnectAndStartCliChat?: (engineId: CliEngineId) => void

  // OpenAI-compatible Model API direct connection props
  readonly apiProviderId?: M1ModelApiProviderPresetId
  readonly currentProviderPreset?: M1ModelApiProviderPreset
  readonly apiBaseUrl?: string
  readonly modelApiBaseUrl?: string
  readonly apiKey?: string
  readonly modelApiKey?: string
  readonly apiModel?: string
  readonly modelApiModel?: string
  readonly availableApiModels?: readonly string[]
  readonly manualModelInputMode?: boolean
  readonly modelListLoading?: boolean
  readonly effectiveModelListNotice?: string | null
  readonly outgoingContextSummary?: M1OutgoingContextSummary
  readonly modelApiFailure?: ModelApiFailureNotice | null
  readonly modelApiTestResult?: M1ModelApiTestResult | null
  readonly builtinUnlocked?: boolean
  readonly apiTesting?: boolean
  readonly testModelApiButtonRef?: RefObject<HTMLButtonElement | null>
  readonly onProviderChange?: (nextProviderId: M1ModelApiProviderPresetId) => void
  readonly onChangeApiBaseUrl?: (value: string) => void
  readonly onModelApiBaseUrlChange?: (value: string) => void
  readonly onChangeApiKey?: (value: string) => void
  readonly onModelApiKeyChange?: (value: string) => void
  readonly onChangeApiModel?: (value: string) => void
  readonly onModelApiModelChange?: (value: string) => void
  readonly onToggleManualModelInputMode?: () => void
  readonly onRefreshModelList?: () => void
  readonly onTestModelApi?: () => void
  readonly onStartBuiltinModeling?: () => void

  // Recent projects
  readonly recentProjects?: readonly RecentProjectRecord[]
  readonly onOpenLocalProject: (item: WorkbenchLocalProject) => void
  readonly onOpenRecentProject?: (item: RecentProjectRecord) => void
}

/**
 * Scene 1: Two-step project-first onboarding wizard:
 * - Step 1: Create/open `.cunlian` project, import STEP assembly, or open a recent project
 * - Step 2: Connect Local Agent CLI & MCP
 */
export function OnboardingWizard({
  asModal = false,
  onboardingStep,
  onChangeStep,
  onClose,
  canDismissOnboarding = false,
  projectId,
  projectName,
  baseRevision,
  draftRevision,
  projectActionPending = null,
  projectActionFeedback = null,
  onNewProject,
  onOpenProjectFile,
  onImportStep,
  hasDetectLocalAgents,
  hasModelApiTest,
  detectingLocalAgents,
  localAgentDetectCompleted,
  localAgentDetectError,
  sortedDetectedLocalAgents,
  registeringAgentId,
  registerFeedback,
  localAgentNotice,
  onDetectLocalAgents,
  onRegisterLocalAgent,
  onEnterWorkbenchExternal,
  cliAgents = [],
  onConnectAndStartCliChat,
  apiProviderId = 'deepseek',
  currentProviderPreset,
  apiBaseUrl,
  modelApiBaseUrl,
  apiKey,
  modelApiKey,
  apiModel,
  modelApiModel,
  availableApiModels = [],
  manualModelInputMode = false,
  modelListLoading = false,
  effectiveModelListNotice = null,
  modelApiFailure = null,
  modelApiTestResult = null,
  builtinUnlocked = false,
  apiTesting = false,
  testModelApiButtonRef,
  onProviderChange,
  onChangeApiBaseUrl,
  onModelApiBaseUrlChange,
  onChangeApiKey,
  onModelApiKeyChange,
  onChangeApiModel,
  onModelApiModelChange,
  onToggleManualModelInputMode,
  onRefreshModelList,
  onTestModelApi,
  onStartBuiltinModeling,
  recentProjects = [],
  onOpenLocalProject,
  onOpenRecentProject,
}: OnboardingWizardProps) {
  const [directApiOpen, setDirectApiOpen] = useState(false)
  const resolvedBaseUrl = apiBaseUrl ?? modelApiBaseUrl ?? ''
  const resolvedApiKey = apiKey ?? modelApiKey ?? ''
  const resolvedModel = apiModel ?? modelApiModel ?? ''
  const handleBaseUrlChange = onChangeApiBaseUrl ?? onModelApiBaseUrlChange
  const handleApiKeyChange = onChangeApiKey ?? onModelApiKeyChange
  const handleModelChange = onChangeApiModel ?? onModelApiModelChange
  const hasDirectApiControls = Boolean(
    handleBaseUrlChange && handleApiKeyChange && handleModelChange && onTestModelApi,
  )
  useEffect(() => {
    if (!canDismissOnboarding) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [canDismissOnboarding, onClose])

  const unifiedAgents = (() => {
    const byId = new Map<
      string,
      {
        readonly id: string
        readonly name: string
        readonly ready: boolean
        readonly cliAgent: CliAgentInfo | null
        readonly mcpAgent: M1DetectedLocalAgent | null
      }
    >()
    for (const cli of cliAgents) {
      byId.set(cli.id, {
        id: cli.id,
        name: cli.label,
        ready: cli.installed,
        cliAgent: cli,
        mcpAgent: null,
      })
    }
    const allMcp = [
      ...sortedDetectedLocalAgents.detected,
      ...sortedDetectedLocalAgents.undetected,
    ]
    for (const mcp of allMcp) {
      const existing = byId.get(mcp.id)
      if (existing) {
        byId.set(mcp.id, {
          ...existing,
          ready: existing.ready || mcp.detected,
          mcpAgent: mcp,
        })
      } else {
        byId.set(mcp.id, {
          id: mcp.id,
          name: mcp.name,
          ready: mcp.detected,
          cliAgent: null,
          mcpAgent: mcp,
        })
      }
    }
    return Array.from(byId.values()).filter((item) => item.ready)
  })()

  const handleUnifiedAgentAction = (item: (typeof unifiedAgents)[number]) => {
    if (item.cliAgent && onConnectAndStartCliChat) {
      if (item.mcpAgent && item.mcpAgent.detected && !item.mcpAgent.configured) {
        onRegisterLocalAgent(item.mcpAgent)
      }
      onConnectAndStartCliChat(item.cliAgent.id)
      return
    }
    if (item.mcpAgent) {
      if (item.mcpAgent.configured) {
        onEnterWorkbenchExternal()
      } else if (item.mcpAgent.detected) {
        onRegisterLocalAgent(item.mcpAgent)
      }
    }
  }

  return (
    <div
      className={
        asModal
          ? 'pa-modal-backdrop pa-onboarding-focused pa-onboarding-modal'
          : 'pa-onboarding-shell pa-onboarding-focused'
      }
      data-testid="onboarding-wizard-backdrop"
      data-modal={asModal ? 'true' : 'false'}
      onClick={(event) => {
        if (canDismissOnboarding && event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      {!asModal ? <OnboardingCadBackdrop step={onboardingStep} /> : null}
      <section className="pa-panel pa-onboarding-container" aria-label="首次启动与连接向导">
        <div className="pa-header pa-onboarding-hero">
          <div>
            <h2 className="pa-onboarding-title">
              {onboardingStep === 'project'
                ? '新建或打开项目'
                : '连接本地 Agent'}
            </h2>
          </div>
          {canDismissOnboarding ? (
            <button
              type="button"
              data-testid="close-onboarding-wizard-btn"
              className="pa-icon-btn"
              aria-label="收起向导"
              title="关闭并返回工作台"
              onClick={onClose}
            >
              ×
            </button>
          ) : null}
        </div>

        {onboardingStep === 'project' ? (
          <div key="project" className="pa-onboarding-step-body" data-testid="onboarding-step-project">
            {/* Step 1 Primary Project Actions (3 actions only) */}
            <div className="pa-onboarding-options-three" role="group" aria-label="项目入口选项">
              <button
                type="button"
                data-testid="onboarding-new-project-btn"
                className="pa-option-card"
                disabled={projectActionPending !== null}
                onClick={onNewProject}
              >
                <div className="pa-row">
                  <strong>
                    {projectActionPending === 'new' ? '正在新建项目…' : '＋ 新建 .cunlian 项目'}
                  </strong>
                </div>
              </button>

              <button
                type="button"
                data-testid="onboarding-open-project-btn"
                className="pa-option-card"
                disabled={projectActionPending !== null}
                onClick={onOpenProjectFile}
              >
                <div className="pa-row">
                  <strong>
                    {projectActionPending === 'open' ? '正在打开项目…' : '↗ 打开 .cunlian 项目'}
                  </strong>
                </div>
              </button>

              <button
                type="button"
                data-testid="onboarding-import-step-btn"
                className="pa-option-card"
                disabled={projectActionPending !== null}
                onClick={onImportStep}
              >
                <div className="pa-row">
                  <strong>
                    {projectActionPending === 'import' ? '正在导入模型…' : '⤓ 导入 STEP'}
                  </strong>
                </div>
              </button>
            </div>

            {projectActionFeedback ? (
              <div
                className={projectActionFeedback.ok ? 'pa-pass-box' : 'pa-notice'}
                role={projectActionFeedback.ok ? 'status' : 'alert'}
              >
                <span>{projectActionFeedback.message}</span>
              </div>
            ) : null}

            {/* Recent Projects (Quiet 1-click return list aligned to Claude Code demo) */}
            {recentProjects.length > 0 ? (
              <section
                className="pa-card pa-onboarding-step-card"
                aria-label="最近项目"
                data-testid="onboarding-recent-projects"
              >
                <div className="pa-header">
                  <h3 className="pa-title">最近项目</h3>
                  <span className="pa-muted pa-mono">{recentProjects.length} 项</span>
                </div>
                <ul className="pa-list" aria-label="最近打开的项目列表">
                  {recentProjects.map((item) => (
                    <li key={item.projectId}>
                      <button
                        type="button"
                        data-testid={`onboarding-recent-item-${item.projectId}`}
                        className="pa-pm-item"
                        aria-label={`打开最近项目 ${item.projectName}`}
                        onClick={() => {
                          if (onOpenRecentProject) {
                            onOpenRecentProject(item)
                          } else {
                            onOpenLocalProject({
                              projectId: item.projectId,
                              projectName: item.projectName,
                              baseRevision: item.baseRevision,
                              draftRevision: item.draftRevision,
                              isSample: item.isSample,
                              templateId: item.templateId,
                            })
                          }
                        }}
                      >
                        <span className="pa-truncate" title={item.projectName}>
                          {item.projectName}
                        </span>
                        <span
                          className="pa-pm-k pa-mono pa-truncate"
                          title={`${item.filePath ?? item.projectId}${
                            item.draftRevision
                              ? ` · 草稿 ${item.draftRevision}`
                              : item.baseRevision
                                ? ` · ${item.baseRevision}`
                                : ''
                          }`}
                        >
                          {item.filePath ?? item.projectId}
                          {item.draftRevision
                            ? ` · ${formatCompactOnboardingRevision(item.draftRevision)}`
                            : item.baseRevision
                              ? ` · ${formatCompactOnboardingRevision(item.baseRevision)}`
                              : ''}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

          </div>
        ) : (
          <div key="connect" className="pa-onboarding-step-body" data-testid="onboarding-step-connect">
            {/* Active Project Summary Bar */}
            <section
              className="pa-onboarding-project-bar"
              aria-label="当前活动项目摘要"
              data-testid="onboarding-active-project-summary"
            >
              <div className="pa-onboarding-project-meta">
                <div className="pa-row">
                  <span className="pa-pill pa-tone-pass">项目已就绪</span>
                  <strong className="pa-truncate" title={projectName}>
                    {projectName}
                  </strong>
                  <span className="pa-mono pa-muted pa-truncate" title={projectId}>
                    {projectId}
                  </span>
                </div>
                <span
                  className="pa-muted pa-mono pa-truncate"
                  title={`正式版 ${baseRevision ?? '无'} · 草稿 ${draftRevision ?? '无'}`}
                >
                  正式版 {formatCompactOnboardingRevision(baseRevision)} · 草稿{' '}
                  {formatCompactOnboardingRevision(draftRevision)}
                </span>
              </div>
              <button
                type="button"
                data-testid="onboarding-back-to-project-btn"
                className="pa-btn pa-btn-ghost pa-btn-sm"
                onClick={() => onChangeStep('project')}
              >
                ← 更换项目
              </button>
            </section>

            {/* Local Agent CLI & MCP Connection Card */}
            <section className="pa-card pa-onboarding-step-card" aria-label="连接本地 Agent 配置">
              <div className="pa-step-block" data-testid="onboarding-unified-agents">
                <div className="pa-header">
                  <span className="pa-card-label">本地 Agent</span>
                  {hasDetectLocalAgents ? (
                    <button
                      type="button"
                      className="pa-btn pa-btn-ghost pa-btn-sm"
                      disabled={detectingLocalAgents}
                      onClick={onDetectLocalAgents}
                    >
                      {detectingLocalAgents ? '检测中…' : '刷新检测'}
                    </button>
                  ) : null}
                </div>

                {!hasDetectLocalAgents && unifiedAgents.length === 0 ? (
                  <div className="pa-notice" role="status">
                    后端尚未接线/不可用，暂无法自动检测本地 Agent。
                  </div>
                ) : detectingLocalAgents && !localAgentDetectCompleted && unifiedAgents.length === 0 ? (
                  <p className="pa-muted" role="status">
                    正在检测本地 Agent…
                  </p>
                ) : localAgentDetectError && unifiedAgents.length === 0 ? (
                  <div className="pa-danger-box" role="alert">
                    <span>{localAgentDetectError}</span>
                  </div>
                ) : unifiedAgents.length > 0 ? (
                  <ul className="pa-agent-list" aria-label="本地 Agent 列表">
                    {unifiedAgents.map((agent) => {
                      const isRegistering = Boolean(
                        agent.mcpAgent && registeringAgentId === agent.mcpAgent.id,
                      )
                      const canLaunch = Boolean(
                        (agent.cliAgent && onConnectAndStartCliChat && agent.ready) ||
                          agent.mcpAgent?.configured,
                      )
                      const buttonLabel = isRegistering
                        ? '连接中…'
                        : canLaunch
                          ? '使用并进入'
                          : '连接'
                      const buttonDisabled =
                        isRegistering || (!agent.ready && !(agent.cliAgent && onConnectAndStartCliChat))
                      return (
                        <li
                          key={agent.id}
                          className={
                            agent.ready ? 'pa-agent-item' : 'pa-agent-item pa-agent-item-muted'
                          }
                        >
                          <div className="pa-agent-item-info">
                            <div className="pa-row">
                              <span className="pa-agent-item-name">{agent.name}</span>
                              <span
                                className={
                                  agent.ready ? 'pa-pill pa-tone-pass' : 'pa-pill pa-tone-muted'
                                }
                              >
                                {agent.ready ? '已就绪' : '未安装'}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            data-testid={
                              agent.cliAgent
                                ? `onboarding-start-cli-${agent.cliAgent.id}`
                                : `onboarding-agent-action-${agent.id}`
                            }
                            className={
                              agent.ready ? 'pa-btn pa-btn-primary pa-btn-sm' : 'pa-btn pa-btn-sm'
                            }
                            disabled={buttonDisabled}
                            aria-label={`${canLaunch ? '使用并进入' : '连接'} ${agent.name}`}
                            onClick={() => handleUnifiedAgentAction(agent)}
                          >
                            {buttonLabel}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <p className="pa-muted" role="status">
                    未检测到已安装的本地 CLI，请安装 Claude Code / Codex / Antigravity 后刷新检测，或直接进入工作台。
                  </p>
                )}

                {registerFeedback ? (
                  <div
                    className={registerFeedback.ok ? 'pa-pass-box' : 'pa-danger-box'}
                    role={registerFeedback.ok ? 'status' : 'alert'}
                  >
                    <strong>{registerFeedback.ok ? '已连接' : registerFeedback.message}</strong>
                  </div>
                ) : null}
              </div>

              {localAgentNotice ? (
                <div className="pa-notice" role="status">
                  {localAgentNotice}
                </div>
              ) : null}

              {hasDirectApiControls ? (
                <div className="pa-direct-api-disclosure" data-testid="onboarding-direct-api-section">
                  <button
                    type="button"
                    className="pa-direct-api-toggle"
                    data-testid="onboarding-direct-api-toggle"
                    aria-expanded={directApiOpen}
                    onClick={() => setDirectApiOpen((prev) => !prev)}
                  >
                    <span>OpenAI 兼容模型 API 直连</span>
                    <span className="pa-mono pa-muted">{directApiOpen ? '收起 ▴' : '展开 ▾'}</span>
                  </button>

                  {directApiOpen ? (
                    <div
                      className="pa-direct-api-panel"
                      data-testid="onboarding-direct-api-panel"
                    >
                      <div className="pa-form-grid-two">
                        {onProviderChange ? (
                          <label className="pa-field">
                            <span>服务商预设</span>
                            <select
                              aria-label="模型服务商预设"
                              data-testid="direct-api-provider-select"
                              className="pa-select"
                              value={apiProviderId}
                              onChange={(event) =>
                                onProviderChange(event.target.value as M1ModelApiProviderPresetId)
                              }
                            >
                              {M1_MODEL_API_PROVIDER_PRESETS.map((preset) => (
                                <option key={preset.id} value={preset.id}>
                                  {preset.label}
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : null}

                        <label className="pa-field">
                          <span>Base URL</span>
                          <input
                            type="url"
                            aria-label="API 地址"
                            data-testid="direct-api-baseurl-input"
                            className="pa-input pa-mono"
                            placeholder="https://api.openai.com/v1"
                            value={resolvedBaseUrl}
                            onChange={(event) => handleBaseUrlChange?.(event.target.value)}
                          />
                        </label>
                      </div>

                      <div className="pa-form-grid-two">
                        <label className="pa-field">
                          <span>
                            API Key
                            {currentProviderPreset?.apiKeyOptional ? '（本地服务可留空）' : ''}
                          </span>
                          <input
                            type="password"
                            aria-label="API 密钥"
                            data-testid="direct-api-key-input"
                            className="pa-input pa-mono"
                            placeholder={
                              currentProviderPreset?.apiKeyOptional ? '可选' : 'sk-...'
                            }
                            value={resolvedApiKey}
                            onChange={(event) => handleApiKeyChange?.(event.target.value)}
                          />
                        </label>

                        <label className="pa-field">
                          <span className="pa-model-field-meta">
                            <span>模型 ID</span>
                            {onToggleManualModelInputMode && availableApiModels.length > 0 ? (
                              <button
                                type="button"
                                className="pa-link-subtle"
                                onClick={onToggleManualModelInputMode}
                              >
                                {manualModelInputMode ? '从列表选择' : '手动输入'}
                              </button>
                            ) : null}
                          </span>
                          {!manualModelInputMode && availableApiModels.length > 0 ? (
                            <select
                              aria-label="模型名称"
                              data-testid="direct-api-model-select"
                              className="pa-select pa-mono"
                              value={resolvedModel}
                              onChange={(event) => handleModelChange?.(event.target.value)}
                            >
                              {availableApiModels.map((modelId) => (
                                <option key={modelId} value={modelId}>
                                  {modelId}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              aria-label="模型名称"
                              data-testid="direct-api-model-input"
                              className="pa-input pa-mono"
                              placeholder={
                                currentProviderPreset?.defaultModel || 'deepseek-chat / gpt-4o'
                              }
                              value={resolvedModel}
                              onChange={(event) => handleModelChange?.(event.target.value)}
                            />
                          )}
                        </label>
                      </div>

                      {effectiveModelListNotice ? (
                        <span className="pa-muted">{effectiveModelListNotice}</span>
                      ) : null}

                      {modelApiFailure ? (
                        <div className="pa-danger-box" role="alert">
                          <strong>{modelApiFailure.title}</strong>
                          <span>{modelApiFailure.detail}</span>
                        </div>
                      ) : null}

                      {modelApiTestResult ? (
                        <div className="pa-pass-box" role="status">
                          <strong>
                            ✓ 已验证模型 {modelApiTestResult.selectedModel}
                            {modelApiTestResult.toolRoundTripPassed ? '（工具调用就绪）' : ''}
                          </strong>
                        </div>
                      ) : null}

                      <div className="pa-controls">
                        {onRefreshModelList ? (
                          <button
                            type="button"
                            className="pa-btn pa-btn-sm"
                            disabled={modelListLoading}
                            onClick={onRefreshModelList}
                          >
                            {modelListLoading ? '拉取模型…' : '刷新模型列表'}
                          </button>
                        ) : null}
                        <button
                          ref={testModelApiButtonRef}
                          type="button"
                          data-testid="direct-api-test-btn"
                          className="pa-btn pa-btn-sm"
                          disabled={apiTesting}
                          onClick={onTestModelApi}
                        >
                          {apiTesting ? '测试中…' : '测试连接'}
                        </button>
                        {onStartBuiltinModeling ? (
                          <button
                            type="button"
                            data-testid="direct-api-start-btn"
                            className="pa-btn pa-btn-primary pa-btn-sm"
                            disabled={apiTesting || (hasModelApiTest !== false && !builtinUnlocked)}
                            onClick={onStartBuiltinModeling}
                          >
                            使用 API 直连并进入
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="pa-onboarding-cta-row">
                {canDismissOnboarding ? (
                  <button
                    type="button"
                    data-testid="onboarding-return-workbench-btn"
                    className="pa-btn"
                    onClick={onClose}
                  >
                    返回工作台
                  </button>
                ) : null}
                <button
                  type="button"
                  className="pa-btn pa-btn-primary"
                  onClick={onEnterWorkbenchExternal}
                >
                  进入工作台
                </button>
              </div>
            </section>
          </div>
        )}

        {canDismissOnboarding ? (
          <div className="pa-onboarding-skip-row">
            <button
              type="button"
              className="pa-btn pa-btn-ghost pa-btn-sm"
              onClick={onClose}
            >
              取消 / 退出
            </button>
          </div>
        ) : null}
      </section>
    </div>
  )
}
