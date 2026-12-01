import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react'
import type { ElectronTransport } from '../../../transport/electronTransport'
import { formatRevisionDisplay, type M2CanvasState } from '../m2WorkbenchBridge'
import {
  computeCheckSetFingerprint,
  createBoundConfirmation,
  evaluateCompletionReadiness,
  isBoundConfirmationValid,
  normalizeM3BridgeError,
  type M3BoundConfirmation,
  type M3FormalVersionItem,
  type M3MigrationReport,
  type M3ReopenRestoreStatus,
  type M3UncommittedDraftItem,
} from '../m3WorkbenchBridge'
import type { WorkbenchTracker } from '../workbenchHelpers'
import {
  useDraftHistoryAndMigration,
  type DraftHistorySwitchResetParams,
} from './useDraftHistoryAndMigration'

export interface UseReviewAndCommitOptions {
  readonly transport: ElectronTransport
  readonly trackerRef: MutableRefObject<WorkbenchTracker>
  readonly projectId: string
  readonly projectName: string
  readonly baseRevision: string | null
  readonly draftRevision: string | null
  readonly resolvedInitialProjectName: string
  readonly resolvedInitialBaseRevision: string | null
  readonly resolvedInitialDraftRevision: string | null
  readonly initialShowCompletionView: boolean
  readonly initialFormalVersions?: readonly M3FormalVersionItem[]
  readonly initialUncommittedDrafts?: readonly M3UncommittedDraftItem[]
  readonly initialRestoreStatus: M3ReopenRestoreStatus | null
  readonly initialMigrationReport: M3MigrationReport | null
  readonly canvasState: M2CanvasState
  readonly setCanvasState: Dispatch<SetStateAction<M2CanvasState>>
  readonly setBaseRevision: Dispatch<SetStateAction<string | null>>
  readonly setDraftRevision: Dispatch<SetStateAction<string | null>>
  readonly allocateRequestId: (prefix: string) => string
  readonly onDiscardedStale: () => void
}

export type ReviewAndCommitSwitchResetParams = DraftHistorySwitchResetParams

/**
 * Manages completion review, checksetFingerprint, bound one-time human confirmation,
 * and formal version commit, composing useDraftHistoryAndMigration for undo & migration.
 */
export function useReviewAndCommit(options: UseReviewAndCommitOptions) {
  const {
    transport,
    trackerRef,
    projectId,
    projectName,
    baseRevision,
    draftRevision,
    initialShowCompletionView,
    canvasState,
    setCanvasState,
    setBaseRevision,
    setDraftRevision,
    allocateRequestId,
    onDiscardedStale,
  } = options

  const m3Probe = transport.probes.m3

  const [showCompletionView, setShowCompletionView] = useState<boolean>(initialShowCompletionView)
  const [pendingConfirmation, setPendingConfirmation] = useState<M3BoundConfirmation | null>(null)
  const [invalidatedConfirmationNotice, setInvalidatedConfirmationNotice] = useState<string | null>(
    null,
  )
  const [commitPending, setCommitPending] = useState(false)
  const [commitFeedback, setCommitFeedback] = useState<{
    readonly ok: boolean
    readonly message: string
  } | null>(null)
  const confirmSeqRef = useRef(0)

  const history = useDraftHistoryAndMigration({
    ...options,
    setPendingConfirmation,
  })
  const {
    setFormalVersions,
    setUncommittedDrafts,
    resetHistoryForProjectSwitch,
    ...historyPublic
  } = history

  const checkSetFingerprint = useMemo(
    () =>
      computeCheckSetFingerprint({
        projectId,
        baseRevision,
        draftRevision,
        modelFingerprint: canvasState.model.fingerprint,
        drawingFingerprint: canvasState.drawing.fingerprint,
        checks: canvasState.checks,
      }),
    [
      projectId,
      baseRevision,
      draftRevision,
      canvasState.model.fingerprint,
      canvasState.drawing.fingerprint,
      canvasState.checks,
    ],
  )

  const completionReadiness = useMemo(
    () =>
      evaluateCompletionReadiness({
        draftRevision,
        model: canvasState.model,
        drawing: canvasState.drawing,
        drawingFailure: canvasState.drawingFailure,
        requirements: canvasState.requirements,
        checks: canvasState.checks,
        checksInProgress: canvasState.checksInProgress,
        features: canvasState.features,
      }),
    [
      draftRevision,
      canvasState.model,
      canvasState.drawing,
      canvasState.drawingFailure,
      canvasState.requirements,
      canvasState.checks,
      canvasState.checksInProgress,
      canvasState.features,
    ],
  )

  const partName = canvasState.features[0]?.partName || projectName
  const hasSaveableResult =
    draftRevision !== null ||
    canvasState.model.status === 'ready' ||
    canvasState.drawing.status === 'ready'

  const confirmationStillValid =
    completionReadiness.canSaveFormal &&
    isBoundConfirmationValid(pendingConfirmation, {
      projectId,
      baseRevision,
      draftRevision,
      checkSetFingerprint,
    })

  useEffect(() => {
    if (!pendingConfirmation || confirmationStillValid) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      setPendingConfirmation(null)
      setInvalidatedConfirmationNotice(
        '草稿修订、就绪状态或检查集指纹已变化，原一次性人工确认已自动失效，请重新复核后再确认提交。',
      )
    })
    return () => {
      cancelled = true
    }
  }, [pendingConfirmation, confirmationStillValid])

  const activePendingConfirmation = confirmationStillValid ? pendingConfirmation : null
  const effectiveInvalidatedConfirmationNotice =
    pendingConfirmation && !confirmationStillValid
      ? '草稿修订、就绪状态或检查集指纹已变化，原一次性人工确认已自动失效，请重新复核后再确认提交。'
      : invalidatedConfirmationNotice

  const canUndoBlockedDraft =
    completionReadiness.blockingChecks.length > 0 ||
    completionReadiness.blockingRequirements.length > 0 ||
    history.uncommittedDrafts.some((d) => d.status === 'blocked' || d.canUndo)

  const currentUncommittedDraft = draftRevision
    ? history.uncommittedDrafts.find((d) => d.draftRevision === draftRevision)
    : undefined
  const canUndoInCompletionView =
    draftRevision !== null &&
    (currentUncommittedDraft ? currentUncommittedDraft.canUndo !== false : true)

  const handleStartOneTimeConfirm = () => {
    if (!completionReadiness.canSaveFormal || !draftRevision) return
    confirmSeqRef.current += 1
    const bound = createBoundConfirmation({
      projectId,
      baseRevision,
      draftRevision,
      checkSetFingerprint,
      seq: confirmSeqRef.current,
    })
    setPendingConfirmation(bound)
    setInvalidatedConfirmationNotice(null)
    setCommitFeedback(null)
  }

  const handleCancelOneTimeConfirm = () => {
    setPendingConfirmation(null)
    setInvalidatedConfirmationNotice(null)
  }

  const handleConfirmCommitFormal = async (): Promise<void> => {
    const liveReadiness = evaluateCompletionReadiness({
      draftRevision,
      model: canvasState.model,
      drawing: canvasState.drawing,
      drawingFailure: canvasState.drawingFailure,
      requirements: canvasState.requirements,
      checks: canvasState.checks,
      checksInProgress: canvasState.checksInProgress,
      features: canvasState.features,
    })
    const liveFingerprint = computeCheckSetFingerprint({
      projectId,
      baseRevision,
      draftRevision,
      modelFingerprint: canvasState.model.fingerprint,
      drawingFingerprint: canvasState.drawing.fingerprint,
      checks: canvasState.checks,
    })

    if (
      !activePendingConfirmation ||
      !liveReadiness.canSaveFormal ||
      !isBoundConfirmationValid(activePendingConfirmation, {
        projectId,
        baseRevision,
        draftRevision,
        checkSetFingerprint: liveFingerprint,
      })
    ) {
      setInvalidatedConfirmationNotice(
        '草稿修订、就绪状态或检查集指纹已变化，原一次性人工确认已自动失效，请重新复核后再确认提交。',
      )
      setPendingConfirmation(null)
      return
    }
    if (!m3Probe.capabilities.commitM3ApprovedDraft) {
      setCommitFeedback({
        ok: false,
        message: '后端尚未接线/不可用（缺失方法：commitM3ApprovedDraft），无法提交正式版本。',
      })
      return
    }

    const tracker = trackerRef.current
    tracker.commitRequestEpoch += 1
    const capturedCommitEpoch = tracker.commitRequestEpoch
    const capturedProjectId = activePendingConfirmation.projectId
    const capturedBaseRevision = activePendingConfirmation.baseRevision
    const capturedDraftRevision = activePendingConfirmation.draftRevision
    const capturedCheckSetFingerprint = activePendingConfirmation.checkSetFingerprint
    const capturedScopeEpoch = tracker.scopeEpoch

    const requestId = allocateRequestId('commit-formal')
    setCommitPending(true)
    setCommitFeedback(null)

    let result
    try {
      result = await transport.commitApprovedDraft({
        projectId: activePendingConfirmation.projectId,
        baseRevision: activePendingConfirmation.baseRevision,
        draftRevision: activePendingConfirmation.draftRevision,
        checkSetFingerprint: activePendingConfirmation.checkSetFingerprint,
        confirmationToken: activePendingConfirmation.confirmationToken,
        requestId,
      })
    } catch (err) {
      result = {
        ok: false as const,
        error: normalizeM3BridgeError(err, '正式版本提交异常'),
      }
    }

    if (
      !tracker.mounted ||
      tracker.commitRequestEpoch !== capturedCommitEpoch ||
      tracker.projectId !== capturedProjectId ||
      tracker.scopeEpoch !== capturedScopeEpoch ||
      tracker.draftRevision !== capturedDraftRevision
    ) {
      if (tracker.mounted && tracker.commitRequestEpoch === capturedCommitEpoch) {
        setCommitPending(false)
      }
      onDiscardedStale()
      return
    }
    setCommitPending(false)

    if (!result.ok) {
      setCommitFeedback({
        ok: false,
        message: `正式版本提交失败（${result.error.code}）：${result.error.message}`,
      })
      if (
        result.error.code === 'CONFIRMATION_EXPIRED' ||
        result.error.code === 'FINGERPRINT_MISMATCH'
      ) {
        setPendingConfirmation(null)
        setInvalidatedConfirmationNotice(
          `原确认已失效（${result.error.code}），请重新复核后再确认提交。`,
        )
      }
      return
    }

    const committed = result.value
    if (
      committed.projectId !== tracker.projectId ||
      committed.committedDraftRevision !== capturedDraftRevision
    ) {
      onDiscardedStale()
      return
    }
    if (
      committed.checkSetFingerprint !== capturedCheckSetFingerprint ||
      (committed.previousBaseRevision ?? null) !== (capturedBaseRevision ?? null)
    ) {
      setPendingConfirmation(null)
      setCommitFeedback({
        ok: false,
        message: `正式版本提交绑定校验失败：返回指纹（${committed.checkSetFingerprint}）或基线版本（${committed.previousBaseRevision ?? '无'}）与确认绑定不一致，已拒绝投影。`,
      })
      onDiscardedStale()
      return
    }
    setPendingConfirmation(null)
    setInvalidatedConfirmationNotice(null)
    setBaseRevision(committed.committedRevision)
    setDraftRevision(committed.nextDraftRevision ?? null)
    setFormalVersions((prev) => [
      {
        revision: committed.committedRevision,
        committedAtLabel: committed.committedAtLabel ?? '刚刚提交',
        summary:
          committed.summary ??
          `由 ${formatRevisionDisplay(committed.committedDraftRevision)} 经人工确认提交`,
        checkSummary: `检查集指纹 ${committed.checkSetFingerprint}`,
        isCurrent: true,
      },
      ...prev.map((item) => ({ ...item, isCurrent: false })),
    ])
    setUncommittedDrafts((prev) =>
      prev.filter((d) => d.draftRevision !== committed.committedDraftRevision),
    )
    setCanvasState((prev) => ({
      ...prev,
      currentRevision: committed.committedRevision,
      history: [
        {
          id: `hist-commit-${requestId}`,
          sequence: prev.lastEventSequence + 1,
          revision: committed.committedRevision,
          kind: 'revision',
          status: 'ready',
          title: `已提交正式版本 ${formatRevisionDisplay(committed.committedRevision)}`,
          detail: `由 ${formatRevisionDisplay(committed.committedDraftRevision)} 提交（检查集指纹 ${committed.checkSetFingerprint}）。`,
        },
        ...prev.history,
      ],
    }))
    setCommitFeedback({
      ok: true,
      message: `已正式保存版本 ${formatRevisionDisplay(committed.committedRevision)}（${committed.committedRevision}）。`,
    })
  }

  const resetForProjectSwitch = useCallback(
    (params: ReviewAndCommitSwitchResetParams) => {
      setShowCompletionView(false)
      setPendingConfirmation(null)
      setInvalidatedConfirmationNotice(null)
      setCommitPending(false)
      setCommitFeedback(null)
      resetHistoryForProjectSwitch(params)
    },
    [resetHistoryForProjectSwitch],
  )

  return {
    showCompletionView,
    setShowCompletionView,
    partName,
    hasSaveableResult,
    checkSetFingerprint,
    completionReadiness,
    activePendingConfirmation,
    effectiveInvalidatedConfirmationNotice,
    commitPending,
    setCommitPending,
    commitFeedback,
    setCommitFeedback,
    setPendingConfirmation,
    canUndoBlockedDraft,
    canUndoInCompletionView,
    ...historyPublic,
    handleStartOneTimeConfirm,
    handleCancelOneTimeConfirm,
    handleConfirmCommitFormal,
    resetForProjectSwitch,
  }
}
