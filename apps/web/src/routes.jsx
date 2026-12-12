import { Navigate, createBrowserRouter } from 'react-router';
import { AppShell } from './components/layout/AppShell.jsx';
import { RequireRole } from './components/layout/RequireRole.jsx';
import { useMe } from './hooks/useAuth.js';
import { LoginPage } from './pages/LoginPage.jsx';
import { NotFoundPage } from './pages/NotFoundPage.jsx';
import { ReportPage } from './pages/ReportPage.jsx';
import { AuditLogPage } from './pages/admin/AuditLogPage.jsx';
import { UsersPage } from './pages/admin/UsersPage.jsx';
import { ImportDetailPage } from './pages/inspector/ImportDetailPage.jsx';
import { ImportUploadPage } from './pages/inspector/ImportUploadPage.jsx';
import { ImportsPage } from './pages/inspector/ImportsPage.jsx';
import { MyReportsPage } from './pages/inspector/MyReportsPage.jsx';
import { NewReportPage } from './pages/inspector/NewReportPage.jsx';
import { ReviewQueuePage } from './pages/reviewer/ReviewQueuePage.jsx';

// Each role's start page.
const HOME = { inspector: '/reports', reviewer: '/queue', admin: '/queue' };

function Home() {
  const me = useMe();
  return <Navigate to={HOME[me.data.user.role]} replace />;
}

// A page only some roles use; the server still refuses anyone else.
const only = (roles, element) => <RequireRole roles={roles}>{element}</RequireRole>;

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    element: <AppShell />,
    children: [
      { index: true, element: <Home /> },
      { path: 'reports', element: only(['inspector'], <MyReportsPage />) },
      { path: 'reports/new', element: only(['inspector'], <NewReportPage />) },
      { path: 'reports/:id', element: <ReportPage /> },
      { path: 'queue', element: only(['reviewer', 'admin'], <ReviewQueuePage />) },
      { path: 'users', element: only(['admin'], <UsersPage />) },
      { path: 'audit', element: only(['admin'], <AuditLogPage />) },
      { path: 'imports', element: only(['inspector', 'admin'], <ImportsPage />) },
      { path: 'imports/new', element: only(['inspector'], <ImportUploadPage />) },
      { path: 'imports/:id', element: only(['inspector', 'admin'], <ImportDetailPage />) },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
