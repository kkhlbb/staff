// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ProjectAgentM1Workbench } from './ProjectAgentM1Workbench'
import {
  clearRecentProjects,
  recordRecentProject,
} from './components/OnboardingWizard'
import { clearWorkbenchSessionPrefs } from './workbenchTheme'

afterEach(() => {
  cleanup()
  clearWorkbenchSessionPrefs()
  clearRecentProjects()
})

describe('Project-First 2-Step Onboarding Flow', () => {
  it('opens on Step 1 (Project First) with 3 primary project actions and no stepper or built-in templates', () => {
    render(<ProjectAgentM1Workbench bridge={{}} initialShowOnboarding={true} />)

    expect(screen.getByTestId('onboarding-step-project')).toBeInTheDocument()
    expect(screen.queryByTestId('onboarding-step-connect')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '新建或打开项目' })).toBeInTheDocument()

    expect(screen.getByTestId('startup-topbar')).toBeInTheDocument()
    expect(screen.queryByTestId('workbench-topbar')).not.toBeInTheDocument()
    expect(screen.getByTestId('onboarding-new-project-btn')).toHaveTextContent('新建 .cunlian 项目')
    expect(screen.getByTestId('onboarding-open-project-btn')).toHaveTextContent('打开 .cunlian 项目')
    expect(screen.getByTestId('onboarding-import-step-btn')).toHaveTextContent('导入 STEP')
    expect(screen.queryByText(/先新建或打开 \.cunlian 项目/)).not.toBeInTheDocument()
    expect(screen.queryByText(/创建新的/)).not.toBeInTheDocument()
    expect(screen.queryByText(/从本机打开已有/)).not.toBeInTheDocument()
    expect(screen.queryByText(/\.step \/ \.stp \/ \.stl/)).not.toBeInTheDocument()
    expect(screen.queryByTestId('onboarding-continue-current-project-btn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('onboarding-stepper-project')).not.toBeInTheDocument()
    expect(screen.queryByTestId('onboarding-stepper-connect')).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '本地项目与示例' })).not.toBeInTheDocument()
    expect(screen.queryByText('内置示例模板')).not.toBeInTheDocument()
  })

  it('creates a project on Step 1 -> shows active project summary & local Agent CLI connection on Step 2 -> supports back to Step 1', async () => {
    const user = userEvent.setup()
    render(<ProjectAgentM1Workbench bridge={{}} initialShowOnboarding={true} />)

    // Create a new project on Step 1 -> advances to Step 2
    await user.click(screen.getByTestId('onboarding-new-project-btn'))

    // Advances to Step 2 with updated active project summary
    expect(await screen.findByTestId('onboarding-step-connect')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '连接本地 Agent' })).toBeInTheDocument()

    const summary = screen.getByTestId('onboarding-active-project-summary')
    expect(within(summary).getByText('项目已就绪')).toBeInTheDocument()
    expect(screen.getByTestId('onboarding-back-to-project-btn')).toHaveTextContent('← 更换项目')

    // Step 2 converges 100% onto Local Agent CLI (no Model API tab, 3D toggle, stepper, or skip button)
    expect(screen.getByTestId('onboarding-unified-agents')).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: '内置模型 API' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('onboarding-tab-model-api')).not.toBeInTheDocument()
    expect(screen.queryByText('其他客户端 / 手动复制 MCP 配置')).not.toBeInTheDocument()
    expect(screen.queryByText('第 2 步 · 确认连接与项目授权')).not.toBeInTheDocument()
    expect(screen.queryByText('申请原生只读授权')).not.toBeInTheDocument()
    expect(screen.queryByText('客户端连接状态')).not.toBeInTheDocument()
    expect(screen.queryByText('项目授权状态')).not.toBeInTheDocument()
    expect(screen.queryByTestId('onboarding-feature-3d-toggle')).not.toBeInTheDocument()
    expect(screen.queryByTestId('onboarding-skip-connect-btn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('onboarding-stepper-connect')).not.toBeInTheDocument()

    // Go back to Step 1 via "← 更换项目"
    await user.click(screen.getByTestId('onboarding-back-to-project-btn'))
    expect(screen.getByTestId('onboarding-step-project')).toBeInTheDocument()

    // Re-enter Step 2 and enter workbench
    await user.click(screen.getByTestId('onboarding-new-project-btn'))
    expect(await screen.findByTestId('onboarding-step-connect')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '进入工作台' }))

    expect(screen.queryByRole('region', { name: '首次启动与连接向导' })).not.toBeInTheDocument()
  })

  it('invokes desktop create/open/import callbacks with fromOnboarding and advances to Step 2 on success', async () => {
    const user = userEvent.setup()
    const onCreateDesktopProject = vi.fn(async () => ({
      ok: true as const,
      projectId: 'proj-created-01',
      message: '已新建本地 .cunlian 项目（proj-created-01）',
    }))
    const onOpenDesktopProject = vi.fn(async () => ({
      ok: false as const,
      cancelled: true as const,
    }))
    const onImportDesktopStep = vi.fn(async () => ({
      ok: true as const,
      fileName: 'gearbox.step',
      message: '已导入并提交模型「gearbox.step」。',
    }))

    render(
      <ProjectAgentM1Workbench
        bridge={{}}
        initialShowOnboarding={true}
        onCreateDesktopProject={onCreateDesktopProject}
        onOpenDesktopProject={onOpenDesktopProject}
        onImportDesktopStep={onImportDesktopStep}
      />,
    )

    // Cancelled open stays on Step 1 with honest feedback
    await user.click(screen.getByTestId('onboarding-open-project-btn'))
    await waitFor(() => {
      expect(onOpenDesktopProject).toHaveBeenCalledWith({ fromOnboarding: true })
    })
    expect(screen.getByTestId('onboarding-step-project')).toBeInTheDocument()
    expect(screen.getByText('已取消打开本地 .cunlian 项目。')).toBeInTheDocument()

    // Create project succeeds -> advances to Step 2
    await user.click(screen.getByTestId('onboarding-new-project-btn'))
    await waitFor(() => {
      expect(onCreateDesktopProject).toHaveBeenCalledWith(undefined, { fromOnboarding: true })
    })
    expect(await screen.findByTestId('onboarding-step-connect')).toBeInTheDocument()

    // Go back to Step 1 and import STEP -> advances to Step 2
    await user.click(screen.getByTestId('onboarding-back-to-project-btn'))
    await user.click(screen.getByTestId('onboarding-import-step-btn'))
    await waitFor(() => {
      expect(onImportDesktopStep).toHaveBeenCalledWith({ fromOnboarding: true })
    })
    expect(await screen.findByTestId('onboarding-step-connect')).toBeInTheDocument()
  })

  it('renders persisted recent projects on Step 1 and opens a recent project in one click', async () => {
    const user = userEvent.setup()
    recordRecentProject({
      projectId: 'proj-recent-plate',
      projectName: '安装板装配体.cunlian',
      filePath: '~/Documents/Cunlian/mounting-plate.cunlian',
      baseRevision: 'v2',
      draftRevision: 'draft-4',
    })

    render(<ProjectAgentM1Workbench bridge={{}} initialShowOnboarding={true} />)

    const recentSection = screen.getByTestId('onboarding-recent-projects')
    expect(within(recentSection).getByText('安装板装配体.cunlian')).toBeInTheDocument()
    expect(
      within(recentSection).getByText(/~\/Documents\/Cunlian\/mounting-plate\.cunlian/),
    ).toBeInTheDocument()

    // One-click open enters workbench directly with the selected recent project
    await user.click(screen.getByTestId('onboarding-recent-item-proj-recent-plate'))
    expect(screen.queryByRole('region', { name: '首次启动与连接向导' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '安装板装配体.cunlian' })).toBeInTheDocument()
  })
})
