// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectAgentM1Workbench } from './ProjectAgentM1Workbench'
import type {
  M1ConnectionUxBridge,
  M1DetectLocalAgentsResult,
  M1WorkbenchBridge,
  M1WorkbenchBridgeResult,
} from './m1WorkbenchBridge'

type TestWorkbenchBridge = M1WorkbenchBridge & M1ConnectionUxBridge

describe('UX-CONN-FE-01 零手动配置连接体验', () => {
  afterEach(() => {
    vi.useRealTimers()
    delete (window as { cunlian?: unknown }).cunlian
  })

  it('本地 Agent 统一列表仅展示已检测/已就绪的 CLI，隐藏未安装项及本地路径/备份/JSON/授权块', async () => {
    const user = userEvent.setup()
    const detectSpy = vi.fn(
      async (): Promise<M1WorkbenchBridgeResult<M1DetectLocalAgentsResult>> => ({
        ok: true,
        value: {
          agents: [
            {
              id: 'windsurf',
              name: 'Windsurf',
              detected: false,
              configured: false,
              method: 'config-file',
              configPath: null,
            },
            {
              id: 'claude-code',
              name: 'Claude Code',
              detected: true,
              configured: true,
              method: 'cli',
              configPath: '/Users/demo/.claude.json',
            },
            {
              id: 'cursor',
              name: 'Cursor',
              detected: true,
              configured: false,
              method: 'config-file',
              configPath: '/Users/demo/.cursor/mcp.json',
            },
          ],
        },
      }),
    )
    const registerSpy = vi.fn(async ({ agentId }: { agentId: string }) => ({
      ok: true as const,
      value: {
        agentId: agentId as 'cursor',
        name: 'Cursor',
        configured: true as const,
        method: 'config-file' as const,
        configPath: '/Users/demo/.cursor/mcp.json',
        backupPath: '/Users/demo/.cursor/mcp.json.bak',
        message: '已为 Cursor 写入寸链 MCP 配置',
        requiresRestart: true,
      },
    }))

    const bridge: TestWorkbenchBridge = {
      getM1LocalAgentInstallInfo: async () => ({
        ok: true,
        value: {
          installPath: '/Applications/寸链.app',
          bridgeCommand: '/Applications/寸链.app/Contents/Resources/cunlian-mcp',
          bridgeArgs: ['--stdio'],
        },
      }),
      getM1ConnectionStatus: async () => ({
        ok: true,
        value: {
          connectionState: 'disconnected',
          source: 'none',
          clientName: null,
          projectId: 'proj-plate-01',
          draftRevision: null,
          authorizationState: 'unauthorized',
          writerEpoch: 1,
          writerOccupied: false,
        },
      }),
      detectM1LocalAgents: detectSpy,
      registerM1LocalAgent: registerSpy,
    }

    render(<ProjectAgentM1Workbench bridge={bridge} initialOnboardingStep="connect" />)

    // 自动调用 detectM1LocalAgents
    await waitFor(() => expect(detectSpy).toHaveBeenCalledTimes(1))

    // 单一统一列表仅展示已检测/已就绪的 Agent，隐藏未安装项
    const unifiedList = await screen.findByRole('list', { name: '本地 Agent 列表' })
    expect(within(unifiedList).getByText('Claude Code')).toBeInTheDocument()
    expect(within(unifiedList).getByText('Cursor')).toBeInTheDocument()
    expect(within(unifiedList).queryByText('Windsurf')).not.toBeInTheDocument()
    expect(within(unifiedList).getAllByText('已就绪')).toHaveLength(2)
    expect(within(unifiedList).queryByText('未安装')).not.toBeInTheDocument()
    expect(within(unifiedList).getByRole('button', { name: '使用并进入 Claude Code' })).toBeEnabled()
    expect(within(unifiedList).getByRole('button', { name: '连接 Cursor' })).toBeEnabled()

    // 不暴露本地配置文件路径、手动 MCP JSON、或内部授权状态机控件
    expect(screen.queryByText('/Users/demo/.claude.json')).not.toBeInTheDocument()
    expect(screen.queryByText('/Users/demo/.cursor/mcp.json')).not.toBeInTheDocument()
    expect(screen.queryByText('其他客户端 / 手动复制 MCP 配置')).not.toBeInTheDocument()
    expect(screen.queryByText('申请原生只读授权')).not.toBeInTheDocument()

    // 点击 Cursor 的「连接」
    await user.click(screen.getByRole('button', { name: '连接 Cursor' }))
    expect(registerSpy).toHaveBeenCalledWith({ agentId: 'cursor' })

    // 成功后仅展示简洁「已连接」，绝不展示配置文件/原配置备份路径，且按钮更新为「使用并进入」
    expect(await screen.findByText('已连接')).toBeInTheDocument()
    expect(screen.queryByText(/配置文件：/)).not.toBeInTheDocument()
    expect(screen.queryByText(/原配置备份：/)).not.toBeInTheDocument()
    expect(within(unifiedList).getByRole('button', { name: '使用并进入 Cursor' })).toBeEnabled()
  })

  it('本地 Agent 一键注册失败时展示清晰中文报错且绝不伪造已连接', async () => {
    const user = userEvent.setup()
    const bridge: TestWorkbenchBridge = {
      detectM1LocalAgents: async () => ({
        ok: true,
        value: {
          agents: [
            {
              id: 'claude-desktop',
              name: 'Claude Desktop',
              detected: true,
              configured: false,
              method: 'config-file',
              configPath: '/Users/demo/claude_desktop_config.json',
            },
          ],
        },
      }),
      registerM1LocalAgent: async () => ({
        ok: false,
        error: { code: 'PERMISSION_DENIED', message: '无法写入配置文件，请检查目录权限' },
      }),
    }

    render(<ProjectAgentM1Workbench bridge={bridge} initialOnboardingStep="connect" />)

    const btn = await screen.findByRole('button', { name: '连接 Claude Desktop' })
    await user.click(btn)

    expect(
      await screen.findByText(/配置 Claude Desktop 失败（PERMISSION_DENIED）：无法写入配置文件/),
    ).toBeInTheDocument()
    expect(screen.queryByText('已连接')).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: '连接 Claude Desktop' }),
    ).toBeInTheDocument()
  })

  it('本地 Agent 未接线自动检测时诚实提示且不渲染手动 MCP JSON，并支持从 window.cunlian 读取', async () => {
    const windowDetectSpy = vi.fn(async () => ({
      ok: true as const,
      value: {
        agents: [
          {
            id: 'codex' as const,
            name: 'Codex',
            detected: true,
            configured: true,
            method: 'cli' as const,
            configPath: null,
          },
        ],
      },
    }))

    // 1. bridge={{}} 未接线时诚实提示自动检测不可用，且不包含手动 MCP 配置 JSON 或授权状态机
    const { unmount } = render(
      <ProjectAgentM1Workbench
        bridge={{}}
        initialOnboardingStep="connect"
      />,
    )

    expect(screen.getByText(/后端尚未接线\/不可用/)).toBeInTheDocument()
    expect(screen.queryByText('其他客户端 / 手动复制 MCP 配置')).not.toBeInTheDocument()
    expect(screen.queryByText(/mcpServers/)).not.toBeInTheDocument()
    expect(screen.queryByText('申请原生只读授权')).not.toBeInTheDocument()
    unmount()

    // 2. 不传 bridge prop 时从 window.cunlian 探测 detectM1LocalAgents
    ;(window as { cunlian?: unknown }).cunlian = {
      detectM1LocalAgents: windowDetectSpy,
    }
    render(<ProjectAgentM1Workbench initialOnboardingStep="connect" />)
    await waitFor(() => expect(windowDetectSpy).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('Codex')).toBeInTheDocument()
  })

  it('未检测到任何本地 CLI 时展示精简单行提示，不显示内置模型 API 入口，并允许直接进入工作台', async () => {
    const user = userEvent.setup()
    const bridge: TestWorkbenchBridge = {
      detectM1LocalAgents: async () => ({
        ok: true,
        value: {
          agents: [
            {
              id: 'windsurf',
              name: 'Windsurf',
              detected: false,
              configured: false,
              method: 'config-file',
              configPath: null,
            },
          ],
        },
      }),
    }

    render(<ProjectAgentM1Workbench bridge={bridge} initialOnboardingStep="connect" />)

    expect(
      await screen.findByText(
        '未检测到已安装的本地 CLI，请安装 Claude Code / Codex / Antigravity 后刷新检测，或直接进入工作台。',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText('Windsurf')).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /内置模型 API/ })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '进入工作台' }))
    expect(screen.getByLabelText('中央画布')).toBeInTheDocument()
  })
})
