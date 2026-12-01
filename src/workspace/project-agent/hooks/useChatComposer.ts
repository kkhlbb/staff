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
import {
  formatSelectedObjectReference,
  isReplyAcceptedForScope,
  MAX_M1_CHAT_ATTACHMENTS,
  normalizeWorkbenchBridgeError,
  trimM1ChatAttachments,
  trimM1ChatHistory,
  type M1ClientConnectionState,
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
  copyText,
  DEFAULT_TASKBOOKS,
  deriveTaskbooksFromRequirements,
  type SidebarTab,
  type WorkbenchChatMessage,
  type WorkbenchTracker,
} from '../workbenchHelpers'
import { useExternalActivities } from './useExternalActivities'

export interface UseChatComposerOptions {
  readonly transport: ElectronTransport
  readonly trackerRef: MutableRefObject<WorkbenchTracker>
  readonly projectId: string
  readonly projectName: string
  readonly draftRevision: string | null
  readonly builtinUnlocked: boolean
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
  readonly setConnectionState: Dispatch<SetStateAction<M1ClientConnectionState>>
  readonly setSidebarSection: Dispatch<SetStateAction<M2SidebarSection>>
  readonly setSidebarTab: Dispatch<SetStateAction<SidebarTab>>
  readonly setShowCompletionView: Dispatch<SetStateAction<boolean>>
  readonly setCommitFeedback: Dispatch<
    SetStateAction<{ readonly ok: boolean; readonly message: string } | null>
  >
  readonly setContextActionFeedback: (message: string | null) => void
  readonly setObjectRefCopyFeedback: Dispatch<SetStateAction<string | null>>
  readonly onDiscardedStale: () => void
  readonly chatInputRef: RefObject<HTMLTextAreaElement | null>
  readonly retryChatButtonRef: RefObject<HTMLButtonElement | null>
  readonly clipboardWriter?: (text: string) => Promise<void> | void
}

/**
 * Manages built-in chat composer, taskbook attachments, selected-object context,
 * and composes useExternalActivities for external task updates.
 */
export function useChatComposer({
  transport,
  trackerRef,
  projectId,
  projectName,
  draftRevision,
  builtinUnlocked,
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
  setConnectionState,
  setSidebarSection,
  setSidebarTab,
  setShowCompletionView,
  setCommitFeedback,
  setContextActionFeedback,
  setObjectRefCopyFeedback,
  onDiscardedStale,
  chatInputRef,
  retryChatButtonRef,
  clipboardWriter,
}: UseChatComposerOptions) {
  const probe = transport.probes.m1
  const hasRealChatBridge = probe.capabilities.builtinChat

  const externalActivities = useExternalActivities({
    transport,
    trackerRef,
    initialActivities,
    syncScopeEpochFromAuthError,
    setDraftRevision,
    onDiscardedStale,
  })
  const { resetActivitiesForProjectSwitch, ...activitiesPublic } = externalActivities

  const availableTaskbooks: readonly M1TaskbookReference[] = useMemo(() => {
    if (availableTaskbooksProp !== undefined) return availableTaskbooksProp
    if (hasRealRequirementsContext) return deriveTaskbooksFromRequirements(canvasState.requirements)
    if (!hasRealChatBridge) return DEFAULT_TASKBOOKS
    return []
  }, [availableTaskbooksProp, hasRealRequirementsContext, canvasState.requirements, hasRealChatBridge])

  const [attachedRefIds, setAttachedRefIds] = useState<readonly string[]>(() => {
    const initialRefs =
      availableTaskbooksProp !== undefined
        ? availableTaskbooksProp
        : initialPreviewSnapshot?.requirements !== undefined
          ? deriveTaskbooksFromRequirements(initialPreviewSnapshot.requirements)
          : !hasRealChatBridge
            ? DEFAULT_TASKBOOKS
            : []
    return initialRefs.length > 0 ? [initialRefs[0].refId] : []
  })
  const [includeSelectedInChat, setIncludeSelectedInChat] = useState(true)

  const [messages, setMessages] = useState<readonly WorkbenchChatMessage[]>(initialMessages)
  const [chatInput, setChatInput] = useState('')
  const [chatPending, setChatPending] = useState(false)
  const [chatNotice, setChatNotice] = useState<string | null>(null)
  const [lastFailedTurn, setLastFailedTurn] = useState<{
    readonly prompt: string
    readonly attachments: readonly M1TaskbookReference[]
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

  const dispatchChatTurn = async (params: {
    readonly prompt: string
    readonly attachments: readonly M1TaskbookReference[]
    readonly selectedObject: M1SelectedObjectRef | null
  }): Promise<void> => {
    setChatNotice(null)
    if (!builtinUnlocked) {
      setChatNotice('内置建模对话尚未解锁，请先通过模型 API 真实工具往返测试。')
      return
    }
    if (!probe.capabilities.builtinChat) {
      setChatNotice('后端尚未接线/不可用（缺失方法：sendM1ChatMessage）。')
      return
    }

    const tracker = trackerRef.current
    const captured = {
      projectId: tracker.projectId,
      scopeEpoch: tracker.scopeEpoch,
      writerEpoch: tracker.writerEpoch,
    }
    const requestId = allocateRequestId('chat')
    tracker.activeChatRequestId = requestId

    const validTaskbookIds = new Set(availableTaskbooks.map((tb) => tb.refId))
    const validFeatureIds = new Set(canvasState.features.map((feat) => feat.objectId))
    const filteredAttachments = params.attachments.filter((att) => validTaskbookIds.has(att.refId))
    const { attachments: trimmedAttachmentIds, truncatedCount } = trimM1ChatAttachments(
      filteredAttachments.map((att) => att.refId),
    )
    const trimmedAttachmentRefs = filteredAttachments.filter((att) =>
      trimmedAttachmentIds.includes(att.refId),
    )
    const safeSelectedObject =
      params.selectedObject && validFeatureIds.has(params.selectedObject.objectId)
        ? params.selectedObject
        : null

    if (truncatedCount > 0) {
      setChatNotice(
        `附加任务书引用超出上限（最多 ${MAX_M1_CHAT_ATTACHMENTS} 条），已自动截断超出部分（${truncatedCount} 条）。`,
      )
    }

    const userMsg: WorkbenchChatMessage = {
      id: `user-${requestId}`,
      role: 'user',
      content: params.prompt,
      attachments: trimmedAttachmentRefs,
      selectedObject: safeSelectedObject,
      status: 'sent',
    }
    setMessages((prev) => [...prev, userMsg])
    setChatPending(true)
    setLastFailedTurn(null)

    const history = trimM1ChatHistory(
      messages
        .filter((m) => m.status !== 'failed' && m.status !== 'cancelled')
        .map((m) => ({ role: m.role, content: m.content })),
    )

    let result
    try {
      result = await transport.sendChatMessage({
        projectId: captured.projectId,
        requestId,
        scopeEpoch: captured.scopeEpoch,
        writerEpoch: captured.writerEpoch,
        prompt: params.prompt,
        attachments: trimmedAttachmentIds,
        selectedObject: safeSelectedObject ? safeSelectedObject.objectId : null,
        history,
      })
    } catch (err) {
      result = {
        ok: false as const,
        error: normalizeWorkbenchBridgeError(err, '内置对话请求异常'),
      }
    }

    const replyScopeForGuard =
      result.ok &&
      (tracker.strictEpochGuard ||
        result.value.scopeEpoch !== undefined ||
        result.value.writerEpoch !== undefined)
        ? { scopeEpoch: result.value.scopeEpoch, writerEpoch: result.value.writerEpoch }
        : undefined

    if (
      !tracker.mounted ||
      tracker.activeChatRequestId !== requestId ||
      !isReplyAcceptedForScope(tracker, captured, replyScopeForGuard)
    ) {
      if (tracker.mounted && tracker.activeChatRequestId === requestId) {
        tracker.activeChatRequestId = null
        setChatPending(false)
        setChatNotice('收到缺失或旧代际的聊天响应，已安全丢弃。')
      }
      onDiscardedStale()
      return
    }

    tracker.activeChatRequestId = null
    setChatPending(false)

    if (!result.ok) {
      syncScopeEpochFromAuthError(result.error)
      setLastFailedTurn(params)
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${requestId}`,
          role: 'assistant',
          content: `执行失败（${result.error.code}）：${result.error.message}`,
          status: 'failed',
          errorMessage: result.error.message,
        },
      ])
      if (result.error.code === 'DISCONNECTED') {
        setConnectionState('disconnected')
      }
      return
    }

    if (result.value.draftRevision !== undefined && result.value.draftRevision !== null) {
      setDraftRevision(result.value.draftRevision)
    }
    setMessages((prev) => [
      ...prev,
      {
        id: result.value.messageId,
        role: 'assistant',
        content: result.value.reply,
        toolCalls: result.value.toolCalls,
        draftRevision: result.value.draftRevision,
        status: 'sent',
      },
    ])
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
    setChatInput('')
    await dispatchChatTurn({
      prompt,
      attachments: attachedTaskbooks,
      selectedObject: includeSelectedInChat ? selectedObject : null,
    })
  }

  const handleStopChat = async (): Promise<void> => {
    const tracker = trackerRef.current
    const activeId = tracker.activeChatRequestId
    if (!activeId) return

    tracker.activeChatRequestId = null
    setChatPending(false)
    setChatNotice('已停止当前对话生成，已忽略后续迟到响应。')

    if (probe.capabilities.cancelChat) {
      try {
        await transport.cancelChatMessage({
          projectId: tracker.projectId,
          requestId: activeId,
          scopeEpoch: tracker.scopeEpoch,
        })
      } catch {
        // Local cancellation already took effect
      }
    }
  }

  const handleRetryChat = async (): Promise<void> => {
    if (!lastFailedTurn || chatPending) return
    await dispatchChatTurn(lastFailedTurn)
  }

  const resetForProjectSwitch = useCallback(() => {
    setAttachedRefIds([])
    setMessages([])
    setChatInput('')
    setChatPending(false)
    setChatNotice(null)
    setLastFailedTurn(null)
    resetActivitiesForProjectSwitch()
  }, [resetActivitiesForProjectSwitch])

  return {
    ...activitiesPublic,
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
