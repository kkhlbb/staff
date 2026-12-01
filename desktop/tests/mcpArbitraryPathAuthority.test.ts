import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodeProjectFile } from '../../src/project-file/codec'
import { LocalM1Authority } from '../main/project-agent/m1LocalAuthority'

const roots: string[] = []

async function makeRoot(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'cunlian-authority-arbitrary-'))
  roots.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('LocalM1Authority arbitrary-path MCP access and human-only formal commit gate', () => {
  it('creates, reads, and stages drafts at any absolute .cunlian path without pre-opened Electron window or readonly-auth', async () => {
    const root = await makeRoot()
    const confirm = vi.fn(async () => 'deny' as const)
    const authority = new LocalM1Authority({
      root: path.join(root, 'journal'),
      // No Electron window has opened any project
      sessionFor: () => null,
      confirm,
    })

    const targetPath = path.join(root, 'external-dir', 'agent-owned.cunlian')

    const created = await authority.createProjectAtPath({
      path: targetPath,
      name: '任意路径装配项目',
      template: 'assembly-3d',
    })
    expect(created).toMatchObject({
      ok: true,
      path: targetPath,
      name: '任意路径装配项目',
      template: 'assembly-3d',
      fileRevisionCount: 1,
      formalVersionCommitted: false,
    })

    const initialRevisionId = created.currentRevisionId as string

    const described = await authority.describeProjectAtPath({ path: targetPath })
    expect(described).toMatchObject({
      ok: true,
      project: { name: '任意路径装配项目', currentRevisionId: initialRevisionId },
      formalVersion: { revisionId: initialRevisionId, fileRevisionCount: 1 },
    })

    const stagedDraft = await authority.stageDraftAtPath({
      path: targetPath,
      operation: 'update_draft',
      draft: { assumptions: '桌面权威层任意路径草稿', targetMin: '0.1000', targetMax: '0.2500' },
    })
    expect(stagedDraft).toMatchObject({
      ok: true,
      draftStaged: true,
      formalVersionCommitted: false,
      currentRevisionId: initialRevisionId,
      fileRevisionCount: 1,
    })

    const stagedDatum = await authority.stageDraftAtPath({
      path: targetPath,
      operation: 'stage_datum',
      datums: [{ id: 'A', label: 'A', featureId: 'base-top' }],
    })
    expect(stagedDatum).toMatchObject({
      ok: true,
      draftStaged: true,
      formalVersionCommitted: false,
      fileRevisionCount: 1,
    })

    // Confirm callback was never required for create/read/draft-stage
    expect(confirm).not.toHaveBeenCalled()

    // Verify formal revisions on disk were never advanced
    const decoded = await decodeProjectFile(new Uint8Array(await readFile(targetPath)))
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return
    expect(decoded.value.snapshot.draft?.assumptions).toBe('桌面权威层任意路径草稿')
    expect(decoded.value.snapshot.project.assembly3d?.datums).toHaveLength(1)
    expect(decoded.value.snapshot.project.currentRevisionId).toBe(initialRevisionId)
    expect(decoded.value.snapshot.fileRevisions).toHaveLength(1)
  })

  it('rejects relative/invalid paths and strictly blocks autonomous formal version commits', async () => {
    const root = await makeRoot()
    const authority = new LocalM1Authority({
      root: path.join(root, 'journal'),
      sessionFor: () => null,
      confirm: async () => 'deny',
    })

    const targetPath = path.join(root, 'commit-guarded.cunlian')
    await authority.createProjectAtPath({ path: targetPath, template: 'empty' })

    await expect(authority.createProjectAtPath({ path: 'relative/file.cunlian' })).rejects.toThrow('INVALID_REQUEST')
    await expect(authority.describeProjectAtPath({ path: 'relative/file.cunlian' })).rejects.toThrow('INVALID_REQUEST')
    await expect(
      authority.stageDraftAtPath({ path: path.join(root, 'not-cunlian.txt'), operation: 'update_draft', draft: { assumptions: 'x' } }),
    ).rejects.toThrow('INVALID_REQUEST')

    await expect(
      authority.stageDraftAtPath({ path: targetPath, operation: 'commitM3ApprovedDraft' }),
    ).rejects.toThrow('HUMAN_CONFIRMATION_REQUIRED')
    expect(() => authority.rejectAutonomousFormalCommit()).toThrow('HUMAN_CONFIRMATION_REQUIRED')
  })
})
