import { STATUSES } from '@inspecthub/domain';
import { useState } from 'react';
import { Link } from 'react-router';
import { allItems } from '../../api/cursorPages.js';
import { LoadMoreButton } from '../../components/common/LoadMoreButton.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { formatStatus, formatTime, reportName } from '../../components/common/format.js';
import { QueryState } from '../../components/state/QueryState.jsx';
import { StaleIndicator } from '../../components/state/StaleIndicator.jsx';
import { useMyReports } from '../../hooks/useReports.js';

/** The inspector's own reports, newest created first, filtered by status. */
export function MyReportsPage() {
  const [status, setStatus] = useState('');
  const reports = useMyReports({ status });
  const items = allItems(reports);

  return (
    <>
      <h1>
        My reports <StaleIndicator query={reports} />
      </h1>
      <p>
        <Link to="/reports/new">New report</Link> · <Link to="/imports/new">Upload CSV</Link>
      </p>
      <div className="filters">
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Any</option>
            {STATUSES.map((value) => (
              <option key={value} value={value}>
                {formatStatus(value)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <QueryState query={reports} isEmpty={items.length === 0} empty="No reports here yet.">
        <table>
          <thead>
            <tr>
              <th>Reference</th>
              <th>Template</th>
              <th>Status</th>
              <th>Created</th>
              <th>Submitted</th>
              <th>Reviewer</th>
            </tr>
          </thead>
          <tbody>
            {items.map((report) => (
              <tr key={report.id}>
                <td>
                  <Link to={`/reports/${report.id}`}>{reportName(report)}</Link>
                </td>
                <td>{report.template.name}</td>
                <td>
                  <StatusBadge status={report.status} />
                </td>
                <td>{formatTime(report.createdAt)}</td>
                <td>{formatTime(report.submittedAt)}</td>
                <td>{report.assignee?.displayName ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <LoadMoreButton query={reports} />
      </QueryState>
    </>
  );
}
