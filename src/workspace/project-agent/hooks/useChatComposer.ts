import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
} from 'react'
import type { ElectronTransport } from '../../../transport/electronTransport'
import type {
  ChatEngineId,
  CliAgentInfo,
  CliChatAttachment,
  CliChatEvent,
  CliEngineId,
} from '../../../transport/types'
import {
  formatSelectedObjectReference,
  MAX_M1_CHAT_ATTACHMENTS,
  type M1ClientConnectionState,
  type M1ConnectionSource,
  type M1ExternalActivityItem,
  type M1OutgoingContextSummary,
  type M1SelectedObjectRef,
  type M1TaskbookReference,
  type M1WorkbenchErrorPayload,
} from '../m1WorkbenchBridge'
import type {
  M2CanvasState,
  M2PreviewSnapshot,
  M2SidebarSection,
} from '../m2WorkbenchBridge'
import { isCompletionIntentPrompt } from '../m3WorkbenchBridge'
import { focusRecoveryElement } from '../focusRecovery'
import {
  callEvaluateAssemblyGeometry,
  callRunAssemblySolver,
  hasAssemblyRuntimeMethod,
} from '../assemblyRuntimeAdapter'
import {
  copyText,
  deriveTaskbooksFromRequirements,
  type SidebarTab,
  type WorkbenchChatMessage,
  type WorkbenchTracker,
} from '../workbenchHelpers'
import { useExternalActivities } from './useExternalActivities'

export interface CliToolStepItem {
  readonly id: string
  readonly toolName: string
  readonly toolStatus: 'running' | 'done' | 'error'
  readonly toolSummary?: string
}

export interface UnifiedChatMessage extends WorkbenchChatMessage {
  readonly engineId?: ChatEngineId
  readonly fileAttachments?: readonly CliChatAttachment[]
  readonly cliToolSteps?: readonly CliToolStepItem[]
  readonly streaming?: boolean
}

export const DEFAULT_CLI_AGENTS: readonly CliAgentInfo[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    installed: false,
    binaryPath: null,
    installHint: '请先安装 Claude Code CLI（npm i -g @anthropic-ai/claude-code）并确保 claude 在 PATH 中。',
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    installed: false,
    binaryPath: null,
    installHint: '请先安装 Antigravity CLI 并确保 agy / antigravity 在 PATH 中。',
  },
  {
    id: 'codex',
    label: 'Codex',
    installed: false,
    binaryPath: null,
    installHint: '请先安装 Codex CLI（npm i -g @openai/codex）并确保 codex 在 PATH 中。',
  },
  {
    id: 'dsh',
    label: 'DSH',
    installed: false,
    binaryPath: null,
    installHint: '请先安装 DSH CLI 并确保 dsh 在 PATH 中。',
  },
]

export function isCliEngineId(value: string): value is CliEngineId {
  return value === 'claude-code' || value === 'antigravity' || value === 'codex' || value === 'dsh'
}

export function mapLocalAgentIdToCliEngine(agentId: string): CliEngineId | null {
  const normalized = agentId.trim().toLowerCase()
  if (normalized === 'claude-code' || normalized === 'claude' || normalized === 'claude_code') {
    return 'claude-code'
  }
  if (normalized === 'antigravity' || normalized === 'agy') {
    return 'antigravity'
  }
  if (normalized === 'codex' || normalized === 'openai-codex') {
    return 'codex'
  }
  if (normalized === 'dsh') {
    return 'dsh'
  }
  return null
}

export function classifyAttachmentKind(fileName: string): CliChatAttachment['kind'] {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.pdf')) return 'taskbook-pdf'
  if (lower.endsWith('.step') || lower.endsWith('.stp')) return 'step'
  if (
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.webp')
  ) {
    return 'image'
  }
  return 'file'
}

export function formatAttachmentChipLabel(attachment: CliChatAttachment): string {
  if (attachment.kind === 'taskbook-pdf') return `任务书: ${attachment.name}`
  if (attachment.kind === 'step') return `模型: ${attachment.name}`
  if (attachment.kind === 'image') return `图片: ${attachment.name}`
  return `文件: ${attachment.name}`
}

function mergeDetectedCliAgents(detected: readonly CliAgentInfo[]): readonly CliAgentInfo[] {
  if (detected.length === 0) return DEFAULT_CLI_AGENTS
  const byId = new Map<CliEngineId, CliAgentInfo>()
  for (const fallback of DEFAULT_CLI_AGENTS) {
    byId.set(fallback.id, fallback)
  }
  for (const item of detected) {
    if (isCliEngineId(item.id)) {
      byId.set(item.id, item)
    }
  }
  return DEFAULT_CLI_AGENTS.map((fallback) => byId.get(fallback.id) ?? fallback)
}

export interface UseChatComposerOptions {
  readonly transport: ElectronTransport
  readonly trackerRef: MutableRefObject<WorkbenchTracker>
  readonly projectId: string
  readonly projectName: string
  readonly projectPath?: string | null
  readonly draftRevision: string | null
  readonly initialConnectionSource?: M1ConnectionSource
  readonly builtinUnlocked?: boolean
  readonly hasRealRequirementsContext: boolean
  readonly canvasState: M2CanvasState
  readonly selectedObject: M1SelectedObjectRef | null
  readonly availableTaskbooksProp?: readonly M1TaskbookReference[]
  readonly initialPreviewSnapshot?: Partial<M2PreviewSnapshot>
  readonly initialActivities: readonly M1ExternalActivityItem[]
  readonly initialMessages: readonly WorkbenchChatMessage[]
  readonly allocateRequestId: (prefix: string) => string
  readonly syncScopeEpochFromAuthError: (error: M1WorkbenchErrorPayload) => number | null
  readonly setDraftRevision: Dispatch<SetStateAction<string | null>>
  readonly setConnectionState?: Dispatch<SetStateAction<M1ClientConnectionState>>
  readonly setSidebarSection: Dispatch<SetStateAction<M2SidebarSection>>
  readonly setSidebarTab: Dispatch<SetStateAction<SidebarTab>>
  readonly setShowCompletionView: Dispatch<SetStateAction<boolean>>
  readonly setCommitFeedback: Dispatch<
    SetStateAction<{ readonly ok: boolean; readonly message: string } | null>
  >
  readonly setContextActionFeedback: (message: string | null) => void
  readonly setObjectRefCopyFeedback: Dispatch<SetStateAction<string | null>>
  readonly onCliProjectUpdated?: () => void
  readonly onDiscardedStale: () => void
  readonly chatInputRef: RefObject<HTMLTextAreaElement | null>
  readonly retryChatButtonRef: RefObject<HTMLButtonElement | null>
  readonly clipboardWriter?: (text: string) => Promise<void> | void
}

/**
 * Manages unified Local Agent CLI chat composer, file/taskbook attachments,
 * streaming CLI events, selected-object context, and external MCP activity timeline.
 */
export function useChatComposer({
  transport,
  trackerRef,
  projectId,
  projectName,
  projectPath = null,
  draftRevision,
  hasRealRequirementsContext,
  canvasState,
  selectedObject,
  availableTaskbooksProp,
  initialPreviewSnapshot,
  initialActivities,
  initialMessages,
  allocateRequestId,
  syncScopeEpochFromAuthError,
  setDraftRevision,
  setSidebarSection,
  setSidebarTab,
  setShowCompletionView,
  setCommitFeedback,
  setContextActionFeedback,
  setObjectRefCopyFeedback,
  onCliProjectUpdated,
  onDiscardedStale,
  chatInputRef,
  retryChatButtonRef,
  clipboardWriter,
}: UseChatComposerOptions) {
  const externalActivities = useExternalActivities({
    transport,
    trackerRef,
    initialActivities,
    syncScopeEpochFromAuthError,
    setDraftRevision,
    onDiscardedStale,
  })
  const { resetActivitiesForProjectSwitch, ...activitiesPublic } = externalActivities

  const [cliAgents, setCliAgents] = useState<readonly CliAgentInfo[]>(DEFAULT_CLI_AGENTS)
  const [cliAgentsLoaded, setCliAgentsLoaded] = useState(false)
  const [hasDetectedCliAgents, setHasDetectedCliAgents] = useState(transport.cliChatAvailable)
  const [activeChatEngine, setActiveChatEngineState] = useState<CliEngineId>('claude-code')
  const [chatNotice, setChatNotice] = useState<string | null>(null)
  const userSelectedEngineRef = useRef(false)
  const activeCliTurnIdRef = useRef<string | null>(null)
  const cliSessionIdsRef = useRef<Partial<Record<CliEngineId, string>>>({})
  const onCliProjectUpdatedRef = useRef(onCliProjectUpdated)

  useEffect(() => {
    onCliProjectUpdatedRef.current = onCliProjectUpdated
  }, [onCliProjectUpdated])

  const selectChatEngine = useCallback((engineId: ChatEngineId) => {
    if (!isCliEngineId(engineId)) return
    userSelectedEngineRef.current = true
    setActiveChatEngineState(engineId)
    setChatNotice(null)
  }, [])

  const refreshCliAgents = useCallback(async () => {
    const detected = await transport.detectCliAgents()
    if (!trackerRef.current.mounted) return
    const merged = mergeDetectedCliAgents(detected)
    setCliAgents(merged)
    setCliAgentsLoaded(true)
    if (detected.length > 0) {
      setHasDetectedCliAgents(true)
    }
    if (!userSelectedEngineRef.current) {
      const firstInstalled = merged.find((agent) => agent.installed)
      if (firstInstalled) {
        setActiveChatEngineState(firstInstalled.id)
      }
    }
  }, [transport, trackerRef])

  useEffect(() => {
    let active = true
    void transport
      .detectCliAgents()
      .then((detected) => {
        if (!active || !trackerRef.current.mounted) return
        const merged = mergeDetectedCliAgents(detected)
        setCliAgents(merged)
        setCliAgentsLoaded(true)
        if (detected.length > 0) {
          setHasDetectedCliAgents(true)
        }
        if (!userSelectedEngineRef.current) {
          const firstInstalled = merged.find((agent) => agent.installed)
          if (firstInstalled) {
            setActiveChatEngineState(firstInstalled.id)
          }
        }
      })
      .catch(() => {
        if (!active || !trackerRef.current.mounted) return
        setCliAgentsLoaded(true)
      })
    return () => {
      active = false
    }
  }, [transport, trackerRef])

  const selectedCliAgent = useMemo(
    () => cliAgents.find((a) => a.id === activeChatEngine) ?? null,
    [activeChatEngine, cliAgents],
  )

  const canSendWithActiveEngine = Boolean(selectedCliAgent?.installed)

  const availableTaskbooks: readonly M1TaskbookReference[] = useMemo(() => {
    if (availableTaskbooksProp !== undefined) return availableTaskbooksProp
    if (hasRealRequirementsContext) return deriveTaskbooksFromRequirements(canvasState.requirements)
    return []
  }, [availableTaskbooksProp, hasRealRequirementsContext, canvasState.requirements])

  const [attachedRefIds, setAttachedRefIds] = useState<readonly string[]>(() => {
    const initialRefs =
      availableTaskbooksProp !== undefined
        ? availableTaskbooksProp
        : initialPreviewSnapshot?.requirements !== undefined
          ? deriveTaskbooksFromRequirements(initialPreviewSnapshot.requirements)
          : []
    return initialRefs.length > 0 ? [initialRefs[0].refId] : []
  })
  const [attachedFiles, setAttachedFiles] = useState<readonly CliChatAttachment[]>([])
  const [includeSelectedInChat, setIncludeSelectedInChat] = useState(true)

  const [messages, setMessages] = useState<readonly UnifiedChatMessage[]>(initialMessages)
  const [chatInput, setChatInput] = useState('')
  const [chatPending, setChatPending] = useState(false)
  const [lastFailedTurn, setLastFailedTurn] = useState<{
    readonly engineId: CliEngineId
    readonly prompt: string
    readonly attachments: readonly M1TaskbookReference[]
    readonly fileAttachments: readonly CliChatAttachment[]
    readonly selectedObject: M1SelectedObjectRef | null
  } | null>(null)

  const attachedTaskbooks = useMemo(
    () => availableTaskbooks.filter((item) => attachedRefIds.includes(item.refId)),
    [availableTaskbooks, attachedRefIds],
  )

  const outgoingContextSummary: M1OutgoingContextSummary = useMemo(
    () => ({
      projectId,
      projectName,
      draftRevision,
      selectedObject: includeSelectedInChat ? selectedObject : null,
      documentExcerpts: attachedTaskbooks,
    }),
    [projectId, projectName, draftRevision, includeSelectedInChat, selectedObject, attachedTaskbooks],
  )

  // Subscribe to streaming CLI chat events
  useEffect(() => {
    const unsubscribe = transport.onCliChatEvent((event: CliChatEvent) => {
      if (!trackerRef.current.mounted) return
      if (event.type === 'session-id' && event.sessionId) {
        cliSessionIdsRef.current[event.engineId] = event.sessionId
        return
      }
      if (event.type === 'project-updated') {
        if (onCliProjectUpdatedRef.current) {
          onCliProjectUpdatedRef.current()
        } else {
          // Direct fallback when hook is used standalone without session orchestrator
          const activeProjectId = trackerRef.current.projectId
          void (async () => {
            const evalRes = hasAssemblyRuntimeMethod(transport, 'evaluateAssemblyGeometry')
              ? await callEvaluateAssemblyGeometry(transport, {
                  projectId: activeProjectId,
                  projectPath,
                })
              : null
            if (hasAssemblyRuntimeMethod(transport, 'runAssemblySolver')) {
              await callRunAssemblySolver(transport, {
                projectId: activeProjectId,
                projectPath,
                assembly: evalRes?.ok ? evalRes.assembly : undefined,
              })
            }
          })()
        }
        return
      }
      if (activeCliTurnIdRef.current !== event.turnId) {
        return
      }
      const assistantId = `assistant-${event.turnId}`
      if (event.type === 'text-delta') {
        const delta = event.text ?? ''
        if (!delta) return
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === assistantId
              ? { ...msg, content: `${msg.content}${delta}`, streaming: true }
              : msg,
          ),
        )
        return
      }
      if (event.type === 'tool-step') {
        const toolName = event.toolName ?? 'tool'
        const toolStatus = event.toolStatus ?? 'running'
        const toolSummary = event.toolSummary
        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.id !== assistantId) return msg
            const existing = msg.cliToolSteps ?? []
            const idx = existing.findIndex(
              (s) => s.toolName === toolName && s.toolStatus === 'running',
            )
            let nextSteps: CliToolStepItem[]
            if (idx >= 0) {
              nextSteps = existing.map((step, i) =>
                i === idx
                  ? { ...step, toolStatus, toolSummary: toolSummary ?? step.toolSummary }
                  : step,
              )
            } else {
              nextSteps = [
                ...existing,
                {
                  id: `${event.turnId}-step-${existing.length}`,
                  toolName,
                  toolStatus,
                  toolSummary,
                },
              ]
            }
            return { ...msg, cliToolSteps: nextSteps }
          }),
        )
        return
      }
      if (event.type === 'done') {
        activeCliTurnIdRef.current = null
        setChatPending(false)
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === assistantId
              ? { ...msg, status: 'sent', streaming: false }
              : msg,
          ),
        )
        return
      }
      if (event.type === 'error') {
        activeCliTurnIdRef.current = null
        setChatPending(false)
        const errText = event.message ?? 'CLI 执行出错'
        const errCode = event.code ? `（${event.code}）` : ''
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === assistantId
              ? {
                  ...msg,
                  content: msg.content
                    ? `${msg.content}\n执行失败${errCode}：${errText}`
                    : `执行失败${errCode}：${errText}`,
                  status: 'failed',
                  streaming: false,
                  errorMessage: errText,
                }
              : msg,
          ),
        )
      }
    })
    return () => {
      unsubscribe()
    }
  }, [transport, trackerRef, projectPath])

  const prevFailedTurnRef = useRef<typeof lastFailedTurn>(null)
  useEffect(() => {
    if (!lastFailedTurn) {
      prevFailedTurnRef.current = null
      return
    }
    if (chatPending) return
    if (prevFailedTurnRef.current !== lastFailedTurn) {
      prevFailedTurnRef.current = lastFailedTurn
      focusRecoveryElement(retryChatButtonRef.current)
    }
  }, [lastFailedTurn, chatPending, retryChatButtonRef])

  const addAttachedFiles = useCallback((files: readonly CliChatAttachment[]) => {
    if (files.length === 0) return
    setAttachedFiles((prev) => {
      const next = [...prev]
      for (const file of files) {
        const key = file.path || file.name
        const exists = next.some((item) => (item.path || item.name) === key)
        if (!exists) {
          next.push(file)
        }
      }
      return next
    })
    setChatNotice(null)
  }, [])

  const removeAttachedFile = useCallback((nameOrPath: string) => {
    setAttachedFiles((prev) =>
      prev.filter((item) => item.path !== nameOrPath && item.name !== nameOrPath),
    )
  }, [])

  const handleBringIntoNextPrompt = () => {
    if (!selectedObject) return
    setIncludeSelectedInChat(true)
    const mention = `针对「${selectedObject.breadcrumb}」：`
    setChatInput((prev) => (prev.includes(selectedObject.breadcrumb) ? prev : `${mention}${prev}`))
    setSidebarSection('conversation')
    setSidebarTab('builtin')
    setContextActionFeedback(`已将「${selectedObject.breadcrumb}」带入下一句话上下文。`)
    queueMicrotask(() => {
      chatInputRef.current?.focus()
    })
  }

  const handleCopyToExternalSession = () => {
    if (!selectedObject) return
    void copyText(formatSelectedObjectReference(selectedObject), clipboardWriter).then((ok) => {
      const msg = ok
        ? `已复制到外部会话：${formatSelectedObjectReference(selectedObject)}`
        : '复制到外部会话失败，请手动复制对象引用'
      setContextActionFeedback(msg)
      setObjectRefCopyFeedback(msg)
    })
  }

  const toggleTaskbookAttachment = (refId: string) => {
    if (attachedRefIds.includes(refId)) {
      setAttachedRefIds((prev) => prev.filter((id) => id !== refId))
      setChatNotice(null)
      return
    }
    if (attachedRefIds.length >= MAX_M1_CHAT_ATTACHMENTS) {
      setChatNotice(
        `最多可附加 ${MAX_M1_CHAT_ATTACHMENTS} 份任务书引用，已达到上限，请先取消部分引用后再添加。`,
      )
      return
    }
    setChatNotice(null)
    setAttachedRefIds((prev) => [...prev, refId])
  }

  const dispatchCliChatTurn = async (params: {
    readonly engineId: CliEngineId
    readonly prompt: string
    readonly fileAttachments: readonly CliChatAttachment[]
    readonly selectedObject: M1SelectedObjectRef | null
  }): Promise<void> => {
    setChatNotice(null)
    const engineInfo = cliAgents.find((a) => a.id === params.engineId)
    if (engineInfo && !engineInfo.installed) {
      setChatNotice(engineInfo.installHint)
      return
    }

    const tracker = trackerRef.current
    const turnId = allocateRequestId('cli')
    activeCliTurnIdRef.current = turnId

    const validFeatureIds = new Set(canvasState.features.map((feat) => feat.objectId))
    const safeSelectedObject =
      params.selectedObject && validFeatureIds.has(params.selectedObject.objectId)
        ? params.selectedObject
        : null

    const userMsg: UnifiedChatMessage = {
      id: `user-${turnId}`,
      role: 'user',
      content: params.prompt,
      fileAttachments: params.fileAttachments.length > 0 ? [...params.fileAttachments] : undefined,
      selectedObject: safeSelectedObject,
      engineId: params.engineId,
      status: 'sent',
    }
    const assistantPlaceholder: UnifiedChatMessage = {
      id: `assistant-${turnId}`,
      role: 'assistant',
      content: '',
      engineId: params.engineId,
      cliToolSteps: [],
      streaming: true,
      status: 'sent',
    }

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder])
    setChatPending(true)
    setLastFailedTurn(null)

    const result = await transport.sendCliChat({
      turnId,
      engineId: params.engineId,
      prompt: params.prompt,
      projectPath: projectPath ?? null,
      projectId: tracker.projectId,
      sessionId: cliSessionIdsRef.current[params.engineId] ?? null,
      selectedObject: safeSelectedObject ? safeSelectedObject.objectId : null,
      attachments: params.fileAttachments.length > 0 ? [...params.fileAttachments] : undefined,
    })

    if (!tracker.mounted || activeCliTurnIdRef.current !== turnId) {
      return
    }

    if (!result.ok) {
      activeCliTurnIdRef.current = null
      setChatPending(false)
      setLastFailedTurn({
        engineId: params.engineId,
        prompt: params.prompt,
        attachments: [],
        fileAttachments: params.fileAttachments,
        selectedObject: params.selectedObject,
      })
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === `assistant-${turnId}`
            ? {
                ...msg,
                content: `执行失败（${result.code}）：${result.message}`,
                status: 'failed',
                streaming: false,
                errorMessage: result.message,
              }
            : msg,
        ),
      )
    }
  }

  const handleSendChat = async (): Promise<void> => {
    const prompt = chatInput.trim()
    if (!prompt || chatPending) return
    if (isCompletionIntentPrompt(prompt)) {
      setChatInput('')
      setShowCompletionView(true)
      setCommitFeedback(null)
      const intentId = allocateRequestId('chat-complete')
      setMessages((prev) => [
        ...prev,
        {
          id: `user-${intentId}`,
          role: 'user',
          content: prompt,
          status: 'sent',
        },
        {
          id: `assistant-${intentId}`,
          role: 'assistant',
          content:
            '已触发复核并打开当前草稿的完成视图。普通对话中的完成意图不会绕过人工确认直接提交正式版本，请在完成视图中核对检查结果并完成一次性人工确认。',
          draftRevision,
          status: 'sent',
        },
      ])
      return
    }

    const currentFiles = attachedFiles
    setChatInput('')
    setAttachedFiles([])

    await dispatchCliChatTurn({
      engineId: activeChatEngine,
      prompt,
      fileAttachments: currentFiles,
      selectedObject: includeSelectedInChat ? selectedObject : null,
    })
  }

  const handleStopChat = async (): Promise<void> => {
    const activeCliTurnId = activeCliTurnIdRef.current
    if (!activeCliTurnId) return
    activeCliTurnIdRef.current = null
    setChatPending(false)
    setChatNotice('已停止当前对话生成。')
    setMessages((prev) =>
      prev.map((msg) =>
        msg.id === `assistant-${activeCliTurnId}`
          ? { ...msg, status: 'cancelled', streaming: false }
          : msg,
      ),
    )
    try {
      await transport.stopCliChat(activeCliTurnId)
    } catch {
      // Local stop already took effect
    }
  }

  const handleRetryChat = async (): Promise<void> => {
    if (!lastFailedTurn || chatPending) return
    await dispatchCliChatTurn({
      engineId: lastFailedTurn.engineId,
      prompt: lastFailedTurn.prompt,
      fileAttachments: lastFailedTurn.fileAttachments,
      selectedObject: lastFailedTurn.selectedObject,
    })
  }

  const resetForProjectSwitch = useCallback(() => {
    activeCliTurnIdRef.current = null
    cliSessionIdsRef.current = {}
    setAttachedRefIds([])
    setAttachedFiles([])
    setMessages([])
    setChatInput('')
    setChatPending(false)
    setChatNotice(null)
    setLastFailedTurn(null)
    resetActivitiesForProjectSwitch()
  }, [resetActivitiesForProjectSwitch])

  return {
    ...activitiesPublic,
    cliAgents,
    cliAgentsLoaded,
    hasDetectedCliAgents,
    activeChatEngine,
    selectedCliAgent,
    canSendWithActiveEngine,
    selectChatEngine,
    refreshCliAgents,
    attachedFiles,
    addAttachedFiles,
    removeAttachedFile,
    messages,
    setMessages,
    chatInput,
    setChatInput,
    chatPending,
    setChatPending,
    chatNotice,
    lastFailedTurn,
    attachedTaskbooks,
    availableTaskbooks,
    attachedRefIds,
    includeSelectedInChat,
    setIncludeSelectedInChat,
    outgoingContextSummary,
    toggleTaskbookAttachment,
    handleSendChat,
    handleStopChat,
    handleRetryChat,
    handleBringIntoNextPrompt,
    handleCopyToExternalSession,
    resetForProjectSwitch,
  }
}
