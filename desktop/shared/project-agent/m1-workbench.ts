import type {
  M1ModelListRequest, M1ModelListResult, M1CancelChatRequest, M1ChatRequest, M1ChatResult, M1ModelConnectionRequest, M1ModelConnectionResult, M1ModelResult,
} from './m1-model-api'
import { z } from 'zod'
import type { M1Activity } from './m1-fields'

export type M1WorkbenchScope = { projectId: string; scopeEpoch: number }
export type M1EntrySource = 'local-agent' | 'model-api'
export type M1LocalAgentInstallInfo = {
  installPath: string
  bridgeCommand: string
  bridgeArgs?: readonly string[]
  mcpServerName?: string
  mcpConfigJson?: string
  connectPrompt?: string
}
export const m1LocalAgentId = z.enum([
  'claude-code',
  'codex',
  'claude-desktop',
  'cursor',
  'windsurf',
  'antigravity',
  'dsh',
])
export const m1RegisterLocalAgentRequest = z.object({ agentId: m1LocalAgentId }).strict()
export type M1LocalAgentId = z.infer<typeof m1LocalAgentId>
export type M1RegisterLocalAgentRequest = z.infer<typeof m1RegisterLocalAgentRequest>
export type M1LocalAgentDetection = {
  id: M1LocalAgentId
  name: string
  detected: boolean
  configured: boolean
  method: 'cli' | 'config-file'
  configPath: string | null
  detail?: string
}
export type M1LocalAgentRegistration = {
  agentId: M1LocalAgentId
  name: string
  configured: true
  method: M1LocalAgentDetection['method']
  configPath: string | null
  backupPath: string | null
  message: string
  requiresRestart?: boolean
}
export type M1ConnectionStatusSnapshot = {
  connectionState: 'disconnected' | 'connecting' | 'connected'
  source: M1EntrySource | 'none'
  clientName: string | null
  projectId: string
  projectName?: string
  baseRevision?: string | null
  draftRevision: string | null
  authorizationState: 'unauthorized' | 'authorized-readonly' | 'authorized-writable'
  writerEpoch: number
  writerOccupied: boolean
  writerOwner?: string | null
}
export type M1ExternalActivity = M1Activity & { title: string }
export type M1ExternalActivities = { activities: M1ExternalActivity[]; draftRevision: string | null }
export type M1WorkbenchEvent = {
  projectId: string
  scopeEpoch: number
  writerEpoch: number
  sequence: number
  baseRevision: string | null
  draftRevision: string | null
  jobId: string | null
} & (
  | { type: 'activity_updated'; activity: M1ExternalActivity }
  | { type: 'draft_updated' }
  | { type: 'connection_changed'; connectionState: M1ConnectionStatusSnapshot['connectionState']; clientName: string | null }
  | { type: 'snapshot_required'; snapshot: M1ConnectionStatusSnapshot; activities: M1ExternalActivity[] }
)
export type M1SubscribeRequest = M1WorkbenchScope & { afterSequence?: number }
export type M1ReconnectRequest = M1WorkbenchScope & { source: M1EntrySource; requestId: string }
export type M1TakeoverRequest = {
  projectId: string
  draftRevision: string | null
  requestId: string
  previousScopeEpoch: number
  nextScopeEpoch: number
  targetSource: M1EntrySource
}
export type M1TakeoverResult = {
  projectId: string
  draftRevision: string | null
  writerEpoch: number
  scopeEpoch: number
  writerOwner: string
  revokedPreviousWriter: true
}

export type CliEngineId = 'claude-code' | 'antigravity' | 'codex' | 'dsh'

export type CliAgentDetection = {
  id: CliEngineId
  label: string
  installed: boolean
  binaryPath: string | null
  installHint: string
}

export type CliChatAttachment = {
  name: string
  path?: string
  kind: 'taskbook-pdf' | 'step' | 'image' | 'file'
}

export type CliChatRequest = {
  turnId: string
  engineId: CliEngineId
  prompt: string
  projectPath?: string | null
  projectId?: string
  sessionId?: string | null
  selectedObject?: string | null
  attachments?: CliChatAttachment[]
}

export type CliChatSendResult =
  | { ok: true; turnId: string }
  | { ok: false; code: string; message: string }

export type CliChatEvent = {
  turnId: string
  engineId: CliEngineId
  type: 'text-delta' | 'tool-step' | 'session-id' | 'project-updated' | 'done' | 'error'
  text?: string
  toolName?: string
  toolStatus?: 'running' | 'done' | 'error'
  toolSummary?: string
  sessionId?: string
  code?: string
  message?: string
}

export type AssemblyRuntimeFailure = {
  ok: false
  code: string
  message: string
}

export type ImportStepToProjectRequest = {
  stepPath?: string
  projectId?: string
}

export type ImportStepToProjectResult =
  | {
      ok: true
      assembly: unknown
      partMeshes: readonly unknown[]
      drawing: unknown | null
      projectPath: string | null
      draftRevision: string
    }
  | AssemblyRuntimeFailure

export type EvaluateAssemblyGeometryRequest = {
  projectId?: string
  projectPath?: string | null
}

export type EvaluateAssemblyGeometryResult =
  | {
      ok: true
      assembly: unknown | null
      partMeshes: readonly unknown[]
      drawing: unknown | null
    }
  | AssemblyRuntimeFailure

export type SuggestAssemblyMatesRequest = {
  projectId?: string
  projectPath?: string | null
}

export type SuggestAssemblyMatesResult =
  | {
      ok: true
      drafts: readonly unknown[]
    }
  | AssemblyRuntimeFailure

export type RunAssemblySolverRequest = {
  projectId?: string
  projectPath?: string | null
  assembly?: unknown
  samples?: number
  seed?: number
  gdtEdits?: readonly unknown[]
  physics?: unknown
  incremental?: unknown
}

export type RunAssemblySolverResult =
  | {
      ok: true
      se3: unknown | null
      multivariate: unknown | null
      gdt: unknown | null
      compliant: unknown | null
      displacementFields: readonly unknown[]
    }
  | AssemblyRuntimeFailure

export type AssemblyCadExportFormat = 'step' | 'dxf-r12' | 'dxf-2000' | 'svg' | 'pdf'

export type ExportAssemblyCadRequest = {
  projectId?: string
  projectPath?: string | null
  format: AssemblyCadExportFormat
}

export type ExportAssemblyCadResult =
  | {
      ok: true
      fileName: string
      format: AssemblyCadExportFormat
      content: string
      savedPath: string | null
      byteLength: number
    }
  | AssemblyRuntimeFailure

export type StageAssemblyPatchRequest = {
  projectId?: string
  projectPath?: string | null
  mates?: readonly unknown[]
  measurements?: readonly unknown[]
  datums?: readonly unknown[]
  gdt?: readonly unknown[]
  physics?: unknown
  micAttachments?: readonly unknown[]
}

export type StageAssemblyPatchResult =
  | {
      ok: true
      assembly: unknown
      draftRevision: string
      saved: boolean
    }
  | AssemblyRuntimeFailure

export interface M1WorkbenchApi {
  detectM1LocalAgents(): Promise<M1ModelResult<{ agents: M1LocalAgentDetection[] }>>
  registerM1LocalAgent(request: M1RegisterLocalAgentRequest): Promise<M1ModelResult<M1LocalAgentRegistration>>
  listM1ModelApiModels(request: M1ModelListRequest): Promise<M1ModelResult<M1ModelListResult>>
  getM1LocalAgentInstallInfo(): Promise<M1ModelResult<M1LocalAgentInstallInfo>>
  getM1ConnectionStatus(request: M1WorkbenchScope): Promise<M1ModelResult<M1ConnectionStatusSnapshot>>
  testM1ModelApiConnection(request: M1ModelConnectionRequest): Promise<M1ModelResult<M1ModelConnectionResult>>
  sendM1ChatMessage(request: M1ChatRequest): Promise<M1ModelResult<M1ChatResult>>
  cancelM1ChatMessage(request: M1CancelChatRequest): Promise<M1ModelResult<{ cancelled: true }>>
  getM1ExternalActivities(request: M1WorkbenchScope): Promise<M1ModelResult<M1ExternalActivities>>
  subscribeM1WorkbenchEvents(request: M1SubscribeRequest, listener: (event: M1WorkbenchEvent) => void):
    Promise<M1ModelResult<{ subscriptionId: string; unsubscribe(): void }>>
  reconnectM1Session(request: M1ReconnectRequest): Promise<M1ModelResult<M1ConnectionStatusSnapshot>>
  takeoverM1Draft(request: M1TakeoverRequest): Promise<M1ModelResult<M1TakeoverResult>>
  detectCliAgents(): Promise<CliAgentDetection[]>
  sendCliChat(req: CliChatRequest): Promise<CliChatSendResult>
  stopCliChat(turnId: string): Promise<{ ok: boolean }>
  onCliChatEvent(listener: (event: CliChatEvent) => void): () => void
}
