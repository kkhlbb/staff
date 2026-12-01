import { useEffect, type RefObject } from 'react'
import type { ChatEngineId, CliAgentInfo, CliEngineId } from '../../../transport/types'
import {
  M1_MODEL_API_PROVIDER_PRESETS,
  type M1ClientConnectionState,
  type M1DetectedLocalAgent,
  type M1LocalAgentId,
  type M1ModelApiProviderPreset,
  type M1ModelApiProviderPresetId,
  type M1ModelApiTestResult,
  type M1OutgoingContextSummary,
  type M1ProjectAuthorizationState,
} from '../m1WorkbenchBridge'
import {
  type OnboardingChoice,
  type WorkbenchLocalProject,
} from '../workbenchHelpers'
import type { OnboardingStep } from '../hooks/useWorkbenchShell'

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
  readonly onboardingStep: OnboardingStep
  readonly onChangeStep: (step: OnboardingStep) => void
  readonly onboardingChoice: OnboardingChoice
  readonly onSelectChoice: (choice: OnboardingChoice) => void
  readonly onClose: () => void
  readonly canDismissOnboarding?: boolean
  readonly hasSelectedProject?: boolean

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
  readonly onSelectTemplate: (item: WorkbenchLocalProject) => void

  // Capabilities
  readonly hasLocalAgentInstallInfo: boolean
  readonly hasConnectionStatus: boolean
  readonly hasDetectLocalAgents: boolean
  readonly hasModelApiTest: boolean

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
  readonly localAgentConfig: {
    readonly installPath: string
    readonly mcpConfigJson: string
    readonly connectPrompt: string
  }
  readonly statusChecking: boolean
  readonly connectionState: M1ClientConnectionState
  readonly clientName: string | null
  readonly authorizationState: M1ProjectAuthorizationState
  readonly writerOwner: string | null
  readonly readonlyAuthPending: boolean
  readonly takeoverPending: boolean
  readonly localAgentCopyFeedback: string | null
  readonly localAgentNotice: string | null
  readonly readonlyAuthNotice?: string | null
  readonly readonlyAuthError?: string | null
  readonly takeoverNotice?: string | null
  readonly takeoverError?: string | null
  readonly onDetectLocalAgents: () => void
  readonly onRegisterLocalAgent: (agent: M1DetectedLocalAgent) => void
  readonly onCopyLocalAgent: (text: string, label: string) => void
  readonly onRefreshConnectionStatus: () => void
  readonly onRequestReadonlyAuthorization: () => void
  readonly onTakeoverForLocalAgent: () => void
  readonly onEnterWorkbenchExternal: () => void

  // Direct CLI Chat engines (seamless post-onboarding launch)
  readonly cliAgents?: readonly CliAgentInfo[]
  readonly activeChatEngine?: ChatEngineId
  readonly onConnectAndStartCliChat?: (engineId: CliEngineId) => void

  // Model API state & handlers
  readonly apiProviderId: M1ModelApiProviderPresetId
  readonly currentProviderPreset: M1ModelApiProviderPreset
  readonly apiBaseUrl: string
  readonly apiKey: string
  readonly apiModel: string
  readonly availableApiModels: readonly string[]
  readonly manualModelInputMode: boolean
  readonly modelListLoading: boolean
  readonly effectiveModelListNotice: string | null
  readonly outgoingContextSummary: M1OutgoingContextSummary
  readonly modelApiFailure: ModelApiFailureNotice | null
  readonly modelApiTestResult: M1ModelApiTestResult | null
  readonly builtinUnlocked: boolean
  readonly apiTesting: boolean
  readonly testModelApiButtonRef: RefObject<HTMLButtonElement | null>
  readonly onProviderChange: (nextProviderId: M1ModelApiProviderPresetId) => void
  readonly onChangeApiBaseUrl: (value: string) => void
  readonly onChangeApiKey: (value: string) => void
  readonly onChangeApiModel: (value: string) => void
  readonly onToggleManualModelInputMode: () => void
  readonly onRefreshModelList: () => void
  readonly onTestModelApi: () => void
  readonly onStartBuiltinModeling: () => void

  // Local projects, recent projects & built-in templates
  readonly localProjects: readonly WorkbenchLocalProject[]
  readonly recentProjects?: readonly RecentProjectRecord[]
  readonly onSkipDirectlyToWorkbench: () => void
  readonly onOpenLocalProject: (item: WorkbenchLocalProject) => void
  readonly onOpenRecentProject?: (item: RecentProjectRecord) => void

  // Persistent 3D assembly feature flag toggle (FEATURE_3D_ASSEMBLY_M1)
  readonly feature3dAssemblyM1?: boolean
  readonly feature3dPending?: boolean
  readonly onToggleFeature3dAssemblyM1?: (enabled: boolean) => void
}

/**
 * Scene 1: Two-step project-first onboarding wizard:
 * - Step 1: Create/open `.cunlian` project, import STEP assembly, or open a recent project
 * - Step 2: Connect Local Agent CLI or Built-in Model API
 */
export function OnboardingWizard({
  onboardingStep,
  onChangeStep,
  onboardingChoice,
  onSelectChoice,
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
  apiProviderId,
  currentProviderPreset,
  apiBaseUrl,
  apiKey,
  apiModel,
  availableApiModels,
  manualModelInputMode,
  modelListLoading,
  effectiveModelListNotice,
  outgoingContextSummary,
  modelApiFailure,
  modelApiTestResult,
  builtinUnlocked,
  apiTesting,
  testModelApiButtonRef,
  onProviderChange,
  onChangeApiBaseUrl,
  onChangeApiKey,
  onChangeApiModel,
  onToggleManualModelInputMode,
  onRefreshModelList,
  onTestModelApi,
  onStartBuiltinModeling,
  recentProjects = [],
  onOpenLocalProject,
  onOpenRecentProject,
}: OnboardingWizardProps) {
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

  const effectiveConnectChoice = onboardingChoice === 'model-api' ? 'model-api' : 'local-agent'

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
      className="pa-onboarding-shell pa-onboarding-focused"
      data-testid="onboarding-wizard-backdrop"
      onClick={(event) => {
        if (canDismissOnboarding && event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <section className="pa-panel pa-onboarding-container" aria-label="首次启动与连接向导">
        <div className="pa-header pa-onboarding-hero">
          <div>
            <h2 className="pa-onboarding-title">
              {onboardingStep === 'project'
                ? '新建或打开项目'
                : '连接本地 Agent 或模型 API'}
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
          <div className="pa-onboarding-step-body" data-testid="onboarding-step-project">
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
                        <span>{item.projectName}</span>
                        <span className="pa-pm-k pa-mono">
                          {item.filePath ?? item.projectId}
                          {item.draftRevision
                            ? ` · 草稿 ${item.draftRevision}`
                            : item.baseRevision
                              ? ` · ${item.baseRevision}`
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
          <div className="pa-onboarding-step-body" data-testid="onboarding-step-connect">
            {/* Active Project Summary Bar */}
            <section
              className="pa-onboarding-project-bar"
              aria-label="当前活动项目摘要"
              data-testid="onboarding-active-project-summary"
            >
              <div className="pa-onboarding-project-meta">
                <div className="pa-row">
                  <span className="pa-pill pa-tone-pass">项目已就绪</span>
                  <strong>{projectName}</strong>
                  <span className="pa-mono pa-muted">{projectId}</span>
                </div>
                <span className="pa-muted pa-mono">
                  正式版 {baseRevision ?? '无'} · 草稿 {draftRevision ?? '无'}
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

            {/* Quiet Mode Tabs: Local Agent CLI | Built-in Model API */}
            <div className="pa-onboarding-mode-tabs" role="tablist" aria-label="连接入口选项">
              <button
                type="button"
                role="tab"
                data-testid="onboarding-tab-local-agent"
                className={`pa-onboarding-mode-tab ${effectiveConnectChoice === 'local-agent' ? 'pa-onboarding-mode-tab-active' : ''}`}
                aria-selected={effectiveConnectChoice === 'local-agent'}
                onClick={() => onSelectChoice('local-agent')}
              >
                本地 Agent CLI
              </button>
              <button
                type="button"
                role="tab"
                data-testid="onboarding-tab-model-api"
                className={`pa-onboarding-mode-tab ${effectiveConnectChoice === 'model-api' ? 'pa-onboarding-mode-tab-active' : ''}`}
                aria-selected={effectiveConnectChoice === 'model-api'}
                onClick={() => onSelectChoice('model-api')}
              >
                内置模型 API
              </button>
            </div>

            {/* Expanded Step for Selected Card ONLY */}
            {effectiveConnectChoice === 'local-agent' ? (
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
                  未检测到已安装的本地 CLI，可切换至「内置模型 API」连接。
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

            <div className="pa-onboarding-cta-row">
              <button
                type="button"
                className="pa-btn pa-btn-primary"
                onClick={onEnterWorkbenchExternal}
              >
                进入工作台
              </button>
            </div>
          </section>
        ) : null}

            {effectiveConnectChoice === 'model-api' ? (
          <section className="pa-card pa-onboarding-step-card" aria-label="使用模型 API 配置">
            {!hasModelApiTest ? (
              <div className="pa-notice" role="alert">
                后端尚未接线/不可用（缺失方法：
                <span className="pa-mono">testM1ModelApiConnection</span>
                ）。无法执行真实工具往返测试，内置建模对话保持锁定。
              </div>
            ) : null}

            <div className="pa-form-stack">
              <label className="pa-field">
                服务商
                <select
                  aria-label="服务商"
                  className="pa-input"
                  value={apiProviderId}
                  onChange={(event) => {
                    onProviderChange(event.target.value as M1ModelApiProviderPresetId)
                  }}
                >
                  {M1_MODEL_API_PROVIDER_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </select>
                {!currentProviderPreset.isCustom ? (
                  <span className="pa-provider-url-hint pa-mono">
                    {currentProviderPreset.baseUrl}
                  </span>
                ) : null}
              </label>

              {currentProviderPreset.isCustom ? (
                <label className="pa-field">
                  服务地址
                  <input
                    type="text"
                    aria-label="服务地址"
                    className="pa-input pa-mono"
                    placeholder="https://api.example.com/v1"
                    value={apiBaseUrl}
                    onChange={(event) => onChangeApiBaseUrl(event.target.value)}
                  />
                </label>
              ) : null}

              <div className="pa-form-grid-two">
                <label className="pa-field">
                  <span>
                    密钥
                    {currentProviderPreset.apiKeyOptional ? '（可选）' : ''}
                  </span>
                  <input
                    type="password"
                    aria-label="密钥"
                    className="pa-input pa-mono"
                    placeholder={
                      currentProviderPreset.apiKeyOptional
                        ? '本地服务通常无需密钥（密钥可选）'
                        : 'sk-...'
                    }
                    value={apiKey}
                    onChange={(event) => onChangeApiKey(event.target.value)}
                  />
                </label>

                <div className="pa-field">
                  <div className="pa-model-field-meta">
                    <span>模型名</span>
                    {availableApiModels.length > 0 ? (
                      <button
                        type="button"
                        className="pa-link-subtle"
                        onClick={onToggleManualModelInputMode}
                      >
                        {manualModelInputMode ? '选择列表' : '手动输入'}
                      </button>
                    ) : null}
                  </div>
                  <div className="pa-input-inline-row">
                    {availableApiModels.length > 0 && !manualModelInputMode ? (
                      <select
                        aria-label="模型名"
                        className="pa-input pa-mono"
                        value={apiModel}
                        onChange={(event) => onChangeApiModel(event.target.value)}
                      >
                        {availableApiModels.map((modelName) => (
                          <option key={modelName} value={modelName}>
                            {modelName}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        aria-label="模型名"
                        className="pa-input pa-mono"
                        placeholder="例如 deepseek-chat / gpt-4o"
                        value={apiModel}
                        onChange={(event) => onChangeApiModel(event.target.value)}
                      />
                    )}
                    <button
                      type="button"
                      className="pa-btn pa-btn-sm"
                      aria-label="刷新模型列表"
                      title="刷新模型列表"
                      disabled={modelListLoading}
                      onClick={onRefreshModelList}
                    >
                      ↻
                    </button>
                  </div>
                  {modelListLoading ? (
                    <span className="pa-provider-url-hint" role="status">
                      正在拉取可用模型…
                    </span>
                  ) : effectiveModelListNotice ? (
                    <span className="pa-provider-url-hint" role="status">
                      {effectiveModelListNotice}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Compact Outgoing Context Summary */}
            <section
              className="pa-disclosure-box"
              aria-label="本次需发送的文档片段与项目摘要"
            >
              <div className="pa-row">
                <span className="pa-card-label">外发上下文摘要</span>
                <span className="pa-muted pa-mono">
                  {outgoingContextSummary.projectName}（{outgoingContextSummary.projectId}）· 草稿{' '}
                  {outgoingContextSummary.draftRevision ?? '无'}
                </span>
                {outgoingContextSummary.selectedObject ? (
                  <span className="pa-muted">
                    · 选中：{outgoingContextSummary.selectedObject.breadcrumb}
                  </span>
                ) : null}
              </div>
              {outgoingContextSummary.documentExcerpts.length > 0 ? (
                <ul className="pa-list">
                  {outgoingContextSummary.documentExcerpts.map((doc) => (
                    <li key={doc.refId} className="pa-muted">
                      <strong className="pa-mono">
                        {doc.documentName} · P{doc.page}
                      </strong>
                      ：{doc.excerpt}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>

            {modelApiFailure ? (
              <div className="pa-danger-box" role="alert">
                <strong>
                  {modelApiFailure.title}
                  {modelApiFailure.code ? `（${modelApiFailure.code}）` : ''}
                </strong>
                <span>{modelApiFailure.detail}</span>
              </div>
            ) : null}

            {modelApiTestResult ? (
              <section
                className={builtinUnlocked ? 'pa-pass-box' : 'pa-notice'}
                aria-label="模型 API 测试结果"
              >
                <div className="pa-row">
                  <strong>
                    {builtinUnlocked ? '连接与真实工具往返通过' : '连接结果未满足解锁条件'}
                  </strong>
                  <span className="pa-mono">当前模型：{modelApiTestResult.selectedModel}</span>
                </div>
                <div className="pa-row">
                  <span>
                    工具调用能力：{modelApiTestResult.toolCallSupported ? '支持' : '不支持'}
                  </span>
                  <span>
                    真实工具往返：
                    {modelApiTestResult.toolRoundTripPassed
                      ? `通过${modelApiTestResult.toolRoundTripName ? `（${modelApiTestResult.toolRoundTripName}）` : ''}`
                      : '未通过'}
                  </span>
                </div>
                <div className="pa-row">
                  <span>
                    可用模型：
                    <span className="pa-mono">
                      {modelApiTestResult.availableModels.length > 0
                        ? modelApiTestResult.availableModels.join(', ')
                        : '无'}
                    </span>
                  </span>
                </div>
                {modelApiTestResult.sentContextSummary ? (
                  <div className="pa-row" aria-label="实际发送上下文摘要">
                    <span>
                      实际发送上下文摘要：
                      <span className="pa-mono">{modelApiTestResult.sentContextSummary}</span>
                    </span>
                  </div>
                ) : null}
              </section>
            ) : null}

            <div className="pa-onboarding-cta-row">
              <button
                ref={testModelApiButtonRef}
                type="button"
                className={builtinUnlocked ? 'pa-btn' : 'pa-btn pa-btn-primary'}
                disabled={apiTesting}
                onClick={onTestModelApi}
              >
                {apiTesting ? '正在测试连接与工具往返…' : '测试连接'}
              </button>
              <button
                type="button"
                className={builtinUnlocked ? 'pa-btn pa-btn-primary' : 'pa-btn'}
                disabled={!builtinUnlocked}
                onClick={onStartBuiltinModeling}
              >
                开始建模
              </button>
            </div>
          </section>
        ) : null}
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
