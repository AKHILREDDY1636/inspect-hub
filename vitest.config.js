import { defineConfig } from 'vitest/config';

// One Vitest project per workspace that has tests. Later phases add core, api, worker and web.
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
    ],
  },
});
