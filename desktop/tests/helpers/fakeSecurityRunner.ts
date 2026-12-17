import type { KeychainCommandRunner } from '../../main/keychain'

/**
 * 解析 `security -i` 交互命令行中的双引号与反斜杠转义 token。
 */
function parseInteractiveTokens(line: string): string[] {
  const tokens: string[] = []
  let current = ''
  let inQuotes = false
  let hasToken = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '\\' && i + 1 < line.length) {
        current += line[i + 1]
        i += 1
      } else if (ch === '"') {
        inQuotes = false
      } else {
        current += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
      hasToken = true
      continue
    }
    if (/\s/u.test(ch)) {
      if (hasToken) {
        tokens.push(current)
        current = ''
        hasToken = false
      }
      continue
    }
    current += ch
    hasToken = true
  }
  if (hasToken) tokens.push(current)
  return tokens
}

function readFlag(args: string[], flag: string): string | null {
  const index = args.indexOf(flag)
  if (index === -1 || index + 1 >= args.length) return null
  return args[index + 1]
}

/**
 * 非 macOS 平台上的 `security` CLI 测试替身：
 * 严格校验 `MacKeychainStore` 发出的命令名、参数、`-i` stdin 协议，
 * 确保密钥只经 stdin 传入而不出现在命令行参数中。
 */
export function createFakeSecurityRunner(): KeychainCommandRunner {
  const entries = new Map<string, string>()
  const keyOf = (service: string, account: string) => `${service}\0${account}`

  return async (file, args, stdin) => {
    if (file !== 'security') {
      return { code: 127, stdout: '', stderr: `unexpected command: ${file}` }
    }

    if (args[0] === 'find-generic-password') {
      const service = readFlag(args, '-s')
      const account = readFlag(args, '-a')
      if (service === null || account === null || !args.includes('-w')) {
        return { code: 2, stdout: '', stderr: 'invalid find-generic-password arguments' }
      }
      const secret = entries.get(keyOf(service, account))
      if (secret === undefined) {
        return { code: 44, stdout: '', stderr: 'SecKeychainSearchCopyNext: item not found' }
      }
      return { code: 0, stdout: `${secret}\n`, stderr: '' }
    }

    if (args.length === 1 && args[0] === '-i') {
      const lines = (stdin ?? '')
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter((line) => line !== '')
      for (const line of lines) {
        const tokens = parseInteractiveTokens(line)
        if (tokens[0] !== 'add-generic-password' || !tokens.includes('-U')) {
          return { code: 2, stdout: '', stderr: `unsupported interactive command: ${line}` }
        }
        const service = readFlag(tokens, '-s')
        const account = readFlag(tokens, '-a')
        const secret = readFlag(tokens, '-w')
        if (service === null || account === null || secret === null) {
          return { code: 2, stdout: '', stderr: 'missing required flags in add-generic-password' }
        }
        entries.set(keyOf(service, account), secret)
      }
      return { code: 0, stdout: '', stderr: '' }
    }

    if (args[0] === 'delete-generic-password') {
      const service = readFlag(args, '-s')
      const account = readFlag(args, '-a')
      if (service === null || account === null) {
        return { code: 2, stdout: '', stderr: 'invalid delete-generic-password arguments' }
      }
      const existed = entries.delete(keyOf(service, account))
      return existed
        ? { code: 0, stdout: '', stderr: '' }
        : { code: 44, stdout: '', stderr: 'SecKeychainSearchCopyNext: item not found' }
    }

    return { code: 2, stdout: '', stderr: `unsupported security subcommand: ${args.join(' ')}` }
  }
}
