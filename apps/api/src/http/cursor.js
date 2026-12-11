import { ERROR_CODES, ValidationError } from '@inspecthub/domain';
import { z } from 'zod';

// Keyset cursors (docs/API.md §7): base64url of {"k": <list>, "s": <sort key>, "i": <tie-breaker>},
// taken from the last row of a page. The tie-breaker is the row's UUID, or for the audit log its
// seq. `k` names the list and order the cursor belongs to, so a cursor is
// never replayed against another list. Opaque to clients; anything else is INVALID_CURSOR. The
// review queue's kinds are its views' (QUEUE_VIEWS in packages/domain).
export const CURSOR_KINDS = Object.freeze({ myReports: 'm', auditLog: 'a' });

const TIE_BREAKERS = { [CURSOR_KINDS.auditLog]: z.string().regex(/^\d{1,19}$/) };

const cursorSchema = z.strictObject({
  k: z.string(),
  s: z.iso.datetime({ offset: true }),
  i: z.string(),
});

const invalidCursor = () =>
  new ValidationError(
    ERROR_CODES.INVALID_CURSOR,
    'This page link is not valid. Start again from the first page.',
  );

/**
 * @param sortKey a Date (timestamptz(3), so the round trip is exact)
 * @param id the row's UUID, or the audit entry's seq (a bigint, which arrives as a string)
 */
export function encodeCursor(kind, sortKey, id) {
  return Buffer.from(JSON.stringify({ k: kind, s: sortKey.toISOString(), i: id })).toString(
    'base64url',
  );
}

/**
 * → { kind, sortKey: ISO string, id }, or null without a cursor (the first page).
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
  const parsed = cursorSchema.safeParse(decoded);
  if (!parsed.success || !kinds.includes(parsed.data.k)) throw invalidCursor();
  const tieBreaker = TIE_BREAKERS[parsed.data.k] ?? z.uuid();
  if (!tieBreaker.safeParse(parsed.data.i).success) throw invalidCursor();
  return { kind: parsed.data.k, sortKey: parsed.data.s, id: parsed.data.i };
}
