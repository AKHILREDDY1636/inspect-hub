import { z } from 'zod';

// The API's configuration, from environment variables only (CLAUDE.md, code rule 9). The API
// connects as the app role and never receives the owner's password (docs/DATA_MODEL.md §2).

const booleanFlag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL_APP: z.string().url(),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  // express-session only sends a Secure cookie over HTTPS, so this is on wherever TLS is
  // (production) and off for the local stack, which is plain HTTP.
  COOKIE_SECURE: booleanFlag,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

/** Parses the environment. Fails with every problem listed, and never echoes a secret's value. */
export function loadConfig(env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid configuration:\n  ${problems.join('\n  ')}`);
  }
  const { PORT, DATABASE_URL_APP, SESSION_SECRET, COOKIE_SECURE, LOG_LEVEL } = parsed.data;
  return {
    port: PORT,
    databaseUrl: DATABASE_URL_APP,
    sessionSecret: SESSION_SECRET,
    cookieSecure: COOKIE_SECURE,
    logLevel: LOG_LEVEL,
  };
}
