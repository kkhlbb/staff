import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error -- untyped ESM OCCT kernel loader
import { loadOcctKernel } from '../../src/core/geometry/occtLoader.mjs'
import { decodeProjectFile } from '../../src/project-file/codec'
import { createLocalBridgeServer } from '../lib/localServer'
import type { LocalM1Client } from '../localClient'
import { runCreateProject } from '../tools/create-project'
import { runImportStep } from '../tools/import-step'
import { findTool } from '../tools/index'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'cunlian-mcp-import-step-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function generateBoxStepBytes(dx: number, dy: number, dz: number, xOffset = 0): Promise<Uint8Array> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const oc: any = await loadOcctKernel({ print: () => {} })
  const outPath = `/test_box_${Date.now()}_${Math.random().toString(16).slice(2)}.step`
  const handles: { delete?: () => void }[] = []
  const track = <T extends { delete?: () => void }>(h: T): T => {
    handles.push(h)
    return h
  }
  try {
    const origin = track(new oc.gp_Pnt(xOffset, 0, 0))
    const maker = track(new oc.BRepPrimAPI_MakeBox(origin, dx, dy, dz))
    const solid = track(maker.Solid())
    const writer = track(new oc.STEPControl_Writer())
    const progress = track(new oc.Message_ProgressRange())
    const done = oc.IFSelect_ReturnStatus.IFSelect_RetDone
    if (
      writer.Transfer(solid, oc.STEPControl_StepModelType.STEPControl_AsIs, true, progress) !== done ||
      writer.Write(outPath) !== done
    ) {
      throw new Error('Failed to write synthetic STEP box')
    }
    return Uint8Array.from(oc.FS.readFile(outPath))
  } finally {
    try {
      if (oc.FS.readdir('/').includes(outPath.slice(1))) oc.FS.unlink(outPath)
    } catch {
      // ignore
    }
    for (let i = handles.length - 1; i >= 0; i -= 1) {
      try {
        handles[i]?.delete?.()
      } catch {
        // ignore
      }
    }
  }
}

describe('MCP import_step tool', () => {
  it('imports a real OCCT-generated STEP file into a .cunlian project, creates a checkpoint, and preserves formal revisions', async () => {
    const dir = await makeTempDir()
    const projectPath = path.join(dir, 'bracket.cunlian')
    const stepPath = path.join(dir, 'block-a.step')

    const created = await runCreateProject({
      path: projectPath,
      name: 'STEP 导入测试项目',
      template: 'empty',
    })
    expect(created.ok).toBe(true)
    const initialRevisionId = created.currentRevisionId as string

    const stepBytes = await generateBoxStepBytes(40, 20, 10)
    await writeFile(stepPath, stepBytes)

    const imported = await runImportStep({ path: projectPath, stepPath })
    expect(imported).toMatchObject({
      ok: true,
      tool: 'import_step',
      path: projectPath,
      stepFileName: 'block-a.step',
      replaceExisting: true,
    })
    expect(imported.partCount).toBe(1)
    expect(imported.featureCount).toBeGreaterThan(0)
    expect(typeof imported.nextSha256).toBe('string')
    expect(typeof imported.checkpointPath).toBe('string')

    // Checkpoint backup exists on disk
    const cpStat = await stat(imported.checkpointPath as string)
    expect(cpStat.isFile()).toBe(true)
    expect(cpStat.size).toBeGreaterThan(0)

    // Decode .cunlian from disk and verify assembly3d + stepAttachments + blobs + attachments
    const diskBytes = new Uint8Array(await readFile(projectPath))
    const decoded = await decodeProjectFile(diskBytes)
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return

    const snapshot = decoded.value.snapshot
    expect(snapshot.project.assembly3d?.parts.length).toBeGreaterThan(0)
    expect(snapshot.project.assembly3d?.features.length).toBeGreaterThan(0)
    expect(snapshot.project.stepAttachments?.length).toBeGreaterThan(0)
    expect(snapshot.project.stepAttachments?.[0]?.fileName).toBe('block-a.step')
    const blobKey = snapshot.project.stepAttachments![0]!.blobKey
    expect(snapshot.blobs.some((b) => b.blobKey === blobKey && b.byteSize === stepBytes.byteLength)).toBe(true)
    expect(snapshot.attachments.some((a) => a.blobKey === blobKey && a.bytes.byteLength === stepBytes.byteLength)).toBe(
      true,
    )
    // Formal revisions must remain untouched
    expect(snapshot.project.currentRevisionId).toBe(initialRevisionId)
    expect(snapshot.fileRevisions).toHaveLength(1)

    // Merge a second STEP model with replaceExisting: false
    const stepPath2 = path.join(dir, 'block-b.stp')
    const stepBytes2 = await generateBoxStepBytes(25, 15, 8, 50)
    await writeFile(stepPath2, stepBytes2)

    const merged = await runImportStep({
      path: projectPath,
      stepPath: stepPath2,
      replaceExisting: false,
    })
    expect(merged.ok).toBe(true)
    expect(merged.partCount).toBe(2)

    const decoded2 = await decodeProjectFile(new Uint8Array(await readFile(projectPath)))
    expect(decoded2.ok).toBe(true)
    if (!decoded2.ok) return
    expect(decoded2.value.snapshot.project.assembly3d?.parts).toHaveLength(2)
    expect(decoded2.value.snapshot.project.stepAttachments).toHaveLength(2)
  })

  it('registers import_step in both cunlian stdio tools and cunlian-local bridge server', async () => {
    expect(findTool('import_step')).not.toBeNull()

    const fakeClient = {
      initialize() {},
      async ready() {},
      supports() {
        return false
      },
      async call() {
        throw new Error('LOCAL_ENDPOINT_UNAVAILABLE')
      },
    } as unknown as LocalM1Client
    const server = createLocalBridgeServer(fakeClient, async () => '0.0.0-test')
    const rawFrame = await server.handleFrame(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    )
    const listResponse = JSON.parse(rawFrame!) as { result?: { tools?: { name: string }[] } }
    const names = listResponse.result?.tools?.map((t) => t.name) ?? []
    expect(names).toContain('import_step')
  })

  it('rejects non-STEP file paths and missing files cleanly', async () => {
    const dir = await makeTempDir()
    const projectPath = path.join(dir, 'invalid-test.cunlian')
    await runCreateProject({ path: projectPath, template: 'empty' })

    await expect(
      runImportStep({ path: projectPath, stepPath: path.join(dir, 'model.obj') }),
    ).rejects.toThrow(/\.step|\.stp/)

    await expect(
      runImportStep({ path: projectPath, stepPath: path.join(dir, 'missing.step') }),
    ).rejects.toThrow(/不存在/)
  })
})
