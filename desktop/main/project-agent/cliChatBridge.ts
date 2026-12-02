import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { constants as fsConstants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import type {
  CliAgentDetection,
  CliChatEvent,
  CliChatRequest,
  CliChatSendResult,
  CliEngineId,
} from '../../shared/project-agent/m1-workbench'

export interface CliFileStat {
  mtimeMs: number
  size: number
}

export interface CliChatBridgeDeps {
  platform?: NodeJS.Platform
  home?: string
  env?: NodeJS.ProcessEnv
  cwd?: string
  spawnImpl?: (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess
  killProcessGroup?: (pid: number, signal: NodeJS.Signals) => void
  accessImpl?: (filePath: string, mode: number) => Promise<void>
  statImpl?: (filePath: string) => Promise<{ isFile(): boolean; mtimeMs: number; size: number }>
  onProjectFileChanged?: (info: {
    windowId: number
    projectPath: string
    projectId?: string
  }) => Promise<void> | void
}

interface EngineDescriptor {
  id: CliEngineId
  label: string
  installHint: string
  candidates(ctx: { platform: NodeJS.Platform; home: string; pathDirs: string[]; env: NodeJS.ProcessEnv }): string[]
}

interface ActiveTurn {
  turnId: string
  engineId: CliEngineId
  windowId: number
  child: ChildProcess
  stopped: boolean
}

const CLI_ENGINES: readonly EngineDescriptor[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    installHint: 'npm install -g @anthropic-ai/claude-code',
    candidates: ({ platform, home, pathDirs, env }) => {
      const win = platform === 'win32'
      const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming')
      const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
      const names = win ? ['claude.exe', 'claude.cmd'] : ['claude']
      const dirs = [
        ...pathDirs,
        path.join(home, '.local', 'bin'),
        path.join(home, 'bin'),
        ...(win
          ? [path.join(roaming, 'npm'), path.join(local, 'Programs', 'claude')]
          : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']),
      ]
      return dirs.flatMap((dir) => names.map((name) => path.join(dir, name)))
    },
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    installHint: 'Install Antigravity CLI (agy) to ~/.local/bin/agy',
    candidates: ({ platform, home, pathDirs, env }) => {
      const win = platform === 'win32'
      const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming')
      const names = win ? ['agy.exe', 'agy.cmd'] : ['agy']
      const dirs = [
        path.join(home, '.local', 'bin'),
        ...pathDirs,
        path.join(home, 'bin'),
        ...(win ? [path.join(roaming, 'npm')] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']),
      ]
      return dirs.flatMap((dir) => names.map((name) => path.join(dir, name)))
    },
  },
  {
    id: 'codex',
    label: 'Codex',
    installHint: 'npm install -g @openai/codex',
    candidates: ({ platform, home, pathDirs, env }) => {
      const win = platform === 'win32'
      const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming')
      const names = win ? ['codex.exe', 'codex.cmd'] : ['codex']
      const dirs = [
        ...pathDirs,
        path.join(home, '.local', 'bin'),
        path.join(home, 'bin'),
        ...(win ? [path.join(roaming, 'npm')] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']),
      ]
      return dirs.flatMap((dir) => names.map((name) => path.join(dir, name)))
    },
  },
  {
    id: 'dsh',
    label: 'DeepSeek Harness (DSH)',
    installHint: 'Install DeepSeek Harness (dsh / ~/DSH/bin/dsh-run)',
    candidates: ({ platform, home, pathDirs, env }) => {
      const win = platform === 'win32'
      const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming')
      const names = win ? ['dsh-run.exe', 'dsh-run.cmd', 'dsh.exe', 'dsh.cmd'] : ['dsh-run', 'dsh']
      const explicit = [
        path.join(home, 'DSH', 'bin', win ? 'dsh-run.exe' : 'dsh-run'),
        ...(platform === 'darwin'
          ? ['/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh']
          : []),
      ]
      const dirs = [
        ...pathDirs,
        path.join(home, '.local', 'bin'),
        path.join(home, 'bin'),
        ...(win ? [path.join(roaming, 'npm')] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']),
      ]
      return [...explicit, ...dirs.flatMap((dir) => names.map((name) => path.join(dir, name)))]
    },
  },
]

export function buildCliPrompt(req: CliChatRequest): string {
  const headerLines: string[] = ['[Cunlian Context]']
  if (req.projectPath) {
    headerLines.push(`Project File (.cunlian): ${req.projectPath}`)
  } else {
    headerLines.push(
      'Project File (.cunlian): UNSAVED IN MEMORY (no .cunlian path on disk yet; ask the user to save first or use create_project before staging disk edits)',
    )
  }
  if (req.projectId) {
    headerLines.push(`Project ID: ${req.projectId}`)
  }
  if (req.selectedObject) {
    headerLines.push(`Selected Feature: ${req.selectedObject}`)
  }
  if (req.attachments && req.attachments.length > 0) {
    const formatted = req.attachments
      .map((item) => (item.path ? `${item.kind}: ${item.name} (${item.path})` : `${item.kind}: ${item.name}`))
      .join('; ')
    headerLines.push(`Attachments: ${formatted}`)
  }
  headerLines.push(
    'MCP Guidance: Call cunlian-local path-based MCP tools (describe_project, import_step, stage_change, analyze_assembly_3d, undo_draft, read_taskbook) directly with the provided Project File (.cunlian) absolute path. NEVER call legacy window-lease tools (authorizeProject, acquireWriter, stageChange).',
  )
  headerLines.push(
    'Rule: Use cunlian-local MCP tools for draft modifications only; never silently commit formal versions.',
  )
  headerLines.push('[/Cunlian Context]')
  return `${headerLines.join('\n')}\n\n${req.prompt}`
}

export function buildCliCommandArgs(
  engineId: CliEngineId,
  prompt: string,
  sessionId?: string | null,
): string[] {
  const normalizedSession = sessionId && sessionId.trim().length > 0 ? sessionId.trim() : null
  switch (engineId) {
    case 'claude-code':
      return [
        '-p',
        prompt,
        '--output-format',
        'stream-json',
        '--verbose',
        ...(normalizedSession ? ['--resume', normalizedSession] : []),
        '--allowedTools',
        'mcp__cunlian-local__*',
        '--allowedTools',
        'Read',
      ]
    case 'antigravity':
      return [
        '-p',
        prompt,
        '--output-format',
        'stream-json',
        '--dangerously-skip-permissions',
        ...(normalizedSession ? ['--conversation', normalizedSession] : []),
      ]
    case 'codex':
      if (normalizedSession) {
        return [
          'exec',
          'resume',
          '--skip-git-repo-check',
          '--dangerously-bypass-approvals-and-sandbox',
          '--json',
          normalizedSession,
          prompt,
        ]
      }
      return [
        'exec',
        '--skip-git-repo-check',
        '--dangerously-bypass-approvals-and-sandbox',
        '--json',
        prompt,
      ]
    case 'dsh':
      return ['headless', prompt]
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function firstNonEmptyString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.length > 0) {
      return value
    }
  }
  return undefined
}

function summarizeToolInput(input: unknown): string | undefined {
  if (input === undefined || input === null) return undefined
  if (typeof input === 'string') return input.slice(0, 160)
  try {
    const serialized = JSON.stringify(input)
    return serialized.length > 160 ? `${serialized.slice(0, 157)}...` : serialized
  } catch {
    return undefined
  }
}

export interface NdjsonParseState {
  emittedText: boolean
  emittedSessionId: string | null
  emittedError: boolean
}

export function parseNdjsonLine(
  line: string,
  turnId: string,
  engineId: CliEngineId,
  state: NdjsonParseState,
): CliChatEvent[] {
  const trimmed = line.trim()
  if (!trimmed) return []

  let raw: unknown
  try {
    raw = JSON.parse(trimmed)
  } catch {
    state.emittedText = true
    return [{ turnId, engineId, type: 'text-delta', text: `${trimmed}\n` }]
  }

  const obj = asRecord(raw)
  if (!obj) return []

  const events: CliChatEvent[] = []
  const sessionId = firstNonEmptyString(
    obj.session_id,
    obj.sessionId,
    obj.conversation_id,
    obj.conversationId,
    obj.thread_id,
    obj.threadId,
  )
  if (sessionId && sessionId !== state.emittedSessionId) {
    state.emittedSessionId = sessionId
    events.push({ turnId, engineId, type: 'session-id', sessionId })
  }

  const eventType = typeof obj.type === 'string' ? obj.type : ''
  const agyEvent = typeof obj.event === 'string' ? obj.event : ''

  // Antigravity (`agy --output-format stream-json`) event envelope:
  // { event: "init" | "step_update" | "result", conversation_id, step_update?, result? }
  if (agyEvent === 'init') {
    return events
  }
  if (agyEvent === 'step_update') {
    const step = asRecord(obj.step_update)
    if (step) {
      const stepSessionId = firstNonEmptyString(step.conversation_id, step.conversationId)
      if (stepSessionId && stepSessionId !== state.emittedSessionId) {
        state.emittedSessionId = stepSessionId
        events.push({ turnId, engineId, type: 'session-id', sessionId: stepSessionId })
      }
      const textDelta = firstNonEmptyString(step.text_delta, step.textDelta)
      if (textDelta) {
        state.emittedText = true
        events.push({ turnId, engineId, type: 'text-delta', text: textDelta })
      }
      const stepType = typeof step.step_type === 'string' ? step.step_type : ''
      const toolName = firstNonEmptyString(step.tool_name, step.toolName, step.name)
      if (
        toolName ||
        (stepType.length > 0 &&
          stepType !== 'user_input' &&
          stepType !== 'agent_response' &&
          stepType !== 'thinking' &&
          stepType !== 'thought')
      ) {
        const rawState = typeof step.state === 'string' ? step.state.toUpperCase() : ''
        const toolStatus: 'running' | 'done' | 'error' =
          rawState === 'ERROR' || rawState === 'FAILED'
            ? 'error'
            : rawState === 'DONE' || rawState === 'COMPLETED'
              ? 'done'
              : 'running'
        events.push({
          turnId,
          engineId,
          type: 'tool-step',
          toolName: toolName ?? stepType,
          toolStatus,
          toolSummary: summarizeToolInput(step.input ?? step.arguments ?? step.output ?? step.summary),
        })
      }
    }
    return events
  }
  if (agyEvent === 'result') {
    const res = asRecord(obj.result)
    if (res) {
      const resSessionId = firstNonEmptyString(res.conversation_id, res.conversationId)
      if (resSessionId && resSessionId !== state.emittedSessionId) {
        state.emittedSessionId = resSessionId
        events.push({ turnId, engineId, type: 'session-id', sessionId: resSessionId })
      }
      const status = typeof res.status === 'string' ? res.status.toUpperCase() : ''
      if (status === 'ERROR' || status === 'FAILED' || Boolean(res.error)) {
        const errMessage =
          firstNonEmptyString(res.error, res.message, res.detail) ?? 'Antigravity CLI execution failed'
        state.emittedError = true
        events.push({ turnId, engineId, type: 'error', code: 'CLI_RESULT_ERROR', message: errMessage })
      } else if (!state.emittedText && typeof res.response === 'string' && res.response.length > 0) {
        state.emittedText = true
        events.push({ turnId, engineId, type: 'text-delta', text: res.response })
      }
    }
    return events
  }

  if (eventType === 'error' || eventType === 'turn.failed') {
    const errObj = asRecord(obj.error)
    const message =
      firstNonEmptyString(obj.message, errObj?.message, obj.detail) ?? 'CLI execution error'
    const code = firstNonEmptyString(obj.code, errObj?.code) ?? 'CLI_ERROR'
    state.emittedError = true
    events.push({ turnId, engineId, type: 'error', code, message })
    return events
  }

  // Claude Code / Anthropic stream-json: assistant & user message blocks
  if (eventType === 'assistant' || eventType === 'user') {
    const message = asRecord(obj.message)
    const content = message?.content ?? obj.content
    if (typeof content === 'string' && content.length > 0 && eventType === 'assistant') {
      state.emittedText = true
      events.push({ turnId, engineId, type: 'text-delta', text: content })
    } else if (Array.isArray(content)) {
      for (const entry of content) {
        const block = asRecord(entry)
        if (!block) continue
        if (block.type === 'text' && typeof block.text === 'string' && block.text.length > 0) {
          state.emittedText = true
          events.push({ turnId, engineId, type: 'text-delta', text: block.text })
        } else if (block.type === 'tool_use') {
          const toolName = firstNonEmptyString(block.name, block.tool_name) ?? 'tool'
          events.push({
            turnId,
            engineId,
            type: 'tool-step',
            toolName,
            toolStatus: 'running',
            toolSummary: summarizeToolInput(block.input),
          })
        } else if (block.type === 'tool_result') {
          const toolName = firstNonEmptyString(block.name, block.tool_name, block.tool_use_id) ?? 'tool'
          const isError = block.is_error === true
          events.push({
            turnId,
            engineId,
            type: 'tool-step',
            toolName,
            toolStatus: isError ? 'error' : 'done',
            toolSummary: summarizeToolInput(block.content),
          })
        }
      }
    }
    return events
  }

  // Streaming content_block_delta (Claude / Antigravity)
  if (eventType === 'content_block_delta') {
    const delta = asRecord(obj.delta)
    const text = firstNonEmptyString(delta?.text, obj.text)
    if (text) {
      state.emittedText = true
      events.push({ turnId, engineId, type: 'text-delta', text })
    }
    return events
  }

  // Generic text delta events (Antigravity / custom stream-json)
  if (eventType === 'text-delta' || eventType === 'text' || eventType === 'delta' || eventType === 'message') {
    const deltaObj = asRecord(obj.delta)
    const text = firstNonEmptyString(obj.text, deltaObj?.text, typeof obj.delta === 'string' ? obj.delta : undefined, obj.content)
    if (text) {
      state.emittedText = true
      events.push({ turnId, engineId, type: 'text-delta', text })
    }
    return events
  }

  // Direct tool events (Antigravity / stream-json)
  if (eventType === 'tool_use' || eventType === 'tool_call') {
    const toolName = firstNonEmptyString(obj.name, obj.toolName, obj.tool_name) ?? 'tool'
    events.push({
      turnId,
      engineId,
      type: 'tool-step',
      toolName,
      toolStatus: 'running',
      toolSummary: summarizeToolInput(obj.input ?? obj.arguments ?? obj.summary),
    })
    return events
  }

  if (eventType === 'tool_result') {
    const toolName = firstNonEmptyString(obj.name, obj.toolName, obj.tool_name) ?? 'tool'
    const isError = obj.is_error === true || obj.status === 'error'
    events.push({
      turnId,
      engineId,
      type: 'tool-step',
      toolName,
      toolStatus: isError ? 'error' : 'done',
      toolSummary: summarizeToolInput(obj.output ?? obj.result ?? obj.summary),
    })
    return events
  }

  // Codex --json item.* events
  if (eventType === 'item.started' || eventType === 'item.updated' || eventType === 'item.completed') {
    const item = asRecord(obj.item)
    if (item) {
      const itemType = typeof item.type === 'string' ? item.type : ''
      if (itemType === 'agent_message' || itemType === 'message') {
        const text = firstNonEmptyString(item.text, item.content)
        if (text && (eventType === 'item.completed' || eventType === 'item.updated')) {
          state.emittedText = true
          events.push({ turnId, engineId, type: 'text-delta', text })
        }
      } else if (
        itemType === 'mcp_tool_call' ||
        itemType === 'tool_call' ||
        itemType === 'command_execution' ||
        itemType === 'function_call'
      ) {
        const toolName =
          firstNonEmptyString(item.tool, item.name, item.tool_name, item.command) ?? itemType
        const failed = item.status === 'failed' || item.status === 'error' || Boolean(item.error)
        const toolStatus: 'running' | 'done' | 'error' =
          eventType === 'item.started' ? 'running' : failed ? 'error' : 'done'
        events.push({
          turnId,
          engineId,
          type: 'tool-step',
          toolName,
          toolStatus,
          toolSummary: summarizeToolInput(item.arguments ?? item.command ?? item.output ?? item.result),
        })
      }
    }
    return events
  }

  // Final result frame (Claude Code)
  if (eventType === 'result') {
    if (obj.is_error === true) {
      const message = firstNonEmptyString(obj.result, obj.error, obj.message) ?? 'CLI execution failed'
      state.emittedError = true
      events.push({ turnId, engineId, type: 'error', code: 'CLI_RESULT_ERROR', message })
    } else if (!state.emittedText && typeof obj.result === 'string' && obj.result.length > 0) {
      state.emittedText = true
      events.push({ turnId, engineId, type: 'text-delta', text: obj.result })
    }
    return events
  }

  return events
}

export class CliChatBridge {
  private readonly platform: NodeJS.Platform
  private readonly home: string
  private readonly env: NodeJS.ProcessEnv
  private readonly cwd?: string
  private readonly spawnImpl: (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess
  private readonly killProcessGroup: (pid: number, signal: NodeJS.Signals) => void
  private readonly accessImpl: (filePath: string, mode: number) => Promise<void>
  private readonly statImpl: (filePath: string) => Promise<{ isFile(): boolean; mtimeMs: number; size: number }>
  private readonly onProjectFileChanged?: (info: {
    windowId: number
    projectPath: string
    projectId?: string
  }) => Promise<void> | void
  private readonly activeTurns = new Map<string, ActiveTurn>()

  constructor(deps: CliChatBridgeDeps = {}) {
    this.platform = deps.platform ?? process.platform
    this.home = deps.home ?? homedir()
    this.env = deps.env ?? process.env
    this.cwd = deps.cwd
    this.spawnImpl = deps.spawnImpl ?? ((cmd, args, opts) => spawn(cmd, args, opts))
    this.killProcessGroup = deps.killProcessGroup ?? ((pid, signal) => process.kill(pid, signal))
    this.accessImpl = deps.accessImpl ?? access
    this.statImpl = deps.statImpl ?? stat
    this.onProjectFileChanged = deps.onProjectFileChanged
  }

  private pathDirs(): string[] {
    const raw = this.env.PATH ?? this.env.Path ?? ''
    const sep = this.platform === 'win32' ? ';' : ':'
    return raw
      .split(sep)
      .map((entry) => entry.replace(/^"(.*)"$/u, '$1').trim())
      .filter((entry) => entry.length > 0 && path.isAbsolute(entry))
  }

  private async isExecutableFile(candidate: string): Promise<boolean> {
    try {
      const mode = this.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK
      await this.accessImpl(candidate, mode)
      const info = await this.statImpl(candidate)
      return info.isFile()
    } catch {
      return false
    }
  }

  private async statProjectFile(projectPath?: string | null): Promise<CliFileStat | null> {
    if (!projectPath) return null
    try {
      const info = await this.statImpl(projectPath)
      if (!info.isFile()) return null
      return { mtimeMs: info.mtimeMs, size: info.size }
    } catch {
      return null
    }
  }

  async detectCliAgents(): Promise<CliAgentDetection[]> {
    const pathDirs = this.pathDirs()
    const ctx = { platform: this.platform, home: this.home, pathDirs, env: this.env }
    return Promise.all(
      CLI_ENGINES.map(async (engine): Promise<CliAgentDetection> => {
        const seen = new Set<string>()
        let binaryPath: string | null = null
        for (const candidate of engine.candidates(ctx)) {
          if (seen.has(candidate)) continue
          seen.add(candidate)
          if (await this.isExecutableFile(candidate)) {
            binaryPath = candidate
            break
          }
        }
        return {
          id: engine.id,
          label: engine.label,
          installed: binaryPath !== null,
          binaryPath,
          installHint: engine.installHint,
        }
      }),
    )
  }

  async sendCliChat(
    req: CliChatRequest,
    emit: (event: CliChatEvent) => void,
    windowId = 0,
  ): Promise<CliChatSendResult> {
    if (!req.turnId || !req.prompt.trim()) {
      return { ok: false, code: 'INVALID_REQUEST', message: 'turnId and prompt are required' }
    }
    if (this.activeTurns.has(req.turnId)) {
      return { ok: false, code: 'TURN_ALREADY_ACTIVE', message: `Turn ${req.turnId} is already running` }
    }

    const detected = await this.detectCliAgents()
    const engine = detected.find((item) => item.id === req.engineId)
    if (!engine) {
      return { ok: false, code: 'UNKNOWN_ENGINE', message: `Unsupported CLI engine: ${String(req.engineId)}` }
    }
    if (!engine.installed || !engine.binaryPath) {
      return {
        ok: false,
        code: 'CLI_NOT_INSTALLED',
        message: `${engine.label} is not installed. ${engine.installHint}`,
      }
    }

    const beforeStat = await this.statProjectFile(req.projectPath)
    const fullPrompt = buildCliPrompt(req)
    const args = buildCliCommandArgs(req.engineId, fullPrompt, req.sessionId)
    const fallbackCwd = this.cwd ?? (process.cwd() !== '/' ? process.cwd() : this.home)
    const spawnCwd = req.projectPath ? path.dirname(req.projectPath) : fallbackCwd

    // Enrich PATH for GUI-launched apps (macOS Finder/Dock has minimal /usr/bin:/bin PATH,
    // which causes #!/usr/bin/env node CLIs like codex/claude to fail with ENOENT).
    const sep = this.platform === 'win32' ? ';' : ':'
    const extraPathDirs = [
      path.dirname(engine.binaryPath),
      path.join(this.home, '.local', 'bin'),
      path.join(this.home, 'bin'),
      ...(this.platform === 'win32'
        ? [path.join(this.env.APPDATA || path.join(this.home, 'AppData', 'Roaming'), 'npm')]
        : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']),
    ]
    const mergedPath = Array.from(new Set([...extraPathDirs, ...this.pathDirs()])).join(sep)
    const spawnEnv: NodeJS.ProcessEnv = { ...this.env, PATH: mergedPath }
    if (this.platform === 'win32') {
      spawnEnv.Path = mergedPath
    }
    delete spawnEnv.ELECTRON_RUN_AS_NODE

    let child: ChildProcess
    try {
      child = this.spawnImpl(engine.binaryPath, args, {
        cwd: spawnCwd,
        env: spawnEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: this.platform !== 'win32',
        windowsHide: true,
      })
    } catch (error) {
      return {
        ok: false,
        code: 'SPAWN_FAILED',
        message: error instanceof Error ? error.message : 'Failed to spawn CLI process',
      }
    }

    const active: ActiveTurn = {
      turnId: req.turnId,
      engineId: req.engineId,
      windowId,
      child,
      stopped: false,
    }
    this.activeTurns.set(req.turnId, active)

    const parseState: NdjsonParseState = {
      emittedText: false,
      emittedSessionId: null,
      emittedError: false,
    }
    let stdoutBuffer = ''
    let stderrText = ''

    const flushNdjsonBuffer = (final: boolean) => {
      const lines = stdoutBuffer.split(/\r?\n/u)
      stdoutBuffer = final ? '' : (lines.pop() ?? '')
      for (const line of lines) {
        const events = parseNdjsonLine(line, req.turnId, req.engineId, parseState)
        for (const event of events) {
          emit(event)
        }
      }
    }

    child.stdout?.on('data', (chunk: Buffer | string) => {
      if (active.stopped) return
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      if (!text) return
      if (req.engineId === 'dsh') {
        parseState.emittedText = true
        emit({ turnId: req.turnId, engineId: req.engineId, type: 'text-delta', text })
      } else {
        stdoutBuffer += text
        flushNdjsonBuffer(false)
      }
    })

    child.stderr?.on('data', (chunk: Buffer | string) => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      if (stderrText.length < 4096) {
        stderrText += text.slice(0, 4096 - stderrText.length)
      }
    })

    let settled = false
    const finalize = async (exitCode: number | null, spawnError?: Error) => {
      if (settled) return
      settled = true
      this.activeTurns.delete(req.turnId)

      if (!active.stopped && req.engineId !== 'dsh' && stdoutBuffer.trim().length > 0) {
        flushNdjsonBuffer(true)
      }

      if (spawnError) {
        emit({
          turnId: req.turnId,
          engineId: req.engineId,
          type: 'error',
          code: 'SPAWN_ERROR',
          message: spawnError.message,
        })
      } else if (!active.stopped && exitCode !== null && exitCode !== 0 && !parseState.emittedError) {
        const detail = stderrText.trim() || `${engine.label} exited with code ${exitCode}`
        emit({
          turnId: req.turnId,
          engineId: req.engineId,
          type: 'error',
          code: 'CLI_EXIT_ERROR',
          message: detail,
        })
      }

      if (req.projectPath) {
        const afterStat = await this.statProjectFile(req.projectPath)
        const changed =
          afterStat !== null &&
          (beforeStat === null ||
            afterStat.mtimeMs !== beforeStat.mtimeMs ||
            afterStat.size !== beforeStat.size)
        if (changed) {
          if (this.onProjectFileChanged) {
            try {
              await this.onProjectFileChanged({
                windowId,
                projectPath: req.projectPath,
                ...(req.projectId ? { projectId: req.projectId } : {}),
              })
            } catch {
              // Do not block project-updated emission if reload fails
            }
          }
          emit({
            turnId: req.turnId,
            engineId: req.engineId,
            type: 'project-updated',
          })
        }
      }

      emit({
        turnId: req.turnId,
        engineId: req.engineId,
        type: 'done',
      })
    }

    child.on('error', (error: Error) => {
      void finalize(null, error)
    })

    child.on('close', (code: number | null) => {
      void finalize(code)
    })

    return { ok: true, turnId: req.turnId }
  }

  private terminateProcessTree(child: ChildProcess): void {
    const pid = child.pid
    if (this.platform === 'win32' && typeof pid === 'number' && pid > 0) {
      try {
        this.spawnImpl('taskkill', ['/pid', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        })
        return
      } catch {
        // fallback to direct kill
      }
    }
    if (this.platform !== 'win32' && typeof pid === 'number' && pid > 0) {
      try {
        this.killProcessGroup(-pid, 'SIGTERM')
        return
      } catch {
        // fallback to direct child.kill
      }
    }
    try {
      child.kill('SIGTERM')
    } catch {
      // already exited
    }
  }

  async stopCliChat(turnId: string): Promise<{ ok: boolean }> {
    const active = this.activeTurns.get(turnId)
    if (!active) {
      return { ok: false }
    }
    active.stopped = true
    this.activeTurns.delete(turnId)
    this.terminateProcessTree(active.child)
    return { ok: true }
  }

  disposeWindow(windowId: number): void {
    for (const [turnId, active] of this.activeTurns) {
      if (active.windowId === windowId) {
        active.stopped = true
        this.activeTurns.delete(turnId)
        this.terminateProcessTree(active.child)
      }
    }
  }

  disposeAll(): void {
    for (const [turnId, active] of this.activeTurns) {
      active.stopped = true
      this.activeTurns.delete(turnId)
      this.terminateProcessTree(active.child)
    }
  }
}
