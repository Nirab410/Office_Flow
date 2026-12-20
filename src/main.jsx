/**
 * main.jsx — Application root: providers, routing and global styles.
 *
 * Mounts the error boundary, auth provider and router, maps every URL to its
 * page (eagerly for the hot core pages, lazily for the rest) and hosts the
 * toast container that feature pages use for feedback.
 */
import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ToastContainer } from 'react-toastify';

import ErrorBoundary from './components/ErrorBoundary.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import DashboardLayout from './layouts/DashboardLayout.jsx';
import DashboardHome from './pages/DashboardHome.jsx';
import DocumentApproval from './pages/DocumentApproval.jsx';
import EquipmentManagement from './pages/EquipmentManagement.jsx';
import LeaveManagement from './pages/LeaveManagement.jsx';
import Login from './pages/Login.jsx';
import Signup from './pages/Signup.jsx';
import MeetingRooms from './pages/MeetingRooms.jsx';
import ServiceRequests from './pages/ServiceRequests.jsx';
import TaskManagement from './pages/TaskManagement.jsx';
import ProtectedRoute from './routes/ProtectedRoute.jsx';

// Global styles: Bootstrap first, then toastify, then app overrides last.
import 'bootstrap/dist/css/bootstrap.min.css';
import 'react-toastify/dist/ReactToastify.css';
import './styles.css';

// Code-split the secondary pages so the initial bundle stays small.
const UserManagement = lazy(() => import('./pages/UserManagement.jsx'));
const SystemSettings = lazy(() => import('./pages/SystemSettings.jsx'));
const EmployeeDirectory = lazy(() => import('./pages/EmployeeDirectory.jsx'));
const UserProfile = lazy(() => import('./pages/UserProfile.jsx'));
const ExpenseManagement = lazy(() => import('./pages/ExpenseManagement.jsx'));
const ShiftScheduling = lazy(() => import('./pages/ShiftScheduling.jsx'));
const Analytics = lazy(() => import('./pages/Analytics.jsx'));
const NotFound = lazy(() => import('./pages/NotFound.jsx'));

/**
 * Compose the shared dashboard chrome with the auth/role guard for a page.
 *
 * @param {{ children: JSX.Element, allowedRoles?: string[] }} props
 * @param {JSX.Element} props.children - The page component to render.
 * @param {string[]} [props.allowedRoles] - Roles allowed to view the page.
 * @returns {JSX.Element} The guarded, chrome-wrapped page.
 */
function ProtectedPage({ children, allowedRoles }) {
  return (
    <ProtectedRoute allowedRoles={allowedRoles}>
      <DashboardLayout>{children}</DashboardLayout>
    </ProtectedRoute>
  );
}

/**
 * Root component: error boundary → auth provider → router → routed pages.
 * @returns {JSX.Element} The application tree.
 */
function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <BrowserRouter>
          {/* Lazy pages suspend here until their chunk loads. */}
          <Suspense fallback={<div role="status" className="p-5 text-center">Loading OfficeFlow...</div>}>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Signup />} />
            {/* Root redirects to the dashboard. */}
            <Route path="/" element={<Navigate replace to="/dashboard" />} />
            {/* Pages available to any signed-in role. */}
            <Route path="/dashboard" element={<ProtectedPage><DashboardHome /></ProtectedPage>} />
            <Route path="/tasks" element={<ProtectedPage><TaskManagement /></ProtectedPage>} />
            <Route path="/leaves" element={<ProtectedPage><LeaveManagement /></ProtectedPage>} />
            <Route path="/rooms" element={<ProtectedPage><MeetingRooms /></ProtectedPage>} />
            <Route path="/equipment" element={<ProtectedPage><EquipmentManagement /></ProtectedPage>} />
            <Route path="/requests" element={<ProtectedPage><ServiceRequests /></ProtectedPage>} />
            <Route path="/documents" element={<ProtectedPage><DocumentApproval /></ProtectedPage>} />
            {/* Role-restricted pages (guarded by ProtectedRoute). */}
            <Route path="/users" element={<ProtectedPage allowedRoles={['admin']}><UserManagement /></ProtectedPage>} />
            <Route path="/settings" element={<ProtectedPage allowedRoles={['admin']}><SystemSettings /></ProtectedPage>} />
            <Route path="/employees" element={<ProtectedPage allowedRoles={['hr', 'admin']}><EmployeeDirectory /></ProtectedPage>} />
            <Route path="/analytics" element={<ProtectedPage allowedRoles={['manager', 'hr', 'admin']}><Analytics /></ProtectedPage>} />
            <Route path="/profile" element={<ProtectedPage><UserProfile /></ProtectedPage>} />
            <Route path="/expenses" element={<ProtectedPage><ExpenseManagement /></ProtectedPage>} />
            <Route path="/shifts" element={<ProtectedPage><ShiftScheduling /></ProtectedPage>} />
            {/* Unknown route → dedicated 404 page. */}
            <Route path="*" element={<NotFound />} />
          </Routes>
          </Suspense>
          <ToastContainer newestOnTop position="top-right" />
        </BrowserRouter>
      </AuthProvider>
    </ErrorBoundary>
  );
}

export default App;
