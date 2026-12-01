import { useCallback, useEffect, useRef } from 'react'
import { useLocalAgentMcp, type UseLocalAgentMcpOptions } from './useLocalAgentMcp'
import { useModelApiConfig, type UseModelApiConfigOptions } from './useModelApiConfig'

export type UseAgentConnectionOptions = UseLocalAgentMcpOptions &
  UseModelApiConfigOptions & {
    readonly onLocalAgentRegistered?: (agentId: string, agentName: string) => void
  }

/**
 * Composes Local Agent MCP detection/registration and Model API preset/testing config.
 */
export function useAgentConnection(options: UseAgentConnectionOptions) {
  const localAgent = useLocalAgentMcp(options)
  const modelApi = useModelApiConfig(options)
  const onLocalAgentRegisteredRef = useRef(options.onLocalAgentRegistered)
  const lastNotifiedFeedbackRef = useRef<typeof localAgent.registerFeedback>(null)

  useEffect(() => {
    onLocalAgentRegisteredRef.current = options.onLocalAgentRegistered
  }, [options.onLocalAgentRegistered])

  useEffect(() => {
    const feedback = localAgent.registerFeedback
    if (feedback && feedback.ok && feedback !== lastNotifiedFeedbackRef.current) {
      lastNotifiedFeedbackRef.current = feedback
      onLocalAgentRegisteredRef.current?.(feedback.agentId, feedback.agentName)
    }
  }, [localAgent.registerFeedback])

  const { setObjectRefCopyFeedback, ...localAgentPublic } = localAgent
  const { resetModelApiForSwitch, setApiTesting, ...modelApiPublic } = modelApi

  const resetForProjectSwitch = useCallback(() => {
    resetModelApiForSwitch()
    setObjectRefCopyFeedback(null)
  }, [resetModelApiForSwitch, setObjectRefCopyFeedback])

  return {
    ...localAgentPublic,
    ...modelApiPublic,
    setObjectRefCopyFeedback,
    setApiTesting,
    resetForProjectSwitch,
  }
}
