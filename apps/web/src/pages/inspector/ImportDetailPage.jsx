import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { allItems } from '../../api/cursorPages.js';
import { LoadMoreButton } from '../../components/common/LoadMoreButton.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { formatTime } from '../../components/common/format.js';
import { QueryState } from '../../components/state/QueryState.jsx';
import { StaleIndicator } from '../../components/state/StaleIndicator.jsx';
import { importFinished, useImport, useImportRows } from '../../hooks/useImports.js';

const OUTCOMES = ['failed', 'skipped', 'created'];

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
          <h1>
            Import: {item.fileName}
            {importFinished(item.status) && <StaleIndicator query={job} />}
          </h1>
          {state?.existingImport && (
            <p className="banner info">
              This file was uploaded before, so nothing new was created. This is the earlier import.
            </p>
          )}
          <p>
            <StatusBadge status={item.status} /> · {item.template.name}, template version{' '}
            {item.templateVersion} · uploaded by {item.uploadedBy.displayName},{' '}
            {formatTime(item.createdAt)}
          </p>
          <progress value={item.processedRows} max={item.totalRows} /> {item.processedRows} of{' '}
          {item.totalRows} rows processed
          <p>
            Created {item.createdCount} · failed {item.failedCount} · skipped {item.skippedCount}
            {item.finishedAt && ` · finished ${formatTime(item.finishedAt)}`}
          </p>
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
                <td>
                  {row.reportId && <Link to={`/reports/${row.reportId}`}>Open</Link>}
                  {row.errors?.map((error, index) => (
                    <div key={index}>
                      {error.field && <strong>{error.field}: </strong>}
                      {error.message}
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <LoadMoreButton query={rows} />
      </QueryState>
    </section>
  );
}
