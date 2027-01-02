import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext.jsx';
import { ApiError } from '../services/apiClient.js';
import { taskApi } from '../services/taskApi.js';
import TaskManagement from './TaskManagement.jsx';

vi.mock('../services/taskApi.js', async importOriginal => ({
  ...await importOriginal(), taskApi: { listTasks: vi.fn() },
}));
const ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const OTHER = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const user = { id: ID, name: 'Ayesha', email: 'ayesha@example.test', role: 'manager', active: true };
const task = (id = 9, values = {}) => ({ id, title: 'Database task ' + id, description: 'Shared office work',
  priority: 'medium', status: 'in_progress', dueDate: '2027-01-05',
  assignees: [{ id: ID, name: 'Ayesha' }, { id: OTHER, name: 'Hasan' }], ...values });
const page = (tasks = [task()], pagination = {}) => ({ tasks,
  pagination: { limit: 20, hasMore: false, nextBeforeId: null, ...pagination } });
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function renderPage(identity = user) {
  const tree = account => <AuthContext.Provider value={{ currentUser: account }}><TaskManagement /></AuthContext.Provider>;
  const view = render(tree(identity));
  return { ...view, setUser(account) { view.rerender(tree(account)); } };
}
beforeEach(() => { taskApi.listTasks.mockReset(); taskApi.listTasks.mockResolvedValue(page()); });

describe('server-backed task screen', () => {
  it('shows server tasks instead of browser demo tasks and does not persist server records locally', async () => {
    localStorage.setItem('officeflow:tasks', JSON.stringify([{ id: 'demo', title: 'Old browser task' }]));
    const before = localStorage.getItem('officeflow:tasks');
    renderPage();
    expect(await screen.findByText('Database task 9')).toBeInTheDocument();
    expect(screen.queryByText('Old browser task')).not.toBeInTheDocument();
    expect(screen.queryByText('Prepare monthly report')).not.toBeInTheDocument();
    expect(localStorage.getItem('officeflow:tasks')).toBe(before);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('Database task 9');
    expect(taskApi.listTasks).toHaveBeenCalledWith(expect.objectContaining({ limit: 20 }), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(screen.getByRole('button', { name: 'Edit Database task 9' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Database task 9' })).toBeInTheDocument();
  });

  it('renders multiple assignees, database labels and calendar dates with read-only statuses for HR', async () => {
    taskApi.listTasks.mockResolvedValue(page([task(9, { status: 'cancelled', priority: 'urgent' })]));
    renderPage({ ...user, role: 'hr' });
    const row = (await screen.findByText('Database task 9')).closest('tr');
    expect(within(row).getByText('Ayesha')).toBeInTheDocument();
    expect(within(row).getByText('Hasan')).toBeInTheDocument();
    expect(within(row).getByText('Cancelled')).toBeInTheDocument();
    expect(within(row).getByText('Urgent')).toHaveClass('bg-danger');
    expect(within(row).getByText('2027-01-05')).toHaveAttribute('datetime', '2027-01-05');
    expect(within(row).queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('supports unassigned tasks and missing due dates without inventing values', async () => {
    taskApi.listTasks.mockResolvedValue(page([task(9, { assignees: [], dueDate: null })]));
    renderPage();
    await screen.findByText('Database task 9');
    expect(screen.getByText('Unassigned')).toBeInTheDocument();
    expect(screen.getByText('Not set')).toBeInTheDocument();
    expect(screen.getByText('Medium', { selector: '.badge' })).toHaveClass('text-dark');
  });

  it('shows real loading until a response arrives and never flashes a demo or empty result', async () => {
    const pending = deferred();
    taskApi.listTasks.mockReturnValueOnce(pending.promise);
    renderPage();
    expect(screen.getByRole('status')).toHaveTextContent('Loading tasks...');
    expect(screen.queryByText(/No tasks/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh tasks' })).toBeDisabled();
    await act(async () => pending.resolve(page()));
    expect(await screen.findByText('Database task 9')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows the authorized empty-state message when the API has no tasks', async () => {
    taskApi.listTasks.mockResolvedValue(page([]));
    renderPage({ ...user, role: 'employee' });
    expect(await screen.findByText('No tasks are available for your account yet.')).toBeInTheDocument();
    expect(screen.getByText('0 tasks on this page')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Assignee' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  });

  it('sends status, priority and assignee filters to the server', async () => {
    renderPage();
    await screen.findByText('Database task 9');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'completed' } });
    await waitFor(() => expect(taskApi.listTasks).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'completed', beforeId: undefined }), expect.anything()));
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'urgent' } });
    await waitFor(() => expect(taskApi.listTasks).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'completed', priority: 'urgent' }), expect.anything()));
    fireEvent.change(screen.getByLabelText('Assignee'), { target: { value: OTHER } });
    await waitFor(() => expect(taskApi.listTasks).toHaveBeenLastCalledWith(expect.objectContaining({ assigneeId: OTHER }), expect.anything()));
  });

  it('debounces search and sends only the final trimmed text', async () => {
    renderPage();
    await screen.findByText('Database task 9');
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'bud' } });
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: '  budget  ' } });
    expect(taskApi.listTasks).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(taskApi.listTasks).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'budget' }), expect.anything()));
    expect(taskApi.listTasks).toHaveBeenCalledTimes(2);
  });

  it('uses API cursors for the next page and requests the previous page afresh', async () => {
    const first = page(Array.from({ length: 20 }, (_, index) => task(50 - index)), { hasMore: true, nextBeforeId: 31 });
    taskApi.listTasks.mockResolvedValueOnce(first).mockResolvedValueOnce(page([task(30)])).mockResolvedValueOnce(first);
    renderPage();
    await screen.findByText('Database task 50');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('Database task 30')).toBeInTheDocument();
    expect(screen.queryByText('Database task 50')).not.toBeInTheDocument();
    expect(screen.getByText('Page 2')).toBeInTheDocument();
    expect(taskApi.listTasks).toHaveBeenNthCalledWith(2, expect.objectContaining({ beforeId: 31 }), expect.anything());
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(await screen.findByText('Database task 50')).toBeInTheDocument();
    expect(screen.getByText('Page 1')).toBeInTheDocument();
    expect(taskApi.listTasks).toHaveBeenNthCalledWith(3, expect.objectContaining({ beforeId: undefined }), expect.anything());
  });

  it('changing a filter resets pagination to the first page and clears the previous rows', async () => {
    const pending = deferred();
    const first = page(Array.from({ length: 20 }, (_, index) => task(50 - index)), { hasMore: true, nextBeforeId: 31 });
    taskApi.listTasks.mockResolvedValueOnce(first).mockResolvedValueOnce(page([task(30)])).mockReturnValueOnce(pending.promise);
    renderPage();
    await screen.findByText('Database task 50');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByText('Database task 30');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'cancelled' } });
    expect(screen.queryByText('Database task 30')).not.toBeInTheDocument();
    expect(screen.getByText('Page 1')).toBeInTheDocument();
    expect(taskApi.listTasks).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'cancelled', beforeId: undefined }), expect.anything());
    await act(async () => pending.resolve(page([])));
    expect(await screen.findByText('No tasks match the selected filters.')).toBeInTheDocument();
  });

  it('retains a selected assignee option when that filter returns an empty page', async () => {
    taskApi.listTasks.mockResolvedValueOnce(page()).mockResolvedValueOnce(page([]));
    renderPage();
    await screen.findByText('Database task 9');
    fireEvent.change(screen.getByLabelText('Assignee'), { target: { value: OTHER } });
    await screen.findByText('No tasks match the selected filters.');
    expect(screen.getByLabelText('Assignee')).toHaveValue(OTHER);
    expect(within(screen.getByLabelText('Assignee')).getByRole('option', { name: 'Hasan' })).toBeInTheDocument();
  });

  it('shows failures separately from an empty task list and supports retry', async () => {
    taskApi.listTasks.mockRejectedValueOnce(new ApiError('Task service unavailable.', { status: 503 })).mockResolvedValueOnce(page());
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Task service unavailable.');
    expect(screen.queryByText(/No tasks/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Database task 9')).toBeInTheDocument();
    expect(taskApi.listTasks).toHaveBeenCalledTimes(2);
  });

  it('offers a sign-in link after the API cannot restore authentication', async () => {
    taskApi.listTasks.mockRejectedValue(new ApiError('Your session has ended.', { status: 401 }));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Your session has ended.');
    expect(screen.getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/login');
  });

  it('aborts an old account request and ignores its late rows and assignee names', async () => {
    const pending = deferred();
    taskApi.listTasks.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(page([task(2, { title: 'New account task', assignees: [] })]));
    const view = renderPage();
    const oldSignal = taskApi.listTasks.mock.calls[0][1].signal;
    view.setUser({ ...user, id: OTHER, role: 'employee' });
    expect(await screen.findByText('New account task')).toBeInTheDocument();
    expect(oldSignal.aborted).toBe(true);
    await act(async () => pending.resolve(page([task(9, { title: 'Old private task', assignees: [{ id: ID, name: 'Old private person' }] })])));
    expect(screen.queryByText('Old private task')).not.toBeInTheDocument();
    expect(screen.queryByText('Old private person')).not.toBeInTheDocument();
  });

  it('a late filter response cannot replace results from a newer filter', async () => {
    const old = deferred();
    taskApi.listTasks.mockReturnValueOnce(old.promise).mockResolvedValueOnce(page([task(2, { title: 'Completed result', status: 'completed' })]));
    renderPage();
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'completed' } });
    expect(await screen.findByText('Completed result')).toBeInTheDocument();
    await act(async () => old.resolve(page([task(9, { title: 'Old filter result' })])));
    expect(screen.queryByText('Old filter result')).not.toBeInTheDocument();
  });

  it('does not request tasks for a signed-out viewer', () => {
    renderPage(null);
    expect(screen.getByText('Sign in to view tasks.')).toBeInTheDocument();
    expect(taskApi.listTasks).not.toHaveBeenCalled();
  });
});
