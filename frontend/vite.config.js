import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import pankowPlugin from '@cloudron/pankow/vite-plugin';

export default defineConfig({
  plugins: [pankowPlugin({ versionCheck: true }), vue()],
  build: {
    outDir: 'dist',
    emptyOutDir: true
  },
  server: {
    fs: {
      allow: ['../../../']
    },
    proxy: {
      '/api': 'http://localhost:3000',
      '/auth': 'http://localhost:3000'
    },
    historyApiFallback: true
  }
});
