// @vitest-environment node
import {describe, expect, it} from 'vitest';
// @ts-ignore — a plain node script
import {measure, readBudget} from '../../scripts/import-graph.mjs';

describe('import graph budget', () => {
  it('stays within the budget', async() => {
    const current: Record<string, number> = await measure();
    const budget: Record<string, number> = readBudget();
    for(const key in budget) {
      expect(current[key], `${key} grew: find what did it with node scripts/import-graph.mjs hmr / why / hazards / cycle`).toBeLessThanOrEqual(budget[key]);
    }
  }, 120_000);
});
