import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const OCCT_JS = 'cunlian_occt.mjs'
const OCCT_WASM = 'cunlian_occt.wasm'

function candidateDirs() {
  const dirs = []
  if (process.env.CUNLIAN_OCCT_DIR) {
    dirs.push(path.resolve(process.env.CUNLIAN_OCCT_DIR))
  }
  for (const rel of [
    '../occt-unified/',
    '../../../../occt-unified/',
    '../../../vendor/occt-unified/',
  ]) {
    try {
      dirs.push(fileURLToPath(new URL(rel, import.meta.url)))
    } catch {
      // Ignore if import.meta.url is not a file URL
    }
  }
  dirs.push(path.join(process.cwd(), 'vendor', 'occt-unified'))
  return dirs
}

export function resolveOcctDir() {
  const candidates = candidateDirs()
  for (const dir of candidates) {
    if (existsSync(path.join(dir, OCCT_JS)) && existsSync(path.join(dir, OCCT_WASM))) {
      return dir
    }
  }
  throw new Error(
    `Unable to locate ${OCCT_JS} and ${OCCT_WASM}. Probed directories: ${candidates.join(', ')}`,
  )
}

export async function loadOcctKernel(options = {}) {
  const kernelDir = resolveOcctDir()
  const moduleUrl = pathToFileURL(path.join(kernelDir, OCCT_JS)).href
  const { default: initialize } = await import(/* @vite-ignore */ moduleUrl)
  return initialize({
    ...options,
    wasmBinary: readFileSync(path.join(kernelDir, OCCT_WASM)),
  })
}
