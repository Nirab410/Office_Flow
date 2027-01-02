import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext.jsx';
import { ApiError } from '../services/apiClient.js';
import { leaveApi } from '../services/leaveApi.js';
import { officeToday } from '../services/officeDate.js';
import LeaveManagement from './LeaveManagement.jsx';

vi.mock('../services/leaveApi.js', async importOriginal => ({ ...await importOriginal(),
  leaveApi: { listLeaves: vi.fn(), getMyBalances: vi.fn() },
}));
const ID = '00000000-0000-4000-8000-000000000010';
const OTHER = '00000000-0000-4000-8000-000000000001';
const year = Number(officeToday().slice(0, 4));
const employee = { id: ID, name: 'Ayesha', role: 'employee', active: true };
const leave = (id = 9, values = {}) => ({ id, employeeUserId: ID, employeeName: 'Ayesha', type: 'Annual Leave',
  startDate: '2026-12-30', endDate: '2027-01-02', reason: 'Family visit.', status: 'pending', days: 4,
  reviewedBy: null, reviewedAt: null, ...values });
const page = (leaves = [leave()], pagination = {}) => ({ leaves, pagination: { limit: 20, hasMore: false, nextBeforeId: null, ...pagination } });
const summary = (values = {}) => ({ employeeUserId: ID, year, balances: [
  { type: 'Annual Leave', quotaExempt: false, totalDays: 14.5, usedDays: 3, remainingDays: 11.5 },
  { type: 'Unpaid Leave', quotaExempt: true, totalDays: null, usedDays: 2, remainingDays: null },
], ...values });
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function renderPage(identity = employee) {
  const tree = user => <AuthContext.Provider value={{ currentUser: user }}><LeaveManagement /></AuthContext.Provider>;
  const view = render(tree(identity));
  return { ...view, setUser(user) { view.rerender(tree(user)); } };
}
const balanceSection = () => within(screen.getByRole('heading', { name: /My leave balances/ }).closest('section'));
beforeEach(() => {
  vi.resetAllMocks();
  leaveApi.listLeaves.mockResolvedValue(page());
  leaveApi.getMyBalances.mockResolvedValue(summary());
});

describe('database leave history and personal balances', () => {
  it('uses server requests/balances instead of demo storage and shows calendar dates unchanged', async () => {
    localStorage.setItem('officeflow:leaves', JSON.stringify([{ title: 'Old browser leave' }]));
    localStorage.setItem('officeflow:settings', JSON.stringify({ annualLeave: 999 }));
    const before = localStorage.getItem('officeflow:leaves');
    renderPage();
    const row = (await screen.findByText('Family visit.')).closest('tr');
    expect(within(row).getByText('Ayesha')).toBeInTheDocument();
    expect(within(row).getByText('4')).toBeInTheDocument();
    expect(within(row).getByText('2026-12-30')).toHaveAttribute('datetime', '2026-12-30');
    expect(within(row).getByText('Pending')).toHaveClass('text-dark');
    const annual = within(balanceSection().getByText('Annual Leave').closest('.card'));
    expect(annual.getByText('14.5 total')).toBeInTheDocument();
    expect(annual.getByText(/11.5/)).toBeInTheDocument();
    expect(annual.getByText('3 used')).toBeInTheDocument();
    expect(balanceSection().getByText('No quota')).toBeInTheDocument();
    expect(screen.queryByText('999 total')).not.toBeInTheDocument();
    expect(localStorage.getItem('officeflow:leaves')).toBe(before);
    expect(leaveApi.getMyBalances).toHaveBeenCalledWith(year, expect.objectContaining({ expectedUserId: ID, signal: expect.any(AbortSignal) }));
    expect(screen.getByRole('button', { name: 'Apply for leave' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /Approve|Reject/ })).not.toBeInTheDocument();
  });

  it.each(['manager', 'hr', 'admin'])('shows workspace history and personal balance cards for %s', async role => {
    renderPage({ ...employee, role });
    expect(await screen.findByRole('heading', { name: 'Workspace leave requests' })).toBeInTheDocument();
    await screen.findByText('Family visit.');
    expect(leaveApi.getMyBalances).toHaveBeenCalledWith(year, expect.objectContaining({ expectedUserId: ID }));
  });

  it('shows independent loading until each real response arrives', async () => {
    const pending = deferred();
    leaveApi.getMyBalances.mockReturnValueOnce(pending.promise);
    renderPage();
    expect(screen.getByText('Loading balances...')).toBeInTheDocument();
    expect(await screen.findByText('Family visit.')).toBeInTheDocument();
    expect(screen.queryByText('No leave types are configured for your balances yet.')).not.toBeInTheDocument();
    await act(async () => pending.resolve(summary()));
    expect(await screen.findByText('14.5 total')).toBeInTheDocument();
  });

  it('keeps request history usable when an employee record is missing for balances', async () => {
    leaveApi.getMyBalances.mockRejectedValueOnce(new ApiError('An employee record is required to view leave balances.', { status: 403 }));
    renderPage({ ...employee, role: 'hr' });
    expect(await screen.findByText('An employee record is required to view leave balances.')).toBeInTheDocument();
    expect(await screen.findByText('Family visit.')).toBeInTheDocument();
    expect(screen.queryByText('0 total')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry balances' }));
    expect(await screen.findByText('14.5 total')).toBeInTheDocument();
  });

  it('shows valid empty history and configuration instead of adding demo rows or quotas', async () => {
    leaveApi.listLeaves.mockResolvedValue(page([]));
    leaveApi.getMyBalances.mockResolvedValue(summary({ balances: [] }));
    renderPage();
    expect(await screen.findByText('No leave requests are available for your account yet.')).toBeInTheDocument();
    expect(await screen.findByText('No leave types are configured for your balances yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  });

  it('sends status and configured type filters without recalculating balances from that page', async () => {
    renderPage();
    await screen.findByText('Family visit.');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'approved' } });
    await waitFor(() => expect(leaveApi.listLeaves).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'approved' }), expect.anything()));
    fireEvent.change(screen.getByLabelText('Leave type'), { target: { value: 'Annual Leave' } });
    await waitFor(() => expect(leaveApi.listLeaves).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'Annual Leave', status: 'approved' }), expect.anything()));
    expect(leaveApi.getMyBalances).toHaveBeenCalledTimes(1);
    expect(balanceSection().getByText('3 used')).toBeInTheDocument();
  });

  it('uses descending request cursors and fetches a previous page afresh', async () => {
    const first = page(Array.from({ length: 20 }, (_, index) => leave(50 - index)), { hasMore: true, nextBeforeId: 31 });
    leaveApi.listLeaves.mockResolvedValueOnce(first).mockResolvedValueOnce(page([leave(30, { reason: 'Page two request' })])).mockResolvedValueOnce(first);
    renderPage();
    await screen.findByText('20 requests on this page');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('Page two request')).toBeInTheDocument();
    expect(screen.getByText('Page 2')).toBeInTheDocument();
    expect(leaveApi.listLeaves).toHaveBeenNthCalledWith(2, expect.objectContaining({ beforeId: 31 }), expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(await screen.findByText('20 requests on this page')).toBeInTheDocument();
    expect(leaveApi.listLeaves).toHaveBeenNthCalledWith(3, expect.objectContaining({ beforeId: undefined }), expect.anything());
  });

  it('changes the balance year independently and validates year input before requesting', async () => {
    renderPage();
    await screen.findByText('14.5 total');
    fireEvent.change(screen.getByLabelText('Balance year'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Load year' }));
    expect(screen.getByText('Enter a calendar year from 1 to 9999.')).toBeInTheDocument();
    expect(leaveApi.getMyBalances).toHaveBeenCalledTimes(1);
    leaveApi.getMyBalances.mockResolvedValueOnce(summary({ year: year - 1, balances: [] }));
    fireEvent.change(screen.getByLabelText('Balance year'), { target: { value: String(year - 1) } });
    fireEvent.click(screen.getByRole('button', { name: 'Load year' }));
    expect(await screen.findByText('No leave types are configured for your balances yet.')).toBeInTheDocument();
    expect(leaveApi.getMyBalances).toHaveBeenLastCalledWith(year - 1, expect.objectContaining({ expectedUserId: ID }));
    expect(leaveApi.listLeaves).toHaveBeenCalledTimes(1);
  });

  it('discards old filter responses and aborts obsolete requests', async () => {
    const pending = deferred();
    leaveApi.listLeaves.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(page([leave(9, { reason: 'Current approved request', status: 'approved' })]));
    renderPage();
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'approved' } });
    expect(await screen.findByText('Current approved request')).toBeInTheDocument();
    expect(leaveApi.listLeaves.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => pending.resolve(page([leave(9, { reason: 'Stale request' })])));
    expect(screen.queryByText('Stale request')).not.toBeInTheDocument();
  });

  it('clears filters, request rows and personal balances when the account changes', async () => {
    const pending = deferred();
    leaveApi.getMyBalances.mockReturnValueOnce(pending.promise);
    const view = renderPage();
    await screen.findByText('Family visit.');
    leaveApi.listLeaves.mockResolvedValueOnce(page([]));
    leaveApi.getMyBalances.mockResolvedValueOnce(summary({ employeeUserId: OTHER, balances: [] }));
    view.setUser({ ...employee, id: OTHER });
    expect(await screen.findByText('No leave requests are available for your account yet.')).toBeInTheDocument();
    await act(async () => pending.resolve(summary()));
    expect(screen.queryByText('14.5 total')).not.toBeInTheDocument();
    expect(leaveApi.getMyBalances.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('surfaces request errors with retry and field guidance instead of browser fallback', async () => {
    leaveApi.listLeaves.mockRejectedValueOnce(new ApiError('Please check the filters.', { status: 400, fieldErrors: { status: 'Choose a valid status.' } }));
    renderPage();
    expect(await screen.findByText('Please check the filters.')).toBeInTheDocument();
    expect(screen.getByText('Choose a valid status.')).toBeInTheDocument();
    expect(screen.queryByText('Family visit.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry requests' }));
    expect(await screen.findByText('Family visit.')).toBeInTheDocument();
  });

  it('offers sign-in for expired requests while preserving independently loaded balances', async () => {
    leaveApi.listLeaves.mockRejectedValueOnce(new ApiError('Your session has ended.', { status: 401 }));
    renderPage();
    expect(await screen.findByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/login');
    expect(await screen.findByText('14.5 total')).toBeInTheDocument();
  });

  it('refreshes requests and balances together on demand', async () => {
    renderPage();
    await screen.findByText('Family visit.');
    await screen.findByText('14.5 total');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh leave information' }));
    await waitFor(() => expect(leaveApi.listLeaves).toHaveBeenCalledTimes(2));
    expect(leaveApi.getMyBalances).toHaveBeenCalledTimes(2);
  });

  it('does not load leave information without an authenticated user', () => {
    renderPage(null);
    expect(screen.getByText('Sign in to view leave information.')).toBeInTheDocument();
    expect(leaveApi.listLeaves).not.toHaveBeenCalled();
    expect(leaveApi.getMyBalances).not.toHaveBeenCalled();
  });
});
