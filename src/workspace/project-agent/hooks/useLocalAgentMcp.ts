import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type MutableRefObject,
} from 'react'
import type { ElectronTransport } from '../../../transport/electronTransport'
import {
  buildLocalAgentConfigSnippet,
  isReplyAcceptedForScope,
  normalizeWorkbenchBridgeError,
  sortDetectedLocalAgents,
  type M1ConnectionStatusSnapshot,
  type M1DetectedLocalAgent,
  type M1LocalAgentId,
  type M1LocalAgentInstallInfo,
  type M1WorkbenchErrorPayload,
} from '../m1WorkbenchBridge'
import { copyText, type OnboardingChoice, type WorkbenchTracker } from '../workbenchHelpers'
import type { LocalAgentRegisterFeedback } from '../components/OnboardingWizard'

export interface UseLocalAgentMcpOptions {
  readonly transport: ElectronTransport
  readonly trackerRef: MutableRefObject<WorkbenchTracker>
  readonly showOnboarding: boolean
  readonly onboardingChoice: OnboardingChoice
  readonly applyConnectionSnapshot: (snap: M1ConnectionStatusSnapshot) => void
  readonly syncScopeEpochFromAuthError: (error: M1WorkbenchErrorPayload) => number | null
  readonly onDiscardedStale: () => void
  readonly clipboardWriter?: (text: string) => Promise<void> | void
}

/**
 * Manages Local Agent MCP installation info, client auto-detection,
 * one-click registration, connection status polling, and copy feedback.
 */
export function useLocalAgentMcp({
  transport,
  trackerRef,
  showOnboarding,
  onboardingChoice,
  applyConnectionSnapshot,
  syncScopeEpochFromAuthError,
  onDiscardedStale,
  clipboardWriter,
}: UseLocalAgentMcpOptions) {
  const probe = transport.probes.m1
  const connUxProbe = transport.probes.connUx

  const [installInfo, setInstallInfo] = useState<M1LocalAgentInstallInfo | null>(null)
  const [localAgentNotice, setLocalAgentNotice] = useState<string | null>(null)
  const [localAgentCopyFeedback, setLocalAgentCopyFeedback] = useState<string | null>(null)
  const [objectRefCopyFeedback, setObjectRefCopyFeedback] = useState<string | null>(null)
  const [statusChecking, setStatusChecking] = useState(false)
  const [detectedLocalAgents, setDetectedLocalAgents] = useState<readonly M1DetectedLocalAgent[]>(
    [],
  )
  const [detectingLocalAgents, setDetectingLocalAgents] = useState(false)
  const [localAgentDetectCompleted, setLocalAgentDetectCompleted] = useState(false)
  const [localAgentDetectError, setLocalAgentDetectError] = useState<string | null>(null)
  const [registeringAgentId, setRegisteringAgentId] = useState<M1LocalAgentId | null>(null)
  const [registerFeedback, setRegisterFeedback] = useState<LocalAgentRegisterFeedback | null>(null)

  useEffect(() => {
    if (!probe.capabilities.localAgentInstallInfo) {
      return
    }
    const tracker = trackerRef.current
    let cancelled = false
    void transport
      .getLocalAgentInstallInfo()
      .then((res) => {
        if (cancelled || !tracker.mounted) return
        if (res.ok) {
          setInstallInfo(res.value)
        }
      })
      .catch(() => {
        // Keep honest fallback display
      })
    return () => {
      cancelled = true
    }
  }, [probe.capabilities.localAgentInstallInfo, transport, trackerRef])

  const localAgentConfig = useMemo(
    () => buildLocalAgentConfigSnippet(installInfo),
    [installInfo],
  )

  const sortedDetectedLocalAgents = useMemo(
    () => sortDetectedLocalAgents(detectedLocalAgents),
    [detectedLocalAgents],
  )

  const handleCopy = useCallback(
    async (text: string, label: string, target: 'local-agent' | 'object-ref') => {
      const ok = await copyText(text, clipboardWriter)
      const spacer = /^[A-Za-z0-9]/.test(label) ? ' ' : ''
      const message = ok
        ? `已复制${spacer}${label}`
        : `复制${spacer}${label}失败，请手动复制`
      if (target === 'local-agent') {
        setLocalAgentCopyFeedback(message)
      } else {
        setObjectRefCopyFeedback(message)
      }
    },
    [clipboardWriter],
  )

  const handleRefreshConnectionStatus = async (): Promise<void> => {
    setLocalAgentNotice(null)
    if (!probe.capabilities.connectionStatus) {
      setLocalAgentNotice('后端尚未接线/不可用（缺失方法：getM1ConnectionStatus），无法检测本地 Agent 状态。')
      return
    }
    const tracker = trackerRef.current
    const captured = {
      projectId: tracker.projectId,
      scopeEpoch: tracker.scopeEpoch,
      writerEpoch: tracker.writerEpoch,
    }
    setStatusChecking(true)
    let result
    try {
      result = await transport.getConnectionStatus({
        projectId: captured.projectId,
        scopeEpoch: captured.scopeEpoch,
      })
    } catch (err) {
      result = {
        ok: false as const,
        error: normalizeWorkbenchBridgeError(err, '检测本地 Agent 状态失败'),
      }
    }
    if (!tracker.mounted || !isReplyAcceptedForScope(tracker, captured)) {
      onDiscardedStale()
      return
    }
    setStatusChecking(false)
    if (!result.ok) {
      syncScopeEpochFromAuthError(result.error)
      setLocalAgentNotice(`检测失败（${result.error.code}）：${result.error.message}`)
      return
    }
    const snap = result.value
    applyConnectionSnapshot(snap)
    setLocalAgentNotice(
      snap.connectionState === 'connected'
        ? `已检测到客户端 ${snap.clientName ?? '本地 Agent'} 握手成功。`
        : '当前尚未检测到已握手的本地 Agent 客户端。',
    )
  }

  const handleDetectLocalAgents = useCallback(async (): Promise<void> => {
    const tracker = trackerRef.current
    tracker.detectLocalAgentsEpoch += 1
    const capturedEpoch = tracker.detectLocalAgentsEpoch
    setLocalAgentDetectError(null)

    if (!connUxProbe.capabilities.detectLocalAgents) {
      setDetectingLocalAgents(false)
      setLocalAgentDetectCompleted(false)
      setDetectedLocalAgents([])
      return
    }

    setDetectingLocalAgents(true)
    let result
    try {
      result = await transport.detectLocalAgents()
    } catch (err) {
      result = {
        ok: false as const,
        error: normalizeWorkbenchBridgeError(err, '检测本地 Agent 客户端失败'),
      }
    }

    if (!tracker.mounted || tracker.detectLocalAgentsEpoch !== capturedEpoch) {
      return
    }

    setDetectingLocalAgents(false)
    setLocalAgentDetectCompleted(true)
    if (!result.ok) {
      setLocalAgentDetectError(`检测失败（${result.error.code}）：${result.error.message}`)
      return
    }
    setDetectedLocalAgents(result.value.agents)
  }, [connUxProbe.capabilities.detectLocalAgents, transport, trackerRef])

  useEffect(() => {
    if (
      !showOnboarding ||
      onboardingChoice !== 'local-agent' ||
      !connUxProbe.capabilities.detectLocalAgents
    ) {
      return
    }
    const tracker = trackerRef.current
    tracker.detectLocalAgentsEpoch += 1
    const capturedEpoch = tracker.detectLocalAgentsEpoch
    let cancelled = false

    void transport
      .detectLocalAgents()
      .then((result) => {
        if (cancelled || !tracker.mounted || tracker.detectLocalAgentsEpoch !== capturedEpoch) {
          return
        }
        setDetectingLocalAgents(false)
        setLocalAgentDetectCompleted(true)
        if (!result.ok) {
          setLocalAgentDetectError(`检测失败（${result.error.code}）：${result.error.message}`)
          return
        }
        setLocalAgentDetectError(null)
        setDetectedLocalAgents(result.value.agents)
      })
      .catch((err) => {
        if (cancelled || !tracker.mounted || tracker.detectLocalAgentsEpoch !== capturedEpoch) {
          return
        }
        const normalized = normalizeWorkbenchBridgeError(err, '检测本地 Agent 客户端失败')
        setDetectingLocalAgents(false)
        setLocalAgentDetectCompleted(true)
        setLocalAgentDetectError(`检测失败（${normalized.code}）：${normalized.message}`)
      })

    return () => {
      cancelled = true
      tracker.detectLocalAgentsEpoch += 1
    }
  }, [showOnboarding, onboardingChoice, connUxProbe.capabilities.detectLocalAgents, transport, trackerRef])

  const handleRegisterLocalAgent = useCallback(
    async (agent: M1DetectedLocalAgent): Promise<void> => {
      setRegisterFeedback(null)
      if (!connUxProbe.capabilities.registerLocalAgent) {
        setRegisterFeedback({
          ok: false,
          agentId: agent.id,
          agentName: agent.name,
          message:
            '后端尚未接线/不可用（缺失方法：registerM1LocalAgent），请展开下方手动复制 MCP 配置。',
        })
        return
      }

      const tracker = trackerRef.current
      tracker.registerLocalAgentEpoch += 1
      const capturedEpoch = tracker.registerLocalAgentEpoch
      setRegisteringAgentId(agent.id)

      let result
      try {
        result = await transport.registerLocalAgent({ agentId: agent.id })
      } catch (err) {
        result = {
          ok: false as const,
          error: normalizeWorkbenchBridgeError(err, `配置 ${agent.name} 连接失败`),
        }
      }

      if (!tracker.mounted || tracker.registerLocalAgentEpoch !== capturedEpoch) {
        return
      }

      setRegisteringAgentId(null)
      if (!result.ok) {
        setRegisterFeedback({
          ok: false,
          agentId: agent.id,
          agentName: agent.name,
          message: `配置 ${agent.name} 失败（${result.error.code}）：${result.error.message}`,
        })
        return
      }

      const registered = result.value
      setDetectedLocalAgents((prev) =>
        prev.map((item) =>
          item.id === registered.agentId
            ? {
                ...item,
                configured: true,
                configPath: registered.configPath ?? item.configPath,
              }
            : item,
        ),
      )
      setRegisterFeedback({
        ok: true,
        agentId: registered.agentId,
        agentName: registered.name,
        message: registered.message || `已为 ${registered.name} 配置寸链连接`,
        configPath: registered.configPath,
        backupPath: registered.backupPath,
        requiresRestart: registered.requiresRestart,
      })
    },
    [connUxProbe.capabilities.registerLocalAgent, transport, trackerRef],
  )

  return {
    localAgentConfig,
    localAgentNotice,
    localAgentCopyFeedback,
    objectRefCopyFeedback,
    setObjectRefCopyFeedback,
    statusChecking,
    detectingLocalAgents,
    localAgentDetectCompleted,
    localAgentDetectError,
    sortedDetectedLocalAgents,
    registeringAgentId,
    registerFeedback,
    handleDetectLocalAgents,
    handleRegisterLocalAgent,
    handleCopy,
    handleRefreshConnectionStatus,
  }
}
