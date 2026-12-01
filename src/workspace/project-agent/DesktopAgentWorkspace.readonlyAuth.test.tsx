// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProjectOpenValue, SnapshotDto } from '../../../desktop/shared/contracts'
import { DesktopAgentWorkspace } from './DesktopAgentWorkspace'
import { clearWorkbenchSessionPrefs } from './workbenchTheme'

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
    fingerprint:
      params.fingerprint === undefined ? 'a'.repeat(64) : params.fingerprint,
    snapshot: makeSnapshot(params.projectId, params.projectName),
    editSeq: 0,
    recovery: 'none',
    warnings: [],
  } as unknown as ProjectOpenValue
}

function installDesktopCunlianMock(overrides: {
  reattachSession?: () => Promise<unknown>
  openProject?: () => Promise<unknown>
  requestM1ProjectAuthorization?: (req: {
    projectId: string
    requestId: string
    requestGeneration: number
  }) => Promise<unknown>
}) {
  const reattachSession = vi.fn(
    overrides.reattachSession ?? (async () => ({ ok: true as const, value: { session: null } })),
  )
  const openProject = vi.fn(
    overrides.openProject ??
      (async () => ({
        ok: true as const,
        value: makeOpenValue({
          sessionId: 'sess-opened-1',
          projectId: 'project-a',
          projectName: '隔套实测项目',
        }),
      })),
  )
  const requestM1ProjectAuthorization = vi.fn(
    overrides.requestM1ProjectAuthorization ??
      (async (req: {
        projectId: string
        requestId: string
        requestGeneration: number
      }) => ({
        ok: true as const,
        value: {
          projectId: req.projectId,
          authorizationRef: `auth-ref-${req.projectId}`,
          requestGeneration: req.requestGeneration,
        },
      })),
  )
  const api = {
    reattachSession,
    openProject,
    onMenuAction: vi.fn(() => () => {}),
    onEditorFlush: vi.fn(() => () => {}),
    respondEditorFlush: vi.fn(),
    requestM1ProjectAuthorization,
  }
  Object.defineProperty(window, 'cunlian', {
    configurable: true,
    writable: true,
    value: api,
  })
  return { reattachSession, openProject, requestM1ProjectAuthorization }
}

afterEach(() => {
  restoreCunlian()
  clearWorkbenchSessionPrefs()
})

describe('DesktopAgentWorkspace：申请原生只读授权直接拉起回归测试', () => {
  it('首次启动未绑定 .cunlian 文件时，选择模板进入第 2 步后点击「申请原生只读授权」直接拉起文件选择器并在打开后自动触发原生只读授权', async () => {
    const user = userEvent.setup()
    const { openProject, requestM1ProjectAuthorization } = installDesktopCunlianMock({})

    render(<DesktopAgentWorkspace />)

    await user.click(screen.getByTestId('onboarding-template-item-proj-plate-01'))
    const authCard = screen.getByRole('region', { name: '项目授权状态' })
    await user.click(within(authCard).getByRole('button', { name: '申请原生只读授权' }))

    await waitFor(() => {
      expect(openProject).toHaveBeenCalledTimes(1)
    })
    await waitFor(() => {
      expect(requestM1ProjectAuthorization).toHaveBeenCalledTimes(1)
    })
    expect(requestM1ProjectAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'project-a' }),
    )
    expect(await screen.findByText(/已完成项目 project-a 的原生只读授权/)).toBeInTheDocument()
    expect(
      within(screen.getByRole('region', { name: '项目授权状态' })).getByText('已授权（只读）'),
    ).toBeInTheDocument()
  })

  it('未绑定文件时取消文件选择器，诚实提示取消且不误触发原生只读授权', async () => {
    const user = userEvent.setup()
    const { openProject, requestM1ProjectAuthorization } = installDesktopCunlianMock({
      openProject: async () => ({
        ok: false as const,
        error: { code: 'CANCELLED', message: '已取消打开项目' },
      }),
    })

    render(<DesktopAgentWorkspace />)

    await user.click(screen.getByTestId('onboarding-template-item-proj-plate-01'))
    const authCard = screen.getByRole('region', { name: '项目授权状态' })
    await user.click(within(authCard).getByRole('button', { name: '申请原生只读授权' }))

    expect(
      await screen.findByText(/已取消选择本地 \.cunlian 项目文件，未发起原生只读授权/),
    ).toBeInTheDocument()
    expect(openProject).toHaveBeenCalledTimes(1)
    expect(requestM1ProjectAuthorization).not.toHaveBeenCalled()
    expect(within(authCard).getByText('未授权')).toBeInTheDocument()
  })

  it('窗口已通过 reattachSession 绑定本地 .cunlian 文件时，点击步骤 02 进入连接页并直接拉起原生授权框而不重复弹文件选择', async () => {
    const user = userEvent.setup()
    const { openProject, requestM1ProjectAuthorization } = installDesktopCunlianMock({
      reattachSession: async () => ({
        ok: true as const,
        value: {
          ...makeOpenValue({
            sessionId: 'sess-reattached',
            projectId: 'project-reattached',
            projectName: '已绑定装配项目',
          }),
          savedSeq: 0,
        },
      }),
    })

    render(<DesktopAgentWorkspace />)

    await waitFor(() => {
      expect(screen.getByTestId('onboarding-stepper-connect')).toBeEnabled()
    })
    await user.click(screen.getByTestId('onboarding-stepper-connect'))
    const authCard = screen.getByRole('region', { name: '项目授权状态' })
    await user.click(within(authCard).getByRole('button', { name: '申请原生只读授权' }))

    await waitFor(() => {
      expect(requestM1ProjectAuthorization).toHaveBeenCalledTimes(1)
    })
    expect(openProject).not.toHaveBeenCalled()
    expect(requestM1ProjectAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'project-reattached' }),
    )
    expect(
      await screen.findByText(/已完成项目 project-reattached 的原生只读授权/),
    ).toBeInTheDocument()
  })

  it('在已绑定项目上切换到内置模板后，在连接向导中点击「申请原生只读授权」会先拉起文件选择并自动完成新项目授权', async () => {
    const user = userEvent.setup()
    const { openProject, requestM1ProjectAuthorization } = installDesktopCunlianMock({
      reattachSession: async () => ({
        ok: true as const,
        value: {
          ...makeOpenValue({
            sessionId: 'sess-initial',
            projectId: 'project-initial',
            projectName: '初始项目',
          }),
          savedSeq: 0,
        },
      }),
      openProject: async () => ({
        ok: true as const,
        value: makeOpenValue({
          sessionId: 'sess-reopened',
          projectId: 'project-reopened',
          projectName: '重新打开项目',
        }),
      }),
    })

    render(<DesktopAgentWorkspace />)

    await waitFor(() => {
      expect(screen.getByTestId('onboarding-stepper-connect')).toBeEnabled()
    })
    await user.click(screen.getByTestId('onboarding-template-item-proj-plate-01'))
    const authCard = screen.getByRole('region', { name: '项目授权状态' })
    await user.click(within(authCard).getByRole('button', { name: '申请原生只读授权' }))

    await waitFor(() => {
      expect(openProject).toHaveBeenCalledTimes(1)
    })
    await waitFor(() => {
      expect(requestM1ProjectAuthorization).toHaveBeenCalledTimes(1)
    })
    expect(requestM1ProjectAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'project-reopened' }),
    )
    expect(
      await screen.findByText(/已完成项目 project-reopened 的原生只读授权/),
    ).toBeInTheDocument()
  })
})

describe('启动向导与顶部连接弹层：关闭 / 退出按钮与 Esc / 外部点击退出', () => {
  it('冷启动未打开项目时禁止通过 ×、Esc 或遮罩跳过向导，且不渲染工作台顶栏', async () => {
    const user = userEvent.setup()
    installDesktopCunlianMock({})
    render(<DesktopAgentWorkspace />)

    expect(screen.getByTestId('startup-topbar')).toBeInTheDocument()
    expect(screen.queryByTestId('workbench-topbar')).not.toBeInTheDocument()
    expect(screen.queryByTestId('close-onboarding-wizard-btn')).not.toBeInTheDocument()
    expect(screen.getByTestId('onboarding-stepper-connect')).toBeDisabled()

    await user.keyboard('{Escape}')
    fireEvent.click(screen.getByTestId('onboarding-wizard-backdrop'))
    expect(screen.getByRole('region', { name: '首次启动与连接向导' })).toBeVisible()
  })

  it('WorkbenchTopBar AI 连接状态弹层具备右上角 ×、底部「关闭」、Esc 与点击外部关闭', async () => {
    const user = userEvent.setup()
    installDesktopCunlianMock({})
    render(<DesktopAgentWorkspace />)

    // Enter workbench by choosing a template and entering
    await user.click(screen.getByTestId('onboarding-template-item-proj-plate-01'))
    await user.click(screen.getByTestId('onboarding-skip-connect-btn'))
    expect(screen.queryByRole('region', { name: '首次启动与连接向导' })).not.toBeInTheDocument()

    // 1. Top-right × button
    await user.click(screen.getByTestId('connection-capsule-btn'))
    const dialog1 = screen.getByRole('dialog', { name: 'AI 连接状态' })
    const closeX = within(dialog1).getByRole('button', { name: '关闭 AI 连接状态' })
    expect(closeX).toBeVisible()
    await user.click(closeX)
    expect(screen.queryByRole('dialog', { name: 'AI 连接状态' })).not.toBeInTheDocument()

    // 2. Bottom「关闭」button
    await user.click(screen.getByTestId('connection-capsule-btn'))
    const dialog2 = screen.getByRole('dialog', { name: 'AI 连接状态' })
    const exitBtn = within(dialog2).getByRole('button', { name: '关闭' })
    expect(exitBtn).toBeVisible()
    await user.click(exitBtn)
    expect(screen.queryByRole('dialog', { name: 'AI 连接状态' })).not.toBeInTheDocument()

    // 3. Esc key
    await user.click(screen.getByTestId('connection-capsule-btn'))
    expect(screen.getByRole('dialog', { name: 'AI 连接状态' })).toBeVisible()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'AI 连接状态' })).not.toBeInTheDocument()

    // 4. Outside click
    await user.click(screen.getByTestId('connection-capsule-btn'))
    expect(screen.getByRole('dialog', { name: 'AI 连接状态' })).toBeVisible()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('dialog', { name: 'AI 连接状态' })).not.toBeInTheDocument()
  })

  it('从活动工作台重新打开的 OnboardingWizard 具备右上角 ×、底部「取消 / 退出」、Esc 与点击外层遮罩关闭', async () => {
    const user = userEvent.setup()
    installDesktopCunlianMock({})
    render(<DesktopAgentWorkspace />)

    // First enter workbench
    await user.click(screen.getByTestId('onboarding-template-item-proj-plate-01'))
    await user.click(screen.getByTestId('onboarding-skip-connect-btn'))

    const reopenWizard = async () => {
      await user.click(screen.getByTestId('connection-capsule-btn'))
      await user.click(screen.getByRole('button', { name: '切换 / 配置连接' }))
      expect(screen.getByRole('region', { name: '首次启动与连接向导' })).toBeVisible()
    }

    // 1. Top-right × button
    await reopenWizard()
    const closeX = screen.getByRole('button', { name: '收起向导' })
    expect(closeX).toBeVisible()
    await user.click(closeX)
    expect(screen.queryByRole('region', { name: '首次启动与连接向导' })).not.toBeInTheDocument()

    // 2. Bottom「取消 / 退出」button
    await reopenWizard()
    const exitBtn = screen.getByRole('button', { name: '取消 / 退出' })
    expect(exitBtn).toBeVisible()
    await user.click(exitBtn)
    expect(screen.queryByRole('region', { name: '首次启动与连接向导' })).not.toBeInTheDocument()

    // 3. Esc key
    await reopenWizard()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('region', { name: '首次启动与连接向导' })).not.toBeInTheDocument()

    // 4. Backdrop click
    await reopenWizard()
    fireEvent.click(screen.getByTestId('onboarding-wizard-backdrop'))
    expect(screen.queryByRole('region', { name: '首次启动与连接向导' })).not.toBeInTheDocument()
  })
})

describe('v1.1.1 实包验收回归：原生打开 .cunlian 与重新挂载保留模板状态', () => {
  it('P1: 项目菜单「打开 .cunlian 项目…」与 Ctrl+O 触发原生文件选择器，取消不弹向导，选中后加载项目', async () => {
    const user = userEvent.setup()
    let callCount = 0
    const { openProject } = installDesktopCunlianMock({
      openProject: async () => {
        callCount += 1
        if (callCount === 1) {
          return {
            ok: false as const,
            error: { code: 'CANCELLED', message: '已取消打开项目' },
          }
        }
        return {
          ok: true as const,
          value: makeOpenValue({
            sessionId: 'sess-opened-native',
            projectId: 'proj-native-01',
            projectName: '原生实测装配',
          }),
        }
      },
    })

    render(<DesktopAgentWorkspace />)
    // Enter workbench first via built-in template
    await user.click(screen.getByTestId('onboarding-template-item-proj-plate-01'))
    await user.click(screen.getByTestId('onboarding-skip-connect-btn'))
    expect(screen.queryByRole('region', { name: '首次启动与连接向导' })).not.toBeInTheDocument()

    // 1. Click menu-open-project -> cancelled -> stays on workbench without popping onboarding
    await user.click(screen.getByTestId('more-menu-btn'))
    await user.click(screen.getByTestId('menu-open-project'))
    await waitFor(() => {
      expect(openProject).toHaveBeenCalledTimes(1)
    })
    expect(screen.queryByRole('region', { name: '首次启动与连接向导' })).not.toBeInTheDocument()

    // 2. Press Ctrl+O -> selects valid .cunlian -> loads opened project without popping onboarding
    fireEvent.keyDown(window, { key: 'o', ctrlKey: true })
    await waitFor(() => {
      expect(openProject).toHaveBeenCalledTimes(2)
    })
    expect(await screen.findByRole('heading', { name: '原生实测装配' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '首次启动与连接向导' })).not.toBeInTheDocument()
  })

  it('P2-A: 切换内置模板后离开并重新挂载 M1，恢复模板上下文且不重弹冷启向导', async () => {
    const user = userEvent.setup()
    installDesktopCunlianMock({})

    const first = render(<DesktopAgentWorkspace />)
    // Cold start shows onboarding
    expect(screen.getByRole('region', { name: '首次启动与连接向导' })).toBeVisible()

    // Select 薄铝盖板 template from Step 1 and enter workbench
    await user.click(screen.getByTestId('onboarding-template-item-sample-cover-warpage-01'))
    await user.click(screen.getByTestId('onboarding-skip-connect-btn'))
    expect(screen.queryByRole('region', { name: '首次启动与连接向导' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /薄铝盖板/ })).toBeInTheDocument()

    // Unmount and remount DesktopAgentWorkspace
    first.unmount()
    render(<DesktopAgentWorkspace />)

    expect(screen.queryByRole('region', { name: '首次启动与连接向导' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /薄铝盖板/ })).toBeInTheDocument()
  })
})

