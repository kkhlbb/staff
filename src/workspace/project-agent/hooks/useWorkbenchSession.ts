import { useCallback, useEffect, useRef, useState } from 'react'
import type { ElectronTransport } from '../../../transport/electronTransport'
import type { ChatEngineId } from '../../../transport/types'
import type {
  M1ConnectionStatusSnapshot,
  M1ExternalActivityItem,
  M1SelectedObjectRef,
  M1TaskbookReference,
} from '../m1WorkbenchBridge'
import {
  createInitialM2CanvasState,
  type M2PreviewSnapshot,
  type M2SidebarSection,
  type M2ViewMode,
} from '../m2WorkbenchBridge'
import type {
  M3FormalVersionItem,
  M3MigrationReport,
  M3OpenExternalProjectResult,
  M3ReopenRestoreStatus,
  M3UncommittedDraftItem,
} from '../m3WorkbenchBridge'
import type {
  WorkbenchChatMessage,
  WorkbenchTracker,
} from '../workbenchHelpers'
import { useAssemblyViewport } from './useAssemblyViewport'
import { useAgentConnection } from './useAgentConnection'
import { mapLocalAgentIdToCliEngine, useChatComposer } from './useChatComposer'
import {
  useProjectAuthority,
  type DesktopProjectOpenForAuthResult,
} from './useProjectAuthority'
import { useProjectSwitching } from './useProjectSwitching'
import { useReviewAndCommit } from './useReviewAndCommit'
import { useWorkbenchEvents } from './useWorkbenchEvents'
import { useShellFocusRecovery, useWorkbenchShell, type OnboardingStep } from './useWorkbenchShell'

export type { DesktopProjectOpenForAuthResult, OnboardingStep }

export interface UseWorkbenchSessionOptions {
  readonly transport: ElectronTransport
  readonly initialProjectId: string
  readonly initialProjectName: string
  readonly initialProjectPath?: string | null
  readonly initialBaseRevision: string | null
  readonly initialDraftRevision: string | null
  readonly desktopBoundProjectId?: string | null
  readonly onCliAssemblyRefresh?: () => void | Promise<void>
  readonly onRequestDesktopProjectForReadonlyAuth?: (
    requestedProjectId: string,
  ) => Promise<DesktopProjectOpenForAuthResult>
  readonly autoRequestReadonlyAuth?: boolean
  readonly onAutoReadonlyAuthConsumed?: () => void
  readonly availableObjectsProp?: readonly M1SelectedObjectRef[]
  readonly availableTaskbooksProp?: readonly M1TaskbookReference[]
  readonly initialConnectionSnapshot?: Partial<M1ConnectionStatusSnapshot>
  readonly initialActivities: readonly M1ExternalActivityItem[]
  readonly initialMessages: readonly WorkbenchChatMessage[]
  readonly initialShowOnboarding: boolean
  readonly initialOnboardingStep?: OnboardingStep
  readonly initialPreviewSnapshot?: Partial<M2PreviewSnapshot>
  readonly initialViewMode?: M2ViewMode
  readonly initialSidebarSection: M2SidebarSection
  readonly initialShowCompletionView: boolean
  readonly initialFormalVersions?: readonly M3FormalVersionItem[]
  readonly initialUncommittedDrafts?: readonly M3UncommittedDraftItem[]
  readonly initialRestoreStatus: M3ReopenRestoreStatus | null
  readonly initialMigrationReport: M3MigrationReport | null
  readonly forceNarrowViewport?: boolean
  readonly clipboardWriter?: (text: string) => Promise<void> | void
}

/**
 * Thin orchestrator/facade for the workbench session lifecycle.
 * Composes focused domain hooks while preserving the exact backward-compatible return shape.
 */
export function useWorkbenchSession({
  transport,
  initialProjectId,
  initialProjectName,
  initialProjectPath = null,
  initialBaseRevision,
  initialDraftRevision,
  desktopBoundProjectId,
  onCliAssemblyRefresh,
  onRequestDesktopProjectForReadonlyAuth,
  autoRequestReadonlyAuth = false,
  onAutoReadonlyAuthConsumed,
  availableObjectsProp,
  availableTaskbooksProp,
  initialConnectionSnapshot,
  initialActivities,
  initialMessages,
  initialShowOnboarding,
  initialOnboardingStep = 'project',
  initialPreviewSnapshot,
  initialViewMode,
  initialSidebarSection,
  initialShowCompletionView,
  initialFormalVersions,
  initialUncommittedDrafts,
  initialRestoreStatus,
  initialMigrationReport,
  forceNarrowViewport,
  clipboardWriter,
}: UseWorkbenchSessionOptions) {
  const probe = transport.probes.m1
  const connUxProbe = transport.probes.connUx

  const resolvedInitialProjectId = initialConnectionSnapshot?.projectId ?? initialProjectId
  const resolvedInitialProjectName = initialConnectionSnapshot?.projectName ?? initialProjectName
  const resolvedInitialBaseRevision =
    initialConnectionSnapshot?.baseRevision !== undefined
      ? initialConnectionSnapshot.baseRevision
      : initialBaseRevision
  const resolvedInitialDraftRevision =
    initialConnectionSnapshot?.draftRevision !== undefined
      ? initialConnectionSnapshot.draftRevision
      : initialDraftRevision

  const [projectId, setProjectId] = useState(resolvedInitialProjectId)
  const [projectName, setProjectName] = useState(resolvedInitialProjectName)
  const [baseRevision, setBaseRevision] = useState<string | null>(resolvedInitialBaseRevision)
  const [draftRevision, setDraftRevision] = useState<string | null>(resolvedInitialDraftRevision)
  const [hasRealRequirementsContext, setHasRealRequirementsContext] = useState<boolean>(
    () => initialPreviewSnapshot?.requirements !== undefined,
  )
  const [discardedStaleCount, setDiscardedStaleCount] = useState(0)

  const trackerRef = useRef<WorkbenchTracker>({
    mounted: true,
    projectId: resolvedInitialProjectId,
    draftRevision: resolvedInitialDraftRevision,
    scopeEpoch: 1,
    writerEpoch: initialConnectionSnapshot?.writerEpoch ?? 0,
    strictEpochGuard: false,
    strictEpochGuardByProject: {},
    requestSeq: 0,
    modelApiTestEpoch: 0,
    detectLocalAgentsEpoch: 0,
    registerLocalAgentEpoch: 0,
    modelListFetchEpoch: 0,
    commitRequestEpoch: 0,
    switchProjectEpoch: 0,
    takeoverRequestEpoch: 0,
    readonlyAuthGeneration: 0,
    readonlyAuthRequestEpoch: 0,
    retryDrawingEpoch: 0,
    drawingFailureGeneration: initialPreviewSnapshot?.drawingFailure ? 1 : 0,
    drawingStateGeneration:
      initialPreviewSnapshot?.drawingFailure || initialPreviewSnapshot?.drawing?.status === 'ready'
        ? 1
        : 0,
    undoRequestEpoch: 0,
    migrationRequestEpoch: 0,
    activeChatRequestId: null,
    activeTestRequestId: null,
    lastEventSequence: 0,
  })

  useEffect(() => {
    const tracker = trackerRef.current
    tracker.mounted = true
    return () => {
      tracker.mounted = false
    }
  }, [])

  useEffect(() => {
    trackerRef.current.draftRevision = draftRevision
  }, [draftRevision])

  const allocateRequestId = useCallback((prefix: string): string => {
    const tracker = trackerRef.current
    tracker.requestSeq += 1
    return `${prefix}-e${tracker.scopeEpoch}-r${tracker.requestSeq}`
  }, [])
  const incrementDiscardedStale = useCallback(() => setDiscardedStaleCount((c) => c + 1), [])
  const markHasRealRequirementsContext = useCallback(() => setHasRealRequirementsContext(true), [])

  const { bindStructureControl, ...shellPublic } = useWorkbenchShell({
    initialShowOnboarding,
    initialOnboardingStep,
    initialSidebarSection,
    initialSidebarTab:
      initialConnectionSnapshot?.source === 'model-api' && initialActivities.length === 0
        ? 'builtin'
        : 'external',
  })

  const getApiModelRef = useRef<() => string>(() => '')
  const onTakeoverSucceededRef = useRef<() => void>(() => {})
  const onExternalProjectOpenedRef = useRef<(opened: M3OpenExternalProjectResult) => void>(() => {})
  const selectChatEngineRef = useRef<(engineId: ChatEngineId) => void>(() => {})

  const {
    setConnectionState,
    setConnectionSource,
    setClientName,
    setWriterEpoch,
    setScopeEpoch,
    subscriptionRetryNonce,
    setTakeoverNotice,
    applyConnectionSnapshot,
    syncScopeEpochFromAuthError,
    receiveExternalProjectNotification,
    resetForProjectSwitch: resetAuthority,
    ...authorityPublic
  } = useProjectAuthority({
    transport,
    trackerRef,
    initialConnectionSnapshot,
    draftRevision,
    desktopBoundProjectId,
    onRequestDesktopProjectForReadonlyAuth,
    autoRequestReadonlyAuth,
    onAutoReadonlyAuthConsumed,
    allocateRequestId,
    setBaseRevision,
    setDraftRevision,
    setProjectName,
    setPreviewMessage: shellPublic.setPreviewMessage,
    onDiscardedStale: incrementDiscardedStale,
    getApiModelRef,
    onTakeoverSucceededRef,
    onExternalProjectOpenedRef,
  })

  const viewport = useAssemblyViewport({
    transport,
    trackerRef,
    projectId,
    initialBaseRevision: resolvedInitialBaseRevision,
    initialDraftRevision: resolvedInitialDraftRevision,
    initialPreviewSnapshot,
    initialViewMode,
    availableObjectsProp,
    forceNarrowViewport,
    scopeEpoch: authorityPublic.scopeEpoch,
    subscriptionRetryNonce,
    allocateRequestId,
    onDraftRevisionUpdated: setDraftRevision,
    onHasRealRequirementsContext: markHasRealRequirementsContext,
    onDiscardedStale: incrementDiscardedStale,
    onSwitchSidebarSection: shellPublic.setSidebarSection,
  })

  useEffect(() => {
    bindStructureControl(viewport.structureOpen, viewport.setStructureOpen)
  }, [bindStructureControl, viewport.structureOpen, viewport.setStructureOpen])

  const {
    setObjectRefCopyFeedback,
    setApiTesting,
    resetForProjectSwitch: resetAgentConnection,
    ...agentPublic
  } = useAgentConnection({
    transport,
    trackerRef,
    projectId,
    showOnboarding: shellPublic.showOnboarding,
    onboardingChoice: shellPublic.onboardingChoice,
    connectionState: authorityPublic.connectionState,
    connectionSource: authorityPublic.connectionSource,
    allocateRequestId,
    applyConnectionSnapshot,
    syncScopeEpochFromAuthError,
    setConnectionSource,
    setConnectionState,
    setClientName,
    setSkippedConnection: shellPublic.setSkippedConnection,
    onDiscardedStale: incrementDiscardedStale,
    testModelApiButtonRef: shellPublic.testModelApiButtonRef,
    clipboardWriter,
    onLocalAgentRegistered: (agentId, agentName) => {
      const cliEngine = mapLocalAgentIdToCliEngine(agentId)
      if (cliEngine) {
        selectChatEngineRef.current(cliEngine)
        setConnectionSource('local-agent')
        setClientName(agentName)
      }
    },
  })

  const {
    setCommitPending,
    resetForProjectSwitch: resetReview,
    ...reviewPublic
  } = useReviewAndCommit({
    transport,
    trackerRef,
    projectId,
    projectName,
    baseRevision,
    draftRevision,
    resolvedInitialProjectName,
    resolvedInitialBaseRevision,
    resolvedInitialDraftRevision,
    initialShowCompletionView,
    initialFormalVersions,
    initialUncommittedDrafts,
    initialRestoreStatus,
    initialMigrationReport,
    canvasState: viewport.canvasState,
    setCanvasState: viewport.setCanvasState,
    setBaseRevision,
    setDraftRevision,
    allocateRequestId,
    onDiscardedStale: incrementDiscardedStale,
  })

  const handleCliProjectUpdated = useCallback(() => {
    const tracker = trackerRef.current
    const capturedProjectId = tracker.projectId
    shellPublic.setPreviewMessage('CLI 已更新项目，正在同步最新模型与预览…')
    if (onCliAssemblyRefresh) {
      void Promise.resolve(onCliAssemblyRefresh())
        .then(() => {
          if (tracker.mounted && tracker.projectId === capturedProjectId) {
            shellPublic.setPreviewMessage('已同步 CLI 的最新 3D 模型与仿真结果。')
          }
        })
        .catch(() => {
          // Keep current state on transient refresh error
        })
    }
    if (!transport.probes.m2.capabilities.previewSnapshot) {
      return
    }
    void transport
      .getPreviewSnapshot({
        projectId: capturedProjectId,
        revision: tracker.draftRevision ?? undefined,
      })
      .then((res) => {
        if (!tracker.mounted || tracker.projectId !== capturedProjectId || !res.ok) {
          return
        }
        const snapshot = res.value
        if (snapshot.requirements && snapshot.requirements.length > 0) {
          markHasRealRequirementsContext()
        }
        viewport.setCanvasState((prev) => {
          const hydrated = createInitialM2CanvasState({
            projectId: capturedProjectId,
            initialDraftRevision: snapshot.currentRevision ?? tracker.draftRevision ?? null,
            initialBaseRevision: baseRevision,
            initialPreviewSnapshot: snapshot,
            initialViewMode: prev.viewMode,
          })
          return {
            ...hydrated,
            camera: prev.camera,
            drawingViewport: prev.drawingViewport,
            lastEventSequence: Math.max(prev.lastEventSequence, hydrated.lastEventSequence),
          }
        })
        if (snapshot.currentRevision && /^draft/i.test(snapshot.currentRevision)) {
          setDraftRevision(snapshot.currentRevision)
        }
        shellPublic.setPreviewMessage('已同步 CLI 的最新项目变更。')
      })
      .catch(() => {
        // Keep current canvas state on transient refresh error
      })
  }, [transport, baseRevision, markHasRealRequirementsContext, onCliAssemblyRefresh, shellPublic, viewport])

  const {
    setActivities,
    setMessages,
    setChatPending,
    resetForProjectSwitch: resetChat,
    ...chatPublic
  } = useChatComposer({
    transport,
    trackerRef,
    projectId,
    projectName,
    projectPath: initialProjectPath,
    draftRevision,
    initialConnectionSource: initialConnectionSnapshot?.source,
    builtinUnlocked: agentPublic.builtinUnlocked,
    hasRealRequirementsContext,
    canvasState: viewport.canvasState,
    selectedObject: viewport.selectedObject,
    availableTaskbooksProp,
    initialPreviewSnapshot,
    initialActivities,
    initialMessages,
    allocateRequestId,
    syncScopeEpochFromAuthError,
    setDraftRevision,
    setConnectionState,
    setSidebarSection: shellPublic.setSidebarSection,
    setSidebarTab: shellPublic.setSidebarTab,
    setShowCompletionView: reviewPublic.setShowCompletionView,
    setCommitFeedback: reviewPublic.setCommitFeedback,
    setContextActionFeedback: viewport.setContextActionFeedback,
    setObjectRefCopyFeedback,
    onCliProjectUpdated: handleCliProjectUpdated,
    onDiscardedStale: incrementDiscardedStale,
    chatInputRef: shellPublic.chatInputRef,
    retryChatButtonRef: shellPublic.retryChatButtonRef,
    clipboardWriter,
  })

  useEffect(() => {
    selectChatEngineRef.current = chatPublic.selectChatEngine
  }, [chatPublic.selectChatEngine])

  const handleConnectAndStartChat = useCallback(
    (engineId: ChatEngineId) => {
      chatPublic.selectChatEngine(engineId)
      if (engineId === 'model-api') {
        setConnectionSource('model-api')
      } else {
        const matched = chatPublic.cliAgents.find((a) => a.id === engineId)
        setConnectionSource('local-agent')
        setClientName(matched?.label ?? engineId)
        if (matched?.installed) {
          setConnectionState('connected')
        }
      }
      shellPublic.setSidebarSection('conversation')
      shellPublic.setSidebarTab('builtin')
      shellPublic.setConnectionPopoverOpen(false)
      shellPublic.setShowOnboarding(false)
      queueMicrotask(() => {
        shellPublic.chatInputRef.current?.focus()
      })
    },
    [chatPublic, setConnectionSource, setClientName, setConnectionState, shellPublic],
  )

  useWorkbenchEvents({
    transport,
    trackerRef,
    projectId,
    scopeEpoch: authorityPublic.scopeEpoch,
    subscriptionRetryNonce,
    applyConnectionSnapshot,
    syncScopeEpochFromAuthError,
    setBaseRevision,
    setDraftRevision,
    setWriterEpoch,
    setConnectionState,
    setClientName,
    setActivities,
    setMessages,
    setCanvasState: viewport.setCanvasState,
    onDiscardedStale: incrementDiscardedStale,
    onExternalProjectNotification: receiveExternalProjectNotification,
  })

  const {
    resetProjectScopedStateForSwitch,
    ...projectSwitchPublic
  } = useProjectSwitching({
    trackerRef,
    connectionSource: authorityPublic.connectionSource,
    setProjectId,
    setProjectName,
    setBaseRevision,
    setDraftRevision,
    setHasRealRequirementsContext,
    setScopeEpoch,
    setSkippedConnection: shellPublic.setSkippedConnection,
    setShowOnboarding: shellPublic.setShowOnboarding,
    setTakeoverNotice,
    resetAgentConnection,
    resetAuthority,
    resetChat,
    resetReview,
    resetViewport: viewport.resetViewportForProjectSwitch,
  })

  useEffect(() => {
    getApiModelRef.current = () => agentPublic.apiModel
    onTakeoverSucceededRef.current = () => {
      setChatPending(false)
      setApiTesting(false)
      setCommitPending(false)
    }
    onExternalProjectOpenedRef.current = (opened) => {
      resetProjectScopedStateForSwitch({
        nextProjectId: opened.projectId,
        nextProjectName: opened.projectName,
        nextBaseRevision: opened.baseRevision,
        nextDraftRevision: opened.draftRevision,
        nextPreviewSnapshot: opened.previewSnapshot,
        nextFormalVersions: opened.formalVersions,
        nextUncommittedDrafts: opened.uncommittedDrafts,
        nextRestoreStatus: opened.restoreStatus ?? null,
        nextMigrationReport: opened.migrationReport ?? null,
      })
    }
  }, [
    agentPublic.apiModel,
    setChatPending,
    setApiTesting,
    setCommitPending,
    resetProjectScopedStateForSwitch,
  ])

  const showDisconnectBanner =
    authorityPublic.connectionState === 'disconnected' &&
    (authorityPublic.connectionSource !== 'none' ||
      draftRevision !== null ||
      chatPublic.activities.length > 0 ||
      chatPublic.messages.length > 0 ||
      initialConnectionSnapshot?.connectionState === 'disconnected')

  useShellFocusRecovery(
    {
      showDisconnectBanner,
      takeoverPending: authorityPublic.takeoverPending,
      drawingFailure: viewport.canvasState.drawingFailure,
      drawingFailureGeneration: viewport.canvasState.drawingFailureGeneration,
      retryDrawingFailureSeq: viewport.retryDrawingFailureSeq,
      retryDrawingPending: viewport.retryDrawingPending,
    },
    {
      reconnectButtonRef: shellPublic.reconnectButtonRef,
      retryDrawingButtonRef: shellPublic.retryDrawingButtonRef,
    },
  )

  const workflowStep: 1 | 2 | 3 = shellPublic.showOnboarding
    ? 1
    : reviewPublic.showCompletionView || reviewPublic.hasSaveableResult
      ? 3
      : authorityPublic.connectionState === 'connected' ||
          agentPublic.builtinUnlocked ||
          shellPublic.skippedConnection
        ? 2
        : 1

  const compactConnectionLabel =
    authorityPublic.connectionSource === 'local-agent'
      ? authorityPublic.clientName
        ? `本地 Agent · ${authorityPublic.clientName}`
        : '本地 Agent'
      : authorityPublic.connectionSource === 'model-api'
        ? agentPublic.apiModel.trim()
          ? `模型 API · ${agentPublic.apiModel.trim()}`
          : '模型 API'
        : shellPublic.skippedConnection
          ? '本地浏览'
          : '未连接'

  return {
    probe,
    connUxProbe,
    viewport,
    projectId,
    projectName,
    baseRevision,
    draftRevision,
    workflowStep,
    compactConnectionLabel,
    showDisconnectBanner,
    discardedStaleCount,
    handleConnectAndStartChat,
    ...shellPublic,
    ...authorityPublic,
    ...agentPublic,
    ...projectSwitchPublic,
    ...chatPublic,
    ...reviewPublic,
  }
}
