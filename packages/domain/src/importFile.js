import { LIMITS } from './constants.js';
import { ERROR_CODES, ValidationError } from './errors.js';
import { checkCsvHeader } from './validation/csv.js';

const FILE_NAME_MAX_LENGTH = 255;

/**
 * The checks on an uploaded CSV before any import exists (docs/RULES.md §5, EC-BLK-1 to EC-BLK-3),
 * against the template version the import will be pinned to. In this order: the file name, a
 * header problem (every one listed, INVALID_CSV_HEADER), no data rows (INVALID_FILE), more than
 * 10,000 data rows (TOO_MANY_ROWS).
 * @param file { fileName, headers: the first record's cells, rowCount: data records }
 * → { fileName, columns }: the trimmed name, and the header's normalised column names
 */
export function planImportUpload(definition, { fileName, headers, rowCount }) {
  const name = String(fileName ?? '').trim();
  if (name === '' || name.length > FILE_NAME_MAX_LENGTH) {
    throw ValidationError.fields([
      {
        field: 'file',
        code: 'INVALID_TYPE',
        message: `The file needs a name of 1 to ${FILE_NAME_MAX_LENGTH} characters.`,
      },
    ]);
  }
  const header = checkCsvHeader(definition, headers);
  if (!header.ok) {
    throw new ValidationError(
      ERROR_CODES.INVALID_CSV_HEADER,
      'The header row doesn’t match the template.',
      { problems: header.problems },
    );
  }
  if (rowCount === 0) {
    throw new ValidationError(ERROR_CODES.INVALID_FILE, 'The file has a header but no data rows.');
  }
  if (rowCount > LIMITS.MAX_CSV_ROWS) {
    throw new ValidationError(
      ERROR_CODES.TOO_MANY_ROWS,
      `A file can have at most ${LIMITS.MAX_CSV_ROWS} data rows; this one has ${rowCount}.`,
      { limit: LIMITS.MAX_CSV_ROWS, found: rowCount },
    );
  }
  return { fileName: name, columns: header.columns };
}
