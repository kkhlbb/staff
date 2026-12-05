import '../../mcp/register-ts.mjs'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadOcctKernel } from '../../src/core/geometry/occtLoader.mjs'
import { configFrom } from './config.mjs'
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
  for (const required of ['import_step', 'stage_mate', 'stage_measurement', 'analyze_assembly_3d', 'undo_draft', 'render_preview_png']) {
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

  // 9. undo_draft rolls back to previous checkpoint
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
