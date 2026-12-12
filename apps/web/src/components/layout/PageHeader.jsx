import { BackButton } from './BackButton.jsx';

/**
 * A page's title row: the title with an optional status beside it (such as StaleIndicator), small
 * meta items under it (status, version, people, times), a one-line description, and the page's
 * main actions on the right. `back` adds a Back button above the title, going to the previous page,
 * or to `back` (a path) when the page was opened directly.
 */
export function PageHeader({ title, status, meta, description, actions, back }) {
  return (
    <>
      {back && (
        <div className="page-back">
          <BackButton fallback={back} />
        </div>
      )}
      <div className="page-header">
        <div className="page-heading">
          <h1>
            {title} {status}
          </h1>
          {meta && <div className="page-meta">{meta}</div>}
          {description && <p className="page-description">{description}</p>}
        </div>
        {actions && <div className="page-actions">{actions}</div>}
      </div>
    </>
  );
}
