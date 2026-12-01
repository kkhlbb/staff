import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react'
import type { ElectronTransport } from '../../../transport/electronTransport'
import {
  applyAuthoritativeScopeEpochSync,
  isReplyAcceptedForScope,
  normalizeWorkbenchBridgeError,
  type M1ClientConnectionState,
  type M1ConnectionSource,
  type M1ConnectionStatusSnapshot,
  type M1ProjectAuthorizationState,
  type M1WorkbenchErrorPayload,
} from '../m1WorkbenchBridge'
import {
  acceptAuthorizedEntryScope,
  buildM1AuthorizationRequest,
} from '../m1ReadonlyAuthBridge'
import type { M3OpenExternalProjectResult } from '../m3WorkbenchBridge'
import { formatSourceLabel, type WorkbenchTracker } from '../workbenchHelpers'
import { useExternalNotifications } from './useExternalNotifications'

export type DesktopProjectOpenForAuthResult =
  | { readonly ok: true; readonly projectId: string; readonly sessionId: string }
  | { readonly ok: false; readonly cancelled: true }
  | { readonly ok: false; readonly cancelled?: false; readonly message: string }

export interface UseProjectAuthorityOptions {
  readonly transport: ElectronTransport
  readonly trackerRef: MutableRefObject<WorkbenchTracker>
  readonly initialConnectionSnapshot?: Partial<M1ConnectionStatusSnapshot>
  readonly draftRevision: string | null
  readonly desktopBoundProjectId?: string | null
  readonly onRequestDesktopProjectForReadonlyAuth?: (
    requestedProjectId: string,
  ) => Promise<DesktopProjectOpenForAuthResult>
  readonly autoRequestReadonlyAuth: boolean
  readonly onAutoReadonlyAuthConsumed?: () => void
  readonly allocateRequestId: (prefix: string) => string
  readonly setBaseRevision: Dispatch<SetStateAction<string | null>>
  readonly setDraftRevision: Dispatch<SetStateAction<string | null>>
  readonly setProjectName: Dispatch<SetStateAction<string>>
  readonly setPreviewMessage: Dispatch<SetStateAction<string | null>>
  readonly onDiscardedStale: () => void
  readonly getApiModelRef: MutableRefObject<() => string>
  readonly onTakeoverSucceededRef: MutableRefObject<() => void>
  readonly onExternalProjectOpenedRef: MutableRefObject<
    (opened: M3OpenExternalProjectResult) => void
  >
}

/**
 * Manages project authority, connection lease, and cross-project notification watermarks:
 * - Connection state/source/client, authorization state, scopeEpoch & writerEpoch fencing
 * - Native read-only authorization pre-chain (with desktop project binding & auto-request)
 * - Session reconnect & draft takeover with strict epoch guard
 * - Delegates external notification watermarks & open-result switching to useExternalNotifications
 */
export function useProjectAuthority({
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
  setPreviewMessage,
  onDiscardedStale,
  getApiModelRef,
  onTakeoverSucceededRef,
  onExternalProjectOpenedRef,
}: UseProjectAuthorityOptions) {
  const probe = transport.probes.m1
  const authProbe = transport.probes.auth

  const [connectionState, setConnectionState] = useState<M1ClientConnectionState>(
    initialConnectionSnapshot?.connectionState ?? 'disconnected',
  )
  const [connectionSource, setConnectionSource] = useState<M1ConnectionSource>(
    initialConnectionSnapshot?.source ?? 'none',
  )
  const [clientName, setClientName] = useState<string | null>(
    initialConnectionSnapshot?.clientName ?? null,
  )
  const [authorizationState, setAuthorizationState] = useState<M1ProjectAuthorizationState>(
    initialConnectionSnapshot?.authorizationState ?? 'unauthorized',
  )
  const [writerEpoch, setWriterEpoch] = useState<number>(
    initialConnectionSnapshot?.writerEpoch ?? 0,
  )
  const [scopeEpoch, setScopeEpoch] = useState<number>(1)
  const [subscriptionRetryNonce, setSubscriptionRetryNonce] = useState<number>(0)
  const [writerOwner, setWriterOwner] = useState<string | null>(
    initialConnectionSnapshot?.writerOwner ?? null,
  )

  const [takeoverNotice, setTakeoverNotice] = useState<string | null>(null)
  const [takeoverError, setTakeoverError] = useState<string | null>(null)
  const [takeoverPending, setTakeoverPending] = useState(false)
  const [readonlyAuthPending, setReadonlyAuthPending] = useState(false)
  const [readonlyAuthNotice, setReadonlyAuthNotice] = useState<string | null>(null)
  const [readonlyAuthError, setReadonlyAuthError] = useState<string | null>(null)
  const [selectedTakeoverTarget, setSelectedTakeoverTarget] = useState<
    'local-agent' | 'model-api' | ''
  >('')

  const notifications = useExternalNotifications({
    transport,
    trackerRef,
    allocateRequestId,
    setScopeEpoch,
    setPreviewMessage,
    onDiscardedStale,
    onExternalProjectOpenedRef,
  })

  const applyConnectionSnapshot = useCallback(
    (snap: M1ConnectionStatusSnapshot) => {
      setConnectionState(snap.connectionState)
      setConnectionSource(snap.source)
      setClientName(snap.clientName)
      setAuthorizationState(snap.authorizationState)
      setDraftRevision(snap.draftRevision)
      if (snap.baseRevision !== undefined) setBaseRevision(snap.baseRevision)
      if (snap.projectName) setProjectName(snap.projectName)
      setWriterEpoch(snap.writerEpoch)
      trackerRef.current.writerEpoch = snap.writerEpoch
      setWriterOwner(snap.writerOwner ?? null)
    },
    [setBaseRevision, setDraftRevision, setProjectName, trackerRef],
  )

  const syncScopeEpochFromAuthError = useCallback(
    (error: M1WorkbenchErrorPayload): number | null => {
      const tracker = trackerRef.current
      const sync = applyAuthoritativeScopeEpochSync(tracker, error)
      if (!sync.changed) return null
      tracker.scopeEpoch = sync.next.scopeEpoch
      tracker.writerEpoch = sync.next.writerEpoch
      setScopeEpoch(sync.next.scopeEpoch)
      setWriterEpoch(sync.next.writerEpoch)
      return sync.next.scopeEpoch
    },
    [trackerRef],
  )

  const handleReconnect = async (): Promise<void> => {
    setTakeoverError(null)
    setTakeoverNotice(null)
    if (!probe.capabilities.reconnect) {
      setTakeoverError('后端尚未接线/不可用（缺失方法：reconnectM1Session），无法自动重连。')
      return
    }
    const tracker = trackerRef.current
    const captured = {
      projectId: tracker.projectId,
      scopeEpoch: tracker.scopeEpoch,
      writerEpoch: tracker.writerEpoch,
    }
    const capturedSwitchEpoch = tracker.switchProjectEpoch
    tracker.takeoverRequestEpoch += 1
    const capturedTakeoverEpoch = tracker.takeoverRequestEpoch
    const requestId = allocateRequestId('reconnect')
    const targetSource = connectionSource === 'model-api' ? 'model-api' : 'local-agent'
    setTakeoverPending(true)

    let result
    try {
      result = await transport.reconnectSession({
        projectId: captured.projectId,
        source: targetSource,
        requestId,
        scopeEpoch: captured.scopeEpoch,
      })
    } catch (err) {
      result = {
        ok: false as const,
        error: normalizeWorkbenchBridgeError(err, '重连异常'),
      }
    }

    if (
      !tracker.mounted ||
      tracker.switchProjectEpoch !== capturedSwitchEpoch ||
      tracker.takeoverRequestEpoch !== capturedTakeoverEpoch ||
      !isReplyAcceptedForScope(tracker, captured)
    ) {
      if (tracker.mounted && tracker.takeoverRequestEpoch === capturedTakeoverEpoch) {
        setTakeoverPending(false)
      }
      onDiscardedStale()
      return
    }
    setTakeoverPending(false)

    if (!result.ok) {
      syncScopeEpochFromAuthError(result.error)
      setTakeoverError(`重连失败（${result.error.code}）：${result.error.message}`)
      return
    }
    const snap = result.value
    applyConnectionSnapshot(snap)
    setTakeoverNotice(
      `已重新连接至 ${snap.clientName ?? formatSourceLabel(snap.source, snap.clientName, getApiModelRef.current(), false)}。`,
    )
  }

  const handleRequestReadonlyAuthorization = async (): Promise<void> => {
    setReadonlyAuthError(null)
    setReadonlyAuthNotice(null)
    if (!authProbe.available) {
      setReadonlyAuthError(
        '后端尚未接线/不可用（缺失方法：requestM1ProjectAuthorization），无法申请原生只读授权。',
      )
      return
    }
    const tracker = trackerRef.current
    const capturedProjectId = tracker.projectId
    const capturedSwitchEpoch = tracker.switchProjectEpoch
    if (
      onRequestDesktopProjectForReadonlyAuth &&
      desktopBoundProjectId !== capturedProjectId
    ) {
      tracker.readonlyAuthRequestEpoch += 1
      const capturedAuthEpoch = tracker.readonlyAuthRequestEpoch
      setReadonlyAuthPending(true)
      let openResult: DesktopProjectOpenForAuthResult
      try {
        openResult = await onRequestDesktopProjectForReadonlyAuth(capturedProjectId)
      } catch (err) {
        const normalized = normalizeWorkbenchBridgeError(err, '打开本地项目文件失败')
        openResult = { ok: false, message: normalized.message }
      }
      if (
        !tracker.mounted ||
        tracker.projectId !== capturedProjectId ||
        tracker.switchProjectEpoch !== capturedSwitchEpoch ||
        tracker.readonlyAuthRequestEpoch !== capturedAuthEpoch
      ) {
        if (tracker.mounted && tracker.readonlyAuthRequestEpoch === capturedAuthEpoch) {
          setReadonlyAuthPending(false)
        }
        return
      }
      setReadonlyAuthPending(false)
      if (!openResult.ok) {
        if (openResult.cancelled) {
          setReadonlyAuthNotice('已取消选择本地 .cunlian 项目文件，未发起原生只读授权。')
        } else {
          setReadonlyAuthError(`打开本地项目文件失败：${openResult.message}`)
        }
      }
      return
    }
    tracker.readonlyAuthRequestEpoch += 1
    const capturedAuthEpoch = tracker.readonlyAuthRequestEpoch
    const requestGeneration = tracker.readonlyAuthGeneration
    tracker.readonlyAuthGeneration += 1
    const requestId = allocateRequestId('auth-readonly')
    const issued = buildM1AuthorizationRequest(capturedProjectId, requestId, requestGeneration)
    if (!issued) {
      setReadonlyAuthError('项目标识或请求参数无效，无法发起原生只读授权请求。')
      return
    }

    setReadonlyAuthPending(true)
    let result
    try {
      result = await transport.requestProjectAuthorization(issued)
    } catch (err) {
      result = {
        ok: false as const,
        error: normalizeWorkbenchBridgeError(err, '申请原生只读授权异常'),
      }
    }

    if (
      !tracker.mounted ||
      tracker.projectId !== capturedProjectId ||
      tracker.switchProjectEpoch !== capturedSwitchEpoch ||
      tracker.readonlyAuthRequestEpoch !== capturedAuthEpoch
    ) {
      if (tracker.mounted && tracker.readonlyAuthRequestEpoch === capturedAuthEpoch) {
        setReadonlyAuthPending(false)
      }
      onDiscardedStale()
      return
    }
    setReadonlyAuthPending(false)

    if (!result.ok) {
      syncScopeEpochFromAuthError(result.error)
      setReadonlyAuthError(
        `申请原生只读授权失败（${result.error.code}）：${result.error.message}`,
      )
      return
    }

    const acceptedScope = acceptAuthorizedEntryScope(issued, result.value)
    if (!acceptedScope) {
      setReadonlyAuthError(
        '申请原生只读授权失败（INVALID_SCOPE）：返回的授权凭据与当前项目或请求代际不匹配，未授予授权。',
      )
      return
    }

    setAuthorizationState((prev) =>
      prev === 'authorized-writable' ? prev : 'authorized-readonly',
    )
    setSubscriptionRetryNonce((nonce) => nonce + 1)
    setReadonlyAuthNotice(
      `已完成项目 ${acceptedScope.projectId} 的原生只读授权，现在可继续申请原生写入或接管草稿。`,
    )
  }

  const autoReadonlyAuthTriggeredRef = useRef(false)
  const handleRequestReadonlyAuthorizationRef = useRef(handleRequestReadonlyAuthorization)
  useEffect(() => {
    handleRequestReadonlyAuthorizationRef.current = handleRequestReadonlyAuthorization
  })
  useEffect(() => {
    if (!autoRequestReadonlyAuth) {
      autoReadonlyAuthTriggeredRef.current = false
      return
    }
    if (autoReadonlyAuthTriggeredRef.current) return
    autoReadonlyAuthTriggeredRef.current = true
    onAutoReadonlyAuthConsumed?.()
    void handleRequestReadonlyAuthorizationRef.current()
  }, [autoRequestReadonlyAuth, onAutoReadonlyAuthConsumed])

  const handleTakeoverDraft = async (
    explicitTargetSource?: 'local-agent' | 'model-api',
  ): Promise<void> => {
    setTakeoverError(null)
    setTakeoverNotice(null)
    if (authorizationState === 'unauthorized') {
      setTakeoverError('须先完成原生只读授权，再申请写入或接管。')
      return
    }
    const resolvedTargetSource: 'local-agent' | 'model-api' | null =
      explicitTargetSource ??
      (connectionSource === 'local-agent' || connectionSource === 'model-api'
        ? connectionSource
        : selectedTakeoverTarget || null)
    if (!resolvedTargetSource) {
      setTakeoverError(
        '当前尚未建立连接来源，请先明确选择写入/接管目标入口（本地 Agent 或模型 API）后再发起操作。',
      )
      return
    }
    if (!probe.capabilities.takeover) {
      setTakeoverError('后端尚未接线/不可用（缺失方法：takeoverM1Draft），无法接管当前草稿。')
      return
    }
    const tracker = trackerRef.current
    const capturedProjectId = tracker.projectId
    const capturedScopeEpoch = tracker.scopeEpoch
    const capturedSwitchEpoch = tracker.switchProjectEpoch
    const capturedDraftRevision = draftRevision
    tracker.takeoverRequestEpoch += 1
    const capturedTakeoverEpoch = tracker.takeoverRequestEpoch
    const previousScopeEpoch = capturedScopeEpoch
    const nextScopeEpoch = previousScopeEpoch + 1
    const requestId = allocateRequestId('takeover')
    setTakeoverPending(true)

    let result
    try {
      result = await transport.takeoverDraft({
        projectId: capturedProjectId,
        draftRevision: capturedDraftRevision,
        requestId,
        previousScopeEpoch,
        nextScopeEpoch,
        targetSource: resolvedTargetSource,
      })
    } catch (err) {
      result = {
        ok: false as const,
        error: normalizeWorkbenchBridgeError(err, '接管草稿异常'),
      }
    }

    if (
      !tracker.mounted ||
      tracker.projectId !== capturedProjectId ||
      tracker.scopeEpoch !== capturedScopeEpoch ||
      tracker.switchProjectEpoch !== capturedSwitchEpoch ||
      tracker.takeoverRequestEpoch !== capturedTakeoverEpoch
    ) {
      if (tracker.mounted && tracker.takeoverRequestEpoch === capturedTakeoverEpoch) {
        setTakeoverPending(false)
      }
      onDiscardedStale()
      return
    }
    setTakeoverPending(false)

    if (!result.ok) {
      syncScopeEpochFromAuthError(result.error)
      setTakeoverError(`接管当前草稿失败（${result.error.code}）：${result.error.message}`)
      return
    }

    if (result.value.projectId !== tracker.projectId) {
      onDiscardedStale()
      return
    }

    const acceptedScopeEpoch = Math.max(nextScopeEpoch, result.value.scopeEpoch)
    const acceptedWriterEpoch =
      typeof result.value.writerEpoch === 'number' &&
      Number.isInteger(result.value.writerEpoch) &&
      result.value.writerEpoch >= 0
        ? result.value.writerEpoch
        : tracker.writerEpoch + 1
    tracker.scopeEpoch = acceptedScopeEpoch
    tracker.writerEpoch = acceptedWriterEpoch
    tracker.strictEpochGuardByProject[tracker.projectId] = true
    tracker.strictEpochGuard = true
    tracker.modelApiTestEpoch += 1
    tracker.commitRequestEpoch += 1
    tracker.activeChatRequestId = null
    tracker.activeTestRequestId = null

    setScopeEpoch(acceptedScopeEpoch)
    setWriterEpoch(acceptedWriterEpoch)
    setWriterOwner(result.value.writerOwner)
    setDraftRevision(result.value.draftRevision)
    setAuthorizationState('authorized-writable')
    setConnectionState('connected')
    onTakeoverSucceededRef.current()
    setTakeoverNotice(
      capturedDraftRevision === null
        ? `已获得原生写入授权并接管项目（代际 #${acceptedScopeEpoch} · 写入代际 #${acceptedWriterEpoch}），已撤销先前客户端写入凭据，迟到响应与事件将被丢弃。`
        : `已接管当前草稿（代际 #${acceptedScopeEpoch} · 写入代际 #${acceptedWriterEpoch}），已撤销先前客户端写入凭据，迟到响应与事件将被丢弃。`,
    )
  }

  const resetForProjectSwitch = useCallback(() => {
    trackerRef.current.writerEpoch = 0
    setWriterEpoch(0)
    setAuthorizationState('unauthorized')
    setWriterOwner(null)
    setTakeoverPending(false)
    setTakeoverError(null)
    setReadonlyAuthPending(false)
    setReadonlyAuthError(null)
    setReadonlyAuthNotice(null)
    setSelectedTakeoverTarget('')
  }, [trackerRef])

  return {
    connectionState,
    setConnectionState,
    connectionSource,
    setConnectionSource,
    clientName,
    setClientName,
    authorizationState,
    writerEpoch,
    setWriterEpoch,
    scopeEpoch,
    setScopeEpoch,
    subscriptionRetryNonce,
    writerOwner,
    takeoverNotice,
    setTakeoverNotice,
    takeoverError,
    takeoverPending,
    readonlyAuthPending,
    readonlyAuthNotice,
    readonlyAuthError,
    selectedTakeoverTarget,
    setSelectedTakeoverTarget,
    ...notifications,
    applyConnectionSnapshot,
    syncScopeEpochFromAuthError,
    handleReconnect,
    handleRequestReadonlyAuthorization,
    handleTakeoverDraft,
    resetForProjectSwitch,
  }
}
