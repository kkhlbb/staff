// @vitest-environment jsdom
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ProjectAgentM1Workbench } from './ProjectAgentM1Workbench'
import type { M1ReadonlyAuthBridge } from './m1ReadonlyAuthBridge'
import type {
  M1WorkbenchBridge,
  M1WorkbenchIncomingEvent,
} from './m1WorkbenchBridge'

describe('writerEpoch alignment with backend (initial 0 -> reconnect/lease 1)', () => {
  it('starts at writerEpoch 0, accepts pre-lease writerEpoch 0 events, and sends writerEpoch 1 after reconnect lease update', async () => {
    const user = userEvent.setup()
    let emitEvent: ((ev: M1WorkbenchIncomingEvent) => void) | null = null

    const reconnectSpy = vi.fn<NonNullable<M1WorkbenchBridge['reconnectM1Session']>>(async (req) => ({
      ok: true,
      value: {
        connectionState: 'connected',
        source: 'local-agent',
        clientName: 'Claude Code',
        projectId: req.projectId,
        draftRevision: 'draft-pre-0',
        authorizationState: 'authorized-writable',
        writerEpoch: 1,
        writerOccupied: false,
        writerOwner: 'Claude Code',
      },
    }))

    const sendCliChatSpy = vi.fn(async (req: { turnId: string; projectId: string | null; prompt: string }) => ({
      ok: true as const,
      turnId: req.turnId,
    }))

    const bridge = {
      detectCliAgents: vi.fn().mockResolvedValue([
        {
          id: 'claude-code' as const,
          label: 'Claude Code',
          installed: true,
          binaryPath: '/usr/local/bin/claude',
          installHint: 'npm i -g @anthropic-ai/claude-code',
        },
      ]),
      sendCliChat: sendCliChatSpy,
      reconnectM1Session: reconnectSpy,
      subscribeM1WorkbenchEvents: async (_req: unknown, onEvent: (ev: M1WorkbenchIncomingEvent) => void) => {
        emitEvent = onEvent
        return { ok: true as const, value: { subscriptionId: 'sub-1', unsubscribe: () => {} } }
      },
    } as M1WorkbenchBridge & Partial<M1ReadonlyAuthBridge> & Record<string, unknown>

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

    // 1. Complete onboarding via Local Agent CLI so built-in chat unlocks
    const launchCliBtn = await screen.findByTestId('onboarding-start-cli-claude-code')
    await user.click(launchCliBtn)

    // 2. Pre-lease backend event with writerEpoch: 0 must NOT be dropped as stale
    await waitFor(() => expect(emitEvent).not.toBeNull())
    act(() => {
      emitEvent?.({
        type: 'draft_updated',
        projectId: 'proj-epoch',
        sequence: 1,
        scopeEpoch: 1,
        writerEpoch: 0,
        draftRevision: 'draft-pre-0',
      })
    })
    await waitFor(() => {
      expect(screen.getByLabelText('修订版本状态')).toHaveTextContent('draft-pre-0')
    })

    // 3. Disconnect and click concise「重试」to reconnect with writerEpoch: 1
    act(() => {
      emitEvent?.({
        type: 'connection_changed',
        projectId: 'proj-epoch',
        sequence: 2,
        scopeEpoch: 1,
        writerEpoch: 0,
        connectionState: 'disconnected',
      })
    })
    const retryBtn = await screen.findByRole('button', { name: '重试' })
    await user.click(retryBtn)
    await waitFor(() => {
      expect(reconnectSpy).toHaveBeenCalledTimes(1)
    })

    // 4. Stale pre-lease event (writerEpoch: 0) must be dropped after writerEpoch advances to 1
    act(() => {
      emitEvent?.({
        type: 'draft_updated',
        projectId: 'proj-epoch',
        sequence: 3,
        scopeEpoch: 1,
        writerEpoch: 0,
        draftRevision: 'draft-stale-0',
      })
    })
    expect(screen.getByLabelText('修订版本状态')).not.toHaveTextContent('draft-stale-0')

    // 5. Post-lease event (scopeEpoch: 1, writerEpoch: 1) must be accepted
    act(() => {
      emitEvent?.({
        type: 'draft_updated',
        projectId: 'proj-epoch',
        sequence: 4,
        scopeEpoch: 1,
        writerEpoch: 1,
        draftRevision: 'draft-post-1',
      })
    })
    await waitFor(() => {
      expect(screen.getByLabelText('修订版本状态')).toHaveTextContent('draft-post-1')
    })

    // 6. Post-lease CLI chat succeeds against the active project after reconnect
    const chatInput = screen.getByRole('textbox', { name: '内置对话输入框' })
    await user.type(chatInput, '检查隔套尺寸')
    await user.click(screen.getByRole('button', { name: /发送/ }))
    await waitFor(() => {
      expect(sendCliChatSpy).toHaveBeenCalledTimes(1)
    })
    expect(sendCliChatSpy.mock.calls[0]?.[0]).toMatchObject({
      projectId: 'proj-epoch',
      prompt: '检查隔套尺寸',
    })
  })
})
