import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext.jsx';
import { ApiError } from '../services/apiClient.js';
import { taskApi } from '../services/taskApi.js';
import { toast } from 'react-toastify';
import TaskManagement from './TaskManagement.jsx';

vi.mock('../services/taskApi.js', async importOriginal => ({ ...await importOriginal(),
  taskApi: { listTasks: vi.fn(), updateTaskStatus: vi.fn() },
}));
vi.mock('react-toastify', () => ({ toast: { success: vi.fn() } }));
const ID = '00000000-0000-4000-8000-000000000010';
const OTHER = '00000000-0000-4000-8000-000000000001';
const employee = { id: ID, name: 'Ayesha', role: 'employee', active: true };
const task = { id: 41, title: 'Monthly report', description: 'Prepare report.', status: 'pending',
  priority: 'high', dueDate: '2027-01-10', assignees: [{ id: ID, name: 'Ayesha' }] };
const page = (tasks = [task], pagination = {}) => ({ tasks, pagination: { limit: 20, hasMore: false, nextBeforeId: null, ...pagination } });
function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
function renderPage(identity = employee) {
  const tree = user => <AuthContext.Provider value={{ currentUser: user }}><TaskManagement /></AuthContext.Provider>;
  const view = render(tree(identity));
  return { ...view, setUser(user) { view.rerender(tree(user)); } };
}
async function choose(status = 'completed') {
  const select = await screen.findByRole('combobox', { name: 'Status for Monthly report' });
  fireEvent.change(select, { target: { value: status } });
  return screen.getByRole('button', { name: 'Save status for Monthly report' });
}
beforeEach(() => {
  vi.resetAllMocks();
  taskApi.listTasks.mockResolvedValue(page());
  taskApi.updateTaskStatus.mockResolvedValue({ ...task, status: 'completed' });
});

describe('task status controls', () => {
  it('offers an assigned employee progress choices and saves only after explicit confirmation', async () => {
    renderPage();
    const select = await screen.findByRole('combobox', { name: 'Status for Monthly report' });
    expect(within(select).getAllByRole('option').map(option => option.value)).toEqual(['pending', 'in_progress', 'completed']);
    expect(screen.getByRole('button', { name: 'Save status for Monthly report' })).toBeDisabled();
    const button = await choose();
    expect(taskApi.updateTaskStatus).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(taskApi.listTasks).toHaveBeenCalledTimes(2));
    expect(taskApi.updateTaskStatus).toHaveBeenCalledExactlyOnceWith(41, 'completed', { expectedUserId: ID });
    expect(toast.success).toHaveBeenCalledWith('Task status updated.');
  });

  it.each(['manager', 'admin'])('lets %s cancel or reopen a cancelled task', async role => {
    taskApi.listTasks.mockResolvedValue(page([{ ...task, status: 'cancelled', assignees: [] }]));
    renderPage({ ...employee, role });
    const select = await screen.findByRole('combobox', { name: 'Status for Monthly report' });
    expect(within(select).getByRole('option', { name: 'Cancelled' })).toBeInTheDocument();
    expect(select).toHaveValue('cancelled');
    fireEvent.click(await choose('pending'));
    await waitFor(() => expect(taskApi.updateTaskStatus).toHaveBeenCalledExactlyOnceWith(41, 'pending', { expectedUserId: ID }));
  });

  it.each([
    ['hr', task], ['employee', { ...task, status: 'cancelled' }],
    ['employee', { ...task, assignees: [{ id: OTHER, name: 'Hasan' }] }],
  ])('keeps %s read only when the task cannot be changed', async (role, record) => {
    taskApi.listTasks.mockResolvedValue(page([record]));
    renderPage({ ...employee, role });
    const row = (await screen.findByText(task.title)).closest('tr');
    expect(within(row).queryByRole('combobox')).not.toBeInTheDocument();
    expect(within(row).getByText(record.status === 'cancelled' ? 'Cancelled' : 'To Do')).toHaveClass('badge');
    expect(taskApi.updateTaskStatus).not.toHaveBeenCalled();
  });

  it('prevents duplicate submission and status changes while saving', async () => {
    const pending = deferred();
    taskApi.updateTaskStatus.mockReturnValueOnce(pending.promise);
    renderPage();
    const button = await choose();
    const form = button.closest('form');
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(button).toBeDisabled();
    expect(screen.getByLabelText('Status for Monthly report')).toBeDisabled();
    expect(taskApi.updateTaskStatus).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve({ ...task, status: 'completed' }));
    await waitFor(() => expect(taskApi.listTasks).toHaveBeenCalledTimes(2));
  });

  it('reloads the same filters after a save so a completed task leaves a pending-only list', async () => {
    renderPage();
    await screen.findByText(task.title);
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'pending' } });
    await screen.findByLabelText('Status for Monthly report');
    taskApi.listTasks.mockResolvedValueOnce(page([]));
    fireEvent.click(await choose());
    expect(await screen.findByText('No tasks match the selected filters.')).toBeInTheDocument();
    expect(taskApi.listTasks).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'pending', beforeId: undefined }), expect.anything());
    expect(screen.getByLabelText('Status')).toHaveValue('pending');
  });

  it('invalidates an in-flight filter read when an earlier row save finishes', async () => {
    const saving = deferred();
    const reading = deferred();
    taskApi.updateTaskStatus.mockReturnValueOnce(saving.promise);
    renderPage();
    fireEvent.click(await choose());
    taskApi.listTasks.mockReturnValueOnce(reading.promise).mockResolvedValueOnce(page([{ ...task, status: 'completed' }]));
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'completed' } });
    await waitFor(() => expect(taskApi.listTasks).toHaveBeenCalledTimes(2));
    await act(async () => saving.resolve({ ...task, status: 'completed' }));
    await waitFor(() => expect(taskApi.listTasks).toHaveBeenCalledTimes(3));
    expect(await screen.findByLabelText('Status for Monthly report')).toHaveValue('completed');
    await act(async () => reading.resolve(page([])));
    expect(screen.getByLabelText('Status for Monthly report')).toHaveValue('completed');
    expect(taskApi.listTasks).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'completed' }), expect.anything());
  });

  it('shows server validation or authorization failures and permits an explicit correction', async () => {
    taskApi.updateTaskStatus.mockRejectedValueOnce(new ApiError('Please check the task.', {
      status: 400, fieldErrors: { status: 'Choose a valid task status.' },
    }));
    renderPage();
    fireEvent.click(await choose());
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a valid task status.');
    expect(taskApi.listTasks).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Save status for Monthly report' })).toBeEnabled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('blocks an uncertain resubmission and reads the database when Check task list is clicked', async () => {
    taskApi.updateTaskStatus.mockRejectedValueOnce(Object.assign(new ApiError('Saving timed out.', { code: 'TIMEOUT' }), { outcomeUnknown: true }));
    taskApi.listTasks.mockResolvedValueOnce(page()).mockResolvedValueOnce(page([{ ...task, status: 'completed' }]));
    renderPage();
    fireEvent.click(await choose());
    expect(await screen.findByRole('alert')).toHaveTextContent('Saving timed out.');
    expect(screen.getByRole('button', { name: 'Save status for Monthly report' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Check task list' }));
    expect(await screen.findByLabelText('Status for Monthly report')).toHaveValue('completed');
    expect(taskApi.updateTaskStatus).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('offers sign-in after a rejected session without replaying the change', async () => {
    taskApi.updateTaskStatus.mockRejectedValueOnce(new ApiError('Sign in again.', { status: 401 }));
    renderPage();
    fireEvent.click(await choose());
    expect(await screen.findByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/login');
    expect(taskApi.updateTaskStatus).toHaveBeenCalledTimes(1);
  });

  it('keeps an uncertain save visible even when a filter change removed its row', async () => {
    const saving = deferred();
    taskApi.updateTaskStatus.mockReturnValueOnce(saving.promise);
    renderPage();
    fireEvent.click(await choose());
    taskApi.listTasks.mockResolvedValueOnce(page([]));
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'completed' } });
    await screen.findByText('No tasks match the selected filters.');
    await act(async () => saving.reject(Object.assign(new ApiError('Please check the saved status.'), { outcomeUnknown: true })));
    expect(screen.getByText('Please check the saved status.').closest('[role="alert"]')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check task list' }));
    await waitFor(() => expect(taskApi.listTasks).toHaveBeenCalledTimes(3));
    expect(taskApi.updateTaskStatus).toHaveBeenCalledTimes(1);
  });

  it('ignores a late success after an account or role change', async () => {
    const saving = deferred();
    taskApi.updateTaskStatus.mockReturnValueOnce(saving.promise);
    const view = renderPage();
    fireEvent.click(await choose());
    view.setUser({ ...employee, id: OTHER, role: 'hr' });
    await screen.findByText(task.title);
    const count = taskApi.listTasks.mock.calls.length;
    await act(async () => saving.resolve({ ...task, status: 'completed' }));
    expect(taskApi.listTasks).toHaveBeenCalledTimes(count);
    expect(screen.queryByLabelText('Status for Monthly report')).not.toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });
});
