/**
 * The changes between two flat objects (stored answers, or a user's fields), as recorded in an
 * audit entry: { [key]: { old, new } } for each key added, removed or changed. A missing key is
 * null. An empty result means nothing changed, so nothing is saved or audited (EC-REP-4).
 * Answer values are primitives (normalised by validateAnswers), so === is the right comparison.
 */
export function diffAnswers(before = {}, after = {}) {
  const changes = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const oldValue = before[key] ?? null;
    const newValue = after[key] ?? null;
    if (oldValue !== newValue) changes[key] = { old: oldValue, new: newValue };
  }
  return changes;
}
