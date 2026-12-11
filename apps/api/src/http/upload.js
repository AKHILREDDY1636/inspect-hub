import { ERROR_CODES, RequestError } from '@inspecthub/domain';
import multer from 'multer';

// CSV uploads up to 20 MiB (docs/API.md §1), held in memory: the API reads and checks the whole
// file before storing it, and 20 MiB is the most one request can hold.
const FILE_LIMIT_BYTES = 20 * 1024 * 1024;

const parser = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: FILE_LIMIT_BYTES, files: 1, fields: 5 },
}).single('file');

/**
 * Parses a multipart upload with one `file` field. Over the size limit is 413 PAYLOAD_TOO_LARGE
 * (EC-BLK-3); any other multipart problem is 400 MALFORMED_REQUEST.
 */
export function uploadFile(req, res, next) {
  parser(req, res, (error) => {
    if (!error) return next();
    if (!(error instanceof multer.MulterError)) return next(error);
    if (error.code === 'LIMIT_FILE_SIZE') {
      return next(
        new RequestError(ERROR_CODES.PAYLOAD_TOO_LARGE, 'The file is larger than 20 MiB.', {
          limitBytes: FILE_LIMIT_BYTES,
        }),
      );
    }
    return next(
      new RequestError(ERROR_CODES.MALFORMED_REQUEST, `The upload is not valid (${error.code}).`),
    );
  });
}
