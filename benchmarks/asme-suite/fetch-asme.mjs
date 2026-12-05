/**
 * ASME 外部 Benchmark 数据集拉取与本地校验脚本。
 *
 * - NIST MBE PMI: 复用 benchmarks/cunlian-bench-v1/fetch-external.mjs（带官方 SHA-256 校验）
 * - CADGenBench / Fusion 360 Gallery / MechVQA: 支持通过命令行参数将已下载的官方子集目录软链或索引到 .cache/benchmarks/asme-suite/
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const cacheDir = join(root, '.cache/benchmarks/asme-suite')
mkdirSync(cacheDir, { recursive: true })

function parseArgs(argv) {
  const opts = { offlineDir: null, cadgenbenchDir: null, fusion360Dir: null, mechvqaDir: null }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    const val = argv[i + 1]
    if (flag === '--offline-dir' && val) { opts.offlineDir = resolve(val); i += 1 }
    else if (flag === '--cadgenbench-dir' && val) { opts.cadgenbenchDir = resolve(val); i += 1 }
    else if (flag === '--fusion360-dir' && val) { opts.fusion360Dir = resolve(val); i += 1 }
    else if (flag === '--mechvqa-dir' && val) { opts.mechvqaDir = resolve(val); i += 1 }
  }
  return opts
}

const opts = parseArgs(process.argv.slice(2))

// 1. 复用 cunlian-bench-v1 的 NIST 官方下载与 SHA-256 校验器
const v1Fetcher = join(root, 'benchmarks/cunlian-bench-v1/fetch-external.mjs')
let nistStatus = 'SKIPPED'
if (existsSync(v1Fetcher)) {
  const res = spawnSync(
    process.execPath,
    [v1Fetcher, ...(opts.offlineDir ? ['--offline-dir', opts.offlineDir] : [])],
    { cwd: root, stdio: 'inherit', timeout: 300_000 },
  )
  nistStatus = res.status === 0 ? 'READY' : `FAILED(${res.status ?? res.signal})`
}

// 2. 写入外部数据索引，供 run.mjs 自动探测
const index = {
  updatedAt: new Date().toISOString(),
  nistCacheDir: join(root, '.cache/benchmarks/nist'),
  nistStatus,
  cadgenbenchDir: opts.cadgenbenchDir,
  fusion360Dir: opts.fusion360Dir,
  mechvqaDir: opts.mechvqaDir,
}
writeFileSync(join(cacheDir, 'external-index.json'), JSON.stringify(index, null, 2) + '\n', 'utf8')
console.log('[bench:asme:fetch] External index written:', join(cacheDir, 'external-index.json'))
