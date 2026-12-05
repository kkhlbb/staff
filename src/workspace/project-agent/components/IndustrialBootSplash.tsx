import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'

export interface IndustrialBootSplashProps {
  readonly theme?: 'dark' | 'light'
  readonly durationMs?: number
  readonly forceShow?: boolean
  readonly onFinish?: () => void
}

type BootSplashPhase = 'playing' | 'exiting' | 'done'

const BOOT_SPLASH_SESSION_KEY = 'cunlian.bootSplash.shown'
const DEFAULT_DURATION_MS = 1150
const EXIT_TRANSITION_MS = 240

function detectShouldAutoSkip(): boolean {
  const globalProcess = (
    globalThis as { readonly process?: { readonly env?: Record<string, string | undefined> } }
  ).process
  if (import.meta.env.MODE === 'test' || Boolean(globalProcess?.env?.VITEST)) return true
  if (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  ) {
    return true
  }
  try {
    return (
      typeof window !== 'undefined' &&
      window.sessionStorage?.getItem(BOOT_SPLASH_SESSION_KEY) === '1'
    )
  } catch {
    return false
  }
}

function markSplashShownInSession(): void {
  try {
    window.sessionStorage?.setItem(BOOT_SPLASH_SESSION_KEY, '1')
  } catch {
    // Ignore restricted sessionStorage environments
  }
}

export function IndustrialBootSplash({
  theme = 'dark',
  durationMs = DEFAULT_DURATION_MS,
  forceShow = false,
  onFinish,
}: IndustrialBootSplashProps) {
  const [phase, setPhase] = useState<BootSplashPhase>(() =>
    forceShow || !detectShouldAutoSkip() ? 'playing' : 'done',
  )
  const finishedRef = useRef(phase === 'done')
  const onFinishRef = useRef(onFinish)

  useEffect(() => {
    onFinishRef.current = onFinish
  }, [onFinish])

  const finishImmediately = useCallback(() => {
    if (finishedRef.current) return
    finishedRef.current = true
    setPhase('done')
    onFinishRef.current?.()
  }, [])

  const isActive = phase !== 'done'

  useEffect(() => {
    if (!isActive) return
    if (!forceShow) markSplashShownInSession()

    const totalMs = Math.max(0, durationMs)
    const exitTimer = window.setTimeout(() => {
      setPhase((current) => (current === 'playing' ? 'exiting' : current))
    }, Math.max(0, totalMs - EXIT_TRANSITION_MS))
    const doneTimer = window.setTimeout(finishImmediately, totalMs)

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' ||
        event.key === 'Enter' ||
        event.key === ' ' ||
        event.key === 'Spacebar' ||
        event.code === 'Space'
      ) {
        event.preventDefault()
        finishImmediately()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.clearTimeout(exitTimer)
      window.clearTimeout(doneTimer)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isActive, durationMs, forceShow, finishImmediately])

  if (phase === 'done') return null

  const rootClassName =
    phase === 'exiting' ? 'pa-boot-splash pa-boot-splash--exiting' : 'pa-boot-splash'
  const splashVars = { '--pa-boot-duration': `${Math.max(0, durationMs)}ms` } as CSSProperties

  return (
    <div
      className={rootClassName}
      data-testid="industrial-boot-splash"
      data-theme={theme}
      data-phase={phase}
      style={splashVars}
      onClick={finishImmediately}
    >
      <div className="pa-boot-stage">
        <svg className="pa-boot-svg" width="220" height="168" viewBox="0 0 220 168" fill="none" aria-hidden="true" focusable="false">
          <path d="M14 24V14H24M196 14H206V24M14 144V154H24M196 154H206V144" stroke="var(--cad-ink, #ECEBE4)" strokeOpacity="0.26" strokeWidth="1" strokeLinecap="square" />
          <g stroke="var(--cad-ink, #ECEBE4)" strokeOpacity="0.16" strokeWidth="0.85">
            <line x1="110" y1="16" x2="110" y2="152" strokeDasharray="9 3 2 3" />
            <line x1="42.5" y1="123" x2="177.5" y2="45" strokeDasharray="7 3 1.5 3" />
            <line x1="42.5" y1="45" x2="177.5" y2="123" strokeDasharray="7 3 1.5 3" />
          </g>
          <g stroke="var(--cad-ink, #ECEBE4)" strokeOpacity="0.24" strokeWidth="0.9" strokeLinejoin="round">
            <path d="M60 55.1L110 84L160 55.1M110 84V141.7" />
            <polygon points="110,43 145.5,63.5 145.5,104.5 110,125 74.5,104.5 74.5,63.5" strokeDasharray="3 2.5" />
          </g>
          <polygon className="pa-boot-wireframe" points="110,26.3 160,55.1 160,112.9 110,141.7 60,112.9 60,55.1" stroke="var(--cad-ink, #ECEBE4)" strokeOpacity="0.82" strokeWidth="1.35" strokeLinejoin="round" />
          <path d="M110 41V47M110 121V127M67 84H73M147 84H153" stroke="var(--cad-ink, #ECEBE4)" strokeOpacity="0.4" strokeWidth="0.95" strokeLinecap="round" />
          <circle className="pa-boot-ring pa-boot-ring--outer" cx="110" cy="84" r="36" stroke="var(--cad-ink, #ECEBE4)" strokeOpacity="0.48" strokeWidth="1" strokeDasharray="5 3.5" />
          <circle className="pa-boot-ring pa-boot-ring--inner" cx="110" cy="84" r="20" stroke="var(--accent, #D97757)" strokeOpacity="0.9" strokeWidth="1.25" strokeDasharray="14 4 3 4" />
          <circle cx="110" cy="84" r="3.2" stroke="var(--accent, #D97757)" strokeWidth="1.2" fill="var(--bg-canvas, #141413)" />
          <line className="pa-boot-scanline" x1="46" y1="84" x2="174" y2="84" stroke="var(--accent, #D97757)" strokeWidth="1.35" strokeLinecap="round" />
        </svg>

        <div className="pa-boot-brand">
          <span className="pa-boot-title">寸链</span>
          <span className="pa-boot-sub">三维装配公差与工程审阅工作台</span>
        </div>

        <div className="pa-boot-progress">
          <div className="pa-boot-progress-bar" />
        </div>
      </div>
    </div>
  )
}
