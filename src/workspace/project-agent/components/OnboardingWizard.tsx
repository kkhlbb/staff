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
  formatAuthorizationLabel,
  formatClientConnectionLabel,
  getAuthorizationTone,
  getClientConnectionTone,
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
 * - Step 1: Create/open `.cunlian` project, import STEP assembly, or pick a built-in template
 * - Step 2: Connect Local Agent (MCP) or Built-in Model API (optional, with direct workbench entry)
 */
export function OnboardingWizard({
  onboardingStep,
  onChangeStep,
  onboardingChoice,
  onSelectChoice,
  onClose,
  canDismissOnboarding = false,
  hasSelectedProject = false,
  projectId,
  projectName,
  baseRevision,
  draftRevision,
  projectActionPending = null,
  projectActionFeedback = null,
  onNewProject,
  onOpenProjectFile,
  onImportStep,
  onSelectTemplate,
  hasLocalAgentInstallInfo,
  hasConnectionStatus,
  hasDetectLocalAgents,
  hasModelApiTest,
  detectingLocalAgents,
  localAgentDetectCompleted,
  localAgentDetectError,
  sortedDetectedLocalAgents,
  registeringAgentId,
  registerFeedback,
  localAgentConfig,
  statusChecking,
  connectionState,
  clientName,
  authorizationState,
  writerOwner,
  readonlyAuthPending,
  takeoverPending,
  localAgentCopyFeedback,
  localAgentNotice,
  readonlyAuthNotice = null,
  readonlyAuthError = null,
  takeoverNotice = null,
  takeoverError = null,
  onDetectLocalAgents,
  onRegisterLocalAgent,
  onCopyLocalAgent,
  onRefreshConnectionStatus,
  onRequestReadonlyAuthorization,
  onTakeoverForLocalAgent,
  onEnterWorkbenchExternal,
  cliAgents = [],
  activeChatEngine,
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
  localProjects,
  recentProjects = [],
  onSkipDirectlyToWorkbench,
  onOpenLocalProject,
  onOpenRecentProject,
  feature3dAssemblyM1 = false,
  feature3dPending = false,
  onToggleFeature3dAssemblyM1,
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
                ? '第 1 步：新建或打开项目'
                : '第 2 步：连接本地 Agent 或模型 API（可选）'}
            </h2>
            <p className="pa-muted">
              {onboardingStep === 'project'
                ? '先新建或打开 .cunlian 项目、导入 STEP 装配体，或从下方选择内置示例模板。'
                : '项目已就绪。您可接入本地 Agent、配置模型 API，或暂不连接直接进入工作台。'}
            </p>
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

        {/* 2-Step Quiet Progress Indicator */}
        <nav className="pa-onboarding-stepper" aria-label="引导步骤">
          <button
            type="button"
            data-testid="onboarding-stepper-project"
            className={`pa-onboarding-step-pill ${onboardingStep === 'project' ? 'pa-onboarding-step-pill-active' : 'pa-onboarding-step-pill-done'}`}
            aria-current={onboardingStep === 'project' ? 'step' : undefined}
            onClick={() => onChangeStep('project')}
          >
            <span className="pa-onboarding-step-num pa-mono">01</span>
            <span>选择或新建项目</span>
          </button>
          <span className="pa-onboarding-step-arrow pa-mono" aria-hidden="true">
            /
          </span>
          <button
            type="button"
            data-testid="onboarding-stepper-connect"
            className={`pa-onboarding-step-pill ${onboardingStep === 'connect' ? 'pa-onboarding-step-pill-active' : ''}`}
            aria-current={onboardingStep === 'connect' ? 'step' : undefined}
            disabled={!hasSelectedProject}
            title={!hasSelectedProject ? '请先在第 1 步选择或新建项目' : undefined}
            onClick={() => {
              if (hasSelectedProject) {
                onChangeStep('connect')
              }
            }}
          >
            <span className="pa-onboarding-step-num pa-mono">02</span>
            <span>连接 Agent 或模型 API</span>
          </button>
        </nav>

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
                <span className="pa-muted">
                  创建新的 <span className="pa-mono">.cunlian</span> 装配项目。
                </span>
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
                <span className="pa-muted">
                  从本机打开已有 <span className="pa-mono">.cunlian</span> 文件。
                </span>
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
                <span className="pa-muted">
                  导入 <span className="pa-mono">.step / .stp / .stl</span> 模型并创建项目。
                </span>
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

            {/* Built-in Templates (Compact single-click list) */}
            <section className="pa-card pa-onboarding-step-card" aria-label="本地项目与示例">
              <div className="pa-header">
                <h3 className="pa-title">内置示例模板</h3>
                <span className="pa-muted pa-mono">{localProjects.length} 项</span>
              </div>
              {localProjects.length === 0 ? (
                <p className="pa-muted">暂无本地项目与示例</p>
              ) : (
                <ul className="pa-list" aria-label="内置示例模板列表">
                  {localProjects.map((item) => (
                    <li key={item.projectId}>
                      <button
                        type="button"
                        data-testid={`onboarding-template-item-${item.projectId}`}
                        className="pa-pm-item"
                        aria-label={`打开模板 ${item.projectName}`}
                        onClick={() => onSelectTemplate(item)}
                      >
                        <span className="pa-row">
                          <strong>{item.projectName}</strong>
                          {item.isSample ? (
                            <span className="pa-pill pa-tone-action">示例</span>
                          ) : null}
                        </span>
                        <span className="pa-pm-k pa-mono">
                          {item.summary ?? item.projectId}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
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
                上一步：更换项目
              </button>
            </section>

            {/* 2 Primary Connection Choice Cards */}
            <div className="pa-onboarding-options-two" role="group" aria-label="连接入口选项">
              <button
                type="button"
                className={`pa-option-card ${effectiveConnectChoice === 'local-agent' ? 'pa-option-card-active' : ''}`}
                aria-pressed={effectiveConnectChoice === 'local-agent'}
                onClick={() => onSelectChoice('local-agent')}
              >
                <div className="pa-row">
                  <strong>⌘ 连接本地 Agent（MCP）</strong>
                  <span className="pa-pill pa-tone-pass">推荐</span>
                </div>
                <span className="pa-muted">
                  一键接入 Claude Code / Codex / Cursor 等本地客户端，零密钥外发，正式提交保留人工确认。
                </span>
              </button>

              <button
                type="button"
                className={`pa-option-card ${effectiveConnectChoice === 'model-api' ? 'pa-option-card-active' : ''}`}
                aria-pressed={effectiveConnectChoice === 'model-api'}
                onClick={() => onSelectChoice('model-api')}
              >
                <div className="pa-row">
                  <strong>◈ 使用模型 API</strong>
                </div>
                <span className="pa-muted">
                  配置 DeepSeek / OpenAI / Ollama 等兼容接口，直接在右侧控制台对话建模。
                </span>
              </button>
            </div>

            {/* Expanded Step for Selected Card ONLY */}
            {effectiveConnectChoice === 'local-agent' ? (
          <section className="pa-card pa-onboarding-step-card" aria-label="连接本地 Agent 配置">
            {!hasLocalAgentInstallInfo || !hasConnectionStatus ? (
              <div className="pa-notice" role="alert">
                后端尚未接线/不可用（缺失方法：
                <span className="pa-mono">
                  {[
                    !hasLocalAgentInstallInfo ? 'getM1LocalAgentInstallInfo' : null,
                    !hasConnectionStatus ? 'getM1ConnectionStatus' : null,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </span>
                ）。下方展示默认配置模板，不会伪造已连接状态。
              </div>
            ) : null}

            {/* Direct CLI Chat Engines: 1-click enter workbench & start talking */}
            {cliAgents.length > 0 && onConnectAndStartCliChat ? (
              <div className="pa-step-block" data-testid="onboarding-cli-engines">
                <div className="pa-header">
                  <span className="pa-card-label">直连本地 CLI 引擎 · 进入即对话</span>
                  <span className="pa-muted pa-mono">
                    {cliAgents.filter((a) => a.installed).length}/{cliAgents.length} 已安装
                  </span>
                </div>
                <ul className="pa-agent-list" aria-label="本地 CLI 引擎列表">
                  {cliAgents.map((agent) => (
                    <li
                      key={agent.id}
                      className={
                        agent.installed ? 'pa-agent-item' : 'pa-agent-item pa-agent-item-muted'
                      }
                    >
                      <div className="pa-agent-item-info">
                        <div className="pa-row">
                          <span className="pa-agent-item-name">{agent.label}</span>
                          <span
                            className={
                              agent.installed
                                ? 'pa-pill pa-tone-pass'
                                : 'pa-pill pa-tone-muted'
                            }
                          >
                            {agent.installed ? '已安装' : '未安装'}
                          </span>
                          {activeChatEngine === agent.id ? (
                            <span className="pa-pill pa-tone-action">当前引擎</span>
                          ) : null}
                        </div>
                        <span className="pa-agent-item-meta pa-mono">
                          {agent.installed && agent.binaryPath
                            ? agent.binaryPath
                            : agent.installHint}
                        </span>
                      </div>
                      <button
                        type="button"
                        data-testid={`onboarding-start-cli-${agent.id}`}
                        className={
                          agent.installed
                            ? 'pa-btn pa-btn-primary pa-btn-sm'
                            : 'pa-btn pa-btn-sm'
                        }
                        aria-label={`使用 ${agent.label} 开始对话`}
                        onClick={() => onConnectAndStartCliChat(agent.id)}
                      >
                        {agent.installed ? '连接并开始对话' : '选择并查看提示'}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {/* Step 1: One-click Local Agent Auto-Detection & Registration */}
            <div className="pa-step-block">
              <div className="pa-header">
                <span className="pa-card-label">第 1 步 · 一键配置本地 Agent 客户端</span>
                <button
                  type="button"
                  className="pa-btn pa-btn-ghost pa-btn-sm"
                  disabled={detectingLocalAgents || !hasDetectLocalAgents}
                  onClick={onDetectLocalAgents}
                >
                  {detectingLocalAgents ? '检测中…' : '刷新检测'}
                </button>
              </div>

              {!hasDetectLocalAgents ? (
                <div className="pa-notice" role="status">
                  本地 Agent 自动检测尚未接线/不可用，请展开下方「其他客户端 / 手动复制 MCP 配置」完成配置。
                </div>
              ) : detectingLocalAgents && !localAgentDetectCompleted ? (
                <p className="pa-muted" role="status">
                  正在检测本机已安装的 Agent 客户端…
                </p>
              ) : localAgentDetectError ? (
                <div className="pa-danger-box" role="alert">
                  <span>{localAgentDetectError}</span>
                </div>
              ) : (
                <>
                  {sortedDetectedLocalAgents.detected.length > 0 ? (
                    <ul className="pa-agent-list" aria-label="已检测到的本地 Agent 列表">
                      {sortedDetectedLocalAgents.detected.map((agent) => (
                        <li key={agent.id} className="pa-agent-item">
                          <div className="pa-agent-item-info">
                            <div className="pa-row">
                              <span className="pa-agent-item-name">{agent.name}</span>
                              <span className="pa-muted">
                                {agent.method === 'cli' ? 'CLI' : '配置文件'}
                              </span>
                            </div>
                            {agent.detail || agent.configPath ? (
                              <span className="pa-agent-item-meta pa-mono">
                                {agent.detail ?? agent.configPath}
                              </span>
                            ) : null}
                          </div>
                          {agent.configured ? (
                            <span className="pa-pill pa-tone-pass">已配置 ✓</span>
                          ) : (
                            <button
                              type="button"
                              className="pa-btn pa-btn-primary pa-btn-sm"
                              disabled={registeringAgentId === agent.id}
                              aria-label={`一键配置连接 ${agent.name}`}
                              onClick={() => onRegisterLocalAgent(agent)}
                            >
                              {registeringAgentId === agent.id ? '配置中…' : '一键配置连接'}
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="pa-muted" role="status">
                      暂未在本机检测到支持的 Agent 客户端，请展开下方手动复制 MCP 配置。
                    </p>
                  )}

                  {sortedDetectedLocalAgents.undetected.length > 0 ? (
                    <details className="pa-inline-details">
                      <summary className="pa-muted">
                        未检测到的其他支持客户端（{sortedDetectedLocalAgents.undetected.length}）
                      </summary>
                      <div className="pa-details-body">
                        <ul className="pa-agent-list" aria-label="未检测到的本地 Agent 列表">
                          {sortedDetectedLocalAgents.undetected.map((agent) => (
                            <li key={agent.id} className="pa-agent-item pa-agent-item-muted">
                              <div className="pa-agent-item-info">
                                <span className="pa-agent-item-name">{agent.name}</span>
                                {agent.detail ? (
                                  <span className="pa-agent-item-meta">{agent.detail}</span>
                                ) : null}
                              </div>
                              <span className="pa-pill pa-tone-muted">未检测到</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </details>
                  ) : null}
                </>
              )}

              {registerFeedback ? (
                <div
                  className={registerFeedback.ok ? 'pa-pass-box' : 'pa-danger-box'}
                  role={registerFeedback.ok ? 'status' : 'alert'}
                >
                  <strong>{registerFeedback.message}</strong>
                  {registerFeedback.ok && registerFeedback.requiresRestart ? (
                    <span>请重启 {registerFeedback.agentName} 以加载新配置。</span>
                  ) : null}
                  {registerFeedback.ok && registerFeedback.configPath ? (
                    <span className="pa-mono">配置文件：{registerFeedback.configPath}</span>
                  ) : null}
                  {registerFeedback.ok && registerFeedback.backupPath ? (
                    <span className="pa-mono">原配置备份：{registerFeedback.backupPath}</span>
                  ) : null}
                </div>
              ) : null}

              <details className="pa-inline-details pa-manual-mcp-details">
                <summary className="pa-muted">其他客户端 / 手动复制 MCP 配置</summary>
                <div className="pa-details-body">
                  <div className="pa-header">
                    <span className="pa-muted">手动复制 MCP JSON 配置片段</span>
                    <div className="pa-controls">
                      <button
                        type="button"
                        className="pa-btn pa-btn-sm"
                        onClick={() => onCopyLocalAgent(localAgentConfig.mcpConfigJson, 'MCP 配置')}
                      >
                        复制 MCP 配置
                      </button>
                    </div>
                  </div>
                  <pre className="pa-code-block pa-mono">{localAgentConfig.mcpConfigJson}</pre>
                  <details className="pa-inline-details">
                    <summary className="pa-muted">
                      查看自然语言连接说明与安装路径（{localAgentConfig.installPath}）
                    </summary>
                    <div className="pa-details-body">
                      <pre className="pa-code-block pa-mono">
                        {localAgentConfig.connectPrompt}
                      </pre>
                      <button
                        type="button"
                        className="pa-btn pa-btn-sm"
                        onClick={() => onCopyLocalAgent(localAgentConfig.connectPrompt, '连接说明')}
                      >
                        复制连接说明
                      </button>
                    </div>
                  </details>
                </div>
              </details>
            </div>

            {/* Step 2: Clearly Separated Client Connection & Project Authorization */}
            <div className="pa-step-block">
              <div className="pa-header">
                <span className="pa-card-label">第 2 步 · 确认连接与项目授权</span>
                <button
                  type="button"
                  className="pa-btn pa-btn-ghost pa-btn-sm"
                  disabled={statusChecking}
                  onClick={onRefreshConnectionStatus}
                >
                  {statusChecking ? '检测中…' : '检测连接状态'}
                </button>
              </div>

              <div className="pa-grid">
                <section className="pa-status-box" aria-label="客户端连接状态">
                  <span className="pa-card-label">客户端连接状态</span>
                  <div className="pa-row">
                    <span className={`pa-pill ${getClientConnectionTone(connectionState)}`}>
                      {formatClientConnectionLabel(connectionState, clientName)}
                    </span>
                    <span className="pa-muted pa-mono">{clientName ?? '未识别'}</span>
                  </div>
                </section>

                <section className="pa-status-box" aria-label="项目授权状态">
                  <span className="pa-card-label">项目授权状态</span>
                  <div className="pa-row">
                    <span className={`pa-pill ${getAuthorizationTone(authorizationState)}`}>
                      {formatAuthorizationLabel(authorizationState)}
                    </span>
                    {authorizationState === 'unauthorized' ? (
                      <button
                        type="button"
                        className="pa-btn pa-btn-sm pa-btn-active"
                        disabled={readonlyAuthPending}
                        onClick={onRequestReadonlyAuthorization}
                      >
                        {readonlyAuthPending ? '正在申请…' : '申请原生只读授权'}
                      </button>
                    ) : authorizationState === 'authorized-readonly' ? (
                      <button
                        type="button"
                        className="pa-btn pa-btn-sm pa-btn-active"
                        disabled={takeoverPending}
                        onClick={onTakeoverForLocalAgent}
                      >
                        {takeoverPending
                          ? '正在申请…'
                          : draftRevision === null
                            ? '申请原生写入权限'
                            : '申请原生写入 / 接管草稿'}
                      </button>
                    ) : (
                      <span className="pa-muted pa-mono">写入方：{writerOwner ?? '已就绪'}</span>
                    )}
                  </div>
                </section>
              </div>
            </div>

            {localAgentCopyFeedback ? (
              <p className="pa-muted" role="status">
                {localAgentCopyFeedback}
              </p>
            ) : null}
            {localAgentNotice ? (
              <div className="pa-notice" role="status">
                {localAgentNotice}
              </div>
            ) : null}
            {readonlyAuthNotice ? (
              <div className="pa-pass-box" role="status">
                <span>{readonlyAuthNotice}</span>
              </div>
            ) : null}
            {readonlyAuthError ? (
              <div className="pa-danger-box" role="alert">
                <span>{readonlyAuthError}</span>
              </div>
            ) : null}
            {takeoverNotice ? (
              <div className="pa-pass-box" role="status">
                <span>{takeoverNotice}</span>
              </div>
            ) : null}
            {takeoverError ? (
              <div className="pa-danger-box" role="alert">
                <span>{takeoverError}</span>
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
              {outgoingContextSummary.documentExcerpts.length === 0 ? (
                <p className="pa-muted">当前未附加任务书片段，仅发送项目基础摘要与最小工具探测请求。</p>
              ) : (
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
              )}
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

        {onToggleFeature3dAssemblyM1 ? (
          <section
            className="pa-disclosure-box"
            aria-label="三维装配与 GD&T / 柔性公差分析功能开关"
            data-testid="onboarding-feature-3d-section"
          >
            <label className="pa-row" style={{ cursor: 'pointer', alignItems: 'center' }}>
              <input
                type="checkbox"
                data-testid="onboarding-feature-3d-toggle"
                aria-label="启用三维装配与 GD&T / 柔性公差分析"
                checked={feature3dAssemblyM1}
                disabled={feature3dPending}
                onChange={(event) => onToggleFeature3dAssemblyM1(event.target.checked)}
              />
              <strong>三维装配与 GD&amp;T / 柔性公差分析</strong>
            </label>
            <p className="pa-muted">
              开启后立即可用 3D 装配、GD&amp;T 基准与公差标注、柔性变形仿真及报告导出，配置会自动持久保存。
            </p>
          </section>
        ) : null}

        {/* Bottom Actions: Step 2 enter-workbench or dismiss when opened from active workbench */}
        {(onboardingStep === 'connect' && hasSelectedProject) || canDismissOnboarding ? (
          <div className="pa-onboarding-skip-row">
            {onboardingStep === 'connect' && hasSelectedProject ? (
              <button
                type="button"
                data-testid="onboarding-skip-connect-btn"
                className="pa-btn pa-btn-sm"
                onClick={onSkipDirectlyToWorkbench}
              >
                暂不连接，进入工作台
              </button>
            ) : null}
            {canDismissOnboarding ? (
              <button
                type="button"
                className="pa-btn pa-btn-ghost pa-btn-sm"
                onClick={onClose}
              >
                取消 / 退出
              </button>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  )
}
