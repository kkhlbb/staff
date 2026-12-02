import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type SetStateAction,
} from 'react'
import { flushSync } from 'react-dom'
import type { WorkbenchSidebarSection } from '../assembly3dTypes'
import { focusRecoveryElement } from '../focusRecovery'
import type { M2DrawingFailureNotice, M2SidebarSection } from '../m2WorkbenchBridge'
import {
  persistWorkbenchTheme,
  readStoredWorkbenchTheme,
  syncWindowTitleBarTheme,
  type WorkbenchTheme,
} from '../workbenchTheme'
import type { OnboardingChoice, SidebarTab } from '../workbenchHelpers'

export type OnboardingStep = 'project' | 'connect'

export interface UseWorkbenchShellOptions {
  readonly initialShowOnboarding: boolean
  readonly initialOnboardingStep?: OnboardingStep
  readonly initialSidebarSection: WorkbenchSidebarSection
  readonly initialSidebarTab?: SidebarTab
}

export interface UseWorkbenchShellFocusRecoveryParams {
  readonly showDisconnectBanner: boolean
  readonly takeoverPending: boolean
  readonly drawingFailure: M2DrawingFailureNotice | null
  readonly drawingFailureGeneration: number
  readonly retryDrawingFailureSeq: number
  readonly retryDrawingPending: boolean
}

/**
 * Manages workbench UI shell chrome:
 * - Theme state, persistence, and window title bar synchronization
 * - Onboarding wizard visibility, choice, and skipped-connection flag
 * - Sidebar section/tab, popovers, and preview banner message
 * - Focusable landmark/button refs and keyboard region navigation (Escape / F6 / Alt+1..3)
 */
export function useWorkbenchShell({
  initialShowOnboarding,
  initialOnboardingStep = 'project',
  initialSidebarSection,
  initialSidebarTab = 'external',
}: UseWorkbenchShellOptions) {
  const [theme, setTheme] = useState<WorkbenchTheme>(() => readStoredWorkbenchTheme('dark'))

  useEffect(() => {
    syncWindowTitleBarTheme(theme)
  }, [theme])

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: WorkbenchTheme = prev === 'light' ? 'dark' : 'light'
      persistWorkbenchTheme(next)
      return next
    })
  }, [])

  const [showOnboarding, setShowOnboarding] = useState(initialShowOnboarding)
  const [onboardingStep, setOnboardingStep] = useState<OnboardingStep>(initialOnboardingStep)
  const [onboardingChoice, setOnboardingChoice] = useState<OnboardingChoice>('local-agent')
  const [skippedConnection, setSkippedConnection] = useState(false)
  const [activeSidebarSection, setActiveSidebarSection] =
    useState<WorkbenchSidebarSection>(initialSidebarSection)
  const sidebarSection: M2SidebarSection =
    activeSidebarSection === 'simulation' ? 'conversation' : activeSidebarSection
  const setSidebarSection: Dispatch<SetStateAction<M2SidebarSection>> = useCallback((next) => {
    setActiveSidebarSection((prev) => {
      const prevM2: M2SidebarSection = prev === 'simulation' ? 'conversation' : prev
      return typeof next === 'function' ? next(prevM2) : next
    })
  }, [])
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>(initialSidebarTab)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const [connectionPopoverOpen, setConnectionPopoverOpen] = useState(false)
  const [attachPopoverOpen, setAttachPopoverOpen] = useState(false)
  const [previewMessage, setPreviewMessage] = useState<string | null>(null)

  const objectListRegionRef = useRef<HTMLElement | null>(null)
  const canvasRegionRef = useRef<HTMLElement | null>(null)
  const sidebarRegionRef = useRef<HTMLElement | null>(null)
  const chatInputRef = useRef<HTMLTextAreaElement | null>(null)
  const reconnectButtonRef = useRef<HTMLButtonElement | null>(null)
  const retryDrawingButtonRef = useRef<HTMLButtonElement | null>(null)
  const testModelApiButtonRef = useRef<HTMLButtonElement | null>(null)
  const retryChatButtonRef = useRef<HTMLButtonElement | null>(null)

  const structureControlRef = useRef<{
    structureOpen: boolean
    setStructureOpen: (open: boolean) => void
  }>({
    structureOpen: false,
    setStructureOpen: () => {},
  })

  const bindStructureControl = useCallback(
    (structureOpen: boolean, setStructureOpen: (open: boolean) => void) => {
      structureControlRef.current = { structureOpen, setStructureOpen }
    },
    [],
  )

  const focusObjectListRegion = useCallback(() => {
    const { structureOpen, setStructureOpen } = structureControlRef.current
    if (!structureOpen) {
      flushSync(() => {
        setStructureOpen(true)
      })
    }
    objectListRegionRef.current?.focus()
  }, [])

  const handleWorkbenchKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.key === 'Escape') {
        if (moreMenuOpen) setMoreMenuOpen(false)
        if (connectionPopoverOpen) setConnectionPopoverOpen(false)
        if (attachPopoverOpen) setAttachPopoverOpen(false)
        return
      }
      if (event.key === 'F6') {
        event.preventDefault()
        const active = document.activeElement
        const regionSlots = [
          objectListRegionRef.current,
          canvasRegionRef.current,
          sidebarRegionRef.current,
        ]
        const currentIdx = regionSlots.findIndex(
          (region) => region !== null && (region === active || region.contains(active)),
        )
        const delta = event.shiftKey ? -1 : 1
        const nextIdx =
          currentIdx === -1
            ? event.shiftKey
              ? 2
              : 0
            : (currentIdx + delta + 3) % 3
        if (nextIdx === 0) {
          focusObjectListRegion()
        } else if (nextIdx === 1) {
          canvasRegionRef.current?.focus()
        } else {
          sidebarRegionRef.current?.focus()
        }
        return
      }
      if (event.altKey && event.key === '1') {
        event.preventDefault()
        focusObjectListRegion()
      } else if (event.altKey && event.key === '2') {
        event.preventDefault()
        canvasRegionRef.current?.focus()
      } else if (event.altKey && event.key === '3') {
        event.preventDefault()
        sidebarRegionRef.current?.focus()
      }
    },
    [moreMenuOpen, connectionPopoverOpen, attachPopoverOpen, focusObjectListRegion],
  )

  return {
    theme,
    handleToggleTheme,
    showOnboarding,
    setShowOnboarding,
    onboardingStep,
    setOnboardingStep,
    onboardingChoice,
    setOnboardingChoice,
    skippedConnection,
    setSkippedConnection,
    activeSidebarSection,
    setActiveSidebarSection,
    sidebarSection,
    setSidebarSection,
    sidebarTab,
    setSidebarTab,
    moreMenuOpen,
    setMoreMenuOpen,
    connectionPopoverOpen,
    setConnectionPopoverOpen,
    attachPopoverOpen,
    setAttachPopoverOpen,
    previewMessage,
    setPreviewMessage,
    objectListRegionRef,
    canvasRegionRef,
    sidebarRegionRef,
    chatInputRef,
    reconnectButtonRef,
    retryDrawingButtonRef,
    testModelApiButtonRef,
    retryChatButtonRef,
    bindStructureControl,
    handleWorkbenchKeyDown,
  }
}

/**
 * Restores keyboard focus onto recovery actions when a disconnect banner
 * or drawing generation failure newly appears.
 */
export function useShellFocusRecovery(
  params: UseWorkbenchShellFocusRecoveryParams,
  refs: {
    readonly reconnectButtonRef: React.RefObject<HTMLButtonElement | null>
    readonly retryDrawingButtonRef: React.RefObject<HTMLButtonElement | null>
  },
) {
  const {
    showDisconnectBanner,
    takeoverPending,
    drawingFailure,
    drawingFailureGeneration,
    retryDrawingFailureSeq,
    retryDrawingPending,
  } = params

  const prevShowDisconnectRef = useRef(false)
  useEffect(() => {
    if (showDisconnectBanner && !prevShowDisconnectRef.current && !takeoverPending) {
      focusRecoveryElement(refs.reconnectButtonRef.current)
    }
    prevShowDisconnectRef.current = showDisconnectBanner
  }, [showDisconnectBanner, takeoverPending, refs.reconnectButtonRef])

  const prevDrawingFailureKeyRef = useRef<string>('')
  useEffect(() => {
    if (!drawingFailure) {
      prevDrawingFailureKeyRef.current = ''
      return
    }
    if (retryDrawingPending) return
    const nextKey = `${drawingFailureGeneration}:${retryDrawingFailureSeq}:${drawingFailure.failedRevision}`
    if (prevDrawingFailureKeyRef.current !== nextKey) {
      prevDrawingFailureKeyRef.current = nextKey
      focusRecoveryElement(refs.retryDrawingButtonRef.current)
    }
  }, [
    drawingFailure,
    drawingFailureGeneration,
    retryDrawingFailureSeq,
    retryDrawingPending,
    refs.retryDrawingButtonRef,
  ])
}
