/**
 * DocumentApproval.jsx — Submit documents and run the approval workflow.
 *
 * Employees submit files (PDF/DOCX/PNG/JPG up to 2 MB) which are stored as data
 * URLs in demo storage; managers/HR/admins review submissions and can approve or
 * reject them (rejection requires a reason). Employees see only their own
 * documents; reviewers cannot action their own submissions.
 */
import { useMemo, useState } from 'react';
import { Check, FileCheck2, Plus, X } from 'lucide-react';
import { Alert, Badge, Button, Card, Form, Modal, Spinner, Table } from 'react-bootstrap';
import { toast } from 'react-toastify';

import { useAuth } from '../context/AuthContext.jsx';
import { statusVariant } from '../services/badgeVariants.js';
import { initialDocuments } from '../services/mockData.js';
import { useDemoState } from '../services/useDemoState.js';
import { useSimulatedLoading } from '../services/useSimulatedLoading.js';

/** Blank submission form. */
const emptyForm = { title: '', category: 'Finance', description: '' };
/** Categories offered when submitting a document. */
const categories = ['Finance', 'HR Policy', 'Legal', 'Operations', 'Other'];

/**
 * Render the document approval page.
 *
 * @returns {JSX.Element} Status filter, documents table, submit/reject/preview modals.
 */
export default function DocumentApproval() {
  const { currentUser } = useAuth();
  // Managers, HR officers and admins may review submissions.
  const canReview = ['manager', 'hr', 'admin'].includes(currentUser?.role);
  // Attachments opt into durable persistence so a full-storage failure surfaces.
  const [documents, setDocuments] = useDemoState('documents', initialDocuments, { requirePersistence: true });
  const [filter, setFilter] = useState('All');
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  // Simulated short load so the page briefly shows its spinner.
  const isLoading = useSimulatedLoading();
  const [isSaving, setIsSaving] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewFile, setPreviewFile] = useState(null);
  const [rejectId, setRejectId] = useState(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [rejectionError, setRejectionError] = useState('');
  const [operationError, setOperationError] = useState('');

  const visibleDocuments = useMemo(() => {
    // Employees see only their own submissions; reviewers see all.
    const source = currentUser?.role === 'employee' ? documents.filter(({ submittedById }) => submittedById === currentUser.id) : documents;
    // Then apply the status filter.
    return source.filter(({ status }) => filter === 'All' || status === filter);
  }, [currentUser, documents, filter]);

  /**
   * Update one submission field and clear its validation message.
   * @param {string} field - Field name.
   * @param {*} value - New value.
   * @returns {void}
   */
  const updateField = (field, value) => {
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: '' }));
  };

  /**
   * Validate the selected file and the form, then store the submission.
   * @param {Object} event - Form submit event.
   * @returns {Promise<void>}
   */
  const submitDocument = async (event) => {
    event.preventDefault();
    const nextErrors = {};
    if (!form.title.trim()) nextErrors.title = 'Document title is required.';
    if (!form.description.trim()) nextErrors.description = 'Description is required.';
    // Accepted extensions mapped to canonical MIME types (the validation source).
    const fileTypes = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
    const mimeType = selectedFile ? fileTypes[selectedFile.name.split('.').pop().toLowerCase()] : '';
    if (!selectedFile) nextErrors.file = 'Document file is required.';
    // Validate the extension AND, when the browser reports one, the declared type.
    else if (!mimeType || (selectedFile.type && selectedFile.type !== mimeType)) nextErrors.file = 'Use a PDF, DOCX, PNG or JPG file.';
    else if (!selectedFile.size) nextErrors.file = 'The file is empty.';
    else if (selectedFile.size > 2 * 1024 * 1024) nextErrors.file = 'File must be 2 MB or smaller.';
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
    setIsSaving(true);
    try {
      // Read the chosen file as a data URL so it can be stored in localStorage.
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Unable to read this file. Please select it again.'));
        reader.readAsDataURL(selectedFile);
      });
      // Normalise the data-URL prefix to the canonical MIME type.
      const file = { name: selectedFile.name, type: mimeType, size: selectedFile.size, dataUrl: dataUrl.replace(/^data:[^;]*;base64,/, `data:${mimeType};base64,`) };
      const document = { id: `document-${Date.now()}`, title: form.title.trim(), category: form.category, description: form.description.trim(), submittedBy: currentUser.name, submittedById: currentUser.id, submittedAt: new Date().toISOString().slice(0, 10), status: 'Pending', reviewer: 'Assigned reviewer', file };
      setDocuments((previous) => [...previous, document]);
      setFilter('All');
      setShowModal(false);
      setForm(emptyForm);
      setSelectedFile(null);
      setErrors({});
      toast.success('Document submitted for approval.');
    } catch (error) {
      setErrors((previous) => ({ ...previous, file: error.message }));
    } finally {
      setIsSaving(false);
    }
  };

  /**
   * Approve or reject a pending document.
   *
   * Rejections require a reason. Because the documents collection requires
   * durable persistence, a full-storage failure is surfaced instead of being
   * silently dropped.
   *
   * @param {string} documentId - Document id.
   * @param {'Approved'|'Rejected'} status - Decision.
   * @returns {void}
   */
  const updateStatus = (documentId, status) => {
    const target = documents.find(({ id }) => id === documentId);
    // Reviewers cannot action their own submissions.
    if (!canReview || !target || target.submittedById === currentUser?.id || target.status !== 'Pending' || !['Approved', 'Rejected'].includes(status)) return;
    if (status === 'Rejected' && !rejectionReason.trim()) {
      setRejectionError('Rejection reason is required.');
      return;
    }
    setOperationError('');
    try {
      setDocuments((previous) => previous.map((document) => (document.id === documentId && document.status === 'Pending' && document.submittedById !== currentUser.id ? { ...document, status, reviewer: currentUser.name, rejectionReason: status === 'Rejected' ? rejectionReason.trim() : '' } : document)));
    } catch (error) { setOperationError(error.message); return; }
    setRejectId(null);
    setRejectionReason('');
    setRejectionError('');
    toast.success(`Document ${status.toLowerCase()}.`);
  };

  if (isLoading) return <div className="d-flex align-items-center justify-content-center py-5 text-secondary"><Spinner animation="border" /><span className="ms-2">Loading documents...</span></div>;

  return (
    <>
      {operationError && <Alert variant="danger" role="alert">{operationError}</Alert>}
      <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4"><div><h1 className="h3 mb-1">Document Approval</h1><p className="text-secondary mb-0">Submit documents and manage approval decisions.</p></div><Button onClick={() => { setSelectedFile(null); setShowModal(true); }}><Plus size={17} /> <span className="ms-1">Submit document</span></Button></div>
      <div className="d-flex align-items-center gap-2 mb-3"><Form.Label className="mb-0 text-secondary small">Status</Form.Label><Form.Select aria-label="Document status filter" className="w-auto" onChange={(event) => setFilter(event.target.value)} size="sm" value={filter}><option>All</option><option>Pending</option><option>Approved</option><option>Rejected</option></Form.Select></div>
      <Card className="border-0 shadow-sm"><Card.Header className="d-flex justify-content-between bg-white border-0 p-4 pb-2"><div><h2 className="h5 mb-1">{canReview ? 'Documents for review' : 'My submitted documents'}</h2><p className="text-secondary small mb-0">{visibleDocuments.length} document{visibleDocuments.length === 1 ? '' : 's'} shown</p></div><FileCheck2 className="text-secondary" size={20} /></Card.Header><Card.Body className="p-0">{visibleDocuments.length ? <div className="table-responsive"><Table className="mb-0 align-middle" hover><thead className="table-light"><tr><th className="ps-4">Document</th><th>Submitted by</th><th>Submitted</th><th>Status</th><th className="pe-4 text-end">Action</th></tr></thead><tbody>{visibleDocuments.map((document) => <tr key={document.id}><td className="ps-4"><div className="fw-semibold">{document.title}</div><div className="text-secondary small">{document.category} · {document.description}</div>{document.status === 'Rejected' && <div className="text-danger small mt-1">Rejection reason: {document.rejectionReason || 'No reason recorded for this legacy document.'}</div>}{document.file && <div className="d-flex flex-wrap align-items-center gap-2 mt-2 small"><span>{document.file.name} · {document.file.size} bytes</span><Button size="sm" variant="outline-secondary" aria-label={`Preview ${document.file.name}`} onClick={() => setPreviewFile(document.file)}>Preview</Button><a href={document.file.dataUrl} download={document.file.name} aria-label={`Download ${document.file.name}`}>Download</a></div>}</td><td>{document.submittedBy}</td><td>{document.submittedAt}</td><td><Badge bg={statusVariant(document.status)} text={document.status === 'Pending' ? 'dark' : undefined}>{document.status}</Badge></td><td className="pe-4 text-end">{canReview && document.status === 'Pending' && document.submittedById !== currentUser?.id ? <div className="d-flex justify-content-end gap-2"><Button aria-label={`Approve ${document.title}`} onClick={() => updateStatus(document.id, 'Approved')} size="sm" variant="outline-success"><Check size={15} /></Button><Button aria-label={`Reject ${document.title}`} onClick={() => { setRejectId(document.id); setRejectionReason(''); setRejectionError(''); }} size="sm" variant="outline-danger"><X size={15} /></Button></div> : <span className="text-secondary small">{document.status === 'Pending' && document.submittedById === currentUser?.id ? 'Awaiting another reviewer' : document.reviewer}</span>}</td></tr>)}</tbody></Table></div> : <Alert className="m-4" variant="light">No documents match this filter.</Alert>}</Card.Body></Card>

      <Modal centered onHide={() => setShowModal(false)} show={showModal}><Form noValidate onSubmit={submitDocument}><Modal.Header closeButton><Modal.Title>Submit document for approval</Modal.Title></Modal.Header><Modal.Body><Form.Group className="mb-3" controlId="document-title"><Form.Label>Document title</Form.Label><Form.Control isInvalid={Boolean(errors.title)} onChange={(event) => updateField('title', event.target.value)} value={form.title} /><Form.Control.Feedback type="invalid">{errors.title}</Form.Control.Feedback></Form.Group><Form.Group className="mb-3" controlId="document-category"><Form.Label>Category</Form.Label><Form.Select onChange={(event) => updateField('category', event.target.value)} value={form.category}>{categories.map((category) => <option key={category}>{category}</option>)}</Form.Select></Form.Group><Form.Group controlId="document-description"><Form.Label>Description</Form.Label><Form.Control as="textarea" isInvalid={Boolean(errors.description)} onChange={(event) => updateField('description', event.target.value)} rows={4} value={form.description} /><Form.Control.Feedback type="invalid">{errors.description}</Form.Control.Feedback></Form.Group><Form.Group className="mt-3" controlId="document-file"><Form.Label>Document file</Form.Label><Form.Control type="file" accept=".pdf,.docx,.png,.jpg,.jpeg" onChange={(event) => { setSelectedFile(event.target.files?.[0] ?? null); setErrors((previous) => ({ ...previous, file: '' })); }} isInvalid={Boolean(errors.file)} /><Form.Control.Feedback type="invalid">{errors.file}</Form.Control.Feedback><Form.Text>PDF, DOCX, PNG or JPG. Maximum 2 MB; stored in this browser.</Form.Text></Form.Group></Modal.Body><Modal.Footer><Button onClick={() => setShowModal(false)} variant="outline-secondary">Cancel</Button><Button disabled={isSaving} type="submit">{isSaving ? <><Spinner animation="border" size="sm" /> <span className="ms-2">Submitting...</span></> : 'Submit document'}</Button></Modal.Footer></Form></Modal>
      <Modal centered show={Boolean(rejectId)} onHide={() => setRejectId(null)}>
        <Form noValidate onSubmit={(event) => { event.preventDefault(); updateStatus(rejectId, 'Rejected'); }}>
          <Modal.Header closeButton><Modal.Title>Reject document</Modal.Title></Modal.Header>
          <Modal.Body><Form.Group controlId="document-rejection-reason"><Form.Label>Rejection reason</Form.Label><Form.Control as="textarea" rows={3} value={rejectionReason} isInvalid={Boolean(rejectionError)} onChange={(event) => { setRejectionReason(event.target.value); setRejectionError(''); }} /><Form.Control.Feedback type="invalid">{rejectionError}</Form.Control.Feedback></Form.Group></Modal.Body>
          <Modal.Footer><Button variant="outline-secondary" onClick={() => setRejectId(null)}>Cancel</Button><Button type="submit" variant="danger">Confirm rejection</Button></Modal.Footer>
        </Form>
      </Modal>
      <Modal centered size="lg" show={Boolean(previewFile)} onHide={() => setPreviewFile(null)}>
        <Modal.Header closeButton><Modal.Title>{previewFile?.name}</Modal.Title></Modal.Header>
        <Modal.Body>{previewFile && (previewFile.type.startsWith('image/') ? <img src={previewFile.dataUrl} alt={previewFile.name} className="img-fluid" /> : previewFile.type === 'application/pdf' ? <iframe title={previewFile.name} src={previewFile.dataUrl} width="100%" height="500" /> : <p>DOCX preview is not available in this browser. Download the file to view it.</p>)}</Modal.Body>
        <Modal.Footer><Button variant="outline-secondary" onClick={() => setPreviewFile(null)}>Close preview</Button></Modal.Footer>
      </Modal>
    </>
  );
}
