import { describe, expect, it } from 'vitest';
import { brokenNodeReason } from './nodeRuntime.js';

describe('the Node versions the daemon refuses', () => {
  it('refuses 24.19 to 24.21, which abort when a closed database is collected', () => {
    for (const v of ['24.19.0', '24.20.1', '24.21.9']) expect(brokenNodeReason(v)).toMatch(/24\.22 or later, or Node 22/);
  });

  it('runs on everything around them, the app’s own Node 22 included', () => {
    for (const v of ['22.23.4', '24.18.0', '24.22.0', '24.24.0', '26.15.0', 'not a version']) expect(brokenNodeReason(v)).toBeNull();
  });
});
