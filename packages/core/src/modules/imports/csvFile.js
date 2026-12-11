import { ERROR_CODES, ValidationError } from '@inspecthub/domain';
import { CsvError } from 'csv-parse';
import { parse } from 'csv-parse/sync';

const invalidFile = (message) => new ValidationError(ERROR_CODES.INVALID_FILE, message);

/**
 * Reads an uploaded CSV (docs/RULES.md §5): UTF-8, a BOM removed, comma-separated with RFC 4180
 * quoting, LF or CRLF, blank lines skipped. The API reads it at upload and the worker again when
 * processing, with this one function, so the row count and row numbers always agree.
 * Rows may have the wrong number of cells; the worker fails those rows (PARSE_ERROR, EC-BLK-6).
 * A file the parser can't get through (a quote never closed, say) is INVALID_FILE, naming the
 * line, as is an empty file or one that isn't UTF-8 (EC-BLK-2).
 * → { headers: [cell text], rows: [{ rowNumber, line, cells }] }, rowNumber 1 being the first
 *   data row after the header
 */
export function readCsv(buffer) {
  if (buffer.length === 0) throw invalidFile('The file is empty.');
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw invalidFile('The file isn’t a UTF-8 text file. Save it as CSV (UTF-8) and try again.');
  }

  let records;
  try {
    records = parse(text, {
      bom: true,
      relax_column_count: true,
      skip_empty_lines: true,
      info: true,
    });
  } catch (error) {
    if (!(error instanceof CsvError)) throw error;
    throw invalidFile(`Line ${error.lines}: the file can’t be read as CSV (${error.code}).`);
  }
  if (records.length === 0) throw invalidFile('The file is empty.');

  const [header, ...data] = records;
  return {
    headers: header.record,
    rows: data.map(({ record, info }, index) => ({
      rowNumber: index + 1,
      line: info.lines,
      cells: record,
    })),
  };
}
