// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDefaultM1bAssemblyFixture } from './assembly3dMath'
import { ProjectAgentM1Workbench } from './ProjectAgentM1Workbench'
import { clearWorkbenchSessionPrefs, type WindowChromeInfo } from './workbenchTheme'
import { clearRecentProjects } from './components/OnboardingWizard'

type MockDesktopWindow = Omit<Window, 'cunlianDesktop'> & {
  cunlianDesktop?: {
    windowChrome?: WindowChromeInfo
    setTitleBarTheme?: (theme: 'dark' | 'light') => Promise<{ ok: true }>
  }
}

describe('Phase 3: Desktop Workbench De-Webification & Native CAD Application UX', () => {
  afterEach(() => {
    cleanup()
    clearWorkbenchSessionPrefs()
    clearRecentProjects()
    delete (window as MockDesktopWindow).cunlianDesktop
    vi.restoreAllMocks()
  })

  it('1. M3CompletionView opens as a native modal overlay without unmounting or collapsing live CAD canvas, truncates 64-char SHA-256 hashes with full title, and closes on Escape', async () => {
    const user = userEvent.setup()
    const rawShaBase = 'a1b2c3d4e5f60718293a4b5c6d7e8f90112233445566778899aabbccddeeff00'
    const rawModelFp = 'f0e1d2c3b4a5968778695a4b3c2d1e0fffee11223344556677889900aabbccdd'

    render(
      <ProjectAgentM1Workbench
        bridge={{}}
        initialShowOnboarding={false}
        initialBaseRevision={rawShaBase}
        initialDraftRevision="draft-4"
        initialPreviewSnapshot={{
          currentRevision: 'draft-4',
          model: {
            status: 'ready',
            revision: 'draft-4',
            revisionOrder: 4,
            isDraft: true,
            fingerprint: rawModelFp,
          },
          drawing: {
            status: 'ready',
            revision: 'draft-4',
            revisionOrder: 4,
            isDraft: true,
            fingerprint: rawModelFp,
          },
          checks: [
            {
              checkId: 'chk-1',
              requirementId: 'req-1',
              title: '右孔边距安全余量校验',
              required: true,
              status: 'pass',
              summary: '通过',
              linkedFeatureIds: [],
              linkedAnnotationIds: [],
              revisionFingerprint: rawModelFp,
            },
          ],
          checksInProgress: false,
        }}
      />,
    )

    const liveCanvas = screen.getByLabelText('中央画布')
    await user.click(screen.getByTestId('complete-and-save-btn'))

    // Live CAD workspace stays mounted behind the modal overlay
    expect(screen.getByTestId('completion-modal-backdrop')).toBeInTheDocument()
    expect(screen.getByLabelText('中央画布')).toBe(liveCanvas)

    const modal = screen.getByTestId('completion-view')
    expect(within(modal).queryByText(rawShaBase)).not.toBeInTheDocument()
    expect(within(modal).getByText(/a1b2c3d4…ff00/)).toBeInTheDocument()
    expect(within(modal).getAllByText(/f0e1d2c3…ccdd/).length).toBeGreaterThanOrEqual(1)

    // Escape closes completion modal while keeping live CAD canvas untouched
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('completion-view')).not.toBeInTheDocument()
    expect(screen.getByLabelText('中央画布')).toBe(liveCanvas)
  })

  it('2. AI 连接与模型配置 opens as a non-destructive modal preserving live 3D canvas, exposes collapsible OpenAI-compatible Model API disclosure, and renders macOS ⌘ vs Windows Ctrl+ shortcuts', async () => {
    const user = userEvent.setup()
    const testM1ModelApiConnection = vi.fn(async () => ({
      ok: true as const,
      value: {
        availableModels: ['deepseek-chat'],
        selectedModel: 'deepseek-chat',
        toolCallSupported: true,
        toolRoundTripPassed: true,
      },
    }))

    ;(window as MockDesktopWindow).cunlianDesktop = {
      windowChrome: {
        platform: 'darwin',
        hasCustomTitlebar: true,
        titlebarHeightPx: 36,
        rightInsetPx: 0,
        leftInsetPx: 72,
      },
    }

    render(
      <ProjectAgentM1Workbench
        bridge={{ testM1ModelApiConnection }}
        initialShowOnboarding={false}
        initialDraftRevision="draft-2"
      />,
    )

    const liveCanvas = screen.getByLabelText('中央画布')
    expect(screen.getByTestId('complete-and-save-btn')).toHaveAttribute(
      'title',
      '确认并保存修订 (⌘S)',
    )

    // macOS menu displays ⌘I / ⌘N / ⌘O / ⌘,
    await user.click(screen.getByTestId('more-menu-btn'))
    const menu = screen.getByTestId('project-dropdown-menu')
    expect(within(menu).getByTestId('menu-import-step')).toHaveTextContent('⌘I')
    expect(within(menu).getByTestId('menu-new-block')).toHaveTextContent('⌘N')
    expect(within(menu).getByTestId('menu-open-project')).toHaveTextContent('⌘O')
    expect(within(menu).getByTestId('menu-ai-config')).toHaveTextContent('⌘,')

    // Opening AI config keeps live 3D/2D workbench mounted underneath
    await user.click(within(menu).getByTestId('menu-ai-config'))
    const backdrop = screen.getByTestId('onboarding-wizard-backdrop')
    expect(backdrop).toHaveAttribute('data-modal', 'true')
    expect(backdrop).toHaveClass('pa-modal-backdrop')
    expect(screen.getByLabelText('中央画布')).toBe(liveCanvas)
    expect(screen.getByTestId('workbench-topbar')).toBeInTheDocument()

    // Collapsible OpenAI-compatible Model API direct disclosure
    const apiToggle = screen.getByTestId('onboarding-direct-api-toggle')
    expect(apiToggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('onboarding-direct-api-panel')).not.toBeInTheDocument()

    await user.click(apiToggle)
    expect(apiToggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('onboarding-direct-api-panel')).toBeInTheDocument()
    await user.type(screen.getByTestId('direct-api-key-input'), 'sk-test-12345')
    await user.click(screen.getByTestId('direct-api-test-btn'))
    expect(testM1ModelApiConnection).toHaveBeenCalledTimes(1)

    // Return button closes modal without remounting canvas
    await user.click(screen.getByTestId('onboarding-return-workbench-btn'))
    expect(screen.queryByTestId('onboarding-wizard-backdrop')).not.toBeInTheDocument()
    expect(screen.getByLabelText('中央画布')).toBe(liveCanvas)
  })

  it('3. CSS guards: pa-workbench-reveal ends at transform: none, .pa-migration-drawer is height-capped, and .pa-floating-compare has no browser textarea resize grip', () => {
    const motionCss = readFileSync(
      path.resolve(__dirname, 'motion/industrial-motion.css'),
      'utf8',
    )
    const reviewCss = readFileSync(path.resolve(__dirname, 'styles/review.css'), 'utf8')
    const modalsCss = readFileSync(path.resolve(__dirname, 'styles/modals.css'), 'utf8')

    expect(motionCss).toMatch(
      /@keyframes\s+pa-workbench-reveal\s*\{\s*from\s*\{[^}]*\}\s*to\s*\{[^}]*transform:\s*none;/s,
    )
    expect(reviewCss).toMatch(
      /\.pa-completion-shell\s*\{[^}]*position:\s*fixed;[^}]*z-index:\s*110;/s,
    )
    expect(reviewCss).toMatch(
      /\.pa-migration-drawer\s*\{[^}]*max-height:\s*min\(300px,\s*40vh\);[^}]*overflow-y:\s*auto;/s,
    )
    const floatingCompareBlock = modalsCss.match(/\.pa-floating-compare\s*\{([^}]*)\}/s)?.[1] ?? ''
    expect(floatingCompareBlock).toBeTruthy()
    expect(floatingCompareBlock).not.toMatch(/resize\s*:\s*both/i)
  })

  it('4. SimulationWhatIfPanel uses compact readout drawer in 对话 tab and full-height single-scroll inspector in 仿真 tab', async () => {
    const user = userEvent.setup()
    const fixtures = createDefaultM1bAssemblyFixture()

    render(
      <ProjectAgentM1Workbench
        bridge={{}}
        feature3dAssemblyM1={true}
        initialShowOnboarding={false}
        initialPartMeshes={fixtures.partMeshes}
        initialSimulationSpec={fixtures.simulationSpec}
      />,
    )

    // Conversation tab: compact readout bar (not fullHeightInspector)
    expect(screen.getByTestId('simulation-whatif-panel')).toHaveAttribute(
      'data-full-height',
      'false',
    )

    // Dedicated 仿真 tab: fullHeightInspector=true without nested 340px scrollbox class
    await user.click(screen.getByTestId('sidebar-tab-simulation'))
    expect(screen.getByTestId('simulation-whatif-panel')).toHaveAttribute(
      'data-full-height',
      'true',
    )
    expect(screen.getByTestId('simulation-readout-drawer')).toHaveClass('pa-readout-drawer-full')
  })
})
