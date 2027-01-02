import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext.jsx';
import { ApiError } from '../services/apiClient.js';
import { taskApi } from '../services/taskApi.js';
import { toast } from 'react-toastify';
import TaskManagement from './TaskManagement.jsx';

vi.mock('../services/taskApi.js', async importOriginal => ({ ...await importOriginal(),
  taskApi: { listTasks: vi.fn(), getTask: vi.fn(), listAssignees: vi.fn(), updateTask: vi.fn() },
}));
vi.mock('react-toastify', () => ({ toast: { success: vi.fn() } }));
const ID = '00000000-0000-4000-8000-000000000010';
const OLD = '00000000-0000-4000-8000-000000000001';
const NEW = '00000000-0000-4000-8000-000000000002';
const CO = '00000000-0000-4000-8000-000000000003';
const manager = { id: ID, name: 'Manager', role: 'manager', active: true };
const task = { id: 41, title: 'Monthly report', description: 'Original work.', status: 'in_progress',
  priority: 'medium', dueDate: '2099-01-10', assignees: [{ id: OLD, name: 'Ayesha' }] };
const page = (tasks = [task]) => ({ tasks, pagination: { limit: 20, hasMore: false, nextBeforeId: null } });
const candidates = () => ({ assignees: [{ id: NEW, name: 'Rafi' }], pagination: { limit: 50, hasMore: false, nextAfterId: null } });
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function renderPage(identity = manager) {
  const tree = user => <AuthContext.Provider value={{ currentUser: user }}><TaskManagement /></AuthContext.Provider>;
  const view = render(tree(identity));
  return { ...view, setUser(user) { view.rerender(tree(user)); } };
}
async function openForm() {
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Monthly report' }));
  await screen.findByLabelText('Task title');
  const dialog = within(screen.getByRole('dialog', { name: 'Edit task' }));
  await dialog.findByRole('option', { name: 'Rafi' });
  return dialog;
}
beforeEach(() => {
  vi.resetAllMocks();
  taskApi.listTasks.mockResolvedValue(page());
  taskApi.getTask.mockResolvedValue(task);
  taskApi.listAssignees.mockResolvedValue(candidates());
  taskApi.updateTask.mockResolvedValue({ ...task, title: 'Updated report' });
});

describe('editing database tasks', () => {
  it.each(['manager', 'admin'])('loads the latest task for %s before filling the form', async role => {
    taskApi.getTask.mockResolvedValue({ ...task, title: 'Latest report' });
    renderPage({ ...manager, role });
    await screen.findByText(task.title);
    expect(taskApi.getTask).not.toHaveBeenCalled();
    expect(taskApi.listAssignees).not.toHaveBeenCalled();
    const dialog = await openForm();
    expect(dialog.getByLabelText('Task title')).toHaveValue('Latest report');
    expect(dialog.getByLabelText('Description')).toHaveValue(task.description);
    expect(dialog.getByLabelText('Assign to')).toHaveValue(OLD);
    expect(dialog.getByRole('option', { name: 'Ayesha (currently assigned)' })).toBeInTheDocument();
    expect(taskApi.getTask).toHaveBeenCalledWith(41, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(dialog.queryByLabelText('Status')).not.toBeInTheDocument();
  });

  it.each(['employee', 'hr'])('does not expose task editing or the directory to %s', async role => {
    renderPage({ ...manager, role });
    await screen.findByText(task.title);
    expect(screen.queryByRole('button', { name: 'Edit Monthly report' })).not.toBeInTheDocument();
    expect(taskApi.getTask).not.toHaveBeenCalled();
    expect(taskApi.listAssignees).not.toHaveBeenCalled();
  });

  it('saves edited fields once and refreshes the latest list filters without writing browser records', async () => {
    localStorage.setItem('officeflow:tasks', '[]');
    renderPage();
    await screen.findByText(task.title);
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'medium' } });
    await screen.findByText(task.title);
    const dialog = await openForm();
    fireEvent.change(dialog.getByLabelText('Task title'), { target: { value: ' Updated report ' } });
    fireEvent.change(dialog.getByLabelText('Assign to'), { target: { value: NEW } });
    taskApi.listTasks.mockResolvedValueOnce(page([{ ...task, title: 'Updated report' }]));
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Updated report')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(taskApi.updateTask).toHaveBeenCalledExactlyOnceWith(41, { title: 'Updated report', description: task.description,
      assigneeId: NEW, priority: 'medium', dueDate: task.dueDate, replaceAssigneeId: '' }, { expectedUserId: ID });
    expect(taskApi.listTasks).toHaveBeenLastCalledWith(expect.objectContaining({ priority: 'medium', beforeId: undefined }), expect.anything());
    expect(localStorage.getItem('officeflow:tasks')).toBe('[]');
    expect(toast.success).toHaveBeenCalledWith('Task details updated.');
  });

  it('keeps a shared task unchanged by default and requires an explicit replacement for a new user', async () => {
    taskApi.getTask.mockResolvedValue({ ...task, assignees: [...task.assignees, { id: CO, name: 'Nusrat' }] });
    renderPage();
    const dialog = await openForm();
    expect(dialog.getByLabelText('Replace which assignee?')).toHaveValue('');
    fireEvent.change(dialog.getByLabelText('Assign to'), { target: { value: NEW } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    expect(dialog.getByText('Choose the current assignee to replace. Other assignees will be kept.')).toBeInTheDocument();
    expect(taskApi.updateTask).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText('Replace which assignee?'), { target: { value: OLD } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(taskApi.updateTask).toHaveBeenCalledWith(41, expect.objectContaining({ assigneeId: NEW, replaceAssigneeId: OLD }), { expectedUserId: ID }));
  });

  it('can save task details while retaining shared assignees and an existing overdue date', async () => {
    taskApi.getTask.mockResolvedValue({ ...task, dueDate: '2020-01-02', assignees: [...task.assignees, { id: CO, name: 'Nusrat' }] });
    renderPage();
    const dialog = await openForm();
    expect(dialog.getByText(/existing overdue date can be kept/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(taskApi.updateTask).toHaveBeenCalledWith(41, expect.objectContaining({ dueDate: '2020-01-02', assigneeId: OLD, replaceAssigneeId: '' }), expect.anything()));
  });

  it('rejects a newly introduced past date or blank title before PATCH', async () => {
    renderPage();
    const dialog = await openForm();
    fireEvent.change(dialog.getByLabelText('Due date'), { target: { value: '2020-01-03' } });
    fireEvent.change(dialog.getByLabelText('Task title'), { target: { value: ' ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    expect(dialog.getByText('Task title is required.')).toBeInTheDocument();
    expect(dialog.getByText('Due date cannot be in the past.')).toBeInTheDocument();
    expect(taskApi.updateTask).not.toHaveBeenCalled();
  });

  it('blocks duplicate saves and normal closing while saving', async () => {
    const pending = deferred();
    taskApi.updateTask.mockReturnValueOnce(pending.promise);
    renderPage();
    const dialog = await openForm();
    const form = dialog.getByLabelText('Task title').closest('form');
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(taskApi.updateTask).toHaveBeenCalledTimes(1);
    expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(dialog.getByLabelText('Task title')).toBeDisabled();
    await act(async () => pending.resolve(task));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('shows field errors, preserving the entered details for a deliberate correction', async () => {
    taskApi.updateTask.mockRejectedValueOnce(new ApiError('Please check the task.', { status: 400, fieldErrors: { assigneeId: 'No longer active.' } }));
    renderPage();
    const dialog = await openForm();
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    expect(await dialog.findByText('No longer active.')).toBeInTheDocument();
    expect(dialog.getByLabelText('Task title')).toHaveValue(task.title);
    expect(dialog.getByRole('button', { name: 'Save changes' })).toBeEnabled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('requires reloading assignments after a conflict before another save', async () => {
    taskApi.updateTask.mockRejectedValueOnce(new ApiError('Assignments changed.', { status: 409 }));
    renderPage();
    const dialog = await openForm();
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    const reload = await dialog.findByRole('button', { name: 'Reload task' });
    expect(dialog.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    taskApi.getTask.mockResolvedValueOnce({ ...task, title: 'Refreshed report' });
    fireEvent.click(reload);
    expect(await screen.findByLabelText('Task title')).toHaveValue('Refreshed report');
    expect(taskApi.getTask).toHaveBeenCalledTimes(2);
    expect(taskApi.updateTask).toHaveBeenCalledTimes(1);
  });

  it('does not resubmit an uncertain edit and checks the database list instead', async () => {
    taskApi.updateTask.mockRejectedValueOnce(Object.assign(new ApiError('Timed out.'), { outcomeUnknown: true }));
    renderPage();
    const dialog = await openForm();
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    const check = await dialog.findByRole('button', { name: 'Check task list' });
    expect(dialog.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    fireEvent.click(check);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(taskApi.updateTask).toHaveBeenCalledTimes(1);
    expect(taskApi.listTasks).toHaveBeenCalledTimes(2);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('aborts a closed task lookup and ignores a late response', async () => {
    const pending = deferred();
    taskApi.getTask.mockReturnValueOnce(pending.promise);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Monthly report' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Edit task' }));
    expect(dialog.getByRole('status')).toHaveTextContent('Loading task...');
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(taskApi.getTask.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => pending.resolve(task));
    expect(screen.queryByLabelText('Task title')).not.toBeInTheDocument();
    expect(taskApi.listAssignees).not.toHaveBeenCalled();
  });

  it('shows lookup failures and allows a retry without ever posting an edit', async () => {
    taskApi.getTask.mockRejectedValueOnce(new ApiError('Task service unavailable.', { status: 503 }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Monthly report' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Try task again' }));
    expect(await screen.findByLabelText('Task title')).toHaveValue(task.title);
    expect(taskApi.updateTask).not.toHaveBeenCalled();
  });

  it('discards the form and late save callbacks after the account role changes', async () => {
    const pending = deferred();
    taskApi.updateTask.mockReturnValueOnce(pending.promise);
    const view = renderPage();
    const dialog = await openForm();
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    view.setUser({ ...manager, role: 'hr' });
    await screen.findByText(task.title);
    const count = taskApi.listTasks.mock.calls.length;
    await act(async () => pending.resolve(task));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(taskApi.listTasks).toHaveBeenCalledTimes(count);
    expect(toast.success).not.toHaveBeenCalled();
  });
});
