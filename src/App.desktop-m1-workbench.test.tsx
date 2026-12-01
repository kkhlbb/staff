// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import App from './App'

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

describe('App：M1-FE-02 双入口工作台路由挂载', () => {
  it('精确匹配 #/desktop-m1-workbench 时挂载启动向导与双入口工作台', () => {
    window.location.hash = '#/desktop-m1-workbench'
    render(<App />)

    expect(screen.getByRole('main', { name: '寸链 M1 双入口工作台' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '首次启动与连接向导' })).toBeInTheDocument()
    expect(screen.getByTestId('onboarding-new-project-btn')).toBeInTheDocument()
    expect(screen.getByTestId('onboarding-open-project-btn')).toBeInTheDocument()
    expect(screen.getByTestId('onboarding-import-step-btn')).toBeInTheDocument()
    expect(screen.queryByTestId('workbench-topbar')).not.toBeInTheDocument()
  })

  it.each([
    '#/desktop-m1-workbench/',
    '#/desktop-m1-workbench-extra',
    '#/desktop-m1-readonly',
    '#/desktop-legacy',
    '#/desktop-m0-preview',
  ])('已移除的旧路由 %s 统一进入 M1 双入口工作台', (hash) => {
    window.location.hash = hash
    render(<App />)

    expect(screen.getByRole('main', { name: '寸链 M1 双入口工作台' })).toBeInTheDocument()
    expect(screen.getByTestId('startup-topbar')).toBeInTheDocument()
  })
})
