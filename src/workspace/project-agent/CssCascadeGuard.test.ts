import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const currentDir = path.dirname(fileURLToPath(import.meta.url))
const indexCssPath = path.resolve(currentDir, '../../index.css')
const entryCssPath = path.resolve(currentDir, 'ProjectAgentPanel.css')
const stylesDir = path.resolve(currentDir, 'styles')
const indexCss = readFileSync(indexCssPath, 'utf8')
const entryCss = readFileSync(entryCssPath, 'utf8')
const styleFiles = readdirSync(stylesDir)
  .filter((name) => name.endsWith('.css'))
  .sort()

const styleContents = styleFiles.map((name) => ({
  name,
  content: readFileSync(path.resolve(stylesDir, name), 'utf8'),
}))

describe('CSS Cascade Guard & Claude Code Visual Spec Regression', () => {
  it('contains zero @layer declarations or layer(...) wrappers in ProjectAgentPanel.css and styles/*.css', () => {
    expect(entryCss).not.toMatch(/@layer\b/i)
    expect(entryCss).not.toMatch(/\blayer\s*\(/i)

    for (const { name, content } of styleContents) {
      expect(content, `${name} must not contain @layer`).not.toMatch(/@layer\b/i)
      expect(content, `${name} must not contain layer(`).not.toMatch(/\blayer\s*\(/i)
    }
  })

  it('keeps every styles/*.css file within the 500-line budget', () => {
    expect(styleFiles).toHaveLength(14)
    for (const { name, content } of styleContents) {
      const lineCount = content.split('\n').length
      expect(lineCount, `${name} exceeds 500 lines (${lineCount})`).toBeLessThanOrEqual(500)
    }
  })

  it('provides scoped workbench bare-element resets for button, input, select, textarea, and headings in primitives.css', () => {
    const primitives = styleContents.find((f) => f.name === 'primitives.css')?.content ?? ''
    expect(primitives).toMatch(/\.pa-workbench[\s\S]*?\bbutton\b[\s\S]*?border:\s*none;/i)
    expect(primitives).toMatch(/\.pa-workbench[\s\S]*?:is\([^)]*\binput\b[^)]*\bselect\b[^)]*\)/i)
    expect(primitives).toMatch(/\.pa-workbench[\s\S]*?:is\([^)]*\bh1\b[^)]*\bh2\b[^)]*\bh3\b[^)]*\)/i)
  })

  it('matches the approved Claude Code 3-tier warm palette and single terracotta accent', () => {
    const tokens = styleContents.find((f) => f.name === 'tokens.css')?.content ?? ''
    for (const hex of [
      '#141413',
      '#1B1A19',
      '#232220',
      '#F2F0E9',
      '#FAF9F5',
      '#FFFFFF',
      '#D97757',
      '#C6613F',
    ]) {
      expect(tokens.toUpperCase(), `tokens.css missing ${hex}`).toContain(hex)
    }
  })

  it('enforces uniform Claude Code bar heights (40px topbar, 32px viewport footer, 36px sidebar tabs, 26px controls)', () => {
    const topbar = styleContents.find((f) => f.name === 'topbar.css')?.content ?? ''
    const viewport = styleContents.find((f) => f.name === 'viewport.css')?.content ?? ''
    const sidebar = styleContents.find((f) => f.name === 'sidebar.css')?.content ?? ''

    expect(topbar).toMatch(/\.pa-workbench-topbar\s*\{[^}]*height:\s*40px;/s)
    expect(topbar).toMatch(/\.pa-tb-bar-btn\s*\{[^}]*height:\s*26px;/s)
    expect(viewport).toMatch(/\.pa-vp-bar\s*\{[^}]*height:\s*32px;/s)
    expect(viewport).toMatch(/\.pa-vp-opt\s*\{[^}]*height:\s*26px;/s)
    expect(sidebar).toMatch(/\.pa-sidebar-tabs\s*\{[^}]*height:\s*36px;/s)
    expect(sidebar).toMatch(/\.pa-sidebar-tab\s*\{[^}]*height:\s*26px;/s)
  })

  it('does not hardcode color-scheme: light in src/index.css and unifies --bg-surface / --surface tokens', () => {
    expect(indexCss).not.toMatch(/color-scheme\s*:\s*light\s*;/i)
    expect(indexCss).toMatch(/--bg-surface\s*:/)
    expect(indexCss).toMatch(/--surface\s*:\s*var\(--bg-surface\)/)

    const tokens = styleContents.find((f) => f.name === 'tokens.css')?.content ?? ''
    const surfaceAliases = tokens.match(/--surface\s*:\s*var\(--bg-surface\)/g) ?? []
    expect(surfaceAliases.length).toBeGreaterThanOrEqual(2)
  })

  it('includes narrow-window (<= 1500px) topbar anti-clipping rules in topbar.css', () => {
    const topbar = styleContents.find((f) => f.name === 'topbar.css')?.content ?? ''
    expect(topbar).toContain('@media (max-width: 1500px)')
  })
})
