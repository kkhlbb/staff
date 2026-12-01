// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CliAgentInfo, CliChatEvent } from '../../transport/types'
import { ProjectAgentM1Workbench } from './ProjectAgentM1Workbench'

afterEach(() => {
  cleanup()
})

function createMockCliBridge(overrides?: {
  agents?: CliAgentInfo[]
  onEventRef?: { current: ((event: CliChatEvent) => void) | null }
}) {
  const agents: CliAgentInfo[] = overrides?.agents ?? [
    {
      id: 'claude-code',
      label: 'Claude Code',
      installed: true,
      binaryPath: '/usr/local/bin/claude',
      installHint: 'npm i -g @anthropic-ai/claude-code',
    },
    {
      id: 'antigravity',
      label: 'Antigravity',
      installed: true,
      binaryPath: '/usr/local/bin/agy',
      installHint: '安装 Antigravity CLI',
    },
    {
      id: 'codex',
      label: 'Codex',
      installed: true,
      binaryPath: '/usr/local/bin/codex',
      installHint: 'npm i -g @openai/codex',
    },
    {
      id: 'dsh',
      label: 'DSH',
      installed: false,
      binaryPath: null,
      installHint: '请先安装 DSH CLI 并确保 dsh 在 PATH 中',
    },
  ]

  const detectCliAgents = vi.fn().mockResolvedValue(agents)
  const sendCliChat = vi.fn().mockImplementation(async (req: { turnId: string }) => ({
    ok: true as const,
    turnId: req.turnId,
  }))
  const stopCliChat = vi.fn().mockResolvedValue({ ok: true })
  const listeners = new Set<(event: CliChatEvent) => void>()
  const onCliChatEvent = vi.fn((listener: (event: CliChatEvent) => void) => {
    listeners.add(listener)
    if (overrides?.onEventRef) {
      overrides.onEventRef.current = (evt) => {
        for (const cb of listeners) cb(evt)
      }
    }
    return () => {
      listeners.delete(listener)
    }
  })

  const emit = (event: CliChatEvent) => {
    for (const cb of listeners) cb(event)
  }

  return {
    detectCliAgents,
    sendCliChat,
    stopCliChat,
    onCliChatEvent,
    emit,
  }
}

describe('Unified CLI Chat Workflow (对话统一页、引擎切换、任务书拖拽与流式输出)', () => {
  it('(a) 新手向导第 2 步选择 CLI（Antigravity）后无缝进入「对话」页并立即可发消息，侧栏收敛为 对话/检查/历史', async () => {
    const user = userEvent.setup()
    const cliBridge = createMockCliBridge()

    render(
      <ProjectAgentM1Workbench
        bridge={cliBridge}
        initialShowOnboarding={true}
        initialOnboardingStep="project"
      />,
    )

    // Step 1: 新建项目 -> 自动推进到 Step 2
    const newProjectBtn = await screen.findByTestId('onboarding-new-project-btn')
    await user.click(newProjectBtn)

    // Step 2: 看到单一统一本地 Agent 列表（无本地二进制路径、无手工 JSON、无授权状态机），点击 Antigravity 的「使用并进入」
    const unifiedBlock = await screen.findByTestId('onboarding-unified-agents')
    expect(within(unifiedBlock).queryByText('/usr/local/bin/agy')).not.toBeInTheDocument()
    expect(within(unifiedBlock).queryByText('/usr/local/bin/claude')).not.toBeInTheDocument()
    expect(screen.queryByText('其他客户端 / 手动复制 MCP 配置')).not.toBeInTheDocument()
    expect(screen.queryByText('申请原生只读授权')).not.toBeInTheDocument()
    const startAgyBtn = await screen.findByTestId('onboarding-start-cli-antigravity')
    expect(startAgyBtn).toHaveTextContent('使用并进入')
    await user.click(startAgyBtn)

    // 向导已关闭，侧栏收敛为 对话 / 检查 / 历史（无独立「活动」标签）
    expect(screen.queryByTestId('onboarding-wizard-backdrop')).not.toBeInTheDocument()
    const sidebarTabs = screen.getByRole('tablist', { name: '侧栏功能切换' })
    expect(within(sidebarTabs).getByRole('tab', { name: '对话' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(within(sidebarTabs).getByRole('tab', { name: /检查/ })).toBeInTheDocument()
    expect(within(sidebarTabs).getByRole('tab', { name: '历史' })).toBeInTheDocument()
    expect(within(sidebarTabs).queryByRole('tab', { name: '活动' })).not.toBeInTheDocument()

    // 引擎切换器自动选中 antigravity，输入一句话按 Enter 立即调用 sendCliChat
    const engineSelect = screen.getByTestId('chat-engine-select') as HTMLSelectElement
    expect(engineSelect.value).toBe('antigravity')

    const input = screen.getByLabelText('内置对话输入框')
    await user.type(input, '把右孔边距调整到 15 mm{Enter}')

    await waitFor(() => {
      expect(cliBridge.sendCliChat).toHaveBeenCalledTimes(1)
    })
    expect(cliBridge.sendCliChat.mock.calls[0][0]).toMatchObject({
      engineId: 'antigravity',
      prompt: '把右孔边距调整到 15 mm',
    })

    // 也可通过顶部连接浮层快速切换到 Codex
    act(() => {
      cliBridge.emit({
        turnId: cliBridge.sendCliChat.mock.calls[0][0].turnId,
        engineId: 'antigravity',
        type: 'done',
      })
    })
    await user.click(screen.getByTestId('connection-capsule-btn'))
    await user.click(screen.getByTestId('popover-engine-codex'))
    expect((screen.getByTestId('chat-engine-select') as HTMLSelectElement).value).toBe('codex')
  })

  it('(b) 支持拖拽与点击「+ 添加任务书」附加 PDF/STEP，渲染可移除 chip 并将 { name, path, kind } 传入 sendCliChat', async () => {
    const user = userEvent.setup()
    const cliBridge = createMockCliBridge()

    render(
      <ProjectAgentM1Workbench
        bridge={cliBridge}
        initialShowOnboarding={false}
      />,
    )

    await waitFor(() => {
      expect(cliBridge.detectCliAgents).toHaveBeenCalled()
    })
    await waitFor(() => {
      expect((screen.getByTestId('chat-engine-select') as HTMLSelectElement).value).toBe(
        'claude-code',
      )
    })

    // 1. 拖拽 PDF 任务书到对话区：先显示暖陶土虚线高亮，松开后渲染芯片
    const chatPane = screen.getByTestId('unified-chat-pane')
    const pdfFile = new File(['%PDF-1.4'], 'bracket-spec.pdf', { type: 'application/pdf' })
    Object.defineProperty(pdfFile, 'path', { value: '/tmp/bracket-spec.pdf' })

    fireEvent.dragEnter(chatPane, { dataTransfer: { files: [pdfFile] } })
    expect(screen.getByTestId('chat-dropzone-highlight')).toBeInTheDocument()

    fireEvent.drop(chatPane, { dataTransfer: { files: [pdfFile] } })
    expect(screen.queryByTestId('chat-dropzone-highlight')).not.toBeInTheDocument()
    expect(screen.getByText('任务书: bracket-spec.pdf')).toBeInTheDocument()

    // 2. 点击「+ 添加任务书」选择 STEP 文件，再移除 STEP 芯片
    const stepFile = new File(['ISO-10303-21'], 'flange.step', { type: 'application/step' })
    Object.defineProperty(stepFile, 'path', { value: '/tmp/flange.step' })
    const fileInput = screen.getByTestId('chat-file-input') as HTMLInputElement
    fireEvent.change(fileInput, { target: { files: [stepFile] } })
    expect(screen.getByText('模型: flange.step')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '移除附件 flange.step' }))
    expect(screen.queryByText('模型: flange.step')).not.toBeInTheDocument()

    // 3. 发送对话，校验 attachments 携带 { name, path, kind }
    await user.type(screen.getByLabelText('内置对话输入框'), '按任务书生成安装板{Enter}')
    await waitFor(() => {
      expect(cliBridge.sendCliChat).toHaveBeenCalledTimes(1)
    })
    expect(cliBridge.sendCliChat.mock.calls[0][0].attachments).toEqual([
      {
        name: 'bracket-spec.pdf',
        path: '/tmp/bracket-spec.pdf',
        kind: 'taskbook-pdf',
      },
    ])
  })

  it('(c) 流式渲染 text-delta、tool-step、project-updated 触发预览刷新，并支持停止按钮调用 stopCliChat', async () => {
    const user = userEvent.setup()
    const cliBridge = createMockCliBridge()
    const getM2PreviewSnapshot = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        currentRevision: 'draft-9',
        model: { status: 'ready', revision: 'draft-9', revisionOrder: 9, isDraft: true },
        drawing: { status: 'ready', revision: 'draft-9', revisionOrder: 9, isDraft: true },
      },
    })

    render(
      <ProjectAgentM1Workbench
        bridge={{ ...cliBridge, getM2PreviewSnapshot }}
        initialShowOnboarding={false}
      />,
    )

    await waitFor(() => {
      expect((screen.getByTestId('chat-engine-select') as HTMLSelectElement).value).toBe(
        'claude-code',
      )
    })

    // 发送第一轮
    await user.type(screen.getByLabelText('内置对话输入框'), '执行公差校核{Enter}')
    await waitFor(() => {
      expect(cliBridge.sendCliChat).toHaveBeenCalledTimes(1)
    })
    const turn1 = cliBridge.sendCliChat.mock.calls[0][0].turnId as string

    // 流式过程中展示「停止」按钮
    expect(screen.getByRole('button', { name: '停止' })).toBeInTheDocument()

    // 推送 session-id + tool-step + text-delta + project-updated + done
    act(() => {
      cliBridge.emit({
        turnId: turn1,
        engineId: 'claude-code',
        type: 'session-id',
        sessionId: 'sess-claude-01',
      })
      cliBridge.emit({
        turnId: turn1,
        engineId: 'claude-code',
        type: 'tool-step',
        toolName: 'cunlian_stage_change',
        toolStatus: 'running',
        toolSummary: '正在更新右孔边距参数',
      })
      cliBridge.emit({
        turnId: turn1,
        engineId: 'claude-code',
        type: 'tool-step',
        toolName: 'cunlian_stage_change',
        toolStatus: 'done',
        toolSummary: '已暂存草稿 draft-9',
      })
      cliBridge.emit({
        turnId: turn1,
        engineId: 'claude-code',
        type: 'text-delta',
        text: '已完成公差校核，',
      })
      cliBridge.emit({
        turnId: turn1,
        engineId: 'claude-code',
        type: 'text-delta',
        text: '右孔边距符合要求。',
      })
      cliBridge.emit({
        turnId: turn1,
        engineId: 'claude-code',
        type: 'project-updated',
      })
      cliBridge.emit({
        turnId: turn1,
        engineId: 'claude-code',
        type: 'done',
      })
    })

    expect(screen.getByText('已完成公差校核，右孔边距符合要求。')).toBeInTheDocument()
    expect(screen.getByText('cunlian_stage_change')).toBeInTheDocument()
    expect(screen.getByText('已暂存草稿 draft-9')).toBeInTheDocument()
    await waitFor(() => {
      expect(getM2PreviewSnapshot).toHaveBeenCalled()
    })

    // 发送第二轮：复用 sessionId，并点击「停止」触发 stopCliChat
    await user.type(screen.getByLabelText('内置对话输入框'), '继续优化倒角{Enter}')
    await waitFor(() => {
      expect(cliBridge.sendCliChat).toHaveBeenCalledTimes(2)
    })
    const turn2 = cliBridge.sendCliChat.mock.calls[1][0].turnId as string
    expect(cliBridge.sendCliChat.mock.calls[1][0].sessionId).toBe('sess-claude-01')

    await user.click(screen.getByRole('button', { name: '停止' }))
    expect(cliBridge.stopCliChat).toHaveBeenCalledWith(turn2)
    expect(screen.queryByRole('button', { name: '停止' })).not.toBeInTheDocument()
  })

  it('(d) 切换未安装 CLI 显示清晰提示、切换回模型 API 传递文件附件，且被动外部 MCP 活动内联渲染于「对话」时间线', async () => {
    const user = userEvent.setup()
    const cliBridge = createMockCliBridge()
    const testM1ModelApiConnection = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        availableModels: ['deepseek-chat'],
        selectedModel: 'deepseek-chat',
        toolCallSupported: true,
        toolRoundTripPassed: true,
        toolRoundTripName: 'get_project_context',
      },
    })
    const sendM1ChatMessage = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        messageId: 'msg-api-1',
        reply: '模型 API 已读取任务书并回复。',
      },
    })

    render(
      <ProjectAgentM1Workbench
        bridge={{ ...cliBridge, testM1ModelApiConnection, sendM1ChatMessage }}
        initialShowOnboarding={true}
        initialOnboardingStep="connect"
        initialActivities={[
          {
            taskId: 'ext-task-1',
            projectId: 'proj-plate-01',
            status: 'running',
            title: 'Cursor MCP 外部更新安装板厚度',
            lastStep: '正在写入 8mm 厚度草稿',
            draftRevision: 'draft-2',
          },
        ]}
      />,
    )

    // 在 Onboarding Step 2 完成模型 API 真实工具往返测试并进入统一「对话」页
    await user.click(screen.getByRole('tab', { name: /内置模型 API/ }))
    await user.type(screen.getByLabelText('密钥'), 'sk-test-unified')
    await user.click(screen.getByRole('button', { name: '测试连接' }))
    await waitFor(() => {
      expect(testM1ModelApiConnection).toHaveBeenCalledTimes(1)
    })
    await user.click(screen.getByRole('button', { name: '开始建模' }))

    // 被动外部 MCP 活动内联渲染在统一「对话」页中，无独立「活动」页签
    const inlineExt = screen.getByTestId('inline-external-activities')
    expect(within(inlineExt).getByText('Cursor MCP 外部更新安装板厚度')).toBeInTheDocument()

    // 切换到未安装的 DSH CLI：显示清晰安装提示并禁用输入
    const engineSelect = screen.getByTestId('chat-engine-select') as HTMLSelectElement
    expect(engineSelect.value).toBe('model-api')
    await user.selectOptions(engineSelect, 'dsh')
    expect(screen.getByTestId('cli-uninstalled-hint')).toHaveTextContent('DSH 未安装')
    expect(screen.getByLabelText('内置对话输入框')).toBeDisabled()

    // 切回 model-api，附加任务书 PDF 并发送，校验 sendM1ChatMessage 收到 fileAttachments
    await user.selectOptions(engineSelect, 'model-api')
    const pdfFile = new File(['%PDF'], 'spec-v2.pdf', { type: 'application/pdf' })
    Object.defineProperty(pdfFile, 'path', { value: '/tmp/spec-v2.pdf' })
    fireEvent.change(screen.getByTestId('chat-file-input'), {
      target: { files: [pdfFile] },
    })

    await user.type(screen.getByLabelText('内置对话输入框'), '检查任务书要求{Enter}')
    await waitFor(() => {
      expect(sendM1ChatMessage).toHaveBeenCalledTimes(1)
    })
    expect(sendM1ChatMessage.mock.calls[0][0].fileAttachments).toEqual([
      { name: 'spec-v2.pdf', path: '/tmp/spec-v2.pdf', kind: 'taskbook-pdf' },
    ])
    expect(await screen.findByText('模型 API 已读取任务书并回复。')).toBeInTheDocument()
  })
})
