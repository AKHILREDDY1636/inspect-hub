import { diffAnswers, validateAnswers } from '@inspecthub/domain';
import { useState } from 'react';
import { useParams } from 'react-router';
import { HistoryList } from '../components/common/HistoryList.jsx';
import { ReportActions } from '../components/common/ReportActions.jsx';
import { StatusBadge } from '../components/common/StatusBadge.jsx';
import { Time } from '../components/common/Time.jsx';
import { reportName } from '../components/common/format.js';
import { PageHeader } from '../components/layout/PageHeader.jsx';
import { ConflictDialog } from '../components/dialogs/ConflictDialog.jsx';
import { ReasonDialog } from '../components/dialogs/ReasonDialog.jsx';
import { TemplateForm } from '../components/form/TemplateForm.jsx';
import { fromAnswers, toAnswers } from '../components/form/toAnswers.js';
import { ErrorMessage } from '../components/state/ErrorMessage.jsx';
import { QueryState } from '../components/state/QueryState.jsx';
import { StaleIndicator } from '../components/state/StaleIndicator.jsx';
import {
  useReport,
  useReportHistory,
  useSaveAnswers,
  useSubmitReport,
} from '../hooks/useReports.js';
import { useTemplateVersion } from '../hooks/useTemplates.js';

// A request worth trying again as it was: no answer at all, or a server failure (EC-UI-1).
const retryable = (error) => error && (error.status === 0 || error.status >= 500);

// Errors by field, from validateAnswers or a 422's details.fields: { [field]: message }.
const byField = (errors) => Object.fromEntries(errors.map((error) => [error.field, error.message]));

// The form's state: the values as typed, the values it was loaded with (to know what's unsaved),
// and the version they came from (to send with a save, and to notice a newer one).
const loadForm = (definition, report) => {
  const values = fromAnswers(definition, report.answers);
  return { version: report.version, values, initial: values };
};

/** The report page, for every role (docs/STRUCTURE.md §5.1). */
export function ReportPage() {
  const { id } = useParams();
  const report = useReport(id);
  const history = useReportHistory(id);
  return (
    <QueryState query={report}>
      {report.data && <ReportView report={report.data} query={report} />}
      <HistoryList query={history} />
    </QueryState>
  );
}

function ReportView({ report, query }) {
  const version = useTemplateVersion(report.template.id, report.templateVersion);
  return (
    <>
      <PageHeader
        back="/"
        title={`${report.template.name} · ${reportName(report)}`}
        status={<StaleIndicator query={query} />}
        meta={
          <>
            <StatusBadge status={report.status} />
            <span>Version {report.version}</span>
            <span>Template v{report.templateVersion}</span>
            <span>Inspector {report.inspector.displayName}</span>
            {report.assignee && <span>Assigned to {report.assignee.displayName}</span>}
            <span>
              Created <Time value={report.createdAt} />
            </span>
            {report.submittedAt && (
              <span>
                Submitted <Time value={report.submittedAt} />
              </span>
            )}
            {report.decidedAt && (
              <span>
                Decided <Time value={report.decidedAt} />
              </span>
            )}
          </>
        }
        actions={<ReportActions report={report} />}
      />
      <QueryState query={version}>
        {version.data && (
          <ReportEditor
            report={report}
            definition={version.data.definition}
            reload={() => query.refetch()}
          />
        )}
      </QueryState>
    </>
  );
}

function ReportEditor({ report, definition, reload }) {
  const [form, setForm] = useState(() => loadForm(definition, report));
  const [touched, setTouched] = useState(() => new Set());
  const [checkMode, setCheckMode] = useState(null); // set once the user tries to save or submit
  const [serverErrors, setServerErrors] = useState({});
  const [askingReason, setAskingReason] = useState(false);
  const [reloading, setReloading] = useState(false);
  const save = useSaveAnswers(report.id);
  const submit = useSubmitReport(report.id);

  const canEdit = report.allowedActions.includes('edit');
  const mode = report.status === 'draft' ? 'draft' : 'submit';
  const answers = toAnswers(definition, form.values);
  const check = validateAnswers(definition, answers, checkMode ?? mode);
  const dirty = JSON.stringify(form.values) !== JSON.stringify(form.initial);

  // A newer version from the server (a refetch, or this user's own save) replaces what's on screen
  // only when that loses nothing: nothing unsaved, or the server already has exactly these values.
  if (report.version !== form.version) {
    const same = check.ok && Object.keys(diffAnswers(report.answers, check.value)).length === 0;
    if (!dirty || same) setForm(loadForm(definition, report));
  }

  const clientErrors = check.ok ? {} : byField(check.errors);
  const errors = {};
  for (const key of Object.keys(form.values)) {
    const message = serverErrors[key] ?? ((checkMode || touched.has(key)) && clientErrors[key]);
    if (message) errors[key] = message;
  }

  function focusFirst(list) {
    const first = list.find((error) => error.field);
    if (first) document.getElementById(`field-${first.field}`)?.focus();
  }

  function change(key, value) {
    setForm((current) => ({ ...current, values: { ...current.values, [key]: value } }));
    setServerErrors((current) => {
      const rest = { ...current };
      delete rest[key];
      return rest;
    });
  }

  function showServerErrors(error) {
    if (error.status === 409) setAskingReason(false);
    if (error.code === 'VALIDATION_FAILED' && error.details?.fields) {
      setServerErrors(byField(error.details.fields));
      focusFirst(error.details.fields);
    }
  }

  function startSave() {
    setCheckMode(mode);
    const result = validateAnswers(definition, answers, mode);
    if (!result.ok) return focusFirst(result.errors);
    if (report.status === 'submitted') return setAskingReason(true);
    return doSave();
  }

  function doSave(reason) {
    save.mutate(
      { version: form.version, answers, ...(reason ? { reason } : {}) },
      {
        onSuccess: () => {
          setAskingReason(false);
          setServerErrors({});
          setCheckMode(null);
        },
        onError: showServerErrors,
      },
    );
  }

  function startSubmit() {
    setCheckMode('submit');
    const result = validateAnswers(definition, answers, 'submit');
    if (!result.ok) return focusFirst(result.errors);
    return submit.mutate(form.version, { onError: showServerErrors });
  }

  // Replace what's on screen with the server's latest version, dropping unsaved edits.
  async function reloadLatest() {
    setReloading(true);
    const { data } = await reload();
    setReloading(false);
    save.reset();
    submit.reset();
    setServerErrors({});
    setCheckMode(null);
    if (data) setForm(loadForm(definition, data));
  }

  const busy = save.isPending || submit.isPending;
  const error = save.error ?? submit.error;
  const conflict = error?.status === 409 ? error : null;
  return (
    <form onSubmit={(event) => event.preventDefault()} noValidate>
      {report.version !== form.version && !conflict && (
        <p className="banner">
          This report was changed by someone else. Your unsaved changes are still here.{' '}
          <button type="button" onClick={reloadLatest} disabled={reloading}>
            Reload and discard them
          </button>
        </p>
      )}
      <TemplateForm
        definition={definition}
        values={form.values}
        errors={errors}
        readOnly={!canEdit}
        onChange={change}
        onBlur={(key) => setTouched((current) => new Set(current).add(key))}
      />
      {canEdit && (
        <p>
          <button type="button" onClick={startSave} disabled={busy || !dirty}>
            {save.isPending ? 'Saving…' : 'Save'}
          </button>{' '}
          {report.allowedActions.includes('submit') && (
            <button
              type="button"
              className="primary"
              onClick={startSubmit}
              disabled={busy || dirty}
            >
              {submit.isPending ? 'Submitting…' : 'Submit'}
            </button>
          )}{' '}
          {dirty && (
            <span className="muted">You have unsaved changes. Save them before submitting.</span>
          )}
        </p>
      )}
      {!askingReason && !conflict && (
        <ErrorMessage
          error={error}
          onRetry={retryable(error) ? (save.error ? startSave : startSubmit) : undefined}
        />
      )}
      {conflict && (
        <ConflictDialog
          error={conflict}
          reloading={reloading}
          onReload={reloadLatest}
          onClose={() => {
            save.reset();
            submit.reset();
          }}
        />
      )}
      {askingReason && (
        <ReasonDialog
          title="Why are you changing a submitted report?"
          required
          busy={save.isPending}
          error={save.error}
          onConfirm={doSave}
          onCancel={() => setAskingReason(false)}
        />
      )}
    </form>
  );
}
