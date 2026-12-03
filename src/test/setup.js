/**
 * setup.js — Shared Vitest/jsdom environment setup.
 *
 * Installs browser APIs that jsdom omits (matchMedia) and neutralises CSS
 * transitions so Bootstrap component tests settle deterministically, then
 * clears storage between tests to keep the demo state isolated.
 */
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

// jsdom has no viewport media-query API. Keep drawer tests in mobile mode.
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return false; },
  }),
});

// Standalone page tests do not import Bootstrap CSS; give transition helpers
// valid computed timings rather than allowing parseFloat('') to become NaN.
const transitionStyles = document.createElement('style');
transitionStyles.textContent = '* { transition-duration: 0s; transition-delay: 0s; }';
document.head.appendChild(transitionStyles);

// Reset the DOM and both storages after every test for full isolation.
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});
