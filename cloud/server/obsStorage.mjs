import { createHmac } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { HttpError } from './contracts.mjs'
import { VolumeStorageAdapter } from './storage.mjs'

/**
 * Huawei Cloud OBS (Object Storage Service) V1 HMAC-SHA1 Request Signer.
 * Compatible with Huawei Cloud OBS endpoints (e.g. https://obs.cn-north-4.myhuaweicloud.com).
 */
export function signObsRequest({ method, bucket, objectKey, contentType = '', date, accessKey, secretKey }) {
  const canonicalResource = `/${bucket}/${objectKey.replace(/^\/+/, '')}`
  const stringToSign = `${method.toUpperCase()}\n\n${contentType}\n${date}\n${canonicalResource}`
  const signature = createHmac('sha1', secretKey).update(stringToSign).digest('base64')
  return `OBS ${accessKey}:${signature}`
}

/**
 * Generate a time-limited presigned GET download URL for a Huawei Cloud OBS object.
 */
export function presignObsUrl({ endpoint, bucket, objectKey, accessKey, secretKey, expiresInSeconds = 300, nowSec }) {
  const base = endpoint.replace(/\/+$/, '')
  const cleanKey = objectKey.replace(/^\/+/, '')
  const expires = Math.floor((nowSec ?? Date.now() / 1000) + expiresInSeconds)
  const canonicalResource = `/${bucket}/${cleanKey}`
  const stringToSign = `GET\n\n\n${expires}\n${canonicalResource}`
  const signature = createHmac('sha1', secretKey).update(stringToSign).digest('base64')
  const url = new URL(`${base}/${bucket}/${cleanKey}`)
  url.searchParams.set('AccessKeyId', accessKey)
  url.searchParams.set('Expires', String(expires))
  url.searchParams.set('Signature', signature)
  return url.href
}

/**
 * Production-ready hybrid storage adapter:
 * - Metadata & audit events persisted in SQLite (WAL mode)
 * - Binary archives, attachments, and exports offloaded to Huawei Cloud OBS
 */
export class ObsSqliteStorageAdapter {
  #pending = new Map()
  #db = null

  constructor(options) {
    this.root = resolve(options.root)
    this.dbPath = options.dbPath ? resolve(options.dbPath) : join(this.root, 'cunlian.sqlite')
    this.obs = {
      endpoint: options.endpoint.replace(/\/+$/, ''),
      bucket: options.bucket,
      prefix: (options.prefix ?? 'cunlian').replace(/^\/+|\/+$/g, ''),
      accessKey: options.accessKey,
      secretKey: options.secretKey,
    }
    this.fetchImpl = options.fetchImpl ?? fetch
  }

  async init() {
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    this.#db = new DatabaseSync(this.dbPath)
    this.#db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS projects (
        project_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        base_revision TEXT,
        draft_revision TEXT,
        state_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS audit_events (
        project_id TEXT NOT NULL,
        sequence INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        actor TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (project_id, sequence)
      );
    `)
  }

  close() {
    if (this.#db) {
      this.#db.close()
      this.#db = null
    }
  }

  #assertId(id) {
    if (!/^[a-z0-9-]{1,120}$/i.test(id)) throw new HttpError(404, 'PROJECT_NOT_FOUND')
  }

  #objectKey(projectId, relPath) {
    return `${this.obs.prefix}/projects/${projectId}/${relPath}`
  }

  async #obsPut(objectKey, buffer, contentType = 'application/octet-stream', signal) {
    const date = new Date().toUTCString()
    const auth = signObsRequest({
      method: 'PUT',
      bucket: this.obs.bucket,
      objectKey,
      contentType,
      date,
      accessKey: this.obs.accessKey,
      secretKey: this.obs.secretKey,
    })
    const res = await this.fetchImpl(`${this.obs.endpoint}/${this.obs.bucket}/${objectKey}`, {
      method: 'PUT',
      headers: { Date: date, 'Content-Type': contentType, Authorization: auth },
      body: buffer,
      signal,
    })
    if (!res.ok) {
      throw new HttpError(502, 'OBS_PUT_FAILED', `OBS PUT ${objectKey} failed with HTTP ${res.status}`)
    }
  }

  async #obsGet(objectKey, signal) {
    const date = new Date().toUTCString()
    const auth = signObsRequest({
      method: 'GET',
      bucket: this.obs.bucket,
      objectKey,
      contentType: '',
      date,
      accessKey: this.obs.accessKey,
      secretKey: this.obs.secretKey,
    })
    const res = await this.fetchImpl(`${this.obs.endpoint}/${this.obs.bucket}/${objectKey}`, {
      method: 'GET',
      headers: { Date: date, Authorization: auth },
      signal,
    })
    if (!res.ok) {
      throw new HttpError(502, 'OBS_GET_FAILED', `OBS GET ${objectKey} failed with HTTP ${res.status}`)
    }
    return Buffer.from(await res.arrayBuffer())
  }

  presignAttachment(projectId, attachmentId, expiresInSeconds = 300) {
    this.#assertId(projectId)
    return presignObsUrl({
      endpoint: this.obs.endpoint,
      bucket: this.obs.bucket,
      objectKey: this.#objectKey(projectId, `attachments/${attachmentId}.bin`),
      accessKey: this.obs.accessKey,
      secretKey: this.obs.secretKey,
      expiresInSeconds,
    })
  }

  async ids() {
    const rows = this.#db.prepare('SELECT project_id FROM projects ORDER BY updated_at DESC').all()
    return rows.map((row) => row.project_id)
  }

  async read(id) {
    this.#assertId(id)
    const row = this.#db.prepare('SELECT state_json FROM projects WHERE project_id = ?').get(id)
    if (!row) throw new HttpError(404, 'PROJECT_NOT_FOUND')
    const state = JSON.parse(row.state_json)

    // Hydrate archive & attachments from OBS
    if (state._obsArchiveKey) {
      const buf = await this.#obsGet(state._obsArchiveKey)
      state.archive = buf.toString('base64')
      delete state._obsArchiveKey
    }
    if (state.attachments) {
      for (const [attId, entry] of Object.entries(state.attachments)) {
        if (entry?._obsKey) {
          const buf = await this.#obsGet(entry._obsKey)
          state.attachments[attId] = { ...entry, bytes: buf.toString('base64') }
          delete state.attachments[attId]._obsKey
        }
      }
    }
    return state
  }

  async write(id, state, signal) {
    this.#assertId(id)
    const persisted = structuredClone(state)

    if (typeof persisted.archive === 'string' && persisted.archive.length > 0) {
      const archiveKey = this.#objectKey(id, 'archive.cunlian')
      await this.#obsPut(archiveKey, Buffer.from(persisted.archive, 'base64'), 'application/octet-stream', signal)
      persisted._obsArchiveKey = archiveKey
      persisted.archive = ''
    }

    if (persisted.attachments) {
      for (const [attId, entry] of Object.entries(persisted.attachments)) {
        if (typeof entry?.bytes === 'string' && entry.bytes.length > 0) {
          const attKey = this.#objectKey(id, `attachments/${attId}.bin`)
          await this.#obsPut(attKey, Buffer.from(entry.bytes, 'base64'), 'application/octet-stream', signal)
          persisted.attachments[attId] = { ...entry, _obsKey: attKey, bytes: '' }
        }
      }
    }

    signal?.throwIfAborted()
    const now = new Date().toISOString()
    this.#db
      .prepare(
        `INSERT INTO projects (project_id, name, base_revision, draft_revision, state_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id) DO UPDATE SET
           name = excluded.name,
           base_revision = excluded.base_revision,
           draft_revision = excluded.draft_revision,
           state_json = excluded.state_json,
           updated_at = excluded.updated_at`,
      )
      .run(
        id,
        String(state.name ?? id),
        state.baseRevision ?? null,
        state.draftRevision ?? null,
        JSON.stringify(persisted),
        now,
      )

    if (Array.isArray(state.events) && state.events.length > 0) {
      const insertEvent = this.#db.prepare(
        `INSERT OR IGNORE INTO audit_events (project_id, sequence, event_type, actor, created_at, payload_json)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      for (const ev of state.events) {
        insertEvent.run(
          id,
          Number(ev.sequence ?? 0),
          String(ev.type ?? 'unknown'),
          String(ev.actor ?? 'system'),
          String(ev.createdAt ?? now),
          JSON.stringify(ev),
        )
      }
    }
  }

  getAuditEvents(id) {
    this.#assertId(id)
    return this.#db
      .prepare('SELECT sequence, event_type, actor, created_at, payload_json FROM audit_events WHERE project_id = ? ORDER BY sequence ASC')
      .all(id)
  }

  async transact(id, signal, apply) {
    const previous = this.#pending.get(id) ?? Promise.resolve()
    const current = previous.then(async () => {
      signal?.throwIfAborted()
      const state = await this.read(id)
      const value = await apply(state)
      await this.write(id, state, signal)
      return value
    })
    const tail = current.catch(() => {})
    this.#pending.set(id, tail)
    try {
      return await current
    } finally {
      if (this.#pending.get(id) === tail) this.#pending.delete(id)
    }
  }
}

export function createStorageAdapter(config) {
  if (config.obs) {
    return new ObsSqliteStorageAdapter({
      root: config.root,
      endpoint: config.obs.endpoint,
      bucket: config.obs.bucket,
      prefix: config.obs.prefix,
      accessKey: config.obs.accessKey,
      secretKey: config.obs.secretKey,
      fetchImpl: config.obsFetchImpl,
    })
  }
  return new VolumeStorageAdapter(config.root)
}
