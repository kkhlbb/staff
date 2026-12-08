export type WorkbenchTheme = 'light' | 'dark'

export const WORKBENCH_THEME_STORAGE_KEY = 'cunlian.workbench.theme'
export const WORKBENCH_SIDEBAR_WIDTH_STORAGE_KEY = 'cunlian.workbench.sidebarWidth'
export const WORKBENCH_SESSION_PREFS_STORAGE_KEY = 'cunlian.workbench.sessionPrefs.v1'
export const SIDEBAR_WIDTH_MIN = 300
export const SIDEBAR_WIDTH_MAX = 560
export const SIDEBAR_WIDTH_DEFAULT = 388

export interface WorkbenchSessionPrefs {
  readonly skippedOnboarding?: boolean
  readonly templateId?: string
}

export function readWorkbenchSessionPrefs(): WorkbenchSessionPrefs | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return null
    }
    const raw = window.sessionStorage.getItem(WORKBENCH_SESSION_PREFS_STORAGE_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const record = parsed as Record<string, unknown>
    return {
      skippedOnboarding: record.skippedOnboarding === true ? true : undefined,
      templateId: typeof record.templateId === 'string' && record.templateId.length > 0 ? record.templateId : undefined,
    }
  } catch {
    return null
  }
}

export function persistWorkbenchSessionPrefs(patch: Partial<WorkbenchSessionPrefs>): boolean {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return false
    }
    const current = readWorkbenchSessionPrefs() ?? {}
    const next: WorkbenchSessionPrefs = {
      ...current,
      ...patch,
    }
    window.sessionStorage.setItem(WORKBENCH_SESSION_PREFS_STORAGE_KEY, JSON.stringify(next))
    return true
  } catch {
    return false
  }
}

export function clearWorkbenchSessionPrefs(): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(WORKBENCH_SESSION_PREFS_STORAGE_KEY)
    }
  } catch {
    // Ignore restricted storage environments
  }
}

export interface WindowChromeInfo {
  readonly platform: 'win32' | 'darwin' | 'linux'
  readonly hasCustomTitlebar: boolean
  readonly titlebarHeightPx: 36
  readonly rightInsetPx: number
  readonly leftInsetPx: number
}

export type DesktopShellHostKind = 'electron' | 'tauri' | 'web'

export interface DesktopShellChromeBridge {
  readonly host: DesktopShellHostKind
  readonly windowChrome: WindowChromeInfo | null
  readonly setTitleBarTheme?: (theme: WorkbenchTheme) => Promise<{ readonly ok: true }> | void
}

interface CunlianDesktopChromeBridge {
  readonly windowChrome?: WindowChromeInfo
  readonly setTitleBarTheme?: (theme: WorkbenchTheme) => Promise<{ readonly ok: true }> | void
}

interface TauriInternalsBridge {
  readonly windowChrome?: WindowChromeInfo
  readonly metadata?: {
    readonly currentWindow?: { readonly label?: string }
  }
  readonly invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>
}

function inferPlatformFromNavigator(): WindowChromeInfo['platform'] {
  if (typeof navigator === 'undefined') return 'linux'
  const ua = `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase()
  if (ua.includes('mac') || ua.includes('darwin')) return 'darwin'
  if (ua.includes('win')) return 'win32'
  return 'linux'
}

function buildTauriDefaultWindowChrome(platform: WindowChromeInfo['platform']): WindowChromeInfo {
  if (platform === 'darwin') {
    return {
      platform: 'darwin',
      hasCustomTitlebar: true,
      titlebarHeightPx: 36,
      leftInsetPx: 72,
      rightInsetPx: 0,
    }
  }
  if (platform === 'win32') {
    return {
      platform: 'win32',
      hasCustomTitlebar: true,
      titlebarHeightPx: 36,
      leftInsetPx: 0,
      rightInsetPx: 138,
    }
  }
  return {
    platform: 'linux',
    hasCustomTitlebar: false,
    titlebarHeightPx: 36,
    leftInsetPx: 0,
    rightInsetPx: 0,
  }
}

/**
 * Host-agnostic desktop shell chrome resolver:
 * 1. Electron preload bridge (`window.cunlianDesktop`) today
 * 2. Tauri v2 host (`window.__TAURI_INTERNALS__`) fallback tomorrow
 * 3. Web / jsdom fallback (`host: 'web'`, `windowChrome: null`)
 */
export function resolveDesktopShellChrome(): DesktopShellChromeBridge {
  if (typeof window === 'undefined') {
    return { host: 'web', windowChrome: null }
  }
  const win = window as Window & {
    readonly cunlianDesktop?: CunlianDesktopChromeBridge
    readonly __TAURI_INTERNALS__?: TauriInternalsBridge
  }
  if (win.cunlianDesktop && typeof win.cunlianDesktop === 'object') {
    const chrome =
      win.cunlianDesktop.windowChrome && typeof win.cunlianDesktop.windowChrome === 'object'
        ? win.cunlianDesktop.windowChrome
        : null
    return {
      host: 'electron',
      windowChrome: chrome,
      setTitleBarTheme: win.cunlianDesktop.setTitleBarTheme,
    }
  }
  if (win.__TAURI_INTERNALS__ && typeof win.__TAURI_INTERNALS__ === 'object') {
    const tauri = win.__TAURI_INTERNALS__
    const chrome =
      tauri.windowChrome && typeof tauri.windowChrome === 'object'
        ? tauri.windowChrome
        : buildTauriDefaultWindowChrome(inferPlatformFromNavigator())
    const setTitleBarTheme =
      typeof tauri.invoke === 'function'
        ? (theme: WorkbenchTheme) =>
            tauri
              .invoke!('plugin:window|set_theme', {
                label: tauri.metadata?.currentWindow?.label ?? 'main',
                theme,
              })
              .then(() => ({ ok: true as const }))
        : undefined
    return {
      host: 'tauri',
      windowChrome: chrome,
      setTitleBarTheme,
    }
  }
  return { host: 'web', windowChrome: null }
}

export function readWindowChromeInfo(): WindowChromeInfo | null {
  try {
    return resolveDesktopShellChrome().windowChrome
  } catch {
    return null
  }
}

export function syncWindowTitleBarTheme(theme: WorkbenchTheme): void {
  try {
    const res = resolveDesktopShellChrome().setTitleBarTheme?.(theme)
    if (res && typeof (res as Promise<unknown>).catch === 'function') {
      void (res as Promise<unknown>).catch(() => undefined)
    }
  } catch {
    // Non-desktop or restricted host environment: no-op
  }
}

export function readStoredWorkbenchTheme(fallback: WorkbenchTheme = 'dark'): WorkbenchTheme {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return fallback
    }
    const stored = window.localStorage.getItem(WORKBENCH_THEME_STORAGE_KEY)
    if (stored === 'light' || stored === 'dark') {
      return stored
    }
    return fallback
  } catch {
    return fallback
  }
}

export function persistWorkbenchTheme(theme: WorkbenchTheme): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return false
    }
    window.localStorage.setItem(WORKBENCH_THEME_STORAGE_KEY, theme)
    return true
  } catch {
    return false
  }
}

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_WIDTH_DEFAULT
  return Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, Math.round(width)))
}

export function readStoredSidebarWidth(fallback: number = SIDEBAR_WIDTH_DEFAULT): number {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return clampSidebarWidth(fallback)
    }
    const raw = window.localStorage.getItem(WORKBENCH_SIDEBAR_WIDTH_STORAGE_KEY)
    if (raw === null) return clampSidebarWidth(fallback)
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? clampSidebarWidth(parsed) : clampSidebarWidth(fallback)
  } catch {
    return clampSidebarWidth(fallback)
  }
}

export function persistSidebarWidth(width: number): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return false
    }
    window.localStorage.setItem(WORKBENCH_SIDEBAR_WIDTH_STORAGE_KEY, String(clampSidebarWidth(width)))
    return true
  } catch {
    return false
  }
}
