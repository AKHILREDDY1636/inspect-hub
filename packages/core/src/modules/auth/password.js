import argon2 from 'argon2';

// argon2id with the library's defaults (64 MiB, 3 passes). A fixed hash of 32 random bytes,
// whose input was thrown away: verifying against it costs the same as against a real hash and
// never succeeds, so a sign-in for an account that doesn't exist takes as long as one that does
// (EC-USR-5).
const DUMMY_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$8XW9a66IyVEy0qvcOAo0mw$BxOodVwnbg8klXUHifpWUrNnHWFFXEV2C5rmoYOtCVc';

export function hashPassword(password) {
  return argon2.hash(password, { type: argon2.argon2id });
}

/** True only for the right password. With no hash (no such user), checks the dummy and fails. */
export async function verifyPassword(hash, password) {
  const matches = await argon2.verify(hash ?? DUMMY_HASH, password);
  return hash !== null && hash !== undefined && matches;
}
