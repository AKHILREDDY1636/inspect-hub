import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as domain from './index.js';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.js') && !entry.name.endsWith('.test.js') ? [path] : [];
  });
}

describe('@inspecthub/domain', () => {
  it('exports every rule the API, worker and web app use', () => {
    for (const name of [
      'can',
      'reportListScope',
      'planTransition',
      'planAssignment',
      'assertVersion',
      'normalizeReason',
      'availableActions',
      'planRoleChange',
      'planRemoval',
      'validateDefinition',
      'listFields',
      'validateAnswers',
      'checkCsvHeader',
      'coerceValue',
      'coerceRow',
      'diffAnswers',
    ]) {
      expect(domain[name], name).toBeTypeOf('function');
    }
  });

  it('depends on Zod only (NFR-MNT-2)', () => {
    const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'));
    expect(Object.keys(manifest.dependencies ?? {})).toEqual(['zod']);
  });

  it('imports nothing but Zod and its own files, so it runs unchanged in the browser', () => {
    const files = [
      ...sourceFiles(join(packageRoot, 'src')),
      ...sourceFiles(join(packageRoot, 'fixtures')),
    ];
    const imports = files.flatMap((file) =>
      [
        ...readFileSync(file, 'utf8').matchAll(/^\s*(?:import|export)\s[^'"]*from\s+'([^']+)'/gm),
      ].map(([, specifier]) => specifier),
    );
    expect(imports.length).toBeGreaterThan(0);
    expect(
      imports.filter((specifier) => specifier !== 'zod' && !specifier.startsWith('.')),
    ).toEqual([]);
  });
});
