/**
 * DashboardHome.jsx — Landing dashboard with role-specific KPIs and activity.
 *
 * Shows a greeting, a grid of KPI cards chosen by the active role, and a recent
 * activity table assembled from every workspace module. KPI values are derived
 * live from the demo collections (see useOfficeData).
 */
import { Activity, CalendarDays, CheckCircle2, ClipboardList, Inbox, UsersRound } from 'lucide-react';
import { Alert, Badge, Card, Col, Row, Spinner, Table } from 'react-bootstrap';

import { useAuth } from '../context/AuthContext.jsx';
import { approvedDays } from '../services/leaveBalances.js';
import { getTodayISO } from '../services/mockData.js';
import { getOfficeEvents, useOfficeData } from '../services/useOfficeData.js';
import { useSimulatedLoading } from '../services/useSimulatedLoading.js';

/** KPI title → lucide icon, shared by the KpiCard renderer. */
const iconByTitle = {
  'Pending Tasks': ClipboardList,
  'Leave Balance': CalendarDays,
  'Completed Tasks': CheckCircle2,
  'Open Requests': Inbox,
  'Team Members': UsersRound,
  'Pending Approvals': ClipboardList,
  'Team Tasks': Activity,
  'On Leave Today': CalendarDays,
  'Total Employees': UsersRound,
  'Leave Requests': CalendarDays,
  'New Joiners': UsersRound,
  'Open HR Cases': Inbox,
  'Active Users': UsersRound,
  'System Health': Activity,
};

/**
 * Single dashboard KPI card.
 *
 * @param {{ kpi: { title: string, value: *, detail: string, tone: string } }} props
 * @param {{ title: string, value: *, detail: string, tone: string }} props.kpi - KPI data.
 * @returns {JSX.Element} A bordered card; unknown titles fall back to the Activity icon.
 */
function KpiCard({ kpi }) {
  const Icon = iconByTitle[kpi.title] ?? Activity;

  return (
    <Card className="h-100 border-0 shadow-sm">
      <Card.Body className="p-4">
        <div className="d-flex align-items-start justify-content-between gap-3">
          <div>
            <div className="text-secondary small">{kpi.title}</div>
            <div className="mt-2 h3 mb-1">{kpi.value}</div>
            <div className="text-secondary small">{kpi.detail}</div>
          </div>
          <div className={`rounded-circle bg-${kpi.tone}-subtle p-2 text-${kpi.tone}`}>
            <Icon size={20} />
          </div>
        </div>
      </Card.Body>
    </Card>
  );
}

/**
 * Render the role-aware dashboard.
 *
 * @returns {JSX.Element} Greeting, KPI grid and recent-activity table (or a spinner while loading).
 */
export default function DashboardHome() {
  const { currentUser } = useAuth();
  // Simulated short load so the dashboard briefly shows its spinner.
  const isLoading = useSimulatedLoading(currentUser?.role);
  const data = useOfficeData();
  const employee = currentUser?.role === 'employee';
  // Employees see only their own records; everyone else sees the whole workspace.
  const own = (records, field) => employee ? records.filter((item) => item[field] === currentUser?.id) : records;
  const tasks = own(data.tasks, 'assigneeId');
  const services = own(data.serviceRequests, 'requestedById');
  const leaves = own(data.leaves, 'employeeId');
  const today = getTodayISO();
  // Count records currently sitting in the 'Pending' state.
  const pending = (items) => items.filter((item) => item.status === 'Pending').length;
  const approvals = pending(leaves) + pending(own(data.documents, 'submittedById')) + pending(own(data.equipmentRequests, 'requestedById')) + pending(own(data.expenses, 'submittedById'));
  const onLeave = data.leaves.filter((item) => item.status === 'Approved' && item.startDate <= today && item.endDate >= today).length;
  const annualUsed = approvedDays(data.leaves, currentUser?.id, 'Annual Leave', Number(today.slice(0, 4)));
  // Small factory so each KPI is declared as a single readable row.
  const card = (title, value, detail, tone = 'primary') => ({ title, value, detail, tone });
  // Count active service requests that are not yet resolved/closed.
  const openServices = services.filter((item) => !['Resolved', 'Closed'].includes(item.status)).length;
  // KPI definitions per role; employee is the fallback for unknown roles.
  const kpisByRole = {
    employee: [card('Pending Tasks', tasks.filter((item) => item.status !== 'Completed').length, 'Assigned to you'), card('Leave Balance', `${Math.max(0, data.settings.annualLeave - annualUsed)} days`, 'Annual leave available', 'success'), card('Completed Tasks', tasks.filter((item) => item.status === 'Completed').length, 'Assigned to you', 'info'), card('Open Requests', openServices, 'Service requests awaiting resolution', 'warning')],
    manager: [card('Team Members', data.users.filter((item) => item.active !== false).length, 'Active workspace members'), card('Pending Approvals', approvals, 'Leave, equipment, documents and expenses', 'warning'), card('Team Tasks', tasks.length, `${tasks.filter((item) => item.status !== 'Completed' && item.dueDate < today).length} overdue`, 'info'), card('On Leave Today', onLeave, 'Approved leave', 'success')],
    hr: [card('Total Employees', data.users.filter((item) => item.active !== false).length, 'Active workspace members'), card('Leave Requests', pending(data.leaves), 'Awaiting review', 'warning'), card('On Leave Today', onLeave, 'Approved leave', 'success'), card('Open HR Cases', services.filter((item) => item.category === 'HR' && !['Resolved', 'Closed'].includes(item.status)).length, 'HR service requests', 'danger')],
    admin: [card('Active Users', data.users.filter((item) => item.active !== false).length, 'Configured demo accounts'), card('Available Equipment', data.equipment.reduce((sum, item) => sum + Number(item.available || 0), 0), `${data.rooms.filter((item) => item.status === 'Available').length} rooms available`, 'success'), card('Open Requests', openServices, `${data.bookings.filter((item) => `${item.date}T${item.endTime}` >= `${today}T${new Date().toTimeString().slice(0, 5)}`).length} upcoming reservations`, 'info'), card('Pending Approvals', approvals, 'Across approval modules', 'warning')],
  };
  // Assemble the view model consumed by the render below.
  const dashboard = {
    greeting: `Welcome, ${currentUser?.name ?? 'there'}`,
    subtitle: employee ? 'Here is your work overview for today.' : 'Live overview of your office workspace.',
    kpis: kpisByRole[currentUser?.role] ?? kpisByRole.employee,
    recentActivity: getOfficeEvents(data, currentUser).slice(0, 10).map((event) => ({ ...event, action: `${event.type} · ${event.status}`, detail: event.title, time: event.time ? new Date(event.time.length === 10 ? `${event.time}T12:00:00` : event.time).toLocaleString() : 'Existing record' })),
  };

  if (isLoading) {
    return (
      <div className="d-flex align-items-center justify-content-center py-5">
        <div className="text-center text-secondary">
          <Spinner animation="border" role="status" />
          <div className="mt-2">Loading dashboard...</div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="mb-4">
        <div className="d-flex flex-wrap align-items-end justify-content-between gap-3">
          <div>
            <h1 className="h3 mb-1">{dashboard.greeting}</h1>
            <p className="text-secondary mb-0">{dashboard.subtitle}</p>
          </div>
          <div className="text-secondary small">Signed in as <strong>{currentUser?.name}</strong></div>
        </div>
      </div>

      <Row className="g-3 mb-4">
        {dashboard.kpis.map((kpi) => (
          <Col key={kpi.title} sm={6} xl={3}>
            <KpiCard kpi={kpi} />
          </Col>
        ))}
      </Row>

      <Card className="border-0 shadow-sm">
        <Card.Header className="d-flex align-items-center justify-content-between bg-white border-0 p-4 pb-2">
          <div>
            <h2 className="h5 mb-1">Recent Activity</h2>
            <p className="text-secondary small mb-0">Latest updates across your workspace</p>
          </div>
          <Activity className="text-secondary" size={20} />
        </Card.Header>
        <Card.Body className="p-0">
          {dashboard.recentActivity.length ? (
            <div className="table-responsive">
              <Table className="mb-0 align-middle" hover>
                <thead className="table-light">
                  <tr>
                    <th className="ps-4">Activity</th>
                    <th>User</th>
                    <th>Type</th>
                    <th className="pe-4 text-end">When</th>
                  </tr>
                </thead>
                <tbody>
                  {dashboard.recentActivity.map((activity) => (
                    <tr key={activity.id}>
                      <td className="ps-4">
                        <div className="fw-semibold">{activity.action}</div>
                        <div className="text-secondary small">{activity.detail}</div>
                      </td>
                      <td>{activity.user}</td>
                      <td><Badge bg="light" className="text-dark fw-normal">{activity.type}</Badge></td>
                      <td className="pe-4 text-secondary text-end small">{activity.time}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          ) : (
            <Alert className="m-4" variant="light">No recent activity to display.</Alert>
          )}
        </Card.Body>
      </Card>
    </>
  );
}
