import { describe, it, expect, vi } from 'vitest'
import { Worker } from 'node:worker_threads'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { generateStep } from '../main/cad/stepKernel'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const good = { innerDiameter: 200000, outerDiameter: 320000, length: 120000 }

async function waitForStepTimer(job: Promise<unknown>, timeoutMs = 15_000): Promise<void> {
  let settled = false
  void job.then(() => { settled = true }, () => { settled = true })
  const deadline = process.hrtime.bigint() + BigInt(timeoutMs) * 1_000_000n
  while (vi.getTimerCount() === 0 && !settled && process.hrtime.bigint() < deadline) {
    await nextTurn()
  }
}
describe('fixed low-level STEP worker', () => {
  it('rejects malformed and unsupported geometry without normalization', async () => {
    for (const input of [null, {}, { ...good, extra: 1 }, { ...good, length: NaN }, { ...good, length: 1.5 }, { ...good, innerDiameter: 0 }, { ...good, outerDiameter: 200000 }, { ...good, length: 1 }, { ...good, length: 10000000001 }]) {
      await expect(generateStep(input as typeof good)).rejects.toThrow(/STEP_INVALID|STEP_UNSUPPORTED/)
    }
  })
  it('honours an already aborted request', async () => {
    const controller = new AbortController(); controller.abort()
    await expect(generateStep(good, { signal: controller.signal })).rejects.toThrow('STEP_CANCELLED')
  })
  it('terminates a running worker on cancellation and then recovers', async () => {
    const controller = new AbortController()
    const terminate = vi.spyOn(Worker.prototype, 'terminate')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const job = generateStep(good, { signal: controller.signal })
      const assertion = expect(job).rejects.toThrow('STEP_CANCELLED')
      await waitForStepTimer(job)
      expect(vi.getTimerCount()).toBe(1)
      controller.abort()
      await assertion
      expect(terminate).toHaveBeenCalledOnce()
      await expect(terminate.mock.results[0].value).resolves.toBeTypeOf('number')
    } finally { vi.useRealTimers(); terminate.mockRestore() }
    const result = await generateStep(good)
    expect(result.bytes.length).toBeGreaterThan(8000)
  }, 30000)
  it('rejects overlapping jobs, terminates the actual worker on timeout, and recovers', async () => {
    const terminate = vi.spyOn(Worker.prototype, 'terminate')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const job = generateStep(good)
      const assertion = expect(job).rejects.toThrow('STEP_TIMEOUT')
      await expect(generateStep(good)).rejects.toThrow('STEP_BUSY')
      await waitForStepTimer(job)
      expect(vi.getTimerCount()).toBe(1)
      await vi.advanceTimersByTimeAsync(30000)
      await assertion
      expect(terminate).toHaveBeenCalledOnce()
      // terminate() returned a resolved exit promise, not a pretend cancellation flag.
      await expect(terminate.mock.results[0].value).resolves.toBeTypeOf('number')
    } finally { vi.useRealTimers(); terminate.mockRestore() }
    expect((await generateStep(good)).bytes.length).toBeGreaterThan(8000)
  }, 30000)
  it('uses external packaged resources exclusively; rejects missing and tampered assets', async () => {
    const root = mkdtempSync(path.join(process.cwd(), 'node_modules/.cache/step-test-'))
    const original = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
    const originalDefaultApp = Object.getOwnPropertyDescriptor(process, 'defaultApp')
    Object.defineProperty(process, 'resourcesPath', { configurable: true, value: root })
    Object.defineProperty(process, 'defaultApp', { configurable: true, value: false })
    try {
      await expect(generateStep(good)).rejects.toThrow('STEP_ASSET_MISSING')
      cpSync(path.join(process.cwd(), 'node_modules/.cache/occt-unified'), path.join(root, 'occt-unified'), { recursive: true })
      expect((await generateStep(good)).bytes.length).toBeGreaterThan(8000)
      for (const name of ['cunlian_occt.mjs', 'cunlian_occt.wasm', 'step-worker.cjs']) {
        writeFileSync(path.join(root, 'occt-unified', name), 'tampered')
        await expect(generateStep(good)).rejects.toThrow(`STEP_ASSET_HASH: ${name}`)
        cpSync(path.join(process.cwd(), 'node_modules/.cache/occt-unified', name), path.join(root, 'occt-unified', name))
      }
    } finally {
      if (original) Object.defineProperty(process, 'resourcesPath', original)
      else Reflect.deleteProperty(process, 'resourcesPath')
      if (originalDefaultApp) Object.defineProperty(process, 'defaultApp', originalDefaultApp)
      else Reflect.deleteProperty(process, 'defaultApp')
      rmSync(root, { recursive: true, force: true })
    }
  }, 30000)
  it.each([200000, 200001])('exports an actual AP214IS mm hollow solid (inner q=%i)', async innerDiameter => {
    const result = await generateStep({ ...good, innerDiameter })
    const text = Buffer.from(result.bytes).toString('ascii')
    expect(text).toContain('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }')
    expect(text).toMatch(/SI_UNIT\(\.MILLI\.,\.METRE\.\)/)
    expect(text).toContain('MANIFOLD_SOLID_BREP')
    expect(text).not.toContain('B_SPLINE_SURFACE')
    expect(result.wasmSha256).toBe('6cb34be8e7cd73b121618bb8d3900d2950dc1b67043e59c9e499771afaf89282')
    expect(result.kernelVersion).toBe('OCCT 7.8.1 unified WASM / source bd2a789')
    expect(result.generatorVersion).toMatch(/^spacer-ap214is-v3-unified/)
  }, 30000)
})
