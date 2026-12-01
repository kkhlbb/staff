/**
 * 工具 `undo_draft`：恢复任意合法绝对 `.cunlian` 路径上的最近（或指定）草稿检查点。
 *
 * 边界：
 * - 只恢复草稿工作态，绝不修改或回退 `fileRevisions` / `currentRevisionId`（正式版本永不被破坏）；
 * - 写入后独立回读磁盘并校验。
 */
import { readFile, stat, unlink } from 'node:fs/promises'
import { decodeProjectFile, encodeProjectFile } from '../../src/project-file/codec'
import {
  asObject,
  readString,
  requireCunlianPath,
  ToolInputError,
} from '../lib/args'
import { sha256, success } from '../lib/format'
import { listDraftCheckpoints, writeAtomic } from './stage-draft'

export const undoDraftDefinition = {
  name: 'undo_draft',
  title: '撤销草稿修改（恢复检查点）',
  description:
    '恢复任意合法绝对 `.cunlian` 项目文件的最近一个（或指定 checkpointId）草稿检查点，并独立校验磁盘文件。严禁修改或回退正式版本历史。',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      path: { type: 'string', description: '目标 .cunlian 项目文件的绝对路径。' },
      checkpointId: {
        type: 'string',
        description: '可选：要恢复的检查点 ID；省略时恢复最新检查点。',
      },
    },
    required: ['path'],
  },
} as const

export async function runUndoDraft(rawArguments: unknown): Promise<Record<string, unknown>> {
  const args = asObject(rawArguments ?? {}, 'arguments')
  const targetPath = requireCunlianPath(
    readString(args, 'path', { required: true, maxLength: 4096 })!,
    'path',
  )
  const requestedId = readString(args, 'checkpointId', { maxLength: 160 })

  const info = await stat(targetPath).catch(() => null)
  if (info === null || !info.isFile()) {
    throw new ToolInputError('NOT_FOUND', '项目文件不存在或不是普通文件', targetPath)
  }

  const checkpoints = await listDraftCheckpoints(targetPath)
  if (checkpoints.length === 0) {
    throw new ToolInputError('NOT_FOUND', '当前项目没有可撤销的草稿检查点', targetPath)
  }

  const targetIndex =
    requestedId !== null
      ? checkpoints.findIndex((item) => item.checkpointId === requestedId)
      : checkpoints.length - 1

  if (targetIndex < 0) {
    throw new ToolInputError('NOT_FOUND', `未找到指定的草稿检查点：${requestedId}`, requestedId)
  }

  const target = checkpoints[targetIndex]!

  const currentBytes = new Uint8Array(await readFile(targetPath))
  const currentDecoded = await decodeProjectFile(currentBytes)
  if (!currentDecoded.ok) {
    throw new ToolInputError(
      'TOOL_FAILED',
      `当前项目文件读取失败：${currentDecoded.error.message}`,
      currentDecoded.error.code,
    )
  }
  const currentSnapshot = currentDecoded.value.snapshot
  const originalCurrentRevisionId = currentSnapshot.project.currentRevisionId
  const originalFileRevisions = structuredClone(currentSnapshot.fileRevisions)

  const checkpointBytes = new Uint8Array(await readFile(target.filePath))
  const checkpointDecoded = await decodeProjectFile(checkpointBytes)
  if (!checkpointDecoded.ok) {
    throw new ToolInputError(
      'TOOL_FAILED',
      `草稿检查点损坏：${checkpointDecoded.error.message}`,
      checkpointDecoded.error.code,
    )
  }

  // 严格保护正式版本：无论检查点中记录什么，都保留当前文件的正式版本历史与指针。
  const restored = structuredClone(checkpointDecoded.value.snapshot)
  restored.fileRevisions = originalFileRevisions
  restored.project.currentRevisionId = originalCurrentRevisionId

  const encoded = await encodeProjectFile(restored)
  if (!encoded.ok) {
    throw new ToolInputError(
      'TOOL_FAILED',
      `恢复草稿编码失败：${encoded.error.message}`,
      encoded.error.code,
    )
  }

  const encodedSha256 = await sha256(encoded.value.bytes)
  await writeAtomic(targetPath, encoded.value.bytes)

  const verifyBytes = new Uint8Array(await readFile(targetPath))
  const verified = await decodeProjectFile(verifyBytes)
  if (!verified.ok) {
    throw new ToolInputError(
      'TOOL_FAILED',
      `恢复草稿后独立校验失败：${verified.error.message}`,
      verified.error.code,
    )
  }
  if (
    verified.value.snapshot.project.currentRevisionId !== originalCurrentRevisionId ||
    verified.value.snapshot.fileRevisions.length !== originalFileRevisions.length
  ) {
    throw new ToolInputError(
      'TOOL_FAILED',
      '恢复草稿后检测到正式版本异常变更',
      'HUMAN_CONFIRMATION_REQUIRED',
    )
  }
  const nextSha256 = await sha256(verifyBytes)
  if (nextSha256 !== encodedSha256) {
    throw new ToolInputError('TOOL_FAILED', '恢复草稿后磁盘 SHA-256 校验不一致', targetPath)
  }

  // 消费已恢复的检查点及其之后的检查点，使连续 undo_draft 能逐级回退。
  const consumed = checkpoints.slice(targetIndex)
  await Promise.all(consumed.map((entry) => unlink(entry.filePath).catch(() => {})))
  const remainingCheckpoints = targetIndex

  return success('undo_draft', {
    path: targetPath,
    projectId: restored.project.id,
    restored: true,
    validated: true,
    checkpointId: target.checkpointId,
    remainingCheckpoints,
    formalVersionCommitted: false,
    currentRevisionId: originalCurrentRevisionId,
    fileRevisionCount: originalFileRevisions.length,
    nextSha256,
    byteSize: verifyBytes.byteLength,
  })
}
