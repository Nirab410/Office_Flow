/**
 * Analytics.jsx — Departmental task-workload reporting.
 *
 * Aggregates tasks per department, renders two inline SVG charts and offers a
 * CSV export. Restricted to managers, HR officers and administrators.
 */
import { BarChart3, Download } from 'lucide-react';
import { Alert, Button, Card, Col, Row, Table } from 'react-bootstrap';

import { useAuth } from '../context/AuthContext.jsx';
import { demoUsers, initialTasks } from '../services/mockData.js';
import { useDemoState } from '../services/useDemoState.js';

/**
 * Render the workload analytics page.
 *
 * @returns {JSX.Element} KPIs, charts and the workload table, or a denial alert.
 */
export default function Analytics() {
  const { currentUser } = useAuth();
  const [tasks] = useDemoState('tasks', initialTasks);
  const [users] = useDemoState('users', demoUsers);
  const departments = new Map();
  /**
   * Get (or create) the accumulator row for a department.
   * @param {string} name - Department name.
   * @returns {{ department: string, total: number, open: number, completed: number, people: number }} The row.
   */
  const addDepartment = (name) => {
    if (!departments.has(name)) departments.set(name, { department: name, total: 0, open: 0, completed: 0, people: 0 });
    return departments.get(name);
  };
  // Count people per department first.
  users.forEach((user) => { addDepartment(user.department?.trim() || 'Unassigned').people += 1; });
  // Then attribute each task to its assignee's department (Unassigned when the
  // assignee cannot be matched, e.g. a task created from a stale roster).
  tasks.forEach((task) => {
    const user = users.find(({ id }) => id === task.assigneeId);
    const row = addDepartment(user?.department?.trim() || 'Unassigned');
    row.total += 1;
    if (task.status === 'Completed') row.completed += 1;
    else row.open += 1;
  });
  // Stable alphabetical order for both the chart and the table.
  const rows = [...departments.values()].sort((a, b) => a.department.localeCompare(b.department));
  const completed = tasks.filter(({ status }) => status === 'Completed').length;
  const inProgress = tasks.filter(({ status }) => status === 'In Progress').length;
  const statuses = [{ name: 'Completed', value: completed, color: '#198754' }, { name: 'In Progress', value: inProgress, color: '#0d6efd' }, { name: 'To do / other', value: tasks.length - completed - inProgress, color: '#6c757d' }];
  const max = Math.max(1, ...rows.map(({ total }) => total));

  /**
   * Download the department workload table as a UTF-8 CSV file.
   *
   * Cell values are quoted and leading formula triggers are neutralised so
   * exported data cannot execute as a spreadsheet formula.
   * @returns {void}
   */
  function downloadCsv() {
    /**
     * Quote one CSV cell and neutralise spreadsheet formula injection.
     * @param {*} value - Cell value.
     * @returns {string} Quoted, escaped cell.
     */
    const escape = (value) => {
      const text = String(value ?? '');
      // Quoting alone does not stop spreadsheet formula injection.
      const safe = /^[\s\u0000-\u001f]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text) ? `'${text}` : text;
      return `"${safe.replaceAll('"', '""')}"`;
    };
    const csv = [['Department', 'Total tasks', 'Open', 'Completed', 'People'], ...rows.map((row) => [row.department, row.total, row.open, row.completed, row.people])].map((row) => row.map(escape).join(',')).join('\r\n');
    // Prefix a UTF-8 BOM so Excel opens the file with the correct encoding.
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = 'officeflow-workload.csv';
    document.body.appendChild(link); link.click(); link.remove();
    // Defer revocation until the browser has consumed the download link.
    const revoke = URL.revokeObjectURL.bind(URL);
    setTimeout(() => revoke(url), 1000);
  }

  if (!['manager', 'hr', 'admin'].includes(currentUser?.role)) return <Alert variant="warning" role="alert">Analytics is not available for your role.</Alert>;

  return <>
    <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4"><div><h1 className="h3"><BarChart3 size={25} className="me-2" />Analytics</h1><p className="text-secondary mb-0">Live task workload from the current workspace. Unmatched users and missing departments are grouped as Unassigned.</p></div><Button variant="outline-primary" onClick={downloadCsv}><Download size={17} className="me-2" />Download CSV</Button></div>
    <Row className="g-3 mb-4">{[['Total tasks', tasks.length], ['Open tasks', tasks.length - completed], ['Completed tasks', completed], ['Team members', users.length]].map(([label, value]) => <Col sm={6} xl={3} key={label}><Card className="border-0 shadow-sm h-100"><Card.Body><div className="text-secondary small">{label}</div><div className="h3 mb-0 mt-2">{value}</div></Card.Body></Card></Col>)}</Row>
    {!tasks.length && <Alert variant="light">No task data available.</Alert>}
    <Row className="g-4 mb-4"><Col lg={7}><Card className="border-0 shadow-sm h-100"><Card.Body><h2 className="h5">Department workload</h2><p className="small text-secondary">Open tasks (blue) and completed tasks (green). Counts appear in the table below.</p><svg role="img" aria-label="Department workload chart: open and completed tasks" viewBox={`0 0 600 ${Math.max(100, rows.length * 48 + 15)}`} width="100%">{rows.map((row, index) => <g key={row.department} transform={`translate(0 ${index * 48 + 10})`}><title>{`${row.department}: ${row.open} open, ${row.completed} completed`}</title><text x="0" y="14" fontSize="13" fill="currentColor">{row.department.length > 22 ? `${row.department.slice(0, 21)}…` : row.department}</text><rect x="190" y="0" width={340 * row.open / max} height="22" rx="3" fill="#0d6efd" /><rect x={190 + 340 * row.open / max} y="0" width={340 * row.completed / max} height="22" rx="3" fill="#198754" /><text x="545" y="16" fontSize="13" fill="currentColor">{row.total}</text></g>)}</svg></Card.Body></Card></Col>
    <Col lg={5}><Card className="border-0 shadow-sm h-100"><Card.Body><h2 className="h5">Task status</h2><svg role="img" aria-label="Task status chart" viewBox="0 0 420 190" width="100%">{statuses.map((status, index) => <g key={status.name} transform={`translate(0 ${index * 58 + 10})`}><title>{`${status.name}: ${status.value}`}</title><text x="0" y="14" fontSize="13" fill="currentColor">{status.name}</text><rect x="132" y="0" width={230 * status.value / Math.max(1, tasks.length)} height="24" fill={status.color} rx="3" /><text x="380" y="17" fontSize="14" fill="currentColor">{status.value}</text></g>)}</svg><div className="small text-secondary">{tasks.length ? `${Math.round(completed / tasks.length * 100)}% of tasks completed` : 'No tasks to summarize'}</div></Card.Body></Card></Col></Row>
    <Card className="border-0 shadow-sm"><Card.Body><h2 className="h5">Workload details</h2><div className="table-responsive"><Table aria-label="Department workload" className="align-middle mb-0"><thead><tr><th>Department</th><th>Total tasks</th><th>Open</th><th>Completed</th><th>People</th></tr></thead><tbody>{rows.map((row) => <tr key={row.department}><th scope="row">{row.department}</th><td>{row.total}</td><td>{row.open}</td><td>{row.completed}</td><td>{row.people}</td></tr>)}</tbody></Table></div>{!rows.length && <p className="text-secondary mt-3 mb-0">No departments to report.</p>}</Card.Body></Card>
  </>;
}
