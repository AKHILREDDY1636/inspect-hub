import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { allItems } from '../../api/cursorPages.js';
import { LoadMoreButton } from '../../components/common/LoadMoreButton.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { Time } from '../../components/common/Time.jsx';
import { PageHeader } from '../../components/layout/PageHeader.jsx';
import { QueryState } from '../../components/state/QueryState.jsx';
import { StaleIndicator } from '../../components/state/StaleIndicator.jsx';
import { importFinished, useImport, useImportRows } from '../../hooks/useImports.js';

const OUTCOMES = ['failed', 'skipped', 'created'];

// A row's errors on one line, "field: message; …", for the cell and its tooltip.
const problemText = (row) =>
  (row.errors ?? [])
    .map((error) => (error.field ? `${error.field}: ${error.message}` : error.message))
    .join('; ') || undefined;

/**
 * One import: progress while it runs, polled from the server so a reload keeps it (EC-BLK-16,
 * EC-UI-6), then the summary and its rows by outcome, failed first (FR-BLK-4, FR-BLK-5).
 */
export function ImportDetailPage() {
  const { id } = useParams();
  const { state } = useLocation();
  const job = useImport(id);
  const item = job.data;

  return (
    <QueryState query={job}>
      {item && (
        <>
          <PageHeader
            back="/imports"
            title={`Import: ${item.fileName}`}
            status={importFinished(item.status) && <StaleIndicator query={job} />}
            meta={
              <>
                <StatusBadge status={item.status} />
                <span>
                  {item.template.name}, template v{item.templateVersion}
                </span>
                <span>Uploaded by {item.uploadedBy.displayName}</span>
                <span>
                  <Time value={item.createdAt} />
                </span>
              </>
            }
          />
          {state?.existingImport && (
            <p className="banner info">
              This file was uploaded before, so nothing new was created. This is the earlier import.
            </p>
          )}
          <div className="card progress-card">
            <div className="progress-row">
              <progress value={item.processedRows} max={item.totalRows} />
              <span className="num">
                {item.processedRows} of {item.totalRows} rows processed
              </span>
            </div>
            <dl className="stats">
              <div>
                <dt>Created</dt>
                <dd className="num">{item.createdCount}</dd>
              </div>
              <div>
                <dt>Failed</dt>
                <dd className="num">{item.failedCount}</dd>
              </div>
              <div>
                <dt>Skipped</dt>
                <dd className="num">{item.skippedCount}</dd>
              </div>
              <div>
                <dt>Finished</dt>
                <dd>
                  <Time value={item.finishedAt} />
                </dd>
              </div>
            </dl>
          </div>
          {item.error && <p className="error">The import stopped: {item.error}</p>}
          {importFinished(item.status) && <ImportRows id={id} />}
        </>
      )}
    </QueryState>
  );
}

function ImportRows({ id }) {
  const [outcome, setOutcome] = useState('failed');
  const rows = useImportRows(id, outcome);
  const items = allItems(rows);
  return (
    <section>
      <h2>Rows</h2>
      <p>
        {OUTCOMES.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={value === outcome}
            onClick={() => setOutcome(value)}
          >
            {value}
          </button>
        ))}
      </p>
      <QueryState query={rows} isEmpty={items.length === 0} empty={`No ${outcome} rows.`}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Row</th>
                <th>Reference</th>
                <th>{outcome === 'created' ? 'Report' : 'Problems'}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.rowNumber}>
                  <td>{row.rowNumber}</td>
                  <td>{row.reference ?? '—'}</td>
                  <td title={problemText(row)}>
                    {row.reportId ? (
                      <Link to={`/reports/${row.reportId}`}>Open</Link>
                    ) : (
                      problemText(row)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <LoadMoreButton query={rows} />
      </QueryState>
    </section>
  );
}
