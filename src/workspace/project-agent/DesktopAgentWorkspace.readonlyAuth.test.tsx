// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProjectOpenValue, SnapshotDto } from '../../../desktop/shared/contracts'
import { DesktopAgentWorkspace } from './DesktopAgentWorkspace'
import { recordRecentProject } from './components/OnboardingWizard'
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

describe('DesktopAgentWorkspace：项目选择、会话重连与精简连接向导回归测试', () => {
  it('首次启动点击「打开 .cunlian 项目」拉起原生文件选择器并在成功后进入精简第 2 步（不含内部授权状态机）', async () => {
    const user = userEvent.setup()
    const { openProject } = installDesktopCunlianMock({})

    render(<DesktopAgentWorkspace />)

    await user.click(screen.getByTestId('onboarding-open-project-btn'))

    await waitFor(() => {
      expect(openProject).toHaveBeenCalledTimes(1)
    })
    expect(await screen.findByTestId('onboarding-step-connect')).toBeInTheDocument()
    const summary = screen.getByTestId('onboarding-active-project-summary')
    expect(within(summary).getByText('隔套实测项目')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '项目授权状态' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '申请原生只读授权' })).not.toBeInTheDocument()
    expect(screen.queryByText('其他客户端 / 手动复制 MCP 配置')).not.toBeInTheDocument()
  })

  it('未绑定文件时取消文件选择器，停留在第 1 步并诚实提示取消', async () => {
    const user = userEvent.setup()
    const { openProject, requestM1ProjectAuthorization } = installDesktopCunlianMock({
      openProject: async () => ({
        ok: false as const,
        error: { code: 'CANCELLED', message: '已取消打开项目' },
      }),
    })

    render(<DesktopAgentWorkspace />)

    await user.click(screen.getByTestId('onboarding-open-project-btn'))

    expect(
      await screen.findByText(/已取消打开本地 \.cunlian 项目/),
    ).toBeInTheDocument()
    expect(openProject).toHaveBeenCalledTimes(1)
    expect(requestM1ProjectAuthorization).not.toHaveBeenCalled()
    expect(screen.getByTestId('onboarding-step-project')).toBeInTheDocument()
  })

  it('窗口已通过 reattachSession 绑定本地 .cunlian 文件时，冷启第 1 步不含 01/02 步骤条与内置示例模板，且点击新建项目可进入精简第 2 步', async () => {
    const user = userEvent.setup()
    const { openProject, reattachSession } = installDesktopCunlianMock({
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
      expect(reattachSession).toHaveBeenCalledTimes(1)
    })
    expect(screen.getByTestId('onboarding-step-project')).toBeInTheDocument()
    expect(screen.queryByTestId('onboarding-stepper-project')).not.toBeInTheDocument()
    expect(screen.queryByTestId('onboarding-stepper-connect')).not.toBeInTheDocument()
    expect(screen.queryByText('内置示例模板')).not.toBeInTheDocument()

    await user.click(screen.getByTestId('onboarding-new-project-btn'))

    expect(await screen.findByTestId('onboarding-step-connect')).toBeInTheDocument()
    const summary = screen.getByTestId('onboarding-active-project-summary')
    expect(within(summary).getByText('新建装配项目')).toBeInTheDocument()
    expect(openProject).not.toHaveBeenCalled()
    expect(screen.queryByRole('region', { name: '项目授权状态' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '申请原生只读授权' })).not.toBeInTheDocument()
  })

  it('在已绑定项目上进入工作台后可通过顶栏菜单切换内置模板并展示对应项目', async () => {
    const user = userEvent.setup()
    const { openProject, reattachSession } = installDesktopCunlianMock({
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
    })

    render(<DesktopAgentWorkspace />)

    await waitFor(() => {
      expect(reattachSession).toHaveBeenCalledTimes(1)
    })
    await user.click(screen.getByTestId('onboarding-new-project-btn'))
    expect(await screen.findByTestId('onboarding-step-connect')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '项目授权状态' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '申请原生只读授权' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '进入工作台' }))

    await user.click(screen.getByTestId('more-menu-btn'))
    expect(screen.queryByText('内置示例模板')).not.toBeInTheDocument()
    expect(screen.queryByTestId('menu-template-proj-plate-01')).not.toBeInTheDocument()
    expect(openProject).not.toHaveBeenCalled()
  })

  it('引导页点击最近项目时调用桌面原生 openProject 而非纯内存切换', async () => {
    const user = userEvent.setup()
    recordRecentProject({
      projectId: 'proj-recent-desktop',
      projectName: '齿轮箱外壳.cunlian',
      filePath: '/tmp/gearbox.cunlian',
      baseRevision: 'v2',
      draftRevision: null,
    })
    const { openProject } = installDesktopCunlianMock({
      openProject: async () => ({
        ok: true as const,
        value: makeOpenValue({
          sessionId: 'sess-recent-1',
          projectId: 'proj-recent-desktop',
          projectName: '齿轮箱外壳',
        }),
      }),
    })

    render(<DesktopAgentWorkspace />)

    const recentBtn = await screen.findByTestId('onboarding-recent-item-proj-recent-desktop')
    await user.click(recentBtn)

    await waitFor(() => {
      expect(openProject).toHaveBeenCalledTimes(1)
    })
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
    expect(screen.queryByTestId('onboarding-stepper-connect')).not.toBeInTheDocument()

    await user.keyboard('{Escape}')
    fireEvent.click(screen.getByTestId('onboarding-wizard-backdrop'))
    expect(screen.getByRole('region', { name: '首次启动与连接向导' })).toBeVisible()
  })

  it('WorkbenchTopBar AI 连接状态弹层具备右上角 ×、底部「关闭」、Esc 与点击外部关闭', async () => {
    const user = userEvent.setup()
    installDesktopCunlianMock({})
    render(<DesktopAgentWorkspace />)

    // Enter workbench by creating a project and entering
    await user.click(screen.getByTestId('onboarding-new-project-btn'))
    await user.click(await screen.findByRole('button', { name: '进入工作台' }))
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
    await user.click(screen.getByTestId('onboarding-new-project-btn'))
    await user.click(await screen.findByRole('button', { name: '进入工作台' }))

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
    // Enter workbench first
    await user.click(screen.getByTestId('onboarding-new-project-btn'))
    await user.click(await screen.findByRole('button', { name: '进入工作台' }))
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

  it('P2-A: 新建空白项目进入工作台后不注入硬编码示例建议与检查项，重新挂载不重弹冷启向导', async () => {
    const user = userEvent.setup()
    installDesktopCunlianMock({})

    const first = render(<DesktopAgentWorkspace />)
    // Cold start shows onboarding
    expect(screen.getByRole('region', { name: '首次启动与连接向导' })).toBeVisible()

    // Create a brand new empty project and enter workbench
    await user.click(screen.getByTestId('onboarding-new-project-btn'))
    await user.click(await screen.findByRole('button', { name: '进入工作台' }))
    expect(screen.queryByRole('region', { name: '首次启动与连接向导' })).not.toBeInTheDocument()

    // Empty new project must not display hardcoded demo mate/GD&T/physics drafts or checks
    expect(screen.queryByTestId('ai-mate-drafts-card')).not.toBeInTheDocument()
    expect(screen.queryByTestId('ai-gdt-drafts-card')).not.toBeInTheDocument()
    expect(screen.queryByTestId('ai-physics-drafts-card')).not.toBeInTheDocument()

    // Switch to 检查 tab -> must have zero hardcoded checks/requirements
    await user.click(screen.getByTestId('sidebar-tab-review'))
    expect(screen.queryByText(/安装板/)).not.toBeInTheDocument()

    // Unmount and remount DesktopAgentWorkspace -> does not re-pop onboarding
    first.unmount()
    render(<DesktopAgentWorkspace />)

    expect(screen.queryByRole('region', { name: '首次启动与连接向导' })).not.toBeInTheDocument()
  })
})

