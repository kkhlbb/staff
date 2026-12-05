/**
 * 10 家 OpenAI 兼容模型 API 预设与地址校验纯函数模块（从 m1WorkbenchBridge 拆出）。
 */

export type M1ModelApiProviderPresetId =
  | 'deepseek'
  | 'openai'
  | 'zhipu'
  | 'qwen'
  | 'moonshot'
  | 'siliconflow'
  | 'openrouter'
  | 'huawei-agentarts'
  | 'ollama'
  | 'lmstudio'
  | 'custom'

export interface M1ModelApiProviderPreset {
  readonly id: M1ModelApiProviderPresetId
  readonly label: string
  readonly baseUrl: string
  readonly defaultModel: string
  readonly apiKeyOptional: boolean
  readonly isCustom?: boolean
}

export const M1_MODEL_API_PROVIDER_PRESETS: readonly M1ModelApiProviderPreset[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    apiKeyOptional: false,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o',
    apiKeyOptional: false,
  },
  {
    id: 'zhipu',
    label: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-plus',
    apiKeyOptional: false,
  },
  {
    id: 'qwen',
    label: '通义千问（阿里云百炼）',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    apiKeyOptional: false,
  },
  {
    id: 'moonshot',
    label: 'Moonshot / Kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    apiKeyOptional: false,
  },
  {
    id: 'siliconflow',
    label: '硅基流动（SiliconFlow）',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: '',
    apiKeyOptional: false,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: '',
    apiKeyOptional: false,
  },
  {
    id: 'huawei-agentarts',
    label: '华为云 AgentArts（OpenAI 兼容）',
    baseUrl: 'https://api.modelarts-maas.com/v1',
    defaultModel: 'DeepSeek-V3',
    apiKeyOptional: false,
  },
  {
    id: 'ollama',
    label: '本地 Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: '',
    apiKeyOptional: true,
  },
  {
    id: 'lmstudio',
    label: '本地 LM Studio',
    baseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: '',
    apiKeyOptional: true,
  },
  {
    id: 'custom',
    label: '自定义 OpenAI 兼容地址',
    baseUrl: '',
    defaultModel: '',
    apiKeyOptional: false,
    isCustom: true,
  },
] as const

export const DEFAULT_M1_MODEL_API_PROVIDER_ID: M1ModelApiProviderPresetId = 'deepseek'

export function getModelApiProviderPreset(
  id: M1ModelApiProviderPresetId,
): M1ModelApiProviderPreset {
  return (
    M1_MODEL_API_PROVIDER_PRESETS.find((preset) => preset.id === id) ??
    M1_MODEL_API_PROVIDER_PRESETS[M1_MODEL_API_PROVIDER_PRESETS.length - 1]
  )
}

export function findModelApiProviderPresetByUrl(
  baseUrl: string,
): M1ModelApiProviderPreset | null {
  const normalized = baseUrl.trim().replace(/\/+$/, '').toLowerCase()
  if (!normalized) return null
  for (const preset of M1_MODEL_API_PROVIDER_PRESETS) {
    if (preset.isCustom || !preset.baseUrl) continue
    if (preset.baseUrl.replace(/\/+$/, '').toLowerCase() === normalized) {
      return preset
    }
  }
  return null
}

export function isValidModelApiBaseUrl(baseUrl: string): boolean {
  const trimmed = baseUrl.trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname.trim().length > 0
    )
  } catch {
    return false
  }
}

export function canAutoFetchModelApiModels(params: {
  readonly baseUrl: string
  readonly apiKey: string
  readonly providerId: M1ModelApiProviderPresetId
}): boolean {
  if (!isValidModelApiBaseUrl(params.baseUrl)) {
    return false
  }
  const preset = getModelApiProviderPreset(params.providerId)
  return preset.apiKeyOptional || params.apiKey.trim().length > 0
}

export function selectPreferredModelFromList(params: {
  readonly models: readonly string[]
  readonly defaultModel: string | null
  readonly presetDefaultModel: string
}): string {
  const cleaned: string[] = []
  const seen = new Set<string>()
  for (const raw of params.models) {
    const trimmed = raw.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    cleaned.push(trimmed)
  }
  if (cleaned.length === 0) return ''

  const backendDefault = params.defaultModel?.trim() ?? ''
  if (backendDefault && cleaned.includes(backendDefault)) {
    return backendDefault
  }

  const presetDefault = params.presetDefaultModel.trim()
  if (presetDefault && cleaned.includes(presetDefault)) {
    return presetDefault
  }

  return cleaned[0]
}
