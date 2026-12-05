import { useEffect, useMemo, useRef, useState } from 'react'
import './ProjectAgentPanel.css'
import './motion/industrial-motion.css'
import { IndustrialBootSplash } from './components/IndustrialBootSplash'
import { resolveWorkbenchTransport, type ElectronTransport } from '../../transport/electronTransport'
import type { CliChatAttachment, Transport } from '../../transport/types'
import {
  callImportStepToProject,
  hasAssemblyRuntimeMethod,
  type ImportStepToProjectSuccess,
} from './assemblyRuntimeAdapter'
import type { ViewportSnapshotHandle } from './M2ThreeMeshViewport'
import type {
  AiGdtDraftItem,
  AiMateDraftItem,
  AiPhysicsDraftItem,
  AssemblyModelV1,
  DatumDefinition,
  GdtFeatureControl,
  PartDisplacementField,
  PartMesh,
  SimulationLoopSpec,
  WorkbenchSidebarSection,
} from './assembly3dTypes'
import type {
  M1ConnectionStatusSnapshot,
  M1ExternalActivityItem,
  M1SelectedObjectRef,
  M1TaskbookReference,
} from './m1WorkbenchBridge'
import {
  formatRevisionDisplay,
  type M2PreviewSnapshot,
  type M2ViewMode,
} from './m2WorkbenchBridge'
import { M2CenterCanvas } from './M2CenterCanvas'
import type {
  M3FormalVersionItem,
  M3MigrationReport,
  M3ReopenRestoreStatus,
  M3UncommittedDraftItem,
} from './m3WorkbenchBridge'
import type {
  WorkbenchChatMessage,
  WorkbenchLocalProject,
} from './workbenchHelpers'
import { useAssembly3dM1b } from './hooks/useAssembly3dM1b'
import { usePhysicsM4f1 } from './hooks/usePhysicsM4f1'
import { useWorkbenchLayout } from './hooks/useWorkbenchLayout'
import {
  useWorkbenchSession,
  type DesktopProjectOpenForAuthResult,
  type OnboardingStep,
} from './hooks/useWorkbenchSession'
import { StartupTopBar, WorkbenchTopBar } from './components/WorkbenchTopBar'
import { WorkbenchStatusBanners } from './components/WorkbenchStatusBanners'
import {
  OnboardingWizard,
  readRecentProjects,
  recordRecentProject,
  type OnboardingProjectActionFeedback,
  type RecentProjectRecord,
} from './components/OnboardingWizard'
import { CollaborationSidebar } from './components/CollaborationSidebar'
import { persistWorkbenchSessionPrefs } from './workbenchTheme'

export type { WorkbenchLocalProject, WorkbenchChatMessage, DesktopProjectOpenForAuthResult }

export type DesktopFileActionResult =
  | {
      readonly ok: true
      readonly message: string
      readonly projectId?: string
      readonly fileName?: string
      readonly importedGeometry?: ImportStepToProjectSuccess
    }
  | { readonly ok: false; readonly cancelled: true }
  | { readonly ok: false; readonly cancelled?: false; readonly message: string }

export interface ProjectAgentM1WorkbenchProps {
  /** Optional unified M0 Transport (ElectronTransport or custom Transport). */
  readonly transport?: ElectronTransport | Transport
  /** Legacy preload bridge injection (100% backward compatible). */
  readonly bridge?: unknown
  readonly m2Bridge?: unknown
  readonly m3Bridge?: unknown
  readonly authorizationBridge?: unknown
  readonly initialProjectId?: string
  readonly initialProjectName?: string
  readonly initialProjectPath?: string | null
  readonly initialBaseRevision?: string | null
  readonly initialDraftRevision?: string | null
  /** Desktop host binding metadata for launching native file selection before readonly auth when unbound. */
  readonly desktopBoundProjectId?: string | null
  readonly onOpenDesktopProject?: (options?: {
    readonly fromOnboarding?: boolean
  }) => Promise<DesktopProjectOpenForAuthResult>
  readonly onCreateDesktopProject?: (
    projectName?: string,
    options?: { readonly fromOnboarding?: boolean },
  ) => Promise<DesktopFileActionResult>
  readonly onSaveDesktopProject?: (options?: {
    readonly saveAs?: boolean
    readonly projectName?: string
  }) => Promise<DesktopFileActionResult>
  readonly onImportDesktopStep?: (options?: {
    readonly fromOnboarding?: boolean
  }) => Promise<DesktopFileActionResult>
  readonly onRequestDesktopProjectForReadonlyAuth?: (
    requestedProjectId: string,
  ) => Promise<DesktopProjectOpenForAuthResult>
  readonly autoRequestReadonlyAuth?: boolean
  readonly onAutoReadonlyAuthConsumed?: () => void
  readonly localProjects?: readonly WorkbenchLocalProject[]
  readonly initialRecentProjects?: readonly RecentProjectRecord[]
  readonly availableObjects?: readonly M1SelectedObjectRef[]
  readonly availableTaskbooks?: readonly M1TaskbookReference[]
  readonly initialConnectionSnapshot?: Partial<M1ConnectionStatusSnapshot>
  readonly initialActivities?: readonly M1ExternalActivityItem[]
  readonly initialMessages?: readonly WorkbenchChatMessage[]
  readonly initialShowOnboarding?: boolean
  readonly initialOnboardingStep?: OnboardingStep
  readonly initialHasActiveProject?: boolean
  readonly initialPreviewSnapshot?: Partial<M2PreviewSnapshot>
  readonly initialViewMode?: M2ViewMode
  readonly initialSidebarSection?: WorkbenchSidebarSection
  readonly initialShowCompletionView?: boolean
  readonly initialFormalVersions?: readonly M3FormalVersionItem[]
  readonly initialUncommittedDrafts?: readonly M3UncommittedDraftItem[]
  readonly initialRestoreStatus?: M3ReopenRestoreStatus | null
  readonly initialMigrationReport?: M3MigrationReport | null
  readonly forceNarrowViewport?: boolean
  readonly clipboardWriter?: (text: string) => Promise<void> | void
  readonly className?: string
  /** M1B 3D assembly feature flag & initial 3D assembly context. */
  readonly feature3dAssemblyM1?: boolean
  readonly initialAssembly3d?: AssemblyModelV1
  readonly initialPartMeshes?: readonly PartMesh[]
  readonly initialAiMateDrafts?: readonly AiMateDraftItem[]
  readonly initialAiGdtDrafts?: readonly AiGdtDraftItem[]
  readonly initialAiPhysicsDrafts?: readonly AiPhysicsDraftItem[]
  readonly initialDisplacementFields?: readonly PartDisplacementField[]
  readonly initialDatums?: readonly DatumDefinition[]
  readonly initialGdtControls?: readonly GdtFeatureControl[]
  readonly initialSimulationSpec?: SimulationLoopSpec
}

export function ProjectAgentM1Workbench({
  transport: transportProp,
  bridge: bridgeProp,
  m2Bridge: m2BridgeProp,
  m3Bridge: m3BridgeProp,
  authorizationBridge: authorizationBridgeProp,
  initialProjectId = 'proj-plate-01',
  initialProjectName = '安装板项目',
  initialProjectPath = null,
  initialBaseRevision = 'v1',
  initialDraftRevision = null,
  desktopBoundProjectId,
  onOpenDesktopProject,
  onCreateDesktopProject,
  onSaveDesktopProject,
  onImportDesktopStep,
  onRequestDesktopProjectForReadonlyAuth,
  autoRequestReadonlyAuth = false,
  onAutoReadonlyAuthConsumed,
  localProjects = [],
  initialRecentProjects,
  availableObjects: availableObjectsProp,
  availableTaskbooks: availableTaskbooksProp,
  initialConnectionSnapshot,
  initialActivities = [],
  initialMessages = [],
  initialShowOnboarding = true,
  initialOnboardingStep = 'project',
  initialHasActiveProject = false,
  initialPreviewSnapshot,
  initialViewMode,
  initialSidebarSection = 'conversation',
  initialShowCompletionView = false,
  initialFormalVersions,
  initialUncommittedDrafts,
  initialRestoreStatus = null,
  initialMigrationReport = null,
  forceNarrowViewport,
  clipboardWriter,
  className,
  feature3dAssemblyM1: feature3dAssemblyM1Prop,
  initialAssembly3d,
  initialPartMeshes,
  initialAiMateDrafts,
  initialAiGdtDrafts,
  initialAiPhysicsDrafts,
  initialDisplacementFields,
  initialDatums,
  initialGdtControls,
  initialSimulationSpec,
}: ProjectAgentM1WorkbenchProps) {
  const [feature3dUserOverride, setFeature3dUserOverride] = useState<boolean | undefined>(undefined)
  const [feature3dPending, setFeature3dPending] = useState(false)
  const [onboardingProjectPending, setOnboardingProjectPending] = useState<
    'new' | 'open' | 'import' | null
  >(null)
  const [onboardingProjectFeedback, setOnboardingProjectFeedback] =
    useState<OnboardingProjectActionFeedback | null>(null)
  const [canDismissOnboarding, setCanDismissOnboarding] = useState<boolean>(
    () => !initialShowOnboarding,
  )
  const [recentProjects, setRecentProjects] = useState<readonly RecentProjectRecord[]>(() =>
    initialRecentProjects ? [...initialRecentProjects] : readRecentProjects(),
  )
  const snapshotHandleRef = useRef<ViewportSnapshotHandle | null>(null)

  const rememberRecentProject = (
    entry: Omit<RecentProjectRecord, 'lastOpenedAt'>,
  ) => {
    setRecentProjects(recordRecentProject(entry))
  }
  const transport = useMemo(
    () =>
      resolveWorkbenchTransport({
        transport: transportProp,
        bridge: bridgeProp,
        m2Bridge: m2BridgeProp,
        m3Bridge: m3BridgeProp,
        authorizationBridge: authorizationBridgeProp,
      }),
    [transportProp, bridgeProp, m2BridgeProp, m3BridgeProp, authorizationBridgeProp],
  )

  const cliAssemblyRefreshRef = useRef<() => Promise<void>>(async () => {})

  const session = useWorkbenchSession({
    transport, initialProjectId, initialProjectName, initialProjectPath, initialBaseRevision, initialDraftRevision,
    desktopBoundProjectId, onRequestDesktopProjectForReadonlyAuth, autoRequestReadonlyAuth,
    onAutoReadonlyAuthConsumed, availableObjectsProp, availableTaskbooksProp,
    initialConnectionSnapshot, initialActivities, initialMessages, initialShowOnboarding,
    initialOnboardingStep,
    initialPreviewSnapshot, initialViewMode,
    initialSidebarSection: initialSidebarSection === 'simulation' ? 'conversation' : initialSidebarSection,
    initialShowCompletionView, initialFormalVersions, initialUncommittedDrafts,
    initialRestoreStatus, initialMigrationReport, forceNarrowViewport, clipboardWriter,
    onCliAssemblyRefresh: () => cliAssemblyRefreshRef.current(),
  })

  const { viewport } = session
  const effectiveAssembly3d = session.activeTemplateContext?.assembly3d ?? initialAssembly3d
  const effectivePartMeshes = session.activeTemplateContext?.partMeshes ?? initialPartMeshes
  const effectiveSimulationSpec = session.activeTemplateContext?.simulationSpec ?? initialSimulationSpec

  const effectiveFeature3dProp =
    feature3dUserOverride !== undefined ? feature3dUserOverride : feature3dAssemblyM1Prop

  const assembly3d = useAssembly3dM1b({
    transport, projectId: session.projectId, projectPath: initialProjectPath,
    hasActiveDesktopProject: initialHasActiveProject,
    baseRevision: session.baseRevision,
    draftRevision: session.draftRevision, writerEpoch: session.writerEpoch,
    feature3dAssemblyM1Prop: effectiveFeature3dProp,
    initialAssembly3d: effectiveAssembly3d, initialPartMeshes: effectivePartMeshes,
    initialAiMateDrafts, initialAiGdtDrafts, initialDatums, initialGdtControls,
    initialSimulationSpec: effectiveSimulationSpec,
    selectedObjectIds: viewport.selectedObjectIds, onSelectFeature: viewport.handleSelectFeature,
    onClearSelection: viewport.handleClearSelection, onUpdateCamera: viewport.updateCamera,
    onSetContextFeedback: viewport.setContextActionFeedback,
    onDraftRevisionUpdated: viewport.syncDraftRevision,
    onRuntimeDrawingUpdated: viewport.applyRuntimeDrawingVector,
    onBringTextToChat: (promptText) => {
      session.setActiveSidebarSection('conversation')
      session.setSidebarTab('builtin')
      session.setChatInput((prev) => (prev.trim().length > 0 ? `${prev}\n${promptText}` : promptText))
    },
  })

  useEffect(() => {
    cliAssemblyRefreshRef.current = async () => {
      const evaluated = await assembly3d.refreshAssemblyGeometry()
      await assembly3d.refreshMateDrafts()
      await assembly3d.triggerAssemblySolve(evaluated?.ok ? evaluated.assembly : undefined)
    }
  }, [assembly3d])

  const physics = usePhysicsM4f1({
    transport, enabled: assembly3d.feature3dAssemblyM1, projectId: session.projectId,
    projectPath: initialProjectPath, assembly: assembly3d.assemblyModel,
    baseRevision: session.baseRevision, draftRevision: session.draftRevision, writerEpoch: session.writerEpoch,
    partMeshes: assembly3d.partMeshes, baseSimulationResult: assembly3d.simulationResult,
    initialPhysics: assembly3d.assemblyModel.physics ?? effectiveAssembly3d?.physics,
    hasExplicitAssembly: Boolean(effectiveAssembly3d || assembly3d.assemblyModel.parts.length > 0),
    initialAiPhysicsDrafts, initialDisplacementFields,
    onSetContextFeedback: viewport.setContextActionFeedback,
    onDraftRevisionUpdated: viewport.syncDraftRevision,
  })

  const effectiveHighlightedFeatureIds = useMemo(() => {
    if (!assembly3d.feature3dAssemblyM1) {
      return viewport.highlightedFeatureIds
    }
    const next = new Set(viewport.highlightedFeatureIds)
    if (assembly3d.hoveredFeatureId) next.add(assembly3d.hoveredFeatureId)
    for (const fid of assembly3d.goldenPulseFeatureIds) next.add(fid)
    return next
  }, [
    assembly3d.feature3dAssemblyM1,
    assembly3d.hoveredFeatureId,
    assembly3d.goldenPulseFeatureIds,
    viewport.highlightedFeatureIds,
  ])

  // Four-way sync: propagate active 3D/GD&T feature highlight to matching 2D drawing annotations
  const effectiveHighlightedAnnotationIds = useMemo(() => {
    if (!assembly3d.feature3dAssemblyM1 || assembly3d.goldenPulseFeatureIds.size === 0) {
      return viewport.highlightedAnnotationIds
    }
    const next = new Set(viewport.highlightedAnnotationIds)
    for (const ann of viewport.canvasState.annotations) {
      if (ann.linkedFeatureIds.some((fid) => assembly3d.goldenPulseFeatureIds.has(fid))) {
        next.add(ann.annotationId)
      }
    }
    if (assembly3d.fourWayTarget?.annotationId) {
      next.add(assembly3d.fourWayTarget.annotationId)
    }
    return next
  }, [
    assembly3d.feature3dAssemblyM1,
    assembly3d.goldenPulseFeatureIds,
    assembly3d.fourWayTarget,
    viewport.highlightedAnnotationIds,
    viewport.canvasState.annotations,
  ])

  useEffect(() => {
    if (initialSidebarSection === 'simulation') {
      session.setActiveSidebarSection('simulation')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const activeSidebarSection: WorkbenchSidebarSection =
    !assembly3d.feature3dAssemblyM1 && session.activeSidebarSection === 'simulation'
      ? 'conversation'
      : session.activeSidebarSection

  const handleSelectSidebarSection = (nextSection: WorkbenchSidebarSection) => {
    session.setActiveSidebarSection(nextSection)
  }

  const reportExportProps = useMemo(
    () => ({
      transport, projectId: session.projectId, projectName: session.projectName,
      baseRevision: session.baseRevision, draftRevision: session.draftRevision,
      checksetFingerprint: session.checkSetFingerprint, simulationResult: physics.simulationResult,
      assembly3d: effectiveAssembly3d, seed: effectiveSimulationSpec?.seed,
      captureSnapshots: () => snapshotHandleRef.current?.captureSnapshots() ?? {},
      onExportComplete: (msg: string) => session.setPreviewMessage(msg),
    }),
    [transport, session, physics.simulationResult, effectiveAssembly3d, effectiveSimulationSpec?.seed],
  )

  const handleToggleFeature3dAssemblyM1 = async (nextEnabled: boolean) => {
    const previous = feature3dUserOverride
    setFeature3dUserOverride(nextEnabled)
    setFeature3dPending(true)
    try {
      if (typeof transport.setFeature3dAssemblyM1 === 'function') {
        const res = await transport.setFeature3dAssemblyM1(nextEnabled)
        if (res.ok) {
          setFeature3dUserOverride(res.value.FEATURE_3D_ASSEMBLY_M1)
          session.setPreviewMessage(
            res.value.FEATURE_3D_ASSEMBLY_M1
              ? '已启用并持久化三维装配与 GD&T / 柔性公差分析。'
              : '已关闭三维装配与 GD&T / 柔性公差分析，恢复单件基线模式。',
          )
        } else {
          setFeature3dUserOverride(previous)
          session.setPreviewMessage(`切换 3D 装配功能失败：${res.error.message}`)
        }
      } else {
        session.setPreviewMessage(
          nextEnabled
            ? '已启用三维装配与 GD&T / 柔性公差分析。'
            : '已关闭三维装配与 GD&T / 柔性公差分析，恢复单件基线模式。',
        )
      }
    } catch (err) {
      setFeature3dUserOverride(previous)
      const detail = err instanceof Error ? err.message : String(err)
      session.setPreviewMessage(`切换 3D 装配功能异常：${detail}`)
    } finally {
      setFeature3dPending(false)
    }
  }

  const handleOpenCunlianProject = () => {
    session.setMoreMenuOpen(false)
    if (onOpenDesktopProject) {
      void onOpenDesktopProject().then((res) => {
        if (res.ok) {
          session.setPreviewMessage(`已打开本地 .cunlian 项目（${res.projectId}）。`)
        } else if (res.cancelled) {
          session.setPreviewMessage('已取消打开本地 .cunlian 项目。')
        } else {
          session.setPreviewMessage(`打开 .cunlian 项目失败：${res.message}`)
        }
      })
      return
    }
    const nativeOpenProject = typeof window !== 'undefined' ? window.cunlian?.openProject : undefined
    if (typeof nativeOpenProject === 'function') {
      void nativeOpenProject({}).then((res) => {
        if (res.ok) {
          session.handleOpenLocalProject({
            projectId: res.value.snapshot.project.id,
            projectName: res.value.snapshot.project.name,
            baseRevision: res.value.fingerprint ?? 'v1',
            draftRevision: null,
          })
        } else if (res.error.code === 'CANCELLED') {
          session.setPreviewMessage('已取消打开本地 .cunlian 项目。')
        } else {
          session.setPreviewMessage(`打开 .cunlian 项目失败：${res.error.message}`)
        }
      })
      return
    }
    session.setOnboardingStep('project')
    session.setShowOnboarding(true)
  }

  const enableFeature3dForImportedStep = () => {
    setFeature3dUserOverride(true)
    if (viewport.canvasState.viewMode === 'drawing') {
      viewport.handleChangeViewMode('model')
    }
    if (typeof transport.setFeature3dAssemblyM1 === 'function') {
      void transport.setFeature3dAssemblyM1(true).catch(() => {})
    }
  }

  const handleAddAttachedFiles = (files: readonly CliChatAttachment[]) => {
    session.addAttachedFiles(files)
    if (!hasAssemblyRuntimeMethod(transport, 'importStepToProject')) return
    const stepFiles = files.filter(
      (file): file is CliChatAttachment & { readonly path: string } =>
        file.kind === 'step' && typeof file.path === 'string' && file.path.trim().length > 0,
    )
    if (stepFiles.length === 0) return
    void (async () => {
      for (const file of stepFiles) {
        const res = await callImportStepToProject(transport, {
          projectId: session.projectId,
          stepPath: file.path,
        })
        if (!res) continue
        if (res.ok) {
          enableFeature3dForImportedStep()
          assembly3d.applyImportedStepResult(res)
          const label = res.fileName ?? file.name
          session.setPreviewMessage(`已导入 STEP 模型「${label}」并刷新 3D 视口`)
        } else if (res.code !== 'CANCELLED' && res.code !== 'BACKEND_UNAVAILABLE') {
          session.setPreviewMessage(`导入 STEP 模型「${file.name}」失败：${res.message}`)
        }
      }
    })()
  }

  const handleImportStep = () => {
    session.setMoreMenuOpen(false)
    if (onImportDesktopStep) {
      void onImportDesktopStep().then((res) => {
        if (res.ok) {
          if (res.importedGeometry) {
            enableFeature3dForImportedStep()
            assembly3d.applyImportedStepResult(res.importedGeometry)
          }
          session.setPreviewMessage(res.message)
        } else if (res.cancelled) {
          session.setPreviewMessage('已取消导入 STEP/STL 模型。')
        } else {
          session.setPreviewMessage(`导入 STEP/STL 模型失败：${res.message}`)
        }
      })
      return
    }
    const fallbackLegacyImportStep = () => {
      const nativePickModel = typeof window !== 'undefined' ? window.cunlian?.pickModel : undefined
      if (typeof nativePickModel === 'function') {
        void nativePickModel({ sessionId: session.projectId, baseEditSeq: 0 }).then((res) => {
          if (res.ok) {
            session.setPreviewMessage(`已选择模型文件「${res.value.fileName}」。`)
          } else if (res.error.code === 'CANCELLED') {
            session.setPreviewMessage('已取消导入 STEP/STL 模型。')
          } else {
            session.setPreviewMessage(`导入 STEP/STL 模型失败：${res.error.message}`)
          }
        })
        return
      }
      session.setPreviewMessage('当前处于浏览器预览模式，无法调用桌面选择器执行 STEP 装配导入；请在桌面端使用此功能。')
    }
    const hasLiveImportStepBridge =
      hasAssemblyRuntimeMethod(transport, 'importStepToProject') &&
      (hasAssemblyRuntimeMethod(transportProp, 'importStepToProject') ||
        hasAssemblyRuntimeMethod(bridgeProp, 'importStepToProject') ||
        hasAssemblyRuntimeMethod(
          typeof window !== 'undefined' ? window.cunlian : undefined,
          'importStepToProject',
        ))
    if (hasLiveImportStepBridge) {
      void callImportStepToProject(transport, { projectId: session.projectId }).then((res) => {
        if (!res || (!res.ok && res.code === 'BACKEND_UNAVAILABLE')) {
          fallbackLegacyImportStep()
          return
        }
        if (res.ok) {
          enableFeature3dForImportedStep()
          assembly3d.applyImportedStepResult(res)
          const label = res.fileName ?? res.projectPath ?? 'STEP 装配体'
          session.setPreviewMessage(`已导入 STEP 模型「${label}」（${res.partMeshes.length} 个零件）。`)
        } else if (res.code === 'CANCELLED') {
          session.setPreviewMessage('已取消导入 STEP/STL 模型。')
        } else {
          session.setPreviewMessage(`导入 STEP/STL 模型失败：${res.message}`)
        }
      })
      return
    }
    fallbackLegacyImportStep()
  }

  const handleNewProject = () => {
    session.setMoreMenuOpen(false)
    if (onCreateDesktopProject) {
      void onCreateDesktopProject().then((res) => {
        if (res.ok) {
          session.setPreviewMessage(res.message)
        } else if (res.cancelled) {
          session.setPreviewMessage('已取消新建项目。')
        } else {
          session.setPreviewMessage(`新建项目失败：${res.message}`)
        }
      })
      return
    }
    const nativeNewProject = typeof window !== 'undefined' ? window.cunlian?.newProject : undefined
    if (typeof nativeNewProject === 'function') {
      void nativeNewProject({ name: '新建装配项目', template: 'empty' }).then((res) => {
        if (res.ok) {
          session.handleOpenLocalProject({
            projectId: res.value.snapshot.project.id,
            projectName: res.value.snapshot.project.name,
            baseRevision: res.value.fingerprint ?? 'v1',
            draftRevision: null,
          })
          session.setPreviewMessage(`已新建项目「${res.value.snapshot.project.name}」。`)
        } else if (res.error.code === 'CANCELLED') {
          session.setPreviewMessage('已取消新建项目。')
        } else {
          session.setPreviewMessage(`新建项目失败：${res.error.message}`)
        }
      })
      return
    }
    session.setOnboardingStep('project')
    session.setShowOnboarding(true)
  }

  const handleOnboardingNewProject = () => {
    setOnboardingProjectFeedback(null)
    if (onCreateDesktopProject) {
      setOnboardingProjectPending('new')
      void onCreateDesktopProject(undefined, { fromOnboarding: true }).then((res) => {
        setOnboardingProjectPending(null)
        if (res.ok) {
          if (res.projectId) {
            rememberRecentProject({
              projectId: res.projectId,
              projectName: res.fileName ?? res.projectId,
              filePath: res.fileName ?? null,
              baseRevision: 'v1',
              draftRevision: null,
            })
          }
          session.setPreviewMessage(res.message)
          setOnboardingProjectFeedback({ ok: true, message: res.message })
          session.setOnboardingStep('connect')
        } else if (res.cancelled) {
          setOnboardingProjectFeedback({ ok: false, message: '已取消新建项目。' })
        } else {
          setOnboardingProjectFeedback({ ok: false, message: `新建项目失败：${res.message}` })
        }
      })
      return
    }
    const nativeNewProject = typeof window !== 'undefined' ? window.cunlian?.newProject : undefined
    if (typeof nativeNewProject === 'function') {
      setOnboardingProjectPending('new')
      void nativeNewProject({ name: '新建装配项目', template: 'empty' }).then((res) => {
        setOnboardingProjectPending(null)
        if (res.ok) {
          session.handleOpenLocalProject(
            {
              projectId: res.value.snapshot.project.id,
              projectName: res.value.snapshot.project.name,
              baseRevision: res.value.fingerprint ?? 'v1',
              draftRevision: null,
            },
            { keepOnboardingOpen: true },
          )
          const msg = `已新建项目「${res.value.snapshot.project.name}」。`
          session.setPreviewMessage(msg)
          setOnboardingProjectFeedback({ ok: true, message: msg })
          session.setOnboardingStep('connect')
        } else if (res.error.code === 'CANCELLED') {
          setOnboardingProjectFeedback({ ok: false, message: '已取消新建项目。' })
        } else {
          setOnboardingProjectFeedback({ ok: false, message: `新建项目失败：${res.error.message}` })
        }
      })
      return
    }
    session.handleOpenLocalProject(
      {
        projectId: 'proj-new-01',
        projectName: '新建装配项目',
        baseRevision: null,
        draftRevision: 'draft-1',
      },
      { keepOnboardingOpen: true },
    )
    setOnboardingProjectFeedback({
      ok: true,
      message: '已初始化空白装配项目「新建装配项目」，可继续连接 AI 或直接进入工作台。',
    })
    session.setOnboardingStep('connect')
  }

  const handleOnboardingOpenProjectFile = () => {
    setOnboardingProjectFeedback(null)
    if (onOpenDesktopProject) {
      setOnboardingProjectPending('open')
      void onOpenDesktopProject({ fromOnboarding: true }).then((res) => {
        setOnboardingProjectPending(null)
        if (res.ok) {
          rememberRecentProject({
            projectId: res.projectId,
            projectName: res.projectId,
            baseRevision: 'v1',
            draftRevision: null,
          })
          const msg = `已打开本地 .cunlian 项目（${res.projectId}）。`
          session.setPreviewMessage(msg)
          setOnboardingProjectFeedback({ ok: true, message: msg })
          session.setOnboardingStep('connect')
        } else if (res.cancelled) {
          setOnboardingProjectFeedback({ ok: false, message: '已取消打开本地 .cunlian 项目。' })
        } else {
          setOnboardingProjectFeedback({
            ok: false,
            message: `打开 .cunlian 项目失败：${res.message}`,
          })
        }
      })
      return
    }
    const nativeOpenProject = typeof window !== 'undefined' ? window.cunlian?.openProject : undefined
    if (typeof nativeOpenProject === 'function') {
      setOnboardingProjectPending('open')
      void nativeOpenProject({}).then((res) => {
        setOnboardingProjectPending(null)
        if (res.ok) {
          session.handleOpenLocalProject(
            {
              projectId: res.value.snapshot.project.id,
              projectName: res.value.snapshot.project.name,
              baseRevision: res.value.fingerprint ?? 'v1',
              draftRevision: null,
            },
            { keepOnboardingOpen: true },
          )
          const msg = `已打开本地 .cunlian 项目「${res.value.snapshot.project.name}」。`
          session.setPreviewMessage(msg)
          setOnboardingProjectFeedback({ ok: true, message: msg })
          session.setOnboardingStep('connect')
        } else if (res.error.code === 'CANCELLED') {
          setOnboardingProjectFeedback({ ok: false, message: '已取消打开本地 .cunlian 项目。' })
        } else {
          setOnboardingProjectFeedback({
            ok: false,
            message: `打开 .cunlian 项目失败：${res.error.message}`,
          })
        }
      })
      return
    }
    setOnboardingProjectFeedback({
      ok: false,
      message: '当前处于浏览器预览模式，无法调用本机选择器打开 .cunlian 文件；请在桌面客户端中使用此功能。',
    })
  }

  const handleOnboardingImportStep = () => {
    setOnboardingProjectFeedback(null)
    if (onImportDesktopStep) {
      setOnboardingProjectPending('import')
      void onImportDesktopStep({ fromOnboarding: true }).then((res) => {
        setOnboardingProjectPending(null)
        if (res.ok) {
          if (res.importedGeometry) {
            enableFeature3dForImportedStep()
            assembly3d.applyImportedStepResult(res.importedGeometry)
          }
          if (res.projectId) {
            rememberRecentProject({
              projectId: res.projectId,
              projectName: res.fileName ?? res.projectId,
              filePath: res.fileName ?? null,
              baseRevision: 'v1',
              draftRevision: null,
            })
          }
          session.setPreviewMessage(res.message)
          setOnboardingProjectFeedback({ ok: true, message: res.message })
          session.setOnboardingStep('connect')
        } else if (res.cancelled) {
          setOnboardingProjectFeedback({ ok: false, message: '已取消导入 STEP/STL 模型。' })
        } else {
          setOnboardingProjectFeedback({
            ok: false,
            message: `导入 STEP/STL 模型失败：${res.message}`,
          })
        }
      })
      return
    }
    const fallbackOnboardingImportStep = () => {
      const nativePickModel = typeof window !== 'undefined' ? window.cunlian?.pickModel : undefined
      if (typeof nativePickModel === 'function') {
        setOnboardingProjectPending('import')
        void nativePickModel({ sessionId: session.projectId, baseEditSeq: 0 }).then((res) => {
          setOnboardingProjectPending(null)
          if (res.ok) {
            const msg = `已选择模型文件「${res.value.fileName}」。`
            session.setPreviewMessage(msg)
            setOnboardingProjectFeedback({ ok: true, message: msg })
            session.setOnboardingStep('connect')
          } else if (res.error.code === 'CANCELLED') {
            setOnboardingProjectFeedback({ ok: false, message: '已取消导入 STEP/STL 模型。' })
          } else {
            setOnboardingProjectFeedback({
              ok: false,
              message: `导入 STEP/STL 模型失败：${res.error.message}`,
            })
          }
        })
        return
      }
      setOnboardingProjectFeedback({
        ok: false,
        message: '当前处于浏览器预览模式，无法调用桌面选择器执行 STEP 装配导入；请在桌面客户端中使用此功能。',
      })
    }
    const hasLiveImportStepBridge =
      hasAssemblyRuntimeMethod(transport, 'importStepToProject') &&
      (hasAssemblyRuntimeMethod(transportProp, 'importStepToProject') ||
        hasAssemblyRuntimeMethod(bridgeProp, 'importStepToProject') ||
        hasAssemblyRuntimeMethod(
          typeof window !== 'undefined' ? window.cunlian : undefined,
          'importStepToProject',
        ))
    if (hasLiveImportStepBridge) {
      setOnboardingProjectPending('import')
      void callImportStepToProject(transport, { projectId: session.projectId }).then((res) => {
        setOnboardingProjectPending(null)
        if (!res || (!res.ok && res.code === 'BACKEND_UNAVAILABLE')) {
          fallbackOnboardingImportStep()
          return
        }
        if (res.ok) {
          enableFeature3dForImportedStep()
          assembly3d.applyImportedStepResult(res)
          const label = res.fileName ?? res.projectPath ?? 'STEP 装配体'
          const msg = `已导入 STEP 模型「${label}」（${res.partMeshes.length} 个零件）。`
          session.setPreviewMessage(msg)
          setOnboardingProjectFeedback({ ok: true, message: msg })
          session.setOnboardingStep('connect')
        } else if (res.code === 'CANCELLED') {
          setOnboardingProjectFeedback({ ok: false, message: '已取消导入 STEP/STL 模型。' })
        } else {
          setOnboardingProjectFeedback({
            ok: false,
            message: `导入 STEP/STL 模型失败：${res.message}`,
          })
        }
      })
      return
    }
    fallbackOnboardingImportStep()
  }

  const handleOpenRecentProject = (item: RecentProjectRecord) => {
    setOnboardingProjectFeedback(null)
    if (onOpenDesktopProject) {
      setOnboardingProjectPending('open')
      void onOpenDesktopProject({ fromOnboarding: true }).then((res) => {
        setOnboardingProjectPending(null)
        if (res.ok) {
          rememberRecentProject({
            projectId: res.projectId || item.projectId,
            projectName: item.projectName,
            filePath: item.filePath ?? null,
            baseRevision: item.baseRevision,
            draftRevision: item.draftRevision,
          })
          persistWorkbenchSessionPrefs({ skippedOnboarding: true })
          setCanDismissOnboarding(true)
          const msg = `已打开最近项目「${item.projectName}」（${res.projectId}）。`
          session.setPreviewMessage(msg)
          setOnboardingProjectFeedback({ ok: true, message: msg })
          session.setShowOnboarding(false)
        } else if (res.cancelled) {
          setOnboardingProjectFeedback({ ok: false, message: '已取消打开本地 .cunlian 项目。' })
        } else {
          setOnboardingProjectFeedback({
            ok: false,
            message: `打开最近项目「${item.projectName}」失败：${res.message}`,
          })
        }
      })
      return
    }
    const nativeOpenProject = typeof window !== 'undefined' ? window.cunlian?.openProject : undefined
    if (typeof nativeOpenProject === 'function') {
      setOnboardingProjectPending('open')
      void nativeOpenProject({ recentId: item.projectId }).then((res) => {
        setOnboardingProjectPending(null)
        if (res.ok) {
          rememberRecentProject({
            projectId: res.value.snapshot.project.id,
            projectName: res.value.snapshot.project.name,
            filePath: res.value.path ?? item.filePath ?? null,
            baseRevision: res.value.fingerprint ?? item.baseRevision,
            draftRevision: null,
          })
          persistWorkbenchSessionPrefs({ skippedOnboarding: true })
          setCanDismissOnboarding(true)
          session.handleOpenLocalProject({
            projectId: res.value.snapshot.project.id,
            projectName: res.value.snapshot.project.name,
            baseRevision: res.value.fingerprint ?? 'v1',
            draftRevision: null,
          })
          session.setPreviewMessage(`已打开最近项目「${res.value.snapshot.project.name}」。`)
        } else if (res.error.code === 'CANCELLED') {
          setOnboardingProjectFeedback({ ok: false, message: '已取消打开本地 .cunlian 项目。' })
        } else {
          setOnboardingProjectFeedback({
            ok: false,
            message: `打开最近项目「${item.projectName}」失败：${res.error.message}`,
          })
        }
      })
      return
    }
    rememberRecentProject({
      projectId: item.projectId,
      projectName: item.projectName,
      filePath: item.filePath ?? null,
      baseRevision: item.baseRevision,
      draftRevision: item.draftRevision,
      isSample: item.isSample,
      templateId: item.templateId,
    })
    persistWorkbenchSessionPrefs({ skippedOnboarding: true })
    setCanDismissOnboarding(true)
    session.handleOpenLocalProject({
      projectId: item.projectId,
      projectName: item.projectName,
      baseRevision: item.baseRevision,
      draftRevision: item.draftRevision,
      isSample: item.isSample,
      templateId: item.templateId,
    })
  }

  const handleOpenLocalProjectWithHistory = (item: WorkbenchLocalProject) => {
    rememberRecentProject({
      projectId: item.projectId,
      projectName: item.projectName,
      baseRevision: item.baseRevision,
      draftRevision: item.draftRevision,
      isSample: item.isSample,
      templateId: item.templateId,
    })
    setCanDismissOnboarding(true)
    session.handleOpenLocalProject(item)
  }

  const handleSaveProject = () => {
    if (onSaveDesktopProject && desktopBoundProjectId !== session.projectId) {
      void onSaveDesktopProject({ saveAs: true, projectName: session.projectName }).then((res) => {
        if (res.ok) {
          session.setPreviewMessage(res.message)
        } else if (res.cancelled) {
          session.setPreviewMessage('已取消保存本地 .cunlian 项目文件。')
        } else {
          session.setPreviewMessage(`保存 .cunlian 项目失败：${res.message}`)
        }
      })
      return
    }
    if (session.hasSaveableResult && !session.showOnboarding) {
      session.setCommitFeedback(null)
      session.setShowCompletionView((prev) => !prev)
      return
    }
    if (onSaveDesktopProject) {
      void onSaveDesktopProject({ projectName: session.projectName }).then((res) => {
        if (res.ok) {
          session.setPreviewMessage(res.message)
        } else if (res.cancelled) {
          session.setPreviewMessage('已取消保存本地 .cunlian 项目文件。')
        } else {
          session.setPreviewMessage(`保存 .cunlian 项目失败：${res.message}`)
        }
      })
      return
    }
    session.setPreviewMessage('当前暂无可保存的修订草稿。')
  }

  const bodyRef = useRef<HTMLDivElement | null>(null)
  const layout = useWorkbenchLayout({
    bodyRef,
    onShortcutImportStep: handleImportStep,
    onShortcutNewBlock: handleNewProject,
    onShortcutOpenProject: handleOpenCunlianProject,
    onShortcutSave: handleSaveProject,
    onShortcutOpenSettings: () => {
      if (session.showOnboarding && !canDismissOnboarding) return
      session.setOnboardingStep('connect')
      session.setOnboardingChoice('model-api')
      session.setShowOnboarding((prev) => !prev)
    },
  })

  const rootClassName = className ? `pa-workbench ${className}` : 'pa-workbench'

  return (
    <main
      className={rootClassName}
      data-theme={session.theme}
      aria-label="寸链 M1 双入口工作台"
      onKeyDown={session.handleWorkbenchKeyDown}
    >
      <IndustrialBootSplash theme={session.theme} />
      {session.showOnboarding ? (
        <>
          <StartupTopBar
            theme={session.theme}
            onToggleTheme={session.handleToggleTheme}
          />
          <OnboardingWizard
            onboardingStep={session.onboardingStep}
            onChangeStep={session.setOnboardingStep}
            onboardingChoice={session.onboardingChoice}
            onSelectChoice={session.setOnboardingChoice}
            canDismissOnboarding={canDismissOnboarding}
            onClose={() => {
              if (!canDismissOnboarding) return
              persistWorkbenchSessionPrefs({ skippedOnboarding: true })
              session.setShowOnboarding(false)
            }}
            projectId={session.projectId}
            projectName={session.projectName}
            baseRevision={session.baseRevision}
            draftRevision={session.draftRevision}
            projectActionPending={onboardingProjectPending}
            projectActionFeedback={onboardingProjectFeedback}
            onNewProject={handleOnboardingNewProject}
            onOpenProjectFile={handleOnboardingOpenProjectFile}
            onImportStep={handleOnboardingImportStep}
            hasDetectLocalAgents={session.connUxProbe.capabilities.detectLocalAgents}
            hasModelApiTest={session.probe.capabilities.modelApiTest}
            detectingLocalAgents={session.detectingLocalAgents}
            localAgentDetectCompleted={session.localAgentDetectCompleted}
            localAgentDetectError={session.localAgentDetectError}
            sortedDetectedLocalAgents={session.sortedDetectedLocalAgents}
            registeringAgentId={session.registeringAgentId}
            registerFeedback={session.registerFeedback}
            localAgentNotice={session.localAgentNotice}
            onDetectLocalAgents={() => { void session.handleDetectLocalAgents() }}
            onRegisterLocalAgent={(agent) => { void session.handleRegisterLocalAgent(agent) }}
            onEnterWorkbenchExternal={() => {
              persistWorkbenchSessionPrefs({ skippedOnboarding: true })
              setCanDismissOnboarding(true)
              session.setSidebarSection('conversation')
              session.setSidebarTab('builtin')
              session.setShowOnboarding(false)
              queueMicrotask(() => {
                session.chatInputRef.current?.focus()
              })
            }}
            cliAgents={session.hasDetectedCliAgents ? session.cliAgents : []}
            onConnectAndStartCliChat={(engineId) => {
              persistWorkbenchSessionPrefs({ skippedOnboarding: true })
              setCanDismissOnboarding(true)
              session.handleConnectAndStartChat(engineId)
            }}
            apiProviderId={session.apiProviderId}
            currentProviderPreset={session.currentProviderPreset}
            apiBaseUrl={session.apiBaseUrl}
            apiKey={session.apiKey}
            apiModel={session.apiModel}
            availableApiModels={session.availableApiModels}
            manualModelInputMode={session.manualModelInputMode}
            modelListLoading={session.modelListLoading}
            effectiveModelListNotice={session.effectiveModelListNotice}
            outgoingContextSummary={session.outgoingContextSummary}
            modelApiFailure={session.modelApiFailure}
            modelApiTestResult={session.modelApiTestResult}
            builtinUnlocked={session.builtinUnlocked}
            apiTesting={session.apiTesting}
            testModelApiButtonRef={session.testModelApiButtonRef}
            onProviderChange={session.handleProviderChange}
            onChangeApiBaseUrl={(value) => {
              session.setApiBaseUrl(value)
              session.setAvailableApiModels([])
              session.setModelListNotice(null)
              session.resetModelApiUnlock()
            }}
            onChangeApiKey={(value) => {
              session.setApiKey(value)
              session.resetModelApiUnlock()
            }}
            onChangeApiModel={(value) => {
              session.setApiModel(value)
              session.resetModelApiUnlock()
            }}
            onToggleManualModelInputMode={() => session.setManualModelInputMode((prev) => !prev)}
            onRefreshModelList={() => {
              void session.fetchModelApiModels({
                baseUrl: session.apiBaseUrl,
                apiKey: session.apiKey,
                providerId: session.apiProviderId,
                explicit: true,
              })
            }}
            onTestModelApi={() => {
              void session.handleTestModelApi()
            }}
            onStartBuiltinModeling={() => {
              persistWorkbenchSessionPrefs({ skippedOnboarding: true })
              setCanDismissOnboarding(true)
              session.handleConnectAndStartChat('model-api')
            }}
            recentProjects={recentProjects}
            onOpenLocalProject={handleOpenLocalProjectWithHistory}
            onOpenRecentProject={handleOpenRecentProject}
          />
        </>
      ) : (
        <>
          <WorkbenchTopBar
            projectId={session.projectId}
            projectName={session.projectName}
            baseRevision={session.baseRevision}
            draftRevision={session.draftRevision}
            workflowStep={session.workflowStep}
            showOnboarding={session.showOnboarding}
            effectiveViewMode={viewport.effectiveViewMode}
            isNarrow={viewport.isNarrow}
            modelStatusMeta={viewport.modelStatusMeta}
            drawingStatusMeta={viewport.drawingStatusMeta}
            onChangeViewMode={viewport.handleChangeViewMode}
            connectionState={session.connectionState}
            connectionSource={session.connectionSource}
            clientName={session.clientName}
            apiModel={session.apiModel}
            skippedConnection={session.skippedConnection}
            compactConnectionLabel={session.compactConnectionLabel}
            authorizationState={session.authorizationState}
            connectionPopoverOpen={session.connectionPopoverOpen}
            onToggleConnectionPopover={() => { session.setMoreMenuOpen(false); session.setConnectionPopoverOpen((prev) => !prev) }}
            onCloseConnectionPopover={() => session.setConnectionPopoverOpen(false)}
            onToggleOnboardingFromPopover={() => {
              session.setConnectionPopoverOpen(false)
              session.setOnboardingStep('connect')
              session.setShowOnboarding((prev) => !prev)
            }}
            cliAgents={session.cliAgents}
            activeChatEngine={session.activeChatEngine}
            onQuickSelectChatEngine={(engineId) => {
              session.handleConnectAndStartChat(engineId)
            }}
            hasSaveableResult={session.hasSaveableResult}
            showCompletionView={session.showCompletionView}
            onToggleCompletionView={() => { session.setCommitFeedback(null); session.setShowCompletionView((prev) => !prev) }}
            moreMenuOpen={session.moreMenuOpen}
            theme={session.theme}
            hasMigrationReport={session.migrationReport !== null}
            onToggleMoreMenu={() => { session.setConnectionPopoverOpen(false); session.setMoreMenuOpen((prev) => !prev) }}
            onCloseMoreMenu={() => session.setMoreMenuOpen(false)}
            onToggleTheme={() => { session.handleToggleTheme(); session.setMoreMenuOpen(false) }}
            onOpenLocalProjectSelector={() => {
              session.setOnboardingStep('project')
              session.setShowOnboarding(true)
              session.setMoreMenuOpen(false)
            }}
            onOpenProjectFile={handleOpenCunlianProject}
            localProjects={
              onOpenDesktopProject ||
              (typeof window !== 'undefined' && typeof window.cunlian?.openProject === 'function')
                ? []
                : localProjects
            }
            onOpenLocalProject={handleOpenLocalProjectWithHistory}
            onImportStep={handleImportStep}
            onCreateNewBlock={handleNewProject}
            onOpenMigrationReport={() => {
              session.setMoreMenuOpen(false)
              if (session.migrationReport) session.setMigrationDrawerOpen(true)
              else { void session.handleLoadMigrationReport(); session.setMigrationDrawerOpen(true) }
            }}
            reportExport={reportExportProps}
            formalVersions={session.formalVersions}
            uncommittedDrafts={session.uncommittedDrafts}
            history={viewport.canvasState.history}
          />

          <WorkbenchStatusBanners
            externalNotifications={session.externalNotifications}
            externalOpenPendingId={session.externalOpenPendingId}
            externalOpenFeedback={session.externalOpenFeedback}
            onOpenExternalProjectResult={(item) => {
              void session.handleOpenExternalProjectResult(item)
            }}
            onDismissExternalNotification={session.handleDismissExternalNotification}
            migrationReport={session.migrationReport}
            migrationDrawerOpen={session.migrationDrawerOpen}
            onToggleMigrationDrawer={() => session.setMigrationDrawerOpen((prev) => !prev)}
            showCompletionView={session.showCompletionView}
            partName={session.partName}
            projectName={session.projectName}
            baseRevision={session.baseRevision}
            draftRevision={session.draftRevision}
            modelSlot={viewport.canvasState.model}
            drawingSlot={viewport.canvasState.drawing}
            checkSetFingerprint={session.checkSetFingerprint}
            completionReadiness={session.completionReadiness}
            activePendingConfirmation={session.activePendingConfirmation}
            effectiveInvalidatedConfirmationNotice={session.effectiveInvalidatedConfirmationNotice}
            commitPending={session.commitPending}
            commitFeedback={session.commitFeedback}
            canUndoInCompletionView={session.canUndoInCompletionView}
            undoPending={session.undoPending}
            undoFeedback={session.undoFeedback}
            onCloseCompletionView={() => session.setShowCompletionView(false)}
            onKeepDraft={() => {
              session.setPendingConfirmation(null)
              session.setShowCompletionView(false)
              session.setPreviewMessage(
                `已保留当前工作草稿（${formatRevisionDisplay(session.draftRevision)}），正式版保持 ${session.baseRevision ?? '无'}。`,
              )
            }}
            onUndoBlockedDraft={() => {
              void session.handleUndoBlockedDraft()
            }}
            onLocateCheckSource={(check) => {
              session.setSidebarSection('checks')
              viewport.handleSelectCheck(check)
            }}
            onStartOneTimeConfirm={session.handleStartOneTimeConfirm}
            onCancelOneTimeConfirm={session.handleCancelOneTimeConfirm}
            onConfirmCommitFormal={() => { void session.handleConfirmCommitFormal() }}
            reportExport={reportExportProps}
            showDisconnectBanner={session.showDisconnectBanner}
            reconnectButtonRef={session.reconnectButtonRef}
            takeoverPending={session.takeoverPending}
            onReconnect={() => {
              void session.handleReconnect()
            }}
            readonlyAuthNotice={session.readonlyAuthNotice}
            readonlyAuthError={session.readonlyAuthError}
            takeoverNotice={session.takeoverNotice}
            takeoverError={session.takeoverError}
            discardedStaleCount={session.discardedStaleCount}
            showFeature3dDisabledBanner={!assembly3d.feature3dAssemblyM1 && !session.showOnboarding}
            feature3dEnablePending={feature3dPending}
            onEnableFeature3dAssemblyM1={() => {
              void handleToggleFeature3dAssemblyM1(true)
            }}
          />

          <div ref={bodyRef} className="pa-workbench-body pa-stage-enter">
          <M2CenterCanvas
            viewMode={viewport.canvasState.viewMode}
            lastSingleTab={viewport.canvasState.lastSingleTab}
            isNarrow={viewport.isNarrow}
            sidebarMode={session.sidebarTab}
            model={viewport.canvasState.model}
            drawing={viewport.canvasState.drawing}
            drawingFailure={viewport.canvasState.drawingFailure}
            checksInProgress={viewport.canvasState.checksInProgress}
            naturalCompletionSummary={viewport.naturalCompletionSummary}
            features={
              assembly3d.feature3dAssemblyM1
                ? assembly3d.assemblyFeatures
                : viewport.canvasState.features
            }
            annotations={viewport.canvasState.annotations}
            modelMesh={viewport.canvasState.modelMesh}
            drawingVector={viewport.canvasState.drawingVector}
            selectedObjectId={viewport.canvasState.selectedObjectId}
            selectedObjectIds={viewport.selectedObjectIds}
            selectedAnnotationId={viewport.canvasState.selectedAnnotationId}
            highlightedFeatureIds={effectiveHighlightedFeatureIds}
            highlightedAnnotationIds={effectiveHighlightedAnnotationIds}
            selectionInvalidated={viewport.canvasState.selectionInvalidated}
            invalidatedObjectLabel={viewport.canvasState.invalidatedObjectLabel}
            camera={viewport.canvasState.camera}
            drawingViewport={viewport.canvasState.drawingViewport}
            structureOpen={viewport.structureOpen}
            retryDrawingPending={viewport.retryDrawingPending}
            retryDrawingFeedback={viewport.retryDrawingFeedback}
            contextActionFeedback={viewport.contextActionFeedback}
            previewMessage={session.previewMessage}
            theme={session.theme}
            canvasRegionRef={session.canvasRegionRef}
            objectListRegionRef={session.objectListRegionRef}
            retryDrawingButtonRef={session.retryDrawingButtonRef}
            onToggleStructure={() => viewport.setStructureOpen((prev) => !prev)}
            onCloseStructure={() => viewport.setStructureOpen(false)}
            onSelectFeature={viewport.handleSelectFeature}
            onSelectAnnotation={viewport.handleSelectAnnotation}
            onClearSelection={
              assembly3d.feature3dAssemblyM1
                ? assembly3d.handleClearAssemblySelection
                : viewport.handleClearSelection
            }
            onBringIntoNextPrompt={session.handleBringIntoNextPrompt}
            onCopyToExternalSession={session.handleCopyToExternalSession}
            onRetryDrawing={() => {
              void viewport.handleRetryDrawing()
            }}
            onOpenCompletionView={() => {
              session.setCommitFeedback(null)
              session.setShowCompletionView(true)
            }}
            onChangeViewMode={viewport.handleChangeViewMode}
            onUpdateCamera={viewport.updateCamera}
            onUpdateDrawingViewport={viewport.updateDrawingViewport}
            feature3dAssemblyM1={assembly3d.feature3dAssemblyM1}
            assemblyGroups={assembly3d.assemblyGroups}
            partMeshes={assembly3d.partMeshes}
            hiddenPartIds={assembly3d.hiddenPartIds}
            explosionFactor={viewport.explosionFactor}
            xrayMode={viewport.xrayMode}
            selectedAssemblyItems={assembly3d.selectedAssemblyItems}
            additivePickMode={assembly3d.additivePickMode}
            activeCameraPreset={assembly3d.activeCameraPreset}
            onTogglePartVisibility={assembly3d.togglePartVisibility}
            onSetPartsVisibility={assembly3d.setPartsVisibility}
            onSelectPart={assembly3d.selectPart}
            onChangeExplosionFactor={viewport.setExplosionFactor}
            onToggleXrayMode={viewport.toggleXrayMode}
            onPickAssemblyFeature={assembly3d.handlePickAssemblyFeature}
            onExecuteAssemblyAction={assembly3d.executeContextAction}
            onSelectCameraPreset={assembly3d.applyCameraPreset}
            datums={assembly3d.datums}
            gdtControls={assembly3d.gdtControls}
            gdtPreviewControls={assembly3d.gdtPreviewControls}
            gdtPreviewDatums={assembly3d.gdtPreviewDatums}
            gdtDisplayMode={assembly3d.gdtDisplayMode}
            onChangeGdtDisplayMode={assembly3d.setGdtDisplayMode}
            focusedLoopFeatureIds={assembly3d.focusedLoopFeatureIds}
            goldenPulseFeatureIds={assembly3d.goldenPulseFeatureIds}
            goldenPulseGdtIds={assembly3d.goldenPulseGdtIds}
            editingGdtId={assembly3d.editingGdtId}
            featureKindById={assembly3d.featureKindById}
            onSelectGdtCallout={assembly3d.handleSelectGdtCallout}
            onHoverGdtCallout={(target) => {
              assembly3d.setHoveredFeatureId(target ? target.featureId : null)
              assembly3d.setFourWayTarget(
                target
                  ? { featureId: target.featureId, partId: target.partId, gdtId: target.gdtId, datumId: target.datumId }
                  : null,
              )
            }}
            onAssignDatum={assembly3d.assignDatum}
            onCreateGdtControl={assembly3d.createGdtControl}
            onUpdateGdtCallout={assembly3d.updateGdtControl}
            onDeleteGdtCallout={assembly3d.deleteGdtControl}
            snapshotHandleRef={snapshotHandleRef}
            physicsM4={physics.canvasBundle}
          />

          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="拖动调节分栏宽度"
            aria-valuemin={300}
            aria-valuemax={560}
            aria-valuenow={layout.sidebarWidth}
            data-testid="pane-resizer"
            className={layout.isResizing ? 'pa-pane-resizer dragging' : 'pa-pane-resizer'}
            title="拖动调节分栏宽度"
            onPointerDown={layout.handleResizerPointerDown}
            onPointerMove={layout.handleResizerPointerMove}
            onPointerUp={layout.handleResizerPointerUp}
            onKeyDown={layout.handleResizerKeyDown}
          />

          <CollaborationSidebar
            sidebarWidth={layout.sidebarWidth}
            sidebarRegionRef={session.sidebarRegionRef}
            chatInputRef={session.chatInputRef}
            retryChatButtonRef={session.retryChatButtonRef}
            sidebarSection={activeSidebarSection}
            onSelectSidebarSection={handleSelectSidebarSection}
            checksSummaryCounts={viewport.checksSummaryCounts}
            feature3dAssemblyM1={assembly3d.feature3dAssemblyM1}
            aiMateDrafts={assembly3d.aiMateDrafts}
            appliedMatesCount={assembly3d.appliedMatesCount}
            mateDraftsFeedback={assembly3d.mateDraftsFeedback}
            onToggleMateDraft={assembly3d.toggleMateDraft}
            onApplySelectedMateDrafts={assembly3d.applySelectedMateDrafts}
            onFocusAssemblyFeature={assembly3d.focusFeatureById}
            datums={assembly3d.datums}
            gdtControls={assembly3d.gdtControls}
            aiGdtDrafts={assembly3d.aiGdtDrafts}
            appliedGdtCount={assembly3d.appliedGdtCount}
            gdtDraftsFeedback={assembly3d.gdtDraftsFeedback}
            onToggleGdtDraft={assembly3d.toggleGdtDraft}
            onApplySelectedGdtDrafts={assembly3d.applySelectedGdtDrafts}
            onHoverGdtDraft={(draft) => {
              assembly3d.setHoveredGdtDraft(draft)
              assembly3d.setFourWayTarget(
                draft
                  ? {
                      featureId: draft.featureId,
                      partId: draft.partId,
                      gdtId: draft.gdt?.id,
                      datumId: draft.datum?.id,
                      annotationId: draft.linkedAnnotationId,
                    }
                  : null,
              )
            }}
            onFocusGdtDraft={(draft) => {
              assembly3d.setFourWayTarget({
                featureId: draft.featureId,
                partId: draft.partId,
                gdtId: draft.gdt?.id,
                datumId: draft.datum?.id,
                annotationId: draft.linkedAnnotationId,
              })
              assembly3d.focusFeatureById(draft.featureId)
            }}
            onUpdateGdtControl={assembly3d.updateGdtControl}
            simulationResult={physics.simulationResult}
            simulationComputing={assembly3d.simulationComputing || physics.compliantComputing}
            activeAssemblyFeatureId={
              assembly3d.fourWayTarget?.featureId ??
              assembly3d.hoveredFeatureId ??
              viewport.canvasState.selectedObjectId
            }
            activeGdtId={assembly3d.fourWayTarget?.gdtId ?? assembly3d.editingGdtId}
            onChangeContributorTolerance={(id, val) => {
              assembly3d.updateWhatIfTolerance(id, val)
              physics.scheduleCompliantAnalysis()
            }}
            physicsM4={{
              physicsSpec: physics.physicsSpec, includeCompliant: physics.includeCompliant,
              onToggleIncludeCompliant: physics.toggleIncludeCompliant, aiPhysicsDrafts: physics.aiPhysicsDrafts,
              appliedPhysicsCount: physics.appliedPhysicsCount, physicsDraftsFeedback: physics.physicsDraftsFeedback,
              activePartId: physics.hoveredPhysicsDraft?.partId ?? assembly3d.fourWayTarget?.partId ?? null,
              onTogglePhysicsDraft: physics.togglePhysicsDraft, onApplySelectedPhysicsDrafts: physics.applySelectedPhysicsDrafts,
              onHoverPhysicsDraft: physics.setHoveredPhysicsDraft,
              onFocusPhysicsDraft: (draft) => assembly3d.selectPart(draft.partId),
            }}
            onHoverContributor={(target) => {
              assembly3d.setHoveredFeatureId(target ? target.featureId : null)
              assembly3d.setFourWayTarget(
                target ? { featureId: target.featureId, partId: target.partId, gdtId: target.gdtId } : null,
              )
            }}
            onClickContributor={(target) => {
              assembly3d.setFourWayTarget({ featureId: target.featureId, partId: target.partId, gdtId: target.gdtId })
              assembly3d.focusFeatureById(target.featureId)
            }}
            reportExport={reportExportProps}
            requirements={viewport.canvasState.requirements}
            checks={viewport.canvasState.checks}
            checksInProgress={viewport.canvasState.checksInProgress}
            history={viewport.canvasState.history}
            formalVersions={session.formalVersions}
            uncommittedDrafts={session.uncommittedDrafts}
            restoreStatus={session.restoreStatus}
            migrationReport={session.migrationReport}
            migrationLoading={session.migrationLoading}
            migrationNotice={session.migrationNotice}
            canUndoBlockedDraft={session.canUndoBlockedDraft}
            undoPending={session.undoPending}
            undoFeedback={session.undoFeedback}
            activeCheckId={viewport.activeCheckId}
            activeEvidence={viewport.activeEvidence}
            evidenceLoading={viewport.evidenceLoading}
            evidenceNotice={viewport.evidenceNotice}
            clarificationFeedback={viewport.clarificationFeedback}
            clarificationPendingId={viewport.clarificationPendingId}
            onSelectCheck={viewport.handleSelectCheck}
            onSelectRequirement={viewport.handleSelectRequirement}
            onSubmitClarification={(params) => {
              void viewport.handleSubmitClarification(params)
            }}
            onUndoBlockedDraft={() => {
              void session.handleUndoBlockedDraft()
            }}
            onLoadMigrationReport={() => {
              void session.handleLoadMigrationReport()
            }}
            onOpenMigrationDrawer={() => session.setMigrationDrawerOpen(true)}
            activities={session.activities}
            activitiesNotice={session.activitiesNotice}
            objectRefCopyFeedback={session.objectRefCopyFeedback}
            draftRevision={session.draftRevision}
            onRefreshExternalActivities={() => {
              void session.handleRefreshExternalActivities()
            }}
            onSetPreviewMessage={session.setPreviewMessage}
            cliAgents={session.cliAgents}
            activeChatEngine={session.activeChatEngine}
            selectedCliAgent={session.selectedCliAgent}
            canSendWithActiveEngine={session.canSendWithActiveEngine}
            onSelectChatEngine={session.selectChatEngine}
            attachedFiles={session.attachedFiles}
            onAddAttachedFiles={handleAddAttachedFiles}
            onRemoveAttachedFile={session.removeAttachedFile}
            builtinUnlocked={session.builtinUnlocked}
            hasBuiltinChatCapability={session.probe.capabilities.builtinChat}
            messages={session.messages}
            lastFailedTurn={session.lastFailedTurn}
            chatPending={session.chatPending}
            chatNotice={session.chatNotice}
            chatInput={session.chatInput}
            attachedTaskbooks={session.attachedTaskbooks}
            availableTaskbooks={session.availableTaskbooks}
            attachedRefIds={session.attachedRefIds}
            includeSelectedInChat={session.includeSelectedInChat}
            selectedObject={viewport.selectedObject}
            attachPopoverOpen={session.attachPopoverOpen}
            onOpenModelApiOnboarding={() => {
              session.setOnboardingStep('connect')
              session.setOnboardingChoice('model-api')
              session.setShowOnboarding(true)
            }}
            onChangeChatInput={session.setChatInput}
            onSendChat={() => {
              void session.handleSendChat()
            }}
            onStopChat={() => {
              void session.handleStopChat()
            }}
            onRetryChat={() => {
              void session.handleRetryChat()
            }}
            onToggleAttachPopover={() => session.setAttachPopoverOpen((prev) => !prev)}
            onCloseAttachPopover={() => session.setAttachPopoverOpen(false)}
            onToggleTaskbookAttachment={session.toggleTaskbookAttachment}
            onChangeIncludeSelectedInChat={session.setIncludeSelectedInChat}
          />
        </div>
        </>
      )}
    </main>
  )
}
