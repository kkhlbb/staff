import { M1_LOCAL_ERRORS } from '../../desktop/main/project-agent/m1LocalTransport'
import type { LocalM1Client } from '../localClient'
import { createStdioServer } from '../stdio'
import { createProjectDefinition, runCreateProject } from '../tools/create-project'
import { describeProjectDefinition, runDescribeProject } from '../tools/describe-project'
import type { ToolSpec } from '../tools/index'
import { runStageChange, stageChangeDefinition } from '../tools/stage-draft'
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

function arbitraryPathTool(
  client: LocalM1Client,
  spec: { definition: ToolSpec['definition']; run: ToolSpec['run'] },
): ToolSpec {
  return {
    definition: spec.definition,
    async run(args) {
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('INVALID_REQUEST')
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
    define('authorizeProject', '按项目 ID 请求用户在寸链桌面确认读取已打开的项目。', project),
    define('getContext', '读取获准项目的草稿、写入状态和外部活动。', project),
    define('getExternalActivities', '读取获准项目的外部活动和草稿修订。', project),
    define('acquireWriter', '请求用户允许写入此项目的草稿。', writer),
    define('takeOverWriter', '请求用户接管此项目的草稿写入。', writer),
    define('readWriterContext', '读取当前写入权限对应的草稿和基准。', project),
    define('stageChange', '创建隔套草稿或补充同一任务缺少的尺寸。尺寸使用 q 整数单位。', stage),
    define('revokeWriter', '释放当前连接持有的写入权限。', project),
    define('moveRightHoleX', '沿 X 轴移动安装板右孔。从 readWriterContext 获取文件基准及安装板草稿修订；deltaQ 每单位为 0.0001 mm。', {
      ...project, baseRevision: { type: 'string' }, expectedDraftRevision: { type: 'string' },
      idempotencyKey: { type: 'string' }, deltaQ: { type: 'integer', not: { const: 0 } },
    }),
  ]
}

export function createLocalBridgeServer(client: LocalM1Client, version: () => Promise<string>) {
  return createStdioServer({
    name: 'cunlian-local',
    version,
    instructions: '支持在任意合法绝对路径新建 .cunlian 项目、读取项目及暂存草稿修改；已打开窗口的项目也可按项目 ID 协作。正式版本提交必须由人工在寸链桌面确认。',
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
      await client.ready().catch(() => mcpLog('本地桌面端点未就绪'))
    },
  })
}
