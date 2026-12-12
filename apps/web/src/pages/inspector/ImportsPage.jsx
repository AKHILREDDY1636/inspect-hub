import { Link } from 'react-router';
import { allItems } from '../../api/cursorPages.js';
import { LoadMoreButton } from '../../components/common/LoadMoreButton.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { formatTime } from '../../components/common/format.js';
import { QueryState } from '../../components/state/QueryState.jsx';
import { StaleIndicator } from '../../components/state/StaleIndicator.jsx';
import { useImports } from '../../hooks/useImports.js';

/** Imports, newest first: the inspector's own, or every import in the tenant for an admin. */
export function ImportsPage() {
  const imports = useImports();
  const items = allItems(imports);
  return (
    <>
      <h1>
        Imports <StaleIndicator query={imports} />
      </h1>
      <QueryState query={imports} isEmpty={items.length === 0} empty="No imports yet.">
        <table>
          <thead>
            <tr>
              <th>File</th>
              <th>Template</th>
              <th>Uploaded by</th>
              <th>Status</th>
              <th>Rows</th>
              <th>Created</th>
              <th>Failed</th>
              <th>Skipped</th>
              <th>Uploaded</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td>
                  <Link to={`/imports/${item.id}`}>{item.fileName}</Link>
                </td>
                <td>{item.template.name}</td>
                <td>{item.uploadedBy.displayName}</td>
                <td>
                  <StatusBadge status={item.status} />
                </td>
                <td>
                  {item.processedRows} / {item.totalRows}
                </td>
                <td>{item.createdCount}</td>
                <td>{item.failedCount}</td>
                <td>{item.skippedCount}</td>
                <td>{formatTime(item.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <LoadMoreButton query={imports} />
      </QueryState>
    </>
  );
}
