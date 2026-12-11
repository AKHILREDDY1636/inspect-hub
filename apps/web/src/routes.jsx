import { Navigate, createBrowserRouter } from 'react-router';
import { AppShell } from './components/layout/AppShell.jsx';
import { useMe } from './hooks/useAuth.js';
import { LoginPage } from './pages/LoginPage.jsx';
import { NotFoundPage } from './pages/NotFoundPage.jsx';
import { ReportPage } from './pages/ReportPage.jsx';

// Each role's start page.
const HOME = { inspector: '/reports', reviewer: '/queue', admin: '/queue' };

function Home() {
  const me = useMe();
  return <Navigate to={HOME[me.data.user.role]} replace />;
}

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    element: <AppShell />,
    children: [
      { index: true, element: <Home /> },
      { path: 'reports/:id', element: <ReportPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
