import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext.jsx';
import { ApiError } from '../services/apiClient.js';
import { taskApi } from '../services/taskApi.js';
import { toast } from 'react-toastify';
import TaskManagement from './TaskManagement.jsx';

vi.mock('../services/taskApi.js', async importOriginal => ({ ...await importOriginal(),
  taskApi: { listTasks: vi.fn(), deleteTask: vi.fn() },
}));
vi.mock('react-toastify', () => ({ toast: { success: vi.fn() } }));
const ID = '00000000-0000-4000-8000-000000000010';
const manager = { id: ID, name: 'Manager', role: 'manager', active: true };
const task = { id: 41, title: 'Disposable task', description: 'Test work.', status: 'pending',
  priority: 'medium', dueDate: '2099-01-10', assignees: [{ id: ID, name: 'Manager' }] };
const page = (tasks = [task], pagination = {}) => ({ tasks, pagination: { limit: 20, hasMore: false, nextBeforeId: null, ...pagination } });
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function renderPage(identity = manager) {
  const tree = user => <AuthContext.Provider value={{ currentUser: user }}><TaskManagement /></AuthContext.Provider>;
  const view = render(tree(identity));
  return { ...view, setUser(user) { view.rerender(tree(user)); } };
}
async function openDialog(title = task.title) {
  fireEvent.click(await screen.findByRole('button', { name: 'Delete ' + title }));
  return within(await screen.findByRole('dialog', { name: 'Delete task' }));
}
beforeEach(() => {
  vi.resetAllMocks();
  taskApi.listTasks.mockResolvedValue(page());
  taskApi.deleteTask.mockResolvedValue({ message: 'Task deleted.', taskId: 41 });
});

describe('permanent task deletion', () => {
  it.each(['manager', 'admin'])('requires explicit confirmation from %s before deleting anything', async role => {
    renderPage({ ...manager, role });
    const dialog = await openDialog();
    expect(dialog.getByText(task.title)).toBeInTheDocument();
    expect(dialog.getByText(/permanently removes the task, its assignments and comments/)).toBeInTheDocument();
    expect(taskApi.deleteTask).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(taskApi.deleteTask).not.toHaveBeenCalled();
    expect(screen.getByText(task.title)).toBeInTheDocument();
  });

  it.each(['employee', 'hr'])('does not show deletion to %s', async role => {
    renderPage({ ...manager, role });
    await screen.findByText(task.title);
    expect(screen.queryByRole('button', { name: 'Delete ' + task.title })).not.toBeInTheDocument();
    expect(taskApi.deleteTask).not.toHaveBeenCalled();
  });

  it('deletes exactly once after confirmation, then reloads the server list without browser writes', async () => {
    localStorage.setItem('officeflow:tasks', '[]');
    taskApi.listTasks.mockResolvedValueOnce(page()).mockResolvedValueOnce(page([]));
    renderPage();
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Delete permanently' }));
    expect(await screen.findByText('No tasks are available for your account yet.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(taskApi.deleteTask).toHaveBeenCalledExactlyOnceWith(41, { expectedUserId: ID });
    expect(taskApi.listTasks).toHaveBeenCalledTimes(2);
    expect(toast.success).toHaveBeenCalledWith('Task deleted.');
    expect(localStorage.getItem('officeflow:tasks')).toBe('[]');
  });

  it('disables repeated deletion, cancellation and the close button while the request is pending', async () => {
    const pending = deferred();
    taskApi.deleteTask.mockReturnValueOnce(pending.promise);
    renderPage();
    const dialog = await openDialog();
    const button = dialog.getByRole('button', { name: 'Delete permanently' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(taskApi.deleteTask).toHaveBeenCalledTimes(1);
    expect(dialog.getByRole('button', { name: 'Deleting task...' })).toBeDisabled();
    expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(dialog.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    await act(async () => pending.resolve({ taskId: 41, message: 'Task deleted.' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('returns to page one with existing filters after deleting the last task on a later page', async () => {
    const firstPage = page(Array.from({ length: 20 }, (_, index) => ({ ...task, id: 80 - index, title: 'Task ' + (80 - index) })),
      { hasMore: true, nextBeforeId: 61 });
    taskApi.listTasks.mockResolvedValueOnce(firstPage).mockResolvedValueOnce(firstPage).mockResolvedValueOnce(page());
    renderPage();
    await screen.findByText('Task 80');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'pending' } });
    await screen.findByText('Task 80');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    const dialog = await openDialog();
    taskApi.listTasks.mockResolvedValueOnce(page([]));
    fireEvent.click(dialog.getByRole('button', { name: 'Delete permanently' }));
    expect(await screen.findByText('No tasks match the selected filters.')).toBeInTheDocument();
    expect(screen.getByText('Page 1')).toBeInTheDocument();
    expect(screen.getByLabelText('Status')).toHaveValue('pending');
    expect(taskApi.listTasks).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'pending', beforeId: undefined }), expect.anything());
  });

  it('shows permission rejection without removing the row or claiming success', async () => {
    taskApi.deleteTask.mockRejectedValueOnce(new ApiError('Your current role cannot delete tasks.', { status: 403 }));
    renderPage();
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Delete permanently' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent('Your current role cannot delete tasks.');
    expect(taskApi.listTasks).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(task.title)).toBeInTheDocument();
  });

  it('treats an already-removed task as a list refresh rather than a successful new deletion', async () => {
    taskApi.deleteTask.mockRejectedValueOnce(new ApiError('Task not found.', { status: 404 }));
    taskApi.listTasks.mockResolvedValueOnce(page()).mockResolvedValueOnce(page([]));
    renderPage();
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Delete permanently' }));
    const check = await dialog.findByRole('button', { name: 'Check task list' });
    expect(dialog.getByRole('button', { name: 'Delete permanently' })).toBeDisabled();
    fireEvent.click(check);
    expect(await screen.findByText('No tasks are available for your account yet.')).toBeInTheDocument();
    expect(taskApi.deleteTask).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each(['Check task list', 'Close and refresh'])('checks uncertain deletion using %s without repeating DELETE', async action => {
    taskApi.deleteTask.mockRejectedValueOnce(Object.assign(new ApiError('Timed out.'), { outcomeUnknown: true }));
    taskApi.listTasks.mockResolvedValueOnce(page()).mockResolvedValueOnce(page([]));
    renderPage();
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Delete permanently' }));
    const check = await dialog.findByRole('button', { name: action });
    expect(dialog.getByRole('button', { name: 'Delete permanently' })).toBeDisabled();
    expect(dialog.getByRole('alert')).toHaveTextContent('We could not confirm whether this task was deleted.');
    fireEvent.click(check);
    expect(await screen.findByText('No tasks are available for your account yet.')).toBeInTheDocument();
    expect(taskApi.deleteTask).toHaveBeenCalledTimes(1);
    expect(taskApi.listTasks).toHaveBeenCalledTimes(2);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('offers sign-in when the session expires without resending the deletion', async () => {
    taskApi.deleteTask.mockRejectedValueOnce(new ApiError('Sign in again.', { status: 401 }));
    renderPage();
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Delete permanently' }));
    expect(await dialog.findByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/login');
    expect(taskApi.deleteTask).toHaveBeenCalledTimes(1);
  });

  it('uses the latest filters if they change while deletion is in flight', async () => {
    const pending = deferred();
    taskApi.deleteTask.mockReturnValueOnce(pending.promise);
    renderPage();
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Delete permanently' }));
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'high' } });
    await waitFor(() => expect(taskApi.listTasks).toHaveBeenCalledTimes(2));
    await act(async () => pending.resolve({ taskId: 41, message: 'Task deleted.' }));
    await waitFor(() => expect(taskApi.listTasks).toHaveBeenCalledTimes(3));
    expect(taskApi.listTasks).toHaveBeenLastCalledWith(expect.objectContaining({ priority: 'high', beforeId: undefined }), expect.anything());
  });

  it('discards the old confirmation and late outcome after an account role change', async () => {
    const pending = deferred();
    taskApi.deleteTask.mockReturnValueOnce(pending.promise);
    const view = renderPage();
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Delete permanently' }));
    view.setUser({ ...manager, role: 'hr' });
    await screen.findByText(task.title);
    const count = taskApi.listTasks.mock.calls.length;
    await act(async () => pending.resolve({ taskId: 41, message: 'Task deleted.' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(taskApi.listTasks).toHaveBeenCalledTimes(count);
    expect(toast.success).not.toHaveBeenCalled();
  });
});
