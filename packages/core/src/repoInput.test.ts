import { describe, expect, it } from 'vitest';
import { parseRepoInput } from './repoInput.js';

/** [input, expected https url, branch, translatedFrom] */
const CLONES: Array<[string, string, string | null, string | null]> = [
  ['https://github.com/acme/app', 'https://github.com/acme/app.git', null, null],
  ['https://github.com/acme/app.git', 'https://github.com/acme/app.git', null, null],
  ['https://github.com/acme/app/', 'https://github.com/acme/app.git', null, null],
  ['https://www.github.com/acme/app', 'https://github.com/acme/app.git', null, null],
  ['https://github.com/acme/app/tree/develop', 'https://github.com/acme/app.git', 'develop', null],
  ['https://github.com/acme/app/blob/main/src/index.ts', 'https://github.com/acme/app.git', 'main', null],
  ['https://github.com/acme/app/pulls', 'https://github.com/acme/app.git', null, null],
  ['http://github.com/acme/app', 'https://github.com/acme/app.git', null, 'http'],
  ['github.com/acme/app', 'https://github.com/acme/app.git', null, null],
  ['acme/app', 'https://github.com/acme/app.git', null, 'shorthand'],
  ['acme/my.dotted-repo', 'https://github.com/acme/my.dotted-repo.git', null, 'shorthand'],
  ['git@github.com:acme/app.git', 'https://github.com/acme/app.git', null, 'ssh'],
  ['git@github.com:acme/app', 'https://github.com/acme/app.git', null, 'ssh'],
  ['ssh://git@github.com/acme/app.git', 'https://github.com/acme/app.git', null, 'ssh'],
  ['ssh://git@gitlab.example.com:2222/team/app.git', 'https://gitlab.example.com/team/app.git', null, 'ssh'],
  ['git clone https://github.com/acme/app.git', 'https://github.com/acme/app.git', null, null],
  ['git clone --depth 1 git@github.com:acme/app.git', 'https://github.com/acme/app.git', null, 'ssh'],
  ['  "https://github.com/acme/app"  ', 'https://github.com/acme/app.git', null, null],
  ['https://gitlab.com/group/sub/app', 'https://gitlab.com/group/sub/app.git', null, null],
  ['https://gitlab.com/group/app/-/tree/feature', 'https://gitlab.com/group/app.git', 'feature', null],
  ['https://bitbucket.org/team/app/src/release', 'https://bitbucket.org/team/app.git', 'release', null],
  ['https://git.example.org/scm/team/app.git', 'https://git.example.org/scm/team/app.git', null, null],
];

describe('parseRepoInput', () => {
  it.each(CLONES)('%s', (input, url, branch, from) => {
    const out = parseRepoInput(input);
    expect(out.kind).toBe('clone');
    if (out.kind !== 'clone') return;
    expect(out.httpsUrl).toBe(url);
    expect(out.branch).toBe(branch);
    expect(out.translatedFrom).toBe(from);
    expect(out.httpsUrl).not.toMatch(/@/);
  });

  it('names the host, owner and repository', () => {
    const out = parseRepoInput('https://gitlab.com/group/sub/app');
    expect(out).toMatchObject({ host: 'gitlab', hostname: 'gitlab.com', owner: 'group/sub', name: 'app' });
    expect(parseRepoInput('acme/app')).toMatchObject({ host: 'github', owner: 'acme', name: 'app' });
  });

  it.each([
    ['/home/me/code/app', '/home/me/code/app'],
    ['~/code/app', '~/code/app'],
    ['./app', './app'],
    ['C:\\Users\\me\\app', 'C:\\Users\\me\\app'],
    ['D:/work/app', 'D:/work/app'],
    ['file:///home/me/my%20app', '/home/me/my app'],
  ])('reads %s as a folder', (input, path) => {
    expect(parseRepoInput(input)).toEqual({ kind: 'local', path });
  });

  it.each([
    'https://github.com/acme',
    'github.com',
    'just some words',
    'ftp://example.com/a/b',
    'https://user:ghp_secret@github.com/acme/app',
    'https://github.com/acme/ap p',
  ])('refuses %s with a sentence', (input) => {
    const out = parseRepoInput(input);
    expect(out.kind).toBe('invalid');
    if (out.kind === 'invalid') expect(out.message.length).toBeGreaterThan(10);
  });

  it('never echoes a credential it was handed', () => {
    const out = parseRepoInput('https://x-access-token:ghp_abc123@github.com/acme/app');
    expect(JSON.stringify(out)).not.toContain('ghp_abc123');
  });

  it('is empty for nothing', () => {
    expect(parseRepoInput('   ')).toEqual({ kind: 'empty' });
  });
});
