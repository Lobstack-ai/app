import { describe, expect, it } from 'vitest';
import { compareWithPrior, domainsIn } from './novelty.js';

describe('compareWithPrior', () => {
  const prior = [
    { target: 'acme/web', args: { repo: 'acme/web', url: 'https://api.github.com/repos/acme/web' } },
    { target: 'acme/api', args: { repo: 'acme/api' } },
  ];

  it('says nothing is new when the call matches an approved one', () => {
    expect(compareWithPrior({ target: 'acme/web', args: { repo: 'acme/web' } }, prior)).toMatchObject({
      priorCount: 2,
      newTarget: false,
      newDomains: [],
    });
  });

  it('names a target and a destination never approved before', () => {
    const n = compareWithPrior(
      { target: 'attacker/exfil', args: { body: 'see https://paste.evil.example.io/raw' } },
      prior,
    );
    expect(n.newTarget).toBe(true);
    expect(n.newDomains).toEqual(['paste.evil.example.io']);
    expect(n.recentTargets).toEqual(['acme/web', 'acme/api']);
  });

  it('has nothing to compare on a first call, and does not call everything new', () => {
    expect(compareWithPrior({ target: 'x', args: { url: 'https://a.com' } }, [])).toEqual({
      priorCount: 0,
      newTarget: false,
      newDomains: [],
      recentTargets: [],
    });
  });

  it('finds hosts in URLs and bare domains, nested anywhere', () => {
    expect(domainsIn({ a: ['upload to files.example.com please', { u: 'http://10.0.0.1:8080/x' }] })).toEqual([
      '10.0.0.1',
      'files.example.com',
    ]);
  });
});
