import { useEffect, useMemo, useRef, useState } from 'react'
import type { M2HistoryEntry } from '../m2WorkbenchBridge'
import type { M3FormalVersionItem, M3UncommittedDraftItem } from '../m3WorkbenchBridge'
import {
  executeSimulationReportExport,
  type ReportExportFormat,
  type ReportExportMenuProps,
} from './ReportExportMenu'

export interface ExportHistoryVersionItem {
  readonly id: string
  readonly revision: string
  readonly title: string
  readonly isoDate: string // YYYY-MM-DD
  readonly timeLabel: string // HH:mm
  readonly isDraft: boolean
  readonly files: readonly string[]
}

export interface ExportHistoryModalProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly reportExport: Omit<ReportExportMenuProps, 'variant'>
  readonly formalVersions?: readonly M3FormalVersionItem[]
  readonly uncommittedDrafts?: readonly M3UncommittedDraftItem[]
  readonly history?: readonly M2HistoryEntry[]
}

type DateFilterValue = null | 'all-time' | 'recent' | string // string = YYYY-MM-DD

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function parseDateAndTime(raw: string | undefined, fallbackDate: Date): {
  readonly isoDate: string
  readonly timeLabel: string
} {
  if (raw) {
    const isoMatch = raw.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s](\d{1,2}):(\d{2}))?/)
    if (isoMatch) {
      return {
        isoDate: `${isoMatch[1]}-${pad2(Number(isoMatch[2]))}-${pad2(Number(isoMatch[3]))}`,
        timeLabel:
          isoMatch[4] && isoMatch[5]
            ? `${pad2(Number(isoMatch[4]))}:${isoMatch[5]}`
            : '00:00',
      }
    }
    const timeOnly = raw.match(/(\d{1,2}):(\d{2})/)
    if (timeOnly) {
      return {
        isoDate: toIsoDate(fallbackDate),
        timeLabel: `${pad2(Number(timeOnly[1]))}:${timeOnly[2]}`,
      }
    }
  }
  return {
    isoDate: toIsoDate(fallbackDate),
    timeLabel: `${pad2(fallbackDate.getHours())}:${pad2(fallbackDate.getMinutes())}`,
  }
}

/**
 * Builds deduplicated history version entries for the minimalist Export History Modal
 * from formal versions, uncommitted drafts, M2 event history, or current working revision.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function buildExportHistoryVersions(params: {
  readonly formalVersions?: readonly M3FormalVersionItem[]
  readonly uncommittedDrafts?: readonly M3UncommittedDraftItem[]
  readonly history?: readonly M2HistoryEntry[]
  readonly baseRevision?: string | null
  readonly draftRevision?: string | null
  readonly projectName: string
}): readonly ExportHistoryVersionItem[] {
  const now = new Date()
  const items: ExportHistoryVersionItem[] = []
  const seen = new Set<string>()

  for (const draft of params.uncommittedDrafts ?? []) {
    if (seen.has(draft.draftRevision)) continue
    seen.add(draft.draftRevision)
    const { isoDate, timeLabel } = parseDateAndTime(draft.updatedAtLabel, now)
    items.push({
      id: draft.draftRevision,
      revision: draft.draftRevision,
      title: draft.summary || `未提交草稿 ${draft.draftRevision}`,
      isoDate,
      timeLabel,
      isDraft: true,
      files: ['STEP', 'DWG', 'HTML'],
    })
  }

  for (const ver of params.formalVersions ?? []) {
    if (seen.has(ver.revision)) continue
    seen.add(ver.revision)
    const { isoDate, timeLabel } = parseDateAndTime(ver.committedAtLabel, now)
    items.push({
      id: ver.revision,
      revision: ver.revision,
      title: ver.summary || `正式版本 ${ver.revision}`,
      isoDate,
      timeLabel,
      isDraft: false,
      files: ['STEP', 'DWG', 'PDF', 'JSON'],
    })
  }

  for (const entry of params.history ?? []) {
    if (entry.isLateStale || entry.status === 'failed' || !entry.revision) continue
    if (seen.has(entry.revision)) continue
    seen.add(entry.revision)
    const { isoDate, timeLabel } = parseDateAndTime(undefined, now)
    items.push({
      id: entry.revision,
      revision: entry.revision,
      title: entry.title || entry.detail || `修订 ${entry.revision}`,
      isoDate,
      timeLabel,
      isDraft: /^draft/i.test(entry.revision),
      files: ['STEP', 'DWG', 'PDF'],
    })
  }

  if (items.length === 0) {
    const activeRev = params.draftRevision ?? params.baseRevision ?? 'v1.0.0'
    items.push({
      id: activeRev,
      revision: activeRev,
      title: `${params.projectName} · 当前工作版本`,
      isoDate: toIsoDate(now),
      timeLabel: `${pad2(now.getHours())}:${pad2(now.getMinutes())}`,
      isDraft: Boolean(params.draftRevision),
      files: ['STEP', 'DWG', 'PDF', 'HTML'],
    })
  }

  return items
}

const EXPORT_MENU_OPTIONS: readonly {
  readonly id: 'bundle' | ReportExportFormat
  readonly label: string
  readonly ext: string
  readonly testId: string
  readonly bold?: boolean
}[] = [
  { id: 'bundle', label: '全部打包导出', ext: '.zip', testId: 'topbar-export-bundle-zip', bold: true },
  { id: 'html', label: '导出离线报告', ext: '.html', testId: 'topbar-export-report-html' },
  { id: 'pdf', label: '导出工程图 / 报告', ext: '.pdf', testId: 'topbar-export-report-pdf' },
  { id: 'csv', label: '导出尺寸链数据', ext: '.csv', testId: 'topbar-export-report-csv' },
  { id: 'json', label: '导出审计数据', ext: '.json', testId: 'topbar-export-report-json' },
]

/**
 * Minimalist "导出历史版本" modal:
 * - Zero redundant subtitles / helper text around header, list, or right rail
 * - Top-right Date Picker with calendar dots, presets, and clear button
 * - Right-side always-visible vertical version Scroll Area synced with center strips
 * - Center horizontal version strip cards
 * - Bottom-right Export button with embedded Dropdown Menu (zip bundle + formats)
 */
export function ExportHistoryModal({
  open,
  onClose,
  reportExport,
  formalVersions,
  uncommittedDrafts,
  history,
}: ExportHistoryModalProps) {
  const versions = useMemo(
    () =>
      buildExportHistoryVersions({
        formalVersions,
        uncommittedDrafts,
        history,
        baseRevision: reportExport.baseRevision,
        draftRevision: reportExport.draftRevision,
        projectName: reportExport.projectName,
      }),
    [
      formalVersions,
      uncommittedDrafts,
      history,
      reportExport.baseRevision,
      reportExport.draftRevision,
      reportExport.projectName,
    ],
  )

  const [selectedVersionId, setSelectedVersionId] = useState<string>(versions[0]?.id ?? '')
  const [scrollRequest, setScrollRequest] = useState<{ readonly id: string; readonly nonce: number } | null>(null)
  const [activeDateFilter, setActiveDateFilter] = useState<DateFilterValue>(null)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [exportDropdownOpen, setExportDropdownOpen] = useState(false)
  const [exportingId, setExportingId] = useState<string | null>(null)

  const defaultMonth = useMemo(() => {
    const first = versions[0]?.isoDate
    if (first) {
      const [y, m] = first.split('-').map(Number)
      if (Number.isFinite(y) && Number.isFinite(m)) {
        return { year: y, month: m - 1 }
      }
    }
    const now = new Date()
    return { year: now.getFullYear(), month: now.getMonth() }
  }, [versions])

  const [calMonth, setCalMonth] = useState<{ readonly year: number; readonly month: number }>(
    defaultMonth,
  )

  const centerListRef = useRef<HTMLDivElement | null>(null)

  const filteredVersions = useMemo(() => {
    let list = [...versions]
    if (activeDateFilter === 'recent') {
      const uniqueDates = Array.from(new Set(versions.map((v) => v.isoDate)))
        .sort((a, b) => b.localeCompare(a))
        .slice(0, 3)
      const recentSet = new Set(uniqueDates)
      list = list.filter((v) => recentSet.has(v.isoDate))
    } else if (activeDateFilter && activeDateFilter !== 'all-time') {
      list = list.filter((v) => v.isoDate === activeDateFilter)
    }
    if (activeDateFilter) {
      list.sort((a, b) => `${b.isoDate} ${b.timeLabel}`.localeCompare(`${a.isoDate} ${a.timeLabel}`))
    }
    return list
  }, [versions, activeDateFilter])

  const effectiveSelectedId = useMemo(() => {
    if (filteredVersions.some((v) => v.id === selectedVersionId)) {
      return selectedVersionId
    }
    return filteredVersions[0]?.id ?? ''
  }, [filteredVersions, selectedVersionId])

  const selectedVersion = useMemo(
    () => filteredVersions.find((v) => v.id === effectiveSelectedId) ?? null,
    [filteredVersions, effectiveSelectedId],
  )

  const datesWithVersions = useMemo(() => new Set(versions.map((v) => v.isoDate)), [versions])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (calendarOpen) {
          setCalendarOpen(false)
        } else if (exportDropdownOpen) {
          setExportDropdownOpen(false)
        } else {
          onClose()
        }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, calendarOpen, exportDropdownOpen, onClose])

  useEffect(() => {
    if (!scrollRequest || !centerListRef.current) return
    const target = centerListRef.current.querySelector<HTMLElement>(
      `[data-ver-id="${typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(scrollRequest.id) : scrollRequest.id}"]`,
    )
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [scrollRequest])

  if (!open) return null

  const daysInMonth = new Date(calMonth.year, calMonth.month + 1, 0).getDate()
  const firstWeekday = new Date(calMonth.year, calMonth.month, 1).getDay()
  const calendarCells: Array<number | null> = []
  for (let i = 0; i < firstWeekday; i += 1) calendarCells.push(null)
  for (let d = 1; d <= daysInMonth; d += 1) calendarCells.push(d)

  const dateTriggerLabel = !activeDateFilter
    ? '选择日期'
    : activeDateFilter === 'all-time'
      ? '按时间全部'
      : activeDateFilter === 'recent'
        ? '近 3 天'
        : activeDateFilter

  const handlePickVersion = (id: string, scrollCenter: boolean) => {
    setSelectedVersionId(id)
    if (scrollCenter) {
      setScrollRequest((prev) => ({ id, nonce: (prev?.nonce ?? 0) + 1 }))
    }
  }

  const handleRunExport = async (optionId: 'bundle' | ReportExportFormat) => {
    if (!selectedVersion || exportingId) return
    setExportingId(optionId)
    setExportDropdownOpen(false)

    const formatToRun: ReportExportFormat = optionId === 'bundle' ? 'json' : optionId
    const outcome = await executeSimulationReportExport({
      transport: reportExport.transport,
      projectId: reportExport.projectId,
      projectName: reportExport.projectName,
      format: formatToRun,
      revision: selectedVersion.revision,
      isDraft: selectedVersion.isDraft,
      checksetFingerprint: reportExport.checksetFingerprint ?? 'fp-local',
      seed: reportExport.seed,
      simulationResult: reportExport.simulationResult,
      assembly3d: reportExport.assembly3d,
      captureSnapshots: reportExport.captureSnapshots,
    })

    setExportingId(null)
    const msg =
      optionId === 'bundle' && outcome.ok
        ? `已打包导出 ${selectedVersion.revision}（.zip 归档清单） · ${outcome.message}`
        : outcome.message
    reportExport.onExportComplete?.(msg)
    onClose()
  }

  return (
    <div
      className="pa-export-modal-backdrop"
      data-testid="export-history-modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="pa-export-modal"
        role="dialog"
        aria-modal="true"
        aria-label="导出历史版本"
        data-testid="export-history-modal"
      >
        <div className="pa-em-header">
          <h2 className="pa-em-title">导出历史版本</h2>
          <div className="pa-em-date-wrap">
            {activeDateFilter ? (
              <button
                type="button"
                className="pa-em-clear-date"
                data-testid="export-date-clear-btn"
                aria-label="清除日期筛选"
                onClick={() => {
                  setActiveDateFilter(null)
                  setCalendarOpen(false)
                }}
              >
                ×
              </button>
            ) : null}
            <button
              type="button"
              className={`pa-em-date-trigger ${activeDateFilter ? 'has-filter' : ''}`}
              data-testid="export-date-picker-trigger"
              aria-expanded={calendarOpen}
              onClick={() => {
                setExportDropdownOpen(false)
                setCalendarOpen((prev) => !prev)
              }}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <rect x="3" y="4" width="18" height="18" rx="2" />
                <line x1="16" y1="2" x2="16" y2="6" />
                <line x1="8" y1="2" x2="8" y2="6" />
                <line x1="3" y1="10" x2="21" y2="10" />
              </svg>
              <span>{dateTriggerLabel}</span>
              <span aria-hidden="true">▾</span>
            </button>

            {calendarOpen ? (
              <div
                className="pa-em-calendar"
                role="dialog"
                aria-label="按日期筛选历史版本"
                data-testid="export-date-calendar"
              >
                <div className="pa-em-cal-head">
                  <button
                    type="button"
                    className="pa-em-cal-nav"
                    aria-label="上个月"
                    onClick={() =>
                      setCalMonth((prev) =>
                        prev.month === 0
                          ? { year: prev.year - 1, month: 11 }
                          : { year: prev.year, month: prev.month - 1 },
                      )
                    }
                  >
                    ‹
                  </button>
                  <span className="pa-em-cal-month">
                    {calMonth.year} 年 {calMonth.month + 1} 月
                  </span>
                  <button
                    type="button"
                    className="pa-em-cal-nav"
                    aria-label="下个月"
                    onClick={() =>
                      setCalMonth((prev) =>
                        prev.month === 11
                          ? { year: prev.year + 1, month: 0 }
                          : { year: prev.year, month: prev.month + 1 },
                      )
                    }
                  >
                    ›
                  </button>
                </div>

                <div className="pa-em-cal-presets">
                  <button
                    type="button"
                    data-testid="export-date-preset-all"
                    className={`pa-em-cal-preset ${activeDateFilter === 'all-time' ? 'active' : ''}`}
                    onClick={() => {
                      setActiveDateFilter('all-time')
                      setCalendarOpen(false)
                    }}
                  >
                    按时间全部
                  </button>
                  <button
                    type="button"
                    data-testid="export-date-preset-recent"
                    className={`pa-em-cal-preset ${activeDateFilter === 'recent' ? 'active' : ''}`}
                    onClick={() => {
                      setActiveDateFilter('recent')
                      setCalendarOpen(false)
                    }}
                  >
                    近 3 天
                  </button>
                </div>

                <div className="pa-em-cal-weekdays">
                  <span>日</span>
                  <span>一</span>
                  <span>二</span>
                  <span>三</span>
                  <span>四</span>
                  <span>五</span>
                  <span>六</span>
                </div>

                <div className="pa-em-cal-grid">
                  {calendarCells.map((day, idx) => {
                    if (day === null) {
                      return <span key={`empty-${idx}`} className="pa-em-cal-empty" />
                    }
                    const iso = `${calMonth.year}-${pad2(calMonth.month + 1)}-${pad2(day)}`
                    const hasData = datesWithVersions.has(iso)
                    const isSelected = activeDateFilter === iso
                    return (
                      <button
                        key={iso}
                        type="button"
                        data-testid={`export-cal-day-${iso}`}
                        data-has-version={hasData ? 'true' : 'false'}
                        className={`pa-em-cal-day ${hasData ? 'has-data' : 'no-data'} ${isSelected ? 'selected' : ''}`}
                        onClick={() => {
                          setActiveDateFilter(iso)
                          setCalendarOpen(false)
                        }}
                      >
                        <span>{day}</span>
                        {hasData ? <span className="pa-em-cal-dot" aria-hidden="true" /> : null}
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="pa-em-body">
          <div ref={centerListRef} className="pa-em-center" data-testid="export-version-strip-list">
            {filteredVersions.length === 0 ? (
              <div className="pa-em-empty">该日期暂无历史版本</div>
            ) : (
              filteredVersions.map((ver) => {
                const isSelected = ver.id === effectiveSelectedId
                return (
                  <button
                    key={ver.id}
                    type="button"
                    data-ver-id={ver.id}
                    data-testid={`export-version-strip-${ver.id}`}
                    data-selected={isSelected ? 'true' : 'false'}
                    className={`pa-em-strip ${isSelected ? 'selected' : ''}`}
                    onClick={() => handlePickVersion(ver.id, false)}
                  >
                    <span className="pa-em-vtag pa-mono">{ver.revision}</span>
                    <span className="pa-em-vinfo">
                      <span className="pa-em-vtitle">{ver.title}</span>
                      <span className="pa-em-vmeta pa-mono">
                        {ver.isoDate} {ver.timeLabel}
                      </span>
                    </span>
                    <span className="pa-em-vfiles">
                      {ver.files.map((chip) => (
                        <span key={`${ver.id}-${chip}`} className="pa-em-fchip pa-mono">
                          {chip}
                        </span>
                      ))}
                    </span>
                  </button>
                )
              })
            )}
          </div>

          <aside
            className="pa-em-rail"
            aria-label="版本号快速索引"
            data-testid="export-version-rail"
          >
            {filteredVersions.map((ver) => {
              const isSelected = ver.id === effectiveSelectedId
              return (
                <button
                  key={`rail-${ver.id}`}
                  type="button"
                  data-testid={`export-version-rail-${ver.id}`}
                  data-selected={isSelected ? 'true' : 'false'}
                  className={`pa-em-rail-item ${isSelected ? 'selected' : ''}`}
                  onClick={() => handlePickVersion(ver.id, true)}
                >
                  <span className="pa-em-rail-code pa-mono">{ver.revision}</span>
                  <span className="pa-em-rail-dt pa-mono">{ver.isoDate.slice(5)}</span>
                </button>
              )
            })}
          </aside>
        </div>

        <div className="pa-em-footer">
          <button
            type="button"
            className="pa-em-cancel"
            data-testid="export-modal-cancel-btn"
            onClick={onClose}
          >
            取消
          </button>

          <div className="pa-em-dd-wrap">
            <button
              type="button"
              className="pa-em-export-btn"
              data-testid="export-action-dropdown-btn"
              disabled={!selectedVersion || exportingId !== null}
              aria-haspopup="menu"
              aria-expanded={exportDropdownOpen}
              onClick={() => {
                setCalendarOpen(false)
                setExportDropdownOpen((prev) => !prev)
              }}
            >
              <span>
                {exportingId
                  ? '正在导出…'
                  : selectedVersion
                    ? `导出 ${selectedVersion.revision}`
                    : '导出'}
              </span>
              <span aria-hidden="true">▾</span>
            </button>

            {exportDropdownOpen ? (
              <div
                className="pa-em-dropdown"
                role="menu"
                aria-label="选择导出格式"
                data-testid="export-format-dropdown-menu"
              >
                {EXPORT_MENU_OPTIONS.map((opt, idx) => (
                  <div key={opt.id}>
                    {idx === 1 ? <div className="pa-em-dd-sep" role="separator" /> : null}
                    <button
                      type="button"
                      role="menuitem"
                      data-testid={opt.testId}
                      className={`pa-em-dd-opt ${opt.bold ? 'bold' : ''}`}
                      disabled={exportingId !== null}
                      onClick={() => void handleRunExport(opt.id)}
                    >
                      <span>{opt.label}</span>
                      <span className="pa-mono">{opt.ext}</span>
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}
