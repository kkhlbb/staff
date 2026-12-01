// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import App, { resolveDesktopHashRoute } from './App'

const originalCunlianDescriptor = Object.getOwnPropertyDescriptor(window, 'cunlian')

function restoreCunlian(): void {
  if (originalCunlianDescriptor) {
    Object.defineProperty(window, 'cunlian', originalCunlianDescriptor)
  } else {
    Reflect.deleteProperty(window, 'cunlian')
  }
}

beforeEach(() => {
  window.location.hash = ''
  restoreCunlian()
})

afterEach(() => {
  window.location.hash = ''
  restoreCunlian()
})

describe('resolveDesktopHashRoute：桌面工作台路由解析纯函数', () => {
  it('统一解析为 desktop-m1-workbench', () => {
    expect(resolveDesktopHashRoute('#/desktop')).toBe('desktop-m1-workbench')
    expect(resolveDesktopHashRoute('#/desktop-m1-workbench')).toBe('desktop-m1-workbench')
    expect(resolveDesktopHashRoute('', { isDesktopRuntime: true })).toBe('desktop-m1-workbench')
    expect(resolveDesktopHashRoute('', { isDesktopRuntime: false })).toBe('desktop-m1-workbench')
    expect(resolveDesktopHashRoute('#/projects', { isDesktopRuntime: true })).toBe('desktop-m1-workbench')
  })
})

describe('App：桌面工作台入口挂载', () => {
  it('#/desktop-m1-workbench 挂载新工作台且启动向导不渲染旧工作台/只读视图入口', () => {
    window.location.hash = '#/desktop-m1-workbench'
    render(<App />)

    expect(screen.getByRole('main', { name: '寸链 M1 双入口工作台' })).toBeInTheDocument()
    expect(screen.getByTestId('startup-topbar')).toBeInTheDocument()
    expect(screen.queryByTestId('workbench-topbar')).not.toBeInTheDocument()
  })

  it.each(['', '#/desktop'])('桌面入口 %s 默认挂载新工作台', (hash) => {
    Object.defineProperty(window, 'cunlian', { configurable: true, value: {} })
    window.location.hash = hash
    render(<App />)

    expect(screen.getByRole('main', { name: '寸链 M1 双入口工作台' })).toBeInTheDocument()
  })
})
