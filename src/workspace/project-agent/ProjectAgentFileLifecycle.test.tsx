// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  MenuActionPayload,
  ModelCommitValue,
  ModelPickValue,
  ProjectOpenValue,
  ProjectSaveValue,
  SnapshotDto,
} from '../../../desktop/shared/contracts'
import { createElectronTransport } from '../../transport/electronTransport'
import type {
  GdtStageResult,
  ImportMicMatrixResult,
  StagePhysicsResult,
} from '../../transport/types'
import { createDefaultM1bAssemblyFixture } from './assembly3dMath'
import type { MicMatrixPayloadV1 } from './assembly3dTypes'
import { DesktopAgentWorkspace } from './DesktopAgentWorkspace'
import { ProjectAgentM1Workbench } from './ProjectAgentM1Workbench'
import { clearWorkbenchSessionPrefs, persistWorkbenchSessionPrefs } from './workbenchTheme'

const originalCunlianDescriptor = Object.getOwnPropertyDescriptor(window, 'cunlian')

function restoreCunlian(): void {
  if (originalCunlianDescriptor) {
    Object.defineProperty(window, 'cunlian', originalCunlianDescriptor)
  } else {
    Reflect.deleteProperty(window, 'cunlian')
  }
}

function makeSnapshot(projectId: string, projectName: string): SnapshotDto {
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
    snapshot: makeSnapshot(params.projectId, params.projectName),
    editSeq: 0,
    recovery: 'none',
    warnings: [],
  } as unknown as ProjectOpenValue
}

const SAMPLE_MIC_PAYLOAD: MicMatrixPayloadV1 = {
  schemaVersion: 1,
  partId: 'part-bracket',
  units: 'mm',
  forceUnits: 'N',
  controlPointsMm: [
    [0, 0, 0],
    [80, 0, 0],
  ],
  measurePointsMm: [
    [40, 25, 4],
    [20, 15, 4],
  ],
  sensitivityMatrix: [
    [0.0005, 0.0004],
    [0.0003, 0.0002],
  ],
  sourceMeta: {
    solverName: 'CalculiX 2.21',
    meshNodes: 1200,
    generatedAtIso: '2026-11-26T00:00:00Z',
  },
}

afterEach(() => {
  restoreCunlian()
  clearWorkbenchSessionPrefs()
  vi.restoreAllMocks()
})

describe('Cut 2 — File Lifecycle, M2 Preview Snapshot & Honest GD&T/Physics Staging', () => {
  it('1. handles native menu actions new/save/saveAs and binds a built-in template to a .cunlian file', async () => {
    persistWorkbenchSessionPrefs({ skippedOnboarding: true })
    let menuListener: ((payload: MenuActionPayload) => void) | null = null

    const newProject = vi.fn(async (req: { name: string; template: 'empty' | 'chain-demo' }) => ({
      ok: true as const,
      value: makeOpenValue({
        sessionId: 'sess-new-1',
        projectId: 'proj-new-1',
        projectName: req.name,
        path: null,
        fingerprint: null,
      }),
    }))
    const saveProjectAs = vi.fn(async (): Promise<{ ok: true; value: ProjectSaveValue }> => ({
      ok: true,
      value: {
        path: '/tmp/proj-new-1.cunlian',
        fingerprint: 'b'.repeat(64),
        savedSeq: 0,
        warnings: [],
      },
    }))
    const saveProject = vi.fn(async (): Promise<{ ok: true; value: ProjectSaveValue }> => ({
      ok: true,
      value: {
        path: '/tmp/proj-new-1.cunlian',
        fingerprint: 'c'.repeat(64),
        savedSeq: 0,
        warnings: [],
      },
    }))

    Object.defineProperty(window, 'cunlian', {
      configurable: true,
      writable: true,
      value: {
        reattachSession: vi.fn(async () => ({ ok: true as const, value: { session: null } })),
        openProject: vi.fn(async () => ({
          ok: false as const,
          error: { code: 'CANCELLED', message: 'cancelled' },
        })),
        newProject,
        saveProject,
        saveProjectAs,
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

    render(<DesktopAgentWorkspace />)
    await waitFor(() => {
      expect(menuListener).not.toBeNull()
    })

    // Trigger native menu 'save' while on unbound built-in template -> creates project & saves as .cunlian
    menuListener!({ action: 'save' })
    await waitFor(() => {
      expect(newProject).toHaveBeenCalledTimes(1)
      expect(saveProjectAs).toHaveBeenCalledTimes(1)
    })

    // Now session is bound with path -> 'save' calls saveProject, 'saveAs' calls saveProjectAs
    menuListener!({ action: 'save' })
    await waitFor(() => {
      expect(saveProject).toHaveBeenCalledTimes(1)
    })

    menuListener!({ action: 'saveAs' })
    await waitFor(() => {
      expect(saveProjectAs).toHaveBeenCalledTimes(2)
    })

    menuListener!({ action: 'new' })
    await waitFor(() => {
      expect(newProject).toHaveBeenCalledTimes(2)
    })
  })

  it('2. Ctrl+I invokes real pickModel + commitModel and Ctrl+N invokes real newProject in Electron', async () => {
    persistWorkbenchSessionPrefs({ skippedOnboarding: true })

    const newProject = vi.fn(async (req: { name: string; template: 'empty' | 'chain-demo' }) => ({
      ok: true as const,
      value: makeOpenValue({
        sessionId: 'sess-ctrl-n',
        projectId: 'proj-ctrl-n',
        projectName: req.name,
        path: null,
        fingerprint: null,
      }),
    }))
    const pickModel = vi.fn(async (): Promise<{ ok: true; value: ModelPickValue }> => ({
      ok: true,
      value: {
        candidateToken: 'cand-step-1',
        fileName: 'housing-assembly.step',
        byteSize: 4096,
        sha256: 'd'.repeat(64),
      },
    }))
    const commitModel = vi.fn(async (): Promise<{ ok: true; value: ModelCommitValue }> => ({
      ok: true,
      value: {
        acceptedSeq: 1,
        modelRevisionId: 'mrev-1',
        snapshot: makeSnapshot('proj-reattached', '实测装配项目'),
        recovery: 'written',
      },
    }))

    Object.defineProperty(window, 'cunlian', {
      configurable: true,
      writable: true,
      value: {
        reattachSession: vi.fn(async () => ({
          ok: true as const,
          value: {
            ...makeOpenValue({
              sessionId: 'sess-reattached',
              projectId: 'proj-reattached',
              projectName: '实测装配项目',
            }),
            savedSeq: 0,
          },
        })),
        openProject: vi.fn(async () => ({
          ok: false as const,
          error: { code: 'CANCELLED', message: 'cancelled' },
        })),
        newProject,
        pickModel,
        commitModel,
        onMenuAction: vi.fn(() => () => {}),
        onEditorFlush: vi.fn(() => () => {}),
        respondEditorFlush: vi.fn(),
      },
    })

    render(<DesktopAgentWorkspace />)
    await screen.findByText('实测装配项目')

    // Ctrl+I triggers real pickModel + commitModel
    fireEvent.keyDown(window, { key: 'i', ctrlKey: true })
    await waitFor(() => {
      expect(pickModel).toHaveBeenCalledTimes(1)
      expect(commitModel).toHaveBeenCalledTimes(1)
    })
    expect(await screen.findByText(/housing-assembly\.step/)).toBeInTheDocument()

    // Ctrl+N triggers real newProject
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true })
    await waitFor(() => {
      expect(newProject).toHaveBeenCalledTimes(1)
    })
  })

  it('3. fetches M2 preview snapshot via getM2PreviewSnapshot when a real .cunlian project is opened', async () => {
    persistWorkbenchSessionPrefs({ skippedOnboarding: true })

    const getM2PreviewSnapshot = vi.fn(async () => ({
      ok: true as const,
      value: {
        projectId: 'proj-snap-1',
        currentRevision: 'draft-4',
        currentRevisionOrder: 4,
        model: {
          status: 'ready' as const,
          revision: 'draft-4',
          revisionOrder: 4,
          isDraft: true,
          fingerprint: 'fp-model-4',
          summary: '已加载实测模型',
        },
        drawing: {
          status: 'ready' as const,
          revision: 'draft-4',
          revisionOrder: 4,
          isDraft: true,
          fingerprint: 'fp-drawing-4',
          summary: '已加载工程图',
        },
        drawingFailure: null,
        checksInProgress: false,
        features: [
          {
            objectId: 'feat-snap-1',
            breadcrumb: '实测壳体 › 安装基准面',
            featureRef: 'housing/datum-a',
            partName: '实测壳体',
            role: '安装基准面',
            kind: 'face' as const,
            linkedAnnotationIds: [],
          },
        ],
        annotations: [],
        requirements: [],
        checks: [],
        history: [],
      },
    }))

    Object.defineProperty(window, 'cunlian', {
      configurable: true,
      writable: true,
      value: {
        reattachSession: vi.fn(async () => ({
          ok: true as const,
          value: {
            ...makeOpenValue({
              sessionId: 'sess-snap-1',
              projectId: 'proj-snap-1',
              projectName: '快照测试项目',
            }),
            savedSeq: 0,
          },
        })),
        openProject: vi.fn(async () => ({
          ok: false as const,
          error: { code: 'CANCELLED', message: 'cancelled' },
        })),
        getM2PreviewSnapshot,
        onMenuAction: vi.fn(() => () => {}),
        onEditorFlush: vi.fn(() => () => {}),
        respondEditorFlush: vi.fn(),
      },
    })

    render(<DesktopAgentWorkspace />)
    await waitFor(() => {
      expect(getM2PreviewSnapshot).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'proj-snap-1' }),
      )
    })
    // Draft revision from fetched snapshot syncs into workbench header
    expect(await screen.findByText(/草稿 4/)).toBeInTheDocument()
  })

  it('4. surfaces actionable AUTH_REQUIRED / WRITER_REVOKED errors and syncs draftRevision in GD&T and Physics hooks', async () => {
    const user = userEvent.setup()
    const baseTransport = createElectronTransport({ bridge: {}, feature3dAssemblyM1: true })

    // Part A: AUTH_REQUIRED must NOT be swallowed as silent local success
    const stageDatumAuthFail = vi.fn(async () => ({
      ok: false as const,
      error: { code: 'AUTH_REQUIRED', message: 'needs readonly auth' },
    }))
    const stagePhysicsWriterFail = vi.fn(async () => ({
      ok: false as const,
      error: { code: 'WRITER_REVOKED', message: 'writer lease expired' },
    }))
    const importMicAuthFail = vi.fn(async () => ({
      ok: false as const,
      error: { code: 'AUTH_REQUIRED', message: 'needs readonly auth' },
    }))

    const { unmount } = render(
      <ProjectAgentM1Workbench
        transport={{
          ...baseTransport,
          stageDatum: stageDatumAuthFail,
          stagePhysics: stagePhysicsWriterFail,
          importMicMatrix: importMicAuthFail,
        }}
        feature3dAssemblyM1={true}
        initialPartMeshes={createDefaultM1bAssemblyFixture().partMeshes}
        initialShowOnboarding={false}
        initialViewMode="model"
        initialDraftRevision="draft-1"
      />,
    )

    // Assign datum -> triggers stageDatum -> surfaces AUTH_REQUIRED warning
    const svgA = screen.getByTestId('m2-three-fallback-svg')
    const baseTopFaceA = svgA.querySelector('[data-range-object-id="feat-base-top-face"]') as Element
    fireEvent.click(baseTopFaceA)
    await user.click(screen.getByTestId('ctx-action-set-datum'))
    await user.click(screen.getByTestId('assign-datum-C'))
    await waitFor(() => {
      expect(stageDatumAuthFail).toHaveBeenCalledTimes(1)
    })
    expect(await screen.findByText(/基准仅作本地预览：请先保存项目后再修改/)).toBeInTheDocument()

    // Save part physics -> triggers stagePhysics -> surfaces human-readable writer lease warning
    const bracketFaceA = svgA.querySelector('[data-range-object-id="feat-bracket-bottom-face"]') as Element
    fireEvent.click(bracketFaceA)
    await user.click(screen.getByTestId('ctx-action-configure-physics'))
    await user.click(screen.getByTestId('physics-config-save-btn'))
    await waitFor(() => {
      expect(stagePhysicsWriterFail).toHaveBeenCalledTimes(1)
    })
    expect(await screen.findByText(/柔性配置仅作本地预览：项目正被其他客户端编辑/)).toBeInTheDocument()

    // Import MIC matrix -> triggers importMicMatrix -> surfaces human-readable auth warning
    await user.click(screen.getByTestId('ctx-action-configure-physics'))
    await user.click(screen.getByTestId('physics-mic-import-toggle'))
    fireEvent.change(screen.getByTestId('mic-json-textarea'), {
      target: { value: JSON.stringify(SAMPLE_MIC_PAYLOAD) },
    })
    await user.click(screen.getByTestId('mic-import-confirm-btn'))
    await waitFor(() => {
      expect(importMicAuthFail).toHaveBeenCalledTimes(1)
    })
    expect(await screen.findByText(/MIC 矩阵未保存：请先保存项目后再修改/)).toBeInTheDocument()

    unmount()

    // Part B: Successful staging propagates new draftRevision to workbench header
    const stageDatumOk = vi.fn(
      async (req): Promise<{ ok: true; value: GdtStageResult }> => ({
        ok: true,
        value: {
          projectId: req.projectId,
          draftRevision: 'draft-12',
          warnings: [],
        },
      }),
    )
    const stagePhysicsOk = vi.fn(
      async (req): Promise<{ ok: true; value: StagePhysicsResult }> => ({
        ok: true,
        value: {
          projectId: req.projectId,
          draftRevision: 'draft-15',
          physics: { ...req.physics },
        },
      }),
    )
    const importMicOk = vi.fn(
      async (req): Promise<{ ok: true; value: ImportMicMatrixResult }> => ({
        ok: true,
        value: {
          projectId: req.projectId,
          draftRevision: 'draft-16',
          attachment: {
            kind: 'mic-matrix',
            revisionId: 'mic-att-16',
            blobKey: 'blobs/mic-16',
            path: 'attachments/mic-16.bin',
            sha256: 'e'.repeat(64),
            byteSize: 256,
          },
        },
      }),
    )

    render(
      <ProjectAgentM1Workbench
        transport={{
          ...baseTransport,
          stageDatum: stageDatumOk,
          stagePhysics: stagePhysicsOk,
          importMicMatrix: importMicOk,
        }}
        feature3dAssemblyM1={true}
        initialPartMeshes={createDefaultM1bAssemblyFixture().partMeshes}
        initialShowOnboarding={false}
        initialViewMode="model"
        initialDraftRevision="draft-1"
      />,
    )

    const banner = screen.getByRole('banner')
    const svgB = screen.getByTestId('m2-three-fallback-svg')
    const baseTopFaceB = svgB.querySelector('[data-range-object-id="feat-base-top-face"]') as Element
    fireEvent.click(baseTopFaceB)
    await user.click(screen.getByTestId('ctx-action-set-datum'))
    await user.click(screen.getByTestId('assign-datum-C'))
    await waitFor(() => {
      expect(within(banner).getByText(/草稿 draft-12|草稿 12/)).toBeInTheDocument()
    })

    const bracketFaceB = svgB.querySelector('[data-range-object-id="feat-bracket-bottom-face"]') as Element
    fireEvent.click(bracketFaceB)
    await user.click(screen.getByTestId('ctx-action-configure-physics'))
    await user.click(screen.getByTestId('physics-config-save-btn'))
    await waitFor(() => {
      expect(within(banner).getByText(/草稿 draft-15|草稿 15/)).toBeInTheDocument()
    })
  })
})
