// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ProjectAgentM1Workbench } from './ProjectAgentM1Workbench'
import { FEATURE_3D_ASSEMBLY_M1_STORAGE_KEY } from '../../transport/electronTransport'

afterEach(() => {
  cleanup()
  window.localStorage.removeItem(FEATURE_3D_ASSEMBLY_M1_STORAGE_KEY)
})

describe('FEATURE_3D_ASSEMBLY_M1 UI toggle & actionable banner', () => {
  it('renders "3D 功能未启用，点此开启" banner when disabled and enables + persists immediately on click', async () => {
    const user = userEvent.setup()
    let backendEnabled = false
    const getGdtCapability = vi.fn(async () => ({
      ok: true as const,
      value: { enabled: backendEnabled },
    }))
    const setFeature3dAssemblyM1 = vi.fn(async (enabled: boolean) => {
      backendEnabled = enabled
      return {
        ok: true as const,
        value: { FEATURE_3D_ASSEMBLY_M1: backendEnabled },
      }
    })

    render(
      <ProjectAgentM1Workbench
        bridge={{ getGdtCapability, setFeature3dAssemblyM1 }}
        initialShowOnboarding={false}
        initialViewMode="model"
        initialDraftRevision="draft-1"
      />,
    )

    const bannerBtn = screen.getByTestId('enable-feature-3d-banner-btn')
    expect(bannerBtn).toHaveTextContent('3D 功能未启用，点此开启')
    expect(screen.queryByTestId('sidebar-tab-simulation')).not.toBeInTheDocument()

    await user.click(bannerBtn)

    await waitFor(() => {
      expect(setFeature3dAssemblyM1).toHaveBeenCalledWith(true)
    })
    await waitFor(() => {
      expect(screen.queryByTestId('feature-3d-disabled-banner')).not.toBeInTheDocument()
    })
    expect(screen.getByTestId('sidebar-tab-simulation')).toBeInTheDocument()
    expect(window.localStorage.getItem(FEATURE_3D_ASSEMBLY_M1_STORAGE_KEY)).toBe('true')
  })

  it('omits 3D toggle from OnboardingWizard and persists enablement from WorkbenchStatusBanners across remount in web mode', async () => {
    const user = userEvent.setup()

    const onboardingRender = render(
      <ProjectAgentM1Workbench
        bridge={{}}
        initialShowOnboarding={true}
        initialOnboardingStep="connect"
        initialViewMode="model"
        initialDraftRevision="draft-1"
      />,
    )

    expect(screen.queryByTestId('onboarding-feature-3d-toggle')).not.toBeInTheDocument()
    onboardingRender.unmount()

    const firstRender = render(
      <ProjectAgentM1Workbench
        bridge={{}}
        initialShowOnboarding={false}
        initialViewMode="model"
        initialDraftRevision="draft-1"
      />,
    )

    const bannerBtn = screen.getByTestId('enable-feature-3d-banner-btn')
    await user.click(bannerBtn)

    await waitFor(() => {
      expect(screen.queryByTestId('feature-3d-disabled-banner')).not.toBeInTheDocument()
      expect(screen.getByTestId('sidebar-tab-simulation')).toBeInTheDocument()
    })
    expect(window.localStorage.getItem(FEATURE_3D_ASSEMBLY_M1_STORAGE_KEY)).toBe('true')

    firstRender.unmount()

    // Re-mount in pure web mode: localStorage persistence unlocks 3D without showing disabled banner
    render(
      <ProjectAgentM1Workbench
        bridge={{}}
        initialShowOnboarding={false}
        initialViewMode="model"
        initialDraftRevision="draft-1"
      />,
    )

    await waitFor(() => {
      expect(screen.queryByTestId('feature-3d-disabled-banner')).not.toBeInTheDocument()
      expect(screen.getByTestId('sidebar-tab-simulation')).toBeInTheDocument()
    })
  })
})
