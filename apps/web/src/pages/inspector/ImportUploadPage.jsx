import { useState } from 'react';
import { useNavigate } from 'react-router';
import { ErrorMessage } from '../../components/state/ErrorMessage.jsx';
import { QueryState } from '../../components/state/QueryState.jsx';
import { useUpload } from '../../hooks/useImports.js';
import { useTemplates } from '../../hooks/useTemplates.js';
import { PageHeader } from '../../components/layout/PageHeader.jsx';

// What's wrong with a refused file, from the error's details (docs/RULES.md §7).
function fileProblems(error) {
  const details = error?.details;
  if (!details) return [];
  if (details.problems) return details.problems.map((p) => `${p.column}: ${p.code}`);
  if (details.limit) return [`The file has ${details.found} rows; the limit is ${details.limit}.`];
  return [];
}

/**
 * Upload a CSV of reports for one template. The file is checked in the request; its rows are
 * processed in the background, so the page moves straight to the import's progress.
 */
export function ImportUploadPage() {
  const templates = useTemplates();
  const upload = useUpload();
  const navigate = useNavigate();
  const [templateId, setTemplateId] = useState('');
  const [file, setFile] = useState(null);
  const items = templates.data?.items ?? [];

  function submit(event) {
    event.preventDefault();
    upload.mutate(
      { templateId, file },
      {
        onSuccess: (result) =>
          navigate(`/imports/${result.importId}`, {
            replace: true,
            state: { existingImport: Boolean(result.existingImport) },
          }),
      },
    );
  }

  return (
    <>
      <PageHeader
        back="/imports"
        title="Upload CSV"
        description={
          <>
            One row per report, with a header row of field keys and a <code>reference</code> column.
            At most 10,000 rows and 20 MiB. Each valid row is created and submitted.
          </>
        }
      />
      <QueryState query={templates} isEmpty={items.length === 0} empty="There are no templates.">
        <form onSubmit={submit}>
          <label>
            Template
            <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} required>
              <option value="">Choose…</option>
              {items.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            File
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => setFile(e.target.files[0] ?? null)}
              required
            />
          </label>
          <button
            type="submit"
            className="primary"
            disabled={upload.isPending || !templateId || !file}
          >
            {upload.isPending ? 'Uploading…' : 'Upload'}
          </button>
        </form>
      </QueryState>
      <ErrorMessage error={upload.error} />
      <ul className="error">
        {fileProblems(upload.error).map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
    </>
  );
}
