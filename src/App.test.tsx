// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import App from './App'

beforeEach(() => {
  window.location.hash = ''
})

afterEach(() => {
  window.location.hash = ''
})

describe('App：主工作台入口', () => {
  it('默认直接挂载桌面 Agent 工作台', () => {
    render(<App />)

    expect(screen.getByRole('main', { name: '寸链 M1 双入口工作台' })).toBeInTheDocument()
    expect(screen.getByTestId('startup-topbar')).toBeInTheDocument()
  })

  it('任意遗留哈希路由均统一进入桌面 Agent 工作台', () => {
    window.location.hash = '#/projects'
    render(<App />)

    expect(screen.getByRole('main', { name: '寸链 M1 双入口工作台' })).toBeInTheDocument()
  })
})
