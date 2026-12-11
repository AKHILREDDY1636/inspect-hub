import { ERROR_CODES, ValidationError } from '@inspecthub/domain';
import { z } from 'zod';

// Keyset cursors (docs/API.md §7): base64url of {"k": <list>, "s": <sort key>, "i": <tie-breaker>},
// taken from the last row of a page. `k` names the list and order the cursor belongs to, so a
// cursor is never replayed against another list. Opaque to clients; anything that doesn't decode
// to its list's shape is INVALID_CURSOR. The review queue's kinds are its views' (QUEUE_VIEWS in
// packages/domain).
export const CURSOR_KINDS = Object.freeze({
  myReports: 'm',
  auditLog: 'a',
  imports: 'i',
  importRows: 'r',
});

const timestamp = z.iso.datetime({ offset: true });
const sequence = z.string().regex(/^\d{1,19}$/);

// Each list's shape: the timestamp it sorts on (null for none), and what breaks ties. Lists not
// named here sort on a timestamp with the row's UUID.
const SHAPES = {
  [CURSOR_KINDS.auditLog]: { sortKey: timestamp, tieBreaker: sequence },
  [CURSOR_KINDS.importRows]: { sortKey: null, tieBreaker: sequence },
};
const DEFAULT_SHAPE = { sortKey: timestamp, tieBreaker: z.uuid() };

const invalidCursor = () =>
  new ValidationError(
    ERROR_CODES.INVALID_CURSOR,
    'This page link is not valid. Start again from the first page.',
  );

/**
 * @param sortKey a Date (timestamptz(3), so the round trip is exact), or null for a list that
 *        pages on its tie-breaker alone (an import's rows, by row number)
 * @param id the row's UUID, the audit entry's seq or a row number
 */
export function encodeCursor(kind, sortKey, id) {
  const cursor = { k: kind, ...(sortKey ? { s: sortKey.toISOString() } : {}), i: String(id) };
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

/**
 * → { kind, sortKey, id }, or null without a cursor (the first page).
 * @param kinds the kinds this list accepts
 */
export function decodeCursor(raw, kinds) {
  if (raw === undefined) return null;
  let decoded;
  try {
    decoded = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw invalidCursor();
  }
  if (!kinds.includes(decoded?.k)) throw invalidCursor();
  const shape = SHAPES[decoded.k] ?? DEFAULT_SHAPE;
  const parsed = z
    .strictObject({
      k: z.string(),
      ...(shape.sortKey ? { s: shape.sortKey } : {}),
      i: shape.tieBreaker,
    })
    .safeParse(decoded);
  if (!parsed.success) throw invalidCursor();
  return { kind: parsed.data.k, sortKey: parsed.data.s, id: parsed.data.i };
}
