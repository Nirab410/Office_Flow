/**
 * useSimulatedLoading.js — Artificial loading state for the demo screens.
 *
 * Every feature page briefly renders a spinner before showing its data, so the
 * prototype reads like a network-backed app. That behaviour was previously
 * enforced by an identical `setTimeout` effect copy-pasted into each page; this
 * hook is the single implementation of it.
 */
import { useEffect, useState } from 'react';

/**
 * Report a short "loading" state so a page can show its spinner first.
 *
 * The timer restarts whenever `dependency` changes, so switching the active
 * role re-plays the loading state. Passing no dependency keeps a single run for
 * the lifetime of the component.
 *
 * @param {*} [dependency] - Value whose change should restart the timer
 *   (typically the active role).
 * @param {number} [delayMs=250] - How long the loading state persists, in ms.
 * @returns {boolean} `true` while the simulated load is in progress.
 */
export function useSimulatedLoading(dependency, delayMs = 250) {
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setIsLoading(false), delayMs);
    return () => clearTimeout(timer);
  }, [dependency, delayMs]);

  return isLoading;
}
