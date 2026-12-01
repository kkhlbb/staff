import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { IPC_CHANNELS, type FeatureFlagsValue } from '../shared/contracts'
import { installChannel, type IpcDeps, type IpcMainLike } from './ipc'

const FEATURE_FLAGS_FILE_NAME = 'feature-flags.json'

interface PersistedFeatureFlags {
  FEATURE_3D_ASSEMBLY_M1?: boolean
}

let configFilePath: string | null = null
let persisted3dAssemblyM1: boolean | undefined = undefined

function parseEnvBoolean(raw: string | undefined): boolean | undefined {
  const normalized = raw?.trim().toLowerCase()
  if (normalized === 'true' || normalized === '1') return true
  if (normalized === 'false' || normalized === '0') return false
  return undefined
}

function readPersistedFlagsFromDisk(filePath: string): PersistedFeatureFlags | null {
  try {
    if (!existsSync(filePath)) return null
    const raw = readFileSync(filePath, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const record = parsed as Record<string, unknown>
    return {
      FEATURE_3D_ASSEMBLY_M1:
        typeof record.FEATURE_3D_ASSEMBLY_M1 === 'boolean'
          ? record.FEATURE_3D_ASSEMBLY_M1
          : undefined,
    }
  } catch {
    return null
  }
}

function writePersistedFlagsToDisk(filePath: string, flags: PersistedFeatureFlags): void {
  const dir = path.dirname(filePath)
  mkdirSync(dir, { recursive: true })
  const payload = JSON.stringify(flags, null, 2) + '\n'
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(tempPath, payload, 'utf8')
    renameSync(tempPath, filePath)
  } catch {
    writeFileSync(filePath, payload, 'utf8')
  }
}

/**
 * Configure the main-process JSON store under Electron's `userData` directory
 * and hydrate persisted user feature preferences from disk.
 */
export function configureFeatureFlagsStore(userDataDir: string): void {
  configFilePath = path.join(userDataDir, FEATURE_FLAGS_FILE_NAME)
  const stored = readPersistedFlagsFromDisk(configFilePath)
  persisted3dAssemblyM1 = stored?.FEATURE_3D_ASSEMBLY_M1
}

/**
 * Resolution priority:
 * 1. Explicit env var `FEATURE_3D_ASSEMBLY_M1` (`'true'`/`'1'` or `'false'`/`'0'`)
 * 2. Persisted user preference (`feature-flags.json` in `userData`)
 * 3. Default `false`
 */
export function is3dAssemblyM1Enabled(): boolean {
  const envFlag = parseEnvBoolean(process.env.FEATURE_3D_ASSEMBLY_M1)
  if (envFlag !== undefined) {
    return envFlag
  }
  if (persisted3dAssemblyM1 !== undefined) {
    return persisted3dAssemblyM1
  }
  return false
}

export function getFeatureFlags(): FeatureFlagsValue {
  return {
    FEATURE_3D_ASSEMBLY_M1: is3dAssemblyM1Enabled(),
  }
}

/**
 * Update both runtime state and persisted user config immediately (no restart required).
 */
export function setFeature3dAssemblyM1(enabled: boolean): FeatureFlagsValue {
  const next = Boolean(enabled)
  persisted3dAssemblyM1 = next
  if (configFilePath !== null) {
    writePersistedFlagsToDisk(configFilePath, { FEATURE_3D_ASSEMBLY_M1: next })
  }
  return getFeatureFlags()
}

export function registerFeatureFlagChannels(ipc: IpcMainLike, deps: IpcDeps): void {
  installChannel(
    ipc,
    {
      channel: IPC_CHANNELS.featureFlagsGet,
      schema: z.object({}).strict(),
      handle: async () => getFeatureFlags(),
    },
    deps,
  )

  installChannel(
    ipc,
    {
      channel: IPC_CHANNELS.featureFlagsSet3dAssemblyM1,
      schema: z.object({ enabled: z.boolean() }).strict(),
      handle: async (_ctx, params) => setFeature3dAssemblyM1(params.enabled),
    },
    deps,
  )
}

/** Test-only helper to clear in-memory store state between test cases. */
export function resetFeatureFlagsForTests(): void {
  configFilePath = null
  persisted3dAssemblyM1 = undefined
}
