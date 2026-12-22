import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [vue()],
  build: { chunkSizeWarningLimit: 900 },
  server: { port: 5180, strictPort: true, proxy: { '/api': 'http://127.0.0.1:8001' } },
});
