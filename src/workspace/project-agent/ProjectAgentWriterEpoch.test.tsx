// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ProjectAgentM1Workbench } from './ProjectAgentM1Workbench'
import type { M1ReadonlyAuthBridge } from './m1ReadonlyAuthBridge'
import type {
  M1WorkbenchBridge,
  M1WorkbenchIncomingEvent,
} from './m1WorkbenchBridge'

describe('writerEpoch alignment with backend (initial 0 -> first takeover 1)', () => {
  it('starts at writerEpoch 0, accepts pre-takeover writerEpoch 0 events, and sends writerEpoch 1 after first takeover', async () => {
    const user = userEvent.setup()
    let emitEvent: ((ev: M1WorkbenchIncomingEvent) => void) | null = null

    const takeoverSpy = vi.fn<NonNullable<M1WorkbenchBridge['takeoverM1Draft']>>(async (req) => ({
      ok: true,
      value: {
        projectId: req.projectId,
        draftRevision: req.draftRevision,
        scopeEpoch: req.nextScopeEpoch,
        writerEpoch: 1,
        writerOwner: '模型 API',
        revokedPreviousWriter: true,
      },
    }))

    const sendChatSpy = vi.fn<NonNullable<M1WorkbenchBridge['sendM1ChatMessage']>>(async (req) => ({
      ok: true,
      value: {
        messageId: 'msg-1',
        reply: '已收到请求',
        draftRevision: 'draft-2',
        scopeEpoch: req.scopeEpoch,
        writerEpoch: req.writerEpoch,
      },
    }))

    const bridge: M1WorkbenchBridge & Partial<M1ReadonlyAuthBridge> = {
      requestM1ProjectAuthorization: async (req) => ({
        ok: true,
        value: {
          projectId: req.projectId,
          requestId: req.requestId,
          requestGeneration: req.requestGeneration,
          authorizationRef: 'auth-ref-1',
        },
      }),
      testM1ModelApiConnection: async () => ({
        ok: true,
        value: {
          availableModels: ['gpt-4o-mini'],
          selectedModel: 'gpt-4o-mini',
          toolCallSupported: true,
          toolRoundTripPassed: true,
        },
      }),
      takeoverM1Draft: takeoverSpy,
      sendM1ChatMessage: sendChatSpy,
      subscribeM1WorkbenchEvents: async (_req, onEvent) => {
        emitEvent = onEvent
        return { ok: true, value: { subscriptionId: 'sub-1', unsubscribe: () => {} } }
      },
    }

    render(
      <ProjectAgentM1Workbench
        bridge={bridge}
        initialShowOnboarding={true}
        initialOnboardingStep="connect"
        initialProjectId="proj-epoch"
        initialProjectName="代际对齐测试项目"
        initialDraftRevision={null}
      />,
    )

    // 1. Pre-takeover backend event with writerEpoch: 0 must NOT be dropped as stale
    await waitFor(() => expect(emitEvent).not.toBeNull())
    act(() => {
      emitEvent?.({
        type: 'connection_changed',
        projectId: 'proj-epoch',
        sequence: 1,
        scopeEpoch: 1,
        writerEpoch: 0,
        connectionState: 'connected',
        clientName: 'PreTakeoverAgent',
      })
    })
    await waitFor(() => {
      expect(screen.getByText('已连接（PreTakeoverAgent）')).toBeInTheDocument()
    })

    // 2. Complete onboarding Model API test so built-in chat unlocks and connectionSource='model-api'
    await user.click(screen.getByRole('button', { name: /使用模型 API/ }))
    await user.type(screen.getByLabelText('密钥'), 'sk-test-epoch')
    await user.click(screen.getByRole('button', { name: '测试连接' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '开始建模' })).toBeEnabled()
    })
    await user.click(screen.getByRole('button', { name: '开始建模' }))

    // 3. Open connection wizard via topbar popover, complete native readonly auth & takeover (writerEpoch: 1), then return to workbench
    await user.click(screen.getByTestId('connection-capsule-btn'))
    await user.click(screen.getByRole('button', { name: '切换 / 配置连接' }))
    await user.click(screen.getByRole('button', { name: /连接本地 Agent/ }))
    await user.click(screen.getByRole('button', { name: '申请原生只读授权' }))
    await waitFor(() => {
      expect(within(screen.getByRole('region', { name: '项目授权状态' })).getByText('已授权（只读）')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: /申请原生写入/ }))
    await waitFor(() => {
      expect(takeoverSpy).toHaveBeenCalledTimes(1)
      expect(screen.getByText(/写入代际 #1/)).toBeInTheDocument()
    })
    await user.click(screen.getByTestId('close-onboarding-wizard-btn'))

    // 4. Stale pre-takeover event (writerEpoch: 0) must be dropped after takeover
    act(() => {
      emitEvent?.({
        type: 'draft_updated',
        projectId: 'proj-epoch',
        sequence: 2,
        scopeEpoch: 2,
        writerEpoch: 0,
        draftRevision: 'draft-stale-0',
      })
    })
    expect(screen.getByLabelText('修订版本状态')).not.toHaveTextContent('draft-stale-0')

    // 5. Post-takeover event (scopeEpoch: 2, writerEpoch: 1) must be accepted
    act(() => {
      emitEvent?.({
        type: 'draft_updated',
        projectId: 'proj-epoch',
        sequence: 3,
        scopeEpoch: 2,
        writerEpoch: 1,
        draftRevision: 'draft-post-1',
      })
    })
    await waitFor(() => {
      expect(screen.getByLabelText('修订版本状态')).toHaveTextContent('draft-post-1')
    })

    // 6. Post-takeover chat must send writerEpoch: 1 (matching backend, not 2!)
    const chatInput = screen.getByRole('textbox', { name: '内置对话输入框' })
    await user.type(chatInput, '检查隔套尺寸')
    await user.click(screen.getByRole('button', { name: /发送/ }))
    await waitFor(() => {
      expect(sendChatSpy).toHaveBeenCalledTimes(1)
    })
    expect(sendChatSpy.mock.calls[0]?.[0]).toMatchObject({
      projectId: 'proj-epoch',
      scopeEpoch: 2,
      writerEpoch: 1,
    })
  })
})
