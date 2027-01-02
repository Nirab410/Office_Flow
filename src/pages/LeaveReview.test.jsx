import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext.jsx';
import { ApiError } from '../services/apiClient.js';
import { leaveApi } from '../services/leaveApi.js';
import { officeToday } from '../services/officeDate.js';
import { toast } from 'react-toastify';
import LeaveManagement from './LeaveManagement.jsx';

vi.mock('../services/leaveApi.js', async importOriginal => ({ ...await importOriginal(),
  leaveApi: { listLeaves: vi.fn(), getMyBalances: vi.fn(), reviewLeave: vi.fn() },
}));
vi.mock('react-toastify', () => ({ toast: { success: vi.fn() } }));
const REVIEWER = '00000000-0000-4000-8000-000000000010';
const OWNER = '00000000-0000-4000-8000-000000000001';
const manager = { id: REVIEWER, name: 'Reviewer', role: 'manager', active: true };
const leave = { id: 41, employeeUserId: OWNER, employeeName: 'Ayesha', type: 'Annual Leave',
  startDate: '2026-12-30', endDate: '2027-01-02', reason: 'Family visit.', status: 'pending', days: 4, reviewedBy: null, reviewedAt: null };
const page = (leaves = [leave]) => ({ leaves, pagination: { limit: 20, hasMore: false, nextBeforeId: null } });
const summary = { employeeUserId: REVIEWER, year: Number(officeToday().slice(0, 4)), balances: [
  { type: 'Annual Leave', quotaExempt: false, totalDays: 14, usedDays: 1, remainingDays: 13 },
] };
const reviewed = status => ({ ...leave, status, reviewedBy: REVIEWER, reviewedAt: '2027-01-02T10:00:00.000Z' });
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function renderPage(identity = manager) {
  const tree = user => <AuthContext.Provider value={{ currentUser: user }}><LeaveManagement /></AuthContext.Provider>;
  const view = render(tree(identity));
  return { ...view, setUser(user) { view.rerender(tree(user)); } };
}
async function openDialog(action = 'Approve') {
  fireEvent.click(await screen.findByRole('button', { name: action + ' leave for Ayesha' }));
  return within(await screen.findByRole('dialog', { name: action + ' leave request' }));
}
beforeEach(() => {
  vi.resetAllMocks();
  leaveApi.listLeaves.mockResolvedValue(page());
  leaveApi.getMyBalances.mockResolvedValue(summary);
  leaveApi.reviewLeave.mockImplementation(async (_id, status) => reviewed(status));
});

describe('leave approval and rejection', () => {
  it.each(['manager', 'hr', 'admin'])('lets %s inspect and cancel a review before sending any decision', async role => {
    renderPage({ ...manager, role });
    const dialog = await openDialog();
    expect(dialog.getByText('Ayesha')).toBeInTheDocument();
    expect(dialog.getByText('Family visit.')).toBeInTheDocument();
    expect(dialog.getByText(/4 calendar days/)).toBeInTheDocument();
    expect(leaveApi.reviewLeave).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(leaveApi.reviewLeave).not.toHaveBeenCalled();
  });

  it('does not offer review to Employees or allow reviewers to decide their own request', async () => {
    const view = renderPage({ ...manager, role: 'employee' });
    await screen.findByText('Family visit.');
    expect(screen.queryByRole('button', { name: /Approve leave|Reject leave/ })).not.toBeInTheDocument();
    leaveApi.listLeaves.mockResolvedValueOnce(page([{ ...leave, employeeUserId: REVIEWER }]));
    view.setUser(manager);
    expect(await screen.findByText('Another reviewer required')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve leave|Reject leave/ })).not.toBeInTheDocument();
  });

  it.each(['approved', 'rejected', 'cancelled'])('keeps %s requests read only', async status => {
    leaveApi.listLeaves.mockResolvedValue(page([{ ...leave, status }]));
    renderPage();
    await screen.findByText('Family visit.');
    expect(screen.queryByRole('button', { name: /Approve leave|Reject leave/ })).not.toBeInTheDocument();
  });

  it.each([['Approve', 'approved'], ['Reject', 'rejected']])('sends one confirmed %s decision and refetches requests and personal balances', async (action, status) => {
    localStorage.setItem('officeflow:leaves', '[]');
    renderPage();
    const dialog = await openDialog(action);
    leaveApi.listLeaves.mockResolvedValueOnce(page([reviewed(status)]));
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm ' + action.toLowerCase() }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText(action === 'Approve' ? 'Approved' : 'Rejected', { selector: '.badge' })).toBeInTheDocument();
    expect(leaveApi.reviewLeave).toHaveBeenCalledExactlyOnceWith(41, status, { expectedUserId: REVIEWER, expectedOwnerId: OWNER });
    expect(leaveApi.listLeaves).toHaveBeenCalledTimes(2);
    expect(leaveApi.getMyBalances).toHaveBeenCalledTimes(2);
    expect(screen.getByText('1 used')).toBeInTheDocument();
    expect(localStorage.getItem('officeflow:leaves')).toBe('[]');
    expect(toast.success).toHaveBeenCalledWith('Leave request ' + status + '.');
  });

  it('supports HR review even when the reviewer has no personal employee record', async () => {
    leaveApi.getMyBalances.mockRejectedValueOnce(new ApiError('An employee record is required.', { status: 403 }));
    renderPage({ ...manager, role: 'hr' });
    await screen.findByText('An employee record is required.');
    const dialog = await openDialog();
    expect(dialog.getByRole('button', { name: 'Confirm approve' })).toBeEnabled();
  });

  it('blocks duplicate decisions and normal closing while saving', async () => {
    const pending = deferred();
    leaveApi.reviewLeave.mockReturnValueOnce(pending.promise);
    renderPage();
    const dialog = await openDialog();
    const button = dialog.getByRole('button', { name: 'Confirm approve' });
    fireEvent.click(button); fireEvent.click(button);
    expect(leaveApi.reviewLeave).toHaveBeenCalledTimes(1);
    expect(dialog.getByRole('button', { name: 'Saving decision...' })).toBeDisabled();
    expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(dialog.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    await act(async () => pending.resolve(reviewed('approved')));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('keeps current filters after a decision, letting the reviewed request leave a pending-only view', async () => {
    renderPage();
    await screen.findByText('Family visit.');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'pending' } });
    const dialog = await openDialog();
    leaveApi.listLeaves.mockResolvedValueOnce(page([]));
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm approve' }));
    expect(await screen.findByText('No leave requests match the selected filters.')).toBeInTheDocument();
    expect(screen.getByLabelText('Status')).toHaveValue('pending');
    expect(leaveApi.listLeaves).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'pending', beforeId: undefined }), expect.anything());
  });

  it('shows the server allowance explanation without claiming approval', async () => {
    leaveApi.reviewLeave.mockRejectedValueOnce(new ApiError('Please check the leave details.', { status: 400, fieldErrors: { endDate: 'Annual Leave balance is exhausted for 2027.' } }));
    renderPage();
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm approve' }));
    expect(await dialog.findByText('Annual Leave balance is exhausted for 2027.')).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
    expect(leaveApi.listLeaves).toHaveBeenCalledTimes(1);
  });

  it.each([404, 409])('refreshes a missing or already reviewed request after HTTP %s without replay', async status => {
    leaveApi.reviewLeave.mockRejectedValueOnce(new ApiError('The request changed. Please refresh.', { status }));
    renderPage();
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm approve' }));
    const check = await dialog.findByRole('button', { name: 'Check request list' });
    expect(dialog.getByRole('button', { name: 'Confirm approve' })).toBeDisabled();
    fireEvent.click(check);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(leaveApi.reviewLeave).toHaveBeenCalledTimes(1);
    expect(leaveApi.listLeaves).toHaveBeenCalledTimes(2);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each(['Check request list', 'Close and refresh'])('handles uncertain decisions via %s without another PATCH', async action => {
    leaveApi.reviewLeave.mockRejectedValueOnce(Object.assign(new ApiError('Timed out.'), { outcomeUnknown: true }));
    renderPage();
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm approve' }));
    const check = await dialog.findByRole('button', { name: action });
    expect(dialog.getByRole('button', { name: 'Confirm approve' })).toBeDisabled();
    fireEvent.click(check);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(leaveApi.reviewLeave).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('offers sign-in for an expired reviewer session without repeating the decision', async () => {
    leaveApi.reviewLeave.mockRejectedValueOnce(new ApiError('Sign in again.', { status: 401 }));
    renderPage();
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm approve' }));
    expect(await dialog.findByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/login');
    expect(leaveApi.reviewLeave).toHaveBeenCalledTimes(1);
  });

  it('discards the confirmation and late outcome after a role change', async () => {
    const pending = deferred();
    leaveApi.reviewLeave.mockReturnValueOnce(pending.promise);
    const view = renderPage();
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm approve' }));
    view.setUser({ ...manager, role: 'employee' });
    await screen.findByText('Family visit.');
    const count = leaveApi.listLeaves.mock.calls.length;
    await act(async () => pending.resolve(reviewed('approved')));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(leaveApi.listLeaves).toHaveBeenCalledTimes(count);
    expect(toast.success).not.toHaveBeenCalled();
  });
});
