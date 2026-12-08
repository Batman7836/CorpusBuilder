import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: '/CorpusBuilder/',
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/ollama-api': {
        target: 'http://localhost:11434',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/ollama-api/, ''),
      },
    },
  },
  optimizeDeps: {
    exclude: ['pdfjs-dist'],
  },
});
