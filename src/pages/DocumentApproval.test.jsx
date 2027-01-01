/**
 * DocumentApproval.test.jsx — Tests for document submission, validation and review workflow.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { useEffect } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DocumentApproval from './DocumentApproval.jsx';
import { PageTestAuthProvider as AuthProvider } from '../test/PageTestAuthProvider.jsx';
import { useAuth } from '../context/AuthContext.jsx';

/**
 * Sign in a role and render the page with role-switch buttons.
 */
function Session({ role = 'employee' }) {
  const { login } = useAuth();
  const signIn = (nextRole) => login({ id: `${nextRole}-1`, name: nextRole === 'employee' ? 'Ayesha Rahman' : 'Review Manager', email: `${nextRole}@example.com`, role: nextRole });
  useEffect(() => {
    login({ id: `${role}-1`, name: role === 'employee' ? 'Ayesha Rahman' : 'Review Manager', email: `${role}@example.com`, role });
  }, [login, role]);
  return <><button onClick={() => signIn('manager')}>View as manager</button><button onClick={() => signIn('admin')}>View as admin</button><button onClick={() => signIn('employee')}>View as employee</button><DocumentApproval /></>;
}

/**
 * Render the page as the given role and wait for it to load.
 */
async function openPage(role = 'employee') {
  render(<AuthProvider><Session role={role} /></AuthProvider>);
  await screen.findByRole('button', { name: 'Submit document' });
}

describe('DocumentApproval rendered workflows', () => {
  beforeEach(() => localStorage.clear());

  it('reports a failed durable review without changing the document status', async () => {
    await openPage('manager');
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Full'); });
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Approve Q4 Office Budget' }));
      expect(screen.getByRole('alert')).toHaveTextContent('Browser storage is full or unavailable');
      expect(within(screen.getByText('Q4 Office Budget').closest('tr')).getByText('Pending')).toBeInTheDocument();
    } finally { spy.mockRestore(); }
  });
  it('rejects whitespace-only creation fields without adding a document', async () => {
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Submit document' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Document title'), { target: { value: '   ' } });
    fireEvent.change(dialog.getByLabelText('Description'), { target: { value: '   ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Submit document' }));
    expect(dialog.getByText('Document title is required.')).toBeInTheDocument();
    expect(dialog.getByText('Description is required.')).toBeInTheDocument();
    expect(screen.getByText('1 document shown')).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText('Document title'), { target: { value: 'New proposal' } });
    expect(dialog.queryByText('Document title is required.')).not.toBeInTheDocument();
    expect(dialog.getByText('Description is required.')).toBeInTheDocument();
  });

  it.each([['manager', 'Approve', 'Approved'], ['manager', 'Reject', 'Rejected'], ['admin', 'Approve', 'Approved'], ['admin', 'Reject', 'Rejected']])('allows %s to %s a pending document, not an employee', async (role, action, status) => {
    await openPage();
    expect(screen.getByText('Q4 Office Budget')).toBeInTheDocument();
    expect(screen.queryByText('New Joiner Policy Update')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve Q4|Reject Q4/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: `View as ${role}` }));
    expect(screen.getByText('New Joiner Policy Update')).toBeInTheDocument();
    expect(screen.getByText('Vendor Agreement Renewal')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve New Joiner Policy Update' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: `${action} Q4 Office Budget` }));
    if (action === 'Reject') {
      const dialog = within(screen.getByRole('dialog'));
      fireEvent.click(dialog.getByRole('button', { name: 'Confirm rejection' }));
      expect(dialog.getByText('Rejection reason is required.')).toBeInTheDocument();
      fireEvent.change(dialog.getByLabelText('Rejection reason'), { target: { value: '  Needs a cost breakdown.  ' } });
      fireEvent.click(dialog.getByRole('button', { name: 'Confirm rejection' }));
    }
    const row = screen.getByText('Q4 Office Budget').closest('tr');
    expect(within(row).getByText(status)).toBeInTheDocument();
    expect(within(row).getByText('Review Manager', { selector: 'span' })).toBeInTheDocument();
    expect(within(row).queryByRole('button')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View as employee' }));
    expect(within(row).getByText(status)).toBeInTheDocument();
    if (action === 'Reject') expect(within(row).getByText('Rejection reason: Needs a cost breakdown.')).toBeInTheDocument();
    expect(screen.queryByText('New Joiner Policy Update')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Document status filter' }), { target: { value: 'Pending' } });
    expect(screen.queryByText('Q4 Office Budget')).not.toBeInTheDocument();
    expect(screen.getByText('No documents match this filter.')).toBeInTheDocument();
  });

  it('hides self-review controls from a manager', async () => {
    localStorage.setItem('officeflow:documents', JSON.stringify([{ id: 'self', title: 'Own budget', category: 'Finance', description: 'Draft', submittedById: 'manager-1', submittedBy: 'Review Manager', status: 'Pending' }]));
    await openPage('manager');
    expect(screen.queryByRole('button', { name: 'Approve Own budget' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject Own budget' })).not.toBeInTheDocument();
    expect(screen.getByText('Awaiting another reviewer')).toBeInTheDocument();
  });

  it('rechecks review permissions if the user changes while the rejection modal is open', async () => {
    localStorage.setItem('officeflow:documents', JSON.stringify([{ id: 'self', title: 'Admin budget', category: 'Finance', description: 'Draft', submittedById: 'admin-1', submittedBy: 'Admin', status: 'Pending' }]));
    await openPage('manager');
    fireEvent.click(screen.getByRole('button', { name: 'Reject Admin budget' }));
    fireEvent.change(screen.getByLabelText('Rejection reason'), { target: { value: 'No' } });
    fireEvent.click(screen.getByRole('button', { name: 'View as admin', hidden: true }));
    expect(JSON.parse(sessionStorage.getItem('officeflow:demo-session')).id).toBe('admin-1');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm rejection' }));
    expect(JSON.parse(localStorage.getItem('officeflow:documents'))[0].status).toBe('Pending');
    expect(screen.getByText('Pending', { selector: '.badge' })).toBeInTheDocument();
  });

  it.each([
    [null, 'Document file is required.'],
    [new File(['x'], 'script.html', { type: 'text/html' }), 'Use a PDF, DOCX, PNG or JPG file.'],
    [new File(['x'], 'fake.pdf', { type: 'text/html' }), 'Use a PDF, DOCX, PNG or JPG file.'],
    [new File([], 'empty.pdf', { type: 'application/pdf' }), 'The file is empty.'],
    [new File([new Uint8Array(2097153)], 'large.pdf', { type: 'application/pdf' }), 'File must be 2 MB or smaller.'],
  ])('validates the selected attachment (%s)', async (file, message) => {
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Submit document' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Document title'), { target: { value: 'Proposal' } });
    fireEvent.change(dialog.getByLabelText('Description'), { target: { value: 'Details' } });
    if (file) fireEvent.change(dialog.getByLabelText('Document file'), { target: { files: [file] } });
    fireEvent.click(dialog.getByRole('button', { name: 'Submit document' }));
    expect(dialog.getByText(message)).toBeInTheDocument();
    expect(screen.getByText('1 document shown')).toBeInTheDocument();
  });

  it.each([
    ['policy.docx', '', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['map.png', 'image/png', 'image/png'],
    ['photo.JPG', 'image/jpeg', 'image/jpeg'],
  ])('persists %s with canonical MIME metadata and restores it after remount', async (name, type, expectedType) => {
    const view = render(<AuthProvider><Session /></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Submit document' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Document title'), { target: { value: 'Attachment' } });
    fireEvent.change(dialog.getByLabelText('Description'), { target: { value: 'Details' } });
    fireEvent.change(dialog.getByLabelText('Document file'), { target: { files: [new File(['content'], name, { type })] } });
    fireEvent.click(dialog.getByRole('button', { name: 'Submit document' }));
    await screen.findByText('Attachment');
    view.unmount();
    await openPage();
    const download = screen.getByRole('link', { name: `Download ${name}` });
    expect(download).toHaveAttribute('href', `data:${expectedType};base64,Y29udGVudA==`);
    fireEvent.click(screen.getByRole('button', { name: `Preview ${name}` }));
    if (expectedType.startsWith('image/')) expect(screen.getByRole('img', { name })).toHaveAttribute('src', download.getAttribute('href'));
    else expect(screen.getByText(/DOCX preview is not available/)).toBeInTheDocument();
  });

  it('does not reuse a cancelled attachment when the file input is empty', async () => {
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Submit document' }));
    fireEvent.change(screen.getByLabelText('Document file'), { target: { files: [new File(['pdf'], 'old.pdf', { type: 'application/pdf' })] } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Submit document' }));
    fireEvent.change(screen.getByLabelText('Document title'), { target: { value: 'New proposal' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Details' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Submit document' }));
    expect(screen.getByText('Document file is required.')).toBeInTheDocument();
  });

  it('does not claim success when browser storage cannot durably save the attachment', async () => {
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Submit document' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Document title'), { target: { value: 'Unsaved proposal' } });
    fireEvent.change(dialog.getByLabelText('Description'), { target: { value: 'Details' } });
    fireEvent.change(dialog.getByLabelText('Document file'), { target: { files: [new File(['pdf'], 'budget.pdf', { type: 'application/pdf' })] } });
    const original = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === 'officeflow:documents') throw new DOMException('Quota exceeded', 'QuotaExceededError');
      return original.call(this, key, value);
    });
    try {
      fireEvent.click(dialog.getByRole('button', { name: 'Submit document' }));
      expect(await dialog.findByText(/browser storage is full or unavailable/i)).toBeInTheDocument();
      expect(dialog.getByRole('button', { name: 'Submit document' })).toBeEnabled();
      expect(screen.queryByText('Unsaved proposal')).not.toBeInTheDocument();
    } finally { spy.mockRestore(); }
  });

  it('shows a newly submitted pending document after viewing approved documents', async () => {
    await openPage();
    fireEvent.change(screen.getByRole('combobox', { name: 'Document status filter' }), { target: { value: 'Approved' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit document' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Document title'), { target: { value: '  Workspace proposal  ' } });
    fireEvent.change(dialog.getByLabelText('Category'), { target: { value: 'Operations' } });
    fireEvent.change(dialog.getByLabelText('Description'), { target: { value: '  Updated floor plan.  ' } });
    fireEvent.change(dialog.getByLabelText('Document file'), { target: { files: [new File(['%PDF-test'], 'floor-plan.pdf', { type: 'application/pdf' })] } });
    fireEvent.click(dialog.getByRole('button', { name: 'Submit document' }));
    expect(dialog.getByRole('button', { name: 'Submitting...' })).toBeDisabled();
    const row = (await screen.findByText('Workspace proposal')).closest('tr');
    expect(within(row).getByText('Operations · Updated floor plan.')).toBeInTheDocument();
    expect(within(row).getByText('Ayesha Rahman')).toBeInTheDocument();
    expect(within(row).getByText('Pending')).toBeInTheDocument();
    expect(within(row).getByText('Pending')).toHaveClass('text-dark');
    const download = within(row).getByRole('link', { name: 'Download floor-plan.pdf' });
    expect(download).toHaveAttribute('href', 'data:application/pdf;base64,JVBERi10ZXN0');
    expect(download).toHaveAttribute('download', 'floor-plan.pdf');
    await waitFor(() => expect(JSON.parse(localStorage.getItem('officeflow:documents')).find(({ title }) => title === 'Workspace proposal').file).toMatchObject({ name: 'floor-plan.pdf', type: 'application/pdf', size: 9, dataUrl: 'data:application/pdf;base64,JVBERi10ZXN0' }));
    fireEvent.click(within(row).getByRole('button', { name: 'Preview floor-plan.pdf' }));
    expect(await screen.findByTitle('floor-plan.pdf')).toHaveAttribute('src', download.getAttribute('href'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close preview' }));
    expect(within(row).queryByRole('button', { name: /Approve|Reject/ })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Submit document' }));
    expect(screen.getByLabelText('Document title')).toHaveValue('');
    expect(screen.getByLabelText('Description')).toHaveValue('');
  });
});
