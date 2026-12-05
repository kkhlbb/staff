import { lookup as defaultLookup } from 'node:dns/promises'
import net from 'node:net'
import { HttpError } from './contracts.mjs'

const FORBIDDEN_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'ip6-localhost', 'ip6-loopback'])

function isPrivateIpv4(ip) {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b] = parts
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 100 && b >= 64 && b <= 127) return true // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true // Link-local / cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true // RFC1918 172.16.0.0/12
  if (a === 192 && b === 168) return true // RFC1918 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true // Benchmarking
  if (a >= 224) return true // Multicast & reserved
  return false
}

export function isPrivateIp(address) {
  if (typeof address !== 'string' || !address) return true
  const normalized = address.trim().toLowerCase()
  const v4Mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/u.exec(normalized)
  if (v4Mapped) return isPrivateIpv4(v4Mapped[1])
  const family = net.isIP(normalized)
  if (family === 4) return isPrivateIpv4(normalized)
  if (family === 6) {
    if (normalized === '::' || normalized === '::1') return true
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true // ULA fc00::/7
    if (/^fe[89ab]/u.test(normalized)) return true // Link-local fe80::/10
    if (normalized.startsWith('ff')) return true // Multicast
    return false
  }
  return true
}

/**
 * Safely fetches an external HTTPS attachment (STEP / PDF) for remote MCP tools:
 * - Enforces https: scheme only, no credentials/hash, no local/internal hostnames
 * - Resolves DNS and rejects any private/loopback/link-local/metadata IPv4/IPv6
 * - Disables redirects (redirect: 'error') to prevent open-redirect SSRF bypass
 * - Enforces byte limit and timeout
 */
export async function fetchSafeHttpsBytes(rawUrl, options = {}) {
  const maxBytes = options.maxBytes ?? 32 * 1024 * 1024
  const timeoutMs = options.timeoutMs ?? 20_000
  const lookup = options.lookup ?? defaultLookup
  const fetchImpl = options.fetchImpl ?? fetch

  let url
  try {
    url = new URL(rawUrl)
  } catch {
    throw new HttpError(400, 'INVALID_URL', 'Expected a valid HTTPS URL')
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new HttpError(403, 'URL_FORBIDDEN', 'Only credential-free HTTPS URLs are allowed')
  }
  const rawHost = url.hostname.toLowerCase()
  const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost
  if (
    !host ||
    FORBIDDEN_HOSTNAMES.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    throw new HttpError(403, 'SSRF_BLOCKED', 'Private or internal hostnames are forbidden')
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new HttpError(403, 'SSRF_BLOCKED', 'Private IP addresses are forbidden')
  } else {
    let resolved
    try {
      resolved = await lookup(host, { all: true })
    } catch {
      throw new HttpError(422, 'URL_UNREACHABLE', 'Could not resolve remote host')
    }
    if (!Array.isArray(resolved) || resolved.length === 0 || resolved.some(entry => isPrivateIp(entry.address))) {
      throw new HttpError(403, 'SSRF_BLOCKED', 'Remote host resolved to a private or reserved IP')
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('URL_TIMEOUT')), timeoutMs)
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal
  try {
    const response = await fetchImpl(url.href, { method: 'GET', redirect: 'error', signal })
    if (!response.ok) {
      throw new HttpError(422, 'URL_FETCH_FAILED', `Remote server returned HTTP ${response.status}`)
    }
    const contentLength = Number(response.headers.get('content-length') ?? 0)
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new HttpError(413, 'URL_PAYLOAD_TOO_LARGE', `Remote file exceeds ${maxBytes} bytes limit`)
    }
    const chunks = []
    let total = 0
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const buf = Buffer.from(value)
        total += buf.byteLength
        if (total > maxBytes) {
          await reader.cancel().catch(() => {})
          throw new HttpError(413, 'URL_PAYLOAD_TOO_LARGE', `Remote file exceeds ${maxBytes} bytes limit`)
        }
        chunks.push(buf)
      }
    } else {
      const buf = Buffer.from(await response.arrayBuffer())
      if (buf.byteLength > maxBytes) {
        throw new HttpError(413, 'URL_PAYLOAD_TOO_LARGE', `Remote file exceeds ${maxBytes} bytes limit`)
      }
      chunks.push(buf)
      total = buf.byteLength
    }
    if (total === 0) {
      throw new HttpError(422, 'EMPTY_ATTACHMENT', 'Remote file is empty')
    }
    return {
      bytes: Buffer.concat(chunks, total),
      fileName: decodeURIComponent(url.pathname.split('/').pop() || 'remote-file'),
    }
  } catch (error) {
    if (error instanceof HttpError) throw error
    if (controller.signal.aborted) throw new HttpError(504, 'URL_TIMEOUT', 'Timed out fetching remote URL')
    throw new HttpError(422, 'URL_FETCH_FAILED', error instanceof Error ? error.message : 'Failed to fetch remote URL')
  } finally {
    clearTimeout(timer)
  }
}
