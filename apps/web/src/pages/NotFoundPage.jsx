import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <p>
      This page doesn’t exist. <Link to="/">Go to the start page</Link>
    </p>
  );
}
