import { describe, expect, it } from 'vitest';
import type { Repo } from '@harness/core';
import { repoChipLabel } from './RepoPanel.js';

/*
 * The chip and the panel row describe the same four repository states. They
 * used to do it with two independent vocabularies that had drifted apart --
 * `pending` was "queued" in the panel and "cloning" on the chip, eight inches
 * apart on screen, about the same repository. These are the tests that keep
 * them one thing.
 */

const repo = (over: Partial<Repo>): Repo =>
  ({
    id: 'rp_0123456789abcdef0123',
    name: 'api-gateway',
    url: 'https://github.com/northwind/api-gateway.git',
    defaultBranch: 'main',
    state: 'ready',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...over,
  }) as Repo;

describe('repoChipLabel', () => {
  it('says the name alone when the repository is ready', () => {
    /* Ready is the state worth no words. A chip reading "api-gateway · main"
       spends its width on the good case, which is the case nobody needs told. */
    expect(repoChipLabel(repo({ state: 'ready' }))).toEqual({ text: 'api-gateway', bad: false });
  });

  it('calls a queued repository queued, the same word the panel uses', () => {
    /* THE REGRESSION. This said "cloning" while the row beside it said
       "queued", because the two were separate functions. */
    expect(repoChipLabel(repo({ state: 'pending' })).text).toBe('api-gateway · queued');
  });

  it('distinguishes cloning from queued', () => {
    expect(repoChipLabel(repo({ state: 'cloning' })).text).toBe('api-gateway · cloning');
  });

  it('marks a failed clone bad, and keeps the chip short about it', () => {
    const out = repoChipLabel(repo({ state: 'error' }));
    expect(out.bad).toBe(true);
    /*
     * "failed", not the panel's "could not clone". The chip is capped at 16rem
     * and the long form truncates to "api-gateway · could not c…", which is
     * worse than either. Two lengths, one source.
     */
    expect(out.text).toBe('api-gateway · failed');
  });

  it('names the concept, not a repository, when there is none', () => {
    expect(repoChipLabel(undefined)).toEqual({ text: 'Repository', bad: false });
  });
});
