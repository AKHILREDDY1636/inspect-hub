import { useLocation, useNavigate } from 'react-router';

/**
 * Back to the previous page in the app, like the browser's back button. When the page was opened
 * directly (a pasted link, a new tab, a reload), there's no in-app page to go back to, so it goes
 * to `fallback` instead.
 */
export function BackButton({ fallback, label = 'Back' }) {
  const navigate = useNavigate();
  const location = useLocation();
  const hasHistory = location.key !== 'default';
  return (
    <button
      type="button"
      className="back-button"
      onClick={() => (hasHistory ? navigate(-1) : navigate(fallback))}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M10 3.5 5.5 8l4.5 4.5" />
      </svg>
      {label}
    </button>
  );
}
