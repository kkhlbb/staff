import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocalM1Authority } from '../main/project-agent/m1LocalAuthority'
import { installM2PreviewChannels } from '../main/project-agent/m2/channels'
import { openM2DraftStore } from '../main/project-agent/m2/draftStore'
import { M2Pipeline } from '../main/project-agent/m2/pipeline'
import { SenderGuard } from '../main/senderGuard'
import { IPC_CHANNELS } from '../shared/contracts'
import type { M2Result } from '../shared/project-agent/m2-preview'
import { computeCheckSetFingerprint } from '../shared/project-agent/m3-lifecycle'

const roots: string[] = []
async function makeRoot() {
  const dir = await mkdtemp(path.join(tmpdir(), 'cunlian-m2-generic-'))
  roots.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('M2Pipeline generic 3D/assembly formal commit fallback (Cut 3)', () => {
  it('commits, replays idempotently, rejects bad fingerprint/base/token, and restores formal versions without MP-01..MP-05 PDF', async () => {
    const projectId = 'assembly-3d-project'
    const store = openM2DraftStore(await makeRoot(), projectId, 'generic-binding')
    const pipeline = new M2Pipeline(projectId, 1, 1, undefined, () => {}, store)
    const confirm = vi.fn(async () => true)

    const csfp = computeCheckSetFingerprint({
      projectId,
      baseRevision: null,
      draftRevision: 'draft-1',
      modelFingerprint: 'mesh-fp-1',
      drawingFingerprint: 'mesh-fp-1',
      checks: [],
    })

    const request = {
      projectId,
      baseRevision: null,
      draftRevision: 'draft-1',
      checkSetFingerprint: csfp,
      confirmationToken: 'tok-generic-1',
      requestId: 'req-generic-1',
    }

    // Invalid fingerprint format is rejected
    await expect(
      pipeline.commit({ ...request, checkSetFingerprint: 'invalid-fp' }, confirm, () => {}),
    ).rejects.toThrow('FINGERPRINT_MISMATCH')
    expect(confirm).not.toHaveBeenCalled()

    // Base revision conflict is rejected
    await expect(
      pipeline.commit({ ...request, baseRevision: 'v-wrong' }, confirm, () => {}),
    ).rejects.toThrow('BASE_REVISION_CONFLICT')

    // Declined native confirmation is rejected
    await expect(pipeline.commit(request, async () => false, () => {})).rejects.toThrow(
      'CONFIRMATION_EXPIRED',
    )

    // Valid generic commit succeeds
    const committed = await pipeline.commit(request, confirm, () => {})
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(committed).toMatchObject({
      projectId,
      previousBaseRevision: null,
      committedDraftRevision: 'draft-1',
      checkSetFingerprint: csfp,
      nextDraftRevision: null,
    })
    expect(committed.committedRevision).toMatch(/^formal-/)

    // Idempotent replay does not re-prompt confirmation
    expect(await pipeline.commit(request, confirm, () => {})).toEqual(committed)
    expect(confirm).toHaveBeenCalledTimes(1)

    // Duplicate requestId with different payload fails with DUPLICATE_REQUEST
    await expect(
      pipeline.commit({ ...request, confirmationToken: 'tok-other' }, confirm, () => {}),
    ).rejects.toThrow('DUPLICATE_REQUEST')

    // Reused confirmationToken with different requestId fails with CONFIRMATION_EXPIRED
    await expect(
      pipeline.commit({ ...request, requestId: 'req-generic-2' }, confirm, () => {}),
    ).rejects.toThrow('CONFIRMATION_EXPIRED')

    // Restore after reconstructing pipeline recovers the formal version
    const restarted = new M2Pipeline(projectId, 1, 1, undefined, () => {}, store)
    const restored = await restarted.restore()
    expect(restored.baseRevision).toBe(committed.committedRevision)
    expect(restored.formalVersions).toEqual([
      expect.objectContaining({
        revision: committed.committedRevision,
        summary: '项目正式版本',
        isCurrent: true,
      }),
    ])
  })

  it('commits a non-mounting-plate spacer/3D .cunlian project end-to-end through installM2PreviewChannels', async () => {
    const directory = await makeRoot()
    const handlers = new Map<
      string,
      (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<M2Result<unknown>>
    >()
    const guard = new SenderGuard()
    const file = path.join(directory, 'spacer-3d.cunlian')
    const data = 'generic-3d-project-bytes'
    await writeFile(file, data)
    const session = {
      sessionId: 'sess-generic',
      projectId: 'proj-spacer-3d',
      path: file,
      fingerprint: createHash('sha256').update(data).digest('hex'),
    }
    const frame = { url: 'file:///workspace', send: vi.fn() }
    const event = {
      sender: { id: 7, mainFrame: frame },
      senderFrame: frame,
    } as unknown as IpcMainInvokeEvent
    guard.register({
      webContentsId: 7,
      isDestroyed: () => false,
      isAllowedFrameUrl: (url) => url === frame.url,
    })

    const authority = new LocalM1Authority({
      root: directory,
      sessionFor: (id) => (id === 7 ? session : null),
      confirm: async () => 'approve',
    })
    const confirmM3 = vi.fn(async () => true)
    const channels = installM2PreviewChannels(
      { handle: (channel, handler) => handlers.set(channel, handler) },
      {
        guard,
        authority,
        sources: () => [],
        sessionFor: (id) => (id === 7 ? session : null),
        draftRoot: directory,
        eventForWindow: (id) => (id === 7 ? event : null),
        confirmM3,
      },
    )

    await authority.authorize(
      { webContentsId: 7, frameUrl: 'file:///workspace', isMainFrame: true },
      { projectId: session.projectId, requestId: 'auth-1', requestGeneration: 1 },
    )
    const lease = await authority.acquireWriter(
      { windowId: 7, projectId: session.projectId, sessionId: session.sessionId, expectedWriterEpoch: 0 },
      async () => 'approve',
    )
    const staged = await authority.stageChange(lease, {
      baseRevision: lease.baseRevision,
      expectedDraftRevision: null,
      idempotencyKey: 'stage-spacer-1',
      operation: {
        type: 'createSpacerDraft',
        lengthQ: 120_000,
        innerDiameterQ: 200_000,
        outerDiameterQ: 320_000,
      },
      sources: {
        lengthQ: { type: 'userInput' },
        innerDiameterQ: { type: 'userInput' },
        outerDiameterQ: { type: 'userInput' },
      },
    })
    expect('draftRevision' in staged && staged.draftRevision).toBeTruthy()
    const draftRevision = 'draftRevision' in staged ? staged.draftRevision! : 'draft-1'

    const csfp = computeCheckSetFingerprint({
      projectId: session.projectId,
      baseRevision: lease.baseRevision,
      draftRevision,
      modelFingerprint: 'fp-model',
      drawingFingerprint: 'fp-model',
      checks: [],
    })

    const commitHandler = handlers.get(IPC_CHANNELS.commitM3ApprovedDraft)!
    const res = await commitHandler(event, {
      projectId: session.projectId,
      baseRevision: lease.baseRevision,
      draftRevision,
      checkSetFingerprint: csfp,
      confirmationToken: 'confirm-token-ipc-1',
      requestId: 'commit-ipc-1',
    })

    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.value).toMatchObject({
        projectId: session.projectId,
        previousBaseRevision: lease.baseRevision,
        committedDraftRevision: draftRevision,
        checkSetFingerprint: csfp,
      })
    }
    expect(confirmM3).toHaveBeenCalledTimes(1)
    channels.disposeAll()
  })
})
