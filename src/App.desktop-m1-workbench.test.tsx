// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { deleteProjectDatabase } from './test/projectDb'
import App from './App'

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
  ])('非精确或已移除的旧路由 %s 不应挂载 M1 双入口工作台', async (hash) => {
    window.location.hash = hash
    render(<App />)

    expect(await screen.findByText(/还没有项目/)).toBeInTheDocument()
    expect(screen.queryByRole('main', { name: '寸链 M1 双入口工作台' })).not.toBeInTheDocument()
  })
})
