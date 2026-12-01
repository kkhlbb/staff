import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { decodeProjectFile } from '../../src/project-file/codec'
import { runCreateProject } from '../tools/create-project'
import { runRenderPreviewPng } from '../tools/render-preview'
import {
  listDraftCheckpoints,
  MAX_DRAFT_CHECKPOINTS,
  runStageChange,
} from '../tools/stage-draft'
import { runUndoDraft } from '../tools/undo-draft'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'cunlian-mcp-checkpoint-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('MCP AgentCAD-inspired checkpoints, undo_draft, and render_preview_png', () => {
  it('saves checkpoints before staging, validates post-write disk state, and restores drafts via undo_draft without mutating formalVersions', async () => {
    const dir = await makeTempDir()
    const targetPath = path.join(dir, 'checkpoint-demo.cunlian')

    const created = await runCreateProject({
      path: targetPath,
      name: '检查点测试项目',
      template: 'chain-demo',
    })
    const formalRevisionId = created.currentRevisionId as string

    const stage1 = await runStageChange({
      path: targetPath,
      operation: 'update_draft',
      draft: { assumptions: '草稿第 1 次修改', targetMin: '0.1000', targetMax: '0.2000' },
    })
    expect(stage1).toMatchObject({
      ok: true,
      validated: true,
      draftStaged: true,
      formalVersionCommitted: false,
      currentRevisionId: formalRevisionId,
      fileRevisionCount: 1,
    })
    expect(typeof stage1.checkpointId).toBe('string')

    const stage2 = await runStageChange({
      path: targetPath,
      operation: 'update_draft',
      draft: { assumptions: '草稿第 2 次修改', targetMin: '0.1500', targetMax: '0.2500' },
    })
    expect(stage2).toMatchObject({ ok: true, validated: true })
    expect(stage2.checkpointId).not.toBe(stage1.checkpointId)

    // Undo latest -> restores state from stage1
    const undo1 = await runUndoDraft({ path: targetPath })
    expect(undo1).toMatchObject({
      ok: true,
      tool: 'undo_draft',
      restored: true,
      validated: true,
      checkpointId: stage2.checkpointId,
      remainingCheckpoints: 1,
      formalVersionCommitted: false,
      currentRevisionId: formalRevisionId,
      fileRevisionCount: 1,
    })

    const decodedAfterUndo1 = await decodeProjectFile(new Uint8Array(await readFile(targetPath)))
    expect(decodedAfterUndo1.ok).toBe(true)
    if (!decodedAfterUndo1.ok) return
    expect(decodedAfterUndo1.value.snapshot.draft?.assumptions).toBe('草稿第 1 次修改')
    expect(decodedAfterUndo1.value.snapshot.project.currentRevisionId).toBe(formalRevisionId)
    expect(decodedAfterUndo1.value.snapshot.fileRevisions).toHaveLength(1)

    // Undo again by explicit checkpointId -> restores original pre-stage1 state
    const undo2 = await runUndoDraft({
      path: targetPath,
      checkpointId: stage1.checkpointId as string,
    })
    expect(undo2).toMatchObject({
      ok: true,
      restored: true,
      validated: true,
      remainingCheckpoints: 0,
      currentRevisionId: formalRevisionId,
      fileRevisionCount: 1,
    })

    const decodedAfterUndo2 = await decodeProjectFile(new Uint8Array(await readFile(targetPath)))
    expect(decodedAfterUndo2.ok).toBe(true)
    if (!decodedAfterUndo2.ok) return
    expect(decodedAfterUndo2.value.snapshot.draft?.assumptions).toBe('尺寸链示例（A）')
    expect(decodedAfterUndo2.value.snapshot.project.currentRevisionId).toBe(formalRevisionId)
    expect(decodedAfterUndo2.value.snapshot.fileRevisions).toHaveLength(1)

    // No checkpoints left -> NOT_FOUND
    await expect(runUndoDraft({ path: targetPath })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
  })

  it('enforces bounded checkpoint ring buffer (max 20)', async () => {
    const dir = await makeTempDir()
    const targetPath = path.join(dir, 'ring-buffer.cunlian')
    await runCreateProject({ path: targetPath, template: 'chain-demo' })

    for (let i = 1; i <= MAX_DRAFT_CHECKPOINTS + 4; i++) {
      await runStageChange({
        path: targetPath,
        operation: 'update_draft',
        draft: { assumptions: `iteration-${i}` },
      })
    }

    const checkpoints = await listDraftCheckpoints(targetPath)
    expect(checkpoints).toHaveLength(MAX_DRAFT_CHECKPOINTS)
  })

  it('renders valid deterministic PNG and companion SVG via render_preview_png for both parameters and .cunlian files', async () => {
    const dir = await makeTempDir()
    const paramPreview = await runRenderPreviewPng({
      parameters: { innerDiameter: '20.00', outerDiameter: '32.00', length: '12.00' },
      outputDir: dir,
      width: 640,
      height: 440,
    })
    expect(paramPreview).toMatchObject({
      ok: true,
      tool: 'render_preview_png',
      format: 'png',
      width: 640,
      height: 440,
      validated: true,
      readOnly: true,
    })
    const pngBytes = new Uint8Array(await readFile(paramPreview.path as string))
    // Valid PNG magic bytes
    expect([...pngBytes.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength)
    expect(view.getUint32(16, false)).toBe(640)
    expect(view.getUint32(20, false)).toBe(440)

    const svgText = await readFile(paramPreview.svgPath as string, 'utf8')
    expect(svgText).toContain('<svg')

    // Also test against an assembly-3d .cunlian file without spacer parameters
    const projectPath = path.join(dir, 'asm.cunlian')
    await runCreateProject({ path: projectPath, template: 'assembly-3d' })
    const asmPreview = await runRenderPreviewPng({ path: projectPath })
    expect(asmPreview).toMatchObject({
      ok: true,
      format: 'png',
      width: 800,
      height: 560,
      validated: true,
    })
    const asmPngBytes = new Uint8Array(await readFile(asmPreview.path as string))
    expect([...asmPngBytes.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  })
})
