/**
 * 工具 `stage_change`：在任意合法绝对 `.cunlian` 路径上暂存草稿修改（不提交正式版本）。
 *
 * 边界：
 * - 允许代理直接读写任意合法绝对 `.cunlian` 文件的草稿状态（工作草稿 `draft`、3D 装配基准/GD&T/物理参数草稿）；
 * - 严禁推进 `fileRevisions` 或 `currentRevisionId`；
 * - 任何尝试通过 MCP 自动提交正式版本（formal commit）的请求一律拒绝（`HUMAN_CONFIRMATION_REQUIRED`）。
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { formatMm } from '../../src/domain/units'
import {
  assemblyModelV1Schema,
  datumDefinitionSchema,
  gdtFeatureControlEditSchema,
} from '../../src/project-file/assembly3d'
import { decodeProjectFile, encodeProjectFile } from '../../src/project-file/codec'
import type { ProjectFileSnapshot } from '../../src/project-file/types'
import { physicsPatchSchema, stagePhysicsPatch } from '../lib/compliant'
import { assemblyWarnings, stageControls, stageDatums } from '../lib/gdt'
import {
  asObject,
  readString,
  requireCunlianPath,
  ToolInputError,
} from '../lib/args'
import { sha256, success } from '../lib/format'

const FORBIDDEN_FORMAL_COMMIT_OPERATIONS = new Set([
  'commit',
  'commit_formal_version',
  'commit_formal',
  'commitM3ApprovedDraft',
  'publish_formal_version',
  'advance_formal_version',
])

const draftTermSchema = z.strictObject({
  id: z.string().min(1).max(120),
  symbol: z.string().min(1).max(32),
  name: z.string().max(120),
  nominal: z.string().max(32),
  lower: z.string().max(32),
  upper: z.string().max(32),
  sign: z.union([z.literal(1), z.literal(-1)]),
  sourceNote: z.string().max(500).default(''),
  termRevision: z.int().positive().default(1),
})

const updateDraftPayloadSchema = z.strictObject({
  terms: z.array(draftTermSchema).min(2).max(20).optional(),
  targetMin: z.string().max(32).optional(),
  targetMax: z.string().max(32).optional(),
  assumptions: z.string().max(2000).optional(),
}).refine(
  (value) =>
    value.terms !== undefined ||
    value.targetMin !== undefined ||
    value.targetMax !== undefined ||
    value.assumptions !== undefined,
  { message: 'update_draft 至少需要提供一个待修改字段（terms / targetMin / targetMax / assumptions）' },
)

const stageDatumItemsSchema = z.array(datumDefinitionSchema).min(1).max(64)
const stageGdtItemsSchema = z.array(gdtFeatureControlEditSchema).min(1).max(64)
const stageMateItemsSchema = assemblyModelV1Schema.shape.mates.min(1).max(64)
const stageMeasurementItemsSchema = assemblyModelV1Schema.shape.measurements.min(1).max(64)

function upsertAssemblyItems<T extends { id: string }>(existing: readonly T[], incoming: readonly T[]): T[] {
  const entries = new Map(existing.map((item) => [item.id, item]))
  const seen = new Set<string>()
  for (const item of incoming) {
    if (seen.has(item.id)) {
      throw new Error(`重复的实体 ID：${item.id}`)
    }
    seen.add(item.id)
    entries.set(item.id, item)
  }
  return [...entries.values()]
}

export const stageChangeDefinition = {
  name: 'stage_change',
  title: '在任意 .cunlian 路径上暂存草稿修改',
  description:
    '对任意合法绝对 `.cunlian` 项目文件暂存草稿变更（支持 update_draft、stage_datum、stage_gdt、stage_physics、stage_mate、stage_measurement）。仅修改草稿/工作态，绝不提交或推进正式版本；正式版本提交必须由人工在桌面端确认。',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      path: { type: 'string', description: '目标 .cunlian 项目文件的绝对路径。' },
      operation: {
        type: 'string',
        enum: ['update_draft', 'stage_datum', 'stage_gdt', 'stage_physics', 'stage_mate', 'stage_measurement'],
        description: '草稿修改操作类型。严禁正式版本提交。',
      },
      draft: {
        type: 'object',
        description: 'operation=update_draft 时必填：要更新的尺寸链草稿字段（terms/targetMin/targetMax/assumptions）。',
      },
      datums: {
        type: 'array',
        description: 'operation=stage_datum 时必填：待暂存的基准定义数组。',
      },
      controls: {
        type: 'array',
        description: 'operation=stage_gdt 时必填：待暂存的 GD&T 公差控制数组。',
      },
      physics: {
        type: 'object',
        description: 'operation=stage_physics 时必填：待暂存的柔性/物理参数补丁。',
      },
      mates: {
        type: 'array',
        description: 'operation=stage_mate 时必填：待暂存的 3D 装配配合数组（写入 assembly3d.mates，按 id 合并更新）。',
      },
      measurements: {
        type: 'array',
        description: 'operation=stage_measurement 时必填：待暂存的 3D 测量环数组（写入 assembly3d.measurements，按 id 合并更新）。',
      },
    },
    required: ['path', 'operation'],
  },
} as const

export const MAX_DRAFT_CHECKPOINTS = 20

export function checkpointDirFor(targetPath: string): string {
  return `${targetPath}.checkpoints`
}

export interface DraftCheckpointEntry {
  checkpointId: string
  filePath: string
}

export async function listDraftCheckpoints(targetPath: string): Promise<DraftCheckpointEntry[]> {
  const dir = checkpointDirFor(targetPath)
  const names = await readdir(dir).catch(() => [] as string[])
  return names
    .filter((name) => name.endsWith('.cunlian') && !name.startsWith('.'))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({
      checkpointId: name.slice(0, -'.cunlian'.length),
      filePath: path.join(dir, name),
    }))
}

export async function saveDraftCheckpoint(targetPath: string, bytes: Uint8Array): Promise<string> {
  const dir = checkpointDirFor(targetPath)
  await mkdir(dir, { recursive: true })
  const existing = await listDraftCheckpoints(targetPath)
  let maxSeq = 0
  for (const item of existing) {
    const match = /-(\d{6})$/.exec(item.checkpointId)
    if (match) {
      const parsed = Number.parseInt(match[1]!, 10)
      if (Number.isFinite(parsed) && parsed > maxSeq) maxSeq = parsed
    }
  }
  const stamp = new Date().toISOString().replace(/[-:.]/g, '')
  const seq = String(maxSeq + 1).padStart(6, '0')
  const checkpointId = `${stamp}-${seq}`
  const checkpointPath = path.join(dir, `${checkpointId}.cunlian`)
  await writeAtomic(checkpointPath, bytes)

  const after = await listDraftCheckpoints(targetPath)
  if (after.length > MAX_DRAFT_CHECKPOINTS) {
    const overflow = after.slice(0, after.length - MAX_DRAFT_CHECKPOINTS)
    await Promise.all(overflow.map((entry) => unlink(entry.filePath).catch(() => {})))
  }

  return checkpointId
}

export async function writeAtomic(targetPath: string, bytes: Uint8Array): Promise<void> {
  const dir = path.dirname(targetPath)
  const tempPath = path.join(dir, `.${path.basename(targetPath)}.${randomUUID()}.tmp`)
  try {
    await writeFile(tempPath, bytes)
    await rename(tempPath, targetPath)
  } catch (error) {
    await unlink(tempPath).catch(() => {})
    throw error
  }
}

export async function runStageChange(rawArguments: unknown): Promise<Record<string, unknown>> {
  const args = asObject(rawArguments ?? {}, 'arguments')
  const targetPath = requireCunlianPath(
    readString(args, 'path', { required: true, maxLength: 4096 })!,
    'path',
  )
  const operation = readString(args, 'operation', { required: true, maxLength: 64 })!

  if (FORBIDDEN_FORMAL_COMMIT_OPERATIONS.has(operation) || /commit.*formal|formal.*commit/i.test(operation)) {
    throw new ToolInputError(
      'INVALID_ARGUMENTS',
      '正式版本提交必须由人工在桌面端确认，MCP 禁止自动提交正式版本',
      'HUMAN_CONFIRMATION_REQUIRED',
    )
  }

  if (
    operation !== 'update_draft' &&
    operation !== 'stage_datum' &&
    operation !== 'stage_gdt' &&
    operation !== 'stage_physics' &&
    operation !== 'stage_mate' &&
    operation !== 'stage_measurement'
  ) {
    throw new ToolInputError(
      'INVALID_ARGUMENTS',
      'operation 只接受 update_draft / stage_datum / stage_gdt / stage_physics / stage_mate / stage_measurement',
      operation,
    )
  }

  const info = await stat(targetPath).catch(() => null)
  if (info === null || !info.isFile()) {
    throw new ToolInputError('NOT_FOUND', '项目文件不存在或不是普通文件', targetPath)
  }

  const bytes = new Uint8Array(await readFile(targetPath))
  const baseRevision = await sha256(bytes)
  const decoded = await decodeProjectFile(bytes)
  if (!decoded.ok) {
    throw new ToolInputError(
      'TOOL_FAILED',
      `项目文件读取失败：${decoded.error.message}`,
      decoded.error.code,
    )
  }

  const snapshot: ProjectFileSnapshot = structuredClone(decoded.value.snapshot)
  const originalCurrentRevisionId = snapshot.project.currentRevisionId
  const originalFileRevisionCount = snapshot.fileRevisions.length
  const now = new Date().toISOString()

  let warnings: unknown[] = []

  if (operation === 'update_draft') {
    const parsed = updateDraftPayloadSchema.safeParse(args.draft)
    if (!parsed.success) {
      throw new ToolInputError(
        'INVALID_ARGUMENTS',
        `draft 参数不合法：${parsed.error.issues[0]?.message ?? '格式错误'}`,
        parsed.error.issues[0]?.path.join('.') ?? null,
      )
    }
    const patch = parsed.data
    const currentDraft = snapshot.draft ?? {
      terms: snapshot.project.dimensionChain.terms.map((item) => ({
        id: item.id,
        symbol: item.symbol,
        name: item.name,
        nominal: formatMm(item.nominalQ),
        lower: formatMm(item.lowerDeviationQ),
        upper: formatMm(item.upperDeviationQ),
        sign: item.sign,
        sourceNote: item.sourceNote,
        termRevision: item.termRevision,
      })),
      targetMin: snapshot.project.dimensionChain.target === null ? '' : formatMm(snapshot.project.dimensionChain.target.minQ),
      targetMax: snapshot.project.dimensionChain.target === null ? '' : formatMm(snapshot.project.dimensionChain.target.maxQ),
      assumptions: snapshot.project.dimensionChain.assumptions,
      relationRevision: snapshot.project.relationRevision,
    }
    snapshot.draft = {
      ...currentDraft,
      terms: patch.terms ?? currentDraft.terms,
      targetMin: patch.targetMin ?? currentDraft.targetMin,
      targetMax: patch.targetMax ?? currentDraft.targetMax,
      assumptions: patch.assumptions ?? currentDraft.assumptions,
    }
  } else if (operation === 'stage_datum') {
    if (!snapshot.project.assembly3d) {
      throw new ToolInputError('INVALID_ARGUMENTS', '项目文件不包含 3D 装配，无法暂存基准', 'ASSEMBLY_REQUIRED')
    }
    const parsed = stageDatumItemsSchema.safeParse(args.datums)
    if (!parsed.success) {
      throw new ToolInputError(
        'INVALID_ARGUMENTS',
        `datums 参数不合法：${parsed.error.issues[0]?.message ?? '格式错误'}`,
        parsed.error.issues[0]?.path.join('.') ?? null,
      )
    }
    try {
      const nextAssembly = stageDatums(snapshot.project.assembly3d, {
        projectId: snapshot.project.id,
        expectedWriterEpoch: 0,
        baseRevision,
        expectedDraftRevision: null,
        idempotencyKey: 'mcp-stage-datum',
        items: parsed.data.map((value) => ({
          value,
          evidence: [{
            kind: 'user-attestation' as const,
            actorId: 'mcp-agent',
            at: now,
            sessionSeq: 1,
            sessionLabel: null,
            statement: `MCP draft datum ${value.id}`,
            fieldPath: `datums.${value.id}`,
          }],
        })),
      })
      snapshot.project.assembly3d = nextAssembly
      warnings = assemblyWarnings(nextAssembly)
    } catch (error) {
      throw new ToolInputError(
        'INVALID_ARGUMENTS',
        error instanceof Error ? error.message : '基准定义不合法',
        'INVALID_GDT',
      )
    }
  } else if (operation === 'stage_gdt') {
    if (!snapshot.project.assembly3d) {
      throw new ToolInputError('INVALID_ARGUMENTS', '项目文件不包含 3D 装配，无法暂存 GD&T', 'ASSEMBLY_REQUIRED')
    }
    const parsed = stageGdtItemsSchema.safeParse(args.controls)
    if (!parsed.success) {
      throw new ToolInputError(
        'INVALID_ARGUMENTS',
        `controls 参数不合法：${parsed.error.issues[0]?.message ?? '格式错误'}`,
        parsed.error.issues[0]?.path.join('.') ?? null,
      )
    }
    try {
      const nextAssembly = stageControls(snapshot.project.assembly3d, {
        projectId: snapshot.project.id,
        expectedWriterEpoch: 0,
        baseRevision,
        expectedDraftRevision: null,
        idempotencyKey: 'mcp-stage-gdt',
        items: parsed.data.map((value) => ({
          value,
          evidence: [{
            kind: 'user-attestation' as const,
            actorId: 'mcp-agent',
            at: now,
            sessionSeq: 1,
            sessionLabel: null,
            statement: `MCP draft GD&T ${value.id}`,
            fieldPath: `gdt.${value.id}`,
          }],
        })),
      })
      snapshot.project.assembly3d = nextAssembly
      warnings = assemblyWarnings(nextAssembly)
    } catch (error) {
      throw new ToolInputError(
        'INVALID_ARGUMENTS',
        error instanceof Error ? error.message : 'GD&T 控制不合法',
        'INVALID_GDT',
      )
    }
  } else if (operation === 'stage_physics') {
    if (!snapshot.project.assembly3d) {
      throw new ToolInputError('INVALID_ARGUMENTS', '项目文件不包含 3D 装配，无法暂存物理参数', 'ASSEMBLY_REQUIRED')
    }
    const parsed = physicsPatchSchema.safeParse(args.physics)
    if (!parsed.success) {
      throw new ToolInputError(
        'INVALID_ARGUMENTS',
        `physics 参数不合法：${parsed.error.issues[0]?.message ?? '格式错误'}`,
        parsed.error.issues[0]?.path.join('.') ?? null,
      )
    }
    try {
      const evidenceByField = Object.fromEntries(
        Object.keys(parsed.data).map((field) => [
          `/${field}`,
          [{
            kind: 'user-attestation' as const,
            actorId: 'mcp-agent',
            at: now,
            sessionSeq: 1,
            sessionLabel: null,
            statement: `MCP draft physics /${field}`,
            fieldPath: `physics.${field}`,
          }],
        ]),
      )
      const nextAssembly = stagePhysicsPatch(snapshot.project.assembly3d, {
        projectId: snapshot.project.id,
        expectedWriterEpoch: 0,
        baseRevision,
        expectedDraftRevision: null,
        idempotencyKey: 'mcp-stage-physics',
        physics: parsed.data,
        evidenceByField,
      })
      snapshot.project.assembly3d = nextAssembly
    } catch (error) {
      throw new ToolInputError(
        'INVALID_ARGUMENTS',
        error instanceof Error ? error.message : '物理参数不合法',
        'INVALID_PHYSICS',
      )
    }
  } else if (operation === 'stage_mate') {
    if (!snapshot.project.assembly3d) {
      throw new ToolInputError('INVALID_ARGUMENTS', '项目文件不包含 3D 装配，无法暂存配合', 'ASSEMBLY_REQUIRED')
    }
    const parsed = stageMateItemsSchema.safeParse(args.mates)
    if (!parsed.success) {
      throw new ToolInputError(
        'INVALID_ARGUMENTS',
        `mates 参数不合法：${parsed.error.issues[0]?.message ?? '格式错误'}`,
        parsed.error.issues[0]?.path.join('.') ?? null,
      )
    }
    try {
      const nextMates = upsertAssemblyItems(snapshot.project.assembly3d.mates, parsed.data)
      snapshot.project.assembly3d = assemblyModelV1Schema.parse({
        ...snapshot.project.assembly3d,
        mates: nextMates,
      })
    } catch (error) {
      throw new ToolInputError(
        'INVALID_ARGUMENTS',
        error instanceof Error ? error.message : '3D 配合定义不合法',
        'INVALID_MATE',
      )
    }
  } else if (operation === 'stage_measurement') {
    if (!snapshot.project.assembly3d) {
      throw new ToolInputError('INVALID_ARGUMENTS', '项目文件不包含 3D 装配，无法暂存测量项', 'ASSEMBLY_REQUIRED')
    }
    const parsed = stageMeasurementItemsSchema.safeParse(args.measurements)
    if (!parsed.success) {
      throw new ToolInputError(
        'INVALID_ARGUMENTS',
        `measurements 参数不合法：${parsed.error.issues[0]?.message ?? '格式错误'}`,
        parsed.error.issues[0]?.path.join('.') ?? null,
      )
    }
    try {
      const nextMeasurements = upsertAssemblyItems(snapshot.project.assembly3d.measurements, parsed.data)
      snapshot.project.assembly3d = assemblyModelV1Schema.parse({
        ...snapshot.project.assembly3d,
        measurements: nextMeasurements,
      })
    } catch (error) {
      throw new ToolInputError(
        'INVALID_ARGUMENTS',
        error instanceof Error ? error.message : '3D 测量定义不合法',
        'INVALID_MEASUREMENT',
      )
    }
  }

  // 红线断言：草稿暂存绝不推进正式版本指针或历史正式版本列表。
  if (
    snapshot.project.currentRevisionId !== originalCurrentRevisionId ||
    snapshot.fileRevisions.length !== originalFileRevisionCount
  ) {
    throw new ToolInputError(
      'TOOL_FAILED',
      '草稿操作意外修改了正式版本，已中止写入',
      'HUMAN_CONFIRMATION_REQUIRED',
    )
  }

  snapshot.project.updatedAt = now

  const encoded = await encodeProjectFile(snapshot)
  if (!encoded.ok) {
    throw new ToolInputError(
      'TOOL_FAILED',
      `草稿写入编码失败：${encoded.error.message}`,
      encoded.error.code,
    )
  }

  const checkpointId = await saveDraftCheckpoint(targetPath, bytes)
  const encodedSha256 = await sha256(encoded.value.bytes)

  await writeAtomic(targetPath, encoded.value.bytes)

  // 独立回读磁盘并校验：确保写入结果可完整解码且未触碰正式版本。
  const verifyBytes = new Uint8Array(await readFile(targetPath))
  const verified = await decodeProjectFile(verifyBytes)
  const validationErrors: string[] = []
  if (!verified.ok) {
    validationErrors.push(`decode failed: ${verified.error.code} (${verified.error.message})`)
  } else {
    if (verified.value.snapshot.project.currentRevisionId !== originalCurrentRevisionId) {
      validationErrors.push('currentRevisionId changed unexpectedly')
    }
    if (verified.value.snapshot.fileRevisions.length !== originalFileRevisionCount) {
      validationErrors.push('fileRevisions count changed unexpectedly')
    }
  }
  const nextSha256 = await sha256(verifyBytes)
  if (nextSha256 !== encodedSha256) {
    validationErrors.push('disk sha256 mismatch after write')
  }
  if (validationErrors.length > 0) {
    throw new ToolInputError(
      'TOOL_FAILED',
      `草稿落盘后独立校验失败：${validationErrors.join('；')}`,
      validationErrors.join('; '),
    )
  }

  return success('stage_change', {
    path: targetPath,
    projectId: snapshot.project.id,
    operation,
    draftStaged: true,
    validated: true,
    checkpointId,
    formalVersionCommitted: false,
    currentRevisionId: originalCurrentRevisionId,
    fileRevisionCount: originalFileRevisionCount,
    baseRevision,
    nextSha256,
    byteSize: verifyBytes.byteLength,
    ...(warnings.length > 0 ? { warnings } : {}),
  })
}
