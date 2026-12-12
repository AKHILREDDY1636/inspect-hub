import { useNavigate } from 'react-router';
import { ErrorMessage } from '../../components/state/ErrorMessage.jsx';
import { QueryState } from '../../components/state/QueryState.jsx';
import { useCreateReport } from '../../hooks/useReports.js';
import { useTemplates } from '../../hooks/useTemplates.js';

/** Choose a template; the new draft opens on its report page, on the template's latest version. */
export function NewReportPage() {
  const templates = useTemplates();
  const create = useCreateReport();
  const navigate = useNavigate();
  const items = templates.data?.items ?? [];

  function start(templateId) {
    create.mutate(templateId, { onSuccess: (report) => navigate(`/reports/${report.id}`) });
  }

  return (
    <>
      <h1>New report</h1>
      <QueryState query={templates} isEmpty={items.length === 0} empty="There are no templates.">
        <p>Choose a template:</p>
        <ul>
          {items.map((template) => (
            <li key={template.id}>
              <button type="button" disabled={create.isPending} onClick={() => start(template.id)}>
                {template.name}
              </button>{' '}
              <span className="muted">version {template.latestVersion}</span>
            </li>
          ))}
        </ul>
      </QueryState>
      <ErrorMessage error={create.error} />
    </>
  );
}
