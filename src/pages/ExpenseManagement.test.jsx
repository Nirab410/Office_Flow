/**
 * ExpenseManagement.test.jsx — Tests for expense validation, receipts and review.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ExpenseManagement from './ExpenseManagement.jsx';
import { PageTestAuthProvider as AuthProvider } from '../test/PageTestAuthProvider.jsx';

/**
 * Sign in as the given role/id and render the page.
 */
function open(role = 'employee', id = 'employee-1') {
  sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id, name: 'Test User', role }));
  return render(<AuthProvider><ExpenseManagement /></AuthProvider>);
}
/**
 * Fill and submit a valid expense with a receipt file.
 */
function fill(file = new File(['receipt'], 'receipt.pdf', { type: 'application/pdf' }), amount = '123.45') {
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Client travel' } });
  fireEvent.change(screen.getByLabelText('Amount (BDT)'), { target: { value: amount } });
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Travel' } });
  fireEvent.change(screen.getByLabelText(/Receipt/), { target: { files: [file] } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit expense' }));
}
describe('ExpenseManagement', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
  it.each([
    [new File(['x'], 'script.html', { type: 'text/html' }), '123', 'Choose a PDF, PNG or JPG receipt.'],
    [new File(['x'], 'fake.pdf', { type: 'image/svg+xml' }), '123', 'Choose a PDF, PNG or JPG receipt.'],
    [new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'large.pdf', { type: 'application/pdf' }), '123', 'Receipt must be no larger than 2 MB.'],
    [new File(['x'], 'ok.pdf', { type: 'application/pdf' }), '0', 'Enter a positive amount with at most two decimal places.'],
    [new File(['x'], 'ok.pdf', { type: 'application/pdf' }), '1.001', 'Enter a positive amount with at most two decimal places.'],
  ])('rejects invalid uploads and amounts %#', async (file, amount, message) => {
    open(); fill(file, amount);
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(JSON.parse(localStorage.getItem('officeflow:expenses'))).toEqual([]);
  });
  it('uses readable dark text on pending warning badges', () => {
    localStorage.setItem('officeflow:expenses', JSON.stringify([{ id: 'pending', description: 'Taxi', amount: 20, submittedById: 'employee-1', status: 'Pending' }]));
    open();
    expect(screen.getByText('Pending')).toHaveClass('text-dark');
  });
  it('reports storage exhaustion without claiming a receipt was saved', async () => {
    open();
    const original = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === 'officeflow:expenses') throw new DOMException('Full', 'QuotaExceededError');
      return original.call(this, key, value);
    });
    try {
      fill();
      expect(await screen.findByRole('alert')).toHaveTextContent('Browser storage is full or unavailable');
      expect(screen.queryByRole('link', { name: 'receipt.pdf' })).not.toBeInTheDocument();
      expect(JSON.parse(localStorage.getItem('officeflow:expenses'))).toEqual([]);
    } finally { spy.mockRestore(); }
  });
  it('keeps a failed review pending when browser storage is full', () => {
    localStorage.setItem('officeflow:expenses', JSON.stringify([{ id: 'other', description: 'Taxi', amount: 20, submittedById: 'employee-1', status: 'Pending' }]));
    open('manager', 'manager-1');
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Full'); });
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
      expect(screen.getByRole('alert')).toHaveTextContent('Browser storage is full or unavailable');
      expect(screen.getByText('Pending')).toBeInTheDocument();
    } finally { spy.mockRestore(); }
  });
  it('requires receipt and description', () => {
    open(); fireEvent.click(screen.getByRole('button', { name: 'Submit expense' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a description');
  });
  it.each(['manager', 'admin'])('allows %s review but never self-review', (role) => {
    localStorage.setItem('officeflow:expenses', JSON.stringify([
      { id: 'other', description: 'Other expense', amount: 20, category: 'Meals', submittedById: 'employee-1', status: 'Pending' },
      { id: 'own', description: 'Own expense', amount: 10, category: 'Meals', submittedById: 'reviewer', status: 'Pending' },
    ]));
    open(role, 'reviewer');
    const other = screen.getByText('Other expense').closest('tr');
    const own = screen.getByText('Own expense').closest('tr');
    expect(within(own).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    fireEvent.click(within(other).getByRole('button', { name: 'Approve' }));
    expect(within(other).getByText('Approved')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('officeflow:expenses'))[0].reviewedById).toBe('reviewer');
  });
  it.each(['employee', 'hr'])('does not expose other expenses or review to %s', (role) => {
    localStorage.setItem('officeflow:expenses', JSON.stringify([{ id: 'other', description: 'Private expense', amount: 20, submittedById: 'someone-else', status: 'Pending' }]));
    open(role);
    expect(screen.queryByText('Private expense')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });
  it.each(['image/png', 'image/jpeg'])('accepts %s receipts and can reject them after role change', async (type) => {
    const name = type === 'image/png' ? 'receipt.png' : 'receipt.jpg';
    const view = open(); fill(new File(['binary receipt'], name, { type }));
    expect(await screen.findByRole('link', { name })).toHaveAttribute('href', expect.stringContaining(`data:${type};base64,`));
    view.unmount(); open('manager', 'manager-1');
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(screen.getByText('Rejected')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('officeflow:expenses'))[0].status).toBe('Rejected');
  });
  it('requires the receipt after other fields are valid', () => {
    open();
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Bus ticket' } });
    fireEvent.change(screen.getByLabelText('Amount (BDT)'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Travel' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit expense' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a PDF, PNG or JPG receipt.');
    expect(JSON.parse(localStorage.getItem('officeflow:expenses'))).toEqual([]);
  });
  it('uploads a real receipt as a durable data URL and restores the submitted expense', async () => {
    const view = open();
    fill();
    await screen.findByRole('link', { name: 'receipt.pdf' });
    await waitFor(() => expect(JSON.parse(localStorage.getItem('officeflow:expenses'))).toHaveLength(1));
    const expense = JSON.parse(localStorage.getItem('officeflow:expenses'))[0];
    expect(expense).toMatchObject({ amount: 123.45, category: 'Travel', status: 'Pending', submittedById: 'employee-1' });
    expect(expense.receipt.dataUrl).toMatch(/^data:application\/pdf;base64,/);
    view.unmount(); open();
    expect(screen.getByRole('link', { name: 'receipt.pdf' })).toHaveAttribute('href', expense.receipt.dataUrl);
  });
});
