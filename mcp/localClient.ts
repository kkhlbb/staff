import { spawn } from 'node:child_process'
import net from 'node:net'
import type { Duplex } from 'node:stream'
import { connectM1WindowsPipe } from '../desktop/main/project-agent/m1WindowsPipe.ts'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import { checkM1Socket, isM1WindowsAbsolute, isM1ClientName, M1_LAUNCH_ARGUMENT, M1_LOCAL_VERSION, readM1Frames, sameM1Peer } from '../desktop/main/project-agent/m1LocalTransport.ts'

type Launcher = (command: string, args: string[], signal: AbortSignal) => Promise<void>
export const launchLocalDesktop: Launcher = (command, args, signal) => new Promise((resolve, reject) => {
  const env = { ...process.env }
  for (const name of Object.keys(env)) {
    if (['ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ASAR', 'NODE_OPTIONS'].includes(name.toUpperCase())) delete env[name]
  }
  signal.throwIfAborted()
  const child = spawn(command, args, { detached: true, stdio: 'ignore', env, windowsHide: true })
  child.on('error', reject)
  child.once('spawn', () => { child.unref(); resolve() })
})

function connect(socketPath: string, helper: string, signal: AbortSignal): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    if (!checkM1Socket(socketPath)) throw Object.assign(Error('ENOENT'), { code: 'ENOENT' })
    signal.throwIfAborted()
    const socket = net.createConnection({ path: socketPath })
    const cancel = () => socket.destroy(Error('DESKTOP_TIMEOUT'))
    signal.addEventListener('abort', cancel, { once: true })
    socket.once('close', () => signal.removeEventListener('abort', cancel))
    socket.once('error', reject)
    socket.once('connect', () => {
      signal.removeEventListener('abort', cancel)
      if (!sameM1Peer(helper, socket) || signal.aborted) {
        socket.destroy()
        reject(Error('UNTRUSTED_PEER'))
      } else {
        resolve(socket)
      }
    })
  })
}

interface ClientPorts {
  executable: string
  socketPath: string
  peerHelper: string
  startupTimeoutMs?: number
  launch?: Launcher
  platform?: NodeJS.Platform
  connectWindows?: typeof connectM1WindowsPipe
}

export class LocalM1Client {
  private readonly ports: ClientPorts
  private readonly lifetime = new AbortController()
  private socket?: Duplex
  private connecting?: Promise<Duplex>
  private fastConnecting?: Promise<Duplex | null>
  private pending?: { id: number; finish(error: Error | null, result?: Record<string, unknown>): void }
  private gdtOperations: string[] = []
  private compliantOperations: string[] = []
  private id = 0
  private clientName: string | null = null
  constructor(ports: ClientPorts) {
    const isAbsolute = (ports.platform ?? process.platform) === 'win32' ? isM1WindowsAbsolute : path.isAbsolute
    if (!isAbsolute(ports.executable)) throw Error('LOCAL_ENDPOINT_UNAVAILABLE')
    this.ports = ports
  }

  initialize(name: unknown) {
    if (!isM1ClientName(name)) throw Error('INVALID_CLIENT_NAME')
    if (this.clientName !== null && this.clientName !== name) throw Error('INVALID_CLIENT_NAME')
    this.clientName = name
  }

  close() {
    this.lifetime.abort()
    this.socket?.destroy()
  }

  private async locate(signal: AbortSignal) {
    const { executable, socketPath, peerHelper, launch = launchLocalDesktop } = this.ports
    const windows = (this.ports.platform ?? process.platform) === 'win32'
    const connectWindows = this.ports.connectWindows ?? connectM1WindowsPipe
    let launched = false
    while (!signal.aborted) {
      try {
        return windows ? await connectWindows(peerHelper, socketPath, signal) : await connect(socketPath, peerHelper, signal)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        const missing = code === 'ENOENT' || code === 'ECONNREFUSED'
        if (!missing && !(windows && code === 'EBUSY')) throw error
        if (missing && !launched) {
          launched = true
          await Promise.race([launch(executable, [M1_LAUNCH_ARGUMENT], signal),
            delay(this.ports.startupTimeoutMs ?? 10_000, undefined, { signal, ref: false }).then(() => { throw Error('DESKTOP_TIMEOUT') })])
        }
        await delay(80, undefined, { signal })
      }
    }
    throw Error('DESKTOP_TIMEOUT')
  }

  private async attachAndHandshake(socket: Duplex, deadline: number): Promise<Duplex> {
    this.gdtOperations = []
    this.compliantOperations = []
    this.socket = socket
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      if (this.socket !== socket) return
      this.socket = undefined
      this.gdtOperations = []
      this.compliantOperations = []
      this.pending?.finish(Error('DESKTOP_DISCONNECTED'))
    })
    readM1Frames(socket, 8 * 1024 * 1024, value => {
      const pending = this.pending
      const response = value as { id?: unknown; ok?: unknown; code?: unknown; result?: Record<string, unknown> } | null
      if (!pending || response?.id !== pending.id || typeof response.ok !== 'boolean' ||
        (response.ok && (!response.result || typeof response.result !== 'object' || Array.isArray(response.result)))) {
        socket.destroy()
        return
      }
      pending.finish(response.ok ? null : Error(typeof response.code === 'string' ? response.code : 'STEP_FAILED'), response.result)
    })
    try {
      const hello = await this.exchange(socket, 'hello', { version: M1_LOCAL_VERSION, clientName: this.clientName },
        deadline - performance.now())
      if (hello.version !== M1_LOCAL_VERSION) throw Error('INCOMPATIBLE_BRIDGE')
      const capabilities = await this.exchange(socket, 'capabilities', {}, deadline - performance.now())
      if (capabilities.protocol !== M1_LOCAL_VERSION) throw Error('INCOMPATIBLE_BRIDGE')
      if (Array.isArray(capabilities.gdtOperations)) {
        this.gdtOperations = capabilities.gdtOperations.filter(name => typeof name === 'string')
      }
      if (Array.isArray(capabilities.compliantOperations)) {
        this.compliantOperations = capabilities.compliantOperations.filter(name => typeof name === 'string')
      }
      return socket
    } catch (error) {
      if (this.socket === socket) {
        this.socket = undefined
        this.gdtOperations = []
        this.compliantOperations = []
      }
      socket.destroy()
      throw error
    }
  }

  private async establish() {
    if (!this.clientName) throw Error('INITIALIZE_REQUIRED')
    const budget = this.ports.startupTimeoutMs ?? 10_000
    const deadline = performance.now() + budget
    const startup = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(budget)])
    let socket: Duplex
    try { socket = await this.locate(startup) } catch (error) {
      if (startup.aborted) throw Error('DESKTOP_TIMEOUT', { cause: error })
      throw error
    }
    return this.attachAndHandshake(socket, deadline)
  }

  private async establishFast(timeoutMs: number): Promise<Duplex | null> {
    if (!this.clientName || this.lifetime.signal.aborted) return null
    const budget = Math.max(1, timeoutMs)
    const deadline = performance.now() + budget
    const startup = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(budget)])
    const { socketPath, peerHelper } = this.ports
    const windows = (this.ports.platform ?? process.platform) === 'win32'
    const connectWindows = this.ports.connectWindows ?? connectM1WindowsPipe
    let socket: Duplex
    try {
      socket = windows
        ? await connectWindows(peerHelper, socketPath, startup)
        : await connect(socketPath, peerHelper, startup)
    } catch {
      return null
    }
    try {
      return await this.attachAndHandshake(socket, deadline)
    } catch {
      return null
    }
  }

  private exchange(socket: Duplex, method: string, params: unknown, timeoutMs: number): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      if (socket.destroyed || this.lifetime.signal.aborted) throw Error('DESKTOP_DISCONNECTED')
      if (this.pending) throw Error('BUSY')
      if (timeoutMs <= 0) throw Error('DESKTOP_TIMEOUT')
      const id = ++this.id
      const timer = setTimeout(() => {
        this.pending?.finish(Error('DESKTOP_TIMEOUT'))
        socket.destroy()
      }, timeoutMs)
      this.pending = { id, finish: (error, result) => {
        clearTimeout(timer)
        this.pending = undefined
        if (error || !result) reject(error ?? Error('STEP_FAILED'))
        else resolve(result)
      } }
      socket.write(JSON.stringify({ id, method, params }) + '\n')
    })
  }

  async ready() {
    if (this.connecting) return this.connecting
    if (this.socket && !this.socket.destroyed) return this.socket
    if (this.fastConnecting) {
      const fast = await this.fastConnecting
      if (fast && !fast.destroyed) return fast
      if (this.connecting) return this.connecting
      if (this.socket && !this.socket.destroyed) return this.socket
    }
    this.connecting = this.establish().finally(() => { this.connecting = undefined })
    return this.connecting
  }

  async tryReadyFast(timeoutMs = 300): Promise<Duplex | null> {
    if (!this.clientName || this.lifetime.signal.aborted) return null
    if (this.socket && !this.socket.destroyed) return this.socket
    if (this.fastConnecting) return this.fastConnecting
    if (this.connecting) {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        return await Promise.race([
          this.connecting.catch(() => null),
          new Promise<null>(resolve => {
            timer = setTimeout(() => resolve(null), Math.max(1, timeoutMs))
            timer.unref?.()
          }),
        ])
      } finally {
        if (timer) clearTimeout(timer)
      }
    }
    this.fastConnecting = this.establishFast(timeoutMs).finally(() => { this.fastConnecting = undefined })
    return this.fastConnecting
  }

  supports(method: string) {
    return this.gdtOperations.includes(method) || this.compliantOperations.includes(method)
  }

  async call(method: string, params: unknown) {
    const socket = await this.ready()
    return this.exchange(socket, method, params, 120_000)
  }
}
