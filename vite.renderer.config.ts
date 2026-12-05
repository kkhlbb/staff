import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  cacheDir: 'node_modules/.vite-renderer',
  plugins: [react()],
  build: {
    rollupOptions: {
      input: fileURLToPath(new URL('./index.desktop.html', import.meta.url)),
    },
  },
})
