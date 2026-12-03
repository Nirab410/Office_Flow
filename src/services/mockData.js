/**
 * mockData.js — Seed records, demo authentication and date helpers.
 *
 * Holds the initial demo collections persisted by useDemoState() plus the date
 * utilities reused across feature pages. Everything here is deliberately
 * simulated: there is no real backend behind any of it.
 */

/**
 * Seed demo accounts. All share the demo password (see getDemoUser); no
 * password field is stored on the records themselves.
 * @type {Array<{ id: string, name: string, email: string, role: string, department?: string }>}
 */
export const demoUsers = [
  {
    id: 'employee-1',
    name: 'Ayesha Rahman',
    email: 'employee@officeflow.test',
    role: 'employee',
  },
  {
    id: 'manager-1',
    name: 'Tanvir Hasan',
    email: 'manager@officeflow.test',
    role: 'manager',
  },
  {
    id: 'hr-1',
    name: 'Nusrat Jahan',
    email: 'hr@officeflow.test',
    role: 'hr',
  },
  { id: 'admin-1', name: 'Samiul Karim', email: 'admin@officeflow.test', role: 'admin', department: 'Administration' },
  { id: 'employee-2', name: 'Rafi Ahmed', email: 'rafi@officeflow.test', role: 'employee', department: 'Finance' },
  { id: 'employee-3', name: 'Maliha Chowdhury', email: 'maliha@officeflow.test', role: 'employee', department: 'Marketing' },
];

export const initialTasks = [
  { id: 'task-1', title: 'Prepare monthly report', description: 'Compile the operations metrics for the monthly review.', assigneeId: 'employee-1', assigneeName: 'Ayesha Rahman', priority: 'High', status: 'In Progress', dueDate: '2026-12-18', createdBy: 'Tanvir Hasan' },
  { id: 'task-2', title: 'Office inventory review', description: 'Review the current office supplies and update the inventory sheet.', assigneeId: 'employee-1', assigneeName: 'Ayesha Rahman', priority: 'Medium', status: 'To Do', dueDate: '2026-12-22', createdBy: 'Tanvir Hasan' },
  { id: 'task-3', title: 'Quarterly stock check', description: 'Complete the quarterly equipment and stock verification.', assigneeId: 'employee-2', assigneeName: 'Rafi Ahmed', priority: 'Medium', status: 'Completed', dueDate: '2026-12-10', createdBy: 'Tanvir Hasan' },
  { id: 'task-4', title: 'Update onboarding checklist', description: 'Refresh the onboarding checklist for the next intake.', assigneeId: 'employee-3', assigneeName: 'Maliha Chowdhury', priority: 'Low', status: 'To Do', dueDate: '2026-12-28', createdBy: 'Nusrat Jahan' },
];

export const initialLeaves = [
  { id: 'leave-1', employeeId: 'employee-1', employeeName: 'Ayesha Rahman', type: 'Annual Leave', startDate: '2026-12-18', endDate: '2026-12-20', days: 3, reason: 'Family trip', status: 'Pending' },
  { id: 'leave-2', employeeId: 'employee-2', employeeName: 'Rafi Ahmed', type: 'Sick Leave', startDate: '2026-12-12', endDate: '2026-12-12', days: 1, reason: 'Medical appointment', status: 'Approved' },
  { id: 'leave-3', employeeId: 'employee-3', employeeName: 'Maliha Chowdhury', type: 'Casual Leave', startDate: '2026-12-23', endDate: '2026-12-24', days: 2, reason: 'Personal work', status: 'Rejected' },
];

export const initialRooms = [
  { id: 'room-1', name: 'Summit Room', location: 'Floor 5', capacity: 12, amenities: 'Video conferencing, Whiteboard', status: 'Available' },
  { id: 'room-2', name: 'Focus Room A', location: 'Floor 4', capacity: 6, amenities: 'Display, Whiteboard', status: 'Available' },
  { id: 'room-3', name: 'Board Room', location: 'Floor 3', capacity: 20, amenities: 'Video conferencing, Display', status: 'Maintenance' },
  { id: 'room-4', name: 'Focus Room B', location: 'Floor 4', capacity: 4, amenities: 'Display', status: 'Available' },
];

export const initialBookings = [
  { id: 'booking-1', roomId: 'room-1', roomName: 'Summit Room', bookedById: 'employee-2', bookedBy: 'Rafi Ahmed', date: '2026-12-15', startTime: '10:00', endTime: '11:00', purpose: 'Budget review' },
  { id: 'booking-2', roomId: 'room-2', roomName: 'Focus Room A', bookedById: 'employee-1', bookedBy: 'Ayesha Rahman', date: '2026-12-16', startTime: '14:00', endTime: '15:30', purpose: 'Project planning' },
];

export const initialEquipment = [
  { id: 'equipment-1', name: 'MacBook Pro 14-inch', category: 'Laptop', total: 8, available: 3, condition: 'Good' },
  { id: 'equipment-2', name: 'Epson Projector', category: 'Presentation', total: 4, available: 2, condition: 'Good' },
  { id: 'equipment-3', name: 'Wireless Headset', category: 'Audio', total: 15, available: 9, condition: 'Excellent' },
  { id: 'equipment-4', name: 'Logitech Webcam', category: 'Video', total: 10, available: 6, condition: 'Good' },
];

export const initialEquipmentRequests = [
  { id: 'equipment-request-1', equipmentId: 'equipment-1', equipmentName: 'MacBook Pro 14-inch', requestedById: 'employee-1', requestedBy: 'Ayesha Rahman', quantity: 1, startDate: '2026-12-17', endDate: '2026-12-20', purpose: 'Client presentation', status: 'Pending' },
  { id: 'equipment-request-2', equipmentId: 'equipment-3', equipmentName: 'Wireless Headset', requestedById: 'employee-2', requestedBy: 'Rafi Ahmed', quantity: 2, startDate: '2026-12-14', endDate: '2026-12-18', purpose: 'Call support rotation', status: 'Approved' },
];

export const initialServiceRequests = [
  { id: 'request-1', subject: 'Air conditioning issue', category: 'Facilities', description: 'The AC in the operations area is not cooling properly.', requestedBy: 'Ayesha Rahman', requestedById: 'employee-1', createdAt: '2026-12-12', priority: 'High', status: 'Open' },
  { id: 'request-2', subject: 'Access card replacement', category: 'Administration', description: 'Requesting a replacement access card.', requestedBy: 'Rafi Ahmed', requestedById: 'employee-2', createdAt: '2026-12-10', priority: 'Medium', status: 'In Progress' },
  { id: 'request-3', subject: 'Install design software', category: 'IT Support', description: 'Please install the approved design package on my workstation.', requestedBy: 'Maliha Chowdhury', requestedById: 'employee-3', createdAt: '2026-12-08', priority: 'Low', status: 'Resolved' },
];

export const initialDocuments = [
  { id: 'document-1', title: 'Q4 Office Budget', category: 'Finance', description: 'Budget plan for Q4 office operations.', submittedBy: 'Ayesha Rahman', submittedById: 'employee-1', submittedAt: '2026-12-12', status: 'Pending', reviewer: 'Tanvir Hasan' },
  { id: 'document-2', title: 'New Joiner Policy Update', category: 'HR Policy', description: 'Updated policy for the 2027 onboarding cycle.', submittedBy: 'Nusrat Jahan', submittedById: 'hr-1', submittedAt: '2026-12-09', status: 'Approved', reviewer: 'Samiul Karim' },
  { id: 'document-3', title: 'Vendor Agreement Renewal', category: 'Legal', description: 'Renewal agreement for office maintenance services.', submittedBy: 'Tanvir Hasan', submittedById: 'manager-1', submittedAt: '2026-12-07', status: 'Rejected', reviewer: 'Samiul Karim' },
];

/**
 * Simulated demo sign-in.
 *
 * Resolves against the managed roster in storage when present (and well
 * formed), otherwise the seed accounts, and returns a safe copy of the matching
 * active account. The password field is always stripped.
 *
 * @param {string} email - Account email (case-insensitive).
 * @param {string} password - Presented password; only the shared demo value is accepted.
 * @returns {{ id: string, name: string, email: string, role: string } | null}
 *   The signed-in identity, or `null` when credentials are invalid/inactive.
 */
export function getDemoUser(email, password) {
  let users = demoUsers;
  // Prefer the user-managed roster from storage when present and well formed;
  // fall back to the seed accounts when storage is empty or unreadable.
  try {
    const managed = JSON.parse(localStorage.getItem('officeflow:users'));
    if (Array.isArray(managed)) users = managed;
  } catch { /* Seed accounts remain available without browser storage. */ }
  // Deliberately simulated authentication: every active demo account shares the
  // same password value, and accounts flagged active === false are rejected.
  const user = password === 'demo123' ? users.find((candidate) => candidate.email.toLowerCase() === email.toLowerCase() && candidate.active !== false) : null;

  if (!user) return null;

  const { password: _password, ...safeUser } = user;
  return safeUser;
}

/**
 * Today's date as `YYYY-MM-DD` in the browser's local timezone.
 *
 * @returns {string} ISO calendar date string.
 */
export function getTodayISO() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * Count calendar days between two ISO dates, inclusive of both ends.
 *
 * @param {string} startDate - ISO date (YYYY-MM-DD).
 * @param {string} endDate - ISO date (YYYY-MM-DD).
 * @returns {number} Inclusive day count (identical start/end yields 1).
 */
export function calculateInclusiveDays(startDate, endDate) {
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  // +1 makes the range inclusive of the start day; 86400000 ms = one day.
  return Math.round((end - start) / 86400000) + 1;
}
