import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { face, model, part } from '../../src/core/solver/test/fixture'
import { createSampleSnapshot } from '../../src/project-file/__fixtures__/sampleProjectFile'
import { encodeProjectFile } from '../../src/project-file/codec'
import { SafeStorageStore } from '../main/keychain'
import { resetFeatureFlagsForTests, setFeature3dAssemblyM1 } from '../main/featureFlags'
import { M1AgentRegistration } from '../main/project-agent/m1AgentRegistration'
import { M1InternalService } from '../main/project-agent/m1InternalService'
import { LocalM1Authority, type LocalM1Session } from '../main/project-agent/m1LocalAuthority'
import { installM1WorkbenchChannels } from '../main/project-agent/m1WorkbenchChannels'
import { installM2PreviewChannels } from '../main/project-agent/m2/channels'
import { RealModelRuntime } from '../main/realModelRuntime'
import { SenderGuard } from '../main/senderGuard'
import { IPC_CHANNELS as ipc } from '../shared/contracts'
import type { M1ModelResult } from '../shared/project-agent/m1-model-api'
import type { M1ConnectionStatusSnapshot, M1TakeoverResult } from '../shared/project-agent/m1-workbench'
import type { M2Result } from '../shared/project-agent/m2-preview'
import {
  computeCheckSetFingerprint,
  type M3CommitApprovedDraftResult,
  type M3OpenExternalProjectResult,
} from '../shared/project-agent/m3-lifecycle'

const cleanups: (() => unknown)[] = []
afterEach(async () => {
  vi.unstubAllEnvs()
  resetFeatureFlagsForTests()
  for (const dispose of cleanups.splice(0).reverse()) {
    await dispose()
  }
})

function createMockModelFetch() {
  const seenUserMessages: string[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.endsWith('/models')) {
      return new Response(JSON.stringify({ data: [{ id: 'lifecycle-stub-model' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      messages: Array<{ role: string; content: string; tool_call_id?: string }>
      tools: Array<{ function: { name: string } }>
    }
    for (const msg of body.messages) {
      if (msg.role === 'user') seenUserMessages.push(msg.content)
    }
    const toolName = body.tools[0]!.function.name
    const toolReply = body.messages.findLast((row) => row.role === 'tool')
    const message = toolReply
      ? { content: JSON.parse(toolReply.content).challenge }
      : {
          content: null,
          tool_calls: [
            {
              id: 'call-lifecycle-probe',
              type: 'function',
              function: { name: toolName, arguments: '{}' },
            },
          ],
        }
    return new Response(JSON.stringify({ choices: [{ message }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  return { fetchImpl, seenUserMessages }
}

async function createNonMountingPlateAssemblyFile(root: string): Promise<{
  projectId: string
  filePath: string
  fingerprint: string
}> {
  const snapshot = await createSampleSnapshot()
  const assembly3d = model(
    [part('housing'), part('cover')],
    [
      face('seat', 'housing', [0, 0, 0], [0, 0, 1]),
      face('mount', 'cover', [0, 0, 10], [0, 0, -1]),
    ],
  )
  const attachmentBytes = Buffer.from('ISO-10303-21;\nEND-ISO-10303-21;')
  const attachmentSha256 = createHash('sha256').update(attachmentBytes).digest('hex')
  const project = {
    ...snapshot.project,
    assembly3d,
    stepAttachments: [{ id: 'step-a', fileName: 'housing-assembly.step', blobKey: 'step-blob' }],
  }
  const encoded = await encodeProjectFile({
    ...snapshot,
    project,
    fileRevisions: snapshot.fileRevisions.map((rev) => ({ ...rev, project })),
    blobs: [
      ...snapshot.blobs,
      { blobKey: 'step-blob', projectId: project.id, sha256: attachmentSha256, byteSize: attachmentBytes.length },
    ],
    attachments: [...snapshot.attachments, { blobKey: 'step-blob', bytes: attachmentBytes }],
  })
  if (!encoded.ok) {
    throw new Error(`Failed to encode assembly .cunlian fixture: ${JSON.stringify(encoded.error)}`)
  }
  const filePath = path.join(root, 'housing-assembly-3d.cunlian')
  await writeFile(filePath, encoded.value.bytes)
  const fingerprint = createHash('sha256').update(encoded.value.bytes).digest('hex')
  return { projectId: project.id, filePath, fingerprint }
}

function makeUserAttestation(fieldPath: string, statement: string) {
  return {
    kind: 'user-attestation' as const,
    actorId: 'engineer-1',
    at: '2026-12-01T00:00:00.000Z',
    sessionSeq: 1,
    sessionLabel: 'desktop-lifecycle',
    statement,
    fieldPath,
  }
}

async function createFullLifecycleFixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'cunlian-full-lifecycle-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  setFeature3dAssemblyM1(true)

  let boundSession: LocalM1Session | null = null
  const sessionFor = (windowId: number) => (windowId === 1 ? boundSession : null)

  const frame = { url: 'file:///desktop.html', send: vi.fn() }
  const webContents = { id: 1, mainFrame: frame }
  const event = { sender: webContents, senderFrame: frame } as unknown as IpcMainInvokeEvent
  const sender = { webContentsId: 1, isMainFrame: true, frameUrl: frame.url }

  const guard = new SenderGuard()
  guard.register({
    webContentsId: 1,
    isDestroyed: () => false,
    isAllowedFrameUrl: (url) => url === frame.url,
  })

  const { fetchImpl, seenUserMessages } = createMockModelFetch()
  const keyFilePath = path.join(root, 'mock-keys.json')
  const runtime = new RealModelRuntime({
    rootDir: root,
    fetchImpl,
    keychain: new SafeStorageStore({
      filePath: keyFilePath,
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (value) => Buffer.from(value, 'utf8'),
        decryptString: (value) => value.toString('utf8'),
      },
    }),
  })

  const authority = new LocalM1Authority({
    root: path.join(root, 'journal'),
    sessionFor,
    confirm: async () => 'approve',
    serviceFactory: (dir) => new M1InternalService(dir),
  })
  cleanups.push(() => authority.revokeWindow(1))

  type AnyHandler = (e: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>
  const handlers = new Map<string, AnyHandler>()
  const ipcRegistry = {
    handle: (channel: string, handler: AnyHandler) => {
      handlers.set(channel, handler)
    },
  }

  const m1Channels = installM1WorkbenchChannels(ipcRegistry, {
    guard,
    sessionFor,
    authority,
    runtime,
    confirm: async () => 'approve',
    endpoint: async () => undefined,
    agents: new M1AgentRegistration({ home: root, platform: 'darwin', env: {} }),
    installInfo: () => {
      throw new Error('LOCAL_ENDPOINT_UNAVAILABLE')
    },
    fetchImpl,
  })

  const confirmM3 = vi.fn(async () => true)
  const m2Channels = installM2PreviewChannels(ipcRegistry, {
    guard,
    authority,
    sources: () => [],
    sessionFor,
    draftRoot: path.join(root, 'm2-drafts'),
    eventForWindow: (windowId) => (windowId === 1 ? event : null),
    scopeEpoch: (windowId) => m1Channels.scopeEpoch(windowId),
    confirmM3,
  })
  cleanups.push(() => m2Channels.disposeAll())

  const invoke = <T>(channel: string, ...args: unknown[]) =>
    handlers.get(channel)!(event, ...args) as Promise<T>

  return {
    root,
    keyFilePath,
    sender,
    authority,
    confirmM3,
    seenUserMessages,
    invoke,
    bindSession(session: LocalM1Session | null) {
      boundSession = session
    },
  }
}

describe('Project Agent full desktop lifecycle (M1WorkbenchChannels + M1InternalService + M2Pipeline + M2Channels)', () => {
  it('completes onboarding -> 3D assembly bind & readonly auth -> writerEpoch enforcement -> generic M2/M3 formal commit', async () => {
    const f = await createFullLifecycleFixture()

    // -----------------------------------------------------------------------
    // Step 1: Onboarding before any .cunlian file is bound
    // -----------------------------------------------------------------------
    const listed = await f.invoke<M1ModelResult<{ models: string[]; defaultModel: string | null }>>(
      ipc.listM1ModelApiModels,
      {
        projectId: 'onboarding-unbound',
        requestId: 'req-list-1',
        scopeEpoch: 1,
        baseUrl: 'https://provider.example/v1',
        apiKey: 'sk-onboarding-lifecycle',
      },
    )
    expect(listed).toEqual({
      ok: true,
      value: { models: ['lifecycle-stub-model'], defaultModel: 'lifecycle-stub-model' },
    })
    // Listing models must not persist credentials
    await expect(readFile(f.keyFilePath)).rejects.toMatchObject({ code: 'ENOENT' })

    const tested = await f.invoke<
      M1ModelResult<{
        availableModels: string[]
        selectedModel: string
        toolCallSupported: boolean
        toolRoundTripPassed: boolean
        toolRoundTripName: string
        sentContextSummary?: string
      }>
    >(ipc.testM1ModelApiConnection, {
      projectId: 'onboarding-unbound',
      requestId: 'req-test-1',
      scopeEpoch: 1,
      baseUrl: 'https://provider.example/v1',
      model: 'lifecycle-stub-model',
      apiKey: 'sk-onboarding-lifecycle',
      contextPreview: true,
    })
    expect(tested).toMatchObject({
      ok: true,
      value: {
        availableModels: ['lifecycle-stub-model'],
        selectedModel: 'lifecycle-stub-model',
        toolCallSupported: true,
        toolRoundTripPassed: true,
        toolRoundTripName: 'm1_connection_probe',
      },
    })
    if (tested.ok) {
      expect(tested.value.sentContextSummary).toBeUndefined()
    }
    expect(f.seenUserMessages.every((msg) => !msg.includes('已授权项目摘要'))).toBe(true)

    // Unbound state cannot read project files or external activities
    const unboundActivities = await f.invoke<M1ModelResult<unknown>>(ipc.getM1ExternalActivities, {
      projectId: 'onboarding-unbound',
      scopeEpoch: 1,
    })
    expect(unboundActivities).toMatchObject({ ok: false, error: { code: 'AUTH_REQUIRED' } })

    const unboundStatus = await f.invoke<M1ModelResult<M1ConnectionStatusSnapshot>>(ipc.getM1ConnectionStatus, {
      projectId: 'onboarding-unbound',
      scopeEpoch: 1,
    })
    expect(unboundStatus).toMatchObject({ ok: false, error: { code: 'AUTH_REQUIRED' } })

    // -----------------------------------------------------------------------
    // Step 2: Bind a non-mounting-plate 3D/assembly .cunlian session -> readonly auth -> writerEpoch === 0
    // -----------------------------------------------------------------------
    const assemblyFile = await createNonMountingPlateAssemblyFile(f.root)
    const session: LocalM1Session = {
      projectId: assemblyFile.projectId,
      sessionId: 'sess-assembly-3d',
      path: assemblyFile.filePath,
      fingerprint: assemblyFile.fingerprint,
    }
    f.bindSession(session)

    await f.authority.authorize(f.sender, {
      projectId: session.projectId,
      requestId: 'native-readonly-auth-1',
      requestGeneration: 1,
    })

    const readonlyStatus = await f.invoke<M1ModelResult<M1ConnectionStatusSnapshot>>(ipc.getM1ConnectionStatus, {
      projectId: session.projectId,
      scopeEpoch: 1,
    })
    expect(readonlyStatus).toMatchObject({
      ok: true,
      value: {
        projectId: session.projectId,
        authorizationState: 'authorized-readonly',
        writerEpoch: 0,
        draftRevision: null,
      },
    })

    const caller = await f.authority.resolve(f.sender, session)
    expect(caller).not.toBeNull()
    const initialCut = await f.authority.workbenchCut(session, caller!)
    expect(initialCut.snapshot.writerEpoch).toBe(0)
    expect(initialCut.snapshot.writerOccupied).toBe(false)
    expect(initialCut.snapshot.draftRevision).toBeNull()
    initialCut.seal()

    // Staging before acquiring writer lease must be rejected with WRITER_REVOKED
    const datumPayloadBase = {
      projectId: session.projectId,
      baseRevision: session.fingerprint,
      expectedDraftRevision: null as string | null,
      items: [
        {
          value: { id: 'datum-a', label: 'A', featureId: 'seat' },
          evidence: [makeUserAttestation('/datums/0', '主基准面 A 位于底座平面 seat')],
        },
      ],
    }
    const beforeWriterDatum = await f.invoke<M2Result<unknown>>(ipc.gdt, 'stage_datum', {
      ...datumPayloadBase,
      expectedWriterEpoch: 0,
      idempotencyKey: 'datum-before-writer',
    })
    expect(beforeWriterDatum).toMatchObject({ ok: false, error: { code: 'WRITER_REVOKED' } })

    // -----------------------------------------------------------------------
    // Step 3: Acquire/take over writer lease -> writerEpoch === 1 -> epoch guard + datum/GD&T/physics staging
    // -----------------------------------------------------------------------
    const takeover = await f.invoke<M1ModelResult<M1TakeoverResult>>(ipc.takeoverM1Draft, {
      projectId: session.projectId,
      requestId: 'takeover-req-1',
      previousScopeEpoch: 1,
      nextScopeEpoch: 2,
      targetSource: 'model-api',
      draftRevision: null,
    })
    expect(takeover).toEqual({
      ok: true,
      value: {
        projectId: session.projectId,
        draftRevision: null,
        writerEpoch: 1,
        scopeEpoch: 2,
        writerOwner: 'model-api',
        revokedPreviousWriter: true,
      },
    })

    // Stale writerEpoch: 0 and mismatched writerEpoch: 2 are rejected with WRITER_REVOKED
    const staleEpochDatum = await f.invoke<M2Result<unknown>>(ipc.gdt, 'stage_datum', {
      ...datumPayloadBase,
      expectedWriterEpoch: 0,
      idempotencyKey: 'datum-stale-epoch-0',
    })
    expect(staleEpochDatum).toMatchObject({ ok: false, error: { code: 'WRITER_REVOKED' } })

    const futureEpochDatum = await f.invoke<M2Result<unknown>>(ipc.gdt, 'stage_datum', {
      ...datumPayloadBase,
      expectedWriterEpoch: 2,
      idempotencyKey: 'datum-future-epoch-2',
    })
    expect(futureEpochDatum).toMatchObject({ ok: false, error: { code: 'WRITER_REVOKED' } })

    // Active writerEpoch: 1 succeeds for datum staging
    const stagedDatum = await f.invoke<M2Result<{ projectId: string; draftRevision: string; warnings: unknown[] }>>(
      ipc.gdt,
      'stage_datum',
      {
        ...datumPayloadBase,
        expectedWriterEpoch: 1,
        idempotencyKey: 'datum-active-epoch-1',
      },
    )
    expect(stagedDatum).toMatchObject({
      ok: true,
      value: {
        projectId: session.projectId,
        draftRevision: expect.any(String),
      },
    })
    if (!stagedDatum.ok) throw new Error('Expected stage_datum to succeed')
    const draftAfterDatum = stagedDatum.value.draftRevision

    // Stale / mismatched writerEpoch rejected on GD&T staging as well
    const gdtPayloadBase = {
      projectId: session.projectId,
      baseRevision: session.fingerprint,
      expectedDraftRevision: draftAfterDatum,
      items: [
        {
          value: {
            id: 'gdt-parallel-1',
            featureId: 'mount',
            kind: 'parallelism' as const,
            toleranceQ: 50,
            datumIds: ['datum-a'],
          },
          evidence: [makeUserAttestation('/gdt/0', '顶面 mount 相对基准 A 平行度 0.05 mm')],
        },
      ],
    }
    expect(
      await f.invoke<M2Result<unknown>>(ipc.gdt, 'stage_gdt', {
        ...gdtPayloadBase,
        expectedWriterEpoch: 0,
        idempotencyKey: 'gdt-stale-epoch-0',
      }),
    ).toMatchObject({ ok: false, error: { code: 'WRITER_REVOKED' } })
    expect(
      await f.invoke<M2Result<unknown>>(ipc.gdt, 'stage_gdt', {
        ...gdtPayloadBase,
        expectedWriterEpoch: 2,
        idempotencyKey: 'gdt-future-epoch-2',
      }),
    ).toMatchObject({ ok: false, error: { code: 'WRITER_REVOKED' } })

    // Active writerEpoch: 1 succeeds for GD&T staging
    const stagedGdt = await f.invoke<M2Result<{ projectId: string; draftRevision: string; warnings: unknown[] }>>(
      ipc.gdt,
      'stage_gdt',
      {
        ...gdtPayloadBase,
        expectedWriterEpoch: 1,
        idempotencyKey: 'gdt-active-epoch-1',
      },
    )
    expect(stagedGdt).toMatchObject({
      ok: true,
      value: {
        projectId: session.projectId,
        draftRevision: expect.any(String),
      },
    })
    if (!stagedGdt.ok) throw new Error('Expected stage_gdt to succeed')
    const draftAfterGdt = stagedGdt.value.draftRevision

    // Stale / mismatched writerEpoch rejected on physics staging
    const physicsPayloadBase = {
      projectId: session.projectId,
      baseRevision: session.fingerprint,
      expectedDraftRevision: draftAfterGdt,
      physics: {
        enabled: true,
        materials: [
          {
            partId: 'housing',
            name: '6061-T6 Aluminum',
            youngsModulusMpa: 68900,
            poissonRatio: 0.33,
            thermalExpansionPerK: 23.6e-6,
            deltaTemperatureK: 20,
          },
        ],
      },
      evidenceByField: {
        '/materials/0': [makeUserAttestation('/materials/0', '壳体采用 6061-T6 铝合金')],
      },
    }
    expect(
      await f.invoke<M2Result<unknown>>(ipc.gdt, 'stage_physics', {
        ...physicsPayloadBase,
        expectedWriterEpoch: 0,
        idempotencyKey: 'physics-stale-epoch-0',
      }),
    ).toMatchObject({ ok: false, error: { code: 'WRITER_REVOKED' } })
    expect(
      await f.invoke<M2Result<unknown>>(ipc.gdt, 'stage_physics', {
        ...physicsPayloadBase,
        expectedWriterEpoch: 2,
        idempotencyKey: 'physics-future-epoch-2',
      }),
    ).toMatchObject({ ok: false, error: { code: 'WRITER_REVOKED' } })

    // Active writerEpoch: 1 succeeds for physics staging
    const stagedPhysics = await f.invoke<M2Result<{ projectId: string; draftRevision: string; physics: unknown }>>(
      ipc.gdt,
      'stage_physics',
      {
        ...physicsPayloadBase,
        expectedWriterEpoch: 1,
        idempotencyKey: 'physics-active-epoch-1',
      },
    )
    expect(stagedPhysics).toMatchObject({
      ok: true,
      value: {
        projectId: session.projectId,
        draftRevision: expect.any(String),
        physics: expect.objectContaining({ enabled: true }),
      },
    })
    if (!stagedPhysics.ok) throw new Error('Expected stage_physics to succeed')
    const approvedDraftRevision = stagedPhysics.value.draftRevision

    // -----------------------------------------------------------------------
    // Step 4: Commit the approved draft via M2Pipeline / M2Channels (commitGeneric)
    // -----------------------------------------------------------------------
    const initialBaseRevision = session.fingerprint
    const validFingerprint = computeCheckSetFingerprint({
      projectId: session.projectId,
      baseRevision: initialBaseRevision,
      draftRevision: approvedDraftRevision,
      modelFingerprint: session.fingerprint,
      drawingFingerprint: session.fingerprint,
      checks: [],
    })

    // Invalid checkSetFingerprint is rejected before confirmation
    const badFingerprintRes = await f.invoke<M2Result<M3CommitApprovedDraftResult>>(ipc.commitM3ApprovedDraft, {
      projectId: session.projectId,
      baseRevision: initialBaseRevision,
      draftRevision: approvedDraftRevision,
      checkSetFingerprint: 'not-a-valid-sha256-fingerprint',
      confirmationToken: 'confirm-tok-bad-fp',
      requestId: 'commit-bad-fp',
    })
    expect(badFingerprintRes).toMatchObject({ ok: false, error: { code: 'FINGERPRINT_MISMATCH' } })
    expect(f.confirmM3).not.toHaveBeenCalled()

    // Mismatched baseRevision is rejected before confirmation
    const badBaseRes = await f.invoke<M2Result<M3CommitApprovedDraftResult>>(ipc.commitM3ApprovedDraft, {
      projectId: session.projectId,
      baseRevision: 'formal-nonexistent-base',
      draftRevision: approvedDraftRevision,
      checkSetFingerprint: validFingerprint,
      confirmationToken: 'confirm-tok-bad-base',
      requestId: 'commit-bad-base',
    })
    expect(badBaseRes).toMatchObject({ ok: false, error: { code: 'BASE_REVISION_CONFLICT' } })
    expect(f.confirmM3).not.toHaveBeenCalled()

    // Valid generic commit succeeds (first formal version)
    const firstCommit = await f.invoke<M2Result<M3CommitApprovedDraftResult>>(ipc.commitM3ApprovedDraft, {
      projectId: session.projectId,
      baseRevision: initialBaseRevision,
      draftRevision: approvedDraftRevision,
      checkSetFingerprint: validFingerprint,
      confirmationToken: 'confirm-tok-v1',
      requestId: 'commit-v1',
    })
    expect(firstCommit).toMatchObject({
      ok: true,
      value: {
        projectId: session.projectId,
        previousBaseRevision: initialBaseRevision,
        committedDraftRevision: approvedDraftRevision,
        checkSetFingerprint: validFingerprint,
        nextDraftRevision: null,
      },
    })
    if (!firstCommit.ok) throw new Error('Expected first generic commit to succeed')
    const formalV1 = firstCommit.value.committedRevision
    expect(formalV1).toMatch(/^formal-/)
    expect(f.confirmM3).toHaveBeenCalledTimes(1)

    // Stage a real second draft change with active writerEpoch: 1
    const stagedPhysicsV2 = await f.invoke<M2Result<{ projectId: string; draftRevision: string; physics: unknown }>>(
      ipc.gdt,
      'stage_physics',
      {
        ...physicsPayloadBase,
        expectedDraftRevision: approvedDraftRevision,
        expectedWriterEpoch: 1,
        idempotencyKey: 'physics-v2-epoch-1',
        physics: {
          enabled: true,
          materials: [
            {
              partId: 'housing',
              name: '7075-T6 Aluminum',
              youngsModulusMpa: 71700,
              poissonRatio: 0.33,
              thermalExpansionPerK: 23.4e-6,
              deltaTemperatureK: 25,
            },
          ],
        },
      },
    )
    expect(stagedPhysicsV2.ok).toBe(true)
    if (!stagedPhysicsV2.ok) throw new Error('Expected second stage_physics to succeed')
    const secondDraftRevision = stagedPhysicsV2.value.draftRevision
    expect(secondDraftRevision).not.toBe(approvedDraftRevision)

    // Subsequent commit with stale baseRevision (initialBaseRevision) is rejected
    const staleSecondBase = await f.invoke<M2Result<M3CommitApprovedDraftResult>>(ipc.commitM3ApprovedDraft, {
      projectId: session.projectId,
      baseRevision: initialBaseRevision,
      draftRevision: secondDraftRevision,
      checkSetFingerprint: computeCheckSetFingerprint({
        projectId: session.projectId,
        baseRevision: initialBaseRevision,
        draftRevision: secondDraftRevision,
        modelFingerprint: session.fingerprint,
        drawingFingerprint: session.fingerprint,
        checks: [],
      }),
      confirmationToken: 'confirm-tok-stale-v2',
      requestId: 'commit-stale-v2',
    })
    expect(staleSecondBase).toMatchObject({ ok: false, error: { code: 'BASE_REVISION_CONFLICT' } })

    // Second valid generic commit with baseRevision === formalV1 increments formal versions cleanly
    const secondFingerprint = computeCheckSetFingerprint({
      projectId: session.projectId,
      baseRevision: formalV1,
      draftRevision: secondDraftRevision,
      modelFingerprint: session.fingerprint,
      drawingFingerprint: session.fingerprint,
      checks: [],
    })
    const secondCommit = await f.invoke<M2Result<M3CommitApprovedDraftResult>>(ipc.commitM3ApprovedDraft, {
      projectId: session.projectId,
      baseRevision: formalV1,
      draftRevision: secondDraftRevision,
      checkSetFingerprint: secondFingerprint,
      confirmationToken: 'confirm-tok-v2',
      requestId: 'commit-v2',
    })
    expect(secondCommit).toMatchObject({
      ok: true,
      value: {
        projectId: session.projectId,
        previousBaseRevision: formalV1,
        committedDraftRevision: secondDraftRevision,
        checkSetFingerprint: secondFingerprint,
        nextDraftRevision: null,
      },
    })
    if (!secondCommit.ok) throw new Error('Expected second generic commit to succeed')
    const formalV2 = secondCommit.value.committedRevision
    expect(formalV2).toMatch(/^formal-/)
    expect(formalV2).not.toBe(formalV1)
    expect(f.confirmM3).toHaveBeenCalledTimes(2)

    // Restoring project state via M2/M3 openExternalProjectResult reflects both formal versions cleanly
    const reopened = await f.invoke<M2Result<M3OpenExternalProjectResult>>(ipc.openExternalProjectResult, {
      projectId: session.projectId,
      requestId: 'reopen-v2',
    })
    expect(reopened.ok).toBe(true)
    if (reopened.ok) {
      const formalVersions = reopened.value.formalVersions ?? []
      expect(reopened.value.baseRevision).toBe(formalV2)
      expect(formalVersions).toHaveLength(2)
      expect(formalVersions.map((v) => v.revision)).toEqual([formalV1, formalV2])
      expect(formalVersions[0]?.isCurrent).toBe(false)
      expect(formalVersions[1]?.isCurrent).toBe(true)
    }
  })

  it('rejects readonly commit with WRITER_REVOKED, rejects mismatched draftRevision, and replays generic commit idempotently', async () => {
    const f = await createFullLifecycleFixture()
    const assemblyFile = await createNonMountingPlateAssemblyFile(f.root)
    const session: LocalM1Session = {
      projectId: assemblyFile.projectId,
      sessionId: 'sess-assembly-guard',
      path: assemblyFile.filePath,
      fingerprint: assemblyFile.fingerprint,
    }
    f.bindSession(session)

    await f.authority.authorize(f.sender, {
      projectId: session.projectId,
      requestId: 'native-readonly-auth-guard',
      requestGeneration: 1,
    })

    // Readonly window without writer lease cannot commit
    const readonlyCommit = await f.invoke<M2Result<M3CommitApprovedDraftResult>>(ipc.commitM3ApprovedDraft, {
      projectId: session.projectId,
      baseRevision: session.fingerprint,
      draftRevision: 'draft-readonly',
      checkSetFingerprint: computeCheckSetFingerprint({
        projectId: session.projectId,
        baseRevision: session.fingerprint,
        draftRevision: 'draft-readonly',
        modelFingerprint: session.fingerprint,
        drawingFingerprint: session.fingerprint,
        checks: [],
      }),
      confirmationToken: 'tok-readonly',
      requestId: 'req-readonly',
    })
    expect(readonlyCommit).toMatchObject({ ok: false, error: { code: 'WRITER_REVOKED' } })
    expect(f.confirmM3).not.toHaveBeenCalled()

    // Acquire writer lease (writerEpoch: 0 -> 1) and stage a datum
    const takeover = await f.invoke<M1ModelResult<M1TakeoverResult>>(ipc.takeoverM1Draft, {
      projectId: session.projectId,
      requestId: 'takeover-guard',
      previousScopeEpoch: 1,
      nextScopeEpoch: 2,
      targetSource: 'model-api',
      draftRevision: null,
    })
    expect(takeover).toMatchObject({ ok: true, value: { writerEpoch: 1 } })

    const staged = await f.invoke<M2Result<{ projectId: string; draftRevision: string }>>(ipc.gdt, 'stage_datum', {
      projectId: session.projectId,
      baseRevision: session.fingerprint,
      expectedDraftRevision: null,
      expectedWriterEpoch: 1,
      idempotencyKey: 'datum-guard-1',
      items: [
        {
          value: { id: 'datum-a', label: 'A', featureId: 'seat' },
          evidence: [makeUserAttestation('/datums/0', '基准 A')],
        },
      ],
    })
    expect(staged.ok).toBe(true)
    if (!staged.ok) throw new Error('Expected stage_datum to succeed')
    const draftRevision = staged.value.draftRevision

    // Forged draftRevision not matching M1InternalService's active draft is rejected
    const forgedDraftCommit = await f.invoke<M2Result<M3CommitApprovedDraftResult>>(ipc.commitM3ApprovedDraft, {
      projectId: session.projectId,
      baseRevision: session.fingerprint,
      draftRevision: 'forged-draft-revision',
      checkSetFingerprint: computeCheckSetFingerprint({
        projectId: session.projectId,
        baseRevision: session.fingerprint,
        draftRevision: 'forged-draft-revision',
        modelFingerprint: session.fingerprint,
        drawingFingerprint: session.fingerprint,
        checks: [],
      }),
      confirmationToken: 'tok-forged-draft',
      requestId: 'req-forged-draft',
    })
    expect(forgedDraftCommit).toMatchObject({ ok: false, error: { code: 'FINGERPRINT_MISMATCH' } })
    expect(f.confirmM3).not.toHaveBeenCalled()

    // Valid commit succeeds once, and idempotent replay returns same result without re-prompting
    const commitRequest = {
      projectId: session.projectId,
      baseRevision: session.fingerprint,
      draftRevision,
      checkSetFingerprint: computeCheckSetFingerprint({
        projectId: session.projectId,
        baseRevision: session.fingerprint,
        draftRevision,
        modelFingerprint: session.fingerprint,
        drawingFingerprint: session.fingerprint,
        checks: [],
      }),
      confirmationToken: 'tok-idempotent-1',
      requestId: 'req-idempotent-1',
    }
    const first = await f.invoke<M2Result<M3CommitApprovedDraftResult>>(ipc.commitM3ApprovedDraft, commitRequest)
    expect(first.ok).toBe(true)
    expect(f.confirmM3).toHaveBeenCalledTimes(1)

    const replay = await f.invoke<M2Result<M3CommitApprovedDraftResult>>(ipc.commitM3ApprovedDraft, commitRequest)
    expect(replay).toEqual(first)
    expect(f.confirmM3).toHaveBeenCalledTimes(1)
  })
})
