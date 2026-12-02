import { M1_LOCAL_ERRORS } from '../../desktop/main/project-agent/m1LocalTransport'
import type { LocalM1Client } from '../localClient'
import { createStdioServer } from '../stdio'
import { assembly3dDefinition, runAssembly3d } from '../tools/assembly-3d'
import { calcChainDefinition, runCalcChain } from '../tools/calc-chain'
import { checkRequirementDefinition, runCheckRequirement } from '../tools/check-requirement'
import { createProjectDefinition, runCreateProject } from '../tools/create-project'
import { describeProjectDefinition, runDescribeProject } from '../tools/describe-project'
import { importStepTool, runImportStep } from '../tools/import-step'
import type { ToolSpec } from '../tools/index'
import { readTaskbookDefinition, runReadTaskbook } from '../tools/read-taskbook'
import { renderDrawingDefinition, runRenderDrawing } from '../tools/render-drawing'
import { renderPreviewPngDefinition, runRenderPreviewPng } from '../tools/render-preview'
import { runStageChange, stageChangeDefinition } from '../tools/stage-draft'
import { runUndoDraft, undoDraftDefinition } from '../tools/undo-draft'
import { ToolInputError } from './args'
import catalog from '../../cloud/contracts/mcp-gdt-tools.json' with { type: 'json' }
import compliantCatalog from '../../cloud/contracts/mcp-compliant-tools.json' with { type: 'json' }
import { mcpLog } from './log'

import reportCatalog from '../../cloud/contracts/mcp-report-tools.json' with { type: 'json' }

const featureTools = [...catalog.tools, ...compliantCatalog.tools, ...reportCatalog.tools]

const project = { projectId: { type: 'string' } }
const writer = { ...project, expectedWriterEpoch: { type: 'integer', minimum: 0 } }
const dimensions = {
  innerDiameterQ: { type: 'integer', minimum: 1 },
  outerDiameterQ: { type: 'integer', minimum: 1 },
  lengthQ: { type: 'integer', minimum: 1 },
}
const revision = { type: ['string', 'null'] }
const stage = {
  ...project,
  change: {
    type: 'object',
    properties: {
      baseRevision: revision,
      expectedDraftRevision: revision,
      idempotencyKey: { type: 'string' },
      operation: {
        type: 'object',
        properties: { type: { enum: ['createSpacerDraft', 'resumeSpacerDraft'] }, taskId: { type: 'string' }, ...dimensions },
        required: ['type'],
        additionalProperties: false,
      },
      sources: {
        type: 'object',
        properties: Object.fromEntries(Object.keys(dimensions).map(key => [key, {
          type: 'object', properties: { type: { const: 'userInput' } }, required: ['type'], additionalProperties: false,
        }])),
        additionalProperties: false,
      },
    },
    required: ['baseRevision', 'expectedDraftRevision', 'idempotencyKey', 'operation', 'sources'],
    additionalProperties: false,
  },
}

const OFFLINE_FALLBACK_ERRORS = new Set([
  'DESKTOP_TIMEOUT',
  'DESKTOP_DISCONNECTED',
  'LOCAL_ENDPOINT_UNAVAILABLE',
  'INITIALIZE_REQUIRED',
])

const LEGACY_M1_NOTICE = '[仅限旧版窗口会话/隔套或安装板演示；常规 .cunlian 文件请直接使用 describe_project / import_step / stage_change / analyze_assembly_3d，无需授权弹窗]'

function arbitraryPathTool(
  client: LocalM1Client,
  spec: { definition: ToolSpec['definition']; run: ToolSpec['run'] },
): ToolSpec {
  return {
    definition: spec.definition,
    async run(args) {
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('INVALID_REQUEST')
      if (typeof client.tryReadyFast === 'function') {
        const socket = await client.tryReadyFast(300)
        if (!socket) {
          return spec.run(args)
        }
      }
      try {
        return await client.call(spec.definition.name, args)
      } catch (error) {
        const code = error instanceof Error ? error.message : ''
        if (OFFLINE_FALLBACK_ERRORS.has(code)) {
          return spec.run(args)
        }
        throw error
      }
    },
  }
}

function toolsFor(client: LocalM1Client): ToolSpec[] {
  const define = (name: string, description: string, properties: Record<string, unknown>): ToolSpec => ({
    definition: { name, title: name, description,
      inputSchema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } },
    async run(args) {
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('INVALID_REQUEST')
      const result = await client.call(name, args)
      if (name !== 'capabilities') return result
      const { protocol, operations, draftOperations } = result
      return { protocol, operations, draftOperations }
    },
  })
  return [
    define('capabilities', '读取本地桥接支持的操作。', {}),
    arbitraryPathTool(client, { definition: createProjectDefinition, run: runCreateProject }),
    arbitraryPathTool(client, { definition: describeProjectDefinition, run: runDescribeProject }),
    arbitraryPathTool(client, { definition: stageChangeDefinition, run: runStageChange }),
    { definition: readTaskbookDefinition, run: runReadTaskbook },
    { definition: calcChainDefinition, run: runCalcChain },
    { definition: checkRequirementDefinition, run: runCheckRequirement },
    { definition: renderDrawingDefinition, run: runRenderDrawing },
    { definition: renderPreviewPngDefinition, run: runRenderPreviewPng },
    { definition: undoDraftDefinition, run: runUndoDraft },
    { definition: assembly3dDefinition, run: runAssembly3d },
    { definition: importStepTool, run: runImportStep },
    define('authorizeProject', `${LEGACY_M1_NOTICE} 按项目 ID 请求用户在寸链桌面确认读取已打开的项目。`, project),
    define('getContext', '读取获准项目的草稿、写入状态和外部活动。', project),
    define('getExternalActivities', '读取获准项目的外部活动和草稿修订。', project),
    define('acquireWriter', `${LEGACY_M1_NOTICE} 请求用户允许写入此项目的草稿。`, writer),
    define('takeOverWriter', `${LEGACY_M1_NOTICE} 请求用户接管此项目的草稿写入。`, writer),
    define('readWriterContext', '读取当前写入权限对应的草稿和基准。', project),
    define('stageChange', `${LEGACY_M1_NOTICE} 创建隔套草稿或补充同一任务缺少的尺寸。尺寸使用 q 整数单位。`, stage),
    define('revokeWriter', '释放当前连接持有的写入权限。', project),
    define('moveRightHoleX', `${LEGACY_M1_NOTICE} 沿 X 轴移动安装板右孔。从 readWriterContext 获取文件基准及安装板草稿修订；deltaQ 每单位为 0.0001 mm。`, {
      ...project, baseRevision: { type: 'string' }, expectedDraftRevision: { type: 'string' },
      idempotencyKey: { type: 'string' }, deltaQ: { type: 'integer', not: { const: 0 } },
    }),
  ]
}

export function createLocalBridgeServer(client: LocalM1Client, version: () => Promise<string>) {
  return createStdioServer({
    name: 'cunlian-local',
    version,
    instructions: '所有基于路径的工具（create_project / describe_project / import_step / stage_change / undo_draft / read_taskbook / calc_chain / check_requirement / render_drawing / render_preview_png / analyze_assembly_3d）均直接读写任意合法绝对路径的 .cunlian 文件，无需调用 authorizeProject 或 acquireWriter，也无需桌面授权弹窗。authorizeProject / acquireWriter / takeOverWriter / stageChange / moveRightHoleX 仅限旧版已打开窗口会话（隔套/安装板演示）按项目 ID 协作使用。正式版本提交必须由人工在寸链桌面确认。',
    tools: () => [
      ...toolsFor(client),
      ...featureTools.filter(tool => client.supports(tool.name)).map(tool => ({
        definition: { ...tool, title: tool.name },
        run: (args: unknown) => client.call(tool.name, args),
      })),
    ],
    toolError(error) {
      if (error instanceof ToolInputError) {
        if (error.detail === 'HUMAN_CONFIRMATION_REQUIRED') {
          return { code: 'HUMAN_CONFIRMATION_REQUIRED', message: error.message, detail: error.detail }
        }
        const mapped = error.code === 'NOT_FOUND' ? 'NOT_FOUND' : error.code === 'INVALID_ARGUMENTS' ? 'INVALID_REQUEST' : 'STEP_FAILED'
        return { code: mapped, message: error.message, detail: error.detail }
      }
      const code = error instanceof Error ? error.message : ''
      const safe = M1_LOCAL_ERRORS.has(code) || ['DESKTOP_TIMEOUT', 'DESKTOP_DISCONNECTED', 'UNSAFE_ENDPOINT',
        'UNTRUSTED_PEER', 'INCOMPATIBLE_BRIDGE', 'INITIALIZE_REQUIRED', 'BUSY'].includes(code) ? code : 'STEP_FAILED'
      return { code: safe, message: safe, detail: null }
    },
    initialize(params) {
      client.initialize((params as { clientInfo?: { name?: unknown } } | undefined)?.clientInfo?.name)
    },
    async prepareCall(name) {
      if (featureTools.some(tool => tool.name === name)) await client.ready()
    },
    async list() {
      const socket = typeof client.tryReadyFast === 'function'
        ? await client.tryReadyFast(300)
        : await client.ready().catch(() => null)
      if (!socket) mcpLog('本地桌面端点未就绪')
    },
  })
}
