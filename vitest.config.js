import { defineConfig } from 'vitest/config';

// One Vitest project per workspace that has tests.
// The integration projects share the db-test database (docker compose up -d db-test). Each lists
// the same global setup, which resets that database once per run (test/globalSetup.js); the unit
// project has none, so `npm run test:unit` needs no database.
const globalSetup = ['../../test/globalSetup.js'];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'domain',
          root: './packages/domain',
          include: ['src/**/*.test.js'],
        },
      },
      {
        // The SPA's plain modules (the API client, form conversion); no browser or database.
        test: {
          name: 'web',
          root: './apps/web',
          include: ['src/**/*.test.js'],
        },
      },
      {
        test: {
          name: 'core',
          root: './packages/core',
          include: ['test/**/*.test.js'],
          globalSetup,
        },
      },
      {
        test: {
          name: 'api',
          root: './apps/api',
          include: ['test/**/*.test.js'],
          globalSetup,
        },
      },
      {
        test: {
          name: 'worker',
          root: './apps/worker',
          include: ['test/**/*.test.js'],
          globalSetup,
        },
      },
      {
        test: {
          name: 'db',
          root: './packages/db',
          include: ['test/**/*.test.js'],
          globalSetup,
        },
      },
    ],
  },
});
