import { availableActions } from '@inspecthub/domain';
import { Link } from 'react-router';
import { allItems } from '../../api/cursorPages.js';
import { AssignControl } from '../../components/common/AssignControl.jsx';
import { LoadMoreButton } from '../../components/common/LoadMoreButton.jsx';
import { EMPTY_FILTERS, ReportFilters } from '../../components/common/ReportFilters.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { formatTime, reportName } from '../../components/common/format.js';
import { QueryState } from '../../components/state/QueryState.jsx';
import { StaleIndicator } from '../../components/state/StaleIndicator.jsx';
import { useMe } from '../../hooks/useAuth.js';
import { useReviewQueue } from '../../hooks/useReviewQueue.js';
import { filterErrors, useUrlFilters } from '../../hooks/useUrlFilters.js';

/**
 * The review queue for reviewers, and every report for admins (docs/API.md §7): filters kept in
 * the address, Load more, and assignment from the list. Each row's buttons come from availableActions, the rule the
 * server enforces.
 */
export function ReviewQueuePage() {
  const me = useMe();
  const { user } = me.data;
  const [filters, applied, apply] = useUrlFilters(EMPTY_FILTERS);
  const queue = useReviewQueue(applied);
  const items = allItems(queue);

  return (
    <>
      <h1>
        {user.role === 'admin' ? 'Reports' : 'Review queue'} <StaleIndicator query={queue} />
      </h1>
      <ReportFilters
        key={JSON.stringify(applied)}
        role={user.role}
        filters={filters}
        errors={filterErrors(queue.error)}
        onApply={apply}
      />
      <QueryState query={queue} isEmpty={items.length === 0} empty="No reports match.">
        <table>
          <thead>
            <tr>
              <th>Reference</th>
              <th>Template</th>
              <th>Status</th>
              <th>Inspector</th>
              <th>Reviewer</th>
              <th>Submitted</th>
              <th>Created</th>
              <th />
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
                <td>{report.inspector.displayName}</td>
                <td>{report.assignee?.displayName ?? '—'}</td>
                <td>{formatTime(report.submittedAt)}</td>
                <td>{formatTime(report.createdAt)}</td>
                <td>
                  <AssignControl
                    report={report}
                    role={user.role}
                    actions={availableActions(user, {
                      status: report.status,
                      inspectorId: report.inspector.id,
                      assigneeId: report.assignee?.id ?? null,
                    })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <LoadMoreButton query={queue} />
      </QueryState>
    </>
  );
}
