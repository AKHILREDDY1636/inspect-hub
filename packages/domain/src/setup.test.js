import { describe, expect, it } from 'vitest';
import * as domain from './index.js';

// Proves the test runner and the package entry point work. Replaced by real rule tests in Phase 3.
describe('@inspecthub/domain', () => {
  it('loads its entry point', () => {
    expect(domain).toBeTypeOf('object');
  });
});
