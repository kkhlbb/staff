import { useCallback } from 'react'
import { useLocalAgentMcp, type UseLocalAgentMcpOptions } from './useLocalAgentMcp'
import { useModelApiConfig, type UseModelApiConfigOptions } from './useModelApiConfig'

export type UseAgentConnectionOptions = UseLocalAgentMcpOptions & UseModelApiConfigOptions

/**
 * Composes Local Agent MCP detection/registration and Model API preset/testing config.
 */
export function useAgentConnection(options: UseAgentConnectionOptions) {
  const localAgent = useLocalAgentMcp(options)
  const modelApi = useModelApiConfig(options)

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
