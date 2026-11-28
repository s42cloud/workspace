import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import pankowPlugin from '@cloudron/pankow/vite-plugin';
import { resolve } from 'node:path';

// index.html is the workspace. The oidc_*.html pages are ejs templates that the OpenID provider renders (src/oidc/interactions.js)
const PAGES = [ 'index', 'oidc_login', 'oidc_error', 'oidc_interaction_confirm', 'oidc_interaction_abort', 'oidc_device_input', 'oidc_device_confirm', 'oidc_device_success' ];

export default defineConfig({
  plugins: [pankowPlugin({ versionCheck: true }), vue()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: Object.fromEntries(PAGES.map(page => [ page, resolve(import.meta.dirname, `${page}.html`) ]))
    }
  },
  server: {
    fs: {
      allow: ['../../../']
    },
    proxy: {
      '/api': 'http://localhost:3000',
      '/auth': 'http://localhost:3000'
    }
  }
});
