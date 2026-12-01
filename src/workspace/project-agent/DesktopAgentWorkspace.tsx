import { useCallback, useEffect, useRef, useState } from 'react'
import { getBuiltinTemplate, type BuiltinTemplateId } from '../../templates/registry'
import { DesktopSessionAdapter, type DesktopSessionState } from '../desktopAdapter'
import {
  ProjectAgentM1Workbench,
  type DesktopFileActionResult,
  type DesktopProjectOpenForAuthResult,
} from './ProjectAgentM1Workbench'
import {
  callImportStepToProject,
  hasAssemblyRuntimeMethod,
} from './assemblyRuntimeAdapter'
import { persistWorkbenchSessionPrefs, readWorkbenchSessionPrefs } from './workbenchTheme'

export function DesktopAgentWorkspace() {
  const [session, setSession] = useState<DesktopSessionState | null>(null)
  const [error, setError] = useState('')
  const [pendingReadonlyAuthSessionId, setPendingReadonlyAuthSessionId] = useState<string | null>(
    null,
  )
  const [postProjectOnboardingStep, setPostProjectOnboardingStep] = useState<'connect' | null>(null)
  const adapterRef = useRef<DesktopSessionAdapter | null>(null)
  const sessionRef = useRef<DesktopSessionState | null>(null)
  const queueRef = useRef<Promise<unknown>>(Promise.resolve())
  const mountedRef = useRef(true)

  const handleStateChange = useCallback((next: DesktopSessionState) => {
    sessionRef.current = next
    setSession(next)
  }, [])

  const createDesktopProjectOp = useCallback(
    async (
      adapter: DesktopSessionAdapter,
      projectName?: string,
      options?: { readonly skipPersistOnboarding?: boolean },
    ): Promise<
      | { ok: true; projectId: string; path: string | null }
      | { ok: false; error: { code: string; message: string } }
    > => {
      const api = window.cunlian
      if (typeof api?.newProject !== 'function') {
        return {
          ok: false,
          error: {
            code: 'BACKEND_UNAVAILABLE',
            message: '当前桌面环境未提供新建 .cunlian 项目接口（newProject）。',
          },
        }
      }
      const trimmedName = projectName?.trim() || '新建装配项目'
      const result = await adapter.newProject(trimmedName, 'empty')
      if (!result.ok) {
        return result
      }
      if (!options?.skipPersistOnboarding) {
        persistWorkbenchSessionPrefs({ skippedOnboarding: true })
      }
      return {
        ok: true,
        projectId: result.value.snapshot.project.id,
        path: result.value.path,
      }
    },
    [],
  )

  const saveDesktopProjectOp = useCallback(
    async (
      adapter: DesktopSessionAdapter,
      options?: { readonly saveAs?: boolean; readonly projectName?: string },
    ): Promise<
      | { ok: true; path: string; projectId: string | null }
      | { ok: false; error: { code: string; message: string } }
    > => {
      const api = window.cunlian
      const current = sessionRef.current
      if (current?.status !== 'open' || !current.sessionId) {
        if (typeof api?.newProject !== 'function' || typeof api?.saveProjectAs !== 'function') {
          return {
            ok: false,
            error: {
              code: 'BACKEND_UNAVAILABLE',
              message: '当前桌面环境未提供保存内置模板为 .cunlian 文件的接口。',
            },
          }
        }
        const created = await adapter.newProject(
          options?.projectName?.trim() || '新建装配项目',
          'empty',
        )
        if (!created.ok) {
          return created
        }
        const saved = await adapter.saveProjectAs()
        if (!saved.ok) {
          return saved
        }
        persistWorkbenchSessionPrefs({ skippedOnboarding: true })
        return {
          ok: true,
          path: saved.value.path,
          projectId: created.value.snapshot.project.id,
        }
      }

      const useSaveAs = Boolean(options?.saveAs) || !current.path
      if (useSaveAs) {
        if (typeof api?.saveProjectAs !== 'function') {
          return {
            ok: false,
            error: {
              code: 'BACKEND_UNAVAILABLE',
              message: '当前桌面环境未提供另存为 .cunlian 文件接口（saveProjectAs）。',
            },
          }
        }
        const saved = await adapter.saveProjectAs()
        if (!saved.ok) {
          return saved
        }
        persistWorkbenchSessionPrefs({ skippedOnboarding: true })
        return {
          ok: true,
          path: saved.value.path,
          projectId: current.snapshot?.project.id ?? null,
        }
      }

      if (typeof api?.saveProject !== 'function') {
        return {
          ok: false,
          error: {
            code: 'BACKEND_UNAVAILABLE',
            message: '当前桌面环境未提供保存 .cunlian 文件接口（saveProject）。',
          },
        }
      }
      const saved = await adapter.saveProject()
      if (!saved.ok) {
        return saved
      }
      return {
        ok: true,
        path: saved.value.path,
        projectId: current.snapshot?.project.id ?? null,
      }
    },
    [],
  )

  useEffect(() => {
    mountedRef.current = true
    const api = window.cunlian
    if (!api?.reattachSession || !api.onMenuAction || !api.onEditorFlush || !api.openProject) {
      adapterRef.current = null
      return () => {
        mountedRef.current = false
      }
    }
    let active = true
    const adapter = new DesktopSessionAdapter({ api, onStateChange: handleStateChange })
    adapterRef.current = adapter
    function run(
      operation: () => Promise<
        { ok: true } | { ok: false; error: { code: string; message: string } }
      >,
    ) {
      queueRef.current = queueRef.current
        .then(async () => {
          if (!active) return
          const result = await operation()
          if (active && (result.ok || result.error.code !== 'CANCELLED')) {
            setError(result.ok ? '' : result.error.message)
          }
        })
        .catch(() => {
          if (active) setError('无法读取桌面项目会话')
        })
    }

    run(() => adapter.reattachSession())
    const offMenu = api.onMenuAction(({ action }) => {
      if (action === 'open') {
        run(() => adapter.openProject())
      } else if (action === 'new') {
        run(() => createDesktopProjectOp(adapter))
      } else if (action === 'save') {
        run(() => saveDesktopProjectOp(adapter, { saveAs: false }))
      } else if (action === 'saveAs') {
        run(() => saveDesktopProjectOp(adapter, { saveAs: true }))
      }
    })
    const offFlush = api.onEditorFlush((payload) => {
      void adapter.handleEditorFlush(payload)
    })
    return () => {
      active = false
      mountedRef.current = false
      adapterRef.current = null
      offMenu()
      offFlush()
      adapter.dispose()
    }
  }, [handleStateChange, createDesktopProjectOp, saveDesktopProjectOp])

  const handleRequestDesktopProjectForReadonlyAuth = useCallback(
    async (requestedProjectId: string): Promise<DesktopProjectOpenForAuthResult> => {
      const adapter = adapterRef.current
      if (!adapter) {
        return { ok: false, message: '桌面项目会话尚未初始化，请稍后重试。' }
      }
      const task = queueRef.current.then(async (): Promise<DesktopProjectOpenForAuthResult> => {
        if (!mountedRef.current) {
          return { ok: false, cancelled: true }
        }
        const current = sessionRef.current
        if (
          current?.status === 'open' &&
          current.sessionId &&
          current.path &&
          current.fingerprint &&
          current.snapshot?.project.id === requestedProjectId
        ) {
          setPendingReadonlyAuthSessionId(current.sessionId)
          return {
            ok: true,
            projectId: current.snapshot.project.id,
            sessionId: current.sessionId,
          }
        }
        const result = await adapter.openProject()
        if (!mountedRef.current) {
          return { ok: false, cancelled: true }
        }
        if (!result.ok) {
          if (result.error.code === 'CANCELLED') {
            return { ok: false, cancelled: true }
          }
          setError(result.error.message)
          return { ok: false, message: result.error.message }
        }
        setError('')
        const opened = result.value
        const openedProjectId = opened.snapshot.project.id
        if (!opened.path || !opened.fingerprint) {
          return {
            ok: false,
            message: '所选项目尚未绑定本地 .cunlian 文件指纹，无法发起原生只读授权。',
          }
        }
        setPendingReadonlyAuthSessionId(opened.sessionId)
        return { ok: true, projectId: openedProjectId, sessionId: opened.sessionId }
      })
      queueRef.current = task.catch(() => {})
      return task
    }, [])

  const handleOpenDesktopProject = useCallback(
    async (options?: {
      readonly fromOnboarding?: boolean
    }): Promise<DesktopProjectOpenForAuthResult> => {
      const adapter = adapterRef.current
      if (!adapter) {
        return { ok: false, message: '桌面项目会话尚未初始化，请稍后重试。' }
      }
      const task = queueRef.current.then(async (): Promise<DesktopProjectOpenForAuthResult> => {
        if (!mountedRef.current) {
          return { ok: false, cancelled: true }
        }
        const result = await adapter.openProject()
        if (!mountedRef.current) {
          return { ok: false, cancelled: true }
        }
        if (!result.ok) {
          if (result.error.code === 'CANCELLED') {
            return { ok: false, cancelled: true }
          }
          setError(result.error.message)
          return { ok: false, message: result.error.message }
        }
        setError('')
        if (options?.fromOnboarding) {
          setPostProjectOnboardingStep('connect')
        } else {
          setPostProjectOnboardingStep(null)
          persistWorkbenchSessionPrefs({ skippedOnboarding: true })
        }
        const opened = result.value
        return {
          ok: true,
          projectId: opened.snapshot.project.id,
          sessionId: opened.sessionId,
        }
      })
      queueRef.current = task.catch(() => {})
      return task
    },
    [],
  )

  const handleCreateDesktopProject = useCallback(
    async (
      projectName?: string,
      options?: { readonly fromOnboarding?: boolean },
    ): Promise<DesktopFileActionResult> => {
      const adapter = adapterRef.current
      if (!adapter) {
        return { ok: false, message: '桌面项目会话尚未初始化，请稍后重试。' }
      }
      const task = queueRef.current.then(async (): Promise<DesktopFileActionResult> => {
        if (!mountedRef.current) {
          return { ok: false, cancelled: true }
        }
        const result = await createDesktopProjectOp(adapter, projectName, {
          skipPersistOnboarding: options?.fromOnboarding,
        })
        if (!mountedRef.current) {
          return { ok: false, cancelled: true }
        }
        if (!result.ok) {
          if (result.error.code === 'CANCELLED') {
            return { ok: false, cancelled: true }
          }
          setError(result.error.message)
          return { ok: false, message: result.error.message }
        }
        setError('')
        if (options?.fromOnboarding) {
          setPostProjectOnboardingStep('connect')
        } else {
          setPostProjectOnboardingStep(null)
        }
        return {
          ok: true,
          projectId: result.projectId,
          message: result.path
            ? `已新建本地 .cunlian 项目（${result.projectId}）：${result.path}`
            : `已新建桌面项目（${result.projectId}），按 Ctrl+S / ⌘S 可保存绑定为本地 .cunlian 文件。`,
        }
      })
      queueRef.current = task.catch(() => {})
      return task
    },
    [createDesktopProjectOp],
  )

  const handleSaveDesktopProject = useCallback(
    async (options?: {
      readonly saveAs?: boolean
      readonly projectName?: string
    }): Promise<DesktopFileActionResult> => {
      const adapter = adapterRef.current
      if (!adapter) {
        return { ok: false, message: '桌面项目会话尚未初始化，请稍后重试。' }
      }
      const task = queueRef.current.then(async (): Promise<DesktopFileActionResult> => {
        if (!mountedRef.current) {
          return { ok: false, cancelled: true }
        }
        const result = await saveDesktopProjectOp(adapter, options)
        if (!mountedRef.current) {
          return { ok: false, cancelled: true }
        }
        if (!result.ok) {
          if (result.error.code === 'CANCELLED') {
            return { ok: false, cancelled: true }
          }
          setError(result.error.message)
          return { ok: false, message: result.error.message }
        }
        setError('')
        return {
          ok: true,
          ...(result.projectId ? { projectId: result.projectId } : {}),
          message: `已保存并绑定本地 .cunlian 项目文件：${result.path}`,
        }
      })
      queueRef.current = task.catch(() => {})
      return task
    },
    [saveDesktopProjectOp],
  )

  const handleImportDesktopStep = useCallback(
    async (options?: { readonly fromOnboarding?: boolean }): Promise<DesktopFileActionResult> => {
      const adapter = adapterRef.current
      const api = typeof window !== 'undefined' ? window.cunlian : undefined
      const hasImportStepRuntime = hasAssemblyRuntimeMethod(api, 'importStepToProject')
      if (!hasImportStepRuntime && (!adapter || typeof api?.pickModel !== 'function')) {
        return {
          ok: false,
          message: '当前环境未提供桌面模型导入接口（importStepToProject / pickModel），请在桌面端中使用 STEP/STL 导入。',
        }
      }
      const task = queueRef.current.then(async (): Promise<DesktopFileActionResult> => {
        if (!mountedRef.current) {
          return { ok: false, cancelled: true }
        }
        let current = sessionRef.current
        if ((current?.status !== 'open' || !current.sessionId) && adapter && typeof api?.newProject === 'function') {
          const created = await createDesktopProjectOp(adapter, '新建装配项目', {
            skipPersistOnboarding: options?.fromOnboarding,
          })
          if (!mountedRef.current) {
            return { ok: false, cancelled: true }
          }
          if (!created.ok) {
            if (created.error.code === 'CANCELLED') {
              return { ok: false, cancelled: true }
            }
            setError(created.error.message)
            return { ok: false, message: created.error.message }
          }
          current = sessionRef.current
        }

        // Track 2: Prefer real OCCT importStepToProject when available
        if (hasImportStepRuntime) {
          const imported = await callImportStepToProject(api, {
            projectId: current?.snapshot?.project.id,
          })
          if (!mountedRef.current) {
            return { ok: false, cancelled: true }
          }
          if (!imported) {
            return { ok: false, message: 'STEP 导入运行时接口不可用。' }
          }
          if (!imported.ok) {
            if (imported.code === 'CANCELLED') {
              return { ok: false, cancelled: true }
            }
            setError(imported.message)
            return { ok: false, message: imported.message }
          }
          setError('')
          if (options?.fromOnboarding) {
            setPostProjectOnboardingStep('connect')
          } else {
            setPostProjectOnboardingStep(null)
          }
          const partCount = imported.partMeshes.length
          const label = imported.fileName ?? imported.projectPath ?? 'STEP 装配体'
          return {
            ok: true,
            projectId: current?.snapshot?.project.id,
            fileName: label,
            importedGeometry: imported,
            message: `已通过 OCCT 导入 STEP 模型「${label}」（${partCount} 个零件）。`,
          }
        }

        if (!adapter || typeof api?.pickModel !== 'function') {
          return { ok: false, message: '无法调用桌面模型选择器（pickModel）。' }
        }
        if (!current?.sessionId) {
          return { ok: false, message: '无法获取活动桌面会话，请先打开或新建 .cunlian 项目。' }
        }
        const picked = await api.pickModel({
          sessionId: current.sessionId,
          baseEditSeq: current.acceptedSeq,
        })
        if (!mountedRef.current) {
          return { ok: false, cancelled: true }
        }
        if (!picked.ok) {
          if (picked.error.code === 'CANCELLED') {
            return { ok: false, cancelled: true }
          }
          setError(picked.error.message)
          return { ok: false, message: picked.error.message }
        }
        if (typeof api.commitModel === 'function') {
          const partName = picked.value.fileName.replace(/\.[^.]+$/, '') || picked.value.fileName
          const committed = await api.commitModel({
            sessionId: current.sessionId,
            baseEditSeq: current.acceptedSeq,
            candidateToken: picked.value.candidateToken,
            expectedCurrentModelRevisionId: null,
            partName,
            unitNote: 'mm',
          })
          if (!mountedRef.current) {
            return { ok: false, cancelled: true }
          }
          if (!committed.ok) {
            if (typeof api.releaseModel === 'function') {
              void api.releaseModel({
                sessionId: current.sessionId,
                candidateToken: picked.value.candidateToken,
              })
            }
            setError(committed.error.message)
            return { ok: false, message: committed.error.message }
          }
          await adapter.applyModelMutation(committed.value)
          setError('')
          if (options?.fromOnboarding) {
            setPostProjectOnboardingStep('connect')
          } else {
            setPostProjectOnboardingStep(null)
          }
          return {
            ok: true,
            fileName: picked.value.fileName,
            message: `已导入并提交模型「${picked.value.fileName}」。`,
          }
        }
        setError('')
        if (options?.fromOnboarding) {
          setPostProjectOnboardingStep('connect')
        } else {
          setPostProjectOnboardingStep(null)
        }
        return {
          ok: true,
          fileName: picked.value.fileName,
          message: `已选择模型「${picked.value.fileName}」。`,
        }
      })
      queueRef.current = task.catch(() => {})
      return task
    },
    [createDesktopProjectOp],
  )

  const handleAutoReadonlyAuthConsumed = useCallback(() => {
    setPendingReadonlyAuthSessionId(null)
  }, [])

  const desktopApi = typeof window !== 'undefined' ? window.cunlian : undefined
  const canOpenDesktopProject =
    typeof desktopApi?.reattachSession === 'function' &&
    typeof desktopApi.onMenuAction === 'function' &&
    typeof desktopApi.onEditorFlush === 'function' &&
    typeof desktopApi.openProject === 'function'
  const canCreateDesktopProject =
    canOpenDesktopProject && typeof desktopApi?.newProject === 'function'
  const canSaveDesktopProject =
    canOpenDesktopProject &&
    (typeof desktopApi?.saveProject === 'function' || typeof desktopApi?.saveProjectAs === 'function')
  const canImportDesktopStep =
    hasAssemblyRuntimeMethod(desktopApi, 'importStepToProject') ||
    (canOpenDesktopProject && typeof desktopApi?.pickModel === 'function')

  const sessionPrefs = readWorkbenchSessionPrefs()
  const project = session?.snapshot?.project
  const startupTemplateId: BuiltinTemplateId =
    (sessionPrefs?.templateId as BuiltinTemplateId | undefined) ?? 'builtin-mounting-plate'
  const startupTemplate = !project
    ? (getBuiltinTemplate(startupTemplateId) ?? getBuiltinTemplate('builtin-mounting-plate'))
    : undefined
  const initialShowOnboarding = postProjectOnboardingStep !== null ? true : !sessionPrefs?.skippedOnboarding
  const boundProjectId =
    session?.status === 'open' && session.path && session.fingerprint
      ? (project?.id ?? null)
      : null
  const autoRequestReadonlyAuth = Boolean(
    session?.sessionId && session.sessionId === pendingReadonlyAuthSessionId,
  )
  const initialOnboardingStep =
    autoRequestReadonlyAuth || postProjectOnboardingStep === 'connect' ? 'connect' : 'project'

  return (
    <div className="pa-desktop-shell">
      {error && (
        <p role="alert" className="pa-desktop-error-banner">
          {error}
        </p>
      )}
      <ProjectAgentM1Workbench
        key={session?.sessionId ?? 'startup'}
        initialProjectId={project?.id ?? startupTemplate?.projectDefaults.projectId}
        initialProjectName={project?.name ?? startupTemplate?.projectDefaults.projectName}
        initialProjectPath={session?.path ?? null}
        initialBaseRevision={session?.fingerprint ?? startupTemplate?.projectDefaults.baseRevision ?? null}
        initialShowOnboarding={initialShowOnboarding}
        initialOnboardingStep={initialOnboardingStep}
        initialHasActiveProject={session?.status === 'open'}
        initialPreviewSnapshot={startupTemplate?.previewSnapshot}
        initialAssembly3d={project?.assembly3d ?? startupTemplate?.assembly3d}
        initialPartMeshes={project ? undefined : startupTemplate?.partMeshes}
        initialSimulationSpec={startupTemplate?.simulationSpec}
        desktopBoundProjectId={canOpenDesktopProject ? boundProjectId : undefined}
        onOpenDesktopProject={canOpenDesktopProject ? handleOpenDesktopProject : undefined}
        onCreateDesktopProject={canCreateDesktopProject ? handleCreateDesktopProject : undefined}
        onSaveDesktopProject={canSaveDesktopProject ? handleSaveDesktopProject : undefined}
        onImportDesktopStep={canImportDesktopStep ? handleImportDesktopStep : undefined}
        onRequestDesktopProjectForReadonlyAuth={
          canOpenDesktopProject ? handleRequestDesktopProjectForReadonlyAuth : undefined
        }
        autoRequestReadonlyAuth={autoRequestReadonlyAuth}
        onAutoReadonlyAuthConsumed={handleAutoReadonlyAuthConsumed}
      />
    </div>
  )
}
