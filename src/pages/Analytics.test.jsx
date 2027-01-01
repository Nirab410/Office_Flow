/**
 * Analytics.test.jsx — Tests for workload grouping, charts and the CSV export.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Analytics from './Analytics.jsx';
import { PageTestAuthProvider as AuthProvider } from '../test/PageTestAuthProvider.jsx';
import { useDemoState } from '../services/useDemoState.js';
import { demoUsers, initialTasks } from '../services/mockData.js';

/**
 * External editor that replaces tasks/users in shared state.
 */
function LiveEditor() {
  const [, setTasks] = useDemoState('tasks', initialTasks);
  const [, setUsers] = useDemoState('users', demoUsers);
  return <button onClick={() => { setUsers([{ id: 'live-user', name: 'Live Person', department: 'Updated department' }]); setTasks([{ id: 'live-task', assigneeId: 'live-user', status: 'Completed' }]); }}>Update workspace</button>;
}

/**
 * Sign in as the given role and render the analytics page.
 */
function open(role = 'manager') {
  sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id: 'manager-1', name: 'Test User', role }));
  return render(<AuthProvider><Analytics /></AuthProvider>);
}
describe('Analytics workload reporting', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  it('downloads quoted CSV with formula neutralization, CRLF rows and no receipt data', async () => {
    const department = '=HYPERLINK("bad"),\nFinance';
    localStorage.setItem('officeflow:users', JSON.stringify([{ id: 'u1', name: 'Anna', department }]));
    localStorage.setItem('officeflow:tasks', JSON.stringify([{ id: 't1', assigneeId: 'u1', status: 'To Do' }]));
    const createObjectURL = vi.fn(() => 'blob:report'); const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', class extends URL { static createObjectURL = createObjectURL; static revokeObjectURL = revokeObjectURL; });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    open(); fireEvent.click(screen.getByRole('button', { name: /Download CSV/ }));
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    expect(click.mock.instances[0].download).toBe('officeflow-workload.csv');
    const blob = createObjectURL.mock.calls[0][0];
    const text = await new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsText(blob); });
    expect(text).toContain('"Department","Total tasks","Open","Completed","People"\r\n');
    expect(text).toContain('"\'=HYPERLINK(""bad""),\nFinance","1","1","0","1"');
    expect(text).not.toContain('data:');
  });
  it.each(['manager', 'hr', 'admin'])('allows %s and groups actual tasks by user department', (role) => {
    localStorage.setItem('officeflow:users', JSON.stringify([{ id: 'u1', name: 'Anna', department: 'Design' }, { id: 'u2', name: 'Ben', department: 'Engineering' }]));
    localStorage.setItem('officeflow:tasks', JSON.stringify([
      { id: 't1', title: 'One', assigneeId: 'u1', status: 'To Do' },
      { id: 't2', title: 'Two', assigneeId: 'u1', status: 'Completed' },
      { id: 't3', title: 'Three', assigneeId: 'u2', status: 'In Progress' },
      { id: 't4', title: 'Four', assigneeId: 'missing', status: 'To Do' },
    ]));
    open(role);
    const table = screen.getByRole('table', { name: 'Department workload' });
    expect(within(table).getByText('Design').closest('tr')).toHaveTextContent('Design2111');
    expect(within(table).getByText('Engineering').closest('tr')).toHaveTextContent('Engineering1101');
    expect(within(table).getByText('Unassigned').closest('tr')).toHaveTextContent('Unassigned1100');
    expect(screen.getByRole('img', { name: /Department workload chart/ })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Task status chart/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download CSV/ })).toBeInTheDocument();
  });
  it('reacts to task and user edits from another mounted module without a reload', () => {
    sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id: 'manager-1', name: 'Manager', role: 'manager' }));
    render(<AuthProvider><Analytics /><LiveEditor /></AuthProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Update workspace' }));
    const table = screen.getByRole('table', { name: 'Department workload' });
    expect(within(table).getByText('Updated department').closest('tr')).toHaveTextContent('Updated department1011');
    expect(within(table).queryByText('Finance')).not.toBeInTheDocument();
  });
  it('denies employees even when directly rendered', () => {
    open('employee');
    expect(screen.getByRole('alert')).toHaveTextContent('not available');
    expect(screen.queryByRole('button', { name: /Download CSV/ })).not.toBeInTheDocument();
  });
  it('renders empty states without invalid chart geometry', () => {
    localStorage.setItem('officeflow:tasks', '[]'); localStorage.setItem('officeflow:users', '[]'); open();
    expect(screen.getByText('No task data available.')).toBeInTheDocument();
    expect(document.querySelector('svg')?.outerHTML).not.toMatch(/NaN|Infinity/);
  });
});
