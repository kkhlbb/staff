/**
 * M1/M2/M3 工作台鸭子类型 Bridge 共享探测与方法绑定工具。
 * 消除四个 Bridge 文件里重复的 `window.cunlian` 探测、`bindMethod` 与 `missingMethods` 样板代码。
 */

export function getWindowCunlianCandidate(): unknown {
  return typeof window !== 'undefined' ? (window as { cunlian?: unknown }).cunlian : undefined
}

export function probeDuckBridge<TBridge extends object, K extends Extract<keyof TBridge, string>>(
  candidate: unknown,
  methodNames: readonly K[],
): {
  readonly bridge: Partial<TBridge>
  readonly missingMethods: readonly K[]
  readonly anyAvailable: boolean
} {
  const record =
    candidate !== null && typeof candidate === 'object'
      ? (candidate as Record<string, unknown>)
      : null

  const bridge: Partial<TBridge> = {}
  const missingMethods: K[] = []
  let availableCount = 0

  for (const name of methodNames) {
    if (record && typeof record[name] === 'function') {
      const fn = record[name] as (...args: unknown[]) => unknown
      ;(bridge as Record<string, unknown>)[name] = (...args: unknown[]) => fn.apply(record, args)
      availableCount += 1
    } else {
      missingMethods.push(name)
    }
  }

  return {
    bridge,
    missingMethods,
    anyAvailable: availableCount > 0,
  }
}
