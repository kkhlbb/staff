// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElectronTransport } from '../../transport/electronTransport'
import type { ExportSimulationReportRequest, Transport } from '../../transport/types'
import { buildAntiOccludedDrawingPlan, rectsOverlap } from './drawingAnnotationLayout'
import { computeAntiOverlapOffsets } from './gdt3dMath'
import type { M2CheckItem, M2DrawingAnnotationItem, M2DrawingVector, M2RequirementItem } from './m2WorkbenchBridge'
import { ProjectAgentM1Workbench } from './ProjectAgentM1Workbench'
import type { WindowChromeInfo } from './workbenchTheme'

type MockDesktopWindow = Omit<Window, 'cunlianDesktop'> & {
  cunlianDesktop?: {
    windowChrome?: WindowChromeInfo
    setTitleBarTheme?: (theme: 'dark' | 'light') => Promise<{ ok: true }>
  }
}

const DENSE_DRAWING_VECTOR: M2DrawingVector = {
  revision: 'v2.4.0',
  unit: 'mm',
  displayDecimals: 1,
  views: [
    {
      id: 'front',
      title: '主视图',
      size: [180, 70],
      lines: [
        { x1: 0, y1: 0, x2: 180, y2: 0 },
        { x1: 180, y1: 0, x2: 180, y2: 70 },
        { x1: 180, y1: 70, x2: 0, y2: 70 },
        { x1: 0, y1: 70, x2: 0, y2: 0 },
      ],
      circles: [{ cx: 50, cy: 35, r: 10 }],
      hiddenLines: [],
    },
    {
      id: 'side',
      title: '侧视图',
      size: [50, 70],
      lines: [
        { x1: 0, y1: 0, x2: 50, y2: 0 },
        { x1: 50, y1: 0, x2: 50, y2: 70 },
        { x1: 50, y1: 70, x2: 0, y2: 70 },
        { x1: 0, y1: 70, x2: 0, y2: 0 },
      ],
      circles: [],
      hiddenLines: [],
    },
  ],
  annotations: [
    {
      annotationId: 'a1',
      view: 'front',
      label: '总长',
      valueText: '180.0 ±0.05',
      side: 'above',
      lane: 0,
      witnesses: [
        [0, 70],
        [180, 70],
      ],
    },
    {
      annotationId: 'a2',
      view: 'front',
      label: '左轴颈',
      valueText: '50.0',
      side: 'above',
      lane: 0,
      witnesses: [
        [0, 70],
        [50, 70],
      ],
    },
    {
      annotationId: 'a3',
      view: 'front',
      label: '中段主轴',
      valueText: '82.0',
      side: 'above',
      lane: 0,
      witnesses: [
        [50, 70],
        [132, 70],
      ],
    },
    {
      annotationId: 'a4',
      view: 'front',
      label: '右轴颈',
      valueText: '48.0',
      side: 'below',
      lane: 0,
      witnesses: [
        [132, 0],
        [180, 0],
      ],
    },
    {
      annotationId: 'a5',
      view: 'front',
      label: '键槽 10N9 · Ra1.6',
      valueText: '0.02 A-B',
      side: 'below',
      lane: 0,
      witnesses: [
        [60, 0],
        [140, 0],
      ],
    },
    {
      annotationId: 'a6',
      view: 'front',
      label: '轴承位 φ35H7',
      valueText: '+0.014',
      side: 'left',
      lane: 0,
      witnesses: [
        [0, 15],
        [0, 55],
      ],
    },
  ],
}

const DENSE_ANNOTATIONS: readonly M2DrawingAnnotationItem[] = (
  DENSE_DRAWING_VECTOR.annotations ?? []
).map((a) => ({
  annotationId: a.annotationId,
  label: a.label ?? a.annotationId,
  valueText: a.valueText ?? '',
  view: a.view,
  linkedFeatureIds: [],
}))

describe('寸链前端 UI 全面优化 5 项专项验收', () => {
  afterEach(() => {
    delete (window as MockDesktopWindow).cunlianDesktop
    vi.restoreAllMocks()
  })

  it('1. 视图铺满 + 移除并排展示 + 独立对比窗口拉出、拖动、互换与一键归位', async () => {
    const user = userEvent.setup()
    render(
      <ProjectAgentM1Workbench
        bridge={{}}
        initialShowOnboarding={false}
        initialViewMode="model"
        initialDraftRevision="draft-4"
        initialPreviewSnapshot={{
          currentRevision: 'draft-4',
          model: { status: 'ready', revision: 'draft-4', revisionOrder: 4, isDraft: true, fingerprint: 'fp-4' },
          drawing: { status: 'ready', revision: 'draft-4', revisionOrder: 4, isDraft: true, fingerprint: 'fp-4' },
          drawingVector: DENSE_DRAWING_VECTOR,
          annotations: DENSE_ANNOTATIONS,
        }}
      />,
    )

    // 顶栏已彻底移除「并排」标签，仅保留「模型」与「工程图」
    const viewTabs = screen.getByRole('tablist', { name: '中央画布视图切换' })
    expect(within(viewTabs).getByRole('tab', { name: '模型' })).toBeInTheDocument()
    expect(within(viewTabs).getByRole('tab', { name: '工程图' })).toBeInTheDocument()
    expect(within(viewTabs).queryByRole('tab', { name: /并排/ })).not.toBeInTheDocument()

    // 点击「拉出工程图窗口对比」弹出可拖动独立对比窗
    const popoutBtn = screen.getByTestId('popout-compare-btn')
    expect(popoutBtn).toHaveTextContent('拉出工程图窗口对比')
    await user.click(popoutBtn)

    const floatingWin = screen.getByTestId('floating-compare-window')
    expect(floatingWin).toHaveAttribute('data-floating-view', 'drawing')
    expect(within(floatingWin).getByTestId('m2-drawing-svg')).toHaveAttribute(
      'preserveAspectRatio',
      'xMidYMid meet',
    )

    // 拖动标题栏更新浮动窗口坐标
    const dragHandle = screen.getByTestId('floating-compare-drag-handle')
    fireEvent.pointerDown(dragHandle, { button: 0, clientX: 50, clientY: 50 })
    fireEvent.pointerMove(window, { clientX: 130, clientY: 95 })
    fireEvent.pointerUp(window)
    expect(floatingWin.style.left).toBe('100px')
    expect(floatingWin.style.top).toBe('93px')

    // 点击「互换」主画布切为工程图，独立窗口切为 3D 模型
    await user.click(screen.getByTestId('floating-compare-swap-btn'))
    expect(screen.getByLabelText('中央画布')).toHaveAttribute('data-effective-view', 'drawing')
    expect(screen.getByTestId('floating-compare-window')).toHaveAttribute('data-floating-view', 'model')

    // 一键归位关闭独立窗口
    await user.click(screen.getByTestId('floating-compare-dock-btn'))
    expect(screen.queryByTestId('floating-compare-window')).not.toBeInTheDocument()
  })

  it('2. 工程图 2D 标注与 3D GD&T 标签防遮挡算法确保零重叠且避开视图与图例', () => {
    // 2D 工程图密集同侧标注碰撞检测：所有标注之间、标注与视图外框、标注与图例均零重叠
    const plan = buildAntiOccludedDrawingPlan(DENSE_DRAWING_VECTOR, DENSE_ANNOTATIONS, 2.4)
    expect(plan.annotations).toHaveLength(DENSE_ANNOTATIONS.length)

    for (let i = 0; i < plan.annotations.length; i += 1) {
      const a = plan.annotations[i]
      // 不与图例重叠
      expect(rectsOverlap(a.labelRect, plan.layout.legendRect, 0)).toBe(false)
      // 不与标题栏重叠
      expect(rectsOverlap(a.labelRect, plan.layout.headerRect, 0)).toBe(false)
      // 不与任意视图轮廓或视图标题重叠
      for (const pv of plan.layout.orderedViews) {
        const viewBox = { x: pv.originX, y: pv.originY, width: pv.width, height: pv.height }
        expect(rectsOverlap(a.labelRect, viewBox, 0)).toBe(false)
        expect(rectsOverlap(a.labelRect, pv.titleRect, 0)).toBe(false)
      }
      // 不与任意其他标注文字重叠
      for (let j = i + 1; j < plan.annotations.length; j += 1) {
        const b = plan.annotations[j]
        expect(rectsOverlap(a.labelRect, b.labelRect, 0)).toBe(false)
      }
    }

    // 3D 模型标签防遮挡：密集锚点在边界内避开 HUD 障碍区且彼此零重叠
    const dense3dBoxes = [
      { id: 'g1', anchorX: 150, anchorY: 110, width: 70, height: 20 },
      { id: 'g2', anchorX: 154, anchorY: 112, width: 70, height: 20 },
      { id: 'g3', anchorX: 158, anchorY: 114, width: 70, height: 20 },
      { id: 'g4', anchorX: 146, anchorY: 108, width: 54, height: 18 },
    ]
    const hudObstacles = [
      { x: 0, y: 0, width: 78, height: 24 },
      { x: 214, y: 0, width: 106, height: 28 },
    ]
    const offsets = computeAntiOverlapOffsets(dense3dBoxes, 4, {
      bounds: { minX: 10, minY: 14, maxX: 310, maxY: 206 },
      center: { x: 160, y: 110 },
      obstacles: hudObstacles,
    })

    const resolved = dense3dBoxes.map((b) => ({
      ...b,
      pos: offsets.get(b.id)!,
    }))
    for (let i = 0; i < resolved.length; i += 1) {
      for (let j = i + 1; j < resolved.length; j += 1) {
        const a = resolved[i]
        const b = resolved[j]
        const dx = Math.abs(a.pos.labelX - b.pos.labelX)
        const dy = Math.abs(a.pos.labelY - b.pos.labelY)
        const overlaps = dx < (a.width + b.width) / 2 && dy < (a.height + b.height) / 2
        expect(overlaps).toBe(false)
      }
    }
  })

  it('3. macOS 顶栏整合「导出」入口、移除冗余「本地浏览」并保留交通灯安全边距', () => {
    ;(window as MockDesktopWindow).cunlianDesktop = {
      windowChrome: {
        platform: 'darwin',
        hasCustomTitlebar: true,
        titlebarHeightPx: 36,
        rightInsetPx: 0,
        leftInsetPx: 72,
      },
    }

    render(<ProjectAgentM1Workbench bridge={{}} initialShowOnboarding={false} />)

    const topbar = screen.getByTestId('workbench-topbar')
    expect(topbar).toHaveAttribute('data-platform', 'darwin')
    expect(within(topbar).getByTestId('titlebar-left-inset')).toBeInTheDocument()

    expect(within(topbar).queryByTestId('topbar-local-browse-btn')).not.toBeInTheDocument()
    const exportBtn = within(topbar).getByTestId('topbar-export-btn')
    expect(exportBtn).toHaveTextContent('导出')
  })

  it('4. 右侧移除「历史」并收进极简「导出历史版本」弹窗（Date Picker + 右侧版本号滚动区 + 导出内嵌 Dropdown Menu）', async () => {
    const user = userEvent.setup()
    const exported: ExportSimulationReportRequest[] = []
    const baseTransport = createElectronTransport({ bridge: {} })
    const transport: Transport = {
      ...baseTransport,
      exportSimulationReport: vi.fn(async (req: ExportSimulationReportRequest) => {
        exported.push(req)
        return {
          ok: true as const,
          value: {
            fileName: `export-${req.format}.${req.format}`,
            mimeType: 'application/json' as const,
            sha256: 'deadbeef0000111122223333444455556666777788889999aaaabbbbccccdddd',
            revision: 'v2.4.0',
            checksetFingerprint: 'fp-1',
            content: '{}',
          },
        }
      }),
    }

    render(
      <ProjectAgentM1Workbench
        transport={transport}
        initialShowOnboarding={false}
        initialBaseRevision="v2.4.0"
        initialFormalVersions={[
          {
            revision: 'v2.4.0',
            summary: '最终公差校核通过 · 阶梯轴配合面定版',
            committedAtLabel: '2026-11-29 00:38',
            isCurrent: true,
          },
          {
            revision: 'v2.3.0',
            summary: '更新键槽宽度公差链计算结果',
            committedAtLabel: '2026-11-28 16:20',
            isCurrent: false,
          },
        ]}
      />,
    )

    // 右侧栏统一为「对话 / 检查 / 历史」，无旧版独立「活动」标签
    const sidebarTabs = screen.getByRole('tablist', { name: '侧栏功能切换' })
    expect(within(sidebarTabs).getByRole('tab', { name: '对话' })).toBeInTheDocument()
    expect(within(sidebarTabs).queryByRole('tab', { name: '活动' })).not.toBeInTheDocument()
    expect(within(sidebarTabs).getByRole('tab', { name: '历史' })).toBeInTheDocument()

    // 点击顶栏「导出」打开极简弹窗
    await user.click(screen.getByTestId('topbar-export-btn'))
    const modal = screen.getByTestId('export-history-modal')
    expect(within(modal).getByRole('heading', { name: '导出历史版本' })).toBeInTheDocument()

    // 右侧版本号滚动区默认显示并与中间长条列表双向联动
    const rail = within(modal).getByTestId('export-version-rail')
    expect(within(rail).getByTestId('export-version-rail-v2.4.0')).toHaveAttribute('data-selected', 'true')
    await user.click(within(rail).getByTestId('export-version-rail-v2.3.0'))
    expect(within(modal).getByTestId('export-version-strip-v2.3.0')).toHaveAttribute('data-selected', 'true')
    expect(within(modal).getByTestId('export-action-dropdown-btn')).toHaveTextContent('导出 v2.3.0')

    // 右上角 Date Picker 筛选指定日期 + 清除筛选恢复全部
    await user.click(within(modal).getByTestId('export-date-picker-trigger'))
    const calendar = within(modal).getByTestId('export-date-calendar')
    await user.click(within(calendar).getByTestId('export-cal-day-2026-11-29'))
    expect(within(modal).getByTestId('export-version-strip-v2.4.0')).toBeInTheDocument()
    expect(within(modal).queryByTestId('export-version-strip-v2.3.0')).not.toBeInTheDocument()

    await user.click(within(modal).getByTestId('export-date-clear-btn'))
    expect(within(modal).getByTestId('export-version-strip-v2.3.0')).toBeInTheDocument()

    // 右下角「导出」按钮内嵌 Dropdown Menu，包含打包 (.zip) 与各导出格式
    await user.click(within(modal).getByTestId('export-action-dropdown-btn'))
    const dd = within(modal).getByTestId('export-format-dropdown-menu')
    expect(within(dd).getByTestId('topbar-export-bundle-zip')).toHaveTextContent('全部打包导出')
    expect(within(dd).getByTestId('topbar-export-report-pdf')).toBeInTheDocument()
    await user.click(within(dd).getByTestId('topbar-export-bundle-zip'))

    await waitFor(() => {
      expect(exported).toHaveLength(1)
    })
    expect(screen.queryByTestId('export-history-modal')).not.toBeInTheDocument()
  })

  it('5. 「要求」与「检查」合并为「审查」：已通过任务卡默认收纳，其他类型任务卡直接弹出', async () => {
    const user = userEvent.setup()
    const submitM2Clarification = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        targetId: 'req-clarify-1',
        accepted: true,
        updatedInterpretation: '采用 GB/T 1804-m',
        message: '已记录澄清结果',
      },
    })

    const requirements: readonly M2RequirementItem[] = [
      {
        requirementId: 'req-pass-1',
        title: '基准面 A 平面度要求',
        interpretation: '0.008 mm ≤ 0.015 mm',
        required: true,
        status: 'confirmed',
        anchor: { documentRef: 'tb-1', documentName: '任务书.pdf', page: 1, excerpt: '平面度 0.015' },
        linkedFeatureIds: [],
        linkedAnnotationIds: [],
      },
      {
        requirementId: 'req-clarify-1',
        title: '未注公差等级未明确指定',
        interpretation: '请确认未注线性公差执行标准',
        required: true,
        status: 'needsClarification',
        clarificationReason: 'missing',
        clarificationPrompt: '请指定 GB/T 1804-m 或 ISO 2768-f',
        anchor: { documentRef: 'tb-1', documentName: '任务书.pdf', page: 2, excerpt: '未注公差' },
        linkedFeatureIds: [],
        linkedAnnotationIds: [],
      },
    ]

    const checks: readonly M2CheckItem[] = [
      {
        checkId: 'chk-pass-1',
        requirementId: 'req-pass-1',
        title: '主轴外径 φ40g6 尺寸链校核',
        required: true,
        status: 'pass',
        summary: '封闭环公差满足装配间隙',
        linkedFeatureIds: [],
        linkedAnnotationIds: [],
      },
      {
        checkId: 'chk-fail-1',
        requirementId: 'req-fail-1',
        title: '轴承位 φ35H7 配合过盈超差',
        required: true,
        status: 'fail',
        summary: '上偏差超出任务书上限 +0.014 mm',
        linkedFeatureIds: [],
        linkedAnnotationIds: [],
      },
      {
        checkId: 'chk-warn-1',
        requirementId: 'req-warn-1',
        title: '端面跳动 0.02 基准待确认',
        required: false,
        status: 'uncovered',
        summary: '需人工复核基准 A-B',
        linkedFeatureIds: [],
        linkedAnnotationIds: [],
      },
      {
        checkId: 'chk-pending-1',
        requirementId: 'req-pending-1',
        title: '键槽对称度与 Ra1.6',
        required: false,
        status: 'checking',
        summary: '正在比对 3D 剖切面与工程图',
        linkedFeatureIds: [],
        linkedAnnotationIds: [],
      },
    ]

    render(
      <ProjectAgentM1Workbench
        bridge={{ submitM2Clarification }}
        initialShowOnboarding={false}
        initialSidebarSection="checks"
        initialPreviewSnapshot={{
          currentRevision: 'draft-4',
          model: { status: 'ready', revision: 'draft-4', revisionOrder: 4, isDraft: true, fingerprint: 'fp-4' },
          drawing: { status: 'ready', revision: 'draft-4', revisionOrder: 4, isDraft: true, fingerprint: 'fp-4' },
          requirements,
          checks,
        }}
      />,
    )

    // 侧栏标签收敛为「对话 / 检查 / 历史」，无独立「要求」或「活动」标签
    const sidebarTabs = screen.getByRole('tablist', { name: '侧栏功能切换' })
    expect(within(sidebarTabs).getByRole('tab', { name: '对话' })).toBeInTheDocument()
    expect(within(sidebarTabs).getByRole('tab', { name: /检查/ })).toBeInTheDocument()
    expect(within(sidebarTabs).getByRole('tab', { name: '历史' })).toBeInTheDocument()
    expect(within(sidebarTabs).queryByRole('tab', { name: '要求' })).not.toBeInTheDocument()
    expect(within(sidebarTabs).queryByRole('tab', { name: '活动' })).not.toBeInTheDocument()

    // 已通过任务卡（2 项）默认收纳折叠，不直接铺开
    expect(screen.getByTestId('review-passed-count')).toHaveTextContent('2')
    expect(screen.queryByTestId('review-passed-list')).not.toBeInTheDocument()
    expect(screen.queryByText('主轴外径 φ40g6 尺寸链校核')).not.toBeInTheDocument()

    // 下方直接展示非通过任务卡（待澄清、未通过、待确认、审查中）
    const activeCards = screen.getByTestId('review-active-cards')
    expect(within(activeCards).getByText('未注公差等级未明确指定')).toBeInTheDocument()
    expect(within(activeCards).getByText('轴承位 φ35H7 配合过盈超差')).toBeInTheDocument()
    expect(within(activeCards).getByText('端面跳动 0.02 基准待确认')).toBeInTheDocument()
    expect(within(activeCards).getByText('键槽对称度与 Ra1.6')).toBeInTheDocument()

    // 保留澄清交互能力
    const clarifyInput = within(activeCards).getByLabelText('回答或纠正 未注公差等级未明确指定')
    await user.type(clarifyInput, '采用 GB/T 1804-m')
    await user.click(within(activeCards).getByRole('button', { name: '提交回答' }))
    expect(submitM2Clarification).toHaveBeenCalledTimes(1)

    // 点击收纳条展开已通过任务卡
    await user.click(screen.getByTestId('review-passed-toggle'))
    const passedList = screen.getByTestId('review-passed-list')
    expect(within(passedList).getByText('主轴外径 φ40g6 尺寸链校核')).toBeInTheDocument()
    expect(within(passedList).getByText('基准面 A 平面度要求')).toBeInTheDocument()
  })
})
