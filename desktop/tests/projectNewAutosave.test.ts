// @vitest-environment node
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { registerProjectChannels } from '../main/channels'
import { FileStore, type FileOps } from '../main/fileStore'
import { ProjectService } from '../main/projectService'
import { RecentProjectsStore } from '../main/recentProjects'
import { RecoveryStore } from '../main/recovery'
import { SessionController } from '../main/sessionController'
import { IPC_CHANNELS } from '../shared/contracts'
import type { IpcResult, ProjectOpenValue, ProjectSaveValue } from '../shared/contracts'
import { runDescribeProject } from '../../mcp/tools/describe-project'
import { FakeIpc, failingWriteOps, makeGuard } from './helpers/a04'

const tempDirs: string[] = []
const cleanupFiles: string[] = []

afterEach(async () => {
  while (cleanupFiles.length > 0) {
    const filePath = cleanupFiles.pop()
    if (filePath) {
      await fsp.unlink(filePath).catch(() => undefined)
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }
})

async function createAutosaveEnv(options: {
  defaultProjectsDir?: string | (() => string)
  fileOps?: FileOps
  saveTarget?: string | null
} = {}) {
  const rootDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'cunlian-new-autosave-'))
  tempDirs.push(rootDir)
  const workspace = path.join(rootDir, 'workspace')
  const defaultDir = options.defaultProjectsDir ?? path.join(rootDir, 'Cunlian')

  const ipc = new FakeIpc()
  const guard = makeGuard(1)

  const fileStore = new FileStore(options.fileOps === undefined ? {} : { ops: options.fileOps })
  const projectService = new ProjectService({ store: fileStore })
  const recovery = new RecoveryStore({ rootDir: workspace })
  const recent = new RecentProjectsStore({ rootDir: workspace })
  let saveTargetValue: string | null = options.saveTarget ?? null

  const controller = new SessionController({
    projectService,
    recovery,
    recent,
    ports: {
      askChoice: async () => 'discard',
      pickSaveTarget: async () => saveTargetValue,
      flushEditor: async () => ({ ok: true, value: null }),
      log: () => undefined,
    },
  })

  registerProjectChannels(ipc, {
    guard,
    projectService,
    recovery,
    recent,
    controller,
    defaultProjectsDir: defaultDir,
    pickOpenPath: async () => null,
    pickRelinkPath: async () => null,
    pickSaveTarget: async () => saveTargetValue,
    revealPath: async () => undefined,
    appVersion: '2.0.0-test',
    electronVersion: '45.2.3-test',
  })

  return {
    rootDir,
    defaultDir,
    projectService,
    controller,
    setSaveTarget(target: string | null) {
      saveTargetValue = target
    },
    async invoke<T = unknown>(channel: string, params: unknown): Promise<IpcResult<T>> {
      return (await ipc.invoke(channel, params)) as IpcResult<T>
    },
  }
}

describe('projectNew auto-save to disk', () => {
  it('creates a real .cunlian file inside injected defaultProjectsDir and is readable by runDescribeProject', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'cunlian-autosave-primary-'))
    tempDirs.push(root)
    const nestedProjectsDir = path.join(root, 'nested', 'Cunlian')
    const env = await createAutosaveEnv({ defaultProjectsDir: () => nestedProjectsDir })

    const created = await env.invoke<ProjectOpenValue>(IPC_CHANNELS.projectNew, {
      name: '减速箱端面间隙',
      template: 'chain-demo',
    })
    expect(created.ok).toBe(true)
    if (!created.ok) return

    expect(created.value.editSeq).toBe(0)
    expect(created.value.path).not.toBeNull()
    expect(created.value.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(created.value.warnings).toEqual([])

    const savedPath = created.value.path as string
    expect(path.dirname(savedPath)).toBe(nestedProjectsDir)
    expect(path.basename(savedPath)).toMatch(/^减速箱端面间隙-\d{8}-\d{6}-[0-9a-f]{8}\.cunlian$/)

    const stat = await fsp.stat(savedPath)
    expect(stat.isFile()).toBe(true)
    expect(stat.size).toBeGreaterThan(0)

    const session = env.projectService.getSession(created.value.sessionId)
    expect(session).not.toBeNull()
    expect(session?.path).toBe(savedPath)
    expect(session?.fingerprint).toBe(created.value.fingerprint)
    expect(session?.savedSeq).toBe(0)

    const described = await runDescribeProject({ path: savedPath })
    expect(described.ok).toBe(true)
    expect((described.file as { path: string; sha256: string }).path).toBe(savedPath)
    expect((described.file as { path: string; sha256: string }).sha256).toBe(created.value.fingerprint)
    expect((described.project as { name: string }).name).toBe('减速箱端面间隙')
    expect((described.terms as Array<{ symbol: string }>).map((t) => t.symbol)).toEqual([
      'H',
      'B1',
      'S',
      'B2',
    ])
  })

  it('sanitizes path separators and illegal characters in project name and stays inside defaultProjectsDir', async () => {
    const env = await createAutosaveEnv()
    const created = await env.invoke<ProjectOpenValue>(IPC_CHANNELS.projectNew, {
      name: '../../evil/name:with*illegal?"<>|chars.cunlian',
      template: 'empty',
    })
    expect(created.ok).toBe(true)
    if (!created.ok) return

    const savedPath = created.value.path as string
    expect(savedPath).not.toBeNull()
    expect(path.dirname(savedPath)).toBe(env.defaultDir)
    expect(path.basename(savedPath)).not.toContain('/')
    expect(path.basename(savedPath)).not.toContain('\\')
    expect(path.basename(savedPath)).not.toContain('..')
    expect(savedPath.endsWith('.cunlian')).toBe(true)

    const described = await runDescribeProject({ path: savedPath })
    expect(described.ok).toBe(true)
    expect((described.project as { name: string }).name).toBe(
      '../../evil/name:with*illegal?"<>|chars.cunlian',
    )
  })

  it('falls back cleanly to os.tmpdir()/cunlian-drafts when defaultProjectsDir is not writable', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'cunlian-autosave-fallback-'))
    tempDirs.push(root)
    // A regular file where a directory is expected forces mkdir(..., { recursive: true }) to fail deterministically.
    const blockingFile = path.join(root, 'not-a-dir')
    await fsp.writeFile(blockingFile, 'occupied')
    const unwritableDir = path.join(blockingFile, 'Cunlian')

    const env = await createAutosaveEnv({ defaultProjectsDir: unwritableDir })
    const created = await env.invoke<ProjectOpenValue>(IPC_CHANNELS.projectNew, {
      name: '回退暂存测试',
      template: 'empty',
    })
    expect(created.ok).toBe(true)
    if (!created.ok) return

    expect(created.value.path).not.toBeNull()
    expect(created.value.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    const savedPath = created.value.path as string
    cleanupFiles.push(savedPath)

    expect(path.dirname(savedPath)).toBe(path.join(os.tmpdir(), 'cunlian-drafts'))
    expect(created.value.warnings.some((w) => w.includes('默认项目目录不可写'))).toBe(true)

    const described = await runDescribeProject({ path: savedPath })
    expect(described.ok).toBe(true)
    expect((described.file as { sha256: string }).sha256).toBe(created.value.fingerprint)
  })

  it('falls back to path: null without failing projectNew when both primary and tmp writes fail', async () => {
    const env = await createAutosaveEnv({ fileOps: failingWriteOps('ENOSPC') })
    const created = await env.invoke<ProjectOpenValue>(IPC_CHANNELS.projectNew, {
      name: '磁盘满回退',
      template: 'empty',
    })
    expect(created.ok).toBe(true)
    if (!created.ok) return

    expect(created.value.path).toBeNull()
    expect(created.value.fingerprint).toBeNull()
    expect(created.value.warnings.some((w) => w.includes('自动落盘失败'))).toBe(true)
  })

  it('still allows Save As to move the auto-saved project to a user-chosen path', async () => {
    const env = await createAutosaveEnv()
    const created = await env.invoke<ProjectOpenValue>(IPC_CHANNELS.projectNew, {
      name: '另存迁移',
      template: 'empty',
    })
    expect(created.ok).toBe(true)
    if (!created.ok) return
    expect(created.value.path).not.toBeNull()

    const customTarget = path.join(env.rootDir, 'custom-location.cunlian')
    env.setSaveTarget(customTarget)
    const saved = await env.invoke<ProjectSaveValue>(IPC_CHANNELS.projectSaveAs, {
      sessionId: created.value.sessionId,
      editSeq: 0,
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    expect(saved.value.path).toBe(customTarget)
    expect(env.projectService.getSession(created.value.sessionId)?.path).toBe(customTarget)
  })
})
