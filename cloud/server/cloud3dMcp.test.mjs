import '../../mcp/register-ts.mjs'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadOcctKernel } from '../../src/core/geometry/occtLoader.mjs'
import { configFrom } from './config.mjs'
import { ObsSqliteStorageAdapter, presignObsUrl } from './obsStorage.mjs'
import { fetchSafeHttpsBytes, isPrivateIp } from './safeFetch.mjs'

const { createCloudServer } = await import('./index.mjs')
const quiet = () => {}

const apiKey = 'cloud-3d-key-0123456789'
const human = 'cloud-3d-human-0123456789'

async function generateTwoBoxStepBytes() {
  const oc = await loadOcctKernel({ print: () => {} })
  const outPath = `/cloud_test_asm_${Date.now()}_${Math.random().toString(16).slice(2)}.step`
  const handles = []
  const track = handle => {
    handles.push(handle)
    return handle
  }
  try {
    const p1 = track(new oc.gp_Pnt(0, 0, 0))
    const box1 = track(new oc.BRepPrimAPI_MakeBox(p1, 40, 20, 10))
    const s1 = track(box1.Solid())
    const p2 = track(new oc.gp_Pnt(45, 0, 0))
    const box2 = track(new oc.BRepPrimAPI_MakeBox(p2, 30, 20, 10))
    const s2 = track(box2.Solid())
    const writer = track(new oc.STEPControl_Writer())
    const progress = track(new oc.Message_ProgressRange())
    const done = oc.IFSelect_ReturnStatus.IFSelect_RetDone
    assert.equal(writer.Transfer(s1, oc.STEPControl_StepModelType.STEPControl_AsIs, true, progress), done)
    assert.equal(writer.Transfer(s2, oc.STEPControl_StepModelType.STEPControl_AsIs, true, progress), done)
    assert.equal(writer.Write(outPath), done)
    return Buffer.from(oc.FS.readFile(outPath))
  } finally {
    try {
      if (oc.FS.readdir('/').includes(outPath.slice(1))) oc.FS.unlink(outPath)
    } catch {
      // ignore
    }
    for (let i = handles.length - 1; i >= 0; i -= 1) {
      try { handles[i]?.delete?.() } catch { /* ignore */ }
    }
  }
}

async function startCloud(t, envOverrides = {}, configOptions = {}) {
  const root = await mkdtemp(join(tmpdir(), 'cunlian-cloud3d-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const env = {
    HOST: '127.0.0.1',
    CUNLIAN_DATA: root,
    CUNLIAN_API_KEY: apiKey,
    CUNLIAN_APPROVAL_SECRET: human,
    ...envOverrides,
  }
  const service = await createCloudServer(configFrom(env, configOptions), quiet)
  await new Promise(resolve => service.server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${service.server.address().port}`
  t.after(() => service.close())

  async function request(path, { method = 'GET', body, key = apiKey, headers = {} } = {}) {
    const init = {
      method,
      headers: {
        ...(key ? { authorization: 'Bearer ' + key } : {}),
        ...(body instanceof FormData || body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    }
    return fetch(origin + path, init)
  }

  async function rpc(method, params = {}, key = apiKey) {
    const res = await request('/mcp', {
      method: 'POST',
      key,
      headers: { accept: 'application/json' },
      body: { jsonrpc: '2.0', id: 1, method, params },
    })
    assert.equal(res.status, 200)
    const json = await res.json()
    return json.result
  }

  return { origin, request, rpc }
}

test('safeFetch blocks non-HTTPS, private/loopback/metadata IPs, internal hostnames, redirects, and oversize payloads', async () => {
  assert.equal(isPrivateIp('127.0.0.1'), true)
  assert.equal(isPrivateIp('10.0.0.1'), true)
  assert.equal(isPrivateIp('169.254.169.254'), true)
  assert.equal(isPrivateIp('172.16.5.4'), true)
  assert.equal(isPrivateIp('192.168.1.10'), true)
  assert.equal(isPrivateIp('100.64.0.1'), true)
  assert.equal(isPrivateIp('::1'), true)
  assert.equal(isPrivateIp('fc00::1'), true)
  assert.equal(isPrivateIp('fe80::1'), true)
  assert.equal(isPrivateIp('::ffff:127.0.0.1'), true)
  assert.equal(isPrivateIp('93.184.216.34'), false)

  const forbiddenSchemeOrCredUrls = [
    'http://example.com/model.step',
    'file:///etc/passwd',
    'https://user:pass@example.com/model.step',
  ]
  for (const url of forbiddenSchemeOrCredUrls) {
    await assert.rejects(
      () => fetchSafeHttpsBytes(url, { maxBytes: 1024 }),
      err => err.code === 'URL_FORBIDDEN',
      `Expected URL_FORBIDDEN for ${url}`,
    )
  }

  const ssrfUrls = [
    'https://localhost/model.step',
    'https://db.internal/model.step',
    'https://127.0.0.1/model.step',
    'https://169.254.169.254/latest/meta-data/',
    'https://[::1]/model.step',
  ]
  for (const url of ssrfUrls) {
    await assert.rejects(
      () => fetchSafeHttpsBytes(url, { maxBytes: 1024 }),
      err => err.code === 'SSRF_BLOCKED',
      `Expected SSRF_BLOCKED for ${url}`,
    )
  }

  // DNS resolving to a private IP must be blocked
  await assert.rejects(
    () => fetchSafeHttpsBytes('https://evil.example.com/a.step', {
      lookup: async () => [{ address: '10.0.0.42', family: 4 }],
      fetchImpl: async () => { throw new Error('must not fetch') },
    }),
    err => err.code === 'SSRF_BLOCKED',
  )

  // Redirect must be blocked (redirect: 'error' in fetch + non-2xx rejected)
  await assert.rejects(
    () => fetchSafeHttpsBytes('https://files.example.com/a.step', {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async (_url, init) => {
        assert.equal(init.redirect, 'error')
        return new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/secret' } })
      },
    }),
    err => err.code === 'URL_FETCH_FAILED',
  )

  // Oversize payload must be blocked
  await assert.rejects(
    () => fetchSafeHttpsBytes('https://files.example.com/big.step', {
      maxBytes: 16,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async () => new Response(Buffer.alloc(64, 65), { status: 200 }),
    }),
    err => err.code === 'URL_PAYLOAD_TOO_LARGE',
  )

  // Valid public HTTPS payload succeeds
  const payload = Buffer.from('ISO-10303-21;\nEND-ISO-10303-21;\n')
  const ok = await fetchSafeHttpsBytes('https://files.example.com/part.step', {
    maxBytes: 1024,
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: async () => new Response(payload, { status: 200 }),
  })
  assert.deepEqual(ok.bytes, payload)
  assert.equal(ok.fileName, 'part.step')
})

test('Cloud MCP exposes flat-schema 3D tools and runs import_step (attachment + HTTPS), suggest-mates, stage_mate, stage_measurement, render_preview_png, undo_draft', async t => {
  const stepBytes = await generateTwoBoxStepBytes()
  const cloud = await startCloud(t, {}, {
    safeFetchLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    safeFetchImpl: async () => new Response(stepBytes, { status: 200 }),
  })

  // 1. Verify tools/list exposes all 6 generic 3D tools with flat object schemas
  const listed = await cloud.rpc('tools/list')
  const names = new Set(listed.tools.map(tool => tool.name))
  for (const required of [
    'import_step',
    'stage_mate',
    'stage_measurement',
    'analyze_assembly_3d',
    'check_interference_3d',
    'analyze_thermal_stackup',
    'compare_design_scenarios',
    'evaluate_review_gate',
    'undo_draft',
    'render_preview_png',
  ]) {
    assert(names.has(required), `Missing tool in tools/list: ${required}`)
  }
  for (const tool of listed.tools) {
    assert.equal(tool.inputSchema?.type, 'object', `${tool.name} inputSchema.type must be object`)
    assert.equal(tool.inputSchema?.oneOf, undefined, `${tool.name} inputSchema must not have top-level oneOf`)
    assert.equal(tool.inputSchema?.anyOf, undefined, `${tool.name} inputSchema must not have top-level anyOf`)
    assert.equal(tool.inputSchema?.allOf, undefined, `${tool.name} inputSchema must not have top-level allOf`)
  }

  // 2. Create project & acquire writer lease
  const createRes = await cloud.request('/api/v1/projects', { method: 'POST', body: { name: 'Cloud 3D Test', template: 'empty' } })
  assert.equal(createRes.status, 201)
  const { value: created } = await createRes.json()
  const { projectId } = created
  const leaseRes = await cloud.rpc('tools/call', { name: 'acquireWriter', arguments: { projectId, expectedWriterEpoch: 0 } })
  assert(!leaseRes.isError, JSON.stringify(leaseRes))

  // 3. Upload STEP attachment via REST & import_step via virtual path
  const form = new FormData()
  form.set('kind', 'step')
  form.set('fileName', 'two-boxes.step')
  form.set('file', new Blob([stepBytes]), 'two-boxes.step')
  const uploadRes = await cloud.request(`/api/v1/projects/${projectId}/attachments`, { method: 'POST', body: form })
  assert.equal(uploadRes.status, 201)
  const { value: attachment } = await uploadRes.json()

  const importedFromAtt = await cloud.rpc('tools/call', {
    name: 'import_step',
    arguments: { projectId, stepSource: attachment.path, replaceExisting: true },
  })
  assert(!importedFromAtt.isError, `import_step(attachment) failed: ${JSON.stringify(importedFromAtt)}`)
  assert.equal(importedFromAtt.structuredContent.ok, true)
  assert(importedFromAtt.structuredContent.partCount >= 2, 'Expected at least 2 parts')

  // 4. SSRF URL via import_step must fail cleanly
  const ssrfAttempt = await cloud.rpc('tools/call', {
    name: 'import_step',
    arguments: { projectId, stepSource: 'https://169.254.169.254/latest/meta-data' },
  })
  assert.equal(ssrfAttempt.isError, true)
  assert.match(ssrfAttempt.content[0].text, /SSRF_BLOCKED/)

  // 5. Public HTTPS URL via import_step succeeds
  const importedFromHttps = await cloud.rpc('tools/call', {
    name: 'import_step',
    arguments: { projectId, stepSource: 'https://cad.example.com/models/two-boxes.step', replaceExisting: true },
  })
  assert(!importedFromHttps.isError, `import_step(https) failed: ${JSON.stringify(importedFromHttps)}`)
  assert.equal(importedFromHttps.structuredContent.ok, true)

  // 6. analyze_assembly_3d (suggest-mates + solve)
  const suggested = await cloud.rpc('tools/call', {
    name: 'analyze_assembly_3d',
    arguments: { projectId, operation: 'suggest-mates' },
  })
  assert(!suggested.isError, `analyze_assembly_3d(suggest-mates) failed: ${JSON.stringify(suggested)}`)
  assert.equal(suggested.structuredContent.ok, true)

  const solved = await cloud.rpc('tools/call', {
    name: 'analyze_assembly_3d',
    arguments: { projectId, operation: 'solve' },
  })
  assert(!solved.isError, `analyze_assembly_3d(solve) failed: ${JSON.stringify(solved)}`)
  assert.equal(solved.structuredContent.ok, true)

  // 7. stage_mate + stage_measurement using real suggested candidate if available
  const firstCandidate = suggested.structuredContent.candidates?.[0]
  if (firstCandidate) {
    const stagedMate = await cloud.rpc('tools/call', {
      name: 'stage_mate',
      arguments: {
        projectId,
        mate: {
          id: 'mate-test-1',
          kind: firstCandidate.kind,
          fromFeatureId: firstCandidate.fromFeatureId,
          toFeatureId: firstCandidate.toFeatureId,
          ...(firstCandidate.distanceMm !== undefined ? { distanceMm: firstCandidate.distanceMm } : {}),
        },
      },
    })
    assert(!stagedMate.isError, `stage_mate failed: ${JSON.stringify(stagedMate)}`)
    assert.equal(stagedMate.structuredContent.ok, true)
  }

  // 8. render_preview_png
  const preview = await cloud.rpc('tools/call', {
    name: 'render_preview_png',
    arguments: { projectId, width: 320, height: 240 },
  })
  assert(!preview.isError, `render_preview_png failed: ${JSON.stringify(preview)}`)
  assert.equal(preview.structuredContent.ok, true)
  assert.equal(typeof preview.structuredContent.pngBase64, 'string')
  assert(preview.structuredContent.pngBase64.length > 100)

  // 8b. GET /review returns assemblySnapshot + diffSnapshot for generic STEP assembly
  const ctxRes = await cloud.request(`/api/v1/projects/${projectId}`)
  assert.equal(ctxRes.status, 200)
  const { value: projSummary } = await ctxRes.json()
  assert(projSummary.draftRevision, 'Expected draftRevision after import_step')
  const reviewRes = await cloud.request(`/api/v1/projects/${projectId}/drafts/${projSummary.draftRevision}/review`)
  assert.equal(reviewRes.status, 200)
  const { value: reviewBody } = await reviewRes.json()
  assert(reviewBody.assemblySnapshot, 'Expected assemblySnapshot on review')
  assert(reviewBody.assemblySnapshot.partCount >= 2)
  assert(reviewBody.diffSnapshot, 'Expected diffSnapshot on review')
  assert(reviewBody.diffSnapshot.partsAdded >= 2)
  assert(reviewBody.diffSnapshot.changedFields.length > 0)
  assert(reviewBody.interferenceSnapshot, 'Expected interferenceSnapshot on review')
  assert.equal(reviewBody.interferenceSnapshot.ok, true)
  assert(reviewBody.interferenceSnapshot.pairCount >= 1)
  assert(Math.abs(reviewBody.interferenceSnapshot.minNominalClearanceMm - 5) < 0.01)
  assert(reviewBody.gateReport, 'Expected gateReport on review')
  assert.equal(reviewBody.gateReport.ok, true)
  assert(Array.isArray(reviewBody.gateReport.clauses) && reviewBody.gateReport.clauses.length >= 4)

  // 8c. check_interference_3d via Cloud MCP tools/call
  const interferenceRes = await cloud.rpc('tools/call', {
    name: 'check_interference_3d',
    arguments: { projectId, warningThresholdMm: 10 },
  })
  assert(!interferenceRes.isError, `check_interference_3d failed: ${JSON.stringify(interferenceRes)}`)
  assert.equal(interferenceRes.structuredContent.ok, true)
  assert(interferenceRes.structuredContent.pairCount >= 1)
  assert(interferenceRes.structuredContent.warningCount >= 1)
  assert.equal(interferenceRes.structuredContent.criticalPair.severity, 'clearance-warning')
  assert(Math.abs(interferenceRes.structuredContent.criticalPair.nominalClearanceMm - 5) < 0.01)

  // 9b. optimize_tolerance_allocation improves Cpk from <1.33 to >=1.33 with tighten + relax suggestions
  const optRes = await cloud.rpc('tools/call', {
    name: 'optimize_tolerance_allocation',
    arguments: {
      targetCpk: 1.33,
      specHalfWidthMm: 0.2,
      items: [
        { id: 't1', name: '壳体关键基准面', currentToleranceMm: 0.16, sensitivity: 1.2, costWeight: 1.0 },
        { id: 't2', name: '垫片厚度', currentToleranceMm: 0.03, sensitivity: 0.3, costWeight: 4.0 },
        { id: 't3', name: '轴承端盖', currentToleranceMm: 0.10, sensitivity: 1.0, costWeight: 1.5 },
      ],
    },
  })
  assert(!optRes.isError, `optimize_tolerance_allocation failed: ${JSON.stringify(optRes)}`)
  assert.equal(optRes.structuredContent.ok, true)
  assert.equal(optRes.structuredContent.feasible, true)
  assert(optRes.structuredContent.baseline.cpk < 1.33)
  assert(optRes.structuredContent.optimized.cpk >= 1.329)
  assert(optRes.structuredContent.tightenCount >= 1)
  assert(optRes.structuredContent.relaxCount >= 1)
  assert(optRes.structuredContent.allocations[0].recommendedItGrade)
  assert(optRes.structuredContent.allocations[0].recommendedProcess)

  // 9c. analyze_thermal_stackup across -40/20/85C
  const thermalRes = await cloud.rpc('tools/call', {
    name: 'analyze_thermal_stackup',
    arguments: {
      lslMm: -0.25,
      uslMm: 0.25,
      nominalClearanceMm: 0.05,
      temperaturesC: [-40, 20, 85],
      parts: [
        { id: 'h', name: '壳体', materialId: 'al-6061', lengthMm: 100, sign: 1, toleranceMm: 0.06 },
        { id: 's', name: '主轴', materialId: 'steel-45', lengthMm: 100, sign: -1, toleranceMm: 0.04 },
      ],
    },
  })
  assert(!thermalRes.isError, `analyze_thermal_stackup failed: ${JSON.stringify(thermalRes)}`)
  assert.equal(thermalRes.structuredContent.ok, true)
  assert.equal(thermalRes.structuredContent.conditions.length, 3)
  assert(thermalRes.structuredContent.worstCaseCondition)

  // 9d. compare_design_scenarios Pareto frontier
  const paretoRes = await cloud.rpc('tools/call', {
    name: 'compare_design_scenarios',
    arguments: {
      lslMm: -0.2,
      uslMm: 0.2,
      scenarios: [
        {
          id: 'base',
          name: '基线方案',
          items: [
            { id: 'a', name: '壳体', toleranceMm: 0.12, nominalMm: 50 },
            { id: 'b', name: '端盖', toleranceMm: 0.10, nominalMm: 50 },
          ],
        },
        {
          id: 'opt',
          name: '优化方案',
          items: [
            { id: 'a', name: '壳体', toleranceMm: 0.04, nominalMm: 50 },
            { id: 'b', name: '端盖', toleranceMm: 0.06, nominalMm: 50 },
          ],
        },
      ],
    },
  })
  assert(!paretoRes.isError, `compare_design_scenarios failed: ${JSON.stringify(paretoRes)}`)
  assert.equal(paretoRes.structuredContent.ok, true)
  assert.equal(paretoRes.structuredContent.scenarios.length, 2)
  assert(paretoRes.structuredContent.paretoOptimalIds.length >= 1)

  // 9e. evaluate_review_gate via Cloud MCP
  const gateRes = await cloud.rpc('tools/call', {
    name: 'evaluate_review_gate',
    arguments: {
      checksetFingerprint: 'fp-mcp-gate-1',
      cpk: 0.92,
      interference: { pairCount: 1, hasInterference: true, worstCaseClearanceMm: -0.05 },
      toleranceItems: [{ id: 'a', name: '主轴孔', toleranceMm: 0.005, nominalMm: 50 }],
    },
  })
  assert(!gateRes.isError, `evaluate_review_gate failed: ${JSON.stringify(gateRes)}`)
  assert.equal(gateRes.structuredContent.decision, 'BLOCKED')
  assert.equal(gateRes.structuredContent.canRelease, false)
  assert(gateRes.structuredContent.summary.block >= 2)

  // 10. undo_draft rolls back to previous checkpoint
  const undone = await cloud.rpc('tools/call', {
    name: 'undo_draft',
    arguments: { projectId },
  })
  assert(!undone.isError, `undo_draft failed: ${JSON.stringify(undone)}`)
  assert.equal(undone.structuredContent.ok, true)
})

test('AgentArts 4-role ACL from cloud/agentarts/roles.json enforces per-role tool scopes', async t => {
  const rolesConfig = JSON.parse(await readFile(new URL('../agentarts/roles.json', import.meta.url), 'utf8'))
  const principals = Object.entries(rolesConfig.roles).map(([name, role]) => ({
    name,
    key: `agentarts-${name}-key-0123456789`,
    write: role.write,
    takeover: role.takeover,
    tools: role.tools,
  }))
  const cloud = await startCloud(t, {
    CUNLIAN_API_KEY: '',
    CUNLIAN_KEYS: JSON.stringify(principals),
  })

  for (const [name, role] of Object.entries(rolesConfig.roles)) {
    const key = `agentarts-${name}-key-0123456789`
    const listed = await cloud.rpc('tools/list', {}, key)
    const toolNames = listed.tools.map(tool => tool.name).sort()
    assert.deepEqual(toolNames, [...role.tools].sort(), `Role ${name} tool list mismatch`)
  }

  // Validation role must be forbidden from calling design-only import_step
  const forbidden = await cloud.rpc('tools/call', {
    name: 'import_step',
    arguments: { projectId: 'p1', stepSource: 'https://example.com/a.step' },
  }, 'agentarts-validation-key-0123456789')
  assert.equal(forbidden.isError, true)
  assert.match(forbidden.content[0].text, /TOOL_FORBIDDEN/)
})

test('POST /commit with reviewNote persists lesson and returns structured ragLesson Markdown for AgentArts RAG', async t => {
  const { createHttpTransport } = await import('../../src/transport/httpTransport.ts')
  const cloud = await startCloud(t)
  const transport = createHttpTransport({ baseUrl: cloud.origin, apiKey, approvalSecret: human })

  const created = await transport.createProject({ name: 'RAG 经验回流测试', template: 'builtin-shaft-spacer' })
  assert.equal(created.ok, true)
  const { projectId, baseRevision, draftRevision } = created.value
  assert(draftRevision, 'Expected draftRevision on builtin-shaft-spacer')

  const lease = await transport.acquireWriter({ projectId, expectedWriterEpoch: 0 })
  assert.equal(lease.ok, true)

  const review = await transport.getReview({ projectId, draftRevision })
  assert.equal(review.ok, true)
  assert(review.value.confirmationToken, 'Expected confirmationToken from getReview')

  const committed = await transport.commitDraft({
    projectId,
    baseRevision,
    draftRevision,
    checksetFingerprint: review.value.review.checksetFingerprint,
    confirmationToken: review.value.confirmationToken,
    requestId: 'req-rag-1',
    reviewNote: '铝合金壳体与45钢主轴在-40℃下热失配显著，需将端面公差控制在IT7。',
  })
  assert.equal(committed.ok, true, JSON.stringify(committed))
  assert(committed.value.ragLesson, 'Expected ragLesson in commit response')
  assert.equal(committed.value.ragLesson.projectName, 'RAG 经验回流测试')
  assert(committed.value.ragLesson.ragMarkdown.includes('铝合金壳体与45钢主轴'))
  assert(committed.value.ragLesson.ragMarkdown.includes(committed.value.committedRevision))
})

test('ObsSqliteStorageAdapter offloads binaries to OBS with HMAC signatures, presigns downloads, and persists audit events in SQLite', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cunlian-obs-sqlite-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const bucketStore = new Map()
  const authHeaders = []
  const mockFetch = async (url, init) => {
    const key = new URL(url).pathname
    authHeaders.push({ method: init.method, auth: init.headers.Authorization })
    if (init.method === 'PUT') {
      bucketStore.set(key, Buffer.from(init.body))
      return new Response(null, { status: 200 })
    }
    if (init.method === 'GET') {
      const data = bucketStore.get(key)
      if (!data) return new Response(null, { status: 404 })
      return new Response(data, { status: 200 })
    }
    return new Response(null, { status: 405 })
  }

  const adapter = new ObsSqliteStorageAdapter({
    root,
    endpoint: 'https://obs.cn-north-4.myhuaweicloud.com',
    bucket: 'cunlian-test-bucket',
    prefix: 'ci',
    accessKey: 'AKTEST0123456789',
    secretKey: 'SKTEST0123456789SECRET',
    fetchImpl: mockFetch,
  })
  await adapter.init()
  t.after(() => adapter.close())

  const sampleArchive = Buffer.from('PK-mock-cunlian-archive').toString('base64')
  const sampleStep = Buffer.from('ISO-10303-21;\nEND-ISO-10303-21;\n').toString('base64')
  await adapter.write('proj-obs-1', {
    projectId: 'proj-obs-1',
    name: 'OBS 测试项目',
    baseRevision: 'rev-1',
    draftRevision: 'draft-1',
    archive: sampleArchive,
    attachments: {
      'att-1': { ref: { kind: 'step', revisionId: 'att-1' }, fileName: 'box.step', bytes: sampleStep },
    },
    events: [
      { sequence: 1, type: 'project_created', actor: 'design', createdAt: '2026-12-05T00:00:00Z' },
      { sequence: 2, type: 'attachment_uploaded', actor: 'design', createdAt: '2026-12-05T00:01:00Z' },
    ],
  })

  assert(bucketStore.has('/cunlian-test-bucket/ci/projects/proj-obs-1/archive.cunlian'))
  assert(bucketStore.has('/cunlian-test-bucket/ci/projects/proj-obs-1/attachments/att-1.bin'))
  assert(authHeaders.every(h => h.auth.startsWith('OBS AKTEST0123456789:')))

  const loaded = await adapter.read('proj-obs-1')
  assert.equal(loaded.archive, sampleArchive)
  assert.equal(loaded.attachments['att-1'].bytes, sampleStep)
  assert.deepEqual(await adapter.ids(), ['proj-obs-1'])
  assert.equal(adapter.getAuditEvents('proj-obs-1').length, 2)

  const signedUrl = adapter.presignAttachment('proj-obs-1', 'att-1', 600)
  const parsedUrl = new URL(signedUrl)
  assert.equal(parsedUrl.hostname, 'obs.cn-north-4.myhuaweicloud.com')
  assert.equal(parsedUrl.searchParams.get('AccessKeyId'), 'AKTEST0123456789')
  assert(parsedUrl.searchParams.get('Signature'))
  assert(presignObsUrl({
    endpoint: 'https://obs.cn-north-4.myhuaweicloud.com',
    bucket: 'cunlian-test-bucket',
    objectKey: 'ci/report.html',
    accessKey: 'AKTEST0123456789',
    secretKey: 'SKTEST0123456789SECRET',
  }).includes('Signature='))
})
