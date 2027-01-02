import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext.jsx';
import { ApiError } from '../services/apiClient.js';
import { taskApi } from '../services/taskApi.js';
import { toast } from 'react-toastify';
import TaskManagement from './TaskManagement.jsx';

vi.mock('../services/taskApi.js', async importOriginal => ({ ...await importOriginal(),
  taskApi: { listTasks: vi.fn(), listAssignees: vi.fn(), createTask: vi.fn() },
}));
vi.mock('react-toastify', () => ({ toast: { success: vi.fn() } }));
const ID = '00000000-0000-4000-8000-000000000010';
const PERSON = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const manager = { id: ID, name: 'Manager', role: 'manager', active: true };
const candidatePage = (assignees = [{ id: PERSON, name: 'Ayesha' }], pagination = {}) => ({ assignees,
  pagination: { limit: 50, hasMore: false, nextAfterId: null, ...pagination } });
const taskPage = (tasks = []) => ({ tasks, pagination: { limit: 20, hasMore: false, nextBeforeId: null } });
const createdTask = { id: 10, title: 'Department report', description: 'Prepare department report.', status: 'pending',
  priority: 'high', dueDate: '2099-01-10', assignees: [{ id: PERSON, name: 'Ayesha' }] };
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function renderPage(identity = manager) {
  const tree = user => <AuthContext.Provider value={{ currentUser: user }}><TaskManagement /></AuthContext.Provider>;
  const view = render(tree(identity));
  return { ...view, setUser(user) { view.rerender(tree(user)); } };
}
async function openForm() {
  fireEvent.click(await screen.findByRole('button', { name: 'Create task' }));
  const dialog = await screen.findByRole('dialog', { name: 'Create and assign task' });
  await within(dialog).findByRole('option', { name: 'Ayesha' });
  return within(dialog);
}
function fill(dialog, assignee = PERSON) {
  fireEvent.change(dialog.getByLabelText('Task title'), { target: { value: '  Department report  ' } });
  fireEvent.change(dialog.getByLabelText('Description'), { target: { value: '  Prepare department report.  ' } });
  fireEvent.change(dialog.getByLabelText('Assign to'), { target: { value: assignee } });
  fireEvent.change(dialog.getByLabelText('Priority'), { target: { value: 'high' } });
  fireEvent.change(dialog.getByLabelText('Due date'), { target: { value: '2099-01-10' } });
}
beforeEach(() => {
  vi.resetAllMocks();
  taskApi.listTasks.mockResolvedValue(taskPage());
  taskApi.listAssignees.mockResolvedValue(candidatePage());
  taskApi.createTask.mockResolvedValue(createdTask);
});

describe('create and assign tasks', () => {
  it.each(['manager', 'admin'])('shows creation for %s and loads eligible people only when the form opens', async role => {
    renderPage({ ...manager, role });
    await screen.findByText('No tasks are available for your account yet.');
    expect(taskApi.listAssignees).not.toHaveBeenCalled();
    const dialog = await openForm();
    expect(dialog.getByRole('option', { name: 'Ayesha' })).toHaveValue(PERSON);
    expect(taskApi.listAssignees).toHaveBeenCalledWith({ search: '', afterId: undefined }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it.each(['employee', 'hr'])('keeps %s read only and never loads the assignment directory', async role => {
    renderPage({ ...manager, role });
    await screen.findByText('No tasks are available for your account yet.');
    expect(screen.queryByRole('button', { name: 'Create task' })).not.toBeInTheDocument();
    expect(taskApi.listAssignees).not.toHaveBeenCalled();
    expect(taskApi.createTask).not.toHaveBeenCalled();
  });

  it('validates the form before sending any task creation request', async () => {
    renderPage();
    const dialog = await openForm();
    fireEvent.click(dialog.getByRole('button', { name: 'Create and assign' }));
    expect(dialog.getByText('Task title is required.')).toBeInTheDocument();
    expect(dialog.getByText('Description is required.')).toBeInTheDocument();
    expect(dialog.getByText('Select an active team member from the loaded list.')).toBeInTheDocument();
    expect(dialog.getByText('Enter a valid due date.')).toBeInTheDocument();
    expect(taskApi.createTask).not.toHaveBeenCalled();
  });

  it('creates once, reloads the server list, and never persists the new record as demo data', async () => {
    localStorage.setItem('officeflow:tasks', JSON.stringify([{ id: 'demo', title: 'Old demo task' }]));
    const saved = localStorage.getItem('officeflow:tasks');
    taskApi.listTasks.mockResolvedValueOnce(taskPage()).mockResolvedValueOnce(taskPage([createdTask]));
    renderPage();
    const dialog = await openForm();
    fill(dialog);
    fireEvent.click(dialog.getByRole('button', { name: 'Create and assign' }));
    expect(await screen.findByText('Department report')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(taskApi.createTask).toHaveBeenCalledTimes(1);
    expect(taskApi.createTask).toHaveBeenCalledWith({ title: 'Department report', description: 'Prepare department report.',
      assigneeId: PERSON, priority: 'high', dueDate: '2099-01-10' }, { expectedUserId: ID });
    expect(taskApi.listTasks).toHaveBeenCalledTimes(2);
    expect(toast.success).toHaveBeenCalledWith('Task created and assigned.');
    expect(localStorage.getItem('officeflow:tasks')).toBe(saved);
  });

  it('blocks double submission and closing while the server save is pending', async () => {
    const pending = deferred();
    taskApi.createTask.mockReturnValueOnce(pending.promise);
    renderPage();
    const dialog = await openForm();
    fill(dialog);
    const form = dialog.getByLabelText('Task title').closest('form');
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(taskApi.createTask).toHaveBeenCalledTimes(1);
    expect(dialog.getByRole('button', { name: 'Saving task...' })).toBeDisabled();
    expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(dialog.getByLabelText('Task title')).toBeDisabled();
    await act(async () => pending.resolve(createdTask));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('shows server assignee validation errors without losing the entered task details', async () => {
    taskApi.createTask.mockRejectedValueOnce(new ApiError('Please check the task details.', {
      status: 400, fieldErrors: { assigneeId: 'Selected employee is no longer active.' },
    }));
    renderPage();
    const dialog = await openForm();
    fill(dialog);
    fireEvent.click(dialog.getByRole('button', { name: 'Create and assign' }));
    expect(await screen.findByText('Selected employee is no longer active.')).toBeInTheDocument();
    expect(dialog.getByLabelText('Task title')).toHaveValue('  Department report  ');
    expect(dialog.getByRole('button', { name: 'Create and assign' })).toBeEnabled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('asks the user to check the server list after an uncertain save and does not resubmit', async () => {
    const error = new ApiError('Connection lost.', { code: 'NETWORK_ERROR' });
    error.outcomeUnknown = true;
    taskApi.createTask.mockRejectedValueOnce(error);
    taskApi.listTasks.mockResolvedValueOnce(taskPage()).mockResolvedValueOnce(taskPage([createdTask]));
    renderPage();
    const dialog = await openForm();
    fill(dialog);
    fireEvent.click(dialog.getByRole('button', { name: 'Create and assign' }));
    expect(await screen.findByText(/could not confirm whether this task was saved/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Create and assign' })).toBeDisabled();
    fireEvent.submit(dialog.getByLabelText('Task title').closest('form'));
    expect(taskApi.createTask).toHaveBeenCalledTimes(1);
    fireEvent.click(dialog.getByRole('button', { name: 'Check task list' }));
    expect(await screen.findByText('Department report')).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('shows a setup message and blocks creation when no eligible employees exist', async () => {
    taskApi.listAssignees.mockResolvedValue(candidatePage([]));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Create task' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByText(/Ask an administrator to complete team member setup/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Create and assign' })).toBeDisabled();
    expect(taskApi.createTask).not.toHaveBeenCalled();
  });

  it('loads the next eligible page using the returned UUID cursor', async () => {
    const first = Array.from({ length: 50 }, (_, index) => ({
      id: '00000000-0000-4000-8000-' + String(index + 1).padStart(12, '0'), name: index === 0 ? 'Ayesha' : 'Person ' + index,
    }));
    taskApi.listAssignees.mockResolvedValueOnce(candidatePage(first, { hasMore: true, nextAfterId: first.at(-1).id }))
      .mockResolvedValueOnce(candidatePage([{ id: '00000000-0000-4000-8000-000000000051', name: 'Later person' }]));
    renderPage();
    const dialog = await openForm();
    fireEvent.click(dialog.getByRole('button', { name: 'Load more team members' }));
    expect(await dialog.findByRole('option', { name: 'Later person' })).toBeInTheDocument();
    expect(dialog.getByRole('option', { name: 'Ayesha' })).toBeInTheDocument();
    expect(taskApi.listAssignees).toHaveBeenLastCalledWith({ search: '', afterId: first.at(-1).id }, expect.anything());
  });

  it('searches eligible names and ignores an obsolete directory response', async () => {
    const old = deferred();
    taskApi.listAssignees.mockReturnValueOnce(old.promise).mockResolvedValueOnce(candidatePage([{ id: OTHER, name: 'Hasan' }]));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Create task' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Find team member'), { target: { value: 'Hasan' } });
    expect(await dialog.findByRole('option', { name: 'Hasan' })).toBeInTheDocument();
    await act(async () => old.resolve(candidatePage()));
    expect(dialog.queryByRole('option', { name: 'Ayesha' })).not.toBeInTheDocument();
    expect(taskApi.listAssignees.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('does not trust a forged assignee option added to the select', async () => {
    renderPage();
    const dialog = await openForm();
    fill(dialog);
    const select = dialog.getByLabelText('Assign to');
    select.add(new Option('Forged user', OTHER));
    fireEvent.change(select, { target: { value: OTHER } });
    fireEvent.click(dialog.getByRole('button', { name: 'Create and assign' }));
    expect(dialog.getByText('Select an active team member from the loaded list.')).toBeInTheDocument();
    expect(taskApi.createTask).not.toHaveBeenCalled();
  });

  it('does not display late creation success after the active account/role changes', async () => {
    const pending = deferred();
    taskApi.createTask.mockReturnValueOnce(pending.promise);
    const view = renderPage();
    const dialog = await openForm();
    fill(dialog);
    fireEvent.click(dialog.getByRole('button', { name: 'Create and assign' }));
    view.setUser({ ...manager, id: OTHER, role: 'employee' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await act(async () => pending.resolve(createdTask));
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Create task' })).not.toBeInTheDocument();
  });
});
