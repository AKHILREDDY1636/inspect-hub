import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';

// Import boundaries (docs/STRUCTURE.md §1.1):
//   web → domain;  api | worker | db seeds → core → domain;  nothing imports apps/*.
// ESLint replaces (does not merge) a rule's options when several config objects match a file,
// so each scope below lists its complete set of restrictions.
const noApps = {
  group: ['@inspecthub/api', '@inspecthub/worker', '@inspecthub/web'],
  message: 'Packages and apps must not import from an app (docs/STRUCTURE.md §1.1).',
};
const restrict = (paths, patterns) => ['error', { paths, patterns }];
const forbid = (names, message) => names.map((name) => ({ name, message }));

const DB_AND_SERVER = ['express', 'knex', 'pg', 'pg-boss', 'multer', 'express-session', 'argon2'];
const UI = ['react', 'react-dom', 'react-router', '@tanstack/react-query'];

export default [
  { ignores: ['**/node_modules/**', '**/dist/**', '**/coverage/**'] },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
  },
  {
    // The SPA: browser globals, JSX, and the rules of hooks.
    files: ['apps/web/**/*.{js,jsx}'],
    ...reactHooks.configs.flat.recommended,
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  {
    files: ['packages/domain/**'],
    rules: {
      'no-restricted-imports': restrict(
        forbid(
          [...DB_AND_SERVER, ...UI],
          'packages/domain is pure business rules: no I/O, server or UI libraries.',
        ),
        [
          noApps,
          {
            group: ['@inspecthub/core', '@inspecthub/db'],
            message: 'packages/domain must not depend on other packages.',
          },
        ],
      ),
    },
  },
  {
    files: ['packages/core/**'],
    rules: {
      'no-restricted-imports': restrict(
        forbid(
          ['express', 'multer', 'express-session', ...UI],
          'packages/core must not know about HTTP or the UI.',
        ),
        [
          noApps,
          { group: ['@inspecthub/db'], message: 'packages/core must not depend on packages/db.' },
        ],
      ),
    },
  },
  {
    files: ['packages/db/**'],
    rules: { 'no-restricted-imports': restrict([], [noApps]) },
  },
  {
    files: ['apps/api/**'],
    rules: {
      'no-restricted-imports': restrict(forbid(UI, 'The API must not import UI libraries.'), [
        { group: ['@inspecthub/worker', '@inspecthub/web'], message: noApps.message },
      ]),
    },
  },
  {
    files: ['apps/worker/**'],
    rules: {
      'no-restricted-imports': restrict(forbid(UI, 'The worker must not import UI libraries.'), [
        { group: ['@inspecthub/api', '@inspecthub/web'], message: noApps.message },
      ]),
    },
  },
  {
    files: ['apps/web/**'],
    rules: {
      'no-restricted-imports': restrict(
        forbid(DB_AND_SERVER, 'The web app runs in the browser: no server or database libraries.'),
        [
          {
            group: ['@inspecthub/core', '@inspecthub/db', '@inspecthub/api', '@inspecthub/worker'],
            message: 'apps/web may only import @inspecthub/domain from the backend side.',
          },
        ],
      ),
    },
  },
  prettier,
];
