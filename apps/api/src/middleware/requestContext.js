import { randomUUID } from 'node:crypto';
import { pinoHttp } from 'pino-http';

/**
 * Gives every request an ID (req.id, the X-Request-Id header, and error bodies) and a logger
 * (req.log) that tags each line with it. Cookies are redacted, and bodies are never logged, so no
 * password or session ID reaches the log (CLAUDE.md, code rule 9).
 */
export function requestContext({ logLevel }) {
  return pinoHttp({
    level: logLevel,
    genReqId: (req, res) => {
      const id = randomUUID();
      res.setHeader('X-Request-Id', id);
      return id;
    },
    redact: ['req.headers.cookie', 'res.headers["set-cookie"]'],
    customLogLevel: (req, res, error) => {
      if (error || res.statusCode >= 500) return 'error';
      return res.statusCode >= 400 ? 'warn' : 'info';
    },
  });
}
