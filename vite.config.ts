import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // the export engine (video encoder + AAC encoder) is large and loads only when exporting
  build: { chunkSizeWarningLimit: 1500 },
})
