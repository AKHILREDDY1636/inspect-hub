import { useNavigate } from 'react-router';
import { ErrorMessage } from '../../components/state/ErrorMessage.jsx';
import { QueryState } from '../../components/state/QueryState.jsx';
import { useCreateReport } from '../../hooks/useReports.js';
import { useTemplates } from '../../hooks/useTemplates.js';
import { PageHeader } from '../../components/layout/PageHeader.jsx';

/** Choose a template; the new draft opens on its report page, on the template's latest version. */
export function NewReportPage() {
  const templates = useTemplates();
  const create = useCreateReport();
  const navigate = useNavigate();
  const items = templates.data?.items ?? [];

  function start(templateId) {
    create.mutate(templateId, {
      onSuccess: (report) => navigate(`/reports/${report.id}`, { replace: true }),
    });
  }

  return (
    <>
      <PageHeader
        back="/reports"
        title="New report"
        description="Choose a template. The draft uses its latest version."
      />
      <QueryState query={templates} isEmpty={items.length === 0} empty="There are no templates.">
        <div className="card-grid">
          {items.map((template) => (
            <button
              key={template.id}
              type="button"
              className="choice-card"
              disabled={create.isPending}
              onClick={() => start(template.id)}
            >
              <span className="choice-title">{template.name}</span>
              <span className="muted">Version {template.latestVersion}</span>
            </button>
          ))}
        </div>
      </QueryState>
      <ErrorMessage error={create.error} />
    </>
  );
}
