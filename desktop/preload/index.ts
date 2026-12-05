import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { M1ModelResult } from '../shared/project-agent/m1-model-api'
import type {
  CliAgentDetection,
  CliChatEvent,
  CliChatSendResult,
  M1WorkbenchEvent,
} from '../shared/project-agent/m1-workbench'
import type { M2PreviewEvent, M2Result } from '../shared/project-agent/m2-preview'
import type { M3ExternalProjectEvent } from '../shared/project-agent/m3-lifecycle'
import {
  IPC_CHANNELS,
  IPC_EVENTS,
  M1_READ_CAPABILITIES,
  type CunlianApi,
  type CunlianDesktopApi,
  type EditorFlushedPayload,
  type EditorFlushRequest,
  type MenuActionPayload,
  type WindowChromeInfo,
} from '../shared/contracts'

/**
 * 只暴露具体函数：
 * - 不暴露 `ipcRenderer`、`send`、`invoke` 或任意 channel 字符串；
 * - 订阅时剥离 Electron 的 event 对象，返回取消订阅函数；
 * - 入参由 renderer 侧尽量收紧，主进程仍会独立校验 schema 与 sender。
 */
function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, wrapped)
  return () => {
    ipcRenderer.removeListener(channel, wrapped)
  }
}

async function invokeResult<T>(
  channel: string,
  code: 'DISCONNECTED' | 'BACKEND_UNAVAILABLE',
  message: string,
  ...args: unknown[]
): Promise<M2Result<T>> {
  try {
    return (await ipcRenderer.invoke(channel, ...args)) as M2Result<T>
  } catch {
    return { ok: false, error: { code, message } }
  }
}

async function invokeFlat<T>(channel: string, message: string, ...args: unknown[]): Promise<T> {
  try {
    return (await ipcRenderer.invoke(channel, ...args)) as T
  } catch {
    return { ok: false, code: 'DISCONNECTED', message } as T
  }
}

const invokeM1 = <T>(channel: string, ...args: unknown[]): Promise<M1ModelResult<T>> =>
  invokeResult<T>(channel, 'DISCONNECTED', 'M1 工作台连接已断开', ...args) as Promise<M1ModelResult<T>>

const invokeM2 = <T>(channel: string, request: unknown): Promise<M2Result<T>> =>
  invokeResult<T>(channel, 'DISCONNECTED', 'M2 预览连接已断开', request)

const invokeM3 = <T>(channel: string, request: unknown): Promise<M2Result<T>> =>
  invokeResult<T>(channel, 'BACKEND_UNAVAILABLE', '项目连接已断开', request)

/** 统一管理带 subscriptionId 的主进程事件订阅与退订。 */
async function subscribeScoped<TEvent>(options: {
  readonly eventChannel: string
  readonly subscribeChannel: string
  readonly unsubscribeChannel: string
  readonly subscribeArgs: (subscriptionId: string) => unknown[]
  readonly filter?: (value: TEvent) => boolean
  readonly disconnectCode?: 'DISCONNECTED' | 'BACKEND_UNAVAILABLE'
  readonly disconnectMessage?: string
  readonly listener: (value: TEvent) => void
}): Promise<M2Result<{ readonly subscriptionId: string; readonly unsubscribe: () => void }>> {
  const subscriptionId = globalThis.crypto.randomUUID()
  let active = true
  const receive = (_event: unknown, id: string, value: TEvent) => {
    if (active && id === subscriptionId && (!options.filter || options.filter(value))) {
      options.listener(value)
    }
  }
  const remove = () => {
    active = false
    ipcRenderer.removeListener(options.eventChannel, receive)
  }
  ipcRenderer.on(options.eventChannel, receive)
  try {
    const result = (await ipcRenderer.invoke(
      options.subscribeChannel,
      ...options.subscribeArgs(subscriptionId),
    )) as M2Result<{ readonly subscriptionId?: string }>
    if (!result.ok) {
      remove()
      return result
    }
    return {
      ok: true,
      value: {
        ...result.value,
        subscriptionId: result.value?.subscriptionId ?? subscriptionId,
        unsubscribe() {
          if (!active) return
          remove()
          void ipcRenderer.invoke(options.unsubscribeChannel, subscriptionId).catch(() => {})
        },
      },
    }
  } catch {
    remove()
    return {
      ok: false,
      error: {
        code: options.disconnectCode ?? 'DISCONNECTED',
        message: options.disconnectMessage ?? '订阅连接已断开',
      },
    }
  }
}

/** 声明式单参直通 IPC 绑定表。 */
const DIRECT_CHANNEL_MAP = {
  requestM1ProjectAuthorization: IPC_CHANNELS.m1RequestAuthorization,
  revokeM1ProjectAuthorization: IPC_CHANNELS.m1RevokeAuthorization,
  getM1ProjectContext: IPC_CHANNELS.m1GetProjectContext,
  readM1ProjectEvents: IPC_CHANNELS.m1ReadProjectEvents,
  subscribeM1ProjectEvents: IPC_CHANNELS.m1SubscribeProjectEvents,
  cancelM1ProjectSubscription: IPC_CHANNELS.m1CancelProjectSubscription,
  stepExport: IPC_CHANNELS.stepExport,
  stepCancel: IPC_CHANNELS.stepCancel,
  newProject: IPC_CHANNELS.projectNew,
  stageDraft: IPC_CHANNELS.projectStage,
  saveProject: IPC_CHANNELS.projectSave,
  saveProjectAs: IPC_CHANNELS.projectSaveAs,
  relinkRecent: IPC_CHANNELS.recentRelink,
  restoreRecovery: IPC_CHANNELS.recoveryRestore,
  readAttachment: IPC_CHANNELS.sourceRead,
  revealProject: IPC_CHANNELS.projectReveal,
  inspectV2: IPC_CHANNELS.migrationInspect,
  commitV2: IPC_CHANNELS.migrationCommit,
  pickModel: IPC_CHANNELS.modelPick,
  readModel: IPC_CHANNELS.modelRead,
  commitModel: IPC_CHANNELS.modelCommit,
  releaseModel: IPC_CHANNELS.modelRelease,
  linkModel: IPC_CHANNELS.modelLink,
  updateSpacerDrawing: IPC_CHANNELS.drawingUpdateSpacer,
  exportDrawingPdf: IPC_CHANNELS.drawingExportPdf,
  exportDrawingSvg: IPC_CHANNELS.drawingExportSvg,
  exportDrawingDxfR12: IPC_CHANNELS.drawingExportDxfR12,
  exportDrawingDxf2000: IPC_CHANNELS.drawingExportDxf2000,
  stageChangeDraft: IPC_CHANNELS.changeStage,
  previewChange: IPC_CHANNELS.changePreview,
  applyChange: IPC_CHANNELS.changeApply,
  bindParameter: IPC_CHANNELS.changeBind,
  unbindParameter: IPC_CHANNELS.changeUnbind,
  compareDrawings: IPC_CHANNELS.changeCompare,
  restoreRevisionDraft: IPC_CHANNELS.changeRestore,
  importSource: IPC_CHANNELS.sourceImport,
  importSketchImage: IPC_CHANNELS.sketchImageImport,
  ingestSketchReadings: IPC_CHANNELS.sketchIngestReadings,
  stageRequirementEdit: IPC_CHANNELS.requirementEdit,
  confirmRequirement: IPC_CHANNELS.requirementConfirm,
  runExtraction: IPC_CHANNELS.extractionRun,
  decideExtraction: IPC_CHANNELS.extractionDecide,
  cancelExtraction: IPC_CHANNELS.extractionCancel,
  deleteExtractionDraft: IPC_CHANNELS.extractionDeleteDraft,
  confirmExtractionBatch: IPC_CHANNELS.extractionConfirmBatch,
  attestExtractionUnits: IPC_CHANNELS.extractionAttestUnits,
  revokeExtractionUnits: IPC_CHANNELS.extractionRevokeUnits,
} as const

/** 声明式无参（默认传 `{}`）直通 IPC 绑定表。 */
const EMPTY_ARG_CHANNEL_MAP = {
  getFeatureFlags: IPC_CHANNELS.featureFlagsGet,
  listRecent: IPC_CHANNELS.recentList,
  listRecovery: IPC_CHANNELS.recoveryList,
  reattachSession: IPC_CHANNELS.sessionReattach,
  requestClose: IPC_CHANNELS.windowRequestClose,
} as const

/** 声明式 M1 / M2 / M3 带断连兜底的 IPC 绑定表。 */
const M1_CHANNEL_MAP = {
  detectM1LocalAgents: IPC_CHANNELS.detectM1LocalAgents,
  registerM1LocalAgent: IPC_CHANNELS.registerM1LocalAgent,
  listM1ModelApiModels: IPC_CHANNELS.listM1ModelApiModels,
  getM1LocalAgentInstallInfo: IPC_CHANNELS.getM1LocalAgentInstallInfo,
  getM1ConnectionStatus: IPC_CHANNELS.getM1ConnectionStatus,
  testM1ModelApiConnection: IPC_CHANNELS.testM1ModelApiConnection,
  sendM1ChatMessage: IPC_CHANNELS.sendM1ChatMessage,
  cancelM1ChatMessage: IPC_CHANNELS.cancelM1ChatMessage,
  getM1ExternalActivities: IPC_CHANNELS.getM1ExternalActivities,
  reconnectM1Session: IPC_CHANNELS.reconnectM1Session,
  takeoverM1Draft: IPC_CHANNELS.takeoverM1Draft,
} as const

const M2_CHANNEL_MAP = {
  getM2PreviewSnapshot: IPC_CHANNELS.getM2PreviewSnapshot,
  locateM2Evidence: IPC_CHANNELS.locateM2Evidence,
  retryM2Drawing: IPC_CHANNELS.retryM2Drawing,
  submitM2Clarification: IPC_CHANNELS.submitM2Clarification,
} as const

const M3_CHANNEL_MAP = {
  commitM3ApprovedDraft: IPC_CHANNELS.commitM3ApprovedDraft,
  undoDraftChange: IPC_CHANNELS.undoDraftChange,
  getMigrationReport: IPC_CHANNELS.getMigrationReport,
  openExternalProjectResult: IPC_CHANNELS.openExternalProjectResult,
} as const

const GDT_ACTION_MAP = {
  getGdtCapability: 'capabilities',
  stageDatum: 'stage_datum',
  stageGdt: 'stage_gdt',
  analyzeGdtStackup: 'analyze_gdt_stackup',
  stagePhysics: 'stage_physics',
  importMicMatrix: 'import_mic_matrix',
  exportSimulationReport: 'export_simulation_report',
  analyzeCompliantStackup: 'analyze_compliant_stackup',
  detectFeaSidecars: 'detect_fea_sidecars',
} as const

const FLAT_FALLBACK_CHANNEL_MAP = {
  importStepToProject: [IPC_CHANNELS.importStepToProject, 'STEP 导入连接已断开'],
  evaluateAssemblyGeometry: [IPC_CHANNELS.evaluateAssemblyGeometry, '装配几何内核连接已断开'],
  suggestAssemblyMates: [IPC_CHANNELS.suggestAssemblyMates, '装配配合推导连接已断开'],
  runAssemblySolver: [IPC_CHANNELS.runAssemblySolver, '装配求解器连接已断开'],
  exportAssemblyCad: [IPC_CHANNELS.exportAssemblyCad, 'CAD 导出连接已断开'],
  stageAssemblyPatch: [IPC_CHANNELS.stageAssemblyPatch, '装配草稿保存连接已断开'],
} as const

function mapEntries<K extends string, V, R>(
  record: Readonly<Record<K, V>>,
  fn: (value: V) => R,
): Record<K, R> {
  const out = {} as Record<K, R>
  for (const [key, value] of Object.entries(record) as [K, V][]) {
    out[key] = fn(value)
  }
  return out
}

const api = {
  ...mapEntries(DIRECT_CHANNEL_MAP, (ch) => (request: unknown) => ipcRenderer.invoke(ch, request)),
  ...mapEntries(EMPTY_ARG_CHANNEL_MAP, (ch) => () => ipcRenderer.invoke(ch, {})),
  ...mapEntries(M1_CHANNEL_MAP, (ch) => (...args: unknown[]) => invokeM1(ch, ...args)),
  ...mapEntries(M2_CHANNEL_MAP, (ch) => (request: unknown) => invokeM2(ch, request)),
  ...mapEntries(M3_CHANNEL_MAP, (ch) => (request: unknown) => invokeM3(ch, request)),
  ...mapEntries(GDT_ACTION_MAP, (action) => (...args: unknown[]) => invokeM1(IPC_CHANNELS.gdt, action, ...args)),
  ...mapEntries(FLAT_FALLBACK_CHANNEL_MAP, ([ch, msg]) => (request: unknown) => invokeFlat(ch, msg, request)),

  setFeature3dAssemblyM1: (enabled: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.featureFlagsSet3dAssemblyM1, { enabled }),
  openProject: (request?: unknown) => ipcRenderer.invoke(IPC_CHANNELS.projectOpen, request ?? {}),
  getM1ReadCapabilities: () => M1_READ_CAPABILITIES,

  detectCliAgents: async () => {
    try {
      return (await ipcRenderer.invoke(IPC_CHANNELS.detectCliAgents)) as CliAgentDetection[]
    } catch {
      return []
    }
  },
  sendCliChat: (request: unknown) =>
    invokeFlat<CliChatSendResult>(IPC_CHANNELS.sendCliChat, 'CLI 桥接连接已断开', request),
  stopCliChat: async (turnId: string) => {
    try {
      return (await ipcRenderer.invoke(IPC_CHANNELS.stopCliChat, turnId)) as { ok: boolean }
    } catch {
      return { ok: false }
    }
  },

  onCliChatEvent: (listener: (payload: CliChatEvent) => void) =>
    subscribe<CliChatEvent>(IPC_EVENTS.cliChatEvent, listener),
  onMenuAction: (listener: (payload: MenuActionPayload) => void) =>
    subscribe<MenuActionPayload>(IPC_EVENTS.menuAction, listener),
  onEditorFlush: (listener: (payload: EditorFlushRequest) => void) =>
    subscribe<EditorFlushRequest>(IPC_EVENTS.editorFlush, listener),
  respondEditorFlush: (payload: EditorFlushedPayload) => {
    ipcRenderer.send(IPC_EVENTS.editorFlushed, payload)
  },

  subscribeM3ExternalProjectEvents: (listener: (value: M3ExternalProjectEvent) => void) =>
    subscribeScoped<M3ExternalProjectEvent>({
      eventChannel: IPC_CHANNELS.m3ExternalProjectEvent,
      subscribeChannel: IPC_CHANNELS.subscribeM3ExternalProjectEvents,
      unsubscribeChannel: IPC_CHANNELS.unsubscribeM3ExternalProjectEvents,
      subscribeArgs: (id) => [id],
      disconnectCode: 'BACKEND_UNAVAILABLE',
      disconnectMessage: '项目连接已断开',
      listener,
    }),
  subscribeM2PreviewEvents: (request: { readonly projectId: string }, listener: (value: M2PreviewEvent) => void) =>
    subscribeScoped<M2PreviewEvent>({
      eventChannel: IPC_CHANNELS.m2PreviewEvent,
      subscribeChannel: IPC_CHANNELS.subscribeM2PreviewEvents,
      unsubscribeChannel: IPC_CHANNELS.unsubscribeM2PreviewEvents,
      subscribeArgs: (id) => [request, id],
      filter: (value) => value.projectId === request.projectId,
      listener,
    }),
  subscribeM1WorkbenchEvents: (request: unknown, listener: (value: M1WorkbenchEvent) => void) =>
    subscribeScoped<M1WorkbenchEvent>({
      eventChannel: IPC_CHANNELS.m1WorkbenchEvent,
      subscribeChannel: IPC_CHANNELS.subscribeM1WorkbenchEvents,
      unsubscribeChannel: IPC_CHANNELS.unsubscribeM1WorkbenchEvents,
      subscribeArgs: (id) => [request, id],
      listener,
    }),
} as unknown as CunlianApi

contextBridge.exposeInMainWorld('cunlian', api)

const platform =
  process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux'

const windowChrome: WindowChromeInfo = Object.freeze({
  platform,
  hasCustomTitlebar: true,
  titlebarHeightPx: 36,
  rightInsetPx: platform === 'win32' ? 138 : 0,
  leftInsetPx: platform === 'darwin' ? 72 : 0,
})

const desktopApi: CunlianDesktopApi = {
  windowChrome,
  setTitleBarTheme: (theme) => ipcRenderer.invoke(IPC_CHANNELS.windowSetTitleBarTheme, theme),
}

contextBridge.exposeInMainWorld('cunlianDesktop', desktopApi)
