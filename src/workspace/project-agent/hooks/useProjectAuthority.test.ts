// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { useRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { createElectronTransport } from '../../../transport/electronTransport'
import type { M1ReadonlyAuthBridge } from '../m1ReadonlyAuthBridge'
import type { M1WorkbenchBridge } from '../m1WorkbenchBridge'
import type { WorkbenchTracker } from '../workbenchHelpers'
import { useProjectAuthority, type UseProjectAuthorityOptions } from './useProjectAuthority'

function createTracker(projectId = 'proj-auth-1'): WorkbenchTracker {
  return {
    projectId,
    draftRevision: 'draft-1',
    scopeEpoch: 1,
    writerEpoch: 0,
    strictEpochGuard: false,
    strictEpochGuardByProject: {},
    mounted: true,
    requestSeq: 0,
    modelApiTestEpoch: 0,
    detectLocalAgentsEpoch: 0,
    registerLocalAgentEpoch: 0,
    modelListFetchEpoch: 0,
    commitRequestEpoch: 0,
    switchProjectEpoch: 0,
    takeoverRequestEpoch: 0,
    readonlyAuthGeneration: 0,
    readonlyAuthRequestEpoch: 0,
    retryDrawingEpoch: 0,
    drawingFailureGeneration: 0,
    drawingStateGeneration: 0,
    undoRequestEpoch: 0,
    migrationRequestEpoch: 0,
    activeChatRequestId: null,
    activeTestRequestId: null,
    lastEventSequence: 0,
  }
}

interface HarnessConfig {
  bridge?: M1WorkbenchBridge & Partial<M1ReadonlyAuthBridge>
  initialConnectionSnapshot?: UseProjectAuthorityOptions['initialConnectionSnapshot']
  onDiscardedStale?: () => void
  onTakeoverSucceeded?: () => void
}

function setupAuthorityHook(config: HarnessConfig = {}) {
  const transport = createElectronTransport({ bridge: config.bridge ?? {} })
  const onDiscardedStale = config.onDiscardedStale ?? vi.fn()
  const onTakeoverSucceeded = config.onTakeoverSucceeded ?? vi.fn()
  const tracker = createTracker()

  const hook = renderHook(() => {
    const trackerRef = useRef<WorkbenchTracker>(tracker)
    const [baseRevision, setBaseRevision] = useState<string | null>('v1.0.0')
    const [draftRevision, setDraftRevision] = useState<string | null>('draft-1')
    const [projectName, setProjectName] = useState<string>('测试项目')
    const [previewMessage, setPreviewMessage] = useState<string | null>(null)
    const getApiModelRef = useRef(() => 'gpt-4o-mini')
    const onTakeoverSucceededRef = useRef(onTakeoverSucceeded)
    const onExternalProjectOpenedRef = useRef(() => {})

    const authority = useProjectAuthority({
      transport,
      trackerRef,
      initialConnectionSnapshot: config.initialConnectionSnapshot,
      draftRevision,
      autoRequestReadonlyAuth: false,
      allocateRequestId: (prefix) => {
        trackerRef.current.requestSeq += 1
        return `${prefix}-${trackerRef.current.requestSeq}`
      },
      setBaseRevision,
      setDraftRevision,
      setProjectName,
      setPreviewMessage,
      onDiscardedStale,
      getApiModelRef,
      onTakeoverSucceededRef,
      onExternalProjectOpenedRef,
    })

    return {
      authority,
      baseRevision,
      draftRevision,
      projectName,
      previewMessage,
      trackerRef,
    }
  })

  return { ...hook, tracker, onDiscardedStale, onTakeoverSucceeded }
}

describe('useProjectAuthority domain hook', () => {
  it('starts at writerEpoch=0, scopeEpoch=1, unauthorized and blocks takeover before readonly auth', async () => {
    const takeoverSpy = vi.fn()
    const { result } = setupAuthorityHook({
      bridge: { takeoverM1Draft: takeoverSpy },
      initialConnectionSnapshot: { source: 'model-api' },
    })

    expect(result.current.authority.writerEpoch).toBe(0)
    expect(result.current.authority.scopeEpoch).toBe(1)
    expect(result.current.authority.authorizationState).toBe('unauthorized')

    await act(async () => {
      await result.current.authority.handleTakeoverDraft('model-api')
    })

    expect(takeoverSpy).not.toHaveBeenCalled()
    expect(result.current.authority.takeoverError).toContain('请先保存项目后再修改')
  })

  it('transitions unauthorized -> authorized-readonly -> authorized-writable with writerEpoch 0 -> 1 and scopeEpoch 1 -> 2', async () => {
    const takeoverSpy = vi.fn<NonNullable<M1WorkbenchBridge['takeoverM1Draft']>>(async (req) => ({
      ok: true,
      value: {
        projectId: req.projectId,
        draftRevision: 'draft-2',
        scopeEpoch: req.nextScopeEpoch,
        writerEpoch: 1,
        writerOwner: '模型 API',
        revokedPreviousWriter: true,
      },
    }))

    const { result, onTakeoverSucceeded } = setupAuthorityHook({
      bridge: {
        requestM1ProjectAuthorization: async (req) => ({
          ok: true,
          value: {
            projectId: req.projectId,
            requestId: req.requestId,
            requestGeneration: req.requestGeneration,
            authorizationRef: 'auth-ref-1',
          },
        }),
        takeoverM1Draft: takeoverSpy,
      },
      initialConnectionSnapshot: { source: 'model-api' },
    })

    const initialRetryNonce = result.current.authority.subscriptionRetryNonce
    await act(async () => {
      await result.current.authority.handleRequestReadonlyAuthorization()
    })

    expect(result.current.authority.authorizationState).toBe('authorized-readonly')
    expect(result.current.authority.subscriptionRetryNonce).toBe(initialRetryNonce + 1)
    expect(result.current.authority.writerEpoch).toBe(0)

    await act(async () => {
      await result.current.authority.handleTakeoverDraft()
    })

    expect(takeoverSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'proj-auth-1',
        previousScopeEpoch: 1,
        nextScopeEpoch: 2,
        targetSource: 'model-api',
      }),
    )
    expect(result.current.authority.authorizationState).toBe('authorized-writable')
    expect(result.current.authority.scopeEpoch).toBe(2)
    expect(result.current.authority.writerEpoch).toBe(1)
    expect(result.current.authority.writerOwner).toBe('模型 API')
    expect(result.current.draftRevision).toBe('draft-2')
    expect(result.current.trackerRef.current.strictEpochGuard).toBe(true)
    expect(onTakeoverSucceeded).toHaveBeenCalledTimes(1)
  })

  it('rejects mismatched readonly authorization scope (INVALID_SCOPE)', async () => {
    const { result } = setupAuthorityHook({
      bridge: {
        requestM1ProjectAuthorization: async (req) => ({
          ok: true,
          value: {
            projectId: 'other-project',
            requestId: req.requestId,
            requestGeneration: req.requestGeneration,
            authorizationRef: 'auth-ref-wrong',
          },
        }),
      },
    })

    await act(async () => {
      await result.current.authority.handleRequestReadonlyAuthorization()
    })

    expect(result.current.authority.authorizationState).toBe('unauthorized')
    expect(result.current.authority.readonlyAuthError).toContain('请重新打开项目后重试')
  })

  it('syncs authoritative scopeEpoch/writerEpoch from error payloads and resets cleanly on project switch', async () => {
    const { result } = setupAuthorityHook({
      initialConnectionSnapshot: {
        source: 'model-api',
        authorizationState: 'authorized-writable',
        writerEpoch: 1,
        writerOwner: '模型 API',
      },
    })

    act(() => {
      const synced = result.current.authority.syncScopeEpochFromAuthError({
        code: 'AUTH_REQUIRED',
        message: 'scope epoch mismatch',
        detail: '4',
      })
      expect(synced).toBe(4)
    })

    expect(result.current.authority.scopeEpoch).toBe(4)
    expect(result.current.authority.writerEpoch).toBe(0)
    expect(result.current.trackerRef.current.scopeEpoch).toBe(4)
    expect(result.current.trackerRef.current.writerEpoch).toBe(0)

    act(() => {
      result.current.authority.resetForProjectSwitch()
    })

    expect(result.current.authority.writerEpoch).toBe(0)
    expect(result.current.trackerRef.current.writerEpoch).toBe(0)
    expect(result.current.authority.authorizationState).toBe('unauthorized')
    expect(result.current.authority.writerOwner).toBeNull()
  })

  it('discards stale takeover reply when project switches mid-flight', async () => {
    type TakeoverReturn = Awaited<ReturnType<NonNullable<M1WorkbenchBridge['takeoverM1Draft']>>>
    let resolveTakeover: ((value: TakeoverReturn) => void) | null = null
    const { result, onDiscardedStale } = setupAuthorityHook({
      bridge: {
        takeoverM1Draft: () =>
          new Promise<TakeoverReturn>((resolve) => {
            resolveTakeover = resolve
          }),
      },
      initialConnectionSnapshot: {
        source: 'model-api',
        authorizationState: 'authorized-readonly',
      },
    })

    let pendingPromise: Promise<void> | null = null
    act(() => {
      pendingPromise = result.current.authority.handleTakeoverDraft('model-api')
    })

    // Simulate project switch before takeover resolves
    result.current.trackerRef.current.switchProjectEpoch += 1

    await act(async () => {
      resolveTakeover?.({
        ok: true,
        value: {
          projectId: 'proj-auth-1',
          draftRevision: 'draft-stale',
          scopeEpoch: 2,
          writerEpoch: 1,
          writerOwner: '模型 API',
          revokedPreviousWriter: true,
        },
      })
      await pendingPromise
    })

    expect(onDiscardedStale).toHaveBeenCalledTimes(1)
    expect(result.current.authority.writerEpoch).toBe(0)
    expect(result.current.authority.authorizationState).toBe('authorized-readonly')
  })
})
