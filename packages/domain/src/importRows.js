import { checkCsvHeader, coerceRow } from './validation/csv.js';

// What happens to each row of an import (docs/RULES.md §5). Pure and deterministic: every run of
// the same import classifies every row the same way, which is what lets a retried or duplicated
// job agree with the first (EC-BLK-11, EC-BLK-12).

/** Imports that are finished are never processed again; queued or running ones are (resumed). */
export function importNeedsProcessing(status) {
  return status === 'queued' || status === 'running';
}

/**
 * Classifies each data row, in file order.
 *   - The wrong number of cells is a PARSE_ERROR for that row (EC-BLK-6).
 *   - A reference that appeared on an earlier row of the file fails as DUPLICATE_REFERENCE; the
 *     first row with it keeps it, whether or not that row is valid (EC-BLK-7).
 *   - Otherwise coerceRow converts and validates it in submit mode (NFR-INT-6).
 * Whether a valid row's reference was already imported is for the database to say (skipped).
 * @param headers the file's header cells, already accepted at upload (planImportUpload)
 * @param rows [{ rowNumber, line, cells }] from the CSV reader
 * @returns [{ rowNumber, reference, ok: true, answers } | { rowNumber, reference, ok: false,
 *           errors: [{ field, code, message }] }]
 */
export function planImportRows(definition, headers, rows) {
  const header = checkCsvHeader(definition, headers);
  if (!header.ok)
    throw new Error('The file’s header no longer matches its pinned template version');
  const { columns } = header;
  const referenceIndex = columns.indexOf('reference');
  const seen = new Set();

  return rows.map(({ rowNumber, line, cells }) => {
    const reference = String(cells[referenceIndex] ?? '').trim() || null;
    const firstWithReference = reference !== null && !seen.has(reference);
    if (reference !== null) seen.add(reference);

    if (cells.length !== columns.length) {
      return {
        rowNumber,
        reference,
        ok: false,
        errors: [
          {
            field: null,
            code: 'PARSE_ERROR',
            message: `Line ${line}: expected ${columns.length} values, found ${cells.length}.`,
          },
        ],
      };
    }
    if (reference !== null && !firstWithReference) {
      return {
        rowNumber,
        reference,
        ok: false,
        errors: [
          {
            field: 'reference',
            code: 'DUPLICATE_REFERENCE',
            message: `The reference "${reference}" appears on an earlier row of this file.`,
          },
        ],
      };
    }

    const row = Object.fromEntries(columns.map((column, index) => [column, cells[index]]));
    const result = coerceRow(definition, row);
    return result.ok
      ? { rowNumber, reference: result.reference, ok: true, answers: result.answers }
      : { rowNumber, reference, ok: false, errors: result.errors };
  });
}
