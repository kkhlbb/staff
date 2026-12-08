import { assemblyDrawing } from '../../src/report/assemblyDrawing.mjs'
import { evaluateReviewGate } from '../../src/core/solver/reviewGate.mjs'
import {
  TEMPLATE_IDS,
  detectImportedSnapshotTemplate,
  drawingFormatsForState,
  getTemplatePlugin,
  isMountingPlateTemplate,
  isSpacerChainTemplate,
  supportsDrawingArtifacts,
  supportsSpacerDraftForState,
} from './templatePlugins.mjs'
import { buildReport, journalReportEvidence } from '../../src/report/buildReport.ts'
import { exportReport } from '../../src/report/exportReport.ts'
import { chainConclusion, REPORT_SAMPLES } from '../../src/report/chainConclusion.ts'
import { reportRequestSchema } from '../../mcp/lib/report.ts'
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeProjectFile, encodeProjectFile } from '../../src/project-file/codec.ts'
import { upgradeSnapshotToCurrent } from '../../src/project-file/upgrade.ts'
import { createNewProjectSnapshot } from '../../desktop/main/newProject.ts'
import { inspectSourcePdf } from '../../desktop/main/pdfSourceInspect.ts'
import { importRequirements, interpret } from '../../desktop/main/project-agent/m2/requirements.ts'
import { createMountingPlate } from '../../desktop/main/project-agent/m2/model.mjs'
import { spacerParametersFromQ } from '../../mcp/lib/spacer.ts'
import { analyzeGdtSchema, assemblyWarnings, gdtSources, stageControls, stageDatumSchema, stageDatums, stageGdtSchema } from '../../mcp/lib/gdt.ts'
import { analyzeCompliantSchema, importMicMatrixSchema, stageMicMatrix, stagePhysicsPatch, stagePhysicsSchema, verifyEvidenceRefs } from '../../mcp/lib/compliant.ts'
import { parseAndValidateMicMatrix } from '../../src/core/solver/mic.mjs'
import { detectAssemblyInterference, extractAssemblyPartBounds } from '../../src/core/geometry/interferenceCheck.mjs'
import { parseStl } from '../../src/parts/stlValidation.ts'
import { HttpError } from './contracts.mjs'
import { computeProjectSpacer, defaultSpacer } from './engine.mjs'

export const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const id = prefix => prefix + '-' + randomUUID()
const stamp = () => new Date().toISOString()
const userSource = { type: 'userInput' }
const keys = ['innerDiameterQ', 'outerDiameterQ', 'lengthQ']
function hash(value) {
  return digest(JSON.stringify(value, (_key, entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry
    return Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]]))
  }))
}
export function equal(a, b) {
  return typeof a === 'string' && typeof b === 'string'
    && timingSafeEqual(Buffer.from(digest(a), 'hex'), Buffer.from(digest(b), 'hex'))
}

function unwrap(result) {
  if (!result.ok) throw new HttpError(422, result.error.code, result.error.message)
  return result.value
}

function summary({ projectId, name, baseRevision, draftRevision }) {
  return { projectId, name, baseRevision, draftRevision }
}

function record(state, type, principal, detail = {}) {
  state.events.push({
    projectId: state.projectId, sequence: state.events.length + 1, type,
    actor: principal.name, createdAt: stamp(), ...detail,
  })
}

function authorize(state, principal) {
  if (!state.authorized.includes(principal.name)) throw new HttpError(403, 'AUTH_REQUIRED')
}

const holder = state => state.lease?.until > Date.now() ? state.lease.owner : null

function requireWriter(state, principal) {
  authorize(state, principal)
  if (!principal.write || holder(state) !== principal.name) throw new HttpError(409, 'WRITER_LEASE_REQUIRED')
}

function draftMatches(state, revision) {
  if (!state.draftRevision || state.draftRevision !== revision) throw new HttpError(409, 'STALE_DRAFT')
}

function writerState(state) {
  return { writerEpoch: state.epoch, baseRevision: state.baseRevision, draftRevision: state.draftRevision }
}

function context(state) {
  return { baseRevision: state.baseRevision, draftRevision: state.draftRevision, cursor: state.events.length,
    spacerDraft: state.spacer && state.draftRevision ? {
      ...state.spacer, draftRevision: state.draftRevision, sources: state.sources, question: null,
    } : null,
    ...(isMountingPlateTemplate(state.template) && state.draftRevision
      ? { mountingPlateDraftRevision: state.draftRevision } : {}),
  }
}

async function replay(state, principal, input, action) {
  const key = input.idempotencyKey
  const prior = state.receipts.find(row => row.key === key && row.actor === principal.name)
  const fingerprint = hash(input)
  if (prior) {
    if (prior.fingerprint !== fingerprint) throw new HttpError(409, 'REQUEST_COLLISION')
    return prior.value
  }
  const value = await action()
  state.receipts.push({ key, actor: principal.name, fingerprint, value })
  return value
}

export function createProjects(storage, engine, config) {
  const read = async (projectId, principal) => {
    const state = await storage.read(projectId)
    authorize(state, principal)
    return state
  }

  async function attachment(state, { kind, fileName, file }, principal, signal) {
    if (kind === 'step' && !config.feature3dAssemblyM1) throw new HttpError(422, 'FEATURE_DISABLED')
    if (!file.length) throw new HttpError(422, 'EMPTY_ATTACHMENT')
    if (Object.values(state.attachments).reduce((sum, row) => sum + row.ref.byteSize, 0) + file.length > config.maxUpload) {
      throw new HttpError(413, 'PROJECT_ATTACHMENT_LIMIT')
    }
    const attachmentId = id('attachment')
    const ref = {
      kind: kind === 'stl' ? 'model' : kind, revisionId: attachmentId,
      blobKey: id('blob'), path: '/api/v1/projects/' + state.projectId + '/attachments/' + attachmentId,
      sha256: digest(file), byteSize: file.length,
    }
    if (kind === 'step') {
      const header = Buffer.from(file.subarray(0, 64)).toString('utf8')
      if (!header.includes('ISO-10303-21')) {
        throw new HttpError(422, 'INVALID_STEP', 'STEP file must contain ISO-10303-21 header')
      }
      state.attachments[attachmentId] = { ref, fileName, bytes: file.toString('base64') }
      record(state, 'attachment_uploaded', principal, { attachmentId, kind })
      return ref
    }
    const { snapshot } = unwrap(await decodeProjectFile(Buffer.from(state.archive, 'base64')))
    const projectId = snapshot.project.id
    const createdAt = stamp()
    const blob = { projectId, blobKey: ref.blobKey, sha256: ref.sha256, byteSize: ref.byteSize }
    snapshot.blobs.push(blob)
    snapshot.attachments.push({ blobKey: ref.blobKey, bytes: file })
    if (kind === 'pdf') {
      let inspection
      try {
        inspection = await inspectSourcePdf(file)
      } catch (error) {
        throw new HttpError(422, error.code ?? 'INVALID_PDF', error.message)
      }
      signal.throwIfAborted()
      const documentId = id('doc')
      snapshot.documents.push({ id: documentId, projectId, title: fileName, latestRevisionId: attachmentId })
      snapshot.revisions.push({ ...blob, id: attachmentId, documentId, fileName, createdAt, pageCount: inspection.pageCount })
      snapshot.events.push({ id: id('event'), projectId, type: 'source_import', createdAt, documentId, revisionId: attachmentId })
      const clauses = await importRequirements({
        bytes: file, documentRef: ref.path, documentName: fileName, sha256: ref.sha256, pageCount: inspection.pageCount,
      })
      if (clauses.length) {
        const { model, requirements } = interpret(clauses)
        state.template = TEMPLATE_IDS.MOUNTING_PLATE
        state.plateModel = model
        state.plateRequirements = requirements
        state.spacer = null
        state.draftRevision = id('draft')
      }
    } else {
      const parsed = unwrap(parseStl(new Uint8Array(file)))
      const partId = id('part')
      const model = { modelRevisionId: attachmentId, partId, kind: 'stl', parentModelRevisionId: null,
        createdAt, reason: '云端上传', fileName, blobKey: ref.blobKey, attachmentSha256: ref.sha256,
        byteSize: ref.byteSize, encoding: parsed.encoding, triangleCount: parsed.triangleCount, bounds: parsed.bounds, unitNote: '' }
      const part = { partId, kind: 'imported-mesh', name: fileName, currentModelRevisionId: attachmentId, origin: 'stl-import' }
      snapshot.project = { ...snapshot.project, parts: [...snapshot.project.parts, part], modelRevisions: [...snapshot.project.modelRevisions, model] }
    }
    state.archive = Buffer.from(unwrap(await encodeProjectFile(snapshot)).bytes).toString('base64')
    state.attachments[attachmentId] = { ref, fileName, bytes: file.toString('base64') }
    record(state, 'attachment_uploaded', principal, { attachmentId, kind })
    return ref
  }

  async function create(input, principal, signal) {
    if (!principal.write) throw new HttpError(403, 'WRITE_FORBIDDEN')
    let snapshot
    let importedAttachments
    let template = input.template ?? 'empty'
    if (input.kind === 'cunlian') {
      const decoded = unwrap(await decodeProjectFile(input.file))
      const byKey = new Map(decoded.snapshot.attachments.map(row => [row.blobKey, row.bytes]))
      importedAttachments = Object.fromEntries(decoded.manifest.attachments.flatMap(ref => {
        const bytes = byKey.get(ref.blobKey)
        return bytes ? [[ref.revisionId, { ref, bytes: Buffer.from(bytes).toString('base64') }]] : []
      }))
      snapshot = upgradeSnapshotToCurrent(decoded.snapshot, { newRevisionId: () => id('rev') }).snapshot
      template = detectImportedSnapshotTemplate(snapshot, template)
    } else {
      snapshot = createNewProjectSnapshot({
        name: input.name ?? input.fileName,
        template: getTemplatePlugin(template).baseArchiveTemplate,
        appVersion: 'cunlian-cloud', electronVersion: 'n/a',
      })
    }
    const projectId = input.kind === 'cunlian' ? id('project') : snapshot.project.id
    const spacer = isSpacerChainTemplate(template)
      ? Object.fromEntries(keys.map(key => [key, snapshot.project.parameters.find(row => row.key === key.slice(0, -1))?.valueQ ?? defaultSpacer[key]]))
      : null
    const requirement = snapshot.project.requirementRevisions.find(row => row.revisionId === snapshot.project.activeRequirementRevisionId)
    const state = {
      projectId, name: snapshot.project.name, baseRevision: snapshot.project.currentRevisionId,
      template, imported: input.kind === 'cunlian', draftRevision: template !== 'empty' ? id('draft') : null, spacer,
      sources: Object.fromEntries(keys.map(key => [key, userSource])),
      archive: Buffer.from(unwrap(await encodeProjectFile(snapshot)).bytes).toString('base64'),
      importedAttachments, attachments: {}, exports: {}, events: [], activities: [], receipts: [], commits: [], outbox: [],
      authorized: [principal.name], lease: null, epoch: 0,
      requirement: requirement ? { minQ: requirement.lowerQ, maxQ: requirement.upperQ } : null,
    }
    record(state, input.kind ? 'project_imported' : 'project_created', principal)
    if (input.kind && input.kind !== 'cunlian') await attachment(state, input, principal, signal)
    await storage.write(projectId, state, signal)
    return summary(state)
  }

  function confirmation(state, principal, review, expires) {
    return createHmac('sha256', config.approvalSecret).update(JSON.stringify([
      state.projectId, state.baseRevision, state.draftRevision, state.epoch, principal.name,
      review.checksetFingerprint, expires,
    ])).digest('hex')
  }

  async function commit(state, body, principal, signal) {
    if (state.gdtDraft && !config.feature3dAssemblyM1) throw new HttpError(422, 'FEATURE_DISABLED')
    if (body.projectId !== state.projectId || body.baseRevision !== state.baseRevision) throw new HttpError(409, 'STALE_BASE')
    draftMatches(state, body.draftRevision)
    requireWriter(state, principal)
    const review = await engine.checks(state, signal)
    if (body.checksetFingerprint !== review.checksetFingerprint) throw new HttpError(409, 'STALE_CHECKSET')
    if (review.checks.some(item => item.required && item.status !== 'pass')) throw new HttpError(422, 'CHECKS_BLOCKED')
    const [expires, signature, extra] = body.confirmationToken.split('.')
    if (!config.approvalSecret || extra !== undefined || !/^\d{13}$/.test(expires)
      || Number(expires) < Date.now() || !equal(signature, confirmation(state, principal, review, expires))) {
      throw new HttpError(422, 'CONFIRMATION_INVALID')
    }
    if (body.webhook) config.webhookUrl(body.webhook.url)
    const result = {
      projectId: state.projectId, committedRevision: id('rev'), committedDraftRevision: state.draftRevision,
      previousBaseRevision: state.baseRevision, nextDraftRevision: null,
      checksetFingerprint: review.checksetFingerprint, committedAtLabel: stamp(),
      summary: review.checks.map(item => item.checkId + '=' + item.status).join(', '),
    }
    const { snapshot } = unwrap(await decodeProjectFile(Buffer.from(state.archive, 'base64')))
    const computed = state.spacer && !isMountingPlateTemplate(state.template)
      && computeProjectSpacer(snapshot, state, result.committedRevision)
    const stagedMics = state.gdtDraft?.micAttachments ? Object.values(state.gdtDraft.micAttachments) : []
    const nextBlobs = [...snapshot.blobs]
    const nextAttachments = [...snapshot.attachments]
    const nextMicRecords = [...(snapshot.project.micMatrixAttachments ?? [])]
    for (const entry of stagedMics) {
      if (!nextBlobs.some(row => row.blobKey === entry.record.blobKey)) {
        nextBlobs.push({
          projectId: snapshot.project.id, blobKey: entry.record.blobKey,
          sha256: entry.attachment.sha256, byteSize: entry.attachment.byteSize,
        })
      }
      if (!nextAttachments.some(row => row.blobKey === entry.record.blobKey)) {
        nextAttachments.push({ blobKey: entry.record.blobKey, bytes: Buffer.from(entry.bytes, 'base64') })
      }
      if (!nextMicRecords.some(row => row.id === entry.record.id)) {
        nextMicRecords.push(entry.record)
      }
    }
    const project = {
      ...snapshot.project, currentRevisionId: result.committedRevision, updatedAt: result.committedAtLabel,
      ...(state.gdtDraft && { assembly3d: state.gdtDraft.assembly }),
      ...(stagedMics.length > 0 && { micMatrixAttachments: nextMicRecords }),
      ...(computed && {
        parameters: computed.parameters,
        dimensionChain: computed.chain,
        dimensionLinks: [...snapshot.project.dimensionLinks.filter(link => link.kind !== 'parameter-binding'), ...computed.bindings],
        drawings: [computed.drawing.record, ...snapshot.project.drawings.slice(1)],
        currentRequirementCheck: null,
      }),
    }
    const event = { id: id('event'), projectId: project.id, type: 'project_revision_committed',
      revisionId: result.committedRevision, createdAt: result.committedAtLabel, message: result.summary }
    const archive = await encodeProjectFile({
      ...snapshot, blobs: nextBlobs, attachments: nextAttachments, project, events: [...snapshot.events, event],
      fileRevisions: [...snapshot.fileRevisions, {
        project, revisionId: result.committedRevision, parentId: state.baseRevision,
        createdAt: result.committedAtLabel, reason: '云端人工确认',
      }],
    })
    const formats = drawingFormatsForState(state)
    const renderings = await Promise.all(formats.map(async format => {
      const item = await engine.drawing(state, format, signal)
      return [format, { fingerprint: item.fingerprint, bytes: Buffer.from(item.bytes).toString('base64') }]
    }))
    requireWriter(state, principal)
    state.archive = Buffer.from(unwrap(archive).bytes).toString('base64')
    for (const entry of stagedMics) {
      state.attachments[entry.record.id] = { ref: entry.attachment, fileName: entry.record.fileName, bytes: entry.bytes }
    }
    if (typeof body.reviewNote === 'string' && body.reviewNote.trim().length > 0) {
      const cleanNote = body.reviewNote.trim().slice(0, 2000)
      const lessonId = id('lesson')
      const partCount = project.assembly3d?.parts?.length ?? 0
      const gdtCount = project.assembly3d?.gdt?.length ?? 0
      const ragMarkdown = [
        `# 工程公差审阅经验条目：${project.name}`,
        `- **条目编号**：\`${lessonId}\``,
        `- **正式修订**：\`${result.committedRevision}\`（基线 \`${state.baseRevision ?? '初始'}\`）`,
        `- **装配规模**：${partCount} 零件 / ${gdtCount} 条 GD&T 控制`,
        `- **校验结论**：${result.summary}`,
        `- **人工评审与工艺备注**：${cleanNote}`,
      ].join('\n')
      const ragLesson = {
        lessonId,
        projectName: project.name,
        committedRevision: result.committedRevision,
        reviewNote: cleanNote,
        ragMarkdown,
      }
      state.lessons = [...(state.lessons ?? []), ragLesson]
      result.ragLesson = ragLesson
    }
    state.commits.push({ result, requestId: body.requestId, plateModel: state.plateModel, spacer: state.spacer, review })
    for (const [format, item] of renderings) state.exports[body.draftRevision + ':' + format] = item
    state.baseRevision = result.committedRevision
    state.draftRevision = null
    delete state.gdtDraft
    if (body.webhook) state.outbox.push({ url: body.webhook.url, result, attempts: 0, next: Date.now() })
    record(state, event.type, principal, { revisionId: result.committedRevision, draftRevision: result.committedDraftRevision })
    return result
  }

  const mutate = (projectId, principal, signal, apply) =>
    storage.transact(projectId, signal, state => {
      authorize(state, principal)
      return apply(state)
    })

  return {
    read, create, summary,
    async list(principal) {
      const states = await Promise.all((await storage.ids()).map(projectId => storage.read(projectId)))
      return { projects: states.filter(state => state.authorized.includes(principal.name)).map(summary) }
    },
    attach: (projectId, body, principal, signal) => mutate(projectId, principal, signal, state => {
      requireWriter(state, principal)
      return attachment(state, body, principal, signal)
    }),
    authorize: (projectId, principal, signal) => storage.transact(projectId, signal, state => {
      if (!state.authorized.includes(principal.name)) {
        state.authorized.push(principal.name)
        record(state, 'project_authorized', principal)
      }
      return { projectId, authorized: true }
    }),
    lease: (projectId, operation, body, principal, signal) => mutate(projectId, principal, signal, state => {
      if (!principal.write) throw new HttpError(403, 'WRITE_FORBIDDEN')
      const owner = holder(state)
      if (operation === 'revoke') {
        if (owner && owner !== principal.name && !principal.takeover) throw new HttpError(409, 'WRITER_OCCUPIED')
        state.lease = null
        state.epoch++
        record(state, 'writer_revoked', principal)
        return { revoked: true }
      }
      if (state.epoch !== body.expectedWriterEpoch) throw new HttpError(409, 'STALE_WRITER_EPOCH')
      if (owner && owner !== principal.name && operation !== 'takeover') throw new HttpError(409, 'WRITER_OCCUPIED')
      if (operation === 'takeover' && !principal.takeover) throw new HttpError(403, 'TAKEOVER_FORBIDDEN')
      if (owner !== principal.name) state.epoch++
      state.lease = { owner: principal.name, until: Date.now() + config.leaseMs }
      record(state, 'writer_' + operation, principal, { writerEpoch: state.epoch })
      return writerState(state)
    }),
    context, holder,
    stageGdt: (operation, raw, principal, signal) => mutate(raw.projectId, principal, signal, state => {
      if (!config.feature3dAssemblyM1) throw new HttpError(422, 'FEATURE_DISABLED')
      requireWriter(state, principal)
      const isDatum = operation === 'stage_datum'
      const parsed = (isDatum ? stageDatumSchema : stageGdtSchema).safeParse(raw)
      if (!parsed.success) throw new HttpError(422, 'INVALID_GDT', parsed.error.message)
      const request = parsed.data
      if (state.epoch !== request.expectedWriterEpoch) throw new HttpError(409, 'STALE_WRITER_EPOCH')
      return replay(state, principal, { operation, ...request }, async () => {
        if (state.baseRevision !== request.baseRevision) throw new HttpError(409, 'STALE_BASE')
        if (state.draftRevision !== request.expectedDraftRevision) throw new HttpError(409, 'STALE_DRAFT')
        const { snapshot } = unwrap(await decodeProjectFile(Buffer.from(state.archive, 'base64')))
        const assembly = state.gdtDraft?.assembly ?? snapshot.project.assembly3d
        if (!assembly) throw new HttpError(422, 'ASSEMBLY_REQUIRED')
        let updated
        try {
          updated = isDatum ? stageDatums(assembly, request) : stageControls(assembly, request)
        } catch (error) {
          throw new HttpError(422, 'INVALID_GDT', error.message)
        }
        let sources
        try {
          sources = gdtSources(snapshot, updated, request.items)
        } catch {
          throw new HttpError(422, 'REFERENCE_STALE')
        }
        signal.throwIfAborted()
        requireWriter(state, principal)
        const evidence = { ...state.gdtDraft?.evidence }
        for (const [itemId, source] of Object.entries(sources)) evidence[operation + ':' + itemId] = source
        state.gdtDraft = { ...state.gdtDraft, assembly: updated, evidence }
        state.draftRevision = id('draft')
        record(state, 'draft_staged', principal, { draftRevision: state.draftRevision })
        return { projectId: raw.projectId, draftRevision: state.draftRevision, warnings: assemblyWarnings(updated) }
      })
    }),
    stagePhysics: (raw, principal, signal) => mutate(raw.projectId, principal, signal, state => {
      if (!config.feature3dAssemblyM1) throw new HttpError(422, 'FEATURE_DISABLED')
      requireWriter(state, principal)
      const parsed = stagePhysicsSchema.safeParse(raw)
      if (!parsed.success) throw new HttpError(422, 'INVALID_PHYSICS', parsed.error.message)
      const request = parsed.data
      if (state.epoch !== request.expectedWriterEpoch) throw new HttpError(409, 'STALE_WRITER_EPOCH')
      return replay(state, principal, { operation: 'stage_physics', ...request }, async () => {
        if (state.baseRevision !== request.baseRevision) throw new HttpError(409, 'STALE_BASE')
        if (state.draftRevision !== request.expectedDraftRevision) throw new HttpError(409, 'STALE_DRAFT')
        const { snapshot } = unwrap(await decodeProjectFile(Buffer.from(state.archive, 'base64')))
        const assembly = state.gdtDraft?.assembly ?? snapshot.project.assembly3d
        if (!assembly) throw new HttpError(422, 'ASSEMBLY_REQUIRED')
        try {
          verifyEvidenceRefs(snapshot, Object.values(request.evidenceByField).flat())
        } catch {
          throw new HttpError(422, 'REFERENCE_STALE')
        }
        let updated
        try {
          updated = stagePhysicsPatch(assembly, request)
        } catch (error) {
          throw new HttpError(422, 'INVALID_PHYSICS', error.message)
        }
        signal.throwIfAborted()
        requireWriter(state, principal)
        const physicsEvidence = { ...state.gdtDraft?.physicsEvidence, ...request.evidenceByField }
        state.gdtDraft = {
          ...state.gdtDraft,
          assembly: updated,
          evidence: state.gdtDraft?.evidence ?? {},
          physicsEvidence,
        }
        state.draftRevision = id('draft')
        record(state, 'draft_staged', principal, { draftRevision: state.draftRevision })
        return { projectId: raw.projectId, draftRevision: state.draftRevision, physics: updated.physics }
      })
    }),
    importMicMatrix: (raw, principal, signal) => mutate(raw.projectId, principal, signal, state => {
      if (!config.feature3dAssemblyM1) throw new HttpError(422, 'FEATURE_DISABLED')
      requireWriter(state, principal)
      const parsed = importMicMatrixSchema.safeParse(raw)
      if (!parsed.success) throw new HttpError(422, 'INVALID_MIC', parsed.error.message)
      const request = parsed.data
      if (state.epoch !== request.expectedWriterEpoch) throw new HttpError(409, 'STALE_WRITER_EPOCH')
      return replay(state, principal, { operation: 'import_mic_matrix', ...request }, async () => {
        if (state.baseRevision !== request.baseRevision) throw new HttpError(409, 'STALE_BASE')
        if (state.draftRevision !== request.expectedDraftRevision) throw new HttpError(409, 'STALE_DRAFT')
        const { snapshot } = unwrap(await decodeProjectFile(Buffer.from(state.archive, 'base64')))
        const assembly = state.gdtDraft?.assembly ?? snapshot.project.assembly3d
        if (!assembly) throw new HttpError(422, 'ASSEMBLY_REQUIRED')
        try {
          verifyEvidenceRefs(snapshot, request.evidence)
        } catch {
          throw new HttpError(422, 'REFERENCE_STALE')
        }
        let staged
        try {
          staged = await stageMicMatrix(assembly, request)
        } catch (error) {
          throw new HttpError(422, error.message === 'UNKNOWN_PART' ? 'UNKNOWN_PART' : 'INVALID_MIC', error.message)
        }
        signal.throwIfAborted()
        requireWriter(state, principal)
        const micAttachments = {
          ...state.gdtDraft?.micAttachments,
          [staged.prepared.micMatrixRef]: {
            attachment: staged.prepared.attachment,
            record: staged.prepared.record,
            bytes: Buffer.from(staged.prepared.bytes).toString('base64'),
            payload: staged.prepared.payload,
            evidence: staged.prepared.evidence,
          },
        }
        state.gdtDraft = {
          ...state.gdtDraft,
          assembly: staged.assembly,
          evidence: state.gdtDraft?.evidence ?? {},
          micAttachments,
        }
        state.draftRevision = id('draft')
        record(state, 'draft_staged', principal, { draftRevision: state.draftRevision })
        return { projectId: raw.projectId, draftRevision: state.draftRevision, attachment: staged.prepared.attachment }
      })
    }),
    async analyzeCompliant(raw, principal, signal) {
      if (!config.feature3dAssemblyM1) throw new HttpError(422, 'FEATURE_DISABLED')
      const parsed = analyzeCompliantSchema.safeParse(raw)
      if (!parsed.success) throw new HttpError(422, 'INVALID_PHYSICS', parsed.error.message)
      const request = parsed.data
      const verify = state => {
        requireWriter(state, principal)
        if (state.epoch !== request.expectedWriterEpoch) throw new HttpError(409, 'STALE_WRITER_EPOCH')
        draftMatches(state, request.draftRevision)
      }
      const state = await read(raw.projectId, principal)
      verify(state)
      const { snapshot } = unwrap(await decodeProjectFile(Buffer.from(state.archive, 'base64')))
      const assembly = state.gdtDraft?.assembly ?? snapshot.project.assembly3d
      if (!assembly) throw new HttpError(422, 'ASSEMBLY_REQUIRED')
      const micPayloads = {}
      for (const rec of snapshot.project.micMatrixAttachments ?? []) {
        const blob = snapshot.attachments.find(a => a.blobKey === rec.blobKey)
        if (blob) {
          try { micPayloads[rec.id] = parseAndValidateMicMatrix(blob.bytes).payload } catch { /* ignore */ }
        }
      }
      for (const [micId, entry] of Object.entries(state.gdtDraft?.micAttachments ?? {})) {
        micPayloads[micId] = entry.payload
      }
      let result
      try {
        result = await engine.compliantAnalyzer.run(assembly, request, {
          signal, timeoutMs: config.timeoutMs, micPayloads,
        })
      } catch (error) {
        signal.throwIfAborted()
        throw new HttpError(422, /^[A-Z_]+$/.test(error.message) ? error.message : 'SIMULATION_FAILED')
      }
      verify(await read(raw.projectId, principal))
      if (!request.whatIf) {
        try {
          await mutate(raw.projectId, principal, signal, current => {
            if (current.gdtDraft && current.draftRevision === request.draftRevision) {
              current.gdtDraft.compliantAnalysis = {
                draftRevision: request.draftRevision,
                summary: result.summary,
                displacementFields: result.displacementFields,
              }
            }
          })
        } catch {
          // Non-fatal cache update; analysis result is still valid
        }
      }
      return result
    },
    async analyzeGdt(raw, principal, signal) {
      if (!config.feature3dAssemblyM1) throw new HttpError(422, 'FEATURE_DISABLED')
      const parsed = analyzeGdtSchema.safeParse(raw)
      if (!parsed.success) throw new HttpError(422, 'INVALID_GDT', parsed.error.message)
      const request = parsed.data
      const verify = state => {
        requireWriter(state, principal)
        if (state.epoch !== request.expectedWriterEpoch) throw new HttpError(409, 'STALE_WRITER_EPOCH')
        draftMatches(state, request.draftRevision)
      }
      const state = await read(raw.projectId, principal)
      verify(state)
      const assembly = state.gdtDraft?.assembly ??
        unwrap(await decodeProjectFile(Buffer.from(state.archive, 'base64'))).snapshot.project.assembly3d
      if (!assembly) throw new HttpError(422, 'ASSEMBLY_REQUIRED')
      let result
      try {
        result = await engine.gdtAnalyzer.run(assembly, request, { signal, timeoutMs: config.timeoutMs })
      } catch (error) {
        signal.throwIfAborted()
        throw new HttpError(422, /^[A-Z_]+$/.test(error.message) ? error.message : 'SIMULATION_FAILED')
      }
      verify(await read(raw.projectId, principal))
      try {
        await mutate(raw.projectId, principal, signal, current => {
          if (current.gdtDraft && current.draftRevision === request.draftRevision) {
            current.gdtDraft.analysis = { draftRevision: request.draftRevision, baseline: result.baseline }
          }
        })
      } catch {
        // Non-fatal cache update; analysis result is still valid
      }
      return result
    },
    stage: (projectId, change, principal, signal) => mutate(projectId, principal, signal, state => {
      requireWriter(state, principal)
      return replay(state, principal, change, () => {
        if (change.baseRevision !== state.baseRevision || change.expectedDraftRevision !== state.draftRevision) {
          throw new HttpError(409, 'STALE_DRAFT')
        }
        if (!supportsSpacerDraftForState(state)) {
          return { kind: 'clarification', code: 'UNSUPPORTED_SCOPE',
            question: { questionId: id('question'), reason: 'ambiguousReference', prompt: '此项目不支持隔套草稿。', anchors: [] } }
        }
        const operation = change.operation
        const resume = operation.type === 'resumeSpacerDraft'
        const task = resume && state.activities.find(row => row.taskId === operation.taskId && row.status === 'awaitingInput')
        if (resume && !task) throw new HttpError(409, 'STALE_TASK')
        const parameters = { ...state.spacer, ...task?.parameters }
        const sources = { ...state.sources, ...task?.sources }
        for (const key of keys) {
          if (operation[key] !== undefined) {
            if (!change.sources[key]) throw new HttpError(422, 'SOURCE_REQUIRED')
            parameters[key] = operation[key]
            sources[key] = change.sources[key]
          }
        }
        const missing = keys.filter(key => parameters[key] === undefined)
        if (missing.length) {
          const activity = {
            taskId: task?.taskId ?? id('task'), projectId, source: 'external', baseRevision: state.baseRevision,
            draftRevision: null, lastStep: 'stageChange', errorCode: null, status: 'awaitingInput',
            question: { questionId: id('question'), reason: 'missing', prompt: missing.join(', '), anchors: [] },
            updatedAtMs: Date.now(),
          }
          state.activities = [...state.activities.filter(row => row.taskId !== activity.taskId), { ...activity, parameters, sources }]
          record(state, 'draft_input_requested', principal, { taskId: activity.taskId })
          return { draftRevision: null, activity }
        }
        try {
          spacerParametersFromQ(parameters)
        } catch (error) {
          throw new HttpError(422, 'INVALID_PARAMETER', error.message)
        }
        if (task) Object.assign(task, { status: 'succeeded', question: null, updatedAtMs: Date.now() })
        state.spacer = parameters
        state.sources = sources
        state.draftRevision = id('draft')
        record(state, 'draft_staged', principal, { draftRevision: state.draftRevision })
        return { ...parameters, sources, question: null, draftRevision: state.draftRevision }
      })
    }),
    move: (projectId, body, principal, signal) => mutate(projectId, principal, signal, state => {
      requireWriter(state, principal)
      return replay(state, principal, body, () => {
        if (!getTemplatePlugin(state.template).supportsMoveRightHole) throw new HttpError(422, 'UNSUPPORTED_SCOPE')
        if (state.baseRevision !== body.baseRevision) throw new HttpError(409, 'STALE_BASE')
        draftMatches(state, body.expectedDraftRevision)
        const model = state.plateModel ?? createMountingPlate()
        const right = model.holes.find(hole => hole.id === model.bindings['hole.right.axis'])
        if (!right || !Number.isSafeInteger(right.x.nominalQ + body.deltaQ)) throw new HttpError(422, 'INVALID_PARAMETER')
        right.x.nominalQ += body.deltaQ
        state.plateModel = model
        state.draftRevision = id('draft')
        record(state, 'draft_staged', principal, { draftRevision: state.draftRevision })
        return { jobId: id('job'), revision: state.draftRevision }
      })
    }),
    commit: (projectId, revision, body, principal, signal) => mutate(projectId, principal, signal, state => {
      if (revision !== body.draftRevision) throw new HttpError(409, 'STALE_DRAFT')
      return commit(state, body, principal, signal)
    }),
    async exportReport(raw, principal, signal) {
      if (!config.feature3dAssemblyM1) throw new HttpError(422, 'FEATURE_DISABLED')
      const parsed = reportRequestSchema.safeParse(raw)
      if (!parsed.success) throw new HttpError(400, 'INVALID_REQUEST')
      const request = parsed.data
      const state = await read(request.projectId, principal)
      if (request.format === 'pdf') throw new HttpError(422, 'PDF_UNAVAILABLE', 'Export HTML to print offline')
      const snapshot = unwrap(await decodeProjectFile(Buffer.from(state.archive, 'base64'))).snapshot
      const { project } = snapshot
      const assembly = state.gdtDraft?.assembly ?? project.assembly3d
      const review = await engine.checks(state, signal)
      const checksetFingerprint = review.checksetFingerprint
      const chain = state.spacer
        ? computeProjectSpacer(snapshot, state, state.draftRevision).chain
        : project.dimensionChain
      const evidence = chain.terms.flatMap(term => (term.provenance ?? []).map(ref => ({ target: term.id, ref })))
      evidence.push(...journalReportEvidence(state.gdtDraft?.evidence),
        ...journalReportEvidence(state.gdtDraft?.physicsEvidence))
      const micId = assembly?.physics?.micMatrixRef
      const stagedMic = micId && state.gdtDraft?.micAttachments?.[micId]
      const micRecord = project.micMatrixAttachments?.find(item => item.id === micId)
      const micBlob = micRecord && snapshot.attachments.find(item => item.blobKey === micRecord.blobKey)
      const mic = stagedMic
        ? { id: micId, sha256: stagedMic.attachment.sha256, payload: stagedMic.payload }
        : micBlob ? { id: micId, sha256: digest(micBlob.bytes), payload: parseAndValidateMicMatrix(micBlob.bytes).payload }
          : undefined
      let hlrSvg
      if (assembly?.parts.length) {
        hlrSvg = await assemblyDrawing(snapshot, assembly, state.draftRevision ?? state.baseRevision,
          { signal, timeoutMs: config.timeoutMs })
      } else if (supportsDrawingArtifacts(state)) {
        hlrSvg = Buffer.from((await engine.drawing(state, 'svg', signal)).bytes).toString('utf8')
      }
      const conclusions = chainConclusion(chain, request.seed ?? 42)
      signal.throwIfAborted()
      return exportReport(buildReport(request, {
        projectName: project.name, appVersion: '1.0.0', revision: state.draftRevision ?? state.baseRevision,
        isDraft: Boolean(state.draftRevision), checksetFingerprint, sampleCount: conclusions.length ? REPORT_SAMPLES : 0,
        distribution: 'uniform',
      }, assembly, { conclusions, evidence, hlrSvg, mic }), request.format)
    },
    async review(state, principal, revision, approval, signal) {
      draftMatches(state, revision)
      const review = await engine.checks(state, signal)
      let token
      if (approval !== undefined) {
        requireWriter(state, principal)
        if (!config.approvalSecret || !equal(approval, config.approvalSecret)) throw new HttpError(403, 'APPROVAL_FORBIDDEN')
        const expires = String(Date.now() + config.confirmationMs)
        token = expires + '.' + confirmation(state, principal, review, expires)
      }
      const value = {
        review,
        summary: review.checks.map(item => item.title + ' ' + item.status).join(', '),
        baseRevision: state.baseRevision,
      }
      if (config.feature3dAssemblyM1) {
        let decodedSnapshot = null
        try {
          decodedSnapshot = unwrap(await decodeProjectFile(Buffer.from(state.archive, 'base64'))).snapshot
        } catch {
          decodedSnapshot = null
        }
        const assembly = state.gdtDraft?.assembly ?? decodedSnapshot?.project?.assembly3d ?? null
        const prevAssembly = decodedSnapshot?.fileRevisions?.at(-1)?.project?.assembly3d ?? null

        if (assembly && Array.isArray(assembly.parts) && assembly.parts.length > 0) {
          value.assemblySnapshot = {
            partCount: assembly.parts.length,
            featureCount: assembly.features?.length ?? 0,
            mateCount: assembly.mates?.length ?? 0,
            measurementCount: assembly.measurements?.length ?? 0,
            parts: assembly.parts.map(part => ({
              id: part.id,
              name: part.name ?? part.id,
              fixed: Boolean(part.fixed),
              featureCount: (assembly.features ?? []).filter(f => f.partId === part.id).length,
            })),
            mates: (assembly.mates ?? []).map(mate => ({
              id: mate.id,
              kind: mate.kind,
              fromFeatureId: mate.fromFeatureId,
              toFeatureId: mate.toFeatureId,
            })),
            measurements: (assembly.measurements ?? []).map(m => ({
              id: m.id,
              name: m.name ?? m.id,
              kind: m.kind,
            })),
          }
          if (assembly.parts.length >= 2) {
            const partBounds = extractAssemblyPartBounds(assembly)
            if (partBounds.length >= 2) {
              value.interferenceSnapshot = detectAssemblyInterference(partBounds)
            }
          }
        }

        const prevPartIds = new Set((prevAssembly?.parts ?? []).map(p => p.id))
        const currPartIds = new Set((assembly?.parts ?? []).map(p => p.id))
        const prevMateIds = new Set((prevAssembly?.mates ?? []).map(m => m.id))
        const currMateIds = new Set((assembly?.mates ?? []).map(m => m.id))
        const prevMeasIds = new Set((prevAssembly?.measurements ?? []).map(m => m.id))
        const currMeasIds = new Set((assembly?.measurements ?? []).map(m => m.id))
        const prevDatumIds = new Set((prevAssembly?.datums ?? []).map(d => d.id ?? d.label))
        const currDatumIds = new Set((assembly?.datums ?? []).map(d => d.id ?? d.label))
        const prevGdtIds = new Set((prevAssembly?.gdt ?? []).map(g => g.id))
        const currGdtIds = new Set((assembly?.gdt ?? []).map(g => g.id))

        const partsAdded = [...currPartIds].filter(idVal => !prevPartIds.has(idVal)).length
        const partsRemoved = [...prevPartIds].filter(idVal => !currPartIds.has(idVal)).length
        const matesAdded = [...currMateIds].filter(idVal => !prevMateIds.has(idVal)).length
        const matesRemoved = [...prevMateIds].filter(idVal => !currMateIds.has(idVal)).length
        const measurementsAdded = [...currMeasIds].filter(idVal => !prevMeasIds.has(idVal)).length
        const datumsAdded = [...currDatumIds].filter(idVal => !prevDatumIds.has(idVal)).length
        const gdtAdded = [...currGdtIds].filter(idVal => !prevGdtIds.has(idVal)).length
        const changedFields = []
        if (partsAdded > 0) changedFields.push(`新增 ${partsAdded} 个 3D 零件`)
        if (partsRemoved > 0) changedFields.push(`移除 ${partsRemoved} 个 3D 零件`)
        if (matesAdded > 0) changedFields.push(`新增 ${matesAdded} 个装配配合`)
        if (matesRemoved > 0) changedFields.push(`移除 ${matesRemoved} 个装配配合`)
        if (measurementsAdded > 0) changedFields.push(`新增 ${measurementsAdded} 项测量目标`)
        if (datumsAdded > 0) changedFields.push(`新增 ${datumsAdded} 个 GD&T 基准`)
        if (gdtAdded > 0) changedFields.push(`新增 ${gdtAdded} 条几何公差控制`)
        if (state.spacer) changedFields.push('更新了隔套尺寸链草稿参数')
        if (state.plateModel) changedFields.push('更新了安装板孔位几何草稿')

        value.diffSnapshot = {
          baseRevision: state.baseRevision,
          draftRevision: revision,
          partsAdded,
          partsRemoved,
          matesAdded,
          matesRemoved,
          measurementsAdded,
          datumsAdded,
          gdtAdded,
          changedFields,
        }

        const hasStagedGdt = Boolean(
          assembly && (assembly.datums.length > 0 || assembly.gdt.length > 0 || state.gdtDraft?.analysis),
        )
        if (hasStagedGdt) {
          let analysisMetrics =
            state.gdtDraft?.analysis?.draftRevision === revision ? state.gdtDraft.analysis.baseline : null
          if (!analysisMetrics && assembly.gdt.length > 0) {
            try {
              const analyzed = await engine.gdtAnalyzer.run(
                assembly,
                {
                  projectId: state.projectId,
                  draftRevision: revision,
                  expectedWriterEpoch: state.epoch,
                  monteCarlo: { seed: 42, samples: 2000, distribution: 'normal' },
                },
                { signal, timeoutMs: config.timeoutMs },
              )
              analysisMetrics = analyzed.baseline
            } catch {
              signal.throwIfAborted()
              analysisMetrics = null
            }
          }
          value.gdtSnapshot = {
            datums: assembly.datums,
            gdt: assembly.gdt,
            gdtControls: assembly.gdt,
            contributions: analysisMetrics?.contributions ?? [],
            warnings: analysisMetrics?.warnings ?? assemblyWarnings(assembly),
            ...(analysisMetrics
              ? {
                  metrics: {
                    cpk: analysisMetrics.cpk,
                    ppm: analysisMetrics.ppm,
                    threeSigmaIntervalMm: analysisMetrics.threeSigmaIntervalMm,
                  },
                }
              : {}),
          }
        }
        const hasStagedCompliant = Boolean(
          assembly?.physics || state.gdtDraft?.compliantAnalysis || state.gdtDraft?.micAttachments,
        )
        if (hasStagedCompliant && assembly) {
          let compliantAnalysis =
            state.gdtDraft?.compliantAnalysis?.draftRevision === revision
              ? state.gdtDraft.compliantAnalysis
              : null
          if (!compliantAnalysis) {
            try {
              const micPayloads = {}
              for (const [micId, entry] of Object.entries(state.gdtDraft?.micAttachments ?? {})) {
                micPayloads[micId] = entry.payload
              }
              const analyzed = await engine.compliantAnalyzer.run(
                assembly,
                {
                  projectId: state.projectId,
                  draftRevision: revision,
                  expectedWriterEpoch: state.epoch,
                  monteCarlo: { seed: 42, samples: 2000, distribution: 'normal' },
                },
                { signal, timeoutMs: config.timeoutMs, micPayloads },
              )
              compliantAnalysis = {
                draftRevision: revision,
                summary: analyzed.summary,
                displacementFields: analyzed.displacementFields,
              }
            } catch {
              signal.throwIfAborted()
              compliantAnalysis = null
            }
          }
          value.compliantSnapshot = {
            physics: assembly.physics ?? null,
            summary: compliantAnalysis?.summary ?? null,
            displacementFields: compliantAnalysis?.displacementFields ?? [],
          }
        }
      }
      value.gateReport = evaluateReviewGate({
        checksetFingerprint: review.checksetFingerprint,
        checks: review.checks,
        datums: value.gdtSnapshot?.datums ?? [],
        gdtControls: value.gdtSnapshot?.gdt ?? [],
        interference: value.interferenceSnapshot ?? null,
        cpk: value.gdtSnapshot?.metrics?.cpk ?? null,
        toleranceItems: (value.gdtSnapshot?.gdt ?? []).map((g) => ({
          id: g.id,
          name: g.kind,
          toleranceMm: typeof g.toleranceQ === 'number' ? g.toleranceQ / 10000 : 0.05,
        })),
      })
      return { token, value }
    },
    draftMatches,
    activities: state => state.activities.map(({ parameters, sources, ...activity }) => activity),
    saveExport: (projectId, revision, format, item, principal, signal) => mutate(projectId, principal, signal, state => {
      if (state.draftRevision !== revision && !state.commits.some(row => row.result.committedDraftRevision === revision)) {
        throw new HttpError(409, 'STALE_DRAFT')
      }
      state.exports[revision + ':' + format] = { fingerprint: item.fingerprint, bytes: Buffer.from(item.bytes).toString('base64') }
    }),
    async mutateArchiveWithCheckpoint(projectId, principal, signal, action, eventType = 'assembly3d_draft_staged') {
      if (!config.feature3dAssemblyM1) throw new HttpError(422, 'FEATURE_DISABLED')
      return mutate(projectId, principal, signal, async state => {
        requireWriter(state, principal)
        const directory = await mkdtemp(join(tmpdir(), 'cunlian-cloud-3d-'))
        const archivePath = join(directory, 'project.cunlian')
        try {
          await writeFile(archivePath, Buffer.from(state.archive, 'base64'), { mode: 0o600 })
          const result = await action(archivePath, state)
          signal?.throwIfAborted()
          const nextBytes = await readFile(archivePath)
          const checkpoints = Array.isArray(state.checkpoints) ? [...state.checkpoints] : []
          checkpoints.push({
            archive: state.archive,
            draftRevision: state.draftRevision,
            createdAt: stamp(),
            actor: principal.name,
          })
          state.checkpoints = checkpoints.slice(-10)
          state.archive = nextBytes.toString('base64')
          state.draftRevision = id('draft')
          record(state, eventType, principal, { draftRevision: state.draftRevision })
          return {
            ...result,
            projectId: state.projectId,
            baseRevision: state.baseRevision,
            draftRevision: state.draftRevision,
            checkpointCount: state.checkpoints.length,
          }
        } finally {
          await rm(directory, { recursive: true, force: true })
        }
      })
    },
    async undoDraft(projectId, principal, signal) {
      if (!config.feature3dAssemblyM1) throw new HttpError(422, 'FEATURE_DISABLED')
      return mutate(projectId, principal, signal, state => {
        requireWriter(state, principal)
        const checkpoints = Array.isArray(state.checkpoints) ? [...state.checkpoints] : []
        const previous = checkpoints.pop()
        if (!previous) throw new HttpError(404, 'NOTHING_TO_UNDO', 'No draft checkpoint available to undo')
        state.checkpoints = checkpoints
        state.archive = previous.archive
        state.draftRevision = previous.draftRevision ?? id('draft')
        record(state, 'draft_undone', principal, { draftRevision: state.draftRevision })
        return {
          ok: true,
          projectId: state.projectId,
          baseRevision: state.baseRevision,
          draftRevision: state.draftRevision,
          remainingCheckpoints: checkpoints.length,
        }
      })
    },
  }
}
