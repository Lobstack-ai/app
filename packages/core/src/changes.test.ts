import { describe, expect, it } from 'vitest';
import { compareUrl, parseRemote } from './changes.js';

describe('parseRemote', () => {
  it('reads GitHub in every spelling git accepts', () => {
    for (const url of [
      'https://github.com/acme/demo',
      'https://github.com/acme/demo.git',
      'https://x-access-token:abc@github.com/acme/demo.git/',
      'git@github.com:acme/demo.git',
      'ssh://git@github.com/acme/demo.git',
    ]) {
      expect(parseRemote(url)).toEqual({ host: 'github', slug: 'acme/demo', webUrl: 'https://github.com/acme/demo' });
    }
  });

  it('keeps GitLab subgroups', () => {
    expect(parseRemote('https://gitlab.com/acme/team/demo.git').slug).toBe('acme/team/demo');
  });

  it('has no page for a folder or a file remote', () => {
    expect(parseRemote('file:///tmp/origin.git')).toEqual({ host: 'other', slug: null, webUrl: null });
    expect(parseRemote('/home/me/code')).toEqual({ host: 'other', slug: null, webUrl: null });
  });

  it('never puts a credential in the web address', () => {
    expect(parseRemote('https://user:secret@github.com/acme/demo').webUrl).not.toContain('secret');
  });
});

describe('compareUrl', () => {
  it('points GitHub at the compare page and GitLab at a new merge request', () => {
    expect(compareUrl(parseRemote('https://github.com/a/b'), 'main', 'lob/t1')).toBe(
      'https://github.com/a/b/compare/main...lob%2Ft1?expand=1',
    );
    expect(compareUrl(parseRemote('https://gitlab.com/a/b'), 'main', 'lob/t1')).toContain(
      '/-/merge_requests/new?merge_request%5Bsource_branch%5D=lob%2Ft1',
    );
  });
});
