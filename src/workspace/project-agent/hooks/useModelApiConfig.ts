import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
} from 'react'
import type { ElectronTransport } from '../../../transport/electronTransport'
import {
  canAutoFetchModelApiModels,
  canUseBuiltinModelApiChat,
  classifyModelApiFailure,
  computeModelApiConfigFingerprint,
  DEFAULT_M1_MODEL_API_PROVIDER_ID,
  getModelApiProviderPreset,
  isReplyAcceptedForScope,
  normalizeWorkbenchBridgeError,
  selectPreferredModelFromList,
  type M1ClientConnectionState,
  type M1ConnectionSource,
  type M1ModelApiProviderPresetId,
  type M1ModelApiTestResult,
  type M1WorkbenchErrorPayload,
} from '../m1WorkbenchBridge'
import { focusRecoveryElement } from '../focusRecovery'
import type { OnboardingChoice, WorkbenchTracker } from '../workbenchHelpers'
import type { ModelApiFailureNotice } from '../components/OnboardingWizard'

export interface UseModelApiConfigOptions {
  readonly transport: ElectronTransport
  readonly trackerRef: MutableRefObject<WorkbenchTracker>
  readonly projectId: string
  readonly showOnboarding: boolean
  readonly onboardingChoice: OnboardingChoice
  readonly connectionState: M1ClientConnectionState
  readonly connectionSource: M1ConnectionSource
  readonly allocateRequestId: (prefix: string) => string
  readonly syncScopeEpochFromAuthError: (error: M1WorkbenchErrorPayload) => number | null
  readonly setConnectionSource: Dispatch<SetStateAction<M1ConnectionSource>>
  readonly setConnectionState: Dispatch<SetStateAction<M1ClientConnectionState>>
  readonly setClientName: Dispatch<SetStateAction<string | null>>
  readonly setSkippedConnection: Dispatch<SetStateAction<boolean>>
  readonly onDiscardedStale: () => void
  readonly testModelApiButtonRef: RefObject<HTMLButtonElement | null>
}

/**
 * Manages Model API provider presets, debounced model list auto-fetch,
 * real tool-roundtrip connection testing, and built-in chat unlock state.
 */
export function useModelApiConfig({
  transport,
  trackerRef,
  projectId,
  showOnboarding,
  onboardingChoice,
  connectionState,
  connectionSource,
  allocateRequestId,
  syncScopeEpochFromAuthError,
  setConnectionSource,
  setConnectionState,
  setClientName,
  setSkippedConnection,
  onDiscardedStale,
  testModelApiButtonRef,
}: UseModelApiConfigOptions) {
  const probe = transport.probes.m1
  const connUxProbe = transport.probes.connUx

  const defaultProviderPreset = getModelApiProviderPreset(DEFAULT_M1_MODEL_API_PROVIDER_ID)
  const [apiProviderId, setApiProviderId] = useState<M1ModelApiProviderPresetId>(
    DEFAULT_M1_MODEL_API_PROVIDER_ID,
  )
  const [apiBaseUrl, setApiBaseUrl] = useState(defaultProviderPreset.baseUrl)
  const [apiModel, setApiModel] = useState(defaultProviderPreset.defaultModel)
  const [apiKey, setApiKey] = useState('')
  const [availableApiModels, setAvailableApiModels] = useState<readonly string[]>([])
  const [modelListLoading, setModelListLoading] = useState(false)
  const [modelListNotice, setModelListNotice] = useState<string | null>(null)
  const [manualModelInputMode, setManualModelInputMode] = useState(false)
  const modelListDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const apiModelRef = useRef(apiModel)
  useEffect(() => {
    apiModelRef.current = apiModel
  }, [apiModel])
  const [apiTesting, setApiTesting] = useState(false)
  const [modelApiTestResult, setModelApiTestResult] = useState<M1ModelApiTestResult | null>(null)
  const [testedModelApiConfigFingerprint, setTestedModelApiConfigFingerprint] = useState<
    string | null
  >(null)
  const [modelApiFailure, setModelApiFailure] = useState<ModelApiFailureNotice | null>(null)
  const [modelApiFailureSeq, setModelApiFailureSeq] = useState(0)

  const currentProviderPreset = useMemo(
    () => getModelApiProviderPreset(apiProviderId),
    [apiProviderId],
  )

  const currentModelApiConfigFingerprint = useMemo(
    () =>
      computeModelApiConfigFingerprint({
        baseUrl: apiBaseUrl,
        model: apiModel,
        apiKey,
      }),
    [apiBaseUrl, apiModel, apiKey],
  )

  const builtinUnlocked = canUseBuiltinModelApiChat({
    testResult: modelApiTestResult,
    testedConfigFingerprint: testedModelApiConfigFingerprint,
    currentConfigFingerprint: currentModelApiConfigFingerprint,
    connectionState,
    connectionSource,
  })

  const prevModelApiFailureSeqRef = useRef(0)
  useEffect(() => {
    if (!modelApiFailure || apiTesting) return
    if (prevModelApiFailureSeqRef.current !== modelApiFailureSeq) {
      prevModelApiFailureSeqRef.current = modelApiFailureSeq
      focusRecoveryElement(testModelApiButtonRef.current)
    }
  }, [modelApiFailure, modelApiFailureSeq, apiTesting, testModelApiButtonRef])

  const clearPendingModelListDebounce = useCallback(() => {
    if (modelListDebounceTimerRef.current !== null) {
      clearTimeout(modelListDebounceTimerRef.current)
      modelListDebounceTimerRef.current = null
    }
  }, [])

  const invalidateModelListFetch = useCallback(() => {
    clearPendingModelListDebounce()
    trackerRef.current.modelListFetchEpoch += 1
    setModelListLoading(false)
  }, [clearPendingModelListDebounce, trackerRef])

  const resetModelApiUnlock = useCallback(() => {
    const tracker = trackerRef.current
    tracker.modelApiTestEpoch += 1
    tracker.activeTestRequestId = null
    setApiTesting(false)
    setModelApiTestResult(null)
    setTestedModelApiConfigFingerprint(null)
    setModelApiFailure(null)
  }, [trackerRef])

  const fetchModelApiModels = useCallback(
    async (params: {
      readonly baseUrl: string
      readonly apiKey: string
      readonly providerId: M1ModelApiProviderPresetId
      readonly explicit?: boolean
    }): Promise<void> => {
      clearPendingModelListDebounce()
      const tracker = trackerRef.current
      tracker.modelListFetchEpoch += 1
      const capturedFetchEpoch = tracker.modelListFetchEpoch
      const capturedProjectId = tracker.projectId
      const capturedScopeEpoch = tracker.scopeEpoch

      if (!canAutoFetchModelApiModels(params)) {
        setModelListLoading(false)
        if (params.explicit) {
          const preset = getModelApiProviderPreset(params.providerId)
          setModelListNotice(
            preset.apiKeyOptional
              ? '请先填写有效的服务地址（http:// 或 https://）后再刷新模型列表。'
              : '请先填写有效的服务地址与密钥后再刷新模型列表。',
          )
        }
        return
      }

      if (!connUxProbe.capabilities.listModelApiModels) {
        setAvailableApiModels([])
        setModelListLoading(false)
        setModelListNotice('当前环境未接线自动拉取模型列表，请直接输入模型名。')
        return
      }

      const requestId = allocateRequestId('model-list')
      setModelListLoading(true)
      setModelListNotice(null)

      let result
      try {
        result = await transport.listModels({
          baseUrl: params.baseUrl.trim(),
          apiKey: params.apiKey.trim(),
          projectId: capturedProjectId,
          requestId,
          scopeEpoch: capturedScopeEpoch,
        })
      } catch (err) {
        result = {
          ok: false as const,
          error: normalizeWorkbenchBridgeError(err, '拉取模型列表失败'),
        }
      }

      if (
        !tracker.mounted ||
        tracker.modelListFetchEpoch !== capturedFetchEpoch ||
        tracker.projectId !== capturedProjectId ||
        tracker.scopeEpoch !== capturedScopeEpoch
      ) {
        return
      }

      setModelListLoading(false)
      if (!result.ok) {
        setAvailableApiModels([])
        setModelListNotice(
          `自动拉取模型列表失败（${result.error.code}）：${result.error.message}，请手动输入模型名继续测试。`,
        )
        return
      }

      const cleanedModels: string[] = []
      const seen = new Set<string>()
      for (const raw of result.value.models) {
        const trimmed = raw.trim()
        if (!trimmed || seen.has(trimmed)) continue
        seen.add(trimmed)
        cleanedModels.push(trimmed)
      }

      if (cleanedModels.length === 0) {
        setAvailableApiModels([])
        setModelListNotice('服务商未返回可用模型列表，请手动输入模型名继续测试。')
        return
      }

      const preset = getModelApiProviderPreset(params.providerId)
      const preferred = selectPreferredModelFromList({
        models: cleanedModels,
        defaultModel: result.value.defaultModel,
        presetDefaultModel: preset.defaultModel,
      })

      setAvailableApiModels(cleanedModels)
      setManualModelInputMode(false)
      setModelListNotice(null)
      if (preferred && preferred !== apiModelRef.current) {
        setApiModel(preferred)
        resetModelApiUnlock()
      }
    },
    [
      allocateRequestId,
      clearPendingModelListDebounce,
      connUxProbe.capabilities.listModelApiModels,
      resetModelApiUnlock,
      transport,
      trackerRef,
    ],
  )

  const effectiveModelListNotice = useMemo(() => {
    if (modelListNotice) return modelListNotice
    if (
      showOnboarding &&
      onboardingChoice === 'model-api' &&
      !connUxProbe.capabilities.listModelApiModels &&
      canAutoFetchModelApiModels({
        baseUrl: apiBaseUrl,
        apiKey,
        providerId: apiProviderId,
      })
    ) {
      return '当前环境未接线自动拉取模型列表，请直接输入模型名。'
    }
    return null
  }, [
    modelListNotice,
    showOnboarding,
    onboardingChoice,
    connUxProbe.capabilities.listModelApiModels,
    apiBaseUrl,
    apiKey,
    apiProviderId,
  ])

  useEffect(() => {
    clearPendingModelListDebounce()
    const tracker = trackerRef.current
    tracker.modelListFetchEpoch += 1

    if (!showOnboarding || onboardingChoice !== 'model-api') return
    if (
      !canAutoFetchModelApiModels({
        baseUrl: apiBaseUrl,
        apiKey,
        providerId: apiProviderId,
      })
    ) {
      return
    }
    if (!connUxProbe.capabilities.listModelApiModels) return

    modelListDebounceTimerRef.current = setTimeout(() => {
      modelListDebounceTimerRef.current = null
      void fetchModelApiModels({
        baseUrl: apiBaseUrl,
        apiKey,
        providerId: apiProviderId,
      })
    }, 400)

    return () => {
      clearPendingModelListDebounce()
      tracker.modelListFetchEpoch += 1
    }
  }, [
    showOnboarding,
    onboardingChoice,
    apiProviderId,
    apiBaseUrl,
    apiKey,
    projectId,
    connUxProbe.capabilities.listModelApiModels,
    clearPendingModelListDebounce,
    fetchModelApiModels,
    trackerRef,
  ])

  const handleProviderChange = (nextProviderId: M1ModelApiProviderPresetId): void => {
    const nextPreset = getModelApiProviderPreset(nextProviderId)
    invalidateModelListFetch()
    resetModelApiUnlock()
    setApiProviderId(nextProviderId)
    setApiBaseUrl(nextPreset.baseUrl)
    setApiModel(nextPreset.defaultModel)
    setAvailableApiModels([])
    setModelListNotice(null)
    setManualModelInputMode(false)
  }

  const handleTestModelApi = async (): Promise<void> => {
    setModelApiFailure(null)
    setModelApiTestResult(null)
    setTestedModelApiConfigFingerprint(null)

    const needsApiKey = !currentProviderPreset.apiKeyOptional
    if (!apiBaseUrl.trim() || !apiModel.trim() || (needsApiKey && !apiKey.trim())) {
      setModelApiFailure({
        title: '配置不完整',
        detail: needsApiKey
          ? '请填写服务地址、模型名与密钥后再测试连接。'
          : '请填写服务地址与模型名后再测试连接。',
      })
      setModelApiFailureSeq((seq) => seq + 1)
      return
    }

    if (!probe.capabilities.modelApiTest) {
      setModelApiFailure({
        title: '后端尚未接线/不可用',
        detail: '缺失方法：testM1ModelApiConnection。未通过真实工具往返前不会解锁内置建模对话。',
        code: 'BACKEND_UNAVAILABLE',
      })
      setModelApiFailureSeq((seq) => seq + 1)
      return
    }

    const tracker = trackerRef.current
    const captured = {
      projectId: tracker.projectId,
      scopeEpoch: tracker.scopeEpoch,
      writerEpoch: tracker.writerEpoch,
    }
    tracker.modelApiTestEpoch += 1
    const capturedTestEpoch = tracker.modelApiTestEpoch
    const capturedConfigFingerprint = computeModelApiConfigFingerprint({
      baseUrl: apiBaseUrl,
      model: apiModel,
      apiKey,
    })
    const requestId = allocateRequestId('api-test')
    tracker.activeTestRequestId = requestId
    setApiTesting(true)

    let result
    try {
      result = await transport.testModelConnection({
        baseUrl: apiBaseUrl.trim(),
        model: apiModel.trim(),
        apiKey: apiKey.trim(),
        projectId: captured.projectId,
        requestId,
        scopeEpoch: captured.scopeEpoch,
        contextPreview: true,
      })
    } catch (err) {
      result = {
        ok: false as const,
        error: normalizeWorkbenchBridgeError(err, '模型 API 连接测试异常'),
      }
    }

    if (
      !tracker.mounted ||
      tracker.activeTestRequestId !== requestId ||
      tracker.modelApiTestEpoch !== capturedTestEpoch ||
      !isReplyAcceptedForScope(tracker, captured)
    ) {
      if (tracker.mounted && tracker.activeTestRequestId === requestId) {
        tracker.activeTestRequestId = null
        setApiTesting(false)
      }
      onDiscardedStale()
      return
    }

    tracker.activeTestRequestId = null
    setApiTesting(false)

    if (!result.ok) {
      syncScopeEpochFromAuthError(result.error)
      const classified = classifyModelApiFailure(result.error, null)
      setModelApiFailure({
        title: classified?.title ?? '连接测试失败',
        detail: classified?.detail ?? result.error.message,
        code: result.error.code,
      })
      setModelApiFailureSeq((seq) => seq + 1)
      return
    }

    setModelApiTestResult(result.value)
    const classified = classifyModelApiFailure(null, result.value)
    if (classified) {
      setModelApiFailure({
        title: classified.title,
        detail: classified.detail,
      })
      setModelApiFailureSeq((seq) => seq + 1)
      return
    }

    setTestedModelApiConfigFingerprint(capturedConfigFingerprint)
    setConnectionSource('model-api')
    setConnectionState('connected')
    setClientName(result.value.selectedModel)
    setSkippedConnection(false)
  }

  const resetModelApiForSwitch = useCallback(() => {
    invalidateModelListFetch()
    setAvailableApiModels([])
    setModelListNotice(null)
    setApiTesting(false)
  }, [invalidateModelListFetch])

  return {
    apiProviderId,
    currentProviderPreset,
    apiBaseUrl,
    setApiBaseUrl,
    apiKey,
    setApiKey,
    apiModel,
    setApiModel,
    availableApiModels,
    setAvailableApiModels,
    modelListLoading,
    setModelListNotice,
    effectiveModelListNotice,
    manualModelInputMode,
    setManualModelInputMode,
    modelApiFailure,
    modelApiTestResult,
    builtinUnlocked,
    apiTesting,
    setApiTesting,
    resetModelApiUnlock,
    handleProviderChange,
    fetchModelApiModels,
    handleTestModelApi,
    resetModelApiForSwitch,
  }
}
