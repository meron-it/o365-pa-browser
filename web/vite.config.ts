import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev: Vite on 127.0.0.1:5173 proxies /api to the server on 4317 (SSE included).
export default defineConfig({
  plugins: [react()],
  // Local app served from disk: one big bundle is fine (Fluent UI is most of it)
  build: { chunkSizeWarningLimit: 2500 },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:4317', changeOrigin: false } },
  },
});
