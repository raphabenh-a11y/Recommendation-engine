import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:5001',
        changeOrigin: true,
        // 90s timeout: accommodates the blocking /api/evaluation/run (~60s)
        timeout: 90000,
        proxyTimeout: 90000,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})
