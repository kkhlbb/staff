import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess, SpawnOptions } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import {
  buildCliCommandArgs,
  buildCliPrompt,
  CliChatBridge,
  parseNdjsonLine,
} from '../main/project-agent/cliChatBridge'
import { m1ChatRequest } from '../shared/project-agent/m1-model-api'
import type { CliChatEvent } from '../shared/project-agent/m1-workbench'

function createFakeChild(pid = 4242) {
  const emitter = new EventEmitter() as ChildProcess & EventEmitter
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  Object.assign(emitter, {
    pid,
    stdout,
    stderr,
    kill: vi.fn(() => true),
  })
  return { child: emitter, stdout, stderr }
}

describe('CliChatBridge', () => {
  it('detects all 4 CLI engines across standard paths and reports missing ones with install hints', async () => {
    const existing = new Set([
      '/usr/local/bin/claude',
      '/Users/tester/.local/bin/agy',
      '/Users/tester/DSH/bin/dsh-run',
    ])
    const bridge = new CliChatBridge({
      platform: 'darwin',
      home: '/Users/tester',
      env: { PATH: '/usr/local/bin:/usr/bin' },
      accessImpl: async (file) => {
        if (!existing.has(file)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      },
      statImpl: async (file) => {
        if (!existing.has(file)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
        return { isFile: () => true, mtimeMs: 1000, size: 10 }
      },
    })

    const agents = await bridge.detectCliAgents()
    expect(agents).toHaveLength(4)
    expect(agents.find((a) => a.id === 'claude-code')).toMatchObject({
      installed: true,
      binaryPath: '/usr/local/bin/claude',
    })
    expect(agents.find((a) => a.id === 'antigravity')).toMatchObject({
      installed: true,
      binaryPath: '/Users/tester/.local/bin/agy',
    })
    expect(agents.find((a) => a.id === 'codex')).toMatchObject({
      installed: false,
      binaryPath: null,
    })
    expect(agents.find((a) => a.id === 'codex')?.installHint).toContain('codex')
    expect(agents.find((a) => a.id === 'dsh')).toMatchObject({
      installed: true,
      binaryPath: '/Users/tester/DSH/bin/dsh-run',
    })
  })

  it('builds structured context headers and exact CLI argv for all 4 adapters', () => {
    const prompt = buildCliPrompt({
      turnId: 't-1',
      engineId: 'claude-code',
      prompt: '将隔套长度改为 12.5mm',
      projectPath: '/tmp/work/spacer.cunlian',
      selectedObject: 'face:spacer-end-A',
      attachments: [{ name: 'taskbook.pdf', path: '/tmp/work/taskbook.pdf', kind: 'taskbook-pdf' }],
    })
    expect(prompt).toContain('/tmp/work/spacer.cunlian')
    expect(prompt).toContain('face:spacer-end-A')
    expect(prompt).toContain('taskbook-pdf: taskbook.pdf (/tmp/work/taskbook.pdf)')
    expect(prompt).toContain('cunlian-local')
    expect(prompt).toContain('describe_project')
    expect(prompt).toContain('import_step')
    expect(prompt).toContain('stage_change')
    expect(prompt).toContain('analyze_assembly_3d')
    expect(prompt).toContain('undo_draft')
    expect(prompt).toContain('read_taskbook')
    expect(prompt).toContain('NEVER call legacy window-lease tools (authorizeProject, acquireWriter, stageChange)')
    expect(prompt).toContain('never silently commit formal versions')
    expect(prompt).toContain('将隔套长度改为 12.5mm')

    expect(buildCliCommandArgs('claude-code', 'hello', null)).toEqual([
      '-p',
      'hello',
      '--output-format',
      'stream-json',
      '--verbose',
      '--allowedTools',
      'mcp__cunlian-local__*',
      '--allowedTools',
      'Read',
    ])
    expect(buildCliCommandArgs('claude-code', 'hello', 'sess-1')).toEqual([
      '-p',
      'hello',
      '--output-format',
      'stream-json',
      '--verbose',
      '--resume',
      'sess-1',
      '--allowedTools',
      'mcp__cunlian-local__*',
      '--allowedTools',
      'Read',
    ])
    const unsavedPrompt = buildCliPrompt({
      turnId: 't-unsaved',
      engineId: 'claude-code',
      prompt: '检查当前草稿',
      projectPath: null,
    })
    expect(unsavedPrompt).toContain('UNSAVED IN MEMORY')
    expect(buildCliCommandArgs('antigravity', 'hello', null)).toEqual([
      '-p',
      'hello',
      '--output-format',
      'stream-json',
      '--dangerously-skip-permissions',
    ])
    expect(buildCliCommandArgs('antigravity', 'hello', 'conv-2')).toEqual([
      '-p',
      'hello',
      '--output-format',
      'stream-json',
      '--dangerously-skip-permissions',
      '--conversation',
      'conv-2',
    ])
    expect(buildCliCommandArgs('codex', 'hello', null)).toEqual([
      'exec',
      '--skip-git-repo-check',
      '--dangerously-bypass-approvals-and-sandbox',
      '--json',
      'hello',
    ])
    expect(buildCliCommandArgs('codex', 'hello', 'thread-3')).toEqual([
      'exec',
      'resume',
      '--skip-git-repo-check',
      '--dangerously-bypass-approvals-and-sandbox',
      '--json',
      'thread-3',
      'hello',
    ])
    expect(buildCliCommandArgs('dsh', 'hello', null)).toEqual(['headless', 'hello'])
  })

  it('parses real Antigravity (agy) event/step_update/result NDJSON envelopes and enriches GUI PATH', () => {
    const state = { emittedText: false, emittedSessionId: null, emittedError: false }
    const initEvents = parseNdjsonLine(
      JSON.stringify({ event: 'init', conversation_id: 'conv-agy-1', init: { cwd: '/tmp' } }),
      'turn-agy',
      'antigravity',
      state,
    )
    expect(initEvents).toContainEqual({
      turnId: 'turn-agy',
      engineId: 'antigravity',
      type: 'session-id',
      sessionId: 'conv-agy-1',
    })

    const stepEvents = parseNdjsonLine(
      JSON.stringify({
        event: 'step_update',
        step_update: {
          conversation_id: 'conv-agy-1',
          step_index: 1,
          state: 'ACTIVE',
          step_type: 'agent_response',
          text_delta: '你好，已分析公差链。',
        },
      }),
      'turn-agy',
      'antigravity',
      state,
    )
    expect(stepEvents).toContainEqual({
      turnId: 'turn-agy',
      engineId: 'antigravity',
      type: 'text-delta',
      text: '你好，已分析公差链。',
    })

    const toolEvents = parseNdjsonLine(
      JSON.stringify({
        event: 'step_update',
        step_update: {
          conversation_id: 'conv-agy-1',
          step_index: 2,
          state: 'DONE',
          step_type: 'mcp_tool_call',
          tool_name: 'stage_change',
          summary: 'ok',
        },
      }),
      'turn-agy',
      'antigravity',
      state,
    )
    expect(toolEvents).toContainEqual({
      turnId: 'turn-agy',
      engineId: 'antigravity',
      type: 'tool-step',
      toolName: 'stage_change',
      toolStatus: 'done',
      toolSummary: 'ok',
    })

    // Result fallback when no prior text_delta was emitted
    const freshState = { emittedText: false, emittedSessionId: null, emittedError: false }
    const resEvents = parseNdjsonLine(
      JSON.stringify({
        event: 'result',
        result: { conversation_id: 'conv-agy-2', status: 'SUCCESS', response: 'OK\n' },
      }),
      'turn-agy-2',
      'antigravity',
      freshState,
    )
    expect(resEvents).toContainEqual({
      turnId: 'turn-agy-2',
      engineId: 'antigravity',
      type: 'text-delta',
      text: 'OK\n',
    })
  })

  it('streams claude-code NDJSON (session-id, text-delta, tool-step) and emits project-updated when .cunlian changes on disk', async () => {
    const { child, stdout } = createFakeChild(5150)
    let statCalls = 0
    const spawnCalls: Array<{ cmd: string; args: readonly string[]; opts: SpawnOptions }> = []

    const bridge = new CliChatBridge({
      platform: 'darwin',
      home: '/Users/tester',
      env: { PATH: '/usr/local/bin' },
      accessImpl: async (file) => {
        if (file !== '/usr/local/bin/claude') throw new Error('ENOENT')
      },
      statImpl: async (file) => {
        if (file === '/usr/local/bin/claude') return { isFile: () => true, mtimeMs: 1, size: 1 }
        if (file === '/tmp/demo/part.cunlian') {
          statCalls += 1
          return { isFile: () => true, mtimeMs: statCalls === 1 ? 1000 : 2000, size: statCalls === 1 ? 500 : 540 }
        }
        throw new Error('ENOENT')
      },
      spawnImpl: (cmd, args, opts) => {
        spawnCalls.push({ cmd, args, opts })
        return child
      },
    })

    const events: CliChatEvent[] = []
    const res = await bridge.sendCliChat(
      {
        turnId: 'turn-claude-1',
        engineId: 'claude-code',
        prompt: 'Update draft',
        projectPath: '/tmp/demo/part.cunlian',
      },
      (ev) => events.push(ev),
    )
    expect(res).toEqual({ ok: true, turnId: 'turn-claude-1' })
    expect(spawnCalls[0]?.cmd).toBe('/usr/local/bin/claude')

    stdout.write(JSON.stringify({ type: 'system', session_id: 'claude-sess-99' }) + '\n')
    stdout.write(
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [
            { type: 'text', text: '正在修改草稿…' },
            { type: 'tool_use', name: 'mcp__cunlian-local__stage_change', input: { operation: 'update_draft' } },
          ],
        },
      }) + '\n',
    )
    stdout.write(
      JSON.stringify({
        type: 'user',
        message: { content: [{ type: 'tool_result', name: 'mcp__cunlian-local__stage_change', content: 'ok' }] },
      }) + '\n',
    )
    stdout.end()
    child.emit('close', 0)

    await vi.waitFor(() => {
      expect(events.some((e) => e.type === 'done')).toBe(true)
    })

    expect(events).toEqual([
      { turnId: 'turn-claude-1', engineId: 'claude-code', type: 'session-id', sessionId: 'claude-sess-99' },
      { turnId: 'turn-claude-1', engineId: 'claude-code', type: 'text-delta', text: '正在修改草稿…' },
      {
        turnId: 'turn-claude-1',
        engineId: 'claude-code',
        type: 'tool-step',
        toolName: 'mcp__cunlian-local__stage_change',
        toolStatus: 'running',
        toolSummary: '{"operation":"update_draft"}',
      },
      {
        turnId: 'turn-claude-1',
        engineId: 'claude-code',
        type: 'tool-step',
        toolName: 'mcp__cunlian-local__stage_change',
        toolStatus: 'done',
        toolSummary: 'ok',
      },
      { turnId: 'turn-claude-1', engineId: 'claude-code', type: 'project-updated' },
      { turnId: 'turn-claude-1', engineId: 'claude-code', type: 'done' },
    ])
  })

  it('parses codex NDJSON events and dsh plain line-stream text', async () => {
    const codexFake = createFakeChild(6001)
    const dshFake = createFakeChild(6002)
    const bridge = new CliChatBridge({
      platform: 'darwin',
      home: '/Users/tester',
      env: { PATH: '/usr/local/bin' },
      accessImpl: async (file) => {
        if (file !== '/usr/local/bin/codex' && file !== '/Users/tester/DSH/bin/dsh-run') {
          throw new Error('ENOENT')
        }
      },
      statImpl: async () => ({ isFile: () => true, mtimeMs: 1, size: 1 }),
      spawnImpl: (cmd) => (cmd.endsWith('codex') ? codexFake.child : dshFake.child),
    })

    const codexEvents: CliChatEvent[] = []
    await bridge.sendCliChat(
      { turnId: 'turn-codex', engineId: 'codex', prompt: 'Check chain' },
      (e) => codexEvents.push(e),
    )
    codexFake.stdout.write(JSON.stringify({ type: 'thread.started', thread_id: 'thr-7' }) + '\n')
    codexFake.stdout.write(
      JSON.stringify({ type: 'item.started', item: { type: 'mcp_tool_call', tool: 'calc_chain' } }) + '\n',
    )
    codexFake.stdout.write(
      JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Chain passed.' } }) + '\n',
    )
    codexFake.stdout.end()
    codexFake.child.emit('close', 0)

    await vi.waitFor(() => expect(codexEvents.some((e) => e.type === 'done')).toBe(true))
    expect(codexEvents).toContainEqual({
      turnId: 'turn-codex',
      engineId: 'codex',
      type: 'session-id',
      sessionId: 'thr-7',
    })
    expect(codexEvents).toContainEqual({
      turnId: 'turn-codex',
      engineId: 'codex',
      type: 'tool-step',
      toolName: 'calc_chain',
      toolStatus: 'running',
      toolSummary: undefined,
    })
    expect(codexEvents).toContainEqual({
      turnId: 'turn-codex',
      engineId: 'codex',
      type: 'text-delta',
      text: 'Chain passed.',
    })

    const dshEvents: CliChatEvent[] = []
    await bridge.sendCliChat(
      { turnId: 'turn-dsh', engineId: 'dsh', prompt: 'Inspect' },
      (e) => dshEvents.push(e),
    )
    dshFake.stdout.write('Line 1\n')
    dshFake.stdout.write('Line 2\n')
    dshFake.stdout.end()
    dshFake.child.emit('close', 0)

    await vi.waitFor(() => expect(dshEvents.some((e) => e.type === 'done')).toBe(true))
    expect(dshEvents.filter((e) => e.type === 'text-delta').map((e) => e.text)).toEqual([
      'Line 1\n',
      'Line 2\n',
    ])
  })

  it('stops active turns cleanly using process-group SIGTERM on POSIX and taskkill on Windows', async () => {
    const posixFake = createFakeChild(7777)
    const killGroup = vi.fn()
    const posixBridge = new CliChatBridge({
      platform: 'darwin',
      home: '/Users/tester',
      env: { PATH: '/usr/local/bin' },
      accessImpl: async (file) => {
        if (file !== '/usr/local/bin/claude') throw new Error('ENOENT')
      },
      statImpl: async () => ({ isFile: () => true, mtimeMs: 1, size: 1 }),
      spawnImpl: () => posixFake.child,
      killProcessGroup: killGroup,
    })

    await posixBridge.sendCliChat({ turnId: 'stop-me', engineId: 'claude-code', prompt: 'run' }, () => {})
    expect(await posixBridge.stopCliChat('stop-me')).toEqual({ ok: true })
    expect(killGroup).toHaveBeenCalledWith(-7777, 'SIGTERM')
    expect(await posixBridge.stopCliChat('stop-me')).toEqual({ ok: false })

    const winFake = createFakeChild(8888)
    const winSpawns: Array<{ cmd: string; args: readonly string[] }> = []
    const winBridge = new CliChatBridge({
      platform: 'win32',
      home: 'C:\\Users\\tester',
      env: { PATH: 'C:\\tools' },
      accessImpl: async (file) => {
        if (!file.endsWith('claude.exe')) throw new Error('ENOENT')
      },
      statImpl: async () => ({ isFile: () => true, mtimeMs: 1, size: 1 }),
      spawnImpl: (cmd, args) => {
        winSpawns.push({ cmd, args })
        return winFake.child
      },
    })

    await winBridge.sendCliChat({ turnId: 'win-stop', engineId: 'claude-code', prompt: 'run' }, () => {})
    expect(await winBridge.stopCliChat('win-stop')).toEqual({ ok: true })
    expect(winSpawns).toContainEqual({
      cmd: 'taskkill',
      args: ['/pid', '8888', '/T', '/F'],
    })
  })

  it('accepts optional fileAttachments in m1ChatRequest schema', () => {
    const parsed = m1ChatRequest.safeParse({
      projectId: 'proj-1',
      requestId: 'req-1',
      scopeEpoch: 1,
      writerEpoch: 0,
      prompt: '请分析附件中的任务书',
      attachments: [],
      selectedObject: null,
      history: [],
      fileAttachments: [
        { name: 'taskbook.pdf', path: '/tmp/taskbook.pdf', kind: 'taskbook-pdf' },
        { name: 'housing.step', kind: 'step' },
      ],
    })
    expect(parsed.success).toBe(true)
  })
})
