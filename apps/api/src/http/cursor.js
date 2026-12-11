import { ERROR_CODES, ValidationError } from '@inspecthub/domain';
import { z } from 'zod';

// Keyset cursors (docs/API.md §7): base64url of {"k": <list>, "s": <sort key>, "i": <id>}, taken
// from the last row of a page. `k` names the list and order the cursor belongs to, so a cursor is
// never replayed against another list. Opaque to clients; anything else is INVALID_CURSOR. The
// review queue's kinds are its views' (QUEUE_VIEWS in packages/domain).
export const CURSOR_KINDS = Object.freeze({ myReports: 'm' });

const cursorSchema = z.strictObject({
  k: z.string(),
  s: z.iso.datetime({ offset: true }),
  i: z.uuid(),
});

const invalidCursor = () =>
  new ValidationError(
    ERROR_CODES.INVALID_CURSOR,
    'This page link is not valid. Start again from the first page.',
  );

/** @param sortKey a Date (timestamptz(3), so the round trip is exact) */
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
  return { kind: parsed.data.k, sortKey: parsed.data.s, id: parsed.data.i };
}
