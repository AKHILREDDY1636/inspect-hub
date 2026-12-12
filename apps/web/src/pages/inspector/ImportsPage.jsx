import { Link } from 'react-router';
import { allItems } from '../../api/cursorPages.js';
import { LoadMoreButton } from '../../components/common/LoadMoreButton.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { QueryState } from '../../components/state/QueryState.jsx';
import { StaleIndicator } from '../../components/state/StaleIndicator.jsx';
import { useImports } from '../../hooks/useImports.js';
import { PageHeader } from '../../components/layout/PageHeader.jsx';
import { Time } from '../../components/common/Time.jsx';

/** Imports, newest first: the inspector's own, or every import in the tenant for an admin. */
export function ImportsPage() {
  const imports = useImports();
  const items = allItems(imports);
  return (
    <>
      <PageHeader
        title="Imports"
        status={<StaleIndicator query={imports} />}
        description="CSV uploads, newest first, with their progress and results."
      />
      <QueryState query={imports} isEmpty={items.length === 0} empty="No imports yet.">
        <div className="table-wrap">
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
                  <td title={item.fileName}>
                    <Link to={`/imports/${item.id}`}>{item.fileName}</Link>
                  </td>
                  <td title={item.template.name}>{item.template.name}</td>
                  <td title={item.uploadedBy.displayName}>{item.uploadedBy.displayName}</td>
                  <td>
                    <StatusBadge status={item.status} />
                  </td>
                  <td className="num">
                    {item.processedRows} / {item.totalRows}
                  </td>
                  <td className="num">{item.createdCount}</td>
                  <td className="num">{item.failedCount}</td>
                  <td className="num">{item.skippedCount}</td>
                  <td className="num">
                    <Time value={item.createdAt} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <LoadMoreButton query={imports} />
      </QueryState>
    </>
  );
}
