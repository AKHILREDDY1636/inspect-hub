import { can } from './permissions.js';
import { planTransition } from './statusMachine.js';

function statusAllows(report, action) {
  try {
    planTransition(report, action);
    return true;
  } catch {
    return false;
  }
}

// Each action the UI can offer, named as in the status machine, with the permission it needs.
const OFFERS = [
  { action: 'edit', permission: 'report.edit' },
  { action: 'submit', permission: 'report.submit' },
  // A reviewer is offered assignment to themselves; an admin chooses the reviewer later.
  {
    action: 'assign',
    permission: 'report.assign',
    options: (actor) => ({ assigneeId: actor.role === 'reviewer' ? actor.id : undefined }),
  },
  { action: 'reassign', permission: 'report.reassign' },
  { action: 'approve', permission: 'report.decide' },
  { action: 'reject', permission: 'report.decide' },
  { action: 'sendBack', permission: 'report.sendBack' },
];

/**
 * The actions this actor can take on this report right now: the API's `allowedActions`. Built from
 * the same permission table and status machine the server enforces, so the UI only offers buttons
 * that will work.
 */
export function availableActions(actor, report) {
  return OFFERS.filter(
    ({ action, permission, options }) =>
      can(actor, permission, report, options?.(actor)).allowed && statusAllows(report, action),
  ).map(({ action }) => action);
}
