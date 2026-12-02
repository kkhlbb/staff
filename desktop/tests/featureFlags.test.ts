import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  configureFeatureFlagsStore,
  getFeatureFlags,
  is3dAssemblyM1Enabled,
  registerFeatureFlagChannels,
  resetFeatureFlagsForTests,
  setFeature3dAssemblyM1,
} from '../main/featureFlags'
import { desktopGdtEnabled } from '../main/project-agent/gdtTools'
import { SenderGuard } from '../main/senderGuard'
import { IPC_CHANNELS, type IpcResult } from '../shared/contracts'

describe('FEATURE_3D_ASSEMBLY_M1 persistent preference & IPC', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    vi.unstubAllEnvs()
    resetFeatureFlagsForTests()
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function createTempUserData(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'cunlian-feature-flags-'))
    tempDirs.push(dir)
    return dir
  }

  it('defaults to true when neither env var nor persisted preference is set', () => {
    vi.stubEnv('FEATURE_3D_ASSEMBLY_M1', '')
    const dir = createTempUserData()
    configureFeatureFlagsStore(dir)

    expect(is3dAssemblyM1Enabled()).toBe(true)
    expect(desktopGdtEnabled()).toBe(true)
    expect(getFeatureFlags()).toEqual({ FEATURE_3D_ASSEMBLY_M1: true })
  })

  it('persists toggle immediately to userData JSON and survives simulated restart', () => {
    vi.stubEnv('FEATURE_3D_ASSEMBLY_M1', '')
    const dir = createTempUserData()
    configureFeatureFlagsStore(dir)

    expect(is3dAssemblyM1Enabled()).toBe(true)

    const disabled = setFeature3dAssemblyM1(false)
    expect(disabled).toEqual({ FEATURE_3D_ASSEMBLY_M1: false })
    expect(is3dAssemblyM1Enabled()).toBe(false)
    expect(desktopGdtEnabled()).toBe(false)

    const diskContent = JSON.parse(readFileSync(path.join(dir, 'feature-flags.json'), 'utf8'))
    expect(diskContent).toEqual({ FEATURE_3D_ASSEMBLY_M1: false })

    // Simulate process restart by resetting memory and re-hydrating from same userData dir
    resetFeatureFlagsForTests()
    expect(is3dAssemblyM1Enabled()).toBe(true)
    configureFeatureFlagsStore(dir)
    expect(is3dAssemblyM1Enabled()).toBe(false)
    expect(desktopGdtEnabled()).toBe(false)

    // Turning back on also persists
    setFeature3dAssemblyM1(true)
    resetFeatureFlagsForTests()
    configureFeatureFlagsStore(dir)
    expect(is3dAssemblyM1Enabled()).toBe(true)
  })

  it('gives explicit env var priority over persisted user preference', () => {
    const dir = createTempUserData()
    configureFeatureFlagsStore(dir)
    setFeature3dAssemblyM1(true)
    expect(is3dAssemblyM1Enabled()).toBe(true)

    vi.stubEnv('FEATURE_3D_ASSEMBLY_M1', 'false')
    expect(is3dAssemblyM1Enabled()).toBe(false)
    expect(desktopGdtEnabled()).toBe(false)

    vi.stubEnv('FEATURE_3D_ASSEMBLY_M1', '0')
    expect(is3dAssemblyM1Enabled()).toBe(false)

    setFeature3dAssemblyM1(false)
    vi.stubEnv('FEATURE_3D_ASSEMBLY_M1', 'true')
    expect(is3dAssemblyM1Enabled()).toBe(true)

    vi.stubEnv('FEATURE_3D_ASSEMBLY_M1', '1')
    expect(is3dAssemblyM1Enabled()).toBe(true)
  })

  it('exposes guarded IPC channels for getFeatureFlags and setFeature3dAssemblyM1', async () => {
    vi.stubEnv('FEATURE_3D_ASSEMBLY_M1', '')
    const dir = createTempUserData()
    configureFeatureFlagsStore(dir)

    const handlers = new Map<
      string,
      (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<IpcResult<unknown>>
    >()
    const guard = new SenderGuard()
    const frame = { url: 'file:///app/index.html' }
    guard.register({
      webContentsId: 7,
      isDestroyed: () => false,
      isAllowedFrameUrl: (url) => url === frame.url,
    })

    registerFeatureFlagChannels(
      {
        handle: (channel, listener) => handlers.set(channel, listener),
        on: () => {},
      },
      { guard },
    )

    const trustedEvent = {
      sender: { id: 7, mainFrame: frame },
      senderFrame: frame,
    } as unknown as IpcMainInvokeEvent
    const untrustedEvent = {
      sender: { id: 99, mainFrame: { url: 'https://evil.example' } },
      senderFrame: { url: 'https://evil.example' },
    } as unknown as IpcMainInvokeEvent

    const getHandler = handlers.get(IPC_CHANNELS.featureFlagsGet)!
    const setHandler = handlers.get(IPC_CHANNELS.featureFlagsSet3dAssemblyM1)!

    expect(await getHandler(trustedEvent, {})).toEqual({
      ok: true,
      value: { FEATURE_3D_ASSEMBLY_M1: true },
    })
    expect(await setHandler(trustedEvent, { enabled: false })).toEqual({
      ok: true,
      value: { FEATURE_3D_ASSEMBLY_M1: false },
    })
    expect(is3dAssemblyM1Enabled()).toBe(false)
    expect(await getHandler(trustedEvent, {})).toEqual({
      ok: true,
      value: { FEATURE_3D_ASSEMBLY_M1: false },
    })

    // Reject invalid payload & untrusted sender
    expect(await setHandler(trustedEvent, { enabled: 'yes' })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_REQUEST' },
    })
    expect(await setHandler(untrustedEvent, { enabled: false })).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN_SENDER' },
    })
  })
})
