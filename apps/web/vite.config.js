import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // The workspace-linked @openchesscoach/core is CommonJS; without these
  // options Rollup treats it as ESM source and cannot resolve its exports.
  optimizeDeps: {
    include: ['@openchesscoach/core']
  },
  build: {
    commonjsOptions: {
      include: [/chess-core/, /node_modules/]
    }
  },
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:5000' }
  }
});
