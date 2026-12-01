import { DesktopAgentWorkspace } from './workspace/project-agent/DesktopAgentWorkspace'

export type DesktopHashRouteKind = 'desktop-m1-workbench'

export interface ResolveDesktopHashRouteOptions {
  readonly isDesktopRuntime?: boolean
}

/**
 * 桌面端主入口路由解析：统一进入寸链 M1 双入口工作台。
 */
// eslint-disable-next-line react-refresh/only-export-components
export function resolveDesktopHashRoute(
  _hash: string,
  _options?: ResolveDesktopHashRouteOptions,
): DesktopHashRouteKind {
  void _hash
  void _options
  return 'desktop-m1-workbench'
}

function App() {
  return <DesktopAgentWorkspace />
}

export default App
