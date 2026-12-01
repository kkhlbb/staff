/**
 * 工具 `create_project`：在任意合法绝对 `.cunlian` 路径创建新项目文件。
 *
 * 边界：
 * - 只接受安全的绝对 `.cunlian` 路径（拒绝相对路径、NUL 字节、非 `.cunlian` 后缀）；
 * - 若父目录不存在则自动创建；默认不覆盖已有文件（需显式 `overwrite: true`）；
 * - 仅写入初始项目快照，不推进任何人工审核的正式版本提交（formalVersionCommitted: false）。
 */
import { randomUUID } from 'node:crypto'
import { mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createNewProjectSnapshot, type NewProjectTemplate } from '../../desktop/main/newProject'
import { assemblyModelV1Schema, type AssemblyModelV1 } from '../../src/project-file/assembly3d'
import { encodeProjectFile } from '../../src/project-file/codec'
import {
  asObject,
  readBoolean,
  readEnum,
  readString,
  requireCunlianPath,
  ToolInputError,
} from '../lib/args'
import { sha256, success } from '../lib/format'

const TEMPLATES = ['empty', 'chain-demo', 'assembly-3d'] as const
export type CreateProjectTemplate = (typeof TEMPLATES)[number]

const IDENTITY_TRANSFORM: [[number, number, number, number], [number, number, number, number], [number, number, number, number], [0, 0, 0, 1]] = [
  [1, 0, 0, 0],
  [0, 1, 0, 0],
  [0, 0, 1, 0],
  [0, 0, 0, 1],
]

function starterAssembly3d(): AssemblyModelV1 {
  return assemblyModelV1Schema.parse({
    schemaVersion: 1,
    units: 'mm',
    parts: [
      {
        id: 'base-plate',
        displayName: '安装基板',
        color: '#6b7280',
        nominalTransform: IDENTITY_TRANSFORM,
        kind: 'parametric-primitive',
        baseKind: 'plate',
        sizeQ: { lengthQ: 1000000, widthQ: 600000, thicknessQ: 100000 },
        modifiers: [
          {
            id: 'mod-hole-1',
            kind: 'through-hole',
            originQ: [300000, 300000, 0],
            axis: [0, 0, 1],
            diameterQ: 80000,
          },
        ],
      },
      {
        id: 'cover-plate',
        displayName: '上盖板',
        color: '#3b82f6',
        nominalTransform: [
          [1, 0, 0, 0],
          [0, 1, 0, 0],
          [0, 0, 1, 10],
          [0, 0, 0, 1],
        ],
        kind: 'parametric-primitive',
        baseKind: 'plate',
        sizeQ: { lengthQ: 1000000, widthQ: 600000, thicknessQ: 50000 },
        modifiers: [],
      },
    ],
    features: [
      {
        id: 'base-top',
        partId: 'base-plate',
        signature: 'face:base-top',
        kind: 'face',
        surface: 'plane',
        originQ: [0, 0, 100000],
        normal: [0, 0, 1],
      },
      {
        id: 'base-hole',
        partId: 'base-plate',
        signature: 'hole:base-hole',
        kind: 'cylindrical-hole-axis',
        originQ: [300000, 300000, 0],
        axis: [0, 0, 1],
        radiusQ: 40000,
      },
      {
        id: 'cover-bottom',
        partId: 'cover-plate',
        signature: 'face:cover-bottom',
        kind: 'face',
        surface: 'plane',
        originQ: [0, 0, 0],
        normal: [0, 0, -1],
      },
    ],
    mates: [],
    datums: [],
    gdt: [],
    measurements: [],
  })
}

export const createProjectDefinition = {
  name: 'create_project',
  title: '创建新的 .cunlian 项目文件',
  description:
    '在任意合法绝对 `.cunlian` 路径创建新的项目文件（支持 empty、chain-demo、assembly-3d 模板）。父目录不存在时自动创建；不自动提交正式版本。',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      path: { type: 'string', description: '目标 .cunlian 文件的绝对路径。' },
      name: { type: 'string', description: '可选：项目显示名称；缺省取文件名（不含 .cunlian）。' },
      template: {
        type: 'string',
        enum: ['empty', 'chain-demo', 'assembly-3d'],
        description: '项目模板：empty（默认）、chain-demo（尺寸链示例）或 assembly-3d（3D 装配起步模型）。',
      },
      overwrite: {
        type: 'boolean',
        description: '可选：目标文件已存在时是否覆盖，默认 false。',
      },
    },
    required: ['path'],
  },
} as const

async function writeAtomic(targetPath: string, bytes: Uint8Array): Promise<void> {
  const dir = path.dirname(targetPath)
  await mkdir(dir, { recursive: true })
  const tempPath = path.join(dir, `.${path.basename(targetPath)}.${randomUUID()}.tmp`)
  try {
    await writeFile(tempPath, bytes)
    await rename(tempPath, targetPath)
  } catch (error) {
    await unlink(tempPath).catch(() => {})
    throw error
  }
}

export async function runCreateProject(rawArguments: unknown): Promise<Record<string, unknown>> {
  const args = asObject(rawArguments ?? {}, 'arguments')
  const targetPath = requireCunlianPath(
    readString(args, 'path', { required: true, maxLength: 4096 })!,
    'path',
  )
  const rawName = readString(args, 'name', { maxLength: 120 })
  const defaultName = path.basename(targetPath).slice(0, -'.cunlian'.length)
  const name = rawName !== null ? rawName.trim() : defaultName
  if (name === '') {
    throw new ToolInputError('INVALID_ARGUMENTS', 'name 不能为空白字符串')
  }
  const template = (readEnum(args, 'template', TEMPLATES) ?? 'empty') as CreateProjectTemplate
  const overwrite = readBoolean(args, 'overwrite', false)

  const existing = await stat(targetPath).catch(() => null)
  if (existing !== null && !overwrite) {
    throw new ToolInputError(
      'INVALID_ARGUMENTS',
      '目标 .cunlian 文件已存在；如需覆盖请显式设置 overwrite: true',
      targetPath,
    )
  }
  if (existing !== null && existing.isDirectory()) {
    throw new ToolInputError('INVALID_ARGUMENTS', '目标路径是一个目录，无法创建项目文件', targetPath)
  }

  const baseTemplate: NewProjectTemplate = template === 'chain-demo' ? 'chain-demo' : 'empty'
  const snapshot = createNewProjectSnapshot({
    name,
    template: baseTemplate,
    appVersion: 'mcp',
    electronVersion: 'none',
  })

  if (template === 'assembly-3d') {
    const assembly3d = starterAssembly3d()
    snapshot.project.assembly3d = assembly3d
    if (snapshot.fileRevisions[0]) {
      snapshot.fileRevisions[0].project = snapshot.project
    }
  }

  const encoded = await encodeProjectFile(snapshot)
  if (!encoded.ok) {
    throw new ToolInputError(
      'TOOL_FAILED',
      `项目文件编码失败：${encoded.error.message}`,
      encoded.error.code,
    )
  }

  await writeAtomic(targetPath, encoded.value.bytes)
  const digest = await sha256(encoded.value.bytes)

  return success('create_project', {
    path: targetPath,
    projectId: snapshot.project.id,
    name: snapshot.project.name,
    template,
    schemaVersion: snapshot.project.schemaVersion,
    currentRevisionId: snapshot.project.currentRevisionId,
    fileRevisionCount: snapshot.fileRevisions.length,
    hasAssembly3d: snapshot.project.assembly3d !== undefined,
    byteSize: encoded.value.bytes.byteLength,
    sha256: digest,
    formalVersionCommitted: false,
  })
}
