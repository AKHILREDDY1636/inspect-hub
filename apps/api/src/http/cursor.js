import { ERROR_CODES, ValidationError } from '@inspecthub/domain';
import { z } from 'zod';

// Keyset cursors (docs/API.md §7): base64url of {"s": <sort key>, "i": <id>}, taken from the last
// row of a page. Opaque to clients; anything that doesn't decode to that shape is INVALID_CURSOR.

const cursorSchema = z.strictObject({ s: z.iso.datetime({ offset: true }), i: z.uuid() });

const invalidCursor = () =>
  new ValidationError(
    ERROR_CODES.INVALID_CURSOR,
    'This page link is not valid. Start again from the first page.',
  );

/** @param sortKey a Date (timestamptz(3), so the round trip is exact) @param id the row's ID */
export function encodeCursor(sortKey, id) {
  return Buffer.from(JSON.stringify({ s: sortKey.toISOString(), i: id })).toString('base64url');
}

/** → { sortKey: ISO string, id }, or null when there is no cursor (the first page). */
export function decodeCursor(raw) {
  if (raw === undefined) return null;
  let decoded;
  try {
    decoded = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw invalidCursor();
  }
  const parsed = cursorSchema.safeParse(decoded);
  if (!parsed.success) throw invalidCursor();
  return { sortKey: parsed.data.s, id: parsed.data.i };
}
