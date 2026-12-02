/**
 * 工具 `import_step`：使用 OCCT 内核解析本地 `.step`/`.stp` 几何文件并写入指定 `.cunlian` 项目。
 *
 * 边界：
 * - 读写任意合法绝对 `.cunlian` 文件的 3D 装配与 STEP 附件（`assembly3d` / `stepAttachments` / `blobs` / `attachments`）；
 * - 写入前在 `.cunlian.checkpoints/` 下自动创建备份；
 * - 严禁推进 `fileRevisions` 或 `currentRevisionId`（正式版本提交必须由人工在桌面端确认）。
 */
import { lstat, readFile } from 'node:fs/promises'
import path from 'node:path'
// @ts-expect-error -- untyped ESM OCCT kernel loader
import { loadOcctKernel } from '../../src/core/geometry/occtLoader.mjs'
// @ts-expect-error -- untyped ESM OCCT assembly geometry runner
import { runAssemblyGeometry } from '../../src/core/geometry/assemblyGeometry.mjs'
import {
  assemblyModelV1Schema,
  type AssemblyModelV1,
} from '../../src/project-file/assembly3d'
import { decodeProjectFile, encodeProjectFile } from '../../src/project-file/codec'
import { PROJECT_FILE_MAX_SOURCE_BYTES, type ProjectFileSnapshot } from '../../src/project-file/types'
import {
  asObject,
  readBoolean,
  readString,
  requireAbsolutePath,
  requireCunlianPath,
  ToolInputError,
} from '../lib/args'
import { sha256, success } from '../lib/format'
import { checkpointDirFor, saveDraftCheckpoint, writeAtomic } from './stage-draft'

const MAX_STEP_BYTES = 50 * 1024 * 1024

interface RawStepImportReport {
  assembly?: AssemblyModelV1
  sha256?: string
  parts: unknown[]
  features: AssemblyModelV1['features']
}

let occtKernelPromise: Promise<unknown> | null = null

function getOcctKernel(): Promise<unknown> {
  if (!occtKernelPromise) {
    occtKernelPromise = (loadOcctKernel({ print: () => {} }) as Promise<unknown>).catch(
      (error) => {
        occtKernelPromise = null
        throw error
      },
    )
  }
  return occtKernelPromise
}

function requireStepPath(value: string, key: string): string {
  const resolved = requireAbsolutePath(value, key)
  const base = path.basename(resolved)
  const lower = base.toLowerCase()
  const ext = lower.endsWith('.step') ? '.step' : lower.endsWith('.stp') ? '.stp' : ''
  if (!ext || base.length <= ext.length) {
    throw new ToolInputError('INVALID_ARGUMENTS', `${key} 必须以 .step 或 .stp 结尾且包含文件名`, value)
  }
  return resolved
}

function upsertById<T extends { id: string }>(existing: readonly T[], incoming: readonly T[]): T[] {
  const map = new Map<string, T>()
  for (const item of existing) map.set(item.id, item)
  for (const item of incoming) map.set(item.id, item)
  return [...map.values()]
}

export const importStepTool = {
  name: 'import_step',
  title: '导入 STEP 模型到 .cunlian 项目',
  description:
    '使用 OCCT 几何内核读取本地 .step/.stp 实体装配，提取零件与拓扑特征并写入目标 .cunlian 项目的 assembly3d、stepAttachments 与 blobs。写入前自动在 .cunlian.checkpoints/ 下创建备份，且不推进正式版本。',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      path: { type: 'string', description: '目标 .cunlian 项目文件的绝对路径。' },
      stepPath: { type: 'string', description: '待导入的 .step 或 .stp 文件的绝对路径。' },
      replaceExisting: {
        type: 'boolean',
        description:
          '是否替换现有 assembly3d 与 stepAttachments（默认 true）。为 false 时将新导入的零件与特征合并到现有 3D 装配中。',
      },
    },
    required: ['path', 'stepPath'],
  },
} as const

export async function runImportStep(raw: unknown): Promise<Record<string, unknown>> {
  const args = asObject(raw ?? {}, 'arguments')
  const targetPath = requireCunlianPath(
    readString(args, 'path', { required: true, maxLength: 4096 })!,
    'path',
  )
  const stepPath = requireStepPath(
    readString(args, 'stepPath', { required: true, maxLength: 4096 })!,
    'stepPath',
  )
  const replaceExisting = readBoolean(args, 'replaceExisting', true)

  const projectStat = await lstat(targetPath).catch(() => null)
  if (projectStat === null || projectStat.isSymbolicLink() || !projectStat.isFile()) {
    throw new ToolInputError('NOT_FOUND', '项目文件不存在或不是常规文件', targetPath)
  }
  if (projectStat.size > PROJECT_FILE_MAX_SOURCE_BYTES) {
    throw new ToolInputError('INVALID_ARGUMENTS', '项目文件超过大小上限', targetPath)
  }

  const stepStat = await lstat(stepPath).catch(() => null)
  if (stepStat === null || stepStat.isSymbolicLink() || !stepStat.isFile()) {
    throw new ToolInputError('NOT_FOUND', 'STEP 文件不存在或不是常规文件', stepPath)
  }
  if (stepStat.size === 0) {
    throw new ToolInputError('INVALID_ARGUMENTS', 'STEP 文件为空', stepPath)
  }
  if (stepStat.size > MAX_STEP_BYTES) {
    throw new ToolInputError('INVALID_ARGUMENTS', 'STEP 文件超过 50 MiB 上限', stepPath)
  }

  const projectBytes = new Uint8Array(await readFile(targetPath))
  const decoded = await decodeProjectFile(projectBytes)
  if (!decoded.ok) {
    throw new ToolInputError(
      'TOOL_FAILED',
      `项目文件读取失败：${decoded.error.message}`,
      decoded.error.code,
    )
  }

  const stepBytes = new Uint8Array(await readFile(stepPath))
  const stepSha256 = await sha256(stepBytes)
  const stepFileName = path.basename(stepPath)
  const attachmentId = `step:${stepSha256.slice(0, 16)}`
  const blobKey = `step-${stepSha256.slice(0, 24)}`

  let importedAssembly: AssemblyModelV1
  try {
    const oc = await getOcctKernel()
    const report = runAssemblyGeometry(oc, {
      operation: 'import-step',
      attachments: [{ id: attachmentId, blobKey, fileName: stepFileName, bytes: stepBytes, sha256: stepSha256 }],
      attachmentId,
    }) as RawStepImportReport
    if (!report?.assembly) {
      throw new Error('STEP 导入未生成有效装配模型')
    }
    importedAssembly = assemblyModelV1Schema.parse(report.assembly)
  } catch (error) {
    if (error instanceof ToolInputError) throw error
    throw new ToolInputError(
      'TOOL_FAILED',
      `STEP 几何解析失败：${error instanceof Error ? error.message : String(error)}`,
      'STEP_IMPORT_FAILED',
    )
  }

  const snapshot: ProjectFileSnapshot = structuredClone(decoded.value.snapshot)
  const originalCurrentRevisionId = snapshot.project.currentRevisionId
  const originalFileRevisionCount = snapshot.fileRevisions.length
  const now = new Date().toISOString()

  const previousStepBlobKeys = new Set((snapshot.project.stepAttachments ?? []).map((item) => item.blobKey))
  let nextAssembly: AssemblyModelV1

  if (replaceExisting || !snapshot.project.assembly3d) {
    nextAssembly = importedAssembly
    snapshot.project.stepAttachments = [{ id: attachmentId, blobKey, fileName: stepFileName }]
    snapshot.blobs = [
      ...snapshot.blobs.filter((item) => !previousStepBlobKeys.has(item.blobKey) && item.blobKey !== blobKey),
      {
        blobKey,
        projectId: snapshot.project.id,
        sha256: stepSha256,
        byteSize: stepBytes.byteLength,
      },
    ]
    snapshot.attachments = [
      ...snapshot.attachments.filter((item) => !previousStepBlobKeys.has(item.blobKey) && item.blobKey !== blobKey),
      { blobKey, bytes: stepBytes },
    ]
  } else {
    const currentAssembly = snapshot.project.assembly3d
    const mergedGroups =
      currentAssembly.assemblyGroups || importedAssembly.assemblyGroups
        ? upsertById(currentAssembly.assemblyGroups ?? [], importedAssembly.assemblyGroups ?? [])
        : undefined
    nextAssembly = assemblyModelV1Schema.parse({
      ...currentAssembly,
      parts: upsertById(currentAssembly.parts, importedAssembly.parts),
      features: upsertById(currentAssembly.features, importedAssembly.features),
      ...(mergedGroups && mergedGroups.length > 0 ? { assemblyGroups: mergedGroups } : {}),
    })
    const existingStepAtts = (snapshot.project.stepAttachments ?? []).filter((item) => item.id !== attachmentId)
    snapshot.project.stepAttachments = [...existingStepAtts, { id: attachmentId, blobKey, fileName: stepFileName }]
    snapshot.blobs = [
      ...snapshot.blobs.filter((item) => item.blobKey !== blobKey),
      {
        blobKey,
        projectId: snapshot.project.id,
        sha256: stepSha256,
        byteSize: stepBytes.byteLength,
      },
    ]
    snapshot.attachments = [
      ...snapshot.attachments.filter((item) => item.blobKey !== blobKey),
      { blobKey, bytes: stepBytes },
    ]
  }

  snapshot.project.assembly3d = nextAssembly
  snapshot.project.updatedAt = now

  if (
    snapshot.project.currentRevisionId !== originalCurrentRevisionId ||
    snapshot.fileRevisions.length !== originalFileRevisionCount
  ) {
    throw new ToolInputError(
      'TOOL_FAILED',
      'STEP 导入意外修改了正式版本，已中止写入',
      'HUMAN_CONFIRMATION_REQUIRED',
    )
  }

  const encoded = await encodeProjectFile(snapshot)
  if (!encoded.ok) {
    throw new ToolInputError(
      'TOOL_FAILED',
      `项目文件编码失败：${encoded.error.message}`,
      encoded.error.code,
    )
  }

  const checkpointId = await saveDraftCheckpoint(targetPath, projectBytes)
  const checkpointPath = path.join(checkpointDirFor(targetPath), `${checkpointId}.cunlian`)
  const encodedSha256 = await sha256(encoded.value.bytes)

  await writeAtomic(targetPath, encoded.value.bytes)

  const verifyBytes = new Uint8Array(await readFile(targetPath))
  const verified = await decodeProjectFile(verifyBytes)
  const nextSha256 = await sha256(verifyBytes)
  if (!verified.ok || nextSha256 !== encodedSha256) {
    throw new ToolInputError(
      'TOOL_FAILED',
      'STEP 导入落盘后独立校验失败',
      verified.ok ? 'SHA256_MISMATCH' : verified.error.code,
    )
  }

  return success('import_step', {
    path: targetPath,
    projectId: snapshot.project.id,
    stepFileName,
    attachmentId,
    blobKey,
    replaceExisting,
    partCount: nextAssembly.parts.length,
    featureCount: nextAssembly.features.length,
    nextSha256,
    checkpointId,
    checkpointPath,
  })
}
