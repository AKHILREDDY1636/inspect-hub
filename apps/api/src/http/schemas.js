import { ValidationError } from '@inspecthub/domain';
import { z } from 'zod';

// Request shapes only (docs/STRUCTURE.md §3). Whether a value is allowed is packages/domain's
// job; these check that the request has the fields a service needs, of the right JSON type.

const requiredText = z.string().trim().min(1);

export const login = z.object({
  organisation: requiredText,
  email: requiredText,
  password: z.string().min(1),
});

// The field-level code for a Zod issue, from the codes in docs/RULES.md §7.
function fieldCode(issue) {
  if (issue.code === 'invalid_type' && issue.input === undefined) return 'REQUIRED';
  if (issue.code === 'too_small') return issue.minimum === 1 ? 'REQUIRED' : 'BELOW_MIN';
  if (issue.code === 'too_big') return issue.origin === 'string' ? 'TOO_LONG' : 'ABOVE_MAX';
  if (issue.code === 'invalid_value') return 'INVALID_OPTION';
  return 'INVALID_TYPE';
}

/** Parses a body or query with `schema`; a mismatch is 422 VALIDATION_FAILED listing each field. */
export function parseInput(schema, input) {
  const parsed = schema.safeParse(input ?? {}, { reportInput: true });
  if (parsed.success) return parsed.data;
  throw ValidationError.fields(
    parsed.error.issues.map((issue) => ({
      field: issue.path.join('.'),
      code: fieldCode(issue),
      message: issue.message,
    })),
  );
}
