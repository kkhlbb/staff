// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  MenuActionPayload,
  ModelCommitValue,
  ModelPickValue,
  ProjectOpenValue,
  ProjectSaveValue,
  SnapshotDto,
} from '../../../desktop/shared/contracts'
import { createSpacerSnapshot } from '../../project-file/__fixtures__/spacerProjectFile'
import { createElectronTransport } from '../../transport/electronTransport'
import type {
  ExportSimulationReportRequest,
  GdtStageResult,
  StagePhysicsResult,
  Transport,
} from '../../transport/types'
import { createDefaultM1bAssemblyFixture } from './assembly3dMath'
import { DesktopAgentWorkspace } from './DesktopAgentWorkspace'
import { ProjectAgentM1Workbench } from './ProjectAgentM1Workbench'
import type { M1WorkbenchBridge, M1WorkbenchIncomingEvent } from './m1WorkbenchBridge'
import type { M2PreviewSnapshot } from './m2WorkbenchBridge'
import { createDefaultM4f1PhysicsFixture } from './physics3dMath'
import { clearWorkbenchSessionPrefs, persistWorkbenchSessionPrefs } from './workbenchTheme'

const originalCunlianDescriptor = Object.getOwnPropertyDescriptor(window, 'cunlian')

function restoreCunlian(): void {
  if (originalCunlianDescriptor) {
    Object.defineProperty(window, 'cunlian', originalCunlianDescriptor)
  } else {
    Reflect.deleteProperty(window, 'cunlian')
  }
}

function makeSnapshotDto(projectId: string, projectName: string): SnapshotDto {
  return {
    project: {
      id: projectId,
      name: projectName,
      description: '',
      unit: 'mm',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    chains: [],
    snapshots: [],
  } as unknown as SnapshotDto
}

function makeOpenValue(params: {
  sessionId: string
  projectId: string
  projectName: string
  path?: string | null
  fingerprint?: string | null
}): ProjectOpenValue {
  return {
    sessionId: params.sessionId,
    path: params.path === undefined ? `/tmp/${params.projectId}.cunlian` : params.path,
    fingerprint: params.fingerprint === undefined ? 'f'.repeat(64) : params.fingerprint,
    snapshot: makeSnapshotDto(params.projectId, params.projectName),
    editSeq: 0,
    recovery: 'none',
    warnings: [],
  } as unknown as ProjectOpenValue
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer())
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result))
      } else {
        reject(new Error('Unexpected FileReader result'))
      }
    }
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'))
    reader.readAsArrayBuffer(blob)
  })
}

function makeReadyPreviewSnapshot(
  revision: string,
  fp: string,
  projectId = 'proj-commit-e2e',
): M2PreviewSnapshot {
  return {
    projectId,
    currentRevision: revision,
    currentRevisionOrder: 3,
    model: {
      status: 'ready',
      revision,
      revisionOrder: 3,
      isDraft: true,
      fingerprint: fp,
      summary: '已加载实测装配模型',
    },
    drawing: {
      status: 'ready',
      revision,
      revisionOrder: 3,
      isDraft: true,
      fingerprint: fp,
      summary: '已加载工程图',
    },
    modelMesh: null,
    drawingVector: null,
    drawingFailure: null,
    checksInProgress: false,
    features: [
      {
        objectId: 'feat-housing-datum-a',
        breadcrumb: '减速器壳体 › 主安装基准面 A',
        featureRef: 'housing/datum-a',
        partName: '减速器壳体',
        role: '主安装基准面',
        kind: 'face',
        linkedAnnotationIds: ['ann-gap-1'],
      },
    ],
    annotations: [
      {
        annotationId: 'ann-gap-1',
        label: '配合间隙',
        valueText: '0.20 ± 0.05 mm',
        view: 'front',
        linkedFeatureIds: ['feat-housing-datum-a'],
        requirementIds: ['REQ-GAP-1'],
      },
    ],
    requirements: [
      {
        requirementId: 'REQ-GAP-1',
        title: '主壳体装配间隙要求',
        status: 'confirmed',
        required: true,
        interpretation: '装配间隙 ≥ 0.15 mm',
        linkedFeatureIds: ['feat-housing-datum-a'],
        linkedAnnotationIds: ['ann-gap-1'],
        anchor: {
          documentRef: 'doc-spec-1',
          documentName: 'gearbox-spec.pdf',
          page: 2,
          excerpt: '主壳体配合间隙不得小于 0.15 mm',
        },
      },
    ],
    checks: [
      {
        checkId: 'REQ-GAP-1',
        requirementId: 'REQ-GAP-1',
        title: '主壳体装配间隙要求',
        status: 'pass',
        required: true,
        revisionFingerprint: fp,
        summary: '实测区间 [0.17, 0.23] mm',
        linkedFeatureIds: ['feat-housing-datum-a'],
        linkedAnnotationIds: ['ann-gap-1'],
        anchor: {
          documentRef: 'doc-spec-1',
          documentName: 'gearbox-spec.pdf',
          page: 2,
          excerpt: '主壳体配合间隙不得小于 0.15 mm',
        },
      },
    ],
    history: [
      {
        id: 'hist-1',
        sequence: 1,
        revision: 'v2.4.0',
        kind: 'revision',
        status: 'ready',
        title: '上一正式版本',
        detail: '2026-11-28 16:00',
      },
    ],
  }
}

afterEach(() => {
  restoreCunlian()
  clearWorkbenchSessionPrefs()
  vi.restoreAllMocks()
})

describe('ProjectAgent Full Frontend Workflow E2E', () => {
  it('1. onboarding Model API config (listM1ModelApiModels + testM1ModelApiConnection) succeeds without a bound .cunlian file and unlocks chat', async () => {
    const user = userEvent.setup()

    const listM1ModelApiModels = vi.fn(async () => ({
      ok: true as const,
      value: {
        models: ['deepseek-chat', 'deepseek-reasoner'],
      },
    }))
    const testM1ModelApiConnection = vi.fn(async (req: { model: string }) => ({
      ok: true as const,
      value: {
        availableModels: ['deepseek-chat', 'deepseek-reasoner'],
        selectedModel: req.model,
        toolCallSupported: true,
        toolRoundTripPassed: true,
      },
    }))
    const sendM1ChatMessage = vi.fn(async (req: { scopeEpoch: number; writerEpoch: number }) => ({
      ok: true as const,
      value: {
        messageId: 'msg-onboard-1',
        reply: '已完成模型 API 连通检查',
        draftRevision: 'draft-1',
        scopeEpoch: req.scopeEpoch,
        writerEpoch: req.writerEpoch,
      },
    }))

    Object.defineProperty(window, 'cunlian', {
      configurable: true,
      writable: true,
      value: {
        // No bound .cunlian file at startup
        reattachSession: vi.fn(async () => ({ ok: true as const, value: { session: null } })),
        openProject: vi.fn(async () => ({
          ok: true as const,
          value: makeOpenValue({
            sessionId: 'sess-opened-e2e',
            projectId: 'proj-opened-e2e',
            projectName: '减速器壳体项目',
          }),
        })),
        onMenuAction: vi.fn(() => () => {}),
        onEditorFlush: vi.fn(() => () => {}),
        respondEditorFlush: vi.fn(),
        listM1ModelApiModels,
        testM1ModelApiConnection,
        sendM1ChatMessage,
      },
    })

    render(<DesktopAgentWorkspace />)

    // Step 1 -> Step 2: Create project then select Model API onboarding path
    await user.click(await screen.findByTestId('onboarding-new-project-btn'))
    await user.click(await screen.findByRole('tab', { name: /内置模型 API/ }))
    await user.type(screen.getByLabelText('密钥'), 'sk-onboard-no-project')

    // Fetch live model list without any bound .cunlian file
    await user.click(screen.getByRole('button', { name: '刷新模型列表' }))
    await waitFor(() => {
      expect(listM1ModelApiModels).toHaveBeenCalledTimes(1)
    })

    const modelSelect = await screen.findByRole('combobox', { name: '模型名' })
    await user.selectOptions(modelSelect, 'deepseek-reasoner')

    // Test connection -> unlocks Start Modeling button
    await user.click(screen.getByRole('button', { name: '测试连接' }))
    await waitFor(() => {
      expect(testM1ModelApiConnection).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'deepseek-reasoner' }),
      )
      expect(screen.getByRole('button', { name: '开始建模' })).toBeEnabled()
    })

    await user.click(screen.getByRole('button', { name: '开始建模' }))

    // Built-in chat is now unlocked even without a bound .cunlian file
    const chatInput = await screen.findByRole('textbox', { name: '内置对话输入框' })
    expect(chatInput).toBeEnabled()
  })

  it('2. creates project / saves template as .cunlian and imports STEP via Ctrl+N / Ctrl+I, with graceful pure-web fallback', async () => {
    persistWorkbenchSessionPrefs({ skippedOnboarding: true })
    let menuListener: ((payload: MenuActionPayload) => void) | null = null

    const newProject = vi.fn(async (req: { name: string; template: 'empty' | 'chain-demo' }) => ({
      ok: true as const,
      value: makeOpenValue({
        sessionId: 'sess-e2e-new',
        projectId: 'proj-e2e-new',
        projectName: req.name,
        path: null,
        fingerprint: null,
      }),
    }))
    const saveProjectAs = vi.fn(async (): Promise<{ ok: true; value: ProjectSaveValue }> => ({
      ok: true,
      value: {
        path: '/tmp/proj-e2e-new.cunlian',
        fingerprint: 'a'.repeat(64),
        savedSeq: 0,
        warnings: [],
      },
    }))
    const pickModel = vi.fn(async (): Promise<{ ok: true; value: ModelPickValue }> => ({
      ok: true,
      value: {
        candidateToken: 'cand-e2e-step',
        fileName: 'gearbox-housing.step',
        byteSize: 8192,
        sha256: 'e'.repeat(64),
      },
    }))
    const commitModel = vi.fn(async (): Promise<{ ok: true; value: ModelCommitValue }> => ({
      ok: true,
      value: {
        acceptedSeq: 1,
        modelRevisionId: 'mrev-e2e-1',
        snapshot: makeSnapshotDto('proj-e2e-new', '新建装配项目'),
        recovery: 'written',
      },
    }))

    Object.defineProperty(window, 'cunlian', {
      configurable: true,
      writable: true,
      value: {
        reattachSession: vi.fn(async () => ({ ok: true as const, value: { session: null } })),
        openProject: vi.fn(async () => ({
          ok: true as const,
          value: makeOpenValue({
            sessionId: 'sess-opened-e2e',
            projectId: 'proj-opened-e2e',
            projectName: '减速器壳体项目',
          }),
        })),
        newProject,
        saveProjectAs,
        pickModel,
        commitModel,
        onMenuAction: vi.fn((cb: (payload: MenuActionPayload) => void) => {
          menuListener = cb
          return () => {
            menuListener = null
          }
        }),
        onEditorFlush: vi.fn(() => () => {}),
        respondEditorFlush: vi.fn(),
      },
    })

    const { unmount } = render(<DesktopAgentWorkspace />)
    await waitFor(() => expect(menuListener).not.toBeNull())

    // Save built-in template as .cunlian
    menuListener!({ action: 'save' })
    await waitFor(() => {
      expect(newProject).toHaveBeenCalledTimes(1)
      expect(saveProjectAs).toHaveBeenCalledTimes(1)
    })

    // Ctrl+I imports STEP via pickModel + commitModel
    fireEvent.keyDown(window, { key: 'i', ctrlKey: true })
    await waitFor(() => {
      expect(pickModel).toHaveBeenCalledTimes(1)
      expect(commitModel).toHaveBeenCalledTimes(1)
    })
    expect(await screen.findByText(/gearbox-housing\.step/)).toBeInTheDocument()

    // Ctrl+N creates a new project
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true })
    await waitFor(() => {
      expect(newProject).toHaveBeenCalledTimes(2)
    })

    unmount()

    // Graceful pure-web fallback when window.cunlian is absent
    Reflect.deleteProperty(window, 'cunlian')
    render(<ProjectAgentM1Workbench initialShowOnboarding={false} />)

    fireEvent.keyDown(window, { key: 'i', ctrlKey: true })
    expect(await screen.findByText(/浏览器预览模式/)).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'n', ctrlKey: true })
    expect(await screen.findByLabelText('首次启动与连接向导')).toBeInTheDocument()
  })

  it('3. opening a .cunlian file fetches getPreviewSnapshot, completes readonly auth + writer takeover (writerEpoch 0 -> 1), and sends chat with writerEpoch 1', async () => {
    const user = userEvent.setup()
    let emitEvent: ((ev: M1WorkbenchIncomingEvent) => void) | null = null

    const getM2PreviewSnapshot = vi.fn(async () => ({
      ok: true as const,
      value: {
        ...makeReadyPreviewSnapshot('v2.4.0', 'fp-opened-3'),
        projectId: 'proj-opened-e2e',
        model: {
          status: 'ready' as const,
          revision: 'v2.4.0',
          revisionOrder: 2,
          isDraft: false,
          fingerprint: 'fp-opened-3',
          summary: '已加载实测装配模型',
        },
        drawing: {
          status: 'ready' as const,
          revision: 'v2.4.0',
          revisionOrder: 2,
          isDraft: false,
          fingerprint: 'fp-opened-3',
          summary: '已加载工程图',
        },
      },
    }))
    const requestM1ProjectAuthorization = vi.fn(
      async (req: { projectId: string; requestId: string; requestGeneration: number }) => ({
        ok: true as const,
        value: {
          projectId: req.projectId,
          requestId: req.requestId,
          requestGeneration: req.requestGeneration,
          authorizationRef: 'auth-ref-opened-1',
        },
      }),
    )
    const takeoverM1Draft = vi.fn<NonNullable<M1WorkbenchBridge['takeoverM1Draft']>>(async (req) => ({
      ok: true,
      value: {
        projectId: req.projectId,
        draftRevision: req.draftRevision,
        scopeEpoch: req.nextScopeEpoch,
        writerEpoch: 1,
        writerOwner: '模型 API',
        revokedPreviousWriter: true,
      },
    }))
    const sendM1ChatMessage = vi.fn<NonNullable<M1WorkbenchBridge['sendM1ChatMessage']>>(
      async (req) => {
        if (req.writerEpoch !== 1) {
          return {
            ok: false,
            error: {
              code: 'WRITER_REVOKED',
              message: `unexpected writerEpoch ${req.writerEpoch}`,
            },
          }
        }
        return {
          ok: true,
          value: {
            messageId: 'msg-e2e-epoch-1',
            reply: '已核对主壳体基准面 A 间隙',
            draftRevision: 'draft-4',
            scopeEpoch: req.scopeEpoch,
            writerEpoch: req.writerEpoch,
          },
        }
      },
    )

    Object.defineProperty(window, 'cunlian', {
      configurable: true,
      writable: true,
      value: {
        reattachSession: vi.fn(async () => ({
          ok: true as const,
          value: {
            ...makeOpenValue({
              sessionId: 'sess-opened-e2e',
              projectId: 'proj-opened-e2e',
              projectName: '减速器壳体项目',
            }),
            savedSeq: 0,
          },
        })),
        openProject: vi.fn(async () => ({
          ok: true as const,
          value: makeOpenValue({
            sessionId: 'sess-opened-e2e',
            projectId: 'proj-opened-e2e',
            projectName: '减速器壳体项目',
          }),
        })),
        onMenuAction: vi.fn(() => () => {}),
        onEditorFlush: vi.fn(() => () => {}),
        respondEditorFlush: vi.fn(),
        getM2PreviewSnapshot,
        requestM1ProjectAuthorization,
        testM1ModelApiConnection: vi.fn(async () => ({
          ok: true as const,
          value: {
            availableModels: ['gpt-4o-mini'],
            selectedModel: 'gpt-4o-mini',
            toolCallSupported: true,
            toolRoundTripPassed: true,
          },
        })),
        takeoverM1Draft,
        reconnectM1Session: vi.fn(async (req: { projectId: string }) => ({
          ok: true as const,
          value: {
            connectionState: 'connected' as const,
            source: 'model-api' as const,
            clientName: 'gpt-4o-mini',
            projectId: req.projectId,
            draftRevision: 'draft-3',
            authorizationState: 'authorized-writable' as const,
            writerEpoch: 1,
            writerOccupied: false,
            writerOwner: '模型 API',
          },
        })),
        sendM1ChatMessage,
        subscribeM1WorkbenchEvents: vi.fn(
          async (_req: unknown, onEvent: (ev: M1WorkbenchIncomingEvent) => void) => {
            emitEvent = onEvent
            return { ok: true as const, value: { subscriptionId: 'sub-e2e-1', unsubscribe: () => {} } }
          },
        ),
      },
    })

    render(<DesktopAgentWorkspace />)

    // Snapshot is fetched automatically for the opened .cunlian project
    await waitFor(() => {
      expect(getM2PreviewSnapshot).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'proj-opened-e2e' }),
      )
    })

    // Open .cunlian project -> advances to Step 2 and configure Model API in onboarding
    await user.click(screen.getByTestId('onboarding-open-project-btn'))
    await user.click(await screen.findByRole('tab', { name: /内置模型 API/ }))
    await user.type(screen.getByLabelText('密钥'), 'sk-opened-e2e')
    await user.click(screen.getByRole('button', { name: '测试连接' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '开始建模' })).toBeEnabled()
    })
    await user.click(screen.getByRole('button', { name: '开始建模' }))

    // Disconnect and reconnect via concise「重试」banner to advance writerEpoch 0 -> 1
    act(() => {
      emitEvent?.({
        type: 'connection_changed',
        projectId: 'proj-opened-e2e',
        sequence: 9,
        scopeEpoch: 1,
        writerEpoch: 0,
        connectionState: 'disconnected',
      })
    })
    await user.click(await screen.findByRole('button', { name: '重试' }))
    await waitFor(() => {
      expect(screen.queryByRole('alert', { name: '连接状态提示' })).not.toBeInTheDocument()
    })

    // Post-reconnect stale writerEpoch 0 event is dropped
    act(() => {
      emitEvent?.({
        type: 'draft_updated',
        projectId: 'proj-opened-e2e',
        sequence: 10,
        scopeEpoch: 1,
        writerEpoch: 0,
        draftRevision: 'draft-stale-0',
      })
    })
    expect(screen.getByLabelText('修订版本状态')).not.toHaveTextContent('draft-stale-0')

    // Send chat -> must pass writerEpoch: 1 (no off-by-one WRITER_REVOKED)
    const closePopoverBtn = screen.queryByTestId('close-connection-popover-btn')
    if (closePopoverBtn) {
      await user.click(closePopoverBtn)
    }
    await user.type(screen.getByRole('textbox', { name: '内置对话输入框' }), '校验基准面间隙')
    await user.click(screen.getByRole('button', { name: /发送/ }))

    await waitFor(() => {
      expect(sendM1ChatMessage).toHaveBeenCalledTimes(1)
    })
    expect(sendM1ChatMessage.mock.calls[0]?.[0]).toMatchObject({
      projectId: 'proj-opened-e2e',
      writerEpoch: 1,
    })
    expect(await screen.findByText('已核对主壳体基准面 A 间隙')).toBeInTheDocument()
  })

  it('4. staging GD&T and Physics shows actionable AUTH_REQUIRED error before lease and updates draftRevision once leased', async () => {
    const user = userEvent.setup()
    let leased = false

    const baseTransport = createElectronTransport({
      bridge: {
        reconnectM1Session: async (req: { projectId: string }) => {
          leased = true
          return {
            ok: true,
            value: {
              connectionState: 'connected',
              source: 'model-api',
              clientName: 'gpt-4o-mini',
              projectId: req.projectId,
              draftRevision: 'draft-1',
              authorizationState: 'authorized-writable',
              writerEpoch: 1,
              writerOccupied: false,
              writerOwner: '模型 API',
            },
          }
        },
      },
      feature3dAssemblyM1: true,
    })

    const stageDatum = vi.fn(
      async (req: { projectId: string }): Promise<{ ok: true; value: GdtStageResult } | { ok: false; error: { code: string; message: string } }> => {
        if (!leased) {
          return { ok: false, error: { code: 'AUTH_REQUIRED', message: 'readonly auth required' } }
        }
        return {
          ok: true,
          value: { projectId: req.projectId, draftRevision: 'draft-8', warnings: [] },
        }
      },
    )

    const stagePhysics = vi.fn(
      async (req: {
        projectId: string
        physics: StagePhysicsResult['physics']
      }): Promise<{ ok: true; value: StagePhysicsResult } | { ok: false; error: { code: string; message: string } }> => {
        if (!leased) {
          return { ok: false, error: { code: 'WRITER_REVOKED', message: 'writer lease required' } }
        }
        return {
          ok: true,
          value: { projectId: req.projectId, draftRevision: 'draft-9', physics: { ...req.physics } },
        }
      },
    )

    const m1bFixture = createDefaultM1bAssemblyFixture()
    const physFixture = createDefaultM4f1PhysicsFixture()
    render(
      <ProjectAgentM1Workbench
        transport={{
          ...baseTransport,
          stageDatum,
          stagePhysics,
        }}
        feature3dAssemblyM1={true}
        initialShowOnboarding={false}
        initialViewMode="model"
        initialDraftRevision="draft-1"
        initialConnectionSnapshot={{ source: 'model-api' }}
        initialAssembly3d={{
          schemaVersion: 1 as const,
          units: 'mm' as const,
          parts: [],
          features: [],
          mates: [],
          datums: [],
          gdt: [],
          measurements: [],
          physics: physFixture.defaultPhysics,
        }}
        initialPartMeshes={m1bFixture.partMeshes}
        initialSimulationSpec={m1bFixture.simulationSpec}
      />,
    )

    const svg = screen.getByTestId('m2-three-fallback-svg')
    const baseTopFace = svg.querySelector('[data-range-object-id="feat-base-top-face"]') as Element
    const bracketFace = svg.querySelector('[data-range-object-id="feat-bracket-bottom-face"]') as Element

    // Phase A: Unauthorized -> concise human-readable errors surfaced (no raw internal codes)
    fireEvent.click(baseTopFace)
    await user.click(screen.getByTestId('ctx-action-set-datum'))
    await user.click(screen.getByTestId('assign-datum-C'))
    expect(await screen.findByText(/基准仅作本地预览：请先保存项目后再修改/)).toBeInTheDocument()

    fireEvent.click(bracketFace)
    await user.click(screen.getByTestId('ctx-action-configure-physics'))
    await user.click(screen.getByTestId('physics-config-save-btn'))
    expect(await screen.findByText(/柔性配置仅作本地预览：项目正被其他客户端编辑/)).toBeInTheDocument()

    // Phase B: Reconnect via concise「重试」banner -> lease active
    await user.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => {
      expect(leased).toBe(true)
    })

    // Phase C: Retry staging GD&T & Physics -> succeeds and advances draftRevision
    const refreshedBanner = screen.getByRole('banner')
    const refreshedSvg = screen.getByTestId('m2-three-fallback-svg')
    const refreshedBaseTopFace = refreshedSvg.querySelector('[data-range-object-id="feat-base-top-face"]') as Element
    const refreshedBracketFace = refreshedSvg.querySelector('[data-range-object-id="feat-bracket-bottom-face"]') as Element
    fireEvent.click(refreshedBaseTopFace)
    await user.click(screen.getByTestId('ctx-action-set-datum'))
    await user.click(screen.getByTestId('assign-datum-C'))
    await waitFor(() => {
      expect(within(refreshedBanner).getByText(/草稿 draft-8|草稿 8/)).toBeInTheDocument()
    })

    fireEvent.click(refreshedBracketFace)
    await user.click(screen.getByTestId('ctx-action-configure-physics'))
    await user.click(screen.getByTestId('physics-config-save-btn'))
    await waitFor(() => {
      expect(within(refreshedBanner).getByText(/草稿 draft-9|草稿 9/)).toBeInTheDocument()
    })
  })

  it('5. bound confirmation -> formal commit -> real .zip bundle download + desktop CAD export + historical revision forwarding', async () => {
    const user = userEvent.setup()

    // Prepare real spacer snapshot for desktop CAD export
    const spacerSnapshot = await createSpacerSnapshot({ confirmed: true })
    spacerSnapshot.fileRevisions[0].project = structuredClone(spacerSnapshot.fileRevisions[0].project)
    spacerSnapshot.fileRevisions[0].project.parameters = structuredClone(
      spacerSnapshot.project.parameters,
    ).map((p) => ({
      ...p,
      reviewStatus: 'confirmed',
    }))
    const drawing = spacerSnapshot.project.drawings[0]

    const exportAssemblyCad = vi.fn(async (req: { format: string }) => {
      if (req.format === 'step') {
        return {
          ok: true as const,
          value: {
            format: 'step' as const,
            fileName: 'gearbox-v2.5.0.step',
            byteLength: 4096,
            savedPath: '/tmp/gearbox-v2.5.0.step',
          },
        }
      }
      return {
        ok: false as const,
        error: {
          code: 'BACKEND_UNAVAILABLE',
          message: 'delegate drawing export to desktop drawing api',
        },
      }
    })
    const exportDrawingDxf2000 = vi.fn(async () => ({
      ok: true as const,
      value: {
        fileName: 'gearbox-2000.dxf',
        byteSize: 3200,
        sha256: '2'.repeat(64),
        drawingId: drawing.drawingId,
        drawingFingerprint: drawing.dataFingerprint,
      },
    }))
    const exportDrawingPdf = vi.fn(async () => ({
      ok: true as const,
      value: {
        fileName: 'gearbox-drawing.pdf',
        byteSize: 8192,
        sha256: '3'.repeat(64),
        drawingId: drawing.drawingId,
        drawingFingerprint: drawing.dataFingerprint,
      },
    }))

    Object.defineProperty(window, 'cunlian', {
      configurable: true,
      writable: true,
      value: {
        reattachSession: vi.fn(async () => ({
          ok: true as const,
          value: {
            sessionId: 'sess-export-e2e',
            editSeq: 5,
            savedSeq: 5,
            snapshot: spacerSnapshot,
            path: '/tmp/gearbox.cunlian',
            fingerprint: 'fp-file',
            recovery: 'none' as const,
          },
        })),
        exportAssemblyCad,
        exportDrawingDxf2000,
        exportDrawingPdf,
      },
    })

    // Intercept browser blob downloads to inspect the real .zip archive
    const capturedBlobs: Blob[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation((obj: Blob | MediaSource) => {
      if (obj instanceof Blob) capturedBlobs.push(obj)
      return 'blob:mock-zip-url'
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    const commitM3ApprovedDraft = vi.fn(
      async (req: { draftRevision: string; checkSetFingerprint: string }) => ({
        ok: true as const,
        value: {
          projectId: 'proj-commit-e2e',
          committedRevision: 'v2.5.0',
          previousBaseRevision: 'v2.4.0',
          committedDraftRevision: req.draftRevision,
          committedAtLabel: '2026-11-30 12:00',
          summary: `已提交 ${req.draftRevision}`,
          checkSetFingerprint: req.checkSetFingerprint,
        },
      }),
    )

    const exportedReportCalls: Array<ExportSimulationReportRequest & { revision?: string }> = []
    const baseTransport = createElectronTransport({
      bridge: {
        commitM3ApprovedDraft,
      },
    })
    const transport: Transport = {
      ...baseTransport,
      exportAssemblyCad,
      exportSimulationReport: vi.fn(async (req: ExportSimulationReportRequest) => {
        const withRev = req as ExportSimulationReportRequest & { revision?: string }
        exportedReportCalls.push(withRev)
        return {
          ok: true as const,
          value: {
            fileName: `audit-${withRev.revision ?? 'live'}.${req.format}`,
            mimeType: req.format === 'json' ? ('application/json' as const) : ('text/html' as const),
            sha256: 'a'.repeat(64),
            revision: withRev.revision ?? 'v2.5.0',
            checksetFingerprint: 'csfp-e2e-001',
            content:
              req.format === 'json'
                ? JSON.stringify({ ok: true, revision: withRev.revision ?? 'v2.5.0' })
                : `<html><body>Report ${withRev.revision ?? 'v2.5.0'}</body></html>`,
          },
        }
      }),
    }

    render(
      <ProjectAgentM1Workbench
        transport={transport}
        initialShowOnboarding={false}
        initialProjectId="proj-commit-e2e"
        initialProjectName="减速器壳体项目"
        initialBaseRevision="v2.4.0"
        initialDraftRevision="draft-3"
        initialPreviewSnapshot={makeReadyPreviewSnapshot('draft-3', 'fp-ready-3')}
      />,
    )

    // 1. Open completion view -> start bound one-time confirmation -> commit formal version
    await user.click(screen.getByTestId('complete-and-save-btn'))
    await user.click(screen.getByRole('button', { name: '保存正式版本' }))
    expect(screen.getByText(/一次性人工确认（已绑定当前草稿与检查集指纹）/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '确认提交正式版本' }))
    await waitFor(() => {
      expect(commitM3ApprovedDraft).toHaveBeenCalledTimes(1)
    })
    expect(commitM3ApprovedDraft.mock.calls[0]?.[0]).toMatchObject({
      draftRevision: 'draft-3',
      checkSetFingerprint: expect.any(String),
    })

    // 2. Open ExportHistoryModal and trigger real .zip bundle download
    await user.click(screen.getByTestId('topbar-export-btn'))
    const modal = await screen.findByTestId('export-history-modal')
    await user.click(within(modal).getByTestId('export-action-dropdown-btn'))
    await user.click(within(modal).getByTestId('topbar-export-bundle-zip'))

    await waitFor(() => {
      expect(capturedBlobs.length).toBeGreaterThanOrEqual(1)
    })

    const zipBlob = capturedBlobs[capturedBlobs.length - 1]
    const zipBytes = await readBlobBytes(zipBlob)
    // Verify ZIP local file header signature (PK\x03\x04)
    expect(Array.from(zipBytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04])

    const reader = new ZipReader(new Uint8ArrayReader(zipBytes), { useWebWorkers: false })
    const entries = await reader.getEntries()
    const entryNames = entries.map((e) => e.filename)
    expect(entryNames).toContain('manifest.json')
    expect(entryNames.some((n) => n.endsWith('.json') && n !== 'manifest.json')).toBe(true)
    expect(entryNames.some((n) => n.endsWith('.html'))).toBe(true)
    expect(entryNames.some((n) => n.endsWith('.csv'))).toBe(true)

    const manifestEntry = entries.find((e) => e.filename === 'manifest.json')
    if (manifestEntry && 'getData' in manifestEntry && typeof manifestEntry.getData === 'function') {
      const manifestRaw = await manifestEntry.getData(new Uint8ArrayWriter(), {
        useWebWorkers: false,
      })
      const manifest = JSON.parse(new TextDecoder().decode(manifestRaw))
      expect(manifest).toMatchObject({
        schemaVersion: 1,
        projectId: 'proj-commit-e2e',
        revision: 'v2.5.0',
      })
    }
    await reader.close()

    // 3. Desktop CAD exports (STEP / DXF 2000 / Drawing PDF)
    const runCadExport = async (optionTestId: string) => {
      await user.click(screen.getByTestId('topbar-export-btn'))
      const m = await screen.findByTestId('export-history-modal')
      await user.click(within(m).getByTestId('export-action-dropdown-btn'))
      await user.click(within(m).getByTestId(optionTestId))
    }

    await runCadExport('topbar-export-cad-step')
    await waitFor(() =>
      expect(exportAssemblyCad).toHaveBeenCalledWith(expect.objectContaining({ format: 'step' })),
    )

    await runCadExport('topbar-export-cad-dxf-2000')
    await waitFor(() => expect(exportDrawingDxf2000).toHaveBeenCalledTimes(1))

    await runCadExport('topbar-export-cad-drawing-pdf')
    await waitFor(() => expect(exportDrawingPdf).toHaveBeenCalledTimes(1))

    // 4. Historical revision forwarding in ReportExportMenu via ExportHistoryModal
    await user.click(screen.getByTestId('topbar-export-btn'))
    const histModal = await screen.findByTestId('export-history-modal')
    await user.click(within(histModal).getByTestId('export-version-strip-v2.4.0'))
    await user.click(within(histModal).getByTestId('export-action-dropdown-btn'))
    await user.click(within(histModal).getByTestId('topbar-export-report-html'))

    await waitFor(() => {
      expect(
        exportedReportCalls.some((c) => c.format === 'html' && c.revision === 'v2.4.0'),
      ).toBe(true)
    })
  })
})
