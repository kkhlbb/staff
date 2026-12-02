import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import type { ElectronTransport } from '../../../../transport/electronTransport'
import type { GdtStackupMetrics, GdtWhatIfEdit } from '../../../../transport/types'
import {
  applyAssemblySolverResult,
  callRunAssemblySolver,
} from '../../assemblyRuntimeAdapter'
import { computeLocalGdtSimulationDiagnostics } from '../../gdt3dMath'
import type {
  AssemblyModelV1,
  DatumDefinition,
  GdtFeatureControl,
  PickedFeatureGeometryKind,
  SimulationDiagnosticResult,
  SimulationLoopSpec,
} from '../../assembly3dTypes'

function applyGdtStackupMetrics(
  prev: SimulationDiagnosticResult,
  metrics: GdtStackupMetrics,
): SimulationDiagnosticResult {
  const [threeSigmaLowMm, threeSigmaHighMm] = metrics.threeSigmaIntervalMm
  const meanMm = (threeSigmaLowMm + threeSigmaHighMm) / 2
  const sigmaMm = Math.max(0, (threeSigmaHighMm - threeSigmaLowMm) / 6)
  const cpk = metrics.cpk ?? prev.cpk
  const status: SimulationDiagnosticResult['status'] =
    metrics.cpk !== null
      ? metrics.cpk >= 1.33
        ? 'pass'
        : metrics.cpk >= 1.0
          ? 'warn'
          : 'fail'
      : metrics.ppm <= 63
        ? 'pass'
        : metrics.ppm <= 2700
          ? 'warn'
          : 'fail'

  return {
    ...prev,
    meanMm,
    sigmaMm,
    threeSigmaLowMm,
    threeSigmaHighMm,
    cpk,
    ppm: metrics.ppm,
    status,
    gdtContributions: [...metrics.contributions],
    gdtWarnings: [...metrics.warnings],
    source: 'transport',
  }
}

export interface UseAssemblySimulationOptions {
  readonly transport: ElectronTransport
  readonly projectId: string
  readonly projectPath: string | null
  readonly draftRevision: string | null
  readonly latestDraftRevisionRef: MutableRefObject<string | null>
  readonly writerEpoch?: number
  readonly hasSolverRuntime: boolean
  readonly initialSimulationSpec?: SimulationLoopSpec
  readonly initialDatums?: readonly DatumDefinition[]
  readonly initialGdtControls?: readonly GdtFeatureControl[]
  readonly initialAssembly3d?: AssemblyModelV1
  readonly assemblyModelRef: MutableRefObject<AssemblyModelV1>
  readonly gdtStateRef: RefObject<{
    readonly datums: readonly DatumDefinition[]
    readonly gdtControls: readonly GdtFeatureControl[]
  }>
  readonly featureKindById: ReadonlyMap<string, PickedFeatureGeometryKind>
  readonly featureLabelById: ReadonlyMap<string, string>
  readonly onSetContextFeedback: (message: string | null) => void
}

export function useAssemblySimulation({
  transport,
  projectId,
  projectPath,
  draftRevision,
  latestDraftRevisionRef,
  writerEpoch,
  hasSolverRuntime,
  initialSimulationSpec,
  initialDatums,
  initialGdtControls,
  initialAssembly3d,
  assemblyModelRef,
  gdtStateRef,
  featureKindById,
  featureLabelById,
  onSetContextFeedback,
}: UseAssemblySimulationOptions) {
  const simulationSpec: SimulationLoopSpec | null = initialSimulationSpec ?? null
  const [toleranceOverrides, setToleranceOverrides] = useState<Record<string, number>>({})
  const [simulationComputing, setSimulationComputing] = useState(false)
  const [simulationResult, setSimulationResult] = useState<SimulationDiagnosticResult | null>(() =>
    simulationSpec
      ? computeLocalGdtSimulationDiagnostics(simulationSpec, {
          gdtControls: initialGdtControls ?? initialAssembly3d?.gdt ?? [],
          datums: initialDatums ?? initialAssembly3d?.datums ?? [],
          featureKindById,
          featureLabelById,
        })
      : null,
  )
  const simDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const simSeqRef = useRef<number>(0)

  const focusedLoopFeatureIds = useMemo(() => {
    const ids = new Set<string>()
    for (const c of simulationSpec?.contributors ?? []) {
      ids.add(c.featureId)
    }
    return ids
  }, [simulationSpec])

  useEffect(() => {
    return () => {
      if (simDebounceRef.current) {
        clearTimeout(simDebounceRef.current)
      }
    }
  }, [])

  const setSimulationGdtWarnings = useCallback(
    (warnings: NonNullable<SimulationDiagnosticResult['gdtWarnings']>) => {
      if (warnings.length === 0) return
      setSimulationResult((prev) =>
        prev
          ? {
              ...prev,
              gdtWarnings: [...warnings],
            }
          : prev,
      )
    },
    [],
  )

  const resetSimulationState = useCallback(
    (
      nextControls: readonly GdtFeatureControl[],
      nextDatums: readonly DatumDefinition[],
    ) => {
      setToleranceOverrides({})
      setSimulationResult(
        simulationSpec
          ? computeLocalGdtSimulationDiagnostics(simulationSpec, {
              gdtControls: nextControls,
              datums: nextDatums,
              featureKindById,
              featureLabelById,
            })
          : null,
      )
    },
    [simulationSpec, featureKindById, featureLabelById],
  )

  const scheduleSimulationRefresh = useCallback(
    (
      nextOverrides: Readonly<Record<string, number>>,
      nextControls: readonly GdtFeatureControl[],
      nextDatums: readonly DatumDefinition[],
      gdtEdits?: readonly GdtWhatIfEdit[],
      nextAssembly?: AssemblyModelV1,
    ) => {
      // Fast deterministic local recomputation (< 5ms) ensures responsive <350ms UI
      if (simulationSpec) {
        const localResult = computeLocalGdtSimulationDiagnostics(simulationSpec, {
          toleranceOverrides: nextOverrides,
          gdtControls: nextControls,
          datums: nextDatums,
          featureKindById,
          featureLabelById,
        })
        setSimulationResult(localResult)
      }

      if (simDebounceRef.current) {
        clearTimeout(simDebounceRef.current)
      }
      if (!simulationSpec && !hasSolverRuntime) {
        return
      }
      setSimulationComputing(true)
      simSeqRef.current += 1
      const seq = simSeqRef.current

      const effectiveAssembly: AssemblyModelV1 = {
        ...(nextAssembly ?? assemblyModelRef.current),
        datums: [...nextDatums],
        gdt: [...nextControls],
      }

      simDebounceRef.current = setTimeout(() => {
        simDebounceRef.current = null
        const activeDraftRevision = latestDraftRevisionRef.current ?? draftRevision ?? 'draft-1'
        const monteCarlo = {
          distribution: 'normal' as const,
          seed: simulationSpec?.seed ?? 42,
          samples: Math.min(simulationSpec?.sampleCount ?? 10000, 10000),
        }

        const runLegacySimulation = () => {
          if (!simulationSpec) {
            setSimulationComputing(false)
            return Promise.resolve()
          }
          const terms = simulationSpec.contributors.map((c, idx) => {
            const tolMm = nextOverrides[c.id] ?? c.currentTolMm
            const halfQ = Math.max(1, Math.round(tolMm * 10000))
            return {
              id: c.id,
              symbol: `A${idx + 1}`,
              name: c.label,
              nominalQ: Math.round(simulationSpec.nominalMm * 10000),
              upperDeviationQ: halfQ,
              lowerDeviationQ: -halfQ,
              sign: c.sign,
              sourceNote: c.label,
              termRevision: 1,
            }
          })
          return transport
            .runSimulation({
              projectId,
              draftRevision: activeDraftRevision,
              chain: {
                terms,
                target: {
                  minQ: Math.round(simulationSpec.lslMm * 10000),
                  maxQ: Math.round(simulationSpec.uslMm * 10000),
                },
                assumptions: `3D 封闭环 What-If 试算：${simulationSpec.title}`,
              },
              monteCarlo,
            })
            .then((res) => {
              if (seq !== simSeqRef.current) return
              setSimulationComputing(false)
              if (res.ok && res.value.statistical) {
                setSimulationResult((prev) =>
                  prev ? { ...prev, source: 'transport' } : prev,
                )
              }
            })
            .catch(() => {
              if (seq !== simSeqRef.current) return
              setSimulationComputing(false)
            })
        }

        const runFallbackGdtOrLegacy = () => {
          if (typeof transport.analyzeGdtStackup === 'function') {
            void transport
              .analyzeGdtStackup({
                projectId,
                draftRevision: activeDraftRevision,
                expectedWriterEpoch: writerEpoch ?? 0,
                monteCarlo,
                ...(gdtEdits && gdtEdits.length > 0 ? { edits: gdtEdits } : {}),
              })
              .then((res) => {
                if (seq !== simSeqRef.current) return
                if (res.ok) {
                  setSimulationComputing(false)
                  const metrics = res.value.whatIf ?? res.value.baseline
                  setSimulationResult((prev) => (prev ? applyGdtStackupMetrics(prev, metrics) : prev))
                  return
                }
                if (res.error.code === 'BACKEND_UNAVAILABLE') {
                  void runLegacySimulation()
                  return
                }
                setSimulationComputing(false)
                if (res.error.code !== 'FEATURE_DISABLED' && res.error.code !== 'AUTH_REQUIRED') {
                  onSetContextFeedback(`GD&T 仿真计算失败：${res.error.message}`)
                }
              })
              .catch(() => {
                if (seq !== simSeqRef.current) return
                setSimulationComputing(false)
              })
            return
          }
          void runLegacySimulation()
        }

        // Track 3: Prefer real runAssemblySolver when available on Transport
        if (hasSolverRuntime) {
          void callRunAssemblySolver(transport, {
            projectId,
            projectPath,
            assembly: effectiveAssembly,
            samples: monteCarlo.samples,
            seed: monteCarlo.seed,
            ...(gdtEdits && gdtEdits.length > 0 ? { gdtEdits } : {}),
            ...(Object.keys(nextOverrides).length > 0
              ? { incremental: { toleranceOverrides: nextOverrides } }
              : {}),
          })
            .then((res) => {
              if (seq !== simSeqRef.current) return
              if (res?.ok) {
                setSimulationComputing(false)
                setSimulationResult((prev) => applyAssemblySolverResult(prev, res).simulationResult)
                return
              }
              if (!res || res.code === 'BACKEND_UNAVAILABLE') {
                runFallbackGdtOrLegacy()
                return
              }
              setSimulationComputing(false)
              if (res.code !== 'FEATURE_DISABLED' && res.code !== 'AUTH_REQUIRED') {
                onSetContextFeedback(`3D 装配仿真求解失败：${res.message}`)
              }
            })
            .catch(() => {
              if (seq !== simSeqRef.current) return
              setSimulationComputing(false)
            })
          return
        }

        runFallbackGdtOrLegacy()
      }, 60)
    },
    [
      simulationSpec,
      featureKindById,
      featureLabelById,
      transport,
      hasSolverRuntime,
      projectId,
      projectPath,
      draftRevision,
      latestDraftRevisionRef,
      writerEpoch,
      assemblyModelRef,
      onSetContextFeedback,
    ],
  )

  const triggerAssemblySolve = useCallback(
    async (overrideAssembly?: AssemblyModelV1 | null) => {
      if (!hasSolverRuntime) return null
      setSimulationComputing(true)
      simSeqRef.current += 1
      const seq = simSeqRef.current
      const res = await callRunAssemblySolver(transport, {
        projectId,
        projectPath,
        assembly: overrideAssembly ?? assemblyModelRef.current,
        samples: Math.min(simulationSpec?.sampleCount ?? 10000, 10000),
        seed: simulationSpec?.seed ?? 42,
      })
      if (seq !== simSeqRef.current) return res
      setSimulationComputing(false)
      if (res?.ok) {
        setSimulationResult((prev) => applyAssemblySolverResult(prev, res).simulationResult)
      }
      return res
    },
    [
      hasSolverRuntime,
      transport,
      projectId,
      projectPath,
      assemblyModelRef,
      simulationSpec?.sampleCount,
      simulationSpec?.seed,
    ],
  )

  const updateWhatIfTolerance = useCallback(
    (contributorId: string, nextTolMm: number) => {
      const nextOverrides = { ...toleranceOverrides, [contributorId]: nextTolMm }
      setToleranceOverrides(nextOverrides)
      const { gdtControls, datums } = gdtStateRef.current
      scheduleSimulationRefresh(nextOverrides, gdtControls, datums)
    },
    [toleranceOverrides, gdtStateRef, scheduleSimulationRefresh],
  )

  return {
    simulationSpec,
    toleranceOverrides,
    focusedLoopFeatureIds,
    simulationResult,
    simulationComputing,
    scheduleSimulationRefresh,
    triggerAssemblySolve,
    updateWhatIfTolerance,
    setSimulationGdtWarnings,
    resetSimulationState,
  }
}
