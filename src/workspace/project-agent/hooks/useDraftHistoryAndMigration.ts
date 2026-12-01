import {
  useCallback,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react'
import type { ElectronTransport } from '../../../transport/electronTransport'
import {
  createInitialM2CanvasState,
  formatRevisionDisplay,
  type M2CanvasState,
} from '../m2WorkbenchBridge'
import {
  normalizeM3BridgeError,
  type M3BoundConfirmation,
  type M3FormalVersionItem,
  type M3MigrationReport,
  type M3ReopenRestoreStatus,
  type M3UncommittedDraftItem,
} from '../m3WorkbenchBridge'
import type { WorkbenchTracker } from '../workbenchHelpers'

export interface UseDraftHistoryAndMigrationOptions {
  readonly transport: ElectronTransport
  readonly trackerRef: MutableRefObject<WorkbenchTracker>
  readonly baseRevision: string | null
  readonly draftRevision: string | null
  readonly resolvedInitialProjectName: string
  readonly resolvedInitialBaseRevision: string | null
  readonly resolvedInitialDraftRevision: string | null
  readonly initialFormalVersions?: readonly M3FormalVersionItem[]
  readonly initialUncommittedDrafts?: readonly M3UncommittedDraftItem[]
  readonly initialRestoreStatus: M3ReopenRestoreStatus | null
  readonly initialMigrationReport: M3MigrationReport | null
  readonly setCanvasState: Dispatch<SetStateAction<M2CanvasState>>
  readonly setDraftRevision: Dispatch<SetStateAction<string | null>>
  readonly setPendingConfirmation: Dispatch<SetStateAction<M3BoundConfirmation | null>>
  readonly allocateRequestId: (prefix: string) => string
  readonly onDiscardedStale: () => void
}

export interface DraftHistorySwitchResetParams {
  readonly nextProjectName: string
  readonly nextBaseRevision: string | null
  readonly nextDraftRevision: string | null
  readonly nextFormalVersions?: readonly M3FormalVersionItem[]
  readonly nextUncommittedDrafts?: readonly M3UncommittedDraftItem[]
  readonly nextRestoreStatus?: M3ReopenRestoreStatus | null
  readonly nextMigrationReport?: M3MigrationReport | null
}

/**
 * Manages formal version / uncommitted draft history, blocked-draft undo,
 * reopen restore status, and legacy migration report inspection.
 */
export function useDraftHistoryAndMigration({
  transport,
  trackerRef,
  baseRevision,
  draftRevision,
  resolvedInitialProjectName,
  resolvedInitialBaseRevision,
  resolvedInitialDraftRevision,
  initialFormalVersions,
  initialUncommittedDrafts,
  initialRestoreStatus,
  initialMigrationReport,
  setCanvasState,
  setDraftRevision,
  setPendingConfirmation,
  allocateRequestId,
  onDiscardedStale,
}: UseDraftHistoryAndMigrationOptions) {
  const m3Probe = transport.probes.m3

  const [undoPending, setUndoPending] = useState(false)
  const [undoFeedback, setUndoFeedback] = useState<string | null>(null)
  const [formalVersions, setFormalVersions] = useState<readonly M3FormalVersionItem[]>(() => {
    if (initialFormalVersions !== undefined) return initialFormalVersions
    if (!resolvedInitialBaseRevision) return []
    return [
      {
        revision: resolvedInitialBaseRevision,
        committedAtLabel: '已保存基线',
        summary: `${resolvedInitialProjectName} 正式基线版本`,
        isCurrent: true,
      },
    ]
  })
  const [uncommittedDrafts, setUncommittedDrafts] = useState<readonly M3UncommittedDraftItem[]>(
    () => {
      if (initialUncommittedDrafts !== undefined) return initialUncommittedDrafts
      if (!resolvedInitialDraftRevision) return []
      return [
        {
          draftRevision: resolvedInitialDraftRevision,
          baseRevision: resolvedInitialBaseRevision,
          updatedAtLabel: '当前工作草稿',
          status: 'in_progress',
          summary: '尚未提交的独立草稿修订',
          canUndo: true,
        },
      ]
    },
  )
  const [restoreStatus, setRestoreStatus] = useState<M3ReopenRestoreStatus | null>(
    initialRestoreStatus,
  )
  const [migrationReport, setMigrationReport] = useState<M3MigrationReport | null>(
    initialMigrationReport,
  )
  const [migrationDrawerOpen, setMigrationDrawerOpen] = useState(false)
  const [migrationLoading, setMigrationLoading] = useState(false)
  const [migrationNotice, setMigrationNotice] = useState<string | null>(null)

  const handleUndoBlockedDraft = async (): Promise<void> => {
    setUndoFeedback(null)
    if (!m3Probe.capabilities.undoDraftChange) {
      setUndoFeedback('后端尚未接线/不可用（缺失方法：undoDraftChange），无法撤销草稿修改。')
      return
    }
    const tracker = trackerRef.current
    const capturedProjectId = tracker.projectId
    const capturedSwitchEpoch = tracker.switchProjectEpoch
    const capturedScopeEpoch = tracker.scopeEpoch
    tracker.undoRequestEpoch += 1
    const capturedUndoEpoch = tracker.undoRequestEpoch
    const requestId = allocateRequestId('undo-draft')
    setUndoPending(true)
    let result
    try {
      result = await transport.undoDraftChange({
        projectId: capturedProjectId,
        draftRevision,
        requestId,
      })
    } catch (err) {
      result = {
        ok: false as const,
        error: normalizeM3BridgeError(err, '撤销草稿修改异常'),
      }
    }
    if (
      !tracker.mounted ||
      tracker.projectId !== capturedProjectId ||
      tracker.switchProjectEpoch !== capturedSwitchEpoch ||
      tracker.scopeEpoch !== capturedScopeEpoch ||
      tracker.undoRequestEpoch !== capturedUndoEpoch
    ) {
      if (tracker.mounted && tracker.undoRequestEpoch === capturedUndoEpoch) {
        setUndoPending(false)
      }
      onDiscardedStale()
      return
    }
    setUndoPending(false)
    if (!result.ok) {
      setUndoFeedback(`撤销失败（${result.error.code}）：${result.error.message}`)
      return
    }

    const undone = result.value
    if (undone.projectId !== tracker.projectId) {
      onDiscardedStale()
      return
    }
    setDraftRevision(undone.restoredDraftRevision)
    setPendingConfirmation(null)
    setUncommittedDrafts((prev) => {
      const filtered = prev.filter((d) => d.draftRevision !== undone.previousDraftRevision)
      if (!undone.restoredDraftRevision) return filtered
      const existing = filtered.find((d) => d.draftRevision === undone.restoredDraftRevision)
      if (existing) {
        return filtered.map((d) =>
          d.draftRevision === undone.restoredDraftRevision
            ? { ...d, status: 'passed', summary: undone.summary }
            : d,
        )
      }
      return [
        {
          draftRevision: undone.restoredDraftRevision,
          baseRevision,
          updatedAtLabel: '撤销后恢复',
          status: 'passed',
          summary: undone.summary,
          canUndo: false,
        },
        ...filtered,
      ]
    })
    setCanvasState((prev) => {
      const snap = undone.previewSnapshot
      const nextState = snap
        ? createInitialM2CanvasState({
            projectId: prev.projectId,
            initialDraftRevision: undone.restoredDraftRevision,
            initialBaseRevision: baseRevision,
            initialPreviewSnapshot: {
              ...snap,
              history: prev.history,
            },
            initialViewMode: prev.viewMode,
          })
        : {
            ...prev,
            currentRevision: undone.restoredDraftRevision ?? baseRevision,
          }
      trackerRef.current.drawingFailureGeneration = nextState.drawingFailureGeneration
      trackerRef.current.drawingStateGeneration = nextState.drawingStateGeneration
      return {
        ...nextState,
        history: [
          {
            id: `hist-undo-${requestId}`,
            sequence: prev.lastEventSequence + 1,
            revision: undone.restoredDraftRevision,
            kind: 'revision',
            status: 'ready',
            title: `已撤销被阻塞草稿修改，恢复至 ${formatRevisionDisplay(undone.restoredDraftRevision)}`,
            detail: undone.summary,
          },
          ...prev.history,
        ],
      }
    })
    setUndoFeedback(
      `已撤销被阻塞的草稿修改，恢复至 ${formatRevisionDisplay(undone.restoredDraftRevision)}：${undone.summary}`,
    )
  }

  const handleLoadMigrationReport = async (): Promise<void> => {
    setMigrationNotice(null)
    if (!m3Probe.capabilities.getMigrationReport) {
      setMigrationNotice(
        '后端尚未接线/不可用（缺失方法：getMigrationReport），无法读取旧项目迁移差异报告。',
      )
      return
    }
    const tracker = trackerRef.current
    const capturedProjectId = tracker.projectId
    const capturedSwitchEpoch = tracker.switchProjectEpoch
    const capturedScopeEpoch = tracker.scopeEpoch
    tracker.migrationRequestEpoch += 1
    const capturedMigrationEpoch = tracker.migrationRequestEpoch
    setMigrationLoading(true)
    let result
    try {
      result = await transport.getMigrationReport({
        projectId: capturedProjectId,
      })
    } catch (err) {
      result = {
        ok: false as const,
        error: normalizeM3BridgeError(err, '读取迁移报告异常'),
      }
    }
    if (
      !tracker.mounted ||
      tracker.projectId !== capturedProjectId ||
      tracker.switchProjectEpoch !== capturedSwitchEpoch ||
      tracker.scopeEpoch !== capturedScopeEpoch ||
      tracker.migrationRequestEpoch !== capturedMigrationEpoch
    ) {
      if (tracker.mounted && tracker.migrationRequestEpoch === capturedMigrationEpoch) {
        setMigrationLoading(false)
      }
      onDiscardedStale()
      return
    }
    setMigrationLoading(false)
    if (!result.ok) {
      setMigrationNotice(`读取迁移报告失败（${result.error.code}）：${result.error.message}`)
      return
    }
    if (!result.value) {
      setMigrationNotice('当前项目无旧格式迁移差异记录。')
      return
    }
    if (result.value.projectId !== tracker.projectId) {
      onDiscardedStale()
      return
    }
    setMigrationReport(result.value)
    setMigrationDrawerOpen(true)
    setMigrationNotice(`已加载 ${result.value.sourceFormat} 迁移差异报告。`)
  }

  const resetHistoryForProjectSwitch = useCallback((params: DraftHistorySwitchResetParams) => {
    setUndoPending(false)
    setUndoFeedback(null)
    setMigrationDrawerOpen(false)
    setMigrationLoading(false)
    setMigrationNotice(null)
    setFormalVersions(
      params.nextFormalVersions ??
        (params.nextBaseRevision
          ? [
              {
                revision: params.nextBaseRevision,
                committedAtLabel: '已保存基线',
                summary: `${params.nextProjectName} 正式基线版本`,
                isCurrent: true,
              },
            ]
          : []),
    )
    setUncommittedDrafts(
      params.nextUncommittedDrafts ??
        (params.nextDraftRevision
          ? [
              {
                draftRevision: params.nextDraftRevision,
                baseRevision: params.nextBaseRevision,
                updatedAtLabel: '当前工作草稿',
                status: 'in_progress',
                summary: '尚未提交的独立草稿修订',
                canUndo: true,
              },
            ]
          : []),
    )
    setRestoreStatus(params.nextRestoreStatus ?? null)
    setMigrationReport(params.nextMigrationReport ?? null)
  }, [])

  return {
    undoPending,
    undoFeedback,
    formalVersions,
    setFormalVersions,
    uncommittedDrafts,
    setUncommittedDrafts,
    restoreStatus,
    migrationReport,
    migrationDrawerOpen,
    setMigrationDrawerOpen,
    migrationLoading,
    migrationNotice,
    handleUndoBlockedDraft,
    handleLoadMigrationReport,
    resetHistoryForProjectSwitch,
  }
}
