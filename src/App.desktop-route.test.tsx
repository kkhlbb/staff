// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { deleteProjectDatabase } from './test/projectDb'
import App, { resolveDesktopHashRoute } from './App'

const originalCunlianDescriptor = Object.getOwnPropertyDescriptor(window, 'cunlian')

function restoreCunlian(): void {
  if (originalCunlianDescriptor) {
    Object.defineProperty(window, 'cunlian', originalCunlianDescriptor)
  } else {
    Reflect.deleteProperty(window, 'cunlian')
  }
}

beforeEach(async () => {
  window.location.hash = ''
  restoreCunlian()
  await deleteProjectDatabase()
})

afterEach(async () => {
  window.location.hash = ''
  restoreCunlian()
  await deleteProjectDatabase()
})

describe('resolveDesktopHashRoute：桌面工作台路由解析纯函数', () => {
  it('默认将 #/desktop 与桌面运行时空 hash 解析为新工作台', () => {
    expect(resolveDesktopHashRoute('#/desktop')).toBe('desktop-m1-workbench')
    expect(resolveDesktopHashRoute('', { isDesktopRuntime: true })).toBe('desktop-m1-workbench')
    expect(resolveDesktopHashRoute('', { isDesktopRuntime: false })).toBe('web')
    expect(resolveDesktopHashRoute('#/projects', { isDesktopRuntime: true })).toBe('web')
  })

  it('精确匹配 #/desktop-m1-workbench，移除旧版与调试路由并拒绝非精确路径', () => {
    expect(resolveDesktopHashRoute('#/desktop-m1-workbench')).toBe('desktop-m1-workbench')
    expect(resolveDesktopHashRoute('#/desktop-legacy')).toBe('web')
    expect(resolveDesktopHashRoute('#/desktop-m0-preview')).toBe('web')
    expect(resolveDesktopHashRoute('#/desktop-m1-readonly')).toBe('web')

    expect(resolveDesktopHashRoute('#/desktop-legacy/')).toBe('web')
    expect(resolveDesktopHashRoute('#/desktop-m1-workbench/')).toBe('web')
    expect(resolveDesktopHashRoute('#/desktop/extra')).toBe('web')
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
