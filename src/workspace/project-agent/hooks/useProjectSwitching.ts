import {
  useCallback,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react'
import {
  cloneTemplateToDraft,
  findBuiltinTemplateForProject,
  type BuiltinTemplateId,
} from '../../../templates/registry'
import type {
  AssemblyModelV1,
  PartMesh,
  SimulationLoopSpec,
} from '../assembly3dTypes'
import type { M1ConnectionSource } from '../m1WorkbenchBridge'
import type { M2PreviewSnapshot } from '../m2WorkbenchBridge'
import { persistWorkbenchSessionPrefs } from '../workbenchTheme'
import type {
  M3FormalVersionItem,
  M3MigrationReport,
  M3ReopenRestoreStatus,
  M3UncommittedDraftItem,
} from '../m3WorkbenchBridge'
import type { WorkbenchLocalProject, WorkbenchTracker } from '../workbenchHelpers'
import type { ReviewAndCommitSwitchResetParams } from './useReviewAndCommit'

export interface ProjectSwitchResetParams {
  readonly nextProjectId: string
  readonly nextProjectName: string
  readonly nextBaseRevision: string | null
  readonly nextDraftRevision: string | null
  readonly nextPreviewSnapshot?: Partial<M2PreviewSnapshot>
  readonly nextFormalVersions?: readonly M3FormalVersionItem[]
  readonly nextUncommittedDrafts?: readonly M3UncommittedDraftItem[]
  readonly nextRestoreStatus?: M3ReopenRestoreStatus | null
  readonly nextMigrationReport?: M3MigrationReport | null
}

export interface UseProjectSwitchingOptions {
  readonly trackerRef: MutableRefObject<WorkbenchTracker>
  readonly connectionSource: M1ConnectionSource
  readonly setProjectId: Dispatch<SetStateAction<string>>
  readonly setProjectName: Dispatch<SetStateAction<string>>
  readonly setBaseRevision: Dispatch<SetStateAction<string | null>>
  readonly setDraftRevision: Dispatch<SetStateAction<string | null>>
  readonly setHasRealRequirementsContext: Dispatch<SetStateAction<boolean>>
  readonly setScopeEpoch: Dispatch<SetStateAction<number>>
  readonly setSkippedConnection: Dispatch<SetStateAction<boolean>>
  readonly setShowOnboarding: Dispatch<SetStateAction<boolean>>
  readonly setTakeoverNotice: Dispatch<SetStateAction<string | null>>
  readonly resetAgentConnection: () => void
  readonly resetAuthority: () => void
  readonly resetChat: () => void
  readonly resetReview: (params: ReviewAndCommitSwitchResetParams) => void
  readonly resetViewport: (params: {
    readonly nextProjectId: string
    readonly nextBaseRevision: string | null
    readonly nextDraftRevision: string | null
    readonly nextPreviewSnapshot?: Partial<M2PreviewSnapshot>
  }) => void
}

/**
 * Coordinates project and template switching across all workbench domain hooks:
 * - Advances fencing epochs on trackerRef
 * - Resets project-scoped state across authority, connection, chat, review, and viewport
 * - Clones built-in templates into independent drafts and persists onboarding prefs
 */
export function useProjectSwitching({
  trackerRef,
  connectionSource,
  setProjectId,
  setProjectName,
  setBaseRevision,
  setDraftRevision,
  setHasRealRequirementsContext,
  setScopeEpoch,
  setSkippedConnection,
  setShowOnboarding,
  setTakeoverNotice,
  resetAgentConnection,
  resetAuthority,
  resetChat,
  resetReview,
  resetViewport,
}: UseProjectSwitchingOptions) {
  const [activeTemplateContext, setActiveTemplateContext] = useState<{
    readonly assembly3d: AssemblyModelV1
    readonly partMeshes: readonly PartMesh[]
    readonly simulationSpec: SimulationLoopSpec
  } | null>(null)

  const resetProjectScopedStateForSwitch = useCallback(
    (params: ProjectSwitchResetParams) => {
      setProjectId(params.nextProjectId)
      setProjectName(params.nextProjectName)
      setBaseRevision(params.nextBaseRevision)
      setDraftRevision(params.nextDraftRevision)
      setHasRealRequirementsContext(params.nextPreviewSnapshot?.requirements !== undefined)

      resetAgentConnection()
      resetAuthority()
      resetChat()
      resetReview({
        nextProjectName: params.nextProjectName,
        nextBaseRevision: params.nextBaseRevision,
        nextDraftRevision: params.nextDraftRevision,
        nextFormalVersions: params.nextFormalVersions,
        nextUncommittedDrafts: params.nextUncommittedDrafts,
        nextRestoreStatus: params.nextRestoreStatus,
        nextMigrationReport: params.nextMigrationReport,
      })
      resetViewport({
        nextProjectId: params.nextProjectId,
        nextBaseRevision: params.nextBaseRevision,
        nextDraftRevision: params.nextDraftRevision,
        nextPreviewSnapshot: params.nextPreviewSnapshot,
      })
    },
    [
      setProjectId,
      setProjectName,
      setBaseRevision,
      setDraftRevision,
      setHasRealRequirementsContext,
      resetAgentConnection,
      resetAuthority,
      resetChat,
      resetReview,
      resetViewport,
    ],
  )

  const advanceEpochs = (
    nextProjectId: string,
    nextDraftRevision: string | null,
    strictGuard: boolean,
  ) => {
    const tracker = trackerRef.current
    tracker.projectId = nextProjectId
    tracker.draftRevision = nextDraftRevision
    tracker.scopeEpoch += 1
    tracker.modelApiTestEpoch += 1
    tracker.commitRequestEpoch += 1
    tracker.switchProjectEpoch += 1
    tracker.takeoverRequestEpoch += 1
    tracker.readonlyAuthRequestEpoch += 1
    tracker.retryDrawingEpoch += 1
    tracker.undoRequestEpoch += 1
    tracker.migrationRequestEpoch += 1
    tracker.strictEpochGuard = strictGuard
    tracker.activeChatRequestId = null
    tracker.activeTestRequestId = null
    tracker.lastEventSequence = 0
    setScopeEpoch(tracker.scopeEpoch)
  }

  const handleOpenLocalProject = (
    item: WorkbenchLocalProject,
    options?: { readonly keepOnboardingOpen?: boolean },
  ) => {
    const matchedTemplate = findBuiltinTemplateForProject(item.projectId, item.templateId)
    const clonedTemplate = matchedTemplate
      ? cloneTemplateToDraft(matchedTemplate.templateId, {
          projectId: item.projectId,
          projectName: item.projectName,
          draftRevision: item.draftRevision ?? item.baseRevision ?? undefined,
        })
      : null
    const nextPreviewSnapshot: Partial<M2PreviewSnapshot> | undefined = clonedTemplate
      ? {
          ...clonedTemplate.previewSnapshot,
          projectId: item.projectId,
          currentRevision:
            item.draftRevision ?? item.baseRevision ?? clonedTemplate.previewSnapshot.currentRevision,
          model: {
            ...clonedTemplate.previewSnapshot.model,
            revision:
              item.draftRevision ?? item.baseRevision ?? clonedTemplate.previewSnapshot.model.revision,
            isDraft: Boolean(item.draftRevision),
          },
          drawing: {
            ...clonedTemplate.previewSnapshot.drawing,
            revision:
              item.draftRevision ?? item.baseRevision ?? clonedTemplate.previewSnapshot.drawing.revision,
            isDraft: Boolean(item.draftRevision),
          },
        }
      : undefined

    advanceEpochs(
      item.projectId,
      item.draftRevision,
      Boolean(trackerRef.current.strictEpochGuardByProject[item.projectId]),
    )
    setSkippedConnection(connectionSource === 'none')
    if (!options?.keepOnboardingOpen) {
      setShowOnboarding(false)
      persistWorkbenchSessionPrefs({
        skippedOnboarding: true,
        ...(matchedTemplate ? { templateId: matchedTemplate.templateId } : {}),
      })
    } else if (matchedTemplate) {
      persistWorkbenchSessionPrefs({
        templateId: matchedTemplate.templateId,
      })
    }
    setActiveTemplateContext(
      clonedTemplate
        ? {
            assembly3d: clonedTemplate.assembly3d,
            partMeshes: clonedTemplate.partMeshes,
            simulationSpec: clonedTemplate.simulationSpec,
          }
        : null,
    )
    resetProjectScopedStateForSwitch({
      nextProjectId: item.projectId,
      nextProjectName: item.projectName,
      nextBaseRevision: item.baseRevision,
      nextDraftRevision: item.draftRevision,
      nextPreviewSnapshot,
    })
    setTakeoverNotice(`已打开本地项目：${item.projectName}（${item.projectId}）。`)
  }

  const handleOpenBuiltinTemplate = (templateId: BuiltinTemplateId) => {
    const cloned = cloneTemplateToDraft(templateId)
    advanceEpochs(cloned.projectId, cloned.draftRevision, false)
    setSkippedConnection(connectionSource === 'none')
    setShowOnboarding(false)
    persistWorkbenchSessionPrefs({
      skippedOnboarding: true,
      templateId,
    })
    setActiveTemplateContext({
      assembly3d: cloned.assembly3d,
      partMeshes: cloned.partMeshes,
      simulationSpec: cloned.simulationSpec,
    })
    resetProjectScopedStateForSwitch({
      nextProjectId: cloned.projectId,
      nextProjectName: cloned.projectName,
      nextBaseRevision: cloned.baseRevision,
      nextDraftRevision: cloned.draftRevision,
      nextPreviewSnapshot: cloned.previewSnapshot,
    })
    setTakeoverNotice(`已从只读模板创建独立草稿：${cloned.projectName}（${cloned.projectId}）。`)
  }

  return {
    activeTemplateContext,
    resetProjectScopedStateForSwitch,
    handleOpenLocalProject,
    handleOpenBuiltinTemplate,
  }
}
