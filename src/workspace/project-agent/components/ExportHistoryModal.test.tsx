// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSpacerSnapshot } from '../../../project-file/__fixtures__/spacerProjectFile'
import { createElectronTransport } from '../../../transport/electronTransport'
import type { ExportSimulationReportRequest, Transport } from '../../../transport/types'
import {
  buildExportBundleZip,
  ExportHistoryModal,
  type DesktopCadExportApi,
} from './ExportHistoryModal'
import { executeSimulationReportExport } from './ReportExportMenu'

describe('ExportHistoryModal & ReportExportMenu (Cut 3 regression)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('builds and downloads a real .zip archive containing manifest.json, json, html, and csv', async () => {
    const bundle = await buildExportBundleZip({
      projectId: 'proj-zip-test',
      projectName: '阶梯轴组件',
      revision: 'v2.3.0',
      isDraft: false,
      checksetFingerprint: 'csfp-1234abcd',
      files: [
        { path: 'audit.json', mimeType: 'application/json', content: '{"ok":true}\n', sha256: 'abc123' },
        { path: 'report.html', mimeType: 'text/html', content: '<html><body>ok</body></html>' },
        { path: 'chain.csv', mimeType: 'text/csv', content: 'a,b\n1,2\n' },
      ],
    })

    expect(bundle.fileName).toBe('proj-zip-test-v2.3.0-bundle.zip')
    expect(bundle.entryCount).toBe(4)
    // ZIP local file header magic: PK\x03\x04
    expect(Array.from(bundle.bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04])

    const reader = new ZipReader(new Uint8ArrayReader(bundle.bytes), { useWebWorkers: false })
    const entries = await reader.getEntries()
    const names = entries.map((e) => e.filename).sort()
    expect(names).toEqual(['audit.json', 'chain.csv', 'manifest.json', 'report.html'])

    const manifestEntry = entries.find((e) => e.filename === 'manifest.json')
    expect(manifestEntry).toBeDefined()
    if (manifestEntry && 'getData' in manifestEntry && typeof manifestEntry.getData === 'function') {
      const manifestBytes = await manifestEntry.getData(new Uint8ArrayWriter(), { useWebWorkers: false })
      const manifest = JSON.parse(new TextDecoder().decode(manifestBytes))
      expect(manifest).toMatchObject({
        schemaVersion: 1,
        projectId: 'proj-zip-test',
        revision: 'v2.3.0',
        isDraft: false,
      })
      expect(manifest.files).toHaveLength(3)
    }
    await reader.close()
  })

  it('forwards selected historical revision to transport.exportSimulationReport and falls back on strict INVALID_REQUEST', async () => {
    const captured: Array<ExportSimulationReportRequest & { revision?: string }> = []
    const baseTransport = createElectronTransport({ bridge: {} })
    const transport: Transport = {
      ...baseTransport,
      exportSimulationReport: vi.fn(async (req: ExportSimulationReportRequest) => {
        const withRev = req as ExportSimulationReportRequest & { revision?: string }
        captured.push(withRev)
        return {
          ok: true as const,
          value: {
            fileName: `report-${withRev.revision ?? 'live'}.${req.format}`,
            mimeType: 'text/html' as const,
            sha256: '1111222233334444555566667777888899990000aaaabbbbccccdddd11112222',
            revision: withRev.revision ?? 'live',
            checksetFingerprint: 'csfp-11112222',
            content: '<html>historical</html>',
          },
        }
      }),
    }

    const user = userEvent.setup()
    const onExportComplete = vi.fn()
    const onClose = vi.fn()

    render(
      <ExportHistoryModal
        open={true}
        onClose={onClose}
        formalVersions={[
          { revision: 'v2.4.0', committedAtLabel: '2026-11-29 10:00', summary: '最新版', isCurrent: true },
          { revision: 'v2.3.0', committedAtLabel: '2026-11-28 09:00', summary: '历史版本', isCurrent: false },
        ]}
        reportExport={{
          transport,
          projectId: 'proj-hist',
          projectName: '历史测试项目',
          baseRevision: 'v2.4.0',
          onExportComplete,
        }}
      />,
    )

    const modal = screen.getByTestId('export-history-modal')
    await user.click(within(modal).getByTestId('export-version-strip-v2.3.0'))
    await user.click(within(modal).getByTestId('export-action-dropdown-btn'))
    await user.click(within(modal).getByTestId('topbar-export-report-html'))

    await waitFor(() => {
      expect(captured).toHaveLength(1)
    })
    expect(captured[0].revision).toBe('v2.3.0')

    // Verify strict-schema INVALID_REQUEST retry fallback without revision
    const strictCalls: Array<Record<string, unknown>> = []
    const strictTransport: Transport = {
      ...baseTransport,
      exportSimulationReport: vi.fn(async (req: ExportSimulationReportRequest) => {
        strictCalls.push({ ...(req as unknown as Record<string, unknown>) })
        if ('revision' in (req as unknown as Record<string, unknown>)) {
          return { ok: false as const, error: { code: 'INVALID_REQUEST', message: 'unrecognized key revision' } }
        }
        return {
          ok: true as const,
          value: {
            fileName: 'fallback.json',
            mimeType: 'application/json' as const,
            sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            revision: 'v2.4.0',
            checksetFingerprint: 'csfp-aaaaaaaa',
            content: '{}',
          },
        }
      }),
    }

    const strictOutcome = await executeSimulationReportExport({
      transport: strictTransport,
      projectId: 'proj-hist',
      projectName: '历史测试项目',
      format: 'json',
      revision: 'v2.3.0',
      checksetFingerprint: 'csfp-aaaaaaaa',
      skipDownload: true,
    })
    expect(strictOutcome.ok).toBe(true)
    expect(strictCalls).toHaveLength(2)
    expect(strictCalls[0]).toMatchObject({ revision: 'v2.3.0' })
    expect(strictCalls[1]).not.toHaveProperty('revision')
  })

  it('wires real desktop CAD exports (STEP/DXF/SVG/PDF) in Electron and shows clean fallback in pure web mode', async () => {
    const user = userEvent.setup()
    const snapshot = await createSpacerSnapshot({ confirmed: true })
    snapshot.fileRevisions[0].project = structuredClone(snapshot.fileRevisions[0].project)
    snapshot.fileRevisions[0].project.parameters = structuredClone(snapshot.project.parameters).map((p) => ({
      ...p,
      reviewStatus: 'confirmed',
    }))
    const revId = snapshot.fileRevisions[0].revisionId
    const drawing = snapshot.project.drawings[0]

    const desktopApi: DesktopCadExportApi = {
      reattachSession: vi.fn(async () => ({
        ok: true as const,
        value: {
          sessionId: 'sess-cad-1',
          editSeq: 4,
          savedSeq: 4,
          snapshot,
          path: '/tmp/spacer.cunlian',
          fingerprint: 'fp-file',
          recovery: 'none' as const,
        },
      })),
      stepExport: vi.fn(async (req) => ({
        ok: true as const,
        value: {
          generationInput: {} as never,
          fileName: 'spacer.step',
          byteSize: 4096,
          sha256: 'deadbeef0000111122223333444455556666777788889999aaaabbbbccccdddd',
          revisionId: req.revisionId,
          inputFingerprint: req.expectedInputFingerprint,
          geometryFingerprint: 'geo-fp',
          kernelVersion: 'occt-1',
          wasmSha256: 'wasm-sha',
          generatorVersion: '1.0',
          schema: 'AP214IS' as const,
          unit: 'mm' as const,
          historicalByteIdentical: null,
          warnings: [],
        },
      })),
      exportDrawingSvg: vi.fn(async () => ({
        ok: true as const,
        value: {
          fileName: 'spacer.svg',
          byteSize: 2048,
          sha256: '1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
          drawingId: drawing.drawingId,
          drawingFingerprint: drawing.dataFingerprint,
        },
      })),
      exportDrawingDxfR12: vi.fn(async () => ({
        ok: true as const,
        value: {
          fileName: 'spacer-r12.dxf',
          byteSize: 3072,
          sha256: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
          drawingId: drawing.drawingId,
          drawingFingerprint: drawing.dataFingerprint,
        },
      })),
      exportDrawingDxf2000: vi.fn(async () => ({
        ok: true as const,
        value: {
          fileName: 'spacer-2000.dxf',
          byteSize: 3200,
          sha256: 'fedcba0987654321fedcba0987654321fedcba0987654321fedcba0987654321',
          drawingId: drawing.drawingId,
          drawingFingerprint: drawing.dataFingerprint,
        },
      })),
      exportDrawingPdf: vi.fn(async () => ({
        ok: true as const,
        value: {
          fileName: 'spacer-drawing.pdf',
          byteSize: 8192,
          sha256: '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff',
          drawingId: drawing.drawingId,
          drawingFingerprint: drawing.dataFingerprint,
        },
      })),
    }

    const baseTransport = createElectronTransport({ bridge: {} })
    const transportWithCad: Transport = {
      ...baseTransport,
      exportAssemblyCad: vi.fn(async (req) => ({
        ok: true as const,
        fileName: `assembly.${req.format === 'pdf' ? 'pdf' : req.format === 'step' ? 'step' : req.format === 'svg' ? 'svg' : 'dxf'}`,
        format: req.format,
        content: req.format === 'pdf' ? btoa('%PDF-1.4') : 'ISO-10303-21;',
        savedPath: null,
        byteLength: 64,
      })),
    }
    const onExportComplete = vi.fn()
    const onClose = vi.fn()

    const { rerender } = render(
      <ExportHistoryModal
        open={true}
        onClose={onClose}
        desktopApi={desktopApi}
        formalVersions={[
          { revision: revId, committedAtLabel: '2026-11-29 10:00', summary: '装配正式版', isCurrent: true },
        ]}
        reportExport={{
          transport: transportWithCad,
          projectId: snapshot.project.id,
          projectName: snapshot.project.name,
          baseRevision: revId,
          onExportComplete,
        }}
      />,
    )

    // Honest version card chips: never claim unsupported DWG
    expect(screen.queryByText('DWG')).not.toBeInTheDocument()

    const clickOption = async (testId: string) => {
      await user.click(screen.getByTestId('export-action-dropdown-btn'))
      await user.click(screen.getByTestId(testId))
    }

    await clickOption('topbar-export-cad-step')
    await waitFor(() => expect(transportWithCad.exportAssemblyCad).toHaveBeenCalledWith(expect.objectContaining({ format: 'step' })))
    expect(onExportComplete).toHaveBeenLastCalledWith(expect.stringContaining('assembly.step'))

    // Without exportAssemblyCad, desktop drawing exports still work and legacy spacer STEP fallback is gone
    rerender(
      <ExportHistoryModal
        open={true}
        onClose={onClose}
        desktopApi={desktopApi}
        formalVersions={[
          { revision: revId, committedAtLabel: '2026-11-29 10:00', summary: '装配正式版', isCurrent: true },
        ]}
        reportExport={{
          transport: baseTransport,
          projectId: snapshot.project.id,
          projectName: snapshot.project.name,
          baseRevision: revId,
          onExportComplete,
        }}
      />,
    )

    await clickOption('topbar-export-cad-step')
    await waitFor(() => {
      expect(onExportComplete).toHaveBeenLastCalledWith(expect.stringContaining('exportAssemblyCad'))
    })
    expect(desktopApi.stepExport).not.toHaveBeenCalled()

    await clickOption('topbar-export-cad-svg')
    await waitFor(() => expect(desktopApi.exportDrawingSvg).toHaveBeenCalledTimes(1))
    expect(desktopApi.exportDrawingSvg).toHaveBeenCalledWith({
      sessionId: 'sess-cad-1',
      baseEditSeq: 4,
      drawingId: drawing.drawingId,
      drawingFingerprint: drawing.dataFingerprint,
    })

    await clickOption('topbar-export-cad-dxf-r12')
    await waitFor(() => expect(desktopApi.exportDrawingDxfR12).toHaveBeenCalledTimes(1))

    await clickOption('topbar-export-cad-dxf-2000')
    await waitFor(() => expect(desktopApi.exportDrawingDxf2000).toHaveBeenCalledTimes(1))

    await clickOption('topbar-export-cad-drawing-pdf')
    await waitFor(() => expect(desktopApi.exportDrawingPdf).toHaveBeenCalledTimes(1))

    // Pure Web mode fallback (empty desktopApi)
    rerender(
      <ExportHistoryModal
        open={true}
        onClose={onClose}
        desktopApi={{}}
        formalVersions={[
          { revision: revId, committedAtLabel: '2026-11-29 10:00', summary: '隔套正式版', isCurrent: true },
        ]}
        reportExport={{
          transport: baseTransport,
          projectId: snapshot.project.id,
          projectName: snapshot.project.name,
          baseRevision: revId,
          onExportComplete,
        }}
      />,
    )

    await clickOption('topbar-export-cad-step')
    await waitFor(() => {
      expect(onExportComplete).toHaveBeenLastCalledWith(expect.stringContaining('纯 Web 模式'))
    })
  })
})
