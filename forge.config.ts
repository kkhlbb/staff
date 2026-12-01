import type { ForgeConfig } from '@electron-forge/shared-types'
import { VitePlugin } from '@electron-forge/plugin-vite'
import path from 'node:path'
import { buildLocalAgent } from './scripts/build-local-agent.mjs'
import { prepareStepAssets } from './scripts/step-assets.mjs'
import { copyPlatformRuntimeNotices } from './scripts/platform-runtime-notices.mjs'

/**
 * 离线打包：本机网络不可用时，@electron/get 仍会去取 SHASUMS256.txt 而失败。
 * 设置 ELECTRON_ZIP_DIR 指向本地缓存目录（含 electron-v<版本>-<平台>-<架构>.zip）
 * 可完全跳过下载；不设置时行为与原来一致（官方下载 + 校验）。
 */
const electronZipDir = process.env.ELECTRON_ZIP_DIR

const resources = [
  prepareStepAssets(),
]

const config: ForgeConfig = {
  packagerConfig: {
    name: '寸链',
    appBundleId: 'com.kkhlbb.cunlian',
    appCopyright: 'Copyright © 2026 Cunlian / 寸链 (MIT License)',
    win32metadata: {
      CompanyName: '寸链 (Cunlian)',
      FileDescription: '寸链 — 机械制图与三维装配公差 Agent 工作台',
      ProductName: '寸链',
      OriginalFilename: '寸链.exe',
      InternalName: '寸链',
    },
    asar: { unpackDir: '.vite/build/m2-worker' },
    // Preserve Vite's package allowlist: no node_modules (old npm/cache) or vendor.
    ignore: file => Boolean(file) && !file.startsWith('/.vite'),
    extraResource: resources,
    afterCopyExtraResources: [async ({ buildPath, platform, arch }) => {
      if (platform === 'darwin') {
        await buildLocalAgent(arch, path.join(buildPath, '寸链.app/Contents/Resources/cunlian-agent'), platform)
      } else if (platform === 'win32') {
        await buildLocalAgent(arch, path.join(buildPath, 'resources/cunlian-agent'), platform)
      }
    }],
    ...(electronZipDir === undefined ? {} : { electronZipDir }),
  },
  hooks: {
    postPackage: async (_config, result) => {
      for (const output of result.outputPaths) copyPlatformRuntimeNotices(output, result.platform, result.arch)
    },
  },
  rebuildConfig: {},
  makers: [],
  plugins: [
    new VitePlugin({
      build: [
        {
          entry: 'desktop/main/index.ts',
          config: 'vite.main.config.ts',
          target: 'main',
        },
        {
          entry: 'desktop/preload/index.ts',
          config: 'vite.preload.config.ts',
          target: 'preload',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.ts',
        },
        {
          name: 'drawing_print',
          config: 'vite.print.config.ts',
        },
      ],
    }),
  ],
}

export default config
