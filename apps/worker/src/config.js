import { z } from 'zod';

// The worker's configuration, from environment variables only (CLAUDE.md, code rule 9). Like the
// API, it connects as the app role and never receives the owner's password.

const schema = z.object({
  DATABASE_URL_APP: z.string().url(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

/** Parses the environment. Fails with every problem listed, and never echoes a value. */
export function loadConfig(env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid configuration:\n  ${problems.join('\n  ')}`);
  }
  return { databaseUrl: parsed.data.DATABASE_URL_APP, logLevel: parsed.data.LOG_LEVEL };
}
