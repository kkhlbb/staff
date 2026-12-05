// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IndustrialBootSplash } from './components/IndustrialBootSplash'
import { OnboardingCadBackdrop } from './components/OnboardingCadBackdrop'
import { clearRecentProjects } from './components/OnboardingWizard'
import { ProjectAgentM1Workbench } from './ProjectAgentM1Workbench'
import {
  clearWorkbenchSessionPrefs,
  WORKBENCH_SIDEBAR_WIDTH_STORAGE_KEY,
  WORKBENCH_THEME_STORAGE_KEY,
} from './workbenchTheme'

afterEach(() => {
  cleanup()
  if (vi.isFakeTimers()) {
    vi.clearAllTimers()
    vi.useRealTimers()
  }
  window.sessionStorage.clear()
  window.localStorage.removeItem(WORKBENCH_THEME_STORAGE_KEY)
  window.localStorage.removeItem(WORKBENCH_SIDEBAR_WIDTH_STORAGE_KEY)
  clearWorkbenchSessionPrefs()
  clearRecentProjects()
  vi.restoreAllMocks()
})

describe('IndustrialBootSplash', () => {
  it('auto-skips and renders null in Vitest test mode when forceShow is omitted', () => {
    const { container, rerender } = render(<IndustrialBootSplash />)

    expect(container.firstChild).toBeNull()
    expect(screen.queryByTestId('industrial-boot-splash')).not.toBeInTheDocument()

    rerender(<IndustrialBootSplash theme="light" durationMs={1200} />)
    expect(container.firstChild).toBeNull()
    expect(screen.queryByTestId('industrial-boot-splash')).not.toBeInTheDocument()
  })

  it('renders restrained Chinese CAD boot splash with data-theme when forceShow={true}', () => {
    const { rerender } = render(<IndustrialBootSplash forceShow={true} theme="dark" />)

    const splash = screen.getByTestId('industrial-boot-splash')
    expect(splash).toBeInTheDocument()
    expect(splash).toHaveAttribute('data-theme', 'dark')
    expect(splash).toHaveTextContent('寸链')
    expect(splash).toHaveTextContent('三维装配公差与工程审阅工作台')
    expect(splash).not.toHaveTextContent(/OCCT 3D KERNEL|PRECISION CAD/i)

    rerender(<IndustrialBootSplash forceShow={true} theme="light" />)
    expect(screen.getByTestId('industrial-boot-splash')).toHaveAttribute('data-theme', 'light')
  })

  it('immediately dismisses and invokes onFinish when clicked', () => {
    const onFinish = vi.fn()
    render(<IndustrialBootSplash forceShow={true} theme="dark" durationMs={2400} onFinish={onFinish} />)

    const splash = screen.getByTestId('industrial-boot-splash')
    fireEvent.click(splash)

    expect(onFinish).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('industrial-boot-splash')).not.toBeInTheDocument()
  })

  it('immediately dismisses and invokes onFinish when Escape is pressed', () => {
    const onFinish = vi.fn()
    render(<IndustrialBootSplash forceShow={true} theme="dark" durationMs={2400} onFinish={onFinish} />)

    const splash = screen.getByTestId('industrial-boot-splash')
    fireEvent.keyDown(splash, { key: 'Escape', code: 'Escape' })

    expect(onFinish).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('industrial-boot-splash')).not.toBeInTheDocument()
  })

  it('auto-dismisses after durationMs when advancing fake timers', () => {
    vi.useFakeTimers()
    const onFinish = vi.fn()

    render(<IndustrialBootSplash forceShow={true} theme="dark" durationMs={1200} onFinish={onFinish} />)

    expect(screen.getByTestId('industrial-boot-splash')).toBeInTheDocument()
    expect(onFinish).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(400)
    })
    expect(screen.getByTestId('industrial-boot-splash')).toBeInTheDocument()
    expect(onFinish).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(800)
    })
    expect(onFinish).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('industrial-boot-splash')).not.toBeInTheDocument()
  })
})

describe('OnboardingCadBackdrop', () => {
  it('renders aria-hidden CAD blueprint backdrop with zero SVG <text> elements across steps', () => {
    const { rerender } = render(<OnboardingCadBackdrop />)

    const initialBackdrop = screen.getByTestId('onboarding-cad-backdrop')
    expect(initialBackdrop).toHaveAttribute('aria-hidden', 'true')
    const initialSvg =
      initialBackdrop.tagName.toLowerCase() === 'svg'
        ? initialBackdrop
        : initialBackdrop.querySelector('svg')
    expect(initialSvg).not.toBeNull()
    expect(initialBackdrop.querySelectorAll('text, title, desc')).toHaveLength(0)

    rerender(<OnboardingCadBackdrop step="project" />)
    const projectBackdrop = screen.getByTestId('onboarding-cad-backdrop')
    expect(projectBackdrop).toHaveAttribute('aria-hidden', 'true')
    expect(projectBackdrop.querySelectorAll('text, title, desc')).toHaveLength(0)

    rerender(<OnboardingCadBackdrop step="connect" />)
    const connectBackdrop = screen.getByTestId('onboarding-cad-backdrop')
    expect(connectBackdrop).toHaveAttribute('aria-hidden', 'true')
    expect(connectBackdrop.querySelectorAll('text, title, desc')).toHaveLength(0)
  })
})

describe('ProjectAgentM1Workbench fluent UI view transitions', () => {
  it('transitions smoothly through Onboarding Step 1 -> Step 2 -> main workbench', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error')

    render(<ProjectAgentM1Workbench bridge={{}} initialShowOnboarding={true} />)

    expect(screen.getByTestId('onboarding-step-project')).toBeInTheDocument()
    expect(screen.getByTestId('startup-topbar')).toBeInTheDocument()
    expect(screen.queryByTestId('onboarding-step-connect')).not.toBeInTheDocument()
    expect(screen.queryByTestId('workbench-topbar')).not.toBeInTheDocument()

    // Step 1 -> Step 2
    fireEvent.click(screen.getByTestId('onboarding-new-project-btn'))

    expect(screen.getByTestId('onboarding-step-connect')).toBeInTheDocument()
    expect(screen.queryByTestId('onboarding-step-project')).not.toBeInTheDocument()
    const summary = screen.getByTestId('onboarding-active-project-summary')
    expect(within(summary).getByText('项目已就绪')).toBeInTheDocument()

    // Step 2 -> Workbench
    fireEvent.click(screen.getByRole('button', { name: '进入工作台' }))

    expect(screen.queryByTestId('onboarding-step-connect')).not.toBeInTheDocument()
    expect(screen.queryByTestId('startup-topbar')).not.toBeInTheDocument()
    expect(screen.getByTestId('workbench-topbar')).toBeInTheDocument()
    expect(screen.getByLabelText('中央画布')).toBeInTheDocument()
    expect(consoleErrorSpy).not.toHaveBeenCalled()
  })

  it('switches view modes and right sidebar tabs (检查 / 历史 / 对话) cleanly with zero errors', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error')

    render(<ProjectAgentM1Workbench bridge={{}} initialShowOnboarding={false} />)

    // 1. Center canvas view mode transitions (模型 <-> 工程图)
    const topbar = screen.getByTestId('workbench-topbar')
    const viewTabs = within(topbar).getByRole('tablist', { name: '中央画布视图切换' })
    const modelTab = within(viewTabs).getByRole('tab', { name: /^模型/ })
    const drawingTab = within(viewTabs).getByRole('tab', { name: /^工程图/ })
    const canvas = screen.getByLabelText('中央画布')

    expect(modelTab).toHaveAttribute('aria-selected', 'true')
    expect(drawingTab).toHaveAttribute('aria-selected', 'false')
    expect(canvas).toHaveAttribute('data-effective-view', 'model')
    expect(screen.getByLabelText('三维模型视图')).toBeInTheDocument()

    fireEvent.click(drawingTab)
    expect(drawingTab).toHaveAttribute('aria-selected', 'true')
    expect(modelTab).toHaveAttribute('aria-selected', 'false')
    expect(canvas).toHaveAttribute('data-effective-view', 'drawing')
    expect(screen.getByLabelText('二维图纸视图')).toBeInTheDocument()
    expect(screen.queryByLabelText('三维模型视图')).not.toBeInTheDocument()

    fireEvent.click(modelTab)
    expect(modelTab).toHaveAttribute('aria-selected', 'true')
    expect(drawingTab).toHaveAttribute('aria-selected', 'false')
    expect(canvas).toHaveAttribute('data-effective-view', 'model')
    expect(screen.getByLabelText('三维模型视图')).toBeInTheDocument()

    // 2. Right sidebar panel transitions (对话 -> 检查 -> 历史 -> 对话)
    const sidebar = screen.getByLabelText('主工作台侧栏')
    const sidebarTabs = within(sidebar).getByRole('tablist', { name: '侧栏功能切换' })
    const reviewTab = within(sidebarTabs).getByRole('tab', { name: /^检查/ })
    const historyTab = within(sidebarTabs).getByRole('tab', { name: '历史' })
    const chatTab = within(sidebarTabs).getByRole('tab', { name: '对话' })

    expect(chatTab).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('unified-chat-pane')).toBeInTheDocument()

    fireEvent.click(reviewTab)
    expect(reviewTab).toHaveAttribute('aria-selected', 'true')
    expect(chatTab).toHaveAttribute('aria-selected', 'false')
    expect(screen.queryByTestId('unified-chat-pane')).not.toBeInTheDocument()
    expect(screen.getByTestId('review-passed-drawer')).toBeInTheDocument()

    fireEvent.click(historyTab)
    expect(historyTab).toHaveAttribute('aria-selected', 'true')
    expect(reviewTab).toHaveAttribute('aria-selected', 'false')
    expect(screen.queryByTestId('review-passed-drawer')).not.toBeInTheDocument()
    expect(screen.getByLabelText('修订与事件历史面板')).toBeInTheDocument()

    fireEvent.click(chatTab)
    expect(chatTab).toHaveAttribute('aria-selected', 'true')
    expect(historyTab).toHaveAttribute('aria-selected', 'false')
    expect(screen.queryByLabelText('修订与事件历史面板')).not.toBeInTheDocument()
    expect(screen.getByTestId('unified-chat-pane')).toBeInTheDocument()

    expect(consoleErrorSpy).not.toHaveBeenCalled()
  })
})
