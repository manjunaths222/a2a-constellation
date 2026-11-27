import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// In dev, proxy the relay so live mode works from the Vite server.
const relay = 'http://127.0.0.1:8700'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': relay,
      '/stream': { target: relay, changeOrigin: true },
    },
  },
})
