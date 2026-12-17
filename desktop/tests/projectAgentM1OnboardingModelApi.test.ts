import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SafeStorageStore } from '../main/keychain'
import { LocalM1Authority, type LocalM1Session } from '../main/project-agent/m1LocalAuthority'
import { M1InternalService } from '../main/project-agent/m1InternalService'
import { M1AgentRegistration } from '../main/project-agent/m1AgentRegistration'
import { installM1WorkbenchChannels } from '../main/project-agent/m1WorkbenchChannels'
import { RealModelRuntime } from '../main/realModelRuntime'
import { SenderGuard } from '../main/senderGuard'
import { IPC_CHANNELS as ipc } from '../shared/contracts'

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose()
})

function createStubFetch() {
  const seenMessages: Array<{ role: string; content: string }> = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.endsWith('/models')) {
      return new Response(JSON.stringify({ data: [{ id: 'onboarding-stub' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      messages: Array<{ role: string; content: string; tool_call_id?: string }>
      tools: Array<{ function: { name: string } }>
    }
    for (const msg of body.messages) {
      if (msg.role === 'user') seenMessages.push({ role: msg.role, content: msg.content })
    }
    const toolName = body.tools[0]!.function.name
    const toolReply = body.messages.findLast((row) => row.role === 'tool')
    const message = toolReply
      ? { content: JSON.parse(toolReply.content).challenge }
      : {
          content: null,
          tool_calls: [
            {
              id: 'call-probe-1',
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
  return { fetchImpl, seenMessages }
}

async function createOnboardingFixture(options: { bindSession?: boolean } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-m1-onboarding-'))
  cleanup.push(() => rm(root, { recursive: true, force: true }))
  const file = path.join(root, 'template.cunlian')
  await writeFile(file, 'formal')
  const fingerprint = createHash('sha256').update('formal').digest('hex')
  const boundSession: LocalM1Session | null = options.bindSession
    ? { projectId: 'bound-proj', sessionId: 'session-1', fingerprint, path: file }
    : null
  const sessionFor = (id: number) => (id === 1 ? boundSession : null)
  const frame = { url: 'file:///desktop.html', send: vi.fn() }
  const webContents = { id: 1, mainFrame: frame }
  const event = { sender: webContents, senderFrame: frame } as unknown as IpcMainInvokeEvent
  const guard = new SenderGuard()
  guard.register({ webContentsId: 1, isDestroyed: () => false, isAllowedFrameUrl: (url) => url === frame.url })
  const sender = { webContentsId: 1, isMainFrame: true, frameUrl: frame.url }
  const { fetchImpl, seenMessages } = createStubFetch()
  const authority = new LocalM1Authority({
    root: path.join(root, 'journal'),
    sessionFor,
    confirm: async () => 'approve',
    serviceFactory: (dir) => new M1InternalService(dir),
  })
  const runtime = new RealModelRuntime({
    rootDir: root,
    fetchImpl,
    keychain: new SafeStorageStore({
      filePath: path.join(root, 'keys.json'),
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (value) => Buffer.from(value),
        decryptString: (value) => value.toString(),
      },
    }),
  })
  type Handler = Parameters<Parameters<typeof installM1WorkbenchChannels>[0]['handle']>[1]
  const handlers = new Map<string, Handler>()
  installM1WorkbenchChannels(
    { handle: (key, handler) => { handlers.set(key, handler) } },
    {
      guard,
      sessionFor,
      authority,
      runtime,
      confirm: async () => 'approve',
      endpoint: async () => undefined,
      agents: new M1AgentRegistration({ home: root, platform: 'darwin', env: {}, systemPaths: [], systemAppsDir: null }),
      installInfo: () => { throw Error('LOCAL_ENDPOINT_UNAVAILABLE') },
      fetchImpl,
    },
  )
  cleanup.push(() => authority.revokeWindow(1))
  const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!(event, ...args)
  return {
    root,
    event,
    handlers,
    seenMessages,
    invoke,
    authorize: () =>
      authority.authorize(sender, { projectId: 'bound-proj', requestId: 'auth-1', requestGeneration: 1 }),
  }
}

describe('Onboarding Model API IPC without bound .cunlian file or readonly auth', () => {
  it('allows listM1ModelApiModels and testM1ModelApiConnection during onboarding with no bound file', async () => {
    const f = await createOnboardingFixture({ bindSession: false })
    const apiKey = 'sk-onboarding-test-key'

    const listed = await f.invoke(ipc.listM1ModelApiModels, {
      projectId: 'template-draft-1',
      requestId: 'list-1',
      scopeEpoch: 1,
      baseUrl: 'https://provider.example/v1',
      apiKey,
    })
    expect(listed).toEqual({
      ok: true,
      value: { models: ['onboarding-stub'], defaultModel: 'onboarding-stub' },
    })
    await expect(readFile(path.join(f.root, 'keys.json'))).rejects.toMatchObject({ code: 'ENOENT' })

    const tested = await f.invoke(ipc.testM1ModelApiConnection, {
      projectId: 'template-draft-1',
      requestId: 'test-1',
      scopeEpoch: 1,
      baseUrl: 'https://provider.example/v1',
      model: 'onboarding-stub',
      apiKey,
      contextPreview: true,
    })
    expect(tested).toMatchObject({
      ok: true,
      value: {
        availableModels: ['onboarding-stub'],
        selectedModel: 'onboarding-stub',
        toolCallSupported: true,
        toolRoundTripPassed: true,
        toolRoundTripName: 'm1_connection_probe',
      },
    })
    // Must not access or transmit any project context when unauthorized/unbound
    expect((tested as { ok: true; value: { sentContextSummary?: string } }).value.sentContextSummary).toBeUndefined()
    expect(f.seenMessages.every((m) => !m.content.includes('已授权项目摘要'))).toBe(true)
  })

  it('still validates URL, API key, model availability, and sender identity during onboarding', async () => {
    const f = await createOnboardingFixture({ bindSession: false })

    // Invalid non-loopback HTTP URL rejected
    expect(
      await f.invoke(ipc.listM1ModelApiModels, {
        projectId: 'template-draft-1',
        requestId: 'list-bad-url',
        scopeEpoch: 1,
        baseUrl: 'http://provider.example/v1',
        apiKey: 'sk-test',
      }),
    ).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST' } })

    expect(
      await f.invoke(ipc.testM1ModelApiConnection, {
        projectId: 'template-draft-1',
        requestId: 'test-bad-url',
        scopeEpoch: 1,
        baseUrl: 'http://provider.example/v1',
        model: 'onboarding-stub',
        apiKey: 'sk-test',
        contextPreview: false,
      }),
    ).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST' } })

    // Missing API key rejected
    expect(
      await f.invoke(ipc.testM1ModelApiConnection, {
        projectId: 'template-draft-1',
        requestId: 'test-no-key',
        scopeEpoch: 1,
        baseUrl: 'https://provider.example/v1',
        model: 'onboarding-stub',
        apiKey: '',
        contextPreview: false,
      }),
    ).toMatchObject({ ok: false, error: { code: 'INVALID_API_KEY' } })

    // Unavailable model rejected
    expect(
      await f.invoke(ipc.testM1ModelApiConnection, {
        projectId: 'template-draft-1',
        requestId: 'test-missing-model',
        scopeEpoch: 1,
        baseUrl: 'https://provider.example/v1',
        model: 'unknown-model',
        apiKey: 'sk-test',
        contextPreview: false,
      }),
    ).toMatchObject({ ok: false, error: { code: 'MODEL_UNAVAILABLE' } })

    // Forged subframe sender rejected
    const subframe = { ...f.event, senderFrame: {} } as IpcMainInvokeEvent
    expect(await f.handlers.get(ipc.testM1ModelApiConnection)!(subframe)).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN_SENDER' },
    })
  })

  it('uses authorized scoped M1ModelApi with context summary once a project is bound and authorized', async () => {
    const f = await createOnboardingFixture({ bindSession: true })
    await f.authorize()

    const tested = await f.invoke(ipc.testM1ModelApiConnection, {
      projectId: 'bound-proj',
      requestId: 'test-auth-1',
      scopeEpoch: 1,
      baseUrl: 'https://provider.example/v1',
      model: 'onboarding-stub',
      apiKey: 'sk-auth-key',
      contextPreview: true,
    })
    expect(tested).toMatchObject({
      ok: true,
      value: {
        selectedModel: 'onboarding-stub',
        toolRoundTripPassed: true,
        sentContextSummary: expect.stringContaining('"draftPresent":false'),
      },
    })
  })
})
