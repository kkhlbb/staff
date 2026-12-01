import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { ElectronTransport } from '../../../transport/electronTransport'
import {
  isEventAcceptedForScope,
  isScopedArtifactEventAccepted,
  shouldAcceptWorkbenchEventSequence,
  type M1ClientConnectionState,
  type M1ConnectionStatusSnapshot,
  type M1ExternalActivityItem,
  type M1WorkbenchErrorPayload,
  type M1WorkbenchIncomingEvent,
} from '../m1WorkbenchBridge'
import {
  reduceM2PreviewEvent,
  type M2CanvasState,
  type M2PreviewEvent,
} from '../m2WorkbenchBridge'
import type { M3ExternalProjectEvent } from '../m3WorkbenchBridge'
import type { WorkbenchChatMessage, WorkbenchTracker } from '../workbenchHelpers'

export interface UseWorkbenchEventsOptions {
  readonly transport: ElectronTransport
  readonly trackerRef: MutableRefObject<WorkbenchTracker>
  readonly projectId: string
  readonly scopeEpoch: number
  readonly subscriptionRetryNonce: number
  readonly applyConnectionSnapshot: (snap: M1ConnectionStatusSnapshot) => void
  readonly syncScopeEpochFromAuthError: (error: M1WorkbenchErrorPayload) => number | null
  readonly setBaseRevision: Dispatch<SetStateAction<string | null>>
  readonly setDraftRevision: Dispatch<SetStateAction<string | null>>
  readonly setWriterEpoch: Dispatch<SetStateAction<number>>
  readonly setConnectionState: Dispatch<SetStateAction<M1ClientConnectionState>>
  readonly setClientName: Dispatch<SetStateAction<string | null>>
  readonly setActivities: Dispatch<SetStateAction<readonly M1ExternalActivityItem[]>>
  readonly setMessages: Dispatch<SetStateAction<readonly WorkbenchChatMessage[]>>
  readonly setCanvasState: Dispatch<SetStateAction<M2CanvasState>>
  readonly onDiscardedStale: () => void
  readonly onExternalProjectNotification: (event: M3ExternalProjectEvent) => void
}

/**
 * Manages workbench real-time event subscriptions via ElectronTransport:
 * - Incoming workbench events with scope guard & sequence deduplication
 * - External project modification events (same-project preview sync & cross-project notifications)
 */
export function useWorkbenchEvents({
  transport,
  trackerRef,
  projectId,
  scopeEpoch,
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
  setCanvasState,
  onDiscardedStale,
  onExternalProjectNotification,
}: UseWorkbenchEventsOptions) {
  const probe = transport.probes.m1
  const m3Probe = transport.probes.m3

  // Subscribe to workbench incoming events
  useEffect(() => {
    void subscriptionRetryNonce
    if (!probe.capabilities.eventSubscription) {
      return
    }
    let active = true
    let unsubscribe: (() => void) | undefined

    const handleIncomingEvent = (event: M1WorkbenchIncomingEvent) => {
      const tracker = trackerRef.current
      if (!active || !tracker.mounted) return
      if (!isEventAcceptedForScope(tracker, event)) {
        onDiscardedStale()
        return
      }
      const seqDecision = shouldAcceptWorkbenchEventSequence(tracker.lastEventSequence, event)
      if (!seqDecision.accepted) {
        return
      }
      tracker.lastEventSequence = seqDecision.nextLastSequence

      if (event.type === 'snapshot_required') {
        if (event.snapshot) {
          applyConnectionSnapshot(event.snapshot)
        } else {
          if (event.baseRevision !== undefined) setBaseRevision(event.baseRevision)
          if (event.draftRevision !== undefined) setDraftRevision(event.draftRevision)
          tracker.writerEpoch = event.writerEpoch
          setWriterEpoch(event.writerEpoch)
        }
        if (event.activities) {
          setActivities(event.activities)
        }
        return
      }

      if (event.type === 'connection_changed' && event.connectionState) {
        setConnectionState(event.connectionState)
        if (event.clientName !== undefined) {
          setClientName(event.clientName)
        }
      } else if (event.type === 'draft_updated' && event.draftRevision !== undefined) {
        setDraftRevision(event.draftRevision)
      } else if (event.type === 'activity_updated' && event.activity) {
        const incoming = event.activity
        setActivities((prev) => {
          const idx = prev.findIndex((item) => item.taskId === incoming.taskId)
          if (idx === -1) return [incoming, ...prev]
          const next = [...prev]
          next[idx] = incoming
          return next
        })
      } else if (event.type === 'chat_reply' && event.chatMessage) {
        const { messageId, reply } = event.chatMessage
        setMessages((prev) => [
          ...prev,
          { id: messageId, role: 'assistant', content: reply, status: 'sent' },
        ])
      }
    }

    const subscribeRequest =
      trackerRef.current.lastEventSequence > 0
        ? { projectId, scopeEpoch, afterSequence: trackerRef.current.lastEventSequence }
        : { projectId, scopeEpoch }

    void transport
      .subscribeWorkbenchEvents(subscribeRequest, handleIncomingEvent)
      .then((res) => {
        if (!res.ok) {
          if (active && trackerRef.current.mounted) {
            syncScopeEpochFromAuthError(res.error)
          }
          return
        }
        if (res.value.unsubscribe) {
          if (!active) {
            res.value.unsubscribe()
          } else {
            unsubscribe = res.value.unsubscribe
          }
        }
      })
      .catch(() => {
        // Ignore subscription error; status stays honest
      })

    return () => {
      active = false
      unsubscribe?.()
    }
  }, [
    probe.capabilities.eventSubscription,
    transport,
    trackerRef,
    projectId,
    scopeEpoch,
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
    onDiscardedStale,
  ])

  // Subscribe to external project modification events
  useEffect(() => {
    if (!m3Probe.capabilities.externalProjectEvents) {
      return
    }
    let active = true
    let unsubscribe: (() => void) | undefined

    const handleExternalProjectEvent = (event: M3ExternalProjectEvent) => {
      const tracker = trackerRef.current
      if (!active || !tracker.mounted) return

      if (event.projectId === tracker.projectId) {
        const effectiveScopeEpoch =
          event.previewEvent?.scopeEpoch !== undefined
            ? event.previewEvent.scopeEpoch
            : event.scopeEpoch
        const effectiveWriterEpoch =
          event.previewEvent?.writerEpoch !== undefined
            ? event.previewEvent.writerEpoch
            : event.writerEpoch
        if (
          !isScopedArtifactEventAccepted(tracker, {
            projectId: event.projectId,
            scopeEpoch: effectiveScopeEpoch,
            writerEpoch: effectiveWriterEpoch,
          })
        ) {
          onDiscardedStale()
          return
        }
        const previewEvent: M2PreviewEvent = event.previewEvent ?? {
          projectId: event.projectId,
          sequence: event.sequence,
          revision: event.draftRevision,
          revisionOrder: event.revisionOrder,
          isDraft: true,
          fingerprint: event.fingerprint ?? undefined,
          scopeEpoch: effectiveScopeEpoch,
          writerEpoch: effectiveWriterEpoch,
          type: 'revision_refreshed',
          summary: event.summary,
        }
        setCanvasState((prev) => {
          const next = reduceM2PreviewEvent(prev, previewEvent)
          tracker.drawingFailureGeneration = next.drawingFailureGeneration
          tracker.drawingStateGeneration = next.drawingStateGeneration
          if (next.currentRevision && next.currentRevision !== prev.currentRevision) {
            if (/^draft/i.test(next.currentRevision)) {
              setDraftRevision(next.currentRevision)
            }
          }
          return next
        })
        return
      }

      onExternalProjectNotification(event)
    }

    void transport
      .subscribeExternalProjectEvents(handleExternalProjectEvent)
      .then((res) => {
        if (res.ok && res.value.unsubscribe) {
          if (!active) {
            res.value.unsubscribe()
          } else {
            unsubscribe = res.value.unsubscribe
          }
        }
      })
      .catch(() => {
        // Keep honest state
      })

    return () => {
      active = false
      unsubscribe?.()
    }
  }, [
    m3Probe.capabilities.externalProjectEvents,
    transport,
    trackerRef,
    projectId,
    scopeEpoch,
    subscriptionRetryNonce,
    setCanvasState,
    setDraftRevision,
    onDiscardedStale,
    onExternalProjectNotification,
  ])
}
