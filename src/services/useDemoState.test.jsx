/**
 * useDemoState.test.jsx — Tests for the persistence hook: sync, fallbacks and recovery.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useDemoState } from './useDemoState.js';

/**
 * Harness component for the useDemoState persistence hook.
 */
function Counter() {
  const [items, setItems] = useDemoState('test-items', []);
  return <><span>{items.length} items</span><button onClick={() => setItems((previous) => [...previous, 'new'])}>Add</button></>;
}

describe('demo data persistence', () => {
  it('synchronizes separate mounted consumers and consecutive updates', () => {
    function Shared({ label }) {
      const [items, set] = useDemoState('shared', []);
      return <button onClick={() => { set((v) => [...v, 1]); set((v) => [...v, 2]); }}>{label}: {items.length}</button>;
    }
    render(<><Shared label="A" /><Shared label="B" /></>);
    fireEvent.click(screen.getByText('A: 0'));
    expect(screen.getByText('B: 2')).toBeInTheDocument();
  });
  it('persists object settings and receives cross-tab updates', () => {
    localStorage.setItem('officeflow:settings', JSON.stringify({ annualLeave: 25 }));
    function Settings() { const [value] = useDemoState('settings', { annualLeave: 18 }); return <span>Quota {value.annualLeave}</span>; }
    render(<Settings />);
    expect(screen.getByText('Quota 25')).toBeInTheDocument();
    act(() => {
      localStorage.setItem('officeflow:settings', JSON.stringify({ annualLeave: 30 }));
      window.dispatchEvent(new StorageEvent('storage', { key: 'officeflow:settings', newValue: JSON.stringify({ annualLeave: 30 }) }));
    });
    expect(screen.getByText('Quota 30')).toBeInTheDocument();
  });
  it.each(['broken json', '{}', 'null'])('recovers from invalid stored collection %s', (stored) => {
    localStorage.setItem('officeflow:test-items', stored);
    render(<Counter />);
    expect(screen.getByText('0 items')).toBeInTheDocument();
  });

  it('continues in memory when storage is unavailable', () => {
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Blocked'); });
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Full'); });
    try {
      render(<Counter />);
      fireEvent.click(screen.getByText('Add'));
      expect(screen.getByText('1 items')).toBeInTheDocument();
    } finally {
      read.mockRestore();
      write.mockRestore();
    }
  });
  it('does not lose consecutive in-memory changes when storage reads work but writes fail', () => {
    localStorage.setItem('officeflow:test-items', '[]');
    render(<Counter />);
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Full'); });
    try {
      fireEvent.click(screen.getByText('Add'));
      fireEvent.click(screen.getByText('Add'));
      expect(screen.getByText('2 items')).toBeInTheDocument();
    } finally { spy.mockRestore(); }
  });
  it('retains updates after unmount and remount', () => {
    const page = render(<Counter />);
    fireEvent.click(screen.getByText('Add'));
    page.unmount();
    render(<Counter />);
    expect(screen.getByText('1 items')).toBeInTheDocument();
    localStorage.removeItem('officeflow:test-items');
  });
});
