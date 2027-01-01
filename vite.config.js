/**
 * vite.config.js — Vite + Vitest project configuration.
 *
 * Wires the React plugin for JSX/Fast Refresh and configures the jsdom test
 * environment with the shared setup file used by the whole test suite.
 */
import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3001', changeOrigin: false },
    },
  },
  test: {
    // Backend suites use Node's test runner and do not need the browser setup.
    exclude: [...configDefaults.exclude, 'backend/**'],
    // Component tests need a DOM; jsdom is the configured emulator.
    environment: 'jsdom',
    setupFiles: './src/test/setup.js',
  },
});
