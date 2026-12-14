import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@yantra-runtime': path.resolve(__dirname, '../src/runtime'),
      '@yantra-sdk': path.resolve(__dirname, '../dist/index.js')
    }
  },
  server: {
    fs: {
      allow: ['..']
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
