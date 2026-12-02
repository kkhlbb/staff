import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodeProjectFile } from '../../src/project-file/codec'
import { createLocalBridgeServer } from '../lib/localServer'
import type { LocalM1Client } from '../localClient'
import { runAssembly3d } from '../tools/assembly-3d'
import { runCreateProject } from '../tools/create-project'
import { runDescribeProject } from '../tools/describe-project'
import { runStageChange } from '../tools/stage-draft'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'cunlian-mcp-arbitrary-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('MCP arbitrary-path project creation, read, and draft staging', () => {
  it('creates a new .cunlian project at any nested absolute path, reads it, and stages draft edits without advancing formal versions', async () => {
    const dir = await makeTempDir()
    const targetPath = path.join(dir, 'sub', 'dir', 'chain-project.cunlian')

    const created = await runCreateProject({
      path: targetPath,
      name: '隔套尺寸链项目',
      template: 'chain-demo',
    })
    expect(created).toMatchObject({
      ok: true,
      tool: 'create_project',
      path: targetPath,
      name: '隔套尺寸链项目',
      template: 'chain-demo',
      fileRevisionCount: 1,
      formalVersionCommitted: false,
    })

    const initialRevisionId = created.currentRevisionId as string
    const described = await runDescribeProject({ path: targetPath })
    expect(described).toMatchObject({
      ok: true,
      project: { name: '隔套尺寸链项目', currentRevisionId: initialRevisionId },
      formalVersion: { revisionId: initialRevisionId, fileRevisionCount: 1 },
      readOnly: true,
    })

    const staged = await runStageChange({
      path: targetPath,
      operation: 'update_draft',
      draft: {
        assumptions: '由 MCP 代理暂存的草稿假设',
        targetMin: '0.1500',
        targetMax: '0.2500',
      },
    })
    expect(staged).toMatchObject({
      ok: true,
      tool: 'stage_change',
      path: targetPath,
      operation: 'update_draft',
      draftStaged: true,
      formalVersionCommitted: false,
      currentRevisionId: initialRevisionId,
      fileRevisionCount: 1,
    })
    expect(staged.nextSha256).not.toBe(staged.baseRevision)

    // Decode directly from disk to verify draft was updated while formal revisions stayed frozen
    const decoded = await decodeProjectFile(new Uint8Array(await readFile(targetPath)))
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return
    expect(decoded.value.snapshot.draft?.assumptions).toBe('由 MCP 代理暂存的草稿假设')
    expect(decoded.value.snapshot.draft?.targetMin).toBe('0.1500')
    expect(decoded.value.snapshot.draft?.targetMax).toBe('0.2500')
    expect(decoded.value.snapshot.project.currentRevisionId).toBe(initialRevisionId)
    expect(decoded.value.snapshot.fileRevisions).toHaveLength(1)
  })

  it('creates an assembly-3d project and supports analyze_assembly_3d, stage_datum, stage_gdt, and stage_physics on disk', async () => {
    const dir = await makeTempDir()
    const targetPath = path.join(dir, 'assembly-starter.cunlian')

    const created = await runCreateProject({
      path: targetPath,
      template: 'assembly-3d',
    })
    expect(created).toMatchObject({
      ok: true,
      name: 'assembly-starter',
      template: 'assembly-3d',
      hasAssembly3d: true,
      formalVersionCommitted: false,
    })

    const solved = await runAssembly3d({ operation: 'solve', path: targetPath })
    expect(solved).toMatchObject({ ok: true, readOnly: true })

    const datumResult = await runStageChange({
      path: targetPath,
      operation: 'stage_datum',
      datums: [{ id: 'datum-A', label: 'A', featureId: 'base-top' }],
    })
    expect(datumResult).toMatchObject({
      ok: true,
      draftStaged: true,
      formalVersionCommitted: false,
      fileRevisionCount: 1,
    })

    const gdtResult = await runStageChange({
      path: targetPath,
      operation: 'stage_gdt',
      controls: [
        {
          id: 'gdt-pos-1',
          kind: 'position',
          featureId: 'base-hole',
          toleranceQ: 200,
          datumIds: ['datum-A'],
        },
      ],
    })
    expect(gdtResult).toMatchObject({
      ok: true,
      draftStaged: true,
      formalVersionCommitted: false,
      fileRevisionCount: 1,
    })

    const physicsResult = await runStageChange({
      path: targetPath,
      operation: 'stage_physics',
      physics: { enabled: true },
    })
    expect(physicsResult).toMatchObject({
      ok: true,
      draftStaged: true,
      formalVersionCommitted: false,
      fileRevisionCount: 1,
    })

    const mateResult = await runStageChange({
      path: targetPath,
      operation: 'stage_mate',
      mates: [
        {
          id: 'mate-mcp-1',
          kind: 'face-contact',
          featureIds: ['base-top', 'base-hole'],
          constrainedDofs: ['tz'],
        },
      ],
    })
    expect(mateResult).toMatchObject({
      ok: true,
      operation: 'stage_mate',
      draftStaged: true,
      formalVersionCommitted: false,
      fileRevisionCount: 1,
    })

    const measurementResult = await runStageChange({
      path: targetPath,
      operation: 'stage_measurement',
      measurements: [
        {
          id: 'meas-mcp-1',
          kind: 'gap',
          featureIds: ['base-top', 'base-hole'],
        },
      ],
    })
    expect(measurementResult).toMatchObject({
      ok: true,
      operation: 'stage_measurement',
      draftStaged: true,
      formalVersionCommitted: false,
      fileRevisionCount: 1,
    })

    await expect(
      runStageChange({
        path: targetPath,
        operation: 'stage_mate',
        mates: [
          {
            id: 'mate-bad',
            kind: 'face-contact',
            featureIds: ['nonexistent-feature', 'base-top'],
            constrainedDofs: ['tz'],
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS', detail: 'INVALID_MATE' })

    const decoded = await decodeProjectFile(new Uint8Array(await readFile(targetPath)))
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return
    expect(decoded.value.snapshot.project.assembly3d?.datums).toHaveLength(1)
    expect(decoded.value.snapshot.project.assembly3d?.gdt).toHaveLength(1)
    expect(decoded.value.snapshot.project.assembly3d?.physics?.enabled).toBe(true)
    expect(decoded.value.snapshot.project.assembly3d?.mates.some((m) => m.id === 'mate-mcp-1')).toBe(true)
    expect(decoded.value.snapshot.project.assembly3d?.measurements.some((m) => m.id === 'meas-mcp-1')).toBe(true)
    expect(decoded.value.snapshot.fileRevisions).toHaveLength(1)
  })

  it('rejects relative paths, NUL bytes, non-.cunlian suffixes, and unintended overwrites', async () => {
    const dir = await makeTempDir()
    const validPath = path.join(dir, 'existing.cunlian')
    await runCreateProject({ path: validPath })

    await expect(runCreateProject({ path: 'relative/project.cunlian' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENTS',
    })
    await expect(runCreateProject({ path: `${dir}/bad\0name.cunlian` })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENTS',
    })
    await expect(runCreateProject({ path: path.join(dir, 'not-cunlian.zip') })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENTS',
    })
    await expect(runCreateProject({ path: path.join(dir, '.cunlian') })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENTS',
    })
    await expect(runCreateProject({ path: validPath })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENTS',
    })
    await expect(runStageChange({ path: 'relative/existing.cunlian', operation: 'update_draft', draft: { assumptions: 'x' } })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENTS',
    })
    await expect(runDescribeProject({ path: `${dir}/bad\0.cunlian` })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENTS',
    })
  })

  it('strictly blocks autonomous formal commit attempts with HUMAN_CONFIRMATION_REQUIRED', async () => {
    const dir = await makeTempDir()
    const targetPath = path.join(dir, 'guarded.cunlian')
    await runCreateProject({ path: targetPath })

    for (const op of ['commit', 'commit_formal_version', 'commitM3ApprovedDraft', 'publish_formal_version']) {
      await expect(runStageChange({ path: targetPath, operation: op })).rejects.toMatchObject({
        code: 'INVALID_ARGUMENTS',
        detail: 'HUMAN_CONFIRMATION_REQUIRED',
      })
    }
  })

  it('allows cunlian-local bridge server to fall back to disk for arbitrary paths when desktop endpoint is offline while blocking formal commit', async () => {
    const dir = await makeTempDir()
    const targetPath = path.join(dir, 'offline-bridge.cunlian')
    const offlineClient = {
      initialize: () => {},
      ready: async () => {
        throw Error('DESKTOP_TIMEOUT')
      },
      supports: () => false,
      call: async () => {
        throw Error('DESKTOP_TIMEOUT')
      },
    } as unknown as LocalM1Client

    const server = createLocalBridgeServer(offlineClient, async () => 'test')
    const rpc = async (id: number, method: string, params?: object) =>
      JSON.parse((await server.handleFrame(JSON.stringify({ jsonrpc: '2.0', id, method, params })))!).result

    await rpc(1, 'initialize', { clientInfo: { name: 'offline-agent' } })
    const listed = await rpc(10, 'tools/list', {})
    const toolNames = (listed.tools as Array<{ name: string }>).map((t) => t.name)
    for (const coreTool of [
      'read_taskbook',
      'calc_chain',
      'check_requirement',
      'render_drawing',
      'render_preview_png',
      'undo_draft',
      'analyze_assembly_3d',
    ]) {
      expect(toolNames).toContain(coreTool)
    }

    const created = await rpc(2, 'tools/call', {
      name: 'create_project',
      arguments: { path: targetPath, name: '离线桥接项目', template: 'chain-demo' },
    })
    expect(created.isError).toBe(false)
    expect(created.structuredContent).toMatchObject({ path: targetPath, formalVersionCommitted: false })

    const staged = await rpc(3, 'tools/call', {
      name: 'stage_change',
      arguments: { path: targetPath, operation: 'update_draft', draft: { assumptions: '离线草稿' } },
    })
    expect(staged.isError).toBe(false)
    expect(staged.structuredContent).toMatchObject({ draftStaged: true, formalVersionCommitted: false })

    const blocked = await rpc(4, 'tools/call', {
      name: 'stage_change',
      arguments: { path: targetPath, operation: 'commitM3ApprovedDraft' },
    })
    expect(blocked.isError).toBe(true)
    expect(JSON.parse(blocked.content[0].text)).toMatchObject({
      ok: false,
      error: { code: 'HUMAN_CONFIRMATION_REQUIRED' },
    })
  })

  it('uses tryReadyFast without cold-launching Electron on tools/list or offline path tools, and marks legacy M1 tools clearly', async () => {
    const dir = await makeTempDir()
    const targetPath = path.join(dir, 'fast-offline.cunlian')
    const ready = vi.fn(async () => {
      throw Error('SHOULD_NOT_CALL_READY')
    })
    const tryReadyFast = vi.fn(async () => null)
    const call = vi.fn(async () => {
      throw Error('SHOULD_NOT_CALL_DESKTOP')
    })
    const fastOfflineClient = {
      initialize: () => {},
      ready,
      tryReadyFast,
      supports: () => false,
      call,
    } as unknown as LocalM1Client

    const server = createLocalBridgeServer(fastOfflineClient, async () => 'test')
    const rpc = async (id: number, method: string, params?: object) =>
      JSON.parse((await server.handleFrame(JSON.stringify({ jsonrpc: '2.0', id, method, params })))!).result

    const init = await rpc(1, 'initialize', { clientInfo: { name: 'fast-agent' } })
    expect(init.instructions).toContain('无需调用 authorizeProject 或 acquireWriter')

    const t0 = performance.now()
    const listed = await rpc(2, 'tools/list', {})
    expect(performance.now() - t0).toBeLessThan(350)
    expect(tryReadyFast).toHaveBeenCalledWith(300)
    expect(ready).not.toHaveBeenCalled()

    const tools = listed.tools as Array<{ name: string; description: string }>
    const legacyNotice = '[仅限旧版窗口会话/隔套或安装板演示；常规 .cunlian 文件请直接使用 describe_project / import_step / stage_change / analyze_assembly_3d，无需授权弹窗]'
    for (const legacyName of ['authorizeProject', 'acquireWriter', 'takeOverWriter', 'stageChange', 'moveRightHoleX']) {
      const tool = tools.find((t) => t.name === legacyName)
      expect(tool?.description).toContain(legacyNotice)
    }

    const created = await rpc(3, 'tools/call', {
      name: 'create_project',
      arguments: { path: targetPath, name: '快速离线项目', template: 'chain-demo' },
    })
    expect(created.isError).toBe(false)
    expect(created.structuredContent).toMatchObject({ path: targetPath, formalVersionCommitted: false })

    const described = await rpc(4, 'tools/call', {
      name: 'describe_project',
      arguments: { path: targetPath },
    })
    expect(described.isError).toBe(false)

    const staged = await rpc(5, 'tools/call', {
      name: 'stage_change',
      arguments: { path: targetPath, operation: 'update_draft', draft: { assumptions: '快速落盘' } },
    })
    expect(staged.isError).toBe(false)
    expect(ready).not.toHaveBeenCalled()
    expect(call).not.toHaveBeenCalled()
  })
})
