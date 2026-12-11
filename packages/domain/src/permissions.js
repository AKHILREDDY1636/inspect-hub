// Who may do what (docs/RULES.md §1). Only the role and the actor's relationship to the record
// count here; whether the record's status allows the action is the status machine's job. The
// order matters: a record the actor may not see is NOT_FOUND (404) before anything else, and one
// they can see but may not act on is FORBIDDEN (403), checked before the status (409).

const visible = (allowed) => ({ visible: true, allowed });
const hidden = { visible: false, allowed: false };

function seesReport(actor, report) {
  if (actor.role === 'admin') return true;
  if (actor.role === 'inspector') return report.inspectorId === actor.id;
  return report.status !== 'draft'; // reviewers never see drafts (A-10)
}

const isOwner = (actor, report) => actor.role === 'inspector' && report.inspectorId === actor.id;

// Actions that don't concern one record: only the role matters.
const ROLE_ACTIONS = {
  'user.list': ['admin'],
  'user.add': ['admin'],
  'user.changeRole': ['admin'],
  'user.remove': ['admin'],
  'user.directory': ['admin', 'inspector', 'reviewer'],
  'template.read': ['admin', 'inspector', 'reviewer'],
  'template.write': ['admin'],
  'report.create': ['inspector'],
  'report.listMine': ['inspector'],
  'queue.view': ['admin', 'reviewer'],
  'import.create': ['inspector'],
  'import.list': ['admin', 'inspector'],
  'audit.view': ['admin'],
};

// Actions on one report, given that the actor can see it.
const REPORT_ACTIONS = {
  'report.view': () => true,
  'report.history': () => true,
  'report.edit': isOwner,
  'report.submit': isOwner,
  'report.sendBack': (actor, report) => actor.role === 'admin' || isOwner(actor, report),
  // A reviewer may only assign a report to themselves; an admin may assign it to any reviewer.
  'report.assign': (actor, report, { assigneeId } = {}) =>
    actor.role === 'admin' || (actor.role === 'reviewer' && assigneeId === actor.id),
  'report.reassign': (actor) => actor.role === 'admin',
  // Only the reviewer the report is assigned to decides; admins don't (A-9).
  'report.decide': (actor, report) => actor.role === 'reviewer' && report.assigneeId === actor.id,
};

/**
 * @param actor    { id, role }
 * @param action   one of the actions above
 * @param resource the report ({ inspectorId, assigneeId, status }) or import ({ uploadedBy })
 * @param options  { assigneeId } for 'report.assign'
 * @returns { visible, allowed }: visible false means NOT_FOUND, allowed false means FORBIDDEN
 */
export function can(actor, action, resource, options) {
  if (action in ROLE_ACTIONS) return visible(ROLE_ACTIONS[action].includes(actor.role));

  if (action in REPORT_ACTIONS) {
    if (!seesReport(actor, resource)) return hidden;
    return visible(REPORT_ACTIONS[action](actor, resource, options));
  }

  if (action === 'import.view') {
    const sees =
      actor.role === 'admin' || (actor.role === 'inspector' && resource.uploadedBy === actor.id);
    return sees ? visible(true) : hidden;
  }

  throw new Error(`Unknown permission action: ${action}`);
}

/** Which imports a list may contain: an admin's whole tenant, or an inspector's own uploads. */
export function importListScope(actor) {
  return actor.role === 'admin' ? { all: true } : { uploadedBy: actor.id };
}

/** What a list of reports may contain for this actor, for the list queries to apply. */
export function reportListScope(actor) {
  if (actor.role === 'admin') return { all: true };
  if (actor.role === 'inspector') return { inspectorId: actor.id };
  return { excludeDrafts: true };
}
