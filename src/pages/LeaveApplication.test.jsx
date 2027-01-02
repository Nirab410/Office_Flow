import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext.jsx';
import { ApiError } from '../services/apiClient.js';
import { leaveApi } from '../services/leaveApi.js';
import { officeToday } from '../services/officeDate.js';
import { toast } from 'react-toastify';
import LeaveManagement from './LeaveManagement.jsx';

vi.mock('../services/leaveApi.js', async importOriginal => ({ ...await importOriginal(),
  leaveApi: { listLeaves: vi.fn(), getMyBalances: vi.fn(), submitLeave: vi.fn() },
}));
vi.mock('react-toastify', () => ({ toast: { success: vi.fn() } }));
const ID = '00000000-0000-4000-8000-000000000010';
const employee = { id: ID, name: 'Ayesha', role: 'employee', active: true };
const created = { id: 100, employeeUserId: ID, employeeName: 'Ayesha', type: 'Study Leave',
  startDate: '2099-12-30', endDate: '2100-01-02', reason: 'Exam preparation.', status: 'pending', days: 4, reviewedBy: null, reviewedAt: null };
const page = (leaves = []) => ({ leaves, pagination: { limit: 20, hasMore: false, nextBeforeId: null } });
const summary = { employeeUserId: ID, year: Number(officeToday().slice(0, 4)), balances: [
  { type: 'Study Leave', quotaExempt: false, totalDays: 5, usedDays: 1, remainingDays: 4 },
  { type: 'Unpaid Leave', quotaExempt: true, totalDays: null, usedDays: 0, remainingDays: null },
] };
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function renderPage(identity = employee) {
  const tree = user => <AuthContext.Provider value={{ currentUser: user }}><LeaveManagement /></AuthContext.Provider>;
  const view = render(tree(identity));
  return { ...view, setUser(user) { view.rerender(tree(user)); } };
}
async function openForm() {
  const button = await screen.findByRole('button', { name: 'Apply for leave' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  return within(await screen.findByRole('dialog', { name: 'Apply for leave' }));
}
function fill(dialog) {
  fireEvent.change(dialog.getByLabelText('Start date'), { target: { value: created.startDate } });
  fireEvent.change(dialog.getByLabelText('End date'), { target: { value: created.endDate } });
  fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: ' Exam preparation. ' } });
}
beforeEach(() => {
  vi.resetAllMocks();
  leaveApi.listLeaves.mockResolvedValue(page());
  leaveApi.getMyBalances.mockResolvedValue(summary);
  leaveApi.submitLeave.mockResolvedValue(created);
});

describe('real leave applications', () => {
  it.each(['employee', 'manager', 'hr', 'admin'])('lets an onboarded %s apply using configured types', async role => {
    renderPage({ ...employee, role });
    const dialog = await openForm();
    expect(dialog.getByLabelText('Leave type')).toHaveValue('Study Leave');
    expect(dialog.queryByRole('option', { name: 'Annual Leave' })).not.toBeInTheDocument();
    expect(leaveApi.submitLeave).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('requires dates and a reason, and rejects past/reversed dates before sending', async () => {
    renderPage();
    const dialog = await openForm();
    fireEvent.click(dialog.getByRole('button', { name: 'Submit application' }));
    expect(dialog.getAllByText('Enter a valid date.')).toHaveLength(2);
    expect(dialog.getByText('Reason is required.')).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText('Start date'), { target: { value: '2020-01-02' } });
    fireEvent.change(dialog.getByLabelText('End date'), { target: { value: '2020-01-01' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Submit application' }));
    expect(dialog.getByText('Leave dates cannot be in the past.')).toBeInTheDocument();
    expect(dialog.getByText('End date cannot be before start date.')).toBeInTheDocument();
    expect(leaveApi.submitLeave).not.toHaveBeenCalled();
  });

  it('submits once, shows the server pending request, resets filters and refreshes balances without deducting locally', async () => {
    localStorage.setItem('officeflow:leaves', '[]');
    renderPage();
    await screen.findByText('No leave requests are available for your account yet.');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'approved' } });
    await waitFor(() => expect(leaveApi.listLeaves).toHaveBeenCalledTimes(2));
    const dialog = await openForm();
    fill(dialog);
    expect(dialog.getByText('4 calendar days, including both dates and weekends.')).toBeInTheDocument();
    expect(dialog.getByText('Your request will be pending. Your balance changes after approval.')).toBeInTheDocument();
    leaveApi.listLeaves.mockResolvedValueOnce(page([created]));
    fireEvent.click(dialog.getByRole('button', { name: 'Submit application' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Exam preparation.', { selector: 'div.small' })).toBeInTheDocument();
    expect(leaveApi.submitLeave).toHaveBeenCalledExactlyOnceWith({ type: 'Study Leave', startDate: created.startDate,
      endDate: created.endDate, reason: 'Exam preparation.' }, { expectedUserId: ID });
    expect(screen.getByLabelText('Status')).toHaveValue('');
    expect(leaveApi.getMyBalances).toHaveBeenCalledTimes(2);
    expect(screen.getByText('1 used')).toBeInTheDocument();
    expect(localStorage.getItem('officeflow:leaves')).toBe('[]');
    expect(toast.success).toHaveBeenCalledWith('Leave application submitted.');
  });

  it('prevents duplicate submissions and normal closing while saving', async () => {
    const pending = deferred();
    leaveApi.submitLeave.mockReturnValueOnce(pending.promise);
    renderPage();
    const dialog = await openForm();
    fill(dialog);
    const form = dialog.getByLabelText('Reason').closest('form');
    fireEvent.submit(form); fireEvent.submit(form);
    expect(leaveApi.submitLeave).toHaveBeenCalledTimes(1);
    expect(dialog.getByRole('button', { name: 'Submitting request...' })).toBeDisabled();
    expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(dialog.getByLabelText('Reason')).toBeDisabled();
    expect(dialog.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    await act(async () => pending.resolve(created));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it.each([400, 409])('shows allowance/overlap errors from HTTP %s while preserving the form', async status => {
    leaveApi.submitLeave.mockRejectedValueOnce(new ApiError('Check your dates.', { status, fieldErrors: { endDate: 'The selected dates cannot be accepted.' } }));
    renderPage();
    const dialog = await openForm();
    fill(dialog);
    fireEvent.click(dialog.getByRole('button', { name: 'Submit application' }));
    expect(await dialog.findByText('The selected dates cannot be accepted.')).toBeInTheDocument();
    expect(dialog.getByLabelText('Reason')).toHaveValue(' Exam preparation. ');
    expect(dialog.getByRole('button', { name: 'Submit application' })).toBeEnabled();
    expect(leaveApi.listLeaves).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('blocks opening when personal setup or configured types are unavailable', async () => {
    leaveApi.getMyBalances.mockRejectedValueOnce(new ApiError('An employee record is required.', { status: 403 }));
    renderPage();
    await screen.findByText('An employee record is required.');
    expect(screen.getByRole('button', { name: 'Apply for leave' })).toBeDisabled();
    leaveApi.getMyBalances.mockResolvedValueOnce({ ...summary, balances: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Retry balances' }));
    await screen.findByText('No leave types are configured for your balances yet.');
    expect(screen.getByRole('button', { name: 'Apply for leave' })).toBeDisabled();
  });

  it.each(['Check request list', 'Close and refresh'])('checks an uncertain application via %s instead of resubmitting', async action => {
    leaveApi.submitLeave.mockRejectedValueOnce(Object.assign(new ApiError('Timed out.'), { outcomeUnknown: true }));
    renderPage();
    const dialog = await openForm();
    fill(dialog);
    fireEvent.click(dialog.getByRole('button', { name: 'Submit application' }));
    const check = await dialog.findByRole('button', { name: action });
    expect(dialog.getByRole('button', { name: 'Submit application' })).toBeDisabled();
    fireEvent.click(check);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(leaveApi.submitLeave).toHaveBeenCalledTimes(1);
    expect(leaveApi.listLeaves).toHaveBeenCalledTimes(2);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('offers sign-in when the authenticated session changes before submission', async () => {
    leaveApi.submitLeave.mockRejectedValueOnce(new ApiError('Your session has changed.', { status: 401 }));
    renderPage();
    const dialog = await openForm();
    fill(dialog);
    fireEvent.click(dialog.getByRole('button', { name: 'Submit application' }));
    expect(await dialog.findByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/login');
    expect(leaveApi.submitLeave).toHaveBeenCalledTimes(1);
  });

  it('discards the form and late callbacks after the signed-in account changes', async () => {
    const pending = deferred();
    leaveApi.submitLeave.mockReturnValueOnce(pending.promise);
    const view = renderPage();
    const dialog = await openForm();
    fill(dialog);
    fireEvent.click(dialog.getByRole('button', { name: 'Submit application' }));
    view.setUser({ ...employee, id: '00000000-0000-4000-8000-000000000001' });
    await screen.findByText('No leave requests are available for your account yet.');
    const count = leaveApi.listLeaves.mock.calls.length;
    await act(async () => pending.resolve(created));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(leaveApi.listLeaves).toHaveBeenCalledTimes(count);
    expect(toast.success).not.toHaveBeenCalled();
  });
});
