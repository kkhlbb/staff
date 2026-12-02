import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runCreateProject } from '../../mcp/tools/create-project'
import { runStageChange } from '../../mcp/tools/stage-draft'
import { decodeProjectFile } from '../../src/project-file/codec'
import type { ProjectFileSnapshot } from '../../src/project-file/types'
import { ProjectService } from '../main/projectService'
import { LocalM1Authority, type LocalM1Session } from '../main/project-agent/m1LocalAuthority'
import { installM2PreviewChannels } from '../main/project-agent/m2/channels'
import { openM2DraftStore } from '../main/project-agent/m2/draftStore'
import { M2Pipeline, deriveProjectChecks } from '../main/project-agent/m2/pipeline'
import { SenderGuard } from '../main/senderGuard'
import { IPC_CHANNELS } from '../shared/contracts'
import type { M2Result } from '../shared/project-agent/m2-preview'
import { computeCheckSetFingerprint } from '../shared/project-agent/m3-lifecycle'

const roots: string[] = []
async function makeRoot() {
  const dir = await mkdtemp(path.join(tmpdir(), 'cunlian-issue05-10-'))
  roots.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('ISSUE-05: Real-project checks, .cunlian formal commit persistence, and checkpoint undo', () => {
  it('derives real project checks from assembly3d and dimensionChain when no MP-01/MP-02 PDF is loaded', async () => {
    const dir = await makeRoot()
    const filePath = path.join(dir, 'real-assembly.cunlian')
    await runCreateProject({ path: filePath, name: '真实3D装配项目' })
    const decoded = await decodeProjectFile(new Uint8Array(await readFile(filePath)))
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return

    const snapshot: ProjectFileSnapshot = structuredClone(decoded.value.snapshot)
    const identity: [[number, number, number, number], [number, number, number, number], [number, number, number, number], [0, 0, 0, 1]] = [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ]
    snapshot.project.assembly3d = {
      schemaVersion: 1,
      units: 'mm',
      parts: [
        {
          id: 'part-base',
          displayName: '底座',
          color: '#3b82f6',
          nominalTransform: identity,
          kind: 'parametric-primitive',
          baseKind: 'plate',
          sizeQ: { lengthQ: 800_000, widthQ: 500_000, thicknessQ: 80_000 },
          modifiers: [],
        },
        {
          id: 'part-cover',
          displayName: '上盖',
          color: '#10b981',
          nominalTransform: identity,
          kind: 'parametric-primitive',
          baseKind: 'plate',
          sizeQ: { lengthQ: 800_000, widthQ: 500_000, thicknessQ: 40_000 },
          modifiers: [],
        },
      ],
      features: [
        {
          id: 'feat-base-top',
          partId: 'part-base',
          signature: 'base.top',
          kind: 'face',
          surface: 'plane',
          originQ: [0, 0, 80_000],
          normal: [0, 0, 1],
        },
        {
          id: 'feat-cover-bot',
          partId: 'part-cover',
          signature: 'cover.bottom',
          kind: 'face',
          surface: 'plane',
          originQ: [0, 0, 80_000],
          normal: [0, 0, -1],
        },
      ],
      mates: [
        {
          id: 'mate-1',
          kind: 'face-contact',
          featureIds: ['feat-base-top', 'feat-cover-bot'],
          constrainedDofs: ['tz', 'rx', 'ry'],
        },
      ],
      datums: [{ id: 'datum-a', label: 'A', featureId: 'feat-base-top' }],
      gdt: [
        {
          id: 'gdt-1',
          featureId: 'feat-cover-bot',
          kind: 'parallelism',
          toleranceQ: 500,
          datumIds: ['datum-a'],
        },
      ],
      measurements: [
        {
          id: 'meas-gap',
          kind: 'gap',
          featureIds: ['feat-base-top', 'feat-cover-bot'],
        },
      ],
    }
    snapshot.project.dimensionChain = {
      terms: [
        {
          id: 't1',
          symbol: 'L1',
          name: '底座厚度',
          nominalQ: 100_000,
          lowerDeviationQ: -1_000,
          upperDeviationQ: 1_000,
          sign: 1,
          sourceNote: '',
          termRevision: 1,
        },
      ],
      target: { minQ: 95_000, maxQ: 105_000 },
      assumptions: '',
    }

    const pipeline = new M2Pipeline(snapshot.project.id, 1, 1)
    pipeline.projectSnapshot = snapshot
    const preview = pipeline.snapshot()
    expect(preview.checks.map((c) => [c.checkId, c.status])).toEqual([
      ['asm-parts', 'pass'],
      ['asm-mates', 'pass'],
      ['asm-gdt', 'pass'],
      ['asm-measurements', 'pass'],
      ['chain-target', 'pass'],
    ])
    expect(preview.features.length).toBe(4)

    // Out-of-target 1D dimension chain must produce a failing required check
    snapshot.project.dimensionChain.target = { minQ: 120_000, maxQ: 130_000 }
    const failedDerived = deriveProjectChecks(snapshot, 'fp-fail')
    expect(failedDerived.checks.find((c) => c.checkId === 'chain-target')).toMatchObject({
      required: true,
      status: 'fail',
    })
  })

  it('persists formal commit into .cunlian fileRevisions and currentRevisionId via ProjectService', async () => {
    const dir = await makeRoot()
    const filePath = path.join(dir, 'formal-persist.cunlian')
    await runCreateProject({ path: filePath, name: '正式提交落盘测试' })

    const authorityHolder: { current?: LocalM1Authority } = {}
    const projectService = new ProjectService({
      bindingAuthority: () => authorityHolder.current,
    })
    const opened = await projectService.openFile(filePath)
    expect(opened.ok).toBe(true)
    if (!opened.ok) return
    const sessionId = opened.value.sessionId
    const sessionFor = (windowId: number): LocalM1Session | null => {
      if (windowId !== 9) return null
      const live = projectService.getSession(sessionId)
      return live
        ? {
            sessionId: live.sessionId,
            projectId: live.snapshot.project.id,
            path: live.path,
            fingerprint: live.fingerprint,
          }
        : null
    }

    const authority = new LocalM1Authority({
      root: path.join(dir, 'm1-auth'),
      sessionFor,
      confirm: async () => 'approve',
      autoAcquireLocalWriter: true,
    })
    authorityHolder.current = authority

    const handlers = new Map<
      string,
      (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<M2Result<unknown>>
    >()
    const guard = new SenderGuard()
    const frame = { url: 'file:///workspace', send: vi.fn() }
    const event = {
      sender: { id: 9, mainFrame: frame },
      senderFrame: frame,
    } as unknown as IpcMainInvokeEvent
    guard.register({
      webContentsId: 9,
      isDestroyed: () => false,
      isAllowedFrameUrl: (url) => url === frame.url,
    })

    const channels = installM2PreviewChannels(
      { handle: (channel, handler) => handlers.set(channel, handler) },
      {
        guard,
        authority,
        projectService,
        sources: () => [],
        sessionFor,
        draftRoot: path.join(dir, 'm2-drafts'),
        eventForWindow: (id) => (id === 9 ? event : null),
        confirmM3: async () => true,
      },
    )

    const projectId = opened.value.snapshot.project.id
    await authority.authorize(
      { webContentsId: 9, frameUrl: frame.url, isMainFrame: true },
      { projectId, requestId: 'auth-formal-1', requestGeneration: 1 },
    )

    const baseRevision = opened.value.fingerprint!
    const draftRevision = 'draft-1'
    const csfp = computeCheckSetFingerprint({
      projectId,
      baseRevision,
      draftRevision,
      modelFingerprint: null,
      drawingFingerprint: null,
      checks: [],
    })

    const commitRes = await handlers.get(IPC_CHANNELS.commitM3ApprovedDraft)!(event, {
      projectId,
      baseRevision,
      draftRevision,
      checkSetFingerprint: csfp,
      confirmationToken: 'tok-persist-1',
      requestId: 'req-persist-1',
    })
    expect(commitRes.ok).toBe(true)
    if (!commitRes.ok) return
    const committedRevision = (commitRes.value as { committedRevision: string }).committedRevision

    // Independently read .cunlian from disk and verify fileRevisions + currentRevisionId persisted
    const diskBytes = new Uint8Array(await readFile(filePath))
    const decodedDisk = await decodeProjectFile(diskBytes)
    expect(decodedDisk.ok).toBe(true)
    if (!decodedDisk.ok) return
    expect(decodedDisk.value.snapshot.project.currentRevisionId).toBe(committedRevision)
    expect(
      decodedDisk.value.snapshot.fileRevisions.some((rev) => rev.revisionId === committedRevision),
    ).toBe(true)

    channels.disposeAll()
  })

  it('falls back to rolling back .cunlian.checkpoints/ in M2Pipeline.undo() when !sourceKey', async () => {
    const dir = await makeRoot()
    const filePath = path.join(dir, 'checkpoint-undo.cunlian')
    await runCreateProject({ path: filePath, name: '检查点回滚项目' })

    const beforeBytes = new Uint8Array(await readFile(filePath))
    const beforeDecoded = await decodeProjectFile(beforeBytes)
    expect(beforeDecoded.ok).toBe(true)
    if (!beforeDecoded.ok) return
    const projectId = beforeDecoded.value.snapshot.project.id
    const originalAssumptions = beforeDecoded.value.snapshot.draft?.assumptions ?? ''

    // Stage a draft change via MCP tool (which writes a checkpoint into .cunlian.checkpoints/)
    await runStageChange({
      path: filePath,
      operation: 'update_draft',
      draft: {
        assumptions: '临时草稿假设（待回滚）',
      },
    })
    const modifiedDecoded = await decodeProjectFile(new Uint8Array(await readFile(filePath)))
    expect(modifiedDecoded.ok).toBe(true)
    if (!modifiedDecoded.ok) return
    expect(modifiedDecoded.value.snapshot.draft?.assumptions).toBe('临时草稿假设（待回滚）')

    const store = openM2DraftStore(path.join(dir, 'm2-drafts'), projectId, 'ckpt-binding')
    const pipeline = new M2Pipeline(projectId, 1, 1, undefined, () => {}, store)
    pipeline.projectPath = filePath
    pipeline.projectSnapshot = modifiedDecoded.value.snapshot

    const undone = await pipeline.undo({
      projectId,
      draftRevision: 'draft-1',
      requestId: 'undo-ckpt-1',
    })
    expect(undone.projectId).toBe(projectId)
    expect(undone.restoredDraftRevision).toBeTruthy()

    const afterDecoded = await decodeProjectFile(new Uint8Array(await readFile(filePath)))
    expect(afterDecoded.ok).toBe(true)
    if (!afterDecoded.ok) return
    expect(afterDecoded.value.snapshot.draft?.assumptions ?? '').toBe(originalAssumptions)
    expect(afterDecoded.value.snapshot.project.currentRevisionId).toBe(
      beforeDecoded.value.snapshot.project.currentRevisionId,
    )
  })
})

describe('ISSUE-10: Frictionless local-window write grant while respecting external lease conflicts', () => {
  it('auto-acquires and preserves local write grant on authorize / ensureLocalWindowWriteGrant without WRITER_REVOKED, but throws WRITER_HELD when an external client holds the lease', async () => {
    const dir = await makeRoot()
    const filePath = path.join(dir, 'local-auth.cunlian')
    const data = 'local-authority-test-bytes'
    await writeFile(filePath, data)
    const session: LocalM1Session = {
      sessionId: 'sess-local-10',
      projectId: 'proj-local-10',
      path: filePath,
      fingerprint: createHash('sha256').update(data).digest('hex'),
    }
    const sender = { webContentsId: 12, frameUrl: 'file:///workspace', isMainFrame: true }

    const authority = new LocalM1Authority({
      root: path.join(dir, 'm1-local'),
      sessionFor: (id) => (id === 12 ? session : null),
      confirm: async () => 'approve',
      autoAcquireLocalWriter: true,
    })

    // 1. authorize() automatically acquires local write grant when no external client holds it
    await authority.authorize(sender, {
      projectId: session.projectId,
      requestId: 'auth-10',
      requestGeneration: 1,
    })
    const caller = await authority.resolve(sender, session)
    expect(caller).not.toBeNull()
    const cut = await authority.workbenchCut(session, caller!)
    expect(cut.writable).toBe(true)
    expect(cut.snapshot.writerEpoch).toBe(1)

    // 2. ensureLocalWindowWriteGrant() preserves the existing local write lease (same epoch/token)
    const lease1 = await authority.ensureLocalWindowWriteGrant(sender, session.projectId)
    const lease2 = await authority.ensureLocalWindowWriteGrant(sender, session.projectId)
    expect(lease2).toBe(lease1)
    expect(lease1.writerEpoch).toBe(1)

    // 3. When an external client takes over the lease, ensureLocalWindowWriteGrant respects WRITER_HELD
    const extController = new AbortController()
    const extScope = await authority.authorizeExternal(
      12,
      session.projectId,
      extController.signal,
      async () => 'approve',
    )
    const extLease = await authority.takeOverWriter(
      { windowId: 12, sessionId: session.sessionId, projectId: session.projectId, expectedWriterEpoch: 1 },
      async () => 'approve',
      extScope,
    )
    expect(extLease.writerEpoch).toBe(2)

    await expect(authority.ensureLocalWindowWriteGrant(sender, session.projectId)).rejects.toThrow(
      'WRITER_HELD',
    )

    // 4. Once external client releases its lease (retireWriter increments epoch 2->3), local window seamlessly re-acquires (epoch 4)
    await authority.revokeExternal(extScope)
    const lease3 = await authority.ensureLocalWindowWriteGrant(sender, session.projectId)
    expect(lease3.writerEpoch).toBe(4)
    await authority.dispose()
  })
})
