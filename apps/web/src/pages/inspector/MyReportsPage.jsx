import { STATUSES } from '@inspecthub/domain';
import { useState } from 'react';
import { Link } from 'react-router';
import { allItems } from '../../api/cursorPages.js';
import { LoadMoreButton } from '../../components/common/LoadMoreButton.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { formatStatus, reportName } from '../../components/common/format.js';
import { QueryState } from '../../components/state/QueryState.jsx';
import { StaleIndicator } from '../../components/state/StaleIndicator.jsx';
import { useMyReports } from '../../hooks/useReports.js';
import { PageHeader } from '../../components/layout/PageHeader.jsx';
import { Time } from '../../components/common/Time.jsx';

/** The inspector's own reports, newest created first, filtered by status. */
export function MyReportsPage() {
  const [status, setStatus] = useState('');
  const reports = useMyReports({ status });
  const items = allItems(reports);

  return (
    <>
      <PageHeader
        title="My reports"
        status={<StaleIndicator query={reports} />}
        description="Your reports, newest first, drafts included."
        actions={
          <>
            <Link className="button" to="/imports/new">
              Upload CSV
            </Link>
            <Link className="button primary" to="/reports/new">
              New report
            </Link>
          </>
        }
      />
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
        <div className="table-wrap">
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
                  <td title={report.template.name}>{report.template.name}</td>
                  <td>
                    <StatusBadge status={report.status} />
                  </td>
                  <td className="num">
                    <Time value={report.createdAt} />
                  </td>
                  <td className="num">
                    <Time value={report.submittedAt} />
                  </td>
                  <td title={report.assignee?.displayName}>
                    {report.assignee?.displayName ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <LoadMoreButton query={reports} />
      </QueryState>
    </>
  );
}
