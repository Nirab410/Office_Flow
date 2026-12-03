# Frontend demo / REST integration boundary

The UI is an **offline presentation prototype**, not production authentication or server authorization. All demo accounts use `demo123`; changing the demo role changes presentation permissions without changing the person's identity. Never put real credentials, confidential documents, or sensitive employee data in this demo.

## State contract

`useDemoState(key, initialValue)` supports collections and settings objects. It restores `officeflow:<key>` from localStorage, synchronously persists functional updates, and notifies other mounted consumers and other browser tabs. Invalid JSON or incompatible collection/object shapes fall back to seed values. Blocked/full storage falls back to mounted in-memory state; browser storage capacity is limited, especially for base64 uploads. Attachment collections opt into `{ requirePersistence: true }`, so document/receipt submission and review report a storage failure instead of pretending data was saved.

Primary collections: `users`, `tasks`, `leaves`, `rooms`, `bookings`, `equipment`, `equipment-requests`, `service-requests`, `documents`, `expenses`, `shifts`, `shiftSwaps`. Settings use `settings`. User-scoped notification receipts use `notification-read:<userId>`; a bounded `activity` collection records demo mutations. Existing collection names are retained for compatibility.

`mockData.js` contains seed records and date helpers. `useOfficeData.js` gathers live workspace data for dashboard and notification selectors. Uploads are demo file data, not real server uploads. Password changes are explicitly simulated; new passwords must never be persisted.

Shared presentation helpers are reused across pages: `badgeVariants.js` (status/priority → Bootstrap badge tone), `userFilters.js` (active-user selection) and `useSimulatedLoading.js` (the brief demo spinner delay).

## Enable REST later

1. Configure `VITE_API_BASE_URL` in the deployment environment (only public configuration belongs in Vite environment variables).
2. Add domain repository hooks/services using `apiClient.get/post/patch/delete`. Keep page components independent of transport details. The client supports JSON errors, empty HTTP 204 responses, custom headers, and fetch options such as AbortSignal.
3. Replace demo collection mutations with server repository operations, refreshing queries after successful mutations. Keep durable event notifications and balances server-authoritative.
4. Replace demo session/role switching with real authentication. Enforce allowed roles, ownership, self-approval prevention, inventory availability, leave balances, and scheduling conflicts **on the server**, not merely in React.
5. Replace base64 receipt/document data with multipart uploads and authenticated download URLs. Validate content type/size on the server. Move employee information to appropriately protected storage.

No REST call is made automatically. An unconfigured API client fails clearly instead of accidentally posting to the frontend origin. No backend or database is included.
