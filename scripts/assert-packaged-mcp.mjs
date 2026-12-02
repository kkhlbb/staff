import { spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import path from 'node:path'

// Pass an actual Resources (macOS) directory containing cunlian-agent/cunlian-mcp.
const resources = process.argv[2]
if (!resources) {
  throw new Error('Usage: node scripts/assert-packaged-mcp.mjs <packaged-resources-directory>')
}

const resolvedResources = path.resolve(resources)
const mcpBinary = path.join(resolvedResources, 'cunlian-agent', 'cunlian-mcp')
if (!statSync(mcpBinary).isFile()) {
  throw new Error(`MCP_NOT_PACKAGED: ${mcpBinary} absent`)
}

const requests = [
  {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'assert-packaged-mcp', version: '0' },
    },
  },
  {
    jsonrpc: '2.0',
    method: 'notifications/initialized',
  },
  {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/list',
    params: {},
  },
]

const input = requests.map((frame) => JSON.stringify(frame)).join('\n') + '\n'
const result = spawnSync(mcpBinary, [], {
  input,
  encoding: 'utf8',
  timeout: 20_000,
})

if (result.error) {
  throw new Error(`MCP_SPAWN_FAILED: ${result.error.message}`)
}
if (result.status !== 0) {
  throw new Error(
    `MCP_NONZERO_EXIT (status=${result.status}, signal=${result.signal}):\nstderr:\n${result.stderr}\nstdout:\n${result.stdout}`,
  )
}

const lines = result.stdout
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line.length > 0)

const frames = lines.map((line, index) => {
  try {
    return JSON.parse(line)
  } catch (error) {
    throw new Error(`MCP_INVALID_JSON_LINE[${index}]: ${error instanceof Error ? error.message : String(error)}\nline: ${line}`)
  }
})

const initFrame = frames.find((frame) => frame.id === 1)
if (!initFrame || initFrame.jsonrpc !== '2.0' || initFrame.error || !initFrame.result) {
  throw new Error(`MCP_INIT_FAILED: ${JSON.stringify(initFrame)}`)
}

const listFrame = frames.find((frame) => frame.id === 2)
if (!listFrame || listFrame.jsonrpc !== '2.0' || listFrame.error || !Array.isArray(listFrame.result?.tools)) {
  throw new Error(`MCP_TOOLS_LIST_FAILED: ${JSON.stringify(listFrame)}`)
}

const tools = listFrame.result.tools
if (tools.length < 10) {
  throw new Error(`MCP_TOO_FEW_TOOLS: expected >= 10, got ${tools.length}`)
}

for (const tool of tools) {
  const schema = tool?.inputSchema
  const name = tool?.name ?? '<unnamed>'
  if (!schema || typeof schema !== 'object' || schema.type !== 'object') {
    throw new Error(`MCP_INVALID_SCHEMA_TYPE (${name}): expected type === 'object', got ${JSON.stringify(schema?.type)}`)
  }
  const props = schema.properties
  if (!props || typeof props !== 'object' || Array.isArray(props)) {
    throw new Error(`MCP_INVALID_SCHEMA_PROPERTIES (${name}): inputSchema.properties must be an object`)
  }
  for (const forbidden of ['oneOf', 'allOf', 'anyOf']) {
    if (forbidden in schema) {
      throw new Error(`MCP_FORBIDDEN_TOP_LEVEL_COMBINATOR (${name}): inputSchema must not contain top-level "${forbidden}"`)
    }
  }
}

console.log(
  JSON.stringify(
    {
      status: 'PACKAGED_MCP_VERIFIED',
      mcpBinary,
      toolCount: tools.length,
      tools: tools.map((t) => t.name),
    },
    null,
    2,
  ),
)
