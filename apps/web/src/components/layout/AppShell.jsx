import { NavLink, Navigate, Outlet, useNavigate } from 'react-router';
import { useLogout, useMe } from '../../hooks/useAuth.js';
import { ErrorMessage } from '../state/ErrorMessage.jsx';

const NAVIGATION = {
  inspector: [
    ['/reports', 'My reports'],
    ['/reports/new', 'New report'],
    ['/imports', 'Imports'],
    ['/imports/new', 'Upload CSV'],
  ],
  reviewer: [['/queue', 'Review queue']],
  admin: [
    ['/queue', 'Reports'],
    ['/users', 'Users'],
    ['/audit', 'Audit log'],
    ['/imports', 'Imports'],
  ],
};

/**
 * The frame around every signed-in page: navigation for the user's role, who's signed in, and
 * Sign out. Without a session it sends the user to sign in.
 */
export function AppShell() {
  const me = useMe();
  const logout = useLogout();
  const navigate = useNavigate();

  if (me.isPending) return <p>Loading…</p>;
  if (me.isError) {
    if (me.error.status === 401) return <Navigate to="/login" replace />;
    return <ErrorMessage error={me.error} onRetry={() => me.refetch()} />;
  }

  const { user, tenant } = me.data;
  return (
    <>
      <header>
        <strong className="brand">InspectHub</strong>
        <nav>
          {NAVIGATION[user.role].map(([to, label]) => (
            <NavLink key={to} to={to} end>
              {label}
            </NavLink>
          ))}
        </nav>
        <p>
          {user.displayName} ({user.role}), {tenant.name}{' '}
          <button
            type="button"
            disabled={logout.isPending}
            onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/login') })}
          >
            Sign out
          </button>
        </p>
      </header>
      <main>
        <Outlet />
      </main>
    </>
  );
}
