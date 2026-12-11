import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// For working on the UI: `npm run dev -w @inspecthub/web` serves the app with hot reload and
// forwards /api to the API on localhost:3000 (the Compose stack), so the browser sees one origin,
// as in production, where the API serves the built app itself (docs/API.md §1).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3000' },
  },
  build: { outDir: 'dist' },
});
