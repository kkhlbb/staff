import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const currentDir = path.dirname(fileURLToPath(import.meta.url))
const modalsCssPath = path.resolve(currentDir, 'styles/modals.css')
const modalsCss = readFileSync(modalsCssPath, 'utf8')

describe('OnboardingWizard responsive layout (modals.css)', () => {
  it('collapses .pa-onboarding-options-two to single-column stacking for viewports <= 1454px', () => {
    const mediaBlocks = [...modalsCss.matchAll(/@media\s*\(max-width:\s*(\d+)px\)\s*\{([\s\S]*?)\n\}/g)]
    const coveringBlock = mediaBlocks.find((match) => {
      const maxWidth = Number(match[1])
      const body = match[2]
      return (
        maxWidth >= 1454 &&
        /\.pa-onboarding-options-two[\s\S]*grid-template-columns:\s*1fr\s*;/.test(body)
      )
    })
    expect(coveringBlock).toBeTruthy()
  })

  it('clamps onboarding containers to viewport width and prevents horizontal overflow', () => {
    expect(modalsCss).toMatch(/\.pa-onboarding-container\s*\{[\s\S]*?max-width:\s*min\([^)]*calc\(100vw - 32px\)\)/)
    expect(modalsCss).toMatch(/\.pa-onboarding-focused\s+\.pa-onboarding-container\s*\{[\s\S]*?max-width:\s*min\([^)]*calc\(100vw - 32px\)\)/)
    expect(modalsCss).toMatch(/\.pa-onboarding-container\s*\{[\s\S]*?overflow-x:\s*hidden\s*;/)
    expect(modalsCss).toMatch(/\.pa-option-card\s*\{[\s\S]*?min-width:\s*0\s*;/)
  })

  it('keeps modals.css within the 500-line budget', () => {
    const lineCount = modalsCss.split('\n').length
    expect(lineCount).toBeLessThanOrEqual(500)
  })
})
