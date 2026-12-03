/**
 * SystemSettings.jsx — Admin-only workspace policy configuration.
 *
 * Lets administrators set leave quotas, working hours and an organisation-wide
 * announcement banner. Values are validated and stored in demo settings.
 */
import { useState } from 'react';
import { Alert, Button, Card, Col, Form, Row } from 'react-bootstrap';
import { Clock3, Megaphone, Settings } from 'lucide-react';

import { useAuth } from '../context/AuthContext.jsx';
import { useDemoState } from '../services/useDemoState.js';
import { defaultSettings as defaults } from '../services/useOfficeData.js';

/**
 * Render the system settings form.
 *
 * @returns {JSX.Element} Policy cards and the save action, or an access notice.
 */
export default function SystemSettings() {
  const { currentUser } = useAuth();
  const [settings, setSettings] = useDemoState('settings', defaults);
  const [form, setForm] = useState(() => ({ ...defaults, ...settings }));
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  if (currentUser?.role !== 'admin') return <Alert variant="warning">Administrator access required.</Alert>;
  /**
   * Update one settings field, clearing any prior save/error state.
   * @param {string} key - Settings key.
   * @param {*} value - New value.
   * @returns {void}
   */
  function update(key, value) { setForm(previous => ({ ...previous, [key]: value })); setSaved(false); setError(''); }

  /**
   * Validate and persist the workspace settings.
   * @param {Object} event - Form submit event.
   * @returns {void}
   */
  function save(event) {
    event.preventDefault();
    const quotas = ['annualLeave', 'sickLeave', 'casualLeave'];
    // Quotas must be whole numbers within a sane 0–365 day range.
    if (quotas.some(key => String(form[key]).trim() === '' || !Number.isSafeInteger(Number(form[key])) || Number(form[key]) < 0 || Number(form[key]) > 365)) { setError('Leave quotas must be whole numbers between 0 and 365.'); return; }
    // Working hours must be HH:mm and end strictly after they start.
    if (!/^\d{2}:\d{2}$/.test(form.workingStart) || !/^\d{2}:\d{2}$/.test(form.workingEnd) || form.workingStart >= form.workingEnd) { setError('Working end time must be after the start time.'); return; }
    setSettings({ annualLeave: Number(form.annualLeave), sickLeave: Number(form.sickLeave), casualLeave: Number(form.casualLeave), workingStart: form.workingStart, workingEnd: form.workingEnd, announcement: form.announcement.trim() });
    setSaved(true);
  }
  return <>
    <div className="mb-4"><h1 className="h3 mb-1">System Settings</h1><p className="text-secondary mb-0">Set organization-wide policies and keep your team informed.</p></div>
    {error && <Alert variant="danger">{error}</Alert>}{saved && <Alert variant="success" role="status">Settings saved. Demo policies have been updated.</Alert>}
    <Form noValidate onSubmit={save}><Row className="g-4"><Col lg={8}>
      <Card className="border-0 shadow-sm mb-4"><Card.Body className="p-4"><h2 className="h5"><Settings size={20} className="text-primary me-2" />Leave allowances</h2><p className="small text-secondary">Annual entitlement per employee, in days.</p><Row className="g-3">{[['annualLeave', 'Annual leave (days)'], ['sickLeave', 'Sick leave (days)'], ['casualLeave', 'Casual leave (days)']].map(([key, label]) => <Col sm={4} key={key}><Form.Group controlId={`settings-${key}`}><Form.Label>{label}</Form.Label><Form.Control type="number" min={0} max={365} step={1} value={form[key]} onChange={event => update(key, event.target.value)} /></Form.Group></Col>)}</Row></Card.Body></Card>
      <Card className="border-0 shadow-sm mb-4"><Card.Body className="p-4"><h2 className="h5 mb-3"><Clock3 size={20} className="text-primary me-2" />Working hours</h2><Row className="g-3">{[['workingStart', 'Working day starts'], ['workingEnd', 'Working day ends']].map(([key, label]) => <Col sm={6} key={key}><Form.Group controlId={`settings-${key}`}><Form.Label>{label}</Form.Label><Form.Control type="time" value={form[key]} onChange={event => update(key, event.target.value)} /></Form.Group></Col>)}</Row></Card.Body></Card>
      <Card className="border-0 shadow-sm"><Card.Body className="p-4"><h2 className="h5"><Megaphone size={20} className="text-primary me-2" />Organization announcement</h2><Form.Group controlId="settings-announcement"><Form.Label>Announcement</Form.Label><Form.Control as="textarea" rows={3} maxLength={500} placeholder="Share an update with everyone…" value={form.announcement} onChange={event => update('announcement', event.target.value)} /><Form.Text>Displayed as a banner across the workspace. Leave blank to remove it.</Form.Text></Form.Group></Card.Body></Card>
    </Col><Col lg={4}><Card className="border-0 bg-primary-subtle"><Card.Body className="p-4"><h2 className="h6">Workspace policy</h2><p className="text-secondary small mb-0">Changes apply to this browser's demo workspace. These settings do not change a production HR system.</p></Card.Body></Card></Col></Row><div className="d-flex justify-content-end mt-4"><Button type="submit">Save settings</Button></div></Form>
  </>;
}
