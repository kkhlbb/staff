#!/usr/bin/env node
/**
 * 寸链桌面端全自动 4 层 UI/功能深度审计脚本（真实 Electron 打包产物，零 Mock）。
 *
 * Layer 1: 全局零容错门禁（pageerror / console.error / React warning / Electron stderr / INVALID_REQUEST / BACKEND_UNAVAILABLE）
 * Layer 2: 多分辨率（1280×720, 1440×900）× 双主题（dark, light）几何与样式不变量
 * Layer 3: 完整动作 -> 后置条件 & 状态重置矩阵（Project A -> 脏状态 -> 新建重置 -> Project B -> 导入 STEP -> 另存为 -> 切换引擎/中断对话 -> 撤销/正式提交 -> 导出 STEP/DXF/ZIP）
 * Layer 4: 30 秒智能随机遍历（20–30 次随机交互 + Escape + 快速切 Tab/主题/弹窗，步步校验）
 *
 * 用法：
 *   npm run verify:app
 *   node desktop/tests/e2e/verify-app.mjs [appExecutablePath]
 *
 * 报告输出：out/ui-audit-report/{report.json, REPORT.md, screenshots/*.png}
 */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'

const ROOT = process.cwd()
const REPORT_DIR = path.join(ROOT, 'out', 'ui-audit-report')
const SCREENSHOT_DIR = path.join(REPORT_DIR, 'screenshots')

const DEFAULT_APP_EXECUTABLE =
  process.platform === 'win32'
    ? path.join(ROOT, 'out', '寸链-win32-x64', '寸链.exe')
    : path.join(ROOT, 'out', '寸链-darwin-arm64', '寸链.app', 'Contents', 'MacOS', '寸链')

const APP_EXECUTABLE = path.resolve(process.argv[2] ?? DEFAULT_APP_EXECUTABLE)
const FIXTURE_PROJECT_A = path.join(ROOT, 'src', 'project-file', '__fixtures__', 'v070-schema11-physics.cunlian')
const FIXTURE_PROJECT_B = path.join(ROOT, 'docs', 'evidence', 'v40-stage4', 'fixtures', 'a40-1204.cunlian')
const FIXTURE_FALLBACK_A = path.join(ROOT, 'docs', 'evidence', 'ingest-readings', 'committed.cunlian')

const CATEGORY = {
  STATE_RESIDUE: '状态残留',
  FAKE_NOOP: '空壳假操作',
  LAYOUT_CLIP: '布局裁切',
  CONSOLE_ERROR: '控制台报错',
}

const VIEWPORTS = [
  { width: 1280, height: 720, label: '1280x720' },
  { width: 1440, height: 900, label: '1440x900' },
]
const THEMES = ['dark', 'light']

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function sanitizeSlug(raw) {
  return String(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'step'
}

function createPrng(seed = 20261201) {
  let state = seed >>> 0
  return () => {
    state = (1664525 * state + 1013904223) >>> 0
    return state / 0x100000000
  }
}

/**
 * 使用仓库真实 OCCT 内核生成多零件复合 STEP 临时文件（零 Mock）。
 */
async function generateMultiPartStepFile(outputPath) {
  const kernelDir = new URL('../../../vendor/occt-unified/', import.meta.url)
  const { default: initialize } = await import(/* @vite-ignore */ new URL('cunlian_occt.mjs', kernelDir).href)
  const oc = await initialize({
    print: () => {},
    printErr: () => {},
    wasmBinary: readFileSync(new URL('cunlian_occt.wasm', kernelDir)),
  })

  const makeBox = (x, y, z, dx, dy, dz) => {
    const origin = new oc.gp_Pnt(x, y, z)
    const maker = new oc.BRepPrimAPI_MakeBox(origin, dx, dy, dz)
    const solid = maker.Solid()
    maker.delete()
    origin.delete()
    return solid
  }

  const makeCylinder = (x, y, z, radius, height) => {
    const pnt = new oc.gp_Pnt(x, y, z)
    const dir = new oc.gp_Dir(0, 0, 1)
    const ax2 = new oc.gp_Ax2(pnt, dir)
    const maker = new oc.BRepPrimAPI_MakeCylinder(ax2, radius, height)
    const shape = maker.Shape()
    maker.delete()
    ax2.delete()
    dir.delete()
    pnt.delete()
    return shape
  }

  const part1 = makeBox(0, 0, 0, 40, 24, 6)
  const part2 = makeBox(5, 4, 6, 30, 16, 5)
  const part3 = makeCylinder(20, 12, 11, 5, 10)

  const builder = new oc.TopoDS_Builder()
  const compound = new oc.TopoDS_Compound()
  builder.MakeCompound(compound)
  builder.Add(compound, part1)
  builder.Add(compound, part2)
  builder.Add(compound, part3)

  const writer = new oc.STEPControl_Writer()
  const progress = new oc.Message_ProgressRange()
  const done = oc.IFSelect_ReturnStatus.IFSelect_RetDone
  const asIs = oc.STEPControl_StepModelType.STEPControl_AsIs

  const transferStatus = writer.Transfer(compound, asIs, true, progress)
  if (transferStatus !== done) {
    throw new Error(`OCCT STEPControl_Writer.Transfer failed: ${String(transferStatus)}`)
  }
  const writeStatus = writer.Write('/audit-multi-part.step')
  if (writeStatus !== done) {
    throw new Error(`OCCT STEPControl_Writer.Write failed: ${String(writeStatus)}`)
  }
  const bytes = oc.FS.readFile('/audit-multi-part.step')
  oc.FS.unlink('/audit-multi-part.step')

  progress.delete()
  writer.delete()
  compound.delete()
  builder.delete()
  part3.delete()
  part2.delete()
  part1.delete()

  writeFileSync(outputPath, bytes)
  const header = Buffer.from(bytes.slice(0, 64)).toString('utf8')
  if (!header.includes('ISO-10303-21')) {
    throw new Error(`Generated STEP file missing ISO-10303-21 header: ${header}`)
  }
  return { path: outputPath, byteLength: bytes.byteLength }
}

/**
 * 轻量级 WebSocket JSON-RPC 客户端，兼容 CDP 与 Node Inspector。
 */
class ProtocolClient {
  constructor(url, label) {
    this.url = url
    this.label = label
    this.socket = null
    this.nextId = 1
    this.pending = new Map()
    this.eventListeners = new Map()
  }

  async connect() {
    this.socket = new WebSocket(this.url)
    this.socket.addEventListener('message', (event) => {
      let msg
      try {
        msg = JSON.parse(String(event.data))
      } catch {
        return
      }
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id)
        clearTimeout(entry.timer)
        this.pending.delete(msg.id)
        if (msg.error) {
          entry.reject(new Error(`${this.label} ${entry.method} error: ${JSON.stringify(msg.error)}`))
        } else {
          entry.resolve(msg.result)
        }
        return
      }
      if (msg.method) {
        const listeners = this.eventListeners.get(msg.method)
        if (listeners) {
          for (const fn of listeners) {
            try {
              fn(msg.params ?? {})
            } catch {
              // ignore listener exceptions
            }
          }
        }
      }
    })
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.label} connect timeout`)), 15000)
      this.socket.addEventListener(
        'open',
        () => {
          clearTimeout(timer)
          resolve()
        },
        { once: true },
      )
      this.socket.addEventListener(
        'error',
        (err) => {
          clearTimeout(timer)
          reject(err)
        },
        { once: true },
      )
    })
  }

  on(method, fn) {
    if (!this.eventListeners.has(method)) {
      this.eventListeners.set(method, new Set())
    }
    this.eventListeners.get(method).add(fn)
  }

  send(method, params = {}, timeoutMs = 20000) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`${this.label} socket is not open`))
    }
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${this.label} timeout (${timeoutMs}ms): ${method}`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer, method })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate(expression, timeoutMs = 20000) {
    const res = await this.send(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
      },
      timeoutMs,
    )
    if (res?.exceptionDetails) {
      const desc =
        res.exceptionDetails.exception?.description ??
        res.exceptionDetails.text ??
        JSON.stringify(res.exceptionDetails)
      throw new Error(`${this.label} evaluate exception: ${desc}`)
    }
    return res?.result?.value
  }

  close() {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer)
    }
    this.pending.clear()
    try {
      this.socket?.close()
    } catch {
      // ignore
    }
  }
}

/**
 * 审计上下文：统一管理缺陷收集、步骤追踪、截图与报告生成。
 */
class AuditRunner {
  constructor() {
    this.startedAt = new Date().toISOString()
    this.currentStep = 'init'
    this.defects = []
    this.checks = []
    this.layer1Events = []
    this.crawlerLog = []
    this.screenshots = []
    this.screenshotSeq = 0
    this.cdp = null
    this.inspector = null
    this.seenLayer1Keys = new Set()
    this.fatalBlockReason = null
  }

  setStep(name) {
    this.currentStep = name
    console.log(`\n[STEP] ${name}`)
  }

  async captureScreenshot(tag) {
    if (!this.cdp) return null
    try {
      this.screenshotSeq += 1
      const fileName = `${String(this.screenshotSeq).padStart(3, '0')}-${sanitizeSlug(tag)}.png`
      const absPath = path.join(SCREENSHOT_DIR, fileName)
      const shot = await this.cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }, 10000)
      if (shot?.data) {
        writeFileSync(absPath, Buffer.from(shot.data, 'base64'))
        this.screenshots.push(absPath)
        return absPath
      }
    } catch {
      // ignore screenshot failure during teardown
    }
    return null
  }

  async recordDefect({ category, layer, title, detail, step = this.currentStep, screenshotTag = null, meta = {} }) {
    const screenshot = await this.captureScreenshot(screenshotTag ?? `${category}-${step}`)
    const entry = {
      id: `DEF-${String(this.defects.length + 1).padStart(3, '0')}`,
      timestamp: new Date().toISOString(),
      category,
      layer,
      step,
      title,
      detail: String(detail ?? '').slice(0, 1200),
      screenshot,
      meta,
    }
    this.defects.push(entry)
    console.log(`  [DEFECT][${category}][${layer}] ${title} :: ${entry.detail.slice(0, 180)}`)
    return entry
  }

  recordCheck(layer, name, passed, detail = '') {
    const item = {
      timestamp: new Date().toISOString(),
      layer,
      step: this.currentStep,
      name,
      passed: Boolean(passed),
      detail: String(detail ?? '').slice(0, 600),
    }
    this.checks.push(item)
    console.log(`  [${passed ? 'PASS' : 'FAIL'}][${layer}] ${name}${detail ? ` (${detail.slice(0, 160)})` : ''}`)
    return item
  }

  async recordLayer1Error(source, message) {
    const text = String(message ?? '').trim()
    if (!text) return
    const dedupeKey = `${this.currentStep}|${source}|${text.slice(0, 160)}`
    if (this.seenLayer1Keys.has(dedupeKey)) return
    this.seenLayer1Keys.add(dedupeKey)

    const screenshot = await this.captureScreenshot(`L1-${source}-${this.currentStep}`)
    const ev = {
      timestamp: new Date().toISOString(),
      step: this.currentStep,
      source,
      message: text.slice(0, 1200),
      screenshot,
    }
    this.layer1Events.push(ev)
    this.defects.push({
      id: `DEF-${String(this.defects.length + 1).padStart(3, '0')}`,
      timestamp: ev.timestamp,
      category: CATEGORY.CONSOLE_ERROR,
      layer: 'Layer 1',
      step: this.currentStep,
      title: `运行时错误 (${source})`,
      detail: ev.message,
      screenshot,
      meta: { source },
    })
    console.log(`  [L1-ERROR][${source}] ${ev.message.slice(0, 200)}`)
  }

  buildSummary() {
    const byCategory = {
      [CATEGORY.STATE_RESIDUE]: [],
      [CATEGORY.FAKE_NOOP]: [],
      [CATEGORY.LAYOUT_CLIP]: [],
      [CATEGORY.CONSOLE_ERROR]: [],
    }
    for (const d of this.defects) {
      if (!byCategory[d.category]) byCategory[d.category] = []
      byCategory[d.category].push(d)
    }
    const passedChecks = this.checks.filter((c) => c.passed).length
    const failedChecks = this.checks.filter((c) => !c.passed).length
    return {
      startedAt: this.startedAt,
      finishedAt: new Date().toISOString(),
      appExecutable: APP_EXECUTABLE,
      blocked: Boolean(this.fatalBlockReason),
      blockReason: this.fatalBlockReason,
      verdict: this.fatalBlockReason ? 'BLOCKED' : this.defects.length === 0 && failedChecks === 0 ? 'PASS' : 'FAIL',
      counts: {
        totalChecks: this.checks.length,
        passedChecks,
        failedChecks,
        totalDefects: this.defects.length,
        byCategory: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, v.length])),
        layer1Events: this.layer1Events.length,
        crawlerInteractions: this.crawlerLog.length,
      },
      defectsByCategory: byCategory,
      defects: this.defects,
      checks: this.checks,
      layer1Events: this.layer1Events,
      crawlerLog: this.crawlerLog,
      screenshots: this.screenshots,
    }
  }

  writeReports() {
    mkdirSync(SCREENSHOT_DIR, { recursive: true })
    const summary = this.buildSummary()
    const jsonPath = path.join(REPORT_DIR, 'report.json')
    const mdPath = path.join(REPORT_DIR, 'REPORT.md')
    writeFileSync(jsonPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8')

    const lines = [
      '# 寸链桌面端 E2E 深度审计报告',
      '',
      `- **结果**: \`${summary.verdict}\``,
      `- **开始时间**: ${summary.startedAt}`,
      `- **结束时间**: ${summary.finishedAt}`,
      `- **被测应用**: \`${summary.appExecutable}\``,
      `- **检查项统计**: 通过 ${summary.counts.passedChecks} / 总计 ${summary.counts.totalChecks}（失败 ${summary.counts.failedChecks}）`,
      `- **缺陷总数**: ${summary.counts.totalDefects}`,
      `- **Layer 4 随机交互次数**: ${summary.counts.crawlerInteractions}`,
      '',
    ]

    if (summary.blocked) {
      lines.push('> [!WARNING]', `> 执行被阻塞：${summary.blockReason}`, '')
    }

    lines.push(
      '## 缺陷分类汇总',
      '',
      '| 分类 | 数量 |',
      '| --- | ---: |',
      `| ${CATEGORY.STATE_RESIDUE} | ${summary.counts.byCategory[CATEGORY.STATE_RESIDUE] ?? 0} |`,
      `| ${CATEGORY.FAKE_NOOP} | ${summary.counts.byCategory[CATEGORY.FAKE_NOOP] ?? 0} |`,
      `| ${CATEGORY.LAYOUT_CLIP} | ${summary.counts.byCategory[CATEGORY.LAYOUT_CLIP] ?? 0} |`,
      `| ${CATEGORY.CONSOLE_ERROR} | ${summary.counts.byCategory[CATEGORY.CONSOLE_ERROR] ?? 0} |`,
      '',
    )

    for (const cat of [
      CATEGORY.STATE_RESIDUE,
      CATEGORY.FAKE_NOOP,
      CATEGORY.LAYOUT_CLIP,
      CATEGORY.CONSOLE_ERROR,
    ]) {
      const items = summary.defectsByCategory[cat] ?? []
      lines.push(`## ${cat}（${items.length}）`, '')
      if (items.length === 0) {
        lines.push('_未发现此类缺陷。_', '')
        continue
      }
      for (const item of items) {
        lines.push(`### ${item.id} · ${item.title}`)
        lines.push(`- **层级**: ${item.layer}`)
        lines.push(`- **步骤**: \`${item.step}\``)
        lines.push(`- **时间**: ${item.timestamp}`)
        lines.push(`- **详情**: ${item.detail}`)
        if (item.screenshot) {
          lines.push(`- **截图**: \`${item.screenshot}\``)
        }
        lines.push('')
      }
    }

    lines.push('## 检查项明细', '', '| 状态 | 层级 | 步骤 | 检查项 | 说明 |', '| --- | --- | --- | --- | --- |')
    for (const c of summary.checks) {
      const status = c.passed ? 'PASS' : 'FAIL'
      const cleanDetail = c.detail.replace(/\|/g, '\\|').replace(/\n/g, ' ')
      lines.push(`| ${status} | ${c.layer} | ${c.step} | ${c.name} | ${cleanDetail} |`)
    }
    lines.push('')

    writeFileSync(mdPath, `${lines.join('\n')}\n`, 'utf8')
    return { summary, jsonPath, mdPath }
  }
}

/**
 * 过滤 Electron/Chromium 正常启动噪声，只把真正异常的 main-process stderr 视为 Layer 1 错误。
 */
function isRealMainStderrError(line) {
  const trimmed = line.trim()
  if (!trimmed) return false
  const benignPatterns = [
    /^Debugger listening on ws:\/\//i,
    /^For help, see: https:\/\/nodejs\.org/i,
    /^Debugger attached\.?$/i,
    /^Waiting for the debugger to disconnect/i,
    /^DevTools listening on ws:\/\//i,
    /Passthrough is not supported, GL is/i,
    /CoreText note:/i,
    /IMKClient Stall/i,
    /NSWindow does not support/i,
    /Secure coding is not enabled/i,
    /ApplePersistenceIgnoreState/i,
    /sysctlbyname/i,
    /Warning: Cannot access the `require` function/i,
  ]
  if (benignPatterns.some((re) => re.test(trimmed))) return false
  return /(Error:|UnhandledPromiseRejection|FATAL|EXCEPTION|INVALID_REQUEST|BACKEND_UNAVAILABLE|TypeError|ReferenceError|RangeError|Uncaught|EACCES|ENOENT|segfault|crash)/i.test(
    trimmed,
  )
}

/**
 * 通过主进程 Node Inspector 安装“仅限原生 OS 文件/确认弹窗”的响应队列，
 * 零 Mock 任何 Preload、IPC 通道、业务 Service 或文件系统。
 */
async function installOsDialogResponder(inspector) {
  await inspector.evaluate(`(() => {
    const electron = process.mainModule.require('electron');
    const { dialog } = electron;
    if (globalThis.__auditDialogInstalled) return true;
    globalThis.__auditDialogInstalled = true;
    globalThis.__auditDialogQueue = { open: [], save: [], message: [] };
    globalThis.__auditDialogLog = [];
    const origOpen = dialog.showOpenDialog.bind(dialog);
    const origSave = dialog.showSaveDialog.bind(dialog);
    const origMsg = dialog.showMessageBox.bind(dialog);

    function extractOptions(args) {
      return args.length >= 2 ? args[1] : args[0];
    }

    dialog.showOpenDialog = async (...args) => {
      const options = extractOptions(args) || {};
      const next = globalThis.__auditDialogQueue.open.shift();
      globalThis.__auditDialogLog.push({ kind: 'open', title: options.title || '', queued: Boolean(next), at: Date.now() });
      if (next !== undefined) {
        return next;
      }
      return { canceled: true, filePaths: [] };
    };

    dialog.showSaveDialog = async (...args) => {
      const options = extractOptions(args) || {};
      const next = globalThis.__auditDialogQueue.save.shift();
      globalThis.__auditDialogLog.push({ kind: 'save', title: options.title || '', queued: Boolean(next), at: Date.now() });
      if (next !== undefined) {
        return next;
      }
      return { canceled: true, filePath: undefined };
    };

    dialog.showMessageBox = async (...args) => {
      const options = extractOptions(args) || {};
      const next = globalThis.__auditDialogQueue.message.shift();
      globalThis.__auditDialogLog.push({ kind: 'message', title: options.title || options.message || '', buttons: options.buttons || [], queued: Boolean(next), at: Date.now() });
      if (next !== undefined) {
        if (typeof next === 'function') return next(options);
        if (typeof next === 'string' && Array.isArray(options.buttons)) {
          const idx = options.buttons.findIndex((b) => String(b).includes(next));
          return { response: idx >= 0 ? idx : 0, checkboxChecked: false };
        }
        return next;
      }
      // 默认安全处理：若是未保存提示，选“不保存”；若是授权/确认，选正向按钮（非取消）
      const buttons = Array.isArray(options.buttons) ? options.buttons : [];
      const discardIdx = buttons.findIndex((b) => String(b).includes('不保存'));
      if (discardIdx >= 0) return { response: discardIdx, checkboxChecked: false };
      const allowIdx = buttons.findIndex((b) => /允许|确认|保存正式版本|替换|接管/.test(String(b)));
      if (allowIdx >= 0) return { response: allowIdx, checkboxChecked: false };
      return { response: options.defaultId ?? 0, checkboxChecked: false };
    };

    globalThis.__auditOrigDialogs = { origOpen, origSave, origMsg };
    return true;
  })()`)
}

async function clearDialogQueues(inspector) {
  await inspector.evaluate(
    `(() => { globalThis.__auditDialogQueue.open = []; globalThis.__auditDialogQueue.save = []; globalThis.__auditDialogQueue.message = []; return true; })()`,
  )
}

async function queueOpenDialog(inspector, filePaths) {
  await inspector.evaluate(
    `(() => { globalThis.__auditDialogQueue.open = [{ canceled: false, filePaths: ${JSON.stringify(filePaths)} }]; return true; })()`,
  )
}

async function queueSaveDialog(inspector, filePath) {
  await inspector.evaluate(
    `(() => { globalThis.__auditDialogQueue.save = [{ canceled: false, filePath: ${JSON.stringify(filePath)} }]; return true; })()`,
  )
}

async function queueMessageBox(inspector, buttonSubstringOrIndex) {
  const payload =
    typeof buttonSubstringOrIndex === 'number'
      ? `{ response: ${buttonSubstringOrIndex}, checkboxChecked: false }`
      : JSON.stringify(buttonSubstringOrIndex)
  await inspector.evaluate(
    `(() => { globalThis.__auditDialogQueue.message = [${payload}]; return true; })()`,
  )
}

async function findPageTarget(profileDir, childExitRef) {
  let port = 0
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (childExitRef.current !== null) return null
    try {
      if (port === 0) {
        const raw = readFileSync(path.join(profileDir, 'DevToolsActivePort'), 'utf8')
        port = Number(raw.split('\n')[0].trim())
      }
      if (port > 0) {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`)
        const targets = await res.json()
        const page = targets.find((t) => t.type === 'page')
        if (page) return { page, port }
      }
    } catch {
      // wait for port
    }
    await sleep(250)
  }
  return null
}

/**
 * Layer 2: 在当前视口与主题下评估几何与样式不变量。
 */
async function evaluateLayoutAndStyleInvariants(cdp) {
  return cdp.evaluate(`(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const scrollW = document.documentElement.scrollWidth;
    const horizontalOverflow = scrollW > vw + 1;
    const theme =
      document.documentElement.getAttribute('data-theme') ||
      document.querySelector('[data-theme]')?.getAttribute('data-theme') ||
      'unknown';

    function isVisible(el) {
      if (!el || !el.isConnected) return false;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    }

    function describeEl(el) {
      const tid = el.getAttribute('data-testid');
      const aria = el.getAttribute('aria-label');
      const text = (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
      return [
        el.tagName.toLowerCase(),
        tid ? '[data-testid="' + tid + '"]' : '',
        aria ? '[aria-label="' + aria + '"]' : '',
        text ? '"' + text + '"' : '',
      ].filter(Boolean).join(' ');
    }

    function isScrolledOutOfClipParent(el) {
      let parent = el.parentElement;
      const r = el.getBoundingClientRect();
      while (parent && parent !== document.body) {
        const s = getComputedStyle(parent);
        if (/(auto|scroll)/.test(s.overflowY) || /(auto|scroll)/.test(s.overflowX)) {
          const pr = parent.getBoundingClientRect();
          if (r.bottom <= pr.top + 1 || r.top >= pr.bottom - 1 || r.right <= pr.left + 1 || r.left >= pr.right - 1) {
            return true;
          }
        }
        parent = parent.parentElement;
      }
      return false;
    }

    const activeModal = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].find(isVisible) || null;
    const clipped = [];
    const textOverflows = [];
    const occluded = [];
    const whiteBoxLeaks = [];

    const interactiveSelector = 'button, [role="tab"], [role="menuitem"], [role="dialog"], .pa-popover, .pa-proj-menu, .pa-export-modal';
    const elements = [...document.querySelectorAll(interactiveSelector)].filter(isVisible);

    for (const el of elements) {
      if (isScrolledOutOfClipParent(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) {
        clipped.push({
          el: describeEl(el),
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) },
          viewport: { vw, vh },
        });
      }

      if (el.matches('button, [role="tab"], [role="menuitem"]')) {
        const cs = getComputedStyle(el);
        if (
          (cs.overflowX === 'hidden' || cs.overflow === 'hidden') &&
          cs.textOverflow !== 'ellipsis' &&
          el.scrollWidth > el.clientWidth + 4 &&
          el.clientWidth > 0
        ) {
          textOverflows.push({
            el: describeEl(el),
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
          });
        }

        // 若存在打开的 modal，仅检测该 modal 内部的按钮是否被遮挡
        if (!el.disabled && (!activeModal || activeModal.contains(el))) {
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          if (cx >= 1 && cy >= 1 && cx <= vw - 1 && cy <= vh - 1) {
            const stack = document.elementsFromPoint(cx, cy);
            const top = stack[0];
            if (top && top !== el && !el.contains(top) && !top.contains(el)) {
              occluded.push({
                el: describeEl(el),
                occludedBy: describeEl(top),
                point: { cx: Math.round(cx), cy: Math.round(cy) },
              });
            }
          }
        }
      }
    }

    if (theme === 'dark') {
      const surfaceSelector = 'button, input, textarea, select, .pa-card, .pa-popover, .pa-proj-menu, .pa-export-modal';
      for (const el of [...document.querySelectorAll(surfaceSelector)].filter(isVisible)) {
        const tid = el.getAttribute('data-testid') || '';
        if (tid.startsWith('part-swatch-')) continue;
        const bg = getComputedStyle(el).backgroundColor;
        if (bg === 'rgb(255, 255, 255)' || bg === 'rgba(255, 255, 255, 1)') {
          whiteBoxLeaks.push({
            el: describeEl(el),
            backgroundColor: bg,
          });
        }
      }
    }

    return {
      viewport: { vw, vh },
      theme,
      scrollW,
      horizontalOverflow,
      clipped: clipped.slice(0, 12),
      textOverflows: textOverflows.slice(0, 12),
      occluded: occluded.slice(0, 12),
      whiteBoxLeaks: whiteBoxLeaks.slice(0, 12),
    };
  })()`)
}

async function setTheme(cdp, desiredTheme) {
  const current = await cdp.evaluate(
    `document.documentElement.getAttribute('data-theme') || document.querySelector('[data-theme]')?.getAttribute('data-theme') || 'light'`,
  )
  if (current === desiredTheme) return true
  const clicked = await cdp.evaluate(`(() => {
    const btn = document.querySelector('[data-testid="theme-toggle-btn"]');
    if (!btn) return false;
    btn.click();
    return true;
  })()`)
  if (clicked) await sleep(200)
  const after = await cdp.evaluate(
    `document.documentElement.getAttribute('data-theme') || document.querySelector('[data-theme]')?.getAttribute('data-theme') || 'light'`,
  )
  return after === desiredTheme
}

async function runLayer2Audit(runner, cdp, label, { fullMatrix = false } = {}) {
  const combos = fullMatrix
    ? VIEWPORTS.flatMap((vp) => THEMES.map((theme) => ({ vp, theme })))
    : [{ vp: null, theme: null }]

  let allClean = true
  for (const combo of combos) {
    if (combo.vp) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: combo.vp.width,
        height: combo.vp.height,
        deviceScaleFactor: 1,
        mobile: false,
      })
      await sleep(250)
    }
    if (combo.theme) {
      await setTheme(cdp, combo.theme)
      await sleep(200)
    }

    const res = await evaluateLayoutAndStyleInvariants(cdp)
    const tag = `${label}-${res.viewport.vw}x${res.viewport.vh}-${res.theme}`

    if (res.horizontalOverflow) {
      allClean = false
      await runner.recordDefect({
        category: CATEGORY.LAYOUT_CLIP,
        layer: 'Layer 2',
        title: `水平溢出 (${res.viewport.vw}x${res.viewport.vh}, ${res.theme})`,
        detail: `scrollWidth=${res.scrollW} > innerWidth=${res.viewport.vw}`,
        screenshotTag: `overflow-${tag}`,
        meta: res.viewport,
      })
    }
    if (res.clipped.length > 0) {
      allClean = false
      await runner.recordDefect({
        category: CATEGORY.LAYOUT_CLIP,
        layer: 'Layer 2',
        title: `元素越界裁切 (${res.clipped.length} 处, ${res.viewport.vw}x${res.viewport.vh}, ${res.theme})`,
        detail: JSON.stringify(res.clipped.slice(0, 4)),
        screenshotTag: `clipped-${tag}`,
        meta: { count: res.clipped.length, samples: res.clipped.slice(0, 4) },
      })
    }
    if (res.textOverflows.length > 0) {
      allClean = false
      await runner.recordDefect({
        category: CATEGORY.LAYOUT_CLIP,
        layer: 'Layer 2',
        title: `主控件文本溢出 (${res.textOverflows.length} 处, ${res.viewport.vw}x${res.viewport.vh}, ${res.theme})`,
        detail: JSON.stringify(res.textOverflows.slice(0, 4)),
        screenshotTag: `text-overflow-${tag}`,
        meta: { count: res.textOverflows.length, samples: res.textOverflows.slice(0, 4) },
      })
    }
    if (res.occluded.length > 0) {
      allClean = false
      await runner.recordDefect({
        category: CATEGORY.LAYOUT_CLIP,
        layer: 'Layer 2',
        title: `可交互按钮被悬浮层遮挡 (${res.occluded.length} 处, ${res.viewport.vw}x${res.viewport.vh}, ${res.theme})`,
        detail: JSON.stringify(res.occluded.slice(0, 4)),
        screenshotTag: `occluded-${tag}`,
        meta: { count: res.occluded.length, samples: res.occluded.slice(0, 4) },
      })
    }
    if (res.whiteBoxLeaks.length > 0) {
      allClean = false
      await runner.recordDefect({
        category: CATEGORY.LAYOUT_CLIP,
        layer: 'Layer 2',
        title: `深色模式纯白背景泄漏 (${res.whiteBoxLeaks.length} 处, ${res.viewport.vw}x${res.viewport.vh})`,
        detail: JSON.stringify(res.whiteBoxLeaks.slice(0, 4)),
        screenshotTag: `whitebox-${tag}`,
        meta: { count: res.whiteBoxLeaks.length, samples: res.whiteBoxLeaks.slice(0, 4) },
      })
    }
  }

  runner.recordCheck(
    'Layer 2',
    `几何与样式不变量 (${label}${fullMatrix ? ' · 2分辨率×2主题' : ''})`,
    allClean,
    allClean ? '0 溢出 / 0 裁切 / 0 遮挡 / 0 白框泄漏' : '发现布局或样式缺陷，见报告明细',
  )
  return allClean
}

/**
 * 安装页面内被动只读 DOM 监控器：检测 toast / alert / status 中出现 INVALID_REQUEST 或 BACKEND_UNAVAILABLE。
 */
async function installToastErrorWatcher(cdp) {
  await cdp.evaluate(`(() => {
    if (window.__auditToastWatcherInstalled) return true;
    window.__auditToastWatcherInstalled = true;
    window.__auditToastHits = [];
    const seen = new Set();
    const scan = () => {
      const nodes = document.querySelectorAll('[role="alert"], [role="status"], .pa-toast, .pa-notice, .pa-danger-box');
      for (const n of nodes) {
        const txt = (n.textContent || '').trim();
        if (!txt) continue;
        if (/(INVALID_REQUEST|BACKEND_UNAVAILABLE)/i.test(txt)) {
          const key = txt.slice(0, 160);
          if (!seen.has(key)) {
            seen.add(key);
            window.__auditToastHits.push(key);
          }
        }
      }
    };
    const obs = new MutationObserver(scan);
    obs.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    scan();
    return true;
  })()`)
}

async function flushToastErrorWatcher(runner, cdp) {
  const hits = await cdp.evaluate(`(() => {
    const out = Array.isArray(window.__auditToastHits) ? [...window.__auditToastHits] : [];
    window.__auditToastHits = [];
    return out;
  })()`).catch(() => [])
  for (const hit of hits) {
    await runner.recordLayer1Error('ui-toast-ipc', hit)
  }
}

async function waitForCondition(fn, timeoutMs = 15000, intervalMs = 200) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const val = await fn()
      if (val) return val
    } catch {
      // retry
    }
    await sleep(intervalMs)
  }
  return null
}

async function clickSelector(cdp, selector) {
  return cdp.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el || el.disabled) return false;
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    el.click();
    return true;
  })()`)
}

async function pressEscape(cdp) {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await sleep(180)
}

async function snapshotWorkbenchState(cdp) {
  return cdp.evaluate(`(() => {
    const title = document.querySelector('.pa-project-title, main h1')?.textContent?.trim() || '';
    const rev = document.querySelector('.pa-proj-rev')?.textContent?.trim() || '';
    const menuOpen = Boolean(document.querySelector('[data-testid="project-dropdown-menu"]'));
    const chatMessages = [...document.querySelectorAll('.pa-chat-list li')].map((li) => (li.textContent || '').trim().slice(0, 80));
    const attachmentChips = [...document.querySelectorAll('[data-testid="file-attachment-chip"]')].map((el) => (el.textContent || '').trim());
    const contextBarVisible = Boolean(document.querySelector('button[aria-label="取消选择"]'));
    const assemblyParts = [...document.querySelectorAll('[data-testid^="assembly-part-"]')].map((el) => el.getAttribute('data-testid'));
    const viewportEmpty = Boolean(document.querySelector('[data-testid="viewport-empty-state"]'));
    const hasThreeViewport = Boolean(document.querySelector('[data-testid="m2-three-viewport"]'));
    const hasDrawingSvg = Boolean(document.querySelector('[data-testid="m2-drawing-svg"]'));
    const exportModalOpen = Boolean(document.querySelector('[data-testid="export-history-modal"]'));
    const statusText = [...document.querySelectorAll('[role="status"], [role="alert"], .pa-toast')].map((n) => (n.textContent || '').trim()).filter(Boolean).slice(-5);
    const activeEngine = document.querySelector('[data-testid="chat-engine-select"]')?.value || '';
    return {
      title,
      rev,
      menuOpen,
      chatCount: chatMessages.length,
      chatMessages,
      attachmentCount: attachmentChips.length,
      attachmentChips,
      contextBarVisible,
      assemblyPartCount: assemblyParts.length,
      assemblyParts,
      viewportEmpty,
      hasThreeViewport,
      hasDrawingSvg,
      exportModalOpen,
      statusText,
      activeEngine,
    };
  })()`)
}

/**
 * Layer 3: 完整动作 -> 后置条件 & 状态重置矩阵。
 */
async function runLayer3Matrix(runner, cdp, inspector, fixtures) {
  // 3.1 打开 Project A 并制造复杂脏状态
  runner.setStep('L3.1-open-project-a-and-dirty-state')
  const onOnboardingProjectStep = await cdp.evaluate(
    `Boolean(document.querySelector('[data-testid="onboarding-open-project-btn"]'))`,
  )
  if (onOnboardingProjectStep) {
    await queueOpenDialog(inspector, [fixtures.projectA])
    await clickSelector(cdp, '[data-testid="onboarding-open-project-btn"]')
    await sleep(1000)
    // 若进入第 2 步连接向导，点击「进入工作台」进入主工作台
    const onConnectStep = await waitForCondition(
      () =>
        cdp.evaluate(
          `Boolean(document.querySelector('[data-testid="onboarding-step-connect"]') || document.querySelector('[data-testid="workbench-topbar"]'))`,
        ),
      8000,
    )
    if (onConnectStep) {
      await cdp.evaluate(`(() => {
        const enterBtn = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === '进入工作台');
        if (enterBtn && !enterBtn.disabled) { enterBtn.click(); return true; }
        const closeBtn = document.querySelector('[data-testid="close-onboarding-wizard-btn"]');
        if (closeBtn) { closeBtn.click(); return true; }
        return false;
      })()`)
      await sleep(600)
    }
  } else {
    await inspector.evaluate(
      `process.mainModule.require('electron').app.emit('open-file', { preventDefault() {} }, ${JSON.stringify(fixtures.projectA)})`,
    )
    await sleep(800)
  }

  // 等待主工作台顶栏就绪
  const workbenchReady = await waitForCondition(
    () => cdp.evaluate(`Boolean(document.querySelector('[data-testid="workbench-topbar"]'))`),
    15000,
  )
  runner.recordCheck('Layer 3', '打开 Project A 后工作台顶栏就绪', Boolean(workbenchReady))

  // 若向导遮罩还在，按 Escape 或 Ctrl+, 关闭向导回到中央画布
  const hasCanvas = await cdp.evaluate(`Boolean(document.querySelector('[aria-label="中央画布"]'))`)
  if (!hasCanvas) {
    await cdp.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true }))`)
    await sleep(400)
  }

  const stateAInitial = await snapshotWorkbenchState(cdp)
  runner.recordCheck(
    'Layer 3',
    'Project A 成功加载',
    Boolean(stateAInitial.title),
    `title=${stateAInitial.title}, rev=${stateAInitial.rev}`,
  )

  // 制造脏状态：展开装配树并选中零件特征 + 切换到仿真/GD&T + 对话发消息 + 附加文件 + 打开下拉菜单
  await clickSelector(cdp, '[data-testid="toggle-structure-btn"]')
  await sleep(300)
  const pickedPart = await cdp.evaluate(`(() => {
    const partBtn = document.querySelector('[data-testid^="assembly-part-"] button, [data-testid^="assembly-part-"], .pa-structure-list button');
    if (!partBtn) return false;
    partBtn.click();
    return true;
  })()`)
  await sleep(250)

  // 切换仿真 Tab 触发 GD&T / What-If 渲染
  await clickSelector(cdp, '[data-testid="sidebar-tab-simulation"]')
  await sleep(350)
  // 切回对话 Tab
  await clickSelector(cdp, '[data-testid="sidebar-tab-conversation"]')
  await sleep(250)

  // 通过真实 DOM input[type=file] 附加一个真实文件，产生 attachment chip
  try {
    const doc = await cdp.send('DOM.getDocument', { depth: -1 })
    const fileInput = await cdp.send('DOM.querySelector', {
      nodeId: doc.root.nodeId,
      selector: '[data-testid="chat-file-input"]',
    })
    if (fileInput?.nodeId) {
      await cdp.send('DOM.setFileInputFiles', {
        nodeId: fileInput.nodeId,
        files: [fixtures.noteFile],
      })
      await sleep(300)
    }
  } catch {
    // 忽略若当前未渲染 file input
  }

  // 在对话输入框写入并发送一条脏消息
  await cdp.evaluate(`(() => {
    const ta = document.querySelector('textarea[aria-label="内置对话输入框"]');
    if (!ta) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
    if (setter) setter.call(ta, 'Project A 脏状态测试消息 #AUDIT_DIRTY_A');
    else ta.value = 'Project A 脏状态测试消息 #AUDIT_DIRTY_A';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`)
  await sleep(150)
  await clickSelector(cdp, 'button[aria-label="发送"]')
  await sleep(500)
  // 若正在生成则停止，避免阻塞后续步骤
  await clickSelector(cdp, 'button[aria-label="停止"], button:has-text("停止")').catch(() => {})
  await cdp.evaluate(`(() => {
    const stopBtn = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === '停止');
    if (stopBtn) stopBtn.click();
  })()`)
  await sleep(300)

  // Layer 2 全矩阵校验（Project A 脏状态下，确保无意外菜单遮挡）
  await runLayer2Audit(runner, cdp, 'L3.1-project-a', { fullMatrix: true })
  // 恢复到 1440x900 dark 进行后续功能矩阵
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await setTheme(cdp, 'dark')
  await sleep(250)

  // 打开项目下拉菜单（保持打开状态以检验点击新建后自动收起）
  await clickSelector(cdp, '[data-testid="more-menu-btn"]')
  await sleep(250)

  const stateADirty = await snapshotWorkbenchState(cdp)
  runner.recordCheck(
    'Layer 3',
    'Project A 脏状态构建完成',
    stateADirty.menuOpen,
    `pickedPart=${pickedPart}, chatCount=${stateADirty.chatCount}, attachments=${stateADirty.attachmentCount}, contextBar=${stateADirty.contextBarVisible}`,
  )
  await flushToastErrorWatcher(runner, cdp)

  // 3.2 工作台内点击「新建 .cunlian 项目」-> 验证 100% 状态清空
  runner.setStep('L3.2-new-project-state-reset')
  if (!(await cdp.evaluate(`Boolean(document.querySelector('[data-testid="project-dropdown-menu"]'))`))) {
    await clickSelector(cdp, '[data-testid="more-menu-btn"]')
    await sleep(200)
  }
  await queueMessageBox(inspector, '不保存')
  await queueSaveDialog(inspector, fixtures.newProjectPath)
  const clickedNew = await clickSelector(cdp, '[data-testid="menu-new-block"]')
  await sleep(1200)
  await flushToastErrorWatcher(runner, cdp)

  const stateAfterNew = await snapshotWorkbenchState(cdp)
  const residueIssues = []
  if (stateAfterNew.menuOpen) residueIssues.push('项目下拉菜单未自动关闭')
  if (stateAfterNew.attachmentCount > 0) residueIssues.push(`残留附件标签: ${stateAfterNew.attachmentChips.join(', ')}`)
  if (stateAfterNew.contextBarVisible) residueIssues.push('残留选中特征上下文条')
  if (stateAfterNew.chatMessages.some((m) => m.includes('AUDIT_DIRTY_A'))) {
    residueIssues.push('残留 Project A 对话记录')
  }
  if (stateAInitial.title && stateAfterNew.title === stateAInitial.title) {
    residueIssues.push(`项目标题仍停留在 Project A (${stateAfterNew.title})`)
  }

  if (!clickedNew) {
    await runner.recordDefect({
      category: CATEGORY.FAKE_NOOP,
      layer: 'Layer 3',
      title: '找不到「新建 .cunlian 项目」菜单项',
      detail: '[data-testid="menu-new-block"] 不可点击',
    })
  } else if (residueIssues.length > 0) {
    await runner.recordDefect({
      category: CATEGORY.STATE_RESIDUE,
      layer: 'Layer 3',
      title: '点击「新建 .cunlian 项目」后存在旧项目状态残留',
      detail: residueIssues.join('；'),
      meta: { before: stateADirty, after: stateAfterNew },
    })
  }
  runner.recordCheck(
    'Layer 3',
    '新建 .cunlian 项目清空旧状态且自动关闭菜单',
    clickedNew && residueIssues.length === 0,
    residueIssues.length === 0 ? `newTitle=${stateAfterNew.title}` : residueIssues.join('；'),
  )
  await runLayer2Audit(runner, cdp, 'L3.2-after-new')

  // 3.3 打开 Project B -> 验证零 Project A 残留
  runner.setStep('L3.3-open-project-b')
  await queueMessageBox(inspector, '不保存')
  await queueOpenDialog(inspector, [fixtures.projectB])
  await clickSelector(cdp, '[data-testid="more-menu-btn"]')
  await sleep(200)
  const clickedOpenB = await clickSelector(cdp, '[data-testid="menu-open-project"]')
  await sleep(1200)
  await flushToastErrorWatcher(runner, cdp)

  const stateB = await snapshotWorkbenchState(cdp)
  const residueB = []
  if (stateB.chatMessages.some((m) => m.includes('AUDIT_DIRTY_A'))) {
    residueB.push('Project B 中仍出现 Project A 对话记录')
  }
  if (stateB.attachmentCount > 0) {
    residueB.push('Project B 中仍残留旧附件 chip')
  }
  if (stateB.menuOpen) {
    residueB.push('打开 Project B 后菜单未关闭')
  }
  if (stateAInitial.title && stateB.title === stateAInitial.title) {
    residueB.push(`标题未切换到 Project B，仍为 ${stateB.title}`)
  }

  if (residueB.length > 0) {
    await runner.recordDefect({
      category: CATEGORY.STATE_RESIDUE,
      layer: 'Layer 3',
      title: '打开 Project B 后存在状态残留',
      detail: residueB.join('；'),
      meta: { stateB },
    })
  }
  runner.recordCheck(
    'Layer 3',
    '打开 Project B 且零 Project A 残留',
    clickedOpenB && residueB.length === 0,
    `title=${stateB.title}, rev=${stateB.rev}`,
  )
  await runLayer2Audit(runner, cdp, 'L3.3-project-b')

  // 3.4 导入真实多零件 STEP 文件
  runner.setStep('L3.4-import-real-step')
  await queueOpenDialog(inspector, [fixtures.stepFile])
  await clickSelector(cdp, '[data-testid="more-menu-btn"]')
  await sleep(200)
  const beforeImportState = await snapshotWorkbenchState(cdp)
  const clickedImport = await clickSelector(cdp, '[data-testid="menu-import-step"]')
  await waitForCondition(
    async () => {
      const s = await snapshotWorkbenchState(cdp)
      return s.assemblyPartCount > beforeImportState.assemblyPartCount || (s.hasThreeViewport && !s.viewportEmpty)
    },
    12000,
    300,
  )
  await sleep(600)
  await flushToastErrorWatcher(runner, cdp)

  // 打开装配树检查零件数量
  await clickSelector(cdp, '[data-testid="toggle-structure-btn"]')
  await sleep(300)
  const afterImportState = await snapshotWorkbenchState(cdp)
  const stepImportChangedDom =
    afterImportState.assemblyPartCount > 0 ||
    (afterImportState.hasThreeViewport && !afterImportState.viewportEmpty)

  if (!clickedImport || !stepImportChangedDom) {
    await runner.recordDefect({
      category: CATEGORY.FAKE_NOOP,
      layer: 'Layer 3',
      title: '导入真实多零件 STEP 未产生真实 3D/装配树变化',
      detail: `clicked=${clickedImport}, parts=${afterImportState.assemblyPartCount}, viewportEmpty=${afterImportState.viewportEmpty}, status=${JSON.stringify(afterImportState.statusText)}`,
    })
  }
  runner.recordCheck(
    'Layer 3',
    '导入真实多零件 STEP 并更新 3D/装配树',
    clickedImport && stepImportChangedDom,
    `parts=${afterImportState.assemblyPartCount}, hasThree=${afterImportState.hasThreeViewport}`,
  )

  // 3.5 另存为（Save As）验证真实磁盘写入
  runner.setStep('L3.5-save-as')
  await queueSaveDialog(inspector, fixtures.saveAsPath)
  const saveAsResult = await cdp.evaluate(`(async () => {
    if (typeof window.cunlian?.saveProjectAs !== 'function') return { ok: false, error: 'missing saveProjectAs' };
    const reattached = await window.cunlian.reattachSession();
    const sessionId = reattached?.ok ? reattached.value?.sessionId : undefined;
    const editSeq = reattached?.ok ? (reattached.value?.acceptedSeq ?? reattached.value?.editSeq ?? 0) : 0;
    if (!sessionId) return { ok: false, error: 'no active sessionId', reattached };
    return await window.cunlian.saveProjectAs({ sessionId, editSeq });
  })()`)
  await sleep(500)
  await flushToastErrorWatcher(runner, cdp)

  const saveAsExists = existsSync(fixtures.saveAsPath)
  const saveAsSize = saveAsExists ? statSync(fixtures.saveAsPath).size : 0
  if (!saveAsResult?.ok || !saveAsExists || saveAsSize === 0) {
    await runner.recordDefect({
      category: CATEGORY.FAKE_NOOP,
      layer: 'Layer 3',
      title: 'Save As 未写出有效 .cunlian 文件到磁盘',
      detail: `ipcResult=${JSON.stringify(saveAsResult)}, exists=${saveAsExists}, size=${saveAsSize}`,
    })
  }
  runner.recordCheck(
    'Layer 3',
    '另存为写出真实非空 .cunlian 文件',
    Boolean(saveAsResult?.ok && saveAsExists && saveAsSize > 0),
    `size=${saveAsSize} bytes`,
  )

  // 3.6 切换 AI 引擎 + 发送对话并中途停止
  runner.setStep('L3.6-switch-ai-engine-and-stop-chat')
  await clickSelector(cdp, '[data-testid="connection-capsule-btn"]')
  await sleep(250)
  const switchedViaPopover = await cdp.evaluate(`(() => {
    const btn = document.querySelector('[data-testid="popover-engine-model-api"], [data-testid^="popover-engine-"]');
    if (!btn) return null;
    btn.click();
    return btn.getAttribute('data-testid');
  })()`)
  await sleep(200)
  await clickSelector(cdp, '[data-testid="close-connection-popover-btn"]')
  await sleep(150)

  const switchedViaSelect = await cdp.evaluate(`(() => {
    const sel = document.querySelector('[data-testid="chat-engine-select"]');
    if (!sel || sel.options.length < 2) return null;
    const nextIdx = (sel.selectedIndex + 1) % sel.options.length;
    sel.value = sel.options[nextIdx].value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return sel.value;
  })()`)
  await sleep(200)
  runner.recordCheck(
    'Layer 3',
    '切换 AI 对话引擎',
    Boolean(switchedViaPopover || switchedViaSelect),
    `popover=${switchedViaPopover}, select=${switchedViaSelect}`,
  )

  // 发送消息并立即尝试中途停止
  await clickSelector(cdp, '[data-testid="sidebar-tab-conversation"]')
  await sleep(150)
  await cdp.evaluate(`(() => {
    const ta = document.querySelector('textarea[aria-label="内置对话输入框"]');
    if (!ta) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
    if (setter) setter.call(ta, '请分析当前装配体公差链');
    else ta.value = '请分析当前装配体公差链';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`)
  await clickSelector(cdp, 'button[aria-label="发送"]')
  await sleep(120)
  const stopClicked = await cdp.evaluate(`(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === '停止');
    if (!btn) return false;
    btn.click();
    return true;
  })()`)
  await sleep(400)
  await flushToastErrorWatcher(runner, cdp)
  const stuckPending = await cdp.evaluate(`(() => {
    return [...document.querySelectorAll('button')].some((b) => b.textContent?.trim() === '停止');
  })()`)
  if (stuckPending) {
    await runner.recordDefect({
      category: CATEGORY.FAKE_NOOP,
      layer: 'Layer 3',
      title: '中途点击停止对话后仍卡在生成状态',
      detail: '停止按钮在 400ms 后依然存在',
    })
  }
  runner.recordCheck(
    'Layer 3',
    '对话发送与中途停止无卡死',
    !stuckPending,
    `stopClicked=${stopClicked}, stuckPending=${stuckPending}`,
  )

  // 3.7 撤销草稿 / 正式提交（若当前存在可保存/可撤销状态）
  runner.setStep('L3.7-undo-draft-and-formal-commit')
  const hasCompleteBtn = await cdp.evaluate(`Boolean(document.querySelector('[data-testid="complete-and-save-btn"]'))`)
  if (hasCompleteBtn) {
    await clickSelector(cdp, '[data-testid="complete-and-save-btn"]')
    await sleep(400)
    const completionOpened = await cdp.evaluate(`Boolean(document.querySelector('[data-testid="completion-view"]'))`)
    runner.recordCheck('Layer 3', '打开完成视图与正式版本复核面板', completionOpened)
    if (completionOpened) {
      // 尝试撤销（若可撤销）或正式提交（若可执行）
      const commitOrUndo = await cdp.evaluate(`(() => {
        const undo = [...document.querySelectorAll('button')].find((b) => /撤销.*修改/.test(b.textContent || '') && !b.disabled);
        const commit = [...document.querySelectorAll('button')].find((b) => /保存正式版本|确认提交/.test(b.textContent || '') && !b.disabled);
        return { canUndo: Boolean(undo), canCommit: Boolean(commit) };
      })()`)
      if (commitOrUndo.canCommit) {
        await queueMessageBox(inspector, '保存正式版本')
        await cdp.evaluate(`(() => {
          const btn = [...document.querySelectorAll('button')].find((b) => /保存正式版本|确认提交/.test(b.textContent || '') && !b.disabled);
          if (btn) btn.click();
        })()`)
        await sleep(800)
      } else if (commitOrUndo.canUndo) {
        await cdp.evaluate(`(() => {
          const btn = [...document.querySelectorAll('button')].find((b) => /撤销.*修改/.test(b.textContent || '') && !b.disabled);
          if (btn) btn.click();
        })()`)
        await sleep(600)
      }
      // 退出完成视图
      await clickSelector(cdp, '[data-testid="complete-and-save-btn"]')
      await sleep(300)
    }
  } else {
    runner.recordCheck('Layer 3', '完成视图/撤销草稿入口检查', true, '当前项目无可提交草稿，保存按钮按设计隐藏')
  }
  await flushToastErrorWatcher(runner, cdp)

  // 3.8 导出 STEP / DXF / ZIP -> 验证真实磁盘文件与魔数
  runner.setStep('L3.8-export-step-dxf-zip')

  async function runExportOption(optionTestId, savePath) {
    await clearDialogQueues(inspector)
    if (savePath) {
      await queueSaveDialog(inspector, savePath)
    }
    const opened = await clickSelector(cdp, '[data-testid="topbar-export-btn"]')
    if (!opened) return { triggered: false, reason: 'missing topbar-export-btn' }
    const modalReady = await waitForCondition(
      () => cdp.evaluate(`Boolean(document.querySelector('[data-testid="export-history-modal"]'))`),
      4000,
    )
    if (!modalReady) return { triggered: false, reason: 'export modal did not open' }
    await clickSelector(cdp, '[data-testid="export-action-dropdown-btn"]')
    await sleep(200)
    const clickedOpt = await clickSelector(cdp, `[data-testid="${optionTestId}"]`)
    await sleep(1500)
    await flushToastErrorWatcher(runner, cdp)
    // 确保弹窗已关闭
    if (await cdp.evaluate(`Boolean(document.querySelector('[data-testid="export-history-modal"]'))`)) {
      await clickSelector(cdp, '[data-testid="export-modal-cancel-btn"]')
      await sleep(200)
    }
    return { triggered: Boolean(clickedOpt), reason: clickedOpt ? 'ok' : `missing ${optionTestId}` }
  }

  // 3.8a STEP 导出
  const stepExportRun = await runExportOption('topbar-export-cad-step', fixtures.exportStepPath)
  const stepOutExists = existsSync(fixtures.exportStepPath)
  const stepOutSize = stepOutExists ? statSync(fixtures.exportStepPath).size : 0
  const stepHeaderOk =
    stepOutExists && stepOutSize > 0
      ? readFileSync(fixtures.exportStepPath, 'utf8').slice(0, 120).includes('ISO-10303-21')
      : false
  if (!stepExportRun.triggered || !stepOutExists || stepOutSize === 0 || !stepHeaderOk) {
    await runner.recordDefect({
      category: CATEGORY.FAKE_NOOP,
      layer: 'Layer 3',
      title: '导出 STEP 未生成有效非空 STEP 文件（疑似空壳假操作）',
      detail: `run=${JSON.stringify(stepExportRun)}, exists=${stepOutExists}, size=${stepOutSize}, headerOk=${stepHeaderOk}`,
    })
  }
  runner.recordCheck(
    'Layer 3',
    '导出 STEP 写出真实非空文件',
    stepExportRun.triggered && stepOutExists && stepOutSize > 0 && stepHeaderOk,
    `size=${stepOutSize} bytes`,
  )

  // 3.8b DXF 2000 导出
  const dxfExportRun = await runExportOption('topbar-export-cad-dxf-2000', fixtures.exportDxfPath)
  const dxfOutExists = existsSync(fixtures.exportDxfPath)
  const dxfOutSize = dxfOutExists ? statSync(fixtures.exportDxfPath).size : 0
  const dxfText = dxfOutExists && dxfOutSize > 0 ? readFileSync(fixtures.exportDxfPath, 'utf8') : ''
  const dxfHeaderOk = dxfText.includes('SECTION') && dxfText.includes('EOF')
  if (!dxfExportRun.triggered || !dxfOutExists || dxfOutSize === 0 || !dxfHeaderOk) {
    await runner.recordDefect({
      category: CATEGORY.FAKE_NOOP,
      layer: 'Layer 3',
      title: '导出 DXF 未生成有效非空 DXF 文件（疑似空壳假操作）',
      detail: `run=${JSON.stringify(dxfExportRun)}, exists=${dxfOutExists}, size=${dxfOutSize}, headerOk=${dxfHeaderOk}`,
    })
  }
  runner.recordCheck(
    'Layer 3',
    '导出 DXF 写出真实非空文件',
    dxfExportRun.triggered && dxfOutExists && dxfOutSize > 0 && dxfHeaderOk,
    `size=${dxfOutSize} bytes`,
  )

  // 3.8c ZIP 打包导出（浏览器真实下载 + PK\x03\x04 魔数校验）
  const beforeZipFiles = new Set(readdirSync(fixtures.downloadsDir))
  const zipExportRun = await runExportOption('topbar-export-bundle-zip', null)
  const downloadedZip = await waitForCondition(async () => {
    const files = readdirSync(fixtures.downloadsDir).filter(
      (f) => !beforeZipFiles.has(f) && f.endsWith('.zip') && !f.endsWith('.crdownload'),
    )
    if (files.length === 0) return null
    const full = path.join(fixtures.downloadsDir, files[0])
    return statSync(full).size > 0 ? full : null
  }, 8000, 250)

  let zipMagicOk = false
  let zipSize = 0
  if (downloadedZip && existsSync(downloadedZip)) {
    const buf = readFileSync(downloadedZip)
    zipSize = buf.byteLength
    zipMagicOk = buf.byteLength >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04
  }
  if (!zipExportRun.triggered || !downloadedZip || !zipMagicOk) {
    await runner.recordDefect({
      category: CATEGORY.FAKE_NOOP,
      layer: 'Layer 3',
      title: '导出 ZIP 未下载有效归档或缺少 PK\\x03\\x04 魔数',
      detail: `run=${JSON.stringify(zipExportRun)}, file=${downloadedZip}, size=${zipSize}, magicOk=${zipMagicOk}`,
    })
  }
  runner.recordCheck(
    'Layer 3',
    '导出 ZIP 生成真实归档且魔数为 PK\\x03\\x04',
    Boolean(zipExportRun.triggered && downloadedZip && zipMagicOk),
    `file=${downloadedZip ? path.basename(downloadedZip) : 'none'}, size=${zipSize} bytes`,
  )

  // 最终 Layer 2 全矩阵校验
  await runLayer2Audit(runner, cdp, 'L3.8-after-exports', { fullMatrix: true })
}

/**
 * Layer 4: 30 秒智能随机遍历（20–30 次随机交互 + Escape + 快速切 Tab/主题/弹窗）。
 */
async function runLayer4Crawler(runner, cdp) {
  runner.setStep('L4-smart-crawler-30s')
  const rand = createPrng(20261201)
  const deadline = Date.now() + 30_000
  const maxSteps = 28
  let completed = 0
  let stuckModalDefects = 0
  const seenCrawlerLayoutSigs = new Set()

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false })
  await sleep(200)

  for (let i = 1; i <= maxSteps && Date.now() < deadline; i += 1) {
    const stepTag = `L4-step-${String(i).padStart(2, '0')}`
    runner.currentStep = stepTag
    const errCountBefore = runner.layer1Events.length
    const roll = rand()
    let actionDesc = ''

    if (roll < 0.16) {
      actionDesc = 'Escape 关闭弹窗/浮层'
      await pressEscape(cdp)
      const stuckBackdrop = await cdp.evaluate(`(() => {
        const backdrops = [...document.querySelectorAll('.pa-export-modal-backdrop, [role="dialog"][aria-modal="true"]')];
        return backdrops.some((el) => {
          const s = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 10 && r.height > 10;
        });
      })()`)
      if (stuckBackdrop) {
        // 再按一次 Escape（例如先关内层下拉再关外层弹窗）
        await pressEscape(cdp)
        const stillStuck = await cdp.evaluate(`Boolean(document.querySelector('[data-testid="export-history-modal-backdrop"]'))`)
        if (stillStuck) {
          stuckModalDefects += 1
          await runner.recordDefect({
            category: CATEGORY.LAYOUT_CLIP,
            layer: 'Layer 4',
            title: '按 Escape 后弹窗遮罩仍卡死未关闭',
            detail: `step=${stepTag}`,
          })
        }
      }
    } else if (roll < 0.34) {
      actionDesc = '快速切换主题 (dark <-> light)'
      await clickSelector(cdp, '[data-testid="theme-toggle-btn"]')
      await sleep(160)
    } else if (roll < 0.54) {
      const tabs = [
        '[data-testid="sidebar-tab-conversation"]',
        '[data-testid="sidebar-tab-review"]',
        '[data-testid="sidebar-tab-history"]',
        '[data-testid="sidebar-tab-simulation"]',
      ]
      const targetTab = tabs[Math.floor(rand() * tabs.length)]
      actionDesc = `切换侧栏 Tab ${targetTab}`
      await clickSelector(cdp, targetTab)
      await sleep(180)
    } else if (roll < 0.72) {
      const popovers = [
        '[data-testid="more-menu-btn"]',
        '[data-testid="connection-capsule-btn"]',
        '[data-testid="topbar-export-btn"]',
      ]
      const trigger = popovers[Math.floor(rand() * popovers.length)]
      actionDesc = `快速开关浮层/弹窗 ${trigger}`
      await clickSelector(cdp, trigger)
      await sleep(180)
      await pressEscape(cdp)
    } else {
      // 随机扫描页面上所有安全可见的按钮与 Tab
      const picked = await cdp.evaluate(`((rVal) => {
        const unsafePattern = /导出|删除|清空|移除|退出|关闭应用|新建|打开|导入|另存为|提交|保存正式版本|legacy/i;
        const candidates = [...document.querySelectorAll('button, [role="tab"]')].filter((el) => {
          if (el.disabled) return false;
          const s = getComputedStyle(el);
          if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) === 0) return false;
          const r = el.getBoundingClientRect();
          if (r.width < 4 || r.height < 4 || r.left < 0 || r.top < 0 || r.right > window.innerWidth || r.bottom > window.innerHeight) return false;
          const label = ((el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('data-testid') || '')).trim();
          if (unsafePattern.test(label)) return false;
          return true;
        });
        if (candidates.length === 0) return null;
        const chosen = candidates[Math.floor(rVal * candidates.length)];
        const desc = (chosen.getAttribute('data-testid') || chosen.getAttribute('aria-label') || chosen.textContent || 'button').trim().slice(0, 50);
        chosen.click();
        return desc;
      })(${rand()})`)
      actionDesc = picked ? `随机点击控件: ${picked}` : '无可点击候选控件（跳过）'
      await sleep(200)
    }

    await flushToastErrorWatcher(runner, cdp)
    const inv = await evaluateLayoutAndStyleInvariants(cdp)
    const newErrors = runner.layer1Events.length - errCountBefore
    const hasLayoutProblem = inv.horizontalOverflow || inv.clipped.length > 0

    if (hasLayoutProblem) {
      const sig = `${inv.horizontalOverflow}|${inv.clipped.map((c) => c.el).join(',')}`
      if (!seenCrawlerLayoutSigs.has(sig)) {
        seenCrawlerLayoutSigs.add(sig)
        await runner.recordDefect({
          category: CATEGORY.LAYOUT_CLIP,
          layer: 'Layer 4',
          title: `随机遍历触发布局异常 (${actionDesc})`,
          detail: `overflow=${inv.horizontalOverflow}, clipped=${JSON.stringify(inv.clipped.slice(0, 3))}`,
          screenshotTag: stepTag,
        })
      }
    }

    runner.crawlerLog.push({
      step: i,
      action: actionDesc,
      newErrors,
      overflow: inv.horizontalOverflow,
      clippedCount: inv.clipped.length,
    })
    completed += 1
  }

  runner.currentStep = 'L4-smart-crawler-30s'
  runner.recordCheck(
    'Layer 4',
    `30 秒智能随机遍历完成（共 ${completed} 步）`,
    completed >= 20 && stuckModalDefects === 0,
    `interactions=${completed}, stuckModalDefects=${stuckModalDefects}`,
  )
}

async function main() {
  mkdirSync(SCREENSHOT_DIR, { recursive: true })
  const runner = new AuditRunner()

  if (!existsSync(APP_EXECUTABLE)) {
    runner.fatalBlockReason = `找不到打包应用可执行文件：${APP_EXECUTABLE}（请先运行 npm run package:desktop）`
    const { jsonPath, mdPath } = runner.writeReports()
    console.error(`BLOCKED: ${runner.fatalBlockReason}`)
    console.error(`Report written: ${jsonPath}, ${mdPath}`)
    process.exit(2)
  }

  // 准备真实临时工作区与真实测试固件（Project A, Project B, 多零件 STEP）
  const workspaceDir = mkdtempSync(path.join(tmpdir(), 'cunlian-verify-app-'))
  const profileDir = path.join(workspaceDir, 'profile')
  const downloadsDir = path.join(workspaceDir, 'downloads')
  mkdirSync(profileDir, { recursive: true })
  mkdirSync(downloadsDir, { recursive: true })

  const projectASource = existsSync(FIXTURE_PROJECT_A) ? FIXTURE_PROJECT_A : FIXTURE_FALLBACK_A
  const projectBSource = existsSync(FIXTURE_PROJECT_B) ? FIXTURE_PROJECT_B : FIXTURE_FALLBACK_A
  const fixtures = {
    projectA: path.join(workspaceDir, 'project-a.cunlian'),
    projectB: path.join(workspaceDir, 'project-b.cunlian'),
    newProjectPath: path.join(workspaceDir, 'new-empty.cunlian'),
    saveAsPath: path.join(workspaceDir, 'saved-as.cunlian'),
    stepFile: path.join(workspaceDir, 'multi-part-assembly.step'),
    noteFile: path.join(workspaceDir, 'audit-taskbook-note.txt'),
    exportStepPath: path.join(workspaceDir, 'exported-model.step'),
    exportDxfPath: path.join(workspaceDir, 'exported-drawing.dxf'),
    downloadsDir,
  }

  copyFileSync(projectASource, fixtures.projectA)
  copyFileSync(projectBSource, fixtures.projectB)
  writeFileSync(fixtures.noteFile, '寸链 E2E 审计临时任务书附件：装配体公差目标 ±0.05mm\n', 'utf8')

  runner.setStep('prepare-occt-step-fixture')
  const generatedStep = await generateMultiPartStepFile(fixtures.stepFile)
  runner.recordCheck(
    'Setup',
    '使用真实 OCCT 内核生成多零件 STEP 固件',
    generatedStep.byteLength > 0,
    `${generatedStep.byteLength} bytes`,
  )

  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE

  const child = spawn(
    APP_EXECUTABLE,
    ['--remote-debugging-port=0', '--inspect=0', `--user-data-dir=${profileDir}`],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    },
  )

  const childExitRef = { current: null }
  let rawStderr = ''
  let inspectorUrl = null

  child.on('exit', (code, signal) => {
    childExitRef.current = { code, signal }
  })

  const stderrLines = createInterface({ input: child.stderr })
  stderrLines.on('line', (line) => {
    rawStderr += `${line}\n`
    const match = /Debugger listening on (ws:\/\/\S+)/.exec(line)
    if (match && !inspectorUrl) {
      inspectorUrl = match[1]
    }
    if (isRealMainStderrError(line)) {
      void runner.recordLayer1Error('electron-stderr', line)
    }
  })

  let cdp = null
  let inspector = null

  try {
    runner.setStep('launch-real-electron')
    const found = await findPageTarget(profileDir, childExitRef)
    if (!found) {
      runner.fatalBlockReason = `真实 Electron 未能在 25 秒内暴露 CDP page target（可能受 macOS 沙箱拦截 GUI 启动）。exit=${JSON.stringify(childExitRef.current)} stderr=${rawStderr.slice(0, 600)}`
      const { jsonPath, mdPath } = runner.writeReports()
      console.error(`BLOCKED: ${runner.fatalBlockReason}`)
      console.error(`Report written: ${jsonPath}, ${mdPath}`)
      process.exitCode = 2
      return
    }

    await waitForCondition(() => inspectorUrl, 10000, 100)
    if (!inspectorUrl) {
      runner.fatalBlockReason = `未获取到 Electron 主进程 Node Inspector URL。stderr=${rawStderr.slice(0, 600)}`
      const { jsonPath, mdPath } = runner.writeReports()
      console.error(`BLOCKED: ${runner.fatalBlockReason}`)
      console.error(`Report written: ${jsonPath}, ${mdPath}`)
      process.exitCode = 2
      return
    }

    cdp = new ProtocolClient(found.page.webSocketDebuggerUrl, 'CDP')
    inspector = new ProtocolClient(inspectorUrl, 'Inspector')
    await cdp.connect()
    await inspector.connect()
    runner.cdp = cdp
    runner.inspector = inspector

    // Layer 1: 注册全局 CDP 运行时错误与控制台告警监听
    await cdp.send('Runtime.enable')
    await cdp.send('Page.enable')
    await cdp.send('DOM.enable')
    await cdp.send('Log.enable').catch(() => {})

    // 将 Chromium 真实文件下载导向临时下载目录
    await cdp
      .send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadsDir })
      .catch(async () => {
        await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadsDir }).catch(() => {})
      })

    cdp.on('Runtime.exceptionThrown', (params) => {
      const details = params.exceptionDetails ?? {}
      const msg = details.exception?.description ?? details.text ?? JSON.stringify(details)
      void runner.recordLayer1Error('pageerror', msg)
    })

    cdp.on('Runtime.consoleAPICalled', (params) => {
      const type = params.type
      const text = (params.args ?? [])
        .map((arg) => arg.value ?? arg.description ?? '')
        .join(' ')
        .trim()
      if (!text) return
      if (type === 'error') {
        void runner.recordLayer1Error('console.error', text)
      } else if (
        type === 'warning' &&
        /(React|Warning:|Each child in a list|Cannot update a component|Invalid DOM property|validateDOMNesting|Hydration)/i.test(
          text,
        )
      ) {
        void runner.recordLayer1Error('react-warning', text)
      } else if (/(INVALID_REQUEST|BACKEND_UNAVAILABLE)/i.test(text)) {
        void runner.recordLayer1Error('console-ipc-error', text)
      }
    })

    cdp.on('Log.entryAdded', (params) => {
      const entry = params.entry
      if (entry?.level === 'error' && entry.text) {
        void runner.recordLayer1Error('browser-log', entry.text)
      }
    })

    await installOsDialogResponder(inspector)
    await installToastErrorWatcher(cdp)

    // 等待默认页面就绪
    const rootReady = await waitForCondition(
      () => cdp.evaluate(`Boolean(document.querySelector('main'))`),
      15000,
    )
    runner.recordCheck('Layer 1', '真实 Electron 窗口加载完成并挂接零容错门禁', Boolean(rootReady))

    // 初始视图 Layer 2 检查
    await runLayer2Audit(runner, cdp, 'initial-startup')

    // Layer 3: 完整动作 -> 后置条件 & 状态重置矩阵
    await runLayer3Matrix(runner, cdp, inspector, fixtures)

    // Layer 4: 30 秒智能随机遍历
    await runLayer4Crawler(runner, cdp)

    await flushToastErrorWatcher(runner, cdp)
    runner.recordCheck(
      'Layer 1',
      '全局零容错门禁最终汇总',
      runner.layer1Events.length === 0,
      `layer1Events=${runner.layer1Events.length}`,
    )

    const { summary, jsonPath, mdPath } = runner.writeReports()
    console.log(`\nAUDIT_RESULT=${summary.verdict} defects=${summary.counts.totalDefects}`)
    console.log(`JSON_REPORT=${jsonPath}`)
    console.log(`MD_REPORT=${mdPath}`)
    process.exitCode = summary.verdict === 'PASS' ? 0 : 1
  } catch (err) {
    await runner.recordDefect({
      category: CATEGORY.CONSOLE_ERROR,
      layer: 'Harness',
      title: '审计脚本执行异常',
      detail: err?.stack ?? String(err),
    })
    const { jsonPath, mdPath } = runner.writeReports()
    console.error(err)
    console.error(`Report written: ${jsonPath}, ${mdPath}`)
    process.exitCode = 1
  } finally {
    if (inspector) {
      await inspector
        .evaluate(`(() => {
          const { app, BrowserWindow } = process.mainModule.require('electron');
          setTimeout(() => { for (const w of BrowserWindow.getAllWindows()) w.destroy(); app.quit(); }, 80);
          return true;
        })()`)
        .catch(() => {})
      inspector.close()
    }
    if (cdp) cdp.close()
    if (childExitRef.current === null) {
      await Promise.race([once(child, 'exit'), sleep(2500)])
      if (childExitRef.current === null) {
        child.kill('SIGKILL')
        await once(child, 'exit').catch(() => {})
      }
    }
    rmSync(workspaceDir, { recursive: true, force: true })
  }
}

await main()
