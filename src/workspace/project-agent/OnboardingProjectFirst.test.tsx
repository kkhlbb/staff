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
  it('opens on Step 1 (Project First) with primary project actions and built-in templates', () => {
    render(<ProjectAgentM1Workbench bridge={{}} initialShowOnboarding={true} />)

    expect(screen.getByTestId('onboarding-step-project')).toBeInTheDocument()
    expect(screen.queryByTestId('onboarding-step-connect')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '第 1 步：新建或打开项目' })).toBeInTheDocument()

    expect(screen.getByTestId('startup-topbar')).toBeInTheDocument()
    expect(screen.queryByTestId('workbench-topbar')).not.toBeInTheDocument()
    expect(screen.getByTestId('onboarding-new-project-btn')).toHaveTextContent('新建 .cunlian 项目')
    expect(screen.getByTestId('onboarding-open-project-btn')).toHaveTextContent('打开 .cunlian 项目')
    expect(screen.getByTestId('onboarding-import-step-btn')).toHaveTextContent('导入 STEP')
    expect(screen.queryByTestId('onboarding-continue-current-project-btn')).not.toBeInTheDocument()
    expect(screen.getByTestId('onboarding-stepper-connect')).toBeDisabled()
    expect(screen.getByRole('region', { name: '本地项目与示例' })).toBeInTheDocument()
  })

  it('selects a built-in template on Step 1 -> shows active project summary on Step 2 -> supports back to Step 1 and direct workbench entry', async () => {
    const user = userEvent.setup()
    render(<ProjectAgentM1Workbench bridge={{}} initialShowOnboarding={true} />)

    // Select a built-in template via compact single-click item
    await user.click(screen.getByRole('button', { name: '打开模板 隔套兼容示例' }))

    // Advances to Step 2 with updated active project summary
    expect(screen.getByTestId('onboarding-step-connect')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '第 2 步：连接本地 Agent 或模型 API（可选）' })).toBeInTheDocument()

    const summary = screen.getByTestId('onboarding-active-project-summary')
    expect(within(summary).getByText('隔套兼容示例')).toBeInTheDocument()
    expect(within(summary).getByText('项目已就绪')).toBeInTheDocument()

    // Step 2 displays Local Agent, Model API, 3D assembly toggle (without internal flag name), and enter-workbench CTA
    expect(screen.getByRole('button', { name: /连接本地 Agent/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /使用模型 API/ })).toBeInTheDocument()
    expect(screen.getByTestId('onboarding-feature-3d-toggle')).toBeInTheDocument()
    expect(screen.getByTestId('onboarding-feature-3d-section')).not.toHaveTextContent('FEATURE_3D_ASSEMBLY_M1')
    expect(screen.getByTestId('onboarding-skip-connect-btn')).toHaveTextContent('暂不连接，进入工作台')

    // Go back to Step 1 via "上一步：更换项目"
    await user.click(screen.getByTestId('onboarding-back-to-project-btn'))
    expect(screen.getByTestId('onboarding-step-project')).toBeInTheDocument()

    // Return to Step 2 and skip connection to enter workbench directly
    await user.click(screen.getByTestId('onboarding-stepper-connect'))
    expect(screen.getByTestId('onboarding-step-connect')).toBeInTheDocument()
    await user.click(screen.getByTestId('onboarding-skip-connect-btn'))

    expect(screen.queryByRole('region', { name: '首次启动与连接向导' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '隔套兼容示例' })).toBeInTheDocument()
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
