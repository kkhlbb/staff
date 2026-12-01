// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearWorkbenchSessionPrefs, persistWorkbenchTheme, readStoredWorkbenchTheme } from '../workbenchTheme'
import { useWorkbenchShell } from './useWorkbenchShell'

function makeKeyEvent(
  key: string,
  modifiers: { altKey?: boolean; shiftKey?: boolean } = {},
): ReactKeyboardEvent<HTMLElement> {
  return {
    key,
    altKey: Boolean(modifiers.altKey),
    shiftKey: Boolean(modifiers.shiftKey),
    preventDefault: vi.fn(),
  } as unknown as ReactKeyboardEvent<HTMLElement>
}

describe('useWorkbenchShell domain hook', () => {
  afterEach(() => {
    clearWorkbenchSessionPrefs()
    window.localStorage.clear()
    vi.restoreAllMocks()
  })

  it('toggles theme dark <-> light and persists to storage', () => {
    persistWorkbenchTheme('dark')
    const { result } = renderHook(() =>
      useWorkbenchShell({
        initialShowOnboarding: false,
        initialSidebarSection: 'checks',
      }),
    )

    expect(result.current.theme).toBe('dark')

    act(() => {
      result.current.handleToggleTheme()
    })
    expect(result.current.theme).toBe('light')
    expect(readStoredWorkbenchTheme('dark')).toBe('light')

    act(() => {
      result.current.handleToggleTheme()
    })
    expect(result.current.theme).toBe('dark')
    expect(readStoredWorkbenchTheme('light')).toBe('dark')
  })

  it('closes open popovers/menus on Escape without affecting unrelated state', () => {
    const { result } = renderHook(() =>
      useWorkbenchShell({
        initialShowOnboarding: false,
        initialSidebarSection: 'checks',
      }),
    )

    act(() => {
      result.current.setMoreMenuOpen(true)
      result.current.setConnectionPopoverOpen(true)
      result.current.setAttachPopoverOpen(true)
    })

    expect(result.current.moreMenuOpen).toBe(true)
    expect(result.current.connectionPopoverOpen).toBe(true)
    expect(result.current.attachPopoverOpen).toBe(true)

    act(() => {
      result.current.handleWorkbenchKeyDown(makeKeyEvent('Escape'))
    })

    expect(result.current.moreMenuOpen).toBe(false)
    expect(result.current.connectionPopoverOpen).toBe(false)
    expect(result.current.attachPopoverOpen).toBe(false)
  })

  it('navigates landmark regions with Alt+1..3 and F6 / Shift+F6 and auto-opens structure panel', () => {
    const objEl = document.createElement('section')
    const canvasEl = document.createElement('section')
    const sidebarEl = document.createElement('aside')
    objEl.tabIndex = -1
    canvasEl.tabIndex = -1
    sidebarEl.tabIndex = -1
    document.body.append(objEl, canvasEl, sidebarEl)

    let structureOpen = false
    const setStructureOpen = vi.fn((open: boolean) => {
      structureOpen = open
    })

    const { result } = renderHook(() =>
      useWorkbenchShell({
        initialShowOnboarding: false,
        initialSidebarSection: 'checks',
      }),
    )

    result.current.objectListRegionRef.current = objEl
    result.current.canvasRegionRef.current = canvasEl
    result.current.sidebarRegionRef.current = sidebarEl
    result.current.bindStructureControl(structureOpen, setStructureOpen)

    // Alt+1 auto-opens structure panel and focuses object list
    act(() => {
      result.current.handleWorkbenchKeyDown(makeKeyEvent('1', { altKey: true }))
    })
    expect(setStructureOpen).toHaveBeenCalledWith(true)
    expect(document.activeElement).toBe(objEl)

    // F6 cycles forward: objectList -> canvas -> sidebar -> objectList
    act(() => {
      result.current.handleWorkbenchKeyDown(makeKeyEvent('F6'))
    })
    expect(document.activeElement).toBe(canvasEl)

    act(() => {
      result.current.handleWorkbenchKeyDown(makeKeyEvent('F6'))
    })
    expect(document.activeElement).toBe(sidebarEl)

    // Shift+F6 cycles backward: sidebar -> canvas
    act(() => {
      result.current.handleWorkbenchKeyDown(makeKeyEvent('F6', { shiftKey: true }))
    })
    expect(document.activeElement).toBe(canvasEl)

    // Alt+3 jumps directly to sidebar
    act(() => {
      result.current.handleWorkbenchKeyDown(makeKeyEvent('3', { altKey: true }))
    })
    expect(document.activeElement).toBe(sidebarEl)

    objEl.remove()
    canvasEl.remove()
    sidebarEl.remove()
  })
})
