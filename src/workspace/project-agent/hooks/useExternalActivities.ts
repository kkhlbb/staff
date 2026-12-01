import {
  useCallback,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react'
import type { ElectronTransport } from '../../../transport/electronTransport'
import {
  isReplyAcceptedForScope,
  normalizeWorkbenchBridgeError,
  type M1ExternalActivityItem,
  type M1WorkbenchErrorPayload,
} from '../m1WorkbenchBridge'
import type { WorkbenchTracker } from '../workbenchHelpers'

export interface UseExternalActivitiesOptions {
  readonly transport: ElectronTransport
  readonly trackerRef: MutableRefObject<WorkbenchTracker>
  readonly initialActivities: readonly M1ExternalActivityItem[]
  readonly syncScopeEpochFromAuthError: (error: M1WorkbenchErrorPayload) => number | null
  readonly setDraftRevision: Dispatch<SetStateAction<string | null>>
  readonly onDiscardedStale: () => void
}

/**
 * Manages the external agent activity feed and manual activity refresh.
 */
export function useExternalActivities({
  transport,
  trackerRef,
  initialActivities,
  syncScopeEpochFromAuthError,
  setDraftRevision,
  onDiscardedStale,
}: UseExternalActivitiesOptions) {
  const probe = transport.probes.m1
  const [activities, setActivities] = useState<readonly M1ExternalActivityItem[]>(initialActivities)
  const [activitiesNotice, setActivitiesNotice] = useState<string | null>(null)

  const handleRefreshExternalActivities = async (): Promise<void> => {
    setActivitiesNotice(null)
    if (!probe.capabilities.externalActivities) {
      setActivitiesNotice('后端尚未接线/不可用（缺失方法：getM1ExternalActivities）。')
      return
    }
    const tracker = trackerRef.current
    const captured = {
      projectId: tracker.projectId,
      scopeEpoch: tracker.scopeEpoch,
      writerEpoch: tracker.writerEpoch,
    }
    let result
    try {
      result = await transport.getExternalActivities({
        projectId: captured.projectId,
        scopeEpoch: captured.scopeEpoch,
      } as { projectId: string; scopeEpoch: number })
    } catch (err) {
      result = {
        ok: false as const,
        error: normalizeWorkbenchBridgeError(err, '刷新外部任务活动失败'),
      }
    }
    if (!tracker.mounted || !isReplyAcceptedForScope(tracker, captured)) {
      onDiscardedStale()
      return
    }
    if (!result.ok) {
      syncScopeEpochFromAuthError(result.error)
      setActivitiesNotice(`刷新失败（${result.error.code}）：${result.error.message}`)
      return
    }
    const incomingActivities = result.value.activities as unknown as readonly M1ExternalActivityItem[]
    setActivities(incomingActivities)
    if (result.value.draftRevision !== undefined) {
      setDraftRevision(result.value.draftRevision)
    }
    setActivitiesNotice(`已更新外部任务活动（${incomingActivities.length} 条）。`)
  }

  const resetActivitiesForProjectSwitch = useCallback(() => {
    setActivities([])
    setActivitiesNotice(null)
  }, [])

  return {
    activities,
    setActivities,
    activitiesNotice,
    handleRefreshExternalActivities,
    resetActivitiesForProjectSwitch,
  }
}
