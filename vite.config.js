/**
 * vite.config.js — Vite + Vitest project configuration.
 *
 * Wires the React plugin for JSX/Fast Refresh and configures the jsdom test
 * environment with the shared setup file used by the whole test suite.
 */
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    // Component tests need a DOM; jsdom is the configured emulator.
    environment: 'jsdom',
    setupFiles: './src/test/setup.js',
  },
});
