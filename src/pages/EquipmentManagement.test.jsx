/**
 * EquipmentManagement.test.jsx — Tests for inventory management and the borrowing workflow.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { useEffect } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import EquipmentManagement from './EquipmentManagement.jsx';
import { PageTestAuthProvider as AuthProvider } from '../test/PageTestAuthProvider.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { getTodayISO } from '../services/mockData.js';

/**
 * Sign in the role's fixed user and render the page.
 */
function AuthenticatedPage({ role = 'manager' }) {
  const { login } = useAuth();
  useEffect(() => {
    login({ id: role === 'employee' ? 'employee-1' : 'manager-1', name: 'Demo borrower', email: `${role}@example.com`, role });
  }, [login, role]);
  return <EquipmentManagement />;
}

/**
 * Render the page for the given role and wait for it to load.
 */
async function openPage(role) {
  render(<AuthProvider><AuthenticatedPage role={role} /></AuthProvider>);
  await screen.findByRole('heading', { name: 'Equipment Management' });
}

/**
 * Find the table row for a request by its purpose text.
 */
function requestRow(purpose = 'Client presentation') {
  return screen.getByText(purpose).closest('tr');
}

/**
 * Open the request modal, fill it, and submit it.
 */
async function submitRequest(purpose, quantity = '3') {
  fireEvent.click(screen.getByRole('button', { name: 'Request equipment' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('Equipment'), { target: { value: 'equipment-1' } });
  fireEvent.change(within(dialog).getByLabelText('Quantity'), { target: { value: quantity } });
  fireEvent.change(within(dialog).getByLabelText('Start date'), { target: { value: getTodayISO() } });
  fireEvent.change(within(dialog).getByLabelText('End date'), { target: { value: getTodayISO() } });
  fireEvent.change(within(dialog).getByLabelText('Purpose'), { target: { value: purpose } });
  fireEvent.submit(dialog.querySelector('form'));
  return dialog;
}

/**
 * The inventory card for the seeded laptop.
 */
function laptopCard() {
  return screen.getByRole('heading', { name: 'MacBook Pro 14-inch' }).closest('.card');
}

describe('EquipmentManagement borrowing workflow', () => {
  beforeEach(() => localStorage.clear());

  it('shows HR the all-request heading and places the category filter before category-specific inventory icons', async () => {
    await openPage('hr');
    expect(screen.getByRole('heading', { name: 'Equipment requests' })).toBeInTheDocument();
    expect(screen.getByText('Call support rotation')).toBeInTheDocument();
    const filter = screen.getByLabelText('Equipment category filter');
    expect(filter.compareDocumentPosition(laptopCard()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(filter, { target: { value: 'Audio' } });
    const card = screen.getByRole('heading', { name: 'Wireless Headset' }).closest('.card');
    expect(card.querySelector('svg.lucide-headphones')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'MacBook Pro 14-inch' })).not.toBeInTheDocument();
    expect(screen.getByText('Pending')).toHaveClass('text-dark');
  });

  it.each(['admin', 'manager'])('lets %s add equipment, validates stock, edits and persists inventory', async (role) => {
    await openPage(role);
    fireEvent.click(screen.getByRole('button', { name: 'Add equipment' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Equipment name'), { target: { value: 'Travel projector' } });
    fireEvent.change(within(dialog).getByLabelText('Category'), { target: { value: 'Presentation' } });
    fireEvent.change(within(dialog).getByLabelText('Total stock'), { target: { value: '2' } });
    fireEvent.change(within(dialog).getByLabelText('Available stock'), { target: { value: '3' } });
    fireEvent.submit(dialog.querySelector('form'));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Available stock cannot exceed total stock.');
    fireEvent.change(within(dialog).getByLabelText('Available stock'), { target: { value: '2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save equipment' }));
    const card = screen.getByRole('heading', { name: 'Travel projector' }).closest('.card');
    expect(within(card).getByText('2 available')).toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Edit Travel projector' }));
    fireEvent.change(screen.getByLabelText('Equipment name'), { target: { value: 'Portable projector' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save equipment' }));
    expect(JSON.parse(localStorage.getItem('officeflow:equipment')).find(({ name }) => name === 'Portable projector')).toMatchObject({ total: 2, available: 2 });
  });

  it('prevents stock edits from losing outstanding loans', async () => {
    await openPage();
    fireEvent.click(within(laptopCard()).getByRole('button', { name: 'Edit MacBook Pro 14-inch' }));
    fireEvent.change(screen.getByLabelText('Total stock'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Available stock'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save equipment' }));
    expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent('Stock must preserve 5 outstanding loans.');
    expect(within(laptopCard()).getByText('3 available')).toBeInTheDocument();
  });

  it.each(['employee', 'hr'])('does not expose stock management to %s', async (role) => {
    await openPage(role);
    expect(screen.queryByRole('button', { name: 'Add equipment' })).not.toBeInTheDocument();
    expect(within(laptopCard()).queryByRole('button')).not.toBeInTheDocument();
  });

  it('hides review actions for a manager’s own pending request', async () => {
    await openPage();
    await submitRequest('My own request', '1');
    await screen.findByText('My own request');
    expect(within(requestRow('My own request')).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(within(requestRow('My own request')).queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
    expect(within(requestRow('My own request')).getByText('Awaiting review')).toBeInTheDocument();
  });

  it('blocks approval with feedback when another approval consumes the remaining stock', async () => {
    const { initialEquipmentRequests } = await import('../services/mockData.js');
    localStorage.setItem('officeflow:equipment-requests', JSON.stringify([...initialEquipmentRequests, {
      ...initialEquipmentRequests[0], id: 'other-request', purpose: 'Reserve remaining laptops', quantity: 3,
    }]));
    await openPage();
    fireEvent.click(within(requestRow('Reserve remaining laptops')).getByRole('button', { name: 'Approve' }));
    expect(within(laptopCard()).getByText('Unavailable')).toBeInTheDocument();
    fireEvent.click(within(requestRow()).getByRole('button', { name: 'Approve' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Only 0 units are currently available.');
    expect(within(requestRow()).getByText('Pending')).toBeInTheDocument();
    expect(within(laptopCard()).getByText('Unavailable')).toBeInTheDocument();
    fireEvent.click(within(requestRow('Reserve remaining laptops')).getByRole('button', { name: 'Return' }));
    fireEvent.click(within(requestRow()).getByRole('button', { name: 'Approve' }));
    expect(within(requestRow()).getByText('Approved')).toBeInTheDocument();
    expect(within(laptopCard()).getByText('2 available')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('returns approved equipment exactly once and removes its return action', async () => {
    await openPage();
    fireEvent.click(within(requestRow()).getByRole('button', { name: 'Approve' }));
    const returnButton = within(requestRow()).getByRole('button', { name: 'Return' });
    fireEvent.click(returnButton);
    expect(within(requestRow()).getByText('Returned')).toBeInTheDocument();
    expect(within(laptopCard()).getByText('3 available')).toBeInTheDocument();
    expect(within(requestRow()).queryByRole('button', { name: 'Return' })).not.toBeInTheDocument();
    fireEvent.click(returnButton);
    expect(within(laptopCard()).getByText('3 available')).toBeInTheDocument();
  });

  it.each(['1.5', '0', '-1', ''])('rejects non-positive-integer quantity %j without submitting', async (quantity) => {
    await openPage('employee');
    const dialog = await submitRequest('Invalid quantity request', quantity);
    expect(within(dialog).getByText('Quantity must be a positive integer.')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Quantity')).toHaveClass('is-invalid');
    expect(screen.queryByText('Invalid quantity request', { selector: 'td div' })).not.toBeInTheDocument();
    expect(within(laptopCard()).getByText('3 available')).toBeInTheDocument();
  });

  it('rejects a pending request without altering stock', async () => {
    await openPage();
    fireEvent.click(within(requestRow()).getByRole('button', { name: 'Reject' }));
    expect(within(requestRow()).getByText('Rejected')).toBeInTheDocument();
    expect(within(laptopCard()).getByText('3 available')).toBeInTheDocument();
    expect(within(requestRow()).queryByRole('button')).not.toBeInTheDocument();
  });

  it('retains approved requests and stock together after remount', async () => {
    const page = render(<AuthProvider><AuthenticatedPage /></AuthProvider>);
    await screen.findByRole('heading', { name: 'Equipment Management' });
    fireEvent.click(within(requestRow()).getByRole('button', { name: 'Approve' }));
    page.unmount();
    await openPage();
    expect(within(requestRow()).getByText('Approved')).toBeInTheDocument();
    expect(within(laptopCard()).getByText('2 available')).toBeInTheDocument();
  });

  it('decrements available stock when a manager approves a pending request', async () => {
    await openPage();
    expect(within(laptopCard()).getByText('3 available')).toBeInTheDocument();
    fireEvent.click(within(requestRow()).getByRole('button', { name: 'Approve' }));
    expect(within(requestRow()).getByText('Approved')).toBeInTheDocument();
    expect(within(laptopCard()).getByText('2 available')).toBeInTheDocument();
    expect(within(requestRow()).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });
});
