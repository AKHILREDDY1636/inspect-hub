import { defineConfig } from 'vitest/config';

// One Vitest project per workspace that has tests. Later phases add api, worker and web.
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
        // Integration tests against the db-test database (docker compose up -d db-test).
        test: {
          name: 'core',
          root: './packages/core',
          include: ['test/**/*.test.js'],
          globalSetup: ['./test/globalSetup.js'],
        },
      },
    ],
  },
});
