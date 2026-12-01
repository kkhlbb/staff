import {
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react'
import type { ElectronTransport } from '../../../transport/electronTransport'
import { formatRevisionDisplay } from '../m2WorkbenchBridge'
import {
  computeNextExternalNotificationWatermark,
  isExternalNotificationNewerThanWatermark,
  mergeExternalProjectNotification,
  normalizeM3BridgeError,
  type M3ExternalNotificationWatermarks,
  type M3ExternalProjectEvent,
  type M3OpenExternalProjectResult,
} from '../m3WorkbenchBridge'
import type { WorkbenchTracker } from '../workbenchHelpers'

export interface UseExternalNotificationsOptions {
  readonly transport: ElectronTransport
  readonly trackerRef: MutableRefObject<WorkbenchTracker>
  readonly allocateRequestId: (prefix: string) => string
  readonly setScopeEpoch: Dispatch<SetStateAction<number>>
  readonly setPreviewMessage: Dispatch<SetStateAction<string | null>>
  readonly onDiscardedStale: () => void
  readonly onExternalProjectOpenedRef: MutableRefObject<
    (opened: M3OpenExternalProjectResult) => void
  >
}

/**
 * Manages cross-project external modification notifications, per-project watermarks,
 * opening an external project's latest result, and dismissing notifications.
 */
export function useExternalNotifications({
  transport,
  trackerRef,
  allocateRequestId,
  setScopeEpoch,
  setPreviewMessage,
  onDiscardedStale,
  onExternalProjectOpenedRef,
}: UseExternalNotificationsOptions) {
  const m3Probe = transport.probes.m3

  const [externalNotifications, setExternalNotifications] = useState<
    readonly M3ExternalProjectEvent[]
  >([])
  const [externalOpenPendingId, setExternalOpenPendingId] = useState<string | null>(null)
  const [externalOpenFeedback, setExternalOpenFeedback] = useState<string | null>(null)
  const externalNotificationWatermarksRef = useRef<M3ExternalNotificationWatermarks>({})

  const receiveExternalProjectNotification = useCallback((event: M3ExternalProjectEvent) => {
    if (
      !isExternalNotificationNewerThanWatermark(
        externalNotificationWatermarksRef.current[event.projectId],
        event,
      )
    ) {
      return
    }
    externalNotificationWatermarksRef.current = {
      ...externalNotificationWatermarksRef.current,
      [event.projectId]: computeNextExternalNotificationWatermark(
        externalNotificationWatermarksRef.current[event.projectId],
        event,
      ),
    }
    setExternalNotifications((prev) => mergeExternalProjectNotification(prev, event))
  }, [])

  const handleOpenExternalProjectResult = async (
    notification: M3ExternalProjectEvent,
  ): Promise<void> => {
    setExternalOpenFeedback(null)
    if (!m3Probe.capabilities.openExternalProjectResult) {
      setExternalOpenFeedback(
        '后端尚未接线/不可用（缺失方法：openExternalProjectResult），无法切换并恢复目标项目最新产物。',
      )
      return
    }
    const tracker = trackerRef.current
    tracker.switchProjectEpoch += 1
    const capturedSwitchEpoch = tracker.switchProjectEpoch
    const requestId = allocateRequestId('open-external')
    setExternalOpenPendingId(notification.eventId)
    let result
    try {
      result = await transport.openExternalProjectResult({
        projectId: notification.projectId,
        draftRevision: notification.draftRevision,
        requestId,
      })
    } catch (err) {
      result = {
        ok: false as const,
        error: normalizeM3BridgeError(err, '打开外部修改项目失败'),
      }
    }
    if (!tracker.mounted || tracker.switchProjectEpoch !== capturedSwitchEpoch) {
      onDiscardedStale()
      return
    }
    setExternalOpenPendingId(null)
    if (!result.ok) {
      setExternalOpenFeedback(
        `打开项目 ${notification.projectName} 失败（${result.error.code}）：${result.error.message}`,
      )
      return
    }

    const opened = result.value
    tracker.projectId = opened.projectId
    tracker.draftRevision = opened.draftRevision
    tracker.scopeEpoch += 1
    tracker.modelApiTestEpoch += 1
    tracker.commitRequestEpoch += 1
    tracker.takeoverRequestEpoch += 1
    tracker.readonlyAuthRequestEpoch += 1
    tracker.retryDrawingEpoch += 1
    tracker.undoRequestEpoch += 1
    tracker.migrationRequestEpoch += 1
    tracker.strictEpochGuard = Boolean(tracker.strictEpochGuardByProject[opened.projectId])
    tracker.activeChatRequestId = null
    tracker.activeTestRequestId = null
    tracker.lastEventSequence = 0

    setScopeEpoch(tracker.scopeEpoch)
    onExternalProjectOpenedRef.current(opened)
    setExternalNotifications((prev) =>
      prev.filter((item) => item.eventId !== notification.eventId),
    )
    setPreviewMessage(
      opened.summary ??
        `已切换到项目「${opened.projectName}」并恢复最新产物（${formatRevisionDisplay(opened.draftRevision ?? opened.baseRevision)}）。`,
    )
  }

  const handleDismissExternalNotification = useCallback((eventId: string) => {
    setExternalNotifications((prev) => prev.filter((item) => item.eventId !== eventId))
  }, [])

  return {
    externalNotifications,
    externalOpenPendingId,
    externalOpenFeedback,
    receiveExternalProjectNotification,
    handleOpenExternalProjectResult,
    handleDismissExternalNotification,
  }
}
