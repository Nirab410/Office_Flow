/**
 * DashboardLayout.jsx — Chrome shared by every authenticated page.
 *
 * Composes the sidebar, top navbar and content container, and renders the
 * organisation-wide announcement banner from settings above the page body.
 */
import { useState } from 'react';
import { Alert, Container } from 'react-bootstrap';

import Sidebar from '../components/Sidebar.jsx';
import TopNavbar from '../components/TopNavbar.jsx';
import { defaultSettings } from '../services/useOfficeData.js';
import { useDemoState } from '../services/useDemoState.js';

/**
 * @param {{ children: JSX.Element }} props
 * @param {JSX.Element} props.children - The active page's content.
 * @returns {JSX.Element} Sidebar + navbar shell wrapping the page.
 */
export default function DashboardLayout({ children }) {
  // Controls the mobile offcanvas drawer (the desktop rail is always visible at lg+).
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);
  const [settings] = useDemoState('settings', defaultSettings);

  return (
    <div className="d-flex min-vh-100 bg-light">
      <Sidebar onHide={() => setShowMobileSidebar(false)} showMobile={showMobileSidebar} />
      <div className="d-flex min-vh-100 min-w-0 flex-grow-1 flex-column">
        <TopNavbar onMenuClick={() => setShowMobileSidebar(true)} />
        <main className="flex-grow-1 py-4">
          {/* Announcement banner (when configured) precedes the page content. */}
          <Container fluid>{settings.announcement && <Alert variant="info" className="mb-4">{settings.announcement}</Alert>}{children}</Container>
        </main>
      </div>
    </div>
  );
}
