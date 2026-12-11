import { fileURLToPath } from 'node:url';

// Migrations and seeds always run as the owner role (docs/DATA_MODEL.md §2). Locally the URL comes
// from the repository's .env; in containers it is passed in the environment, which takes precedence.
const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
try {
  process.loadEnvFile(envFile);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

if (!process.env.DATABASE_URL_OWNER) {
  throw new Error('DATABASE_URL_OWNER is not set (copy .env.example to .env)');
}

export default {
  client: 'pg',
  connection: process.env.DATABASE_URL_OWNER,
  migrations: {
    directory: fileURLToPath(new URL('./migrations', import.meta.url)),
    loadExtensions: ['.js'],
  },
};
