import { useId } from 'react'

export interface OnboardingCadBackdropProps {
  readonly step?: 'project' | 'connect'
}

const SCALE_INDICES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const
const ORBITAL_NODE_ANGLES = [0, 60, 120, 180, 240, 300] as const

export function OnboardingCadBackdrop({ step = 'project' }: OnboardingCadBackdropProps = {}) {
  const gridPatternId = useId()
  const isConnectStep = step === 'connect'

  const rootClassName = isConnectStep
    ? 'pa-onboarding-cad-backdrop pa-onboarding-cad-backdrop--connect'
    : 'pa-onboarding-cad-backdrop'
  const secondaryRingClassName = isConnectStep
    ? 'pa-onboarding-cad-node-ring pa-onboarding-cad-node-ring--connect'
    : 'pa-onboarding-cad-node-ring'

  return (
    <div
      className={rootClassName}
      data-testid="onboarding-cad-backdrop"
      data-step={step}
      aria-hidden="true"
    >
      <svg
        className="pa-onboarding-cad-svg"
        viewBox="0 0 1440 760"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <pattern id={gridPatternId} width="48" height="48" patternUnits="userSpaceOnUse">
            <path d="M48 0V48H0" stroke="var(--cad-ink, currentColor)" strokeOpacity="0.042" strokeWidth="0.75" />
            <path d="M24 22V26M22 24H26" stroke="var(--cad-ink, currentColor)" strokeOpacity="0.055" strokeWidth="0.75" />
          </pattern>
        </defs>

        <rect x="0" y="0" width="1440" height="760" fill={`url(#${gridPatternId})`} />

        <path
          className="pa-onboarding-cad-crops"
          d="M24 44V20H48M1392 20H1416V44M24 716V740H48M1392 740H1416V716M720 16V28M720 732V744M18 380H30M1410 380H1422"
          stroke="var(--cad-ink, currentColor)"
          strokeOpacity="0.2"
          strokeWidth="1"
          strokeLinecap="square"
        />

        <g stroke="var(--cad-ink, currentColor)" strokeOpacity="0.14" strokeWidth="0.85">
          <line x1="36" y1="188" x2="36" y2="572" strokeOpacity="0.09" />
          {SCALE_INDICES.map((idx) => {
            const y = 188 + idx * 32
            const len = idx % 4 === 0 ? 13 : idx % 2 === 0 ? 8 : 4
            return <line key={idx} x1={36} y1={y} x2={36 + len} y2={y} />
          })}
        </g>

        <g stroke="var(--cad-ink, currentColor)" strokeOpacity="0.1" strokeWidth="0.85">
          <line x1="48" y1="380" x2="1392" y2="380" strokeDasharray="18 6 3 6" />
          <line x1="188" y1="84" x2="188" y2="676" strokeDasharray="12 5 2.5 5" />
          <line x1="56" y1="456" x2="372" y2="274" strokeDasharray="9 4 2 4" />
          <line x1="56" y1="304" x2="372" y2="486" strokeDasharray="9 4 2 4" />
        </g>

        <g className="pa-onboarding-cad-assembly">
          <circle cx="188" cy="380" r="152" stroke="var(--cad-ink, currentColor)" strokeOpacity="0.11" strokeWidth="0.9" strokeDasharray="10 6" />
          <circle cx="188" cy="380" r="110" stroke="var(--cad-ink, currentColor)" strokeOpacity="0.15" strokeWidth="0.9" strokeDasharray="3 4" />
          <polygon points="188,272 281.5,326 281.5,434 188,488 94.5,434 94.5,326" stroke="var(--cad-ink, currentColor)" strokeOpacity="0.2" strokeWidth="1.05" strokeLinejoin="round" />
          <path d="M94.5 326L188 380L281.5 326M188 380V488" stroke="var(--cad-ink, currentColor)" strokeOpacity="0.14" strokeWidth="0.85" />
          <circle cx="188" cy="380" r="56" stroke="var(--accent, #D97757)" strokeOpacity="0.22" strokeWidth="1" strokeDasharray="14 4 3 4" />
          <circle cx="188" cy="380" r="4.5" stroke="var(--accent, #D97757)" strokeOpacity="0.34" strokeWidth="1" />
          <path d="M94.5 256V318M281.5 256V318M94.5 264H281.5M91 267.5L98 260.5M278 267.5L285 260.5" stroke="var(--accent, #D97757)" strokeOpacity="0.2" strokeWidth="0.85" />
        </g>

        <g
          className={secondaryRingClassName}
          transform={isConnectStep ? 'translate(1224 366) rotate(15)' : 'translate(1252 380) rotate(0)'}
        >
          <path d="M-188 0H188M0 -188V188" stroke="var(--cad-ink, currentColor)" strokeOpacity="0.1" strokeWidth="0.85" strokeDasharray="8 4 2 4" />
          <circle cx="0" cy="0" r="160" stroke="var(--cad-ink, currentColor)" strokeOpacity={isConnectStep ? '0.2' : '0.12'} strokeWidth="0.95" strokeDasharray="12 5 2.5 5" />
          <circle cx="0" cy="0" r="116" stroke="var(--accent, #D97757)" strokeOpacity={isConnectStep ? '0.32' : '0.18'} strokeWidth="1.05" strokeDasharray="7 4" />
          <circle cx="0" cy="0" r="64" stroke="var(--cad-ink, currentColor)" strokeOpacity={isConnectStep ? '0.24' : '0.15'} strokeWidth="0.95" />
          {ORBITAL_NODE_ANGLES.map((deg) => {
            const rad = (deg * Math.PI) / 180
            const nx = Number((Math.cos(rad) * 116).toFixed(2))
            const ny = Number((Math.sin(rad) * 116).toFixed(2))
            const ix = Number((Math.cos(rad) * 64).toFixed(2))
            const iy = Number((Math.sin(rad) * 64).toFixed(2))
            return (
              <g key={deg}>
                <line x1={ix} y1={iy} x2={nx} y2={ny} stroke="var(--accent, #D97757)" strokeOpacity={isConnectStep ? '0.28' : '0.13'} strokeWidth="0.9" />
                <circle cx={nx} cy={ny} r="4.8" fill="var(--bg-app, #1B1A19)" stroke="var(--accent, #D97757)" strokeOpacity={isConnectStep ? '0.45' : '0.24'} strokeWidth="1.1" />
              </g>
            )
          })}
          <circle cx="0" cy="0" r="13" stroke="var(--accent, #D97757)" strokeOpacity={isConnectStep ? '0.38' : '0.22'} strokeWidth="1.1" />
          <circle cx="0" cy="0" r="3.2" fill="var(--accent, #D97757)" fillOpacity={isConnectStep ? '0.45' : '0.24'} />
        </g>
      </svg>
    </div>
  )
}
