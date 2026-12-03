/**
 * ExpenseManagement.jsx — Submit receipts and review reimbursements.
 *
 * Anyone can submit an expense with a receipt (PDF/PNG/JPG up to 2 MB) stored as
 * a data URL; managers/admins approve or reject pending claims (never their own).
 * Employees see only their own expenses. Amounts are in BDT.
 */
import { useState } from 'react';
import { Receipt } from 'lucide-react';
import { Alert, Badge, Button, Card, Col, Form, Row, Table } from 'react-bootstrap';

import { useAuth } from '../context/AuthContext.jsx';
import { useDemoState } from '../services/useDemoState.js';

/** Blank expense form. */
const emptyExpense = { description: '', amount: '', category: '' };
/** Categories offered when submitting an expense. */
const categories = ['Travel', 'Meals', 'Supplies', 'Accommodation', 'Other'];
/** Expenses start empty — no seed receipts are shipped. */
const initialExpenses = [];

/**
 * Render the expense management page.
 *
 * @returns {JSX.Element} The submit form, feedback alerts and the expenses table.
 */
export default function ExpenseManagement() {
  const { currentUser } = useAuth();
  const [expenses, setExpenses] = useDemoState('expenses', initialExpenses, { requirePersistence: true });
  const [form, setForm] = useState(emptyExpense);
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [fileKey, setFileKey] = useState(0);
  const canReview = ['manager', 'admin'].includes(currentUser?.role);
  const visibleExpenses = expenses.filter((expense) => canReview || expense.submittedById === currentUser?.id);
  /**
   * Approve or reject a pending expense. Reviewers cannot action their own.
   * @param {string} id - Expense id.
   * @param {'Approved'|'Rejected'} status - Decision.
   * @returns {void}
   */
  function review(id, status) {
    if (!canReview || !['Approved', 'Rejected'].includes(status)) return;
    try {
      setExpenses((previous) => previous.map((expense) => expense.id === id && expense.status === 'Pending' && expense.submittedById !== currentUser.id ? { ...expense, status, reviewedById: currentUser.id, reviewedBy: currentUser.name, reviewedAt: new Date().toISOString() } : expense));
    } catch (failure) { setError(failure.message); }
  }

  /**
   * Build a change handler for one form field.
   * @param {string} key - Field name.
   * @returns {(event: Object) => void} Handler writing the field's value.
   */
  const field = (key) => (event) => setForm((previous) => ({ ...previous, [key]: event.target.value }));

  /**
   * Validate the expense form and store the claim with its receipt.
   * @param {Object} event - Form submit event.
   * @returns {Promise<void>}
   */
  async function submit(event) {
    event.preventDefault();
    if (!currentUser || saving) return;
    setError('');
    if (!form.description.trim()) return setError('Enter a description.');
    // Positive amount with at most two decimal places, capped to a sane maximum.
    if (!/^\d+(\.\d{1,2})?$/.test(form.amount) || !Number.isFinite(Number(form.amount)) || Number(form.amount) <= 0 || Number(form.amount) > 1000000000) return setError('Enter a positive amount with at most two decimal places.');
    if (!categories.includes(form.category)) return setError('Select a category.');
    // Accepted receipt MIME types paired with an extension guard so the declared
    // type cannot be faked by a renamed file.
    const allowedTypes = { 'application/pdf': /\.pdf$/i, 'image/png': /\.png$/i, 'image/jpeg': /\.jpe?g$/i };
    if (!file || !allowedTypes[file.type]?.test(file.name)) return setError('Choose a PDF, PNG or JPG receipt.');
    if (!file.size || file.size > 2 * 1024 * 1024) return setError('Receipt must be no larger than 2 MB.');
    setSaving(true);
    try {
      // Read the receipt into a data URL for storage in the demo.
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('The receipt could not be read. Please try again.'));
        reader.onabort = () => reject(new Error('Receipt upload cancelled.'));
        reader.readAsDataURL(file);
      });
      setExpenses((previous) => [...previous, { id: crypto.randomUUID(), description: form.description.trim(), amount: Number(form.amount), category: form.category, status: 'Pending', submittedById: currentUser.id, submittedBy: currentUser.name, submittedAt: new Date().toISOString(), receipt: { name: file.name, type: file.type, size: file.size, dataUrl } }]);
      setForm(emptyExpense); setFile(null); setFileKey((key) => key + 1);
    } catch (failure) { setError(failure.message); }
    finally { setSaving(false); }
  }

  return <>
    <div className="mb-4"><h1 className="h3"><Receipt size={25} className="me-2" />Expense Management</h1><p className="text-secondary">Submit receipts and track reimbursement requests. Amounts are in BDT.</p></div>
    {error && <Alert variant="danger" role="alert">{error}</Alert>}
    <Card className="border-0 shadow-sm mb-4"><Card.Body><h2 className="h5">Submit an expense</h2><Form noValidate onSubmit={submit}><Row className="g-3">
      <Col md={6}><Form.Group controlId="expense-description"><Form.Label>Description</Form.Label><Form.Control value={form.description} onChange={field('description')} disabled={saving} /></Form.Group></Col>
      <Col sm={6} md={3}><Form.Group controlId="expense-amount"><Form.Label>Amount (BDT)</Form.Label><Form.Control type="number" min="0.01" step="0.01" value={form.amount} onChange={field('amount')} disabled={saving} /></Form.Group></Col>
      <Col sm={6} md={3}><Form.Group controlId="expense-category"><Form.Label>Category</Form.Label><Form.Select value={form.category} onChange={field('category')} disabled={saving}><option value="">Select category</option>{categories.map((category) => <option key={category}>{category}</option>)}</Form.Select></Form.Group></Col>
      <Col md={8}><Form.Group controlId="expense-receipt"><Form.Label>Receipt (PDF, PNG or JPG, up to 2 MB)</Form.Label><Form.Control key={fileKey} type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" onChange={(event) => setFile(event.target.files?.[0] ?? null)} disabled={saving} /><Form.Text>Receipt contents are stored in this browser demo, not sent to a server.</Form.Text></Form.Group></Col>
      <Col md={4} className="d-flex align-items-center"><Button type="submit" disabled={saving || !currentUser}>{saving ? 'Uploading receipt…' : 'Submit expense'}</Button></Col>
    </Row></Form></Card.Body></Card>
    <Card className="border-0 shadow-sm"><Card.Body><h2 className="h5">Expenses</h2>{visibleExpenses.length ? <div className="table-responsive"><Table className="align-middle"><thead><tr><th>Description</th><th>Submitted by</th><th>Category</th><th>Amount (BDT)</th><th>Receipt</th><th>Status</th><th>Review</th></tr></thead><tbody>{visibleExpenses.map((expense) => <tr key={expense.id}><td>{expense.description}</td><td>{expense.submittedBy}</td><td>{expense.category}</td><td>{Number(expense.amount).toFixed(2)}</td><td>{/^data:(application\/pdf|image\/(png|jpeg));base64,/.test(expense.receipt?.dataUrl ?? '') ? <a href={expense.receipt.dataUrl} download={expense.receipt.name}>{expense.receipt.name}</a> : <span className="text-secondary">No receipt</span>}</td><td><Badge bg={{ Pending: 'warning', Approved: 'success', Rejected: 'danger' }[expense.status] ?? 'secondary'} text={expense.status === 'Pending' ? 'dark' : undefined}>{expense.status}</Badge></td><td>{canReview && expense.status === 'Pending' && expense.submittedById !== currentUser.id ? <div className="d-flex gap-2"><Button size="sm" variant="outline-success" onClick={() => review(expense.id, 'Approved')}>Approve</Button><Button size="sm" variant="outline-danger" onClick={() => review(expense.id, 'Rejected')}>Reject</Button></div> : <span className="text-secondary small">{expense.status === 'Pending' ? 'Awaiting another reviewer' : expense.reviewedBy ? `Reviewed by ${expense.reviewedBy}` : 'Reviewed'}</span>}</td></tr>)}</tbody></Table></div> : <p className="text-secondary mb-0">No expenses submitted.</p>}</Card.Body></Card>
  </>;
}
