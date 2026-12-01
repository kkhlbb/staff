// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { useRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { createElectronTransport } from '../../../transport/electronTransport'
import { createInitialM2CanvasState, type M2CanvasState } from '../m2WorkbenchBridge'
import type { WorkbenchTracker } from '../workbenchHelpers'
import { useReviewAndCommit } from './useReviewAndCommit'

function makeReadyCanvasState(revision: string, fp: string): M2CanvasState {
  return createInitialM2CanvasState({
    projectId: 'proj-1',
    initialBaseRevision: 'v1.0.0',
    initialDraftRevision: revision,
    initialPreviewSnapshot: {
      currentRevision: revision,
      currentRevisionOrder: 1,
      model: { status: 'ready', revision, revisionOrder: 1, isDraft: true, fingerprint: fp },
      drawing: { status: 'ready', revision, revisionOrder: 1, isDraft: true, fingerprint: fp },
      modelMesh: null,
      drawingVector: null,
      drawingFailure: null,
      checksInProgress: false,
      features: [],
      annotations: [],
      requirements: [
        {
          requirementId: 'REQ-1',
          title: '关键配合间隙',
          status: 'confirmed',
          required: true,
          interpretation: '≥ 0.1 mm',
          linkedFeatureIds: [],
          linkedAnnotationIds: [],
          anchor: { documentRef: 'doc-1', documentName: 'spec.pdf', page: 1, excerpt: '≥ 0.1 mm' },
        },
      ],
      checks: [
        {
          checkId: 'REQ-1',
          requirementId: 'REQ-1',
          title: '关键配合间隙',
          status: 'pass',
          required: true,
          revisionFingerprint: fp,
          summary: '[0.15, 0.25] mm',
          linkedFeatureIds: [],
          linkedAnnotationIds: [],
          anchor: { documentRef: 'doc-1', documentName: 'spec.pdf', page: 1, excerpt: '≥ 0.1 mm' },
        },
      ],
    },
  })
}

describe('useReviewAndCommit (Cut 3 regression)', () => {
  it('invalidates pending confirmation in useEffect without render-time setState warnings', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const transport = createElectronTransport({ bridge: {} })

    const { result, rerender } = renderHook(
      ({ draftRevision, fp }: { draftRevision: string; fp: string }) => {
        const [canvasState, setCanvasState] = useState<M2CanvasState>(() =>
          makeReadyCanvasState(draftRevision, fp),
        )
        const [baseRevision, setBaseRevision] = useState<string | null>('v1.0.0')
        const [, setDraftRev] = useState<string | null>(draftRevision)
        const trackerRef = useRef<WorkbenchTracker>({
          projectId: 'proj-1',
          draftRevision,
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
        })

        return useReviewAndCommit({
          transport,
          trackerRef,
          projectId: 'proj-1',
          projectName: '测试项目',
          baseRevision,
          draftRevision: draftRevision,
          resolvedInitialProjectName: '测试项目',
          resolvedInitialBaseRevision: 'v1.0.0',
          resolvedInitialDraftRevision: draftRevision,
          initialShowCompletionView: false,
          initialRestoreStatus: null,
          initialMigrationReport: null,
          canvasState:
            canvasState.currentRevision === draftRevision && canvasState.model.fingerprint === fp
              ? canvasState
              : makeReadyCanvasState(draftRevision, fp),
          setCanvasState,
          setBaseRevision,
          setDraftRevision: setDraftRev,
          allocateRequestId: (prefix) => `${prefix}-1`,
          onDiscardedStale: () => {},
        })
      },
      { initialProps: { draftRevision: 'draft-1', fp: 'fp-1' } },
    )

    expect(result.current.completionReadiness.canSaveFormal).toBe(true)

    act(() => {
      result.current.handleStartOneTimeConfirm()
    })
    expect(result.current.activePendingConfirmation).not.toBeNull()

    // Change draft revision & fingerprint — should invalidate confirmation via useEffect, NOT render-time setState
    rerender({ draftRevision: 'draft-2', fp: 'fp-2' })

    await waitFor(() => {
      expect(result.current.activePendingConfirmation).toBeNull()
      expect(result.current.effectiveInvalidatedConfirmationNotice).toContain('原一次性人工确认已自动失效')
    })

    const renderSetStateWarnings = errorSpy.mock.calls.filter((args) =>
      args.some((arg) => typeof arg === 'string' && /cannot update a component|while rendering/i.test(arg)),
    )
    expect(renderSetStateWarnings).toHaveLength(0)
    errorSpy.mockRestore()
  })
})
