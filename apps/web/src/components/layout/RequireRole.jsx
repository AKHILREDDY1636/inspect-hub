import { Navigate } from 'react-router';
import { useMe } from '../../hooks/useAuth.js';

/**
 * Shows its children only to the listed roles. This only hides: the server decides what each
 * role may do, and refuses anything else (EC-TEN-8).
 */
export function RequireRole({ roles, children }) {
  const me = useMe();
  if (!roles.includes(me.data.user.role)) return <Navigate to="/" replace />;
  return children;
}
