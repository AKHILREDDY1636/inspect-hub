import { fileURLToPath } from 'node:url';

// Tests use the db-test database (docker compose up -d db-test). URLs come from the repository's
// .env locally, and from .env.example copied to .env in CI.
const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
try {
  process.loadEnvFile(envFile);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (copy .env.example to .env)`);
  return value;
}

export const testOwnerUrl = required('DATABASE_URL_TEST_OWNER');
export const testAppUrl = required('DATABASE_URL_TEST_APP');
