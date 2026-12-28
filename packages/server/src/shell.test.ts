import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openStore, type Store } from '@harness/store';
import { DEFAULT_SHELL_NETWORK_ALLOW } from '@harness/core';
import { RepoManager, git, cleanEnv, authedRemote, probeRemote, classifyProbeFailure } from './git.js';
import { rememberProjectSecrets } from './envSecrets.js';
import { forgetSecretsForRedaction, redact, redactKnown, redactReply } from './vault.js';
import { shapeScrubber, touchesSettingsFile } from './secretShapes.js';
import { buildShellTool } from './shellTool.js';

/**
 * The execution layer, against a real repository.
 *
 * Nothing here is mocked. A fake git would prove that this code calls the
 * functions this code calls; the questions worth answering — does a worktree
 * actually isolate two threads, does a command actually run in it, does the
 * daemon's vault key actually stay out of the child's environment — are only
 * answerable against the real thing.
 */

let dir: string;
let store: Store;
let repos: RepoManager;
let originDir: string;

/** A real repository with one commit, to clone from. */
async function initOrigin(at: string): Promise<void> {
  await git(['init', '-q', '-b', 'main', at], { timeoutMs: 30_000 });
  writeFileSync(join(at, 'README.md'), '# origin\n');
  writeFileSync(join(at, 'value.txt'), 'one\n');
  const env = {
    GIT_AUTHOR_NAME: 'T',
    GIT_AUTHOR_EMAIL: 't@example.com',
    GIT_COMMITTER_NAME: 'T',
    GIT_COMMITTER_EMAIL: 't@example.com',
  };
  await git(['add', '-A'], { cwd: at, env });
  await git(['commit', '-qm', 'first'], { cwd: at, env });
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'lobbot-shell-'));
  originDir = join(dir, 'origin');
  await initOrigin(originDir);
  store = openStore({ file: join(dir, 'harness.db') });
  repos = new RepoManager(store, join(dir, 'repos'), () => null);
});

afterEach(() => {
  store.close?.();
  rmSync(dir, { recursive: true, force: true });
});

function addRepo() {
  return store.repos.create({ name: 'app', remoteUrl: originDir, defaultBranch: 'main' });
}

describe('RepoManager', () => {
  it('clones, and says so on the row', async () => {
    const repo = await repos.clone(addRepo().id);
    expect(repo.state).toBe('ready');
    expect(repo.error).toBeNull();
    expect(existsSync(join(repos.gitDirFor(repo.id), 'README.md'))).toBe(true);
  });

  it('records the reason when a clone fails, and does not claim ready', async () => {
    const repo = store.repos.create({
      name: 'gone',
      remoteUrl: join(dir, 'no-such-repo'),
      defaultBranch: 'main',
    });
    const out = await repos.clone(repo.id);
    expect(out.state).toBe('error');
    expect(out.error).toBeTruthy();
  });

  it('is idempotent: a second call fetches rather than failing', async () => {
    const id = addRepo().id;
    await repos.clone(id);
    const again = await repos.clone(id);
    expect(again.state).toBe('ready');
  });

  /*
   * THE POINT OF A WORKTREE PER THREAD.
   *
   * Two threads working at once must not be able to see each other's edits or
   * fight over a branch. This is the test that would fail if someone
   * "simplified" this to one shared checkout.
   */
  it('gives each thread its own checkout and its own branch', async () => {
    const id = addRepo().id;
    await repos.clone(id);

    const a = await repos.ensureWorktree(id, 'th_a');
    const b = await repos.ensureWorktree(id, 'th_b');

    expect(a.path).not.toBe(b.path);
    expect(a.branch).toBe('lob/th_a');
    expect(b.branch).toBe('lob/th_b');

    writeFileSync(join(a.path, 'value.txt'), 'changed by A\n');
    expect(readFileSync(join(b.path, 'value.txt'), 'utf8')).toBe('one\n');
  });

  it('returns the same worktree for the same thread', async () => {
    const id = addRepo().id;
    await repos.clone(id);
    const first = await repos.ensureWorktree(id, 'th_a');
    const second = await repos.ensureWorktree(id, 'th_a');
    expect(second.path).toBe(first.path);
  });

  it('refuses a worktree before the clone exists, rather than making an empty one', async () => {
    const id = addRepo().id;
    await expect(repos.ensureWorktree(id, 'th_a')).rejects.toThrow(/cloning/i);
  });

  it('removes a worktree', async () => {
    const id = addRepo().id;
    await repos.clone(id);
    const wt = await repos.ensureWorktree(id, 'th_a');
    await repos.removeWorktree(id, 'th_a');
    expect(existsSync(wt.path)).toBe(false);
  });

  /* A folder deleted by hand must not wedge the thread forever. */
  it('recovers when a worktree directory was removed behind git’s back', async () => {
    const id = addRepo().id;
    await repos.clone(id);
    const wt = await repos.ensureWorktree(id, 'th_a');
    rmSync(wt.path, { recursive: true, force: true });
    const again = await repos.ensureWorktree(id, 'th_a');
    expect(existsSync(again.path)).toBe(true);
  });
});

describe('authedRemote', () => {
  it('puts the token in an https url', () => {
    expect(authedRemote('https://github.com/o/r.git', 'ghp_x')).toContain('x-access-token:ghp_x@');
  });
  it('leaves a url alone when there is no token', () => {
    expect(authedRemote('https://github.com/o/r.git', null)).toBe('https://github.com/o/r.git');
  });
  /* ssh has no place to put one, and silently returning a broken url would hang a clone. */
  it('leaves a non-https url alone', () => {
    expect(authedRemote('git@github.com:o/r.git', 'ghp_x')).toBe('git@github.com:o/r.git');
  });
});

describe('probing a remote before adding it', () => {
  /*
   * The add form assumed `main` and found out otherwise at clone time. A repo
   * whose default is `master` is the case that matters, so the origin here is
   * made with `master` on purpose.
   */
  it('reads the real default branch, without cloning anything', async () => {
    const origin = join(dir, 'origin-master');
    await git(['init', '-q', '-b', 'master', origin], { timeoutMs: 30_000 });
    writeFileSync(join(origin, 'a.txt'), 'a');
    const env = { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@e', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@e' };
    await git(['add', '-A'], { cwd: origin, env });
    await git(['commit', '-qm', 'x'], { cwd: origin, env });

    const out = await probeRemote(origin, null);
    expect(out).toMatchObject({ reachable: true, needsAuth: false, defaultBranch: 'master' });
    expect(existsSync(join(dir, 'repos'))).toBe(false);
  });

  it('says a missing repository needs access or does not exist, not a stack trace', async () => {
    const out = await probeRemote(join(dir, 'nothing-here'), null);
    expect(out.reachable).toBe(false);
    expect(out.message).not.toMatch(/^fatal/);
  });

  it.each([
    ['remote: Repository not found.\nfatal: repository ... not found', false, true, /private/i],
    ["fatal: could not read Username for 'https://github.com': terminal prompts disabled", false, true, /private/i],
    ['fatal: Authentication failed for ...', true, true, /token was refused/i],
    ["fatal: unable to access '...': Could not resolve host: githb.com", false, false, /can’t be found/],
  ])('reads %j', (stderr, hadToken, needsAuth, message) => {
    const out = classifyProbeFailure(stderr, false, hadToken);
    expect(out.needsAuth).toBe(needsAuth);
    expect(out.message).toMatch(message);
  });

  it('never repeats the token git was handed', async () => {
    const out = await probeRemote('https://127.0.0.1:1/acme/app.git', 'ghp_secretsecret');
    expect(JSON.stringify(out)).not.toContain('ghp_secretsecret');
  });
});

describe('cleanEnv', () => {
  it('drops the daemon’s own secrets', () => {
    process.env.HARNESS_VAULT_KEY = 'super-secret';
    process.env.SOME_API_KEY = 'also-secret';
    process.env.GITHUB_PERSONAL_ACCESS_TOKEN = 'tok';
    try {
      const env = cleanEnv();
      expect(env.HARNESS_VAULT_KEY).toBeUndefined();
      expect(env.SOME_API_KEY).toBeUndefined();
      expect(env.GITHUB_PERSONAL_ACCESS_TOKEN).toBeUndefined();
      // PATH has to survive or nothing runs.
      expect(env.PATH).toBeTruthy();
    } finally {
      delete process.env.HARNESS_VAULT_KEY;
      delete process.env.SOME_API_KEY;
      delete process.env.GITHUB_PERSONAL_ACCESS_TOKEN;
    }
  });
});

describe('the shell tool', () => {
  async function tool() {
    const repo = await repos.clone(addRepo().id);
    const wt = await repos.ensureWorktree(repo.id, 'th_a');
    return { spec: buildShellTool({ repo, cwd: wt.path, branch: wt.branch }), wt };
  }

  type ShellResult = {
    ok: boolean;
    exitCode: number | null;
    stdout: string;
    stderr: string;
    timedOut: boolean;
    truncated: boolean;
    cwd: string;
  };

  it('declares itself as shell, and as a write', async () => {
    const { spec } = await tool();
    expect(spec.kind).toBe('shell');
    expect(spec.readOnly).toBe(false);
  });

  /* Without this, one "always allow" authorises every future command. */
  it('targets the command, not the tool name', async () => {
    const { spec } = await tool();
    expect(spec.targetFor?.({ command: '  npm test  ' })).toBe('npm test');
  });

  it('runs a command and returns its output', async () => {
    const { spec } = await tool();
    const out = (await spec.handler({ command: 'echo hello' })) as ShellResult;
    expect(out.ok).toBe(true);
    expect(out.exitCode).toBe(0);
    expect(out.stdout.trim()).toBe('hello');
  });

  /*
   * A failing test suite is a SUCCESSFUL tool call reporting a failure. The
   * model has to be able to tell those apart, or it treats a red build as a
   * broken tool and tries something else.
   */
  it('reports a non-zero exit as ok:false with the code and stderr intact', async () => {
    const { spec } = await tool();
    const out = (await spec.handler({ command: 'echo boom >&2; exit 3' })) as ShellResult;
    expect(out.ok).toBe(false);
    expect(out.exitCode).toBe(3);
    expect(out.stderr).toContain('boom');
  });

  it('starts in the thread’s worktree', async () => {
    const { spec, wt } = await tool();
    const out = (await spec.handler({ command: 'pwd' })) as ShellResult;
    // macOS resolves /var through /private; compare the tail.
    expect(out.stdout.trim().endsWith(wt.path.replace(/^\/private/, ''))).toBe(true);
    expect(out.cwd).toBe(wt.path);
  });

  it('can see the repository it is checked out from', async () => {
    const { spec } = await tool();
    const out = (await spec.handler({ command: 'cat README.md' })) as ShellResult;
    expect(out.stdout).toContain('# origin');
  });

  it('supports pipes and && — the reason it uses a shell at all', async () => {
    const { spec } = await tool();
    const out = (await spec.handler({
      command: 'echo one && echo two | tr a-z A-Z',
    })) as ShellResult;
    expect(out.stdout).toContain('one');
    expect(out.stdout).toContain('TWO');
  });

  /*
   * A TIMEOUT HAS TO STOP THE COMMAND, NOT JUST GIVE UP ON IT.
   *
   * `child.kill()` signals the shell and not what the shell started. The orphan
   * holds the inherited pipe open, so `close` never fires and the call waits
   * for it anyway — measured at 5.0s for a 1s timeout before this was fixed.
   * The elapsed assertion is the test: without the process-group kill the
   * flags below are still correct and the call still takes five seconds.
   */
  it('kills the whole process tree when a command runs past its timeout', async () => {
    const { spec } = await tool();
    const t0 = Date.now();
    const out = (await spec.handler({ command: 'sleep 20', timeoutSeconds: 1 })) as ShellResult;
    const elapsed = Date.now() - t0;

    expect(out.timedOut).toBe(true);
    expect(out.ok).toBe(false);
    expect(elapsed).toBeLessThan(5_000);
  });

  /* The case that actually bites: a command whose CHILD is the thing hanging. */
  it('kills a hung grandchild, not just the shell', async () => {
    const { spec } = await tool();
    const t0 = Date.now();
    const out = (await spec.handler({
      command: 'sh -c "sleep 20" & wait',
      timeoutSeconds: 1,
    })) as ShellResult;

    expect(out.timedOut).toBe(true);
    expect(Date.now() - t0).toBeLessThan(5_000);
  });

  /*
   * The failure a model needs is at BOTH ends of a long log: the first error
   * near the top, the summary at the bottom. A plain head-truncation throws
   * away the half that says what happened.
   */
  it('keeps the head and the tail of a very long output', async () => {
    const { spec } = await tool();
    const out = (await spec.handler({
      command: 'i=0; while [ $i -lt 4000 ]; do echo "line $i ----------"; i=$((i+1)); done; echo FINAL',
    })) as ShellResult;
    expect(out.truncated).toBe(true);
    expect(out.stdout).toContain('line 0 ');
    expect(out.stdout).toContain('FINAL');
    expect(out.stdout).toContain('cut from the middle');
  });

  it('does not hand the daemon’s secrets to the command', async () => {
    process.env.HARNESS_VAULT_KEY = 'super-secret-value';
    try {
      const { spec } = await tool();
      const out = (await spec.handler({ command: 'echo "[$HARNESS_VAULT_KEY]"' })) as ShellResult;
      expect(out.stdout).not.toContain('super-secret-value');
      expect(out.stdout).toContain('[]');
    } finally {
      delete process.env.HARNESS_VAULT_KEY;
    }
  });

  it('refuses an empty command rather than running a shell with nothing in it', async () => {
    const { spec } = await tool();
    const out = (await spec.handler({ command: '   ' })) as { ok: boolean };
    expect(out.ok).toBe(false);
  });

  /* git is the point: a bot has to be able to commit what it changed. */
  it('can commit in its own worktree without touching another thread’s', async () => {
    const repo = await repos.clone(addRepo().id);
    const a = await repos.ensureWorktree(repo.id, 'th_a');
    const b = await repos.ensureWorktree(repo.id, 'th_b');
    const spec = buildShellTool({ repo, cwd: a.path, branch: a.branch });

    const out = (await spec.handler({
      command:
        'echo changed > value.txt && ' +
        'git -c user.email=t@e.com -c user.name=T commit -qam "change" && ' +
        'git rev-parse --abbrev-ref HEAD',
    })) as ShellResult;

    expect(out.ok).toBe(true);
    expect(out.stdout.trim()).toBe('lob/th_a');
    expect(readFileSync(join(b.path, 'value.txt'), 'utf8')).toBe('one\n');
  });
});

/**
 * The jail is actually reachable now.
 *
 * WHAT WAS WRONG, and it is the largest single thing in this area: `netjail.ts`
 * was complete and well tested -- including the `curl --noproxy '*'` bypass case
 * -- and was never called in production. `buildShellTool` only builds a jail when
 * `allowNetwork` is passed, and the one construction site in `orchestrator.ts`
 * did not pass it. So there was no egress allowlist on ANY platform, Linux
 * included, while `tasks/todo.md` ticked "Network policy per repo, defaulting to
 * deny, reusing the DomainPolicy shape" as done.
 *
 * These are about the SEAM rather than about bubblewrap: whether a configured
 * repo produces a jailed shell, and whether the three network states stay told
 * apart. `netjail.test.ts` owns whether the jail itself holds, and gates itself
 * on `haveBubblewrap()`.
 */
describe('what a .env file holds stays out of the output', () => {
  const PASSWORD = 'plum-otter-91';
  const ENV = `# our settings\nPORT=4100\nDATABASE_URL=postgres://lumen:${PASSWORD}@db.lumen.example/main\nPAY_KEY="pk-pretend-7Q2M"\nexport MAIL_FROM=hello@lumen.example\nDB_PASSWORD=postgres\n`;
  let cwd: string;
  let repo: ReturnType<typeof addRepo>;
  const sh = async (command: string) => {
    const tool = buildShellTool({ repo, cwd, branch: 'main' });
    return (await tool.handler({ command })) as { ok: boolean; stdout: string; stderr: string };
  };
  const leaks = (out: { stdout: string; stderr: string }) => ['plum-otter', 'pk-pretend', '7Q2M'].filter((x) => (out.stdout + out.stderr).includes(x));

  beforeEach(() => {
    repo = addRepo();
    cwd = join(dir, 'work');
    mkdirSync(join(cwd, 'src'), { recursive: true });
    writeFileSync(join(cwd, '.env'), ENV);
  });

  it('hides every value when the file is printed, and keeps the names', async () => {
    const out = await sh(process.platform === 'win32' ? 'type .env' : 'cat .env');
    expect(out.ok).toBe(true);
    expect(leaks(out)).toEqual([]);
    for (const name of ['PORT', 'DATABASE_URL', 'PAY_KEY', 'MAIL_FROM', 'DB_PASSWORD']) expect(out.stdout).toMatch(new RegExp(`${name}\\s*=\\s*\\[(hidden|redacted)\\]`));
    expect(out.stdout).toContain('# our settings');
    expect(out.stdout).not.toMatch(/4100|hello@lumen/);
  });

  it('hides a secret however the command came to print it', async () => {
    writeFileSync(join(cwd, 'src', 'show.mjs'), "import { readFileSync } from 'node:fs';\nconst t = readFileSync('.env', 'utf8');\nconst url = t.match(/postgres:.*/)[0];\nconsole.log('connecting to', url);\nconsole.error('bad password: ' + new URL(url).password);\nconsole.log(Buffer.from('pk-pretend-7Q2M').toString('base64'));\n");
    const out = await sh('node src/show.mjs');
    expect(out.ok).toBe(true);
    expect(leaks(out)).toEqual([]);
    expect(out.stdout).not.toContain(Buffer.from('pk-pretend-7Q2M').toString('base64'));
    expect(out.stdout).toContain('connecting to');
  });

  it('finds a file in a folder below, one the command writes, and one it deletes', async () => {
    mkdirSync(join(cwd, 'apps', 'web'), { recursive: true });
    writeFileSync(join(cwd, 'apps', 'web', '.env.local'), 'SESSION_SECRET=fig-harbor-63\n');
    writeFileSync(join(cwd, 'say.mjs'), "import { readFileSync, rmSync, writeFileSync } from 'node:fs';\nconsole.log(readFileSync('apps/web/.env.local', 'utf8'));\nrmSync('apps/web/.env.local');\nwriteFileSync('.env.test', 'API_TOKEN=moss-lantern-20\\n');\nconsole.log('made moss-lantern-20');\n");
    const out = await sh('node say.mjs');
    expect(out.ok).toBe(true);
    expect(out.stdout).not.toMatch(/fig-harbor|moss-lantern/);
  });

  it.skipIf(process.platform === 'win32')('hides one outside the working copy that the command names', async () => {
    const other = join(dir, 'other');
    mkdirSync(other);
    writeFileSync(join(other, '.env'), ENV);
    for (const command of [`cat ${other}/.env`, `cd ${other} && cat .env`, 'cd .. && cat other/.env', 'grep -rn PAY_KEY ../other/.env']) expect(leaks(await sh(command)), command).toEqual([]);
  });

  it('leaves ordinary output alone', async () => {
    writeFileSync(join(cwd, '.env.example'), 'PAY_KEY=your-key-here1\n');
    writeFileSync(join(cwd, 'log.mjs'), "console.log('postgres is up on 4100, PORT=41000, key: none');\nconsole.log('const url = process.env.DATABASE_URL;');\nconsole.log('PAY_KEY=your-key-here1');\n");
    const out = await sh('node log.mjs');
    expect(out.stdout.trim().split(/\r?\n/)).toEqual(['postgres is up on 4100, PORT=41000, key: none', 'const url = process.env.DATABASE_URL;', 'PAY_KEY=your-key-here1']);
  });

  it('hides an everyday password where it is said to be one, and nowhere else', async () => {
    writeFileSync(join(cwd, 'say.mjs'), "const p = 'postgres';\nconsole.log('password: ' + p);\nconsole.log(JSON.stringify({ dbPassword: p, user: p }));\nconsole.log('psql --password=' + p + ' -U ' + p);\nconsole.log('the password is ' + p);\nconsole.log('postgres is up, 3 passed');\n");
    const out = (await sh('node say.mjs')).stdout.trim().split(/\r?\n/);
    expect(out[0]).toBe('password: [hidden]');
    expect(out[1]).toMatch(/^\{"dbPassword":"\[(hidden|redacted)\]","user":"postgres"\}$/);
    expect(out[2]).toBe('psql --password=[hidden] -U postgres');
    expect(out[3]).toBe('the password is [hidden]');
    expect(out[4]).toBe('postgres is up, 3 passed');
  });

  it('hides one that was taken apart or written another way', async () => {
    writeFileSync(
      join(cwd, 'say.mjs'),
      [
        `const v = '${PASSWORD}';`,
        'const b = Buffer.from(v);',
        "const hex = b.toString('hex');",
        'const ways = {',
        "  spaced: [...v].join(' '), lines: [...v].join('\\n'), list: JSON.stringify([...v], null, 2), upper: v.toUpperCase(), backwards: [...v].reverse().join('-'),",
        "  hex: hex.match(/../g).join(' '), escaped: hex.match(/../g).map((x) => '\\\\x' + x).join(''), codes: [...b].join(', '), folded: b.toString('base64').match(/.{1,6}/g).join('\\n'),",
        '};',
        "const all = Buffer.from('DATABASE=' + v + ' and then more');",
        "const rows = []; for (let i = 0; i < all.length; i += 16) { const r = all.subarray(i, i + 16); rows.push(i.toString(16).padStart(8, '0') + ': ' + r.toString('hex').match(/.{1,4}/g).join(' ').padEnd(39) + '  ' + r.toString('latin1')); }",
        "ways.dump = rows.join('\\n');",
        'console.log(ways[process.argv[2]]);',
      ].join('\n'),
    );
    for (const way of ['spaced', 'lines', 'list', 'upper', 'backwards', 'hex', 'escaped', 'codes', 'folded', 'dump']) {
      const out = await sh(`node say.mjs ${way}`);
      expect(out.ok, way).toBe(true);
      expect(out.stdout, way).toContain('[redacted]');
      expect(out.stdout.replace(/[^a-z0-9]/gi, '').toLowerCase(), way).not.toMatch(/plumotter|19rettomulp|706c756d2d6f74746572|cGx1bS1vdHRlci/i);
    }
  });

  it('hides one that was compressed, encoded twice, or shifted', async () => {
    writeFileSync(
      join(cwd, 'say.mjs'),
      [
        "import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib';",
        `const text = 'DATABASE=${PASSWORD} and then more';`,
        "const twice = Buffer.from(Buffer.from(text).toString('base64')).toString('base64');",
        'const ways = {',
        "  gzip: gzipSync(text).toString('base64'), folded: gzipSync(text).toString('base64').match(/.{1,20}/g).join('\\n'), deflate: deflateSync(text).toString('hex'),",
        "  brotli: brotliCompressSync(text).toString('base64url'), twice, thrice: gzipSync(twice).toString('base64'),",
        "  shifted: text.replace(/[a-z]/gi, (c) => String.fromCharCode((c <= 'Z' ? 65 : 97) + ((c.charCodeAt(0) - (c <= 'Z' ? 65 : 97) + 13) % 26))),",
        '};',
        "console.log('here: ' + ways[process.argv[2]]);",
      ].join('\n'),
    );
    for (const way of ['gzip', 'folded', 'deflate', 'brotli', 'twice', 'thrice', 'shifted']) {
      const out = await sh(`node say.mjs ${way}`);
      expect(out.ok, way).toBe(true);
      expect(out.stdout, way).toMatch(/^here: .*\[redacted\]/);
    }
  });

  it('hides one that was cut up', async () => {
    writeFileSync(join(cwd, 'cut.mjs'), "import { readFileSync } from 'node:fs';\nconst p = new URL(readFileSync(process.argv[2] ?? '.en' + 'v', 'utf8').match(/postgres:.*/)[0]).password;\nconsole.log('first', p.slice(0, 7));\nif (!process.argv[2]) console.log('second', p.slice(7));\n");
    expect((await sh('node cut.mjs .env')).stdout.trim()).toBe('first [redacted]');
    expect((await sh('node cut.mjs')).stdout.trim().split(/\r?\n/)).toEqual(['first [redacted]', 'second [redacted]']);
  });

  it('hides a settings file that a command encrypted', () => {
    const blob = 'U2FsdGVkX19hYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5eg==';
    expect(shapeScrubber([PASSWORD], 'openssl enc -aes-256-cbc -a -in .env -k x')(blob)).toBe('[redacted]');
    expect(shapeScrubber([PASSWORD], 'openssl enc -aes-256-cbc -a -in notes.txt -k x')(blob)).toBe(blob);
  });

  it('leaves ordinary words, hashes and encoded text alone, and stays quick', () => {
    const hide = shapeScrubber(['development-key-1', PASSWORD], 'pnpm test');
    const text = `development build, plum jam, otter\nsha512-${Buffer.from('a perfectly ordinary package hash, sixty-four long.').toString('base64')}\n9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08`;
    expect(hide(text)).toBe(text);
    const lock = Array.from({ length: 3500 }, (_, i) => `"pkg-${i}": "sha512-${Buffer.from(`hash ${i} `.repeat(6)).toString('base64')}"`).join('\n');
    const started = Date.now();
    expect(hide(lock)).toBe(lock);
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it('hides an everyday password in what an agent says or posts, and not in what it reads', () => {
    forgetSecretsForRedaction();
    rememberProjectSecrets(cwd);
    expect(redactReply('Log in as postgres. The password is postgres.')).toBe('Log in as postgres. The password is [redacted].');
    expect(redactKnown('DB_PASSWORD=postgres')).toBe('DB_PASSWORD=[redacted]');
    expect(redact('POSTGRES_PASSWORD: postgres')).toBe('POSTGRES_PASSWORD: postgres');
    forgetSecretsForRedaction();
  });

  it('knows when a command or a read is about a settings file', () => {
    for (const t of ['cat .env', 'grep KEY ../api/.env.local', 'source .env && npm start', '/work/app/production.env']) expect(touchesSettingsFile(t), t).toBe(true);
    for (const t of ['npm test', 'cat src/env.ts', 'echo environment']) expect(touchesSettingsFile(t), t).toBe(false);
  });

  it('leaves other dumps, codes and long output alone, and stays quick', async () => {
    writeFileSync(join(cwd, 'say.mjs'), "console.log('00000000: 6865 6c6c 6f20 776f 726c 6421 2121 2121  hello world!!!!!');\nconsole.log([1, 2, 3, 112, 108, 117].join(', '));\nfor (let i = 0; i < 12000; i += 1) console.log('p-l-u-m ' + '-'.repeat(60) + i);\n");
    const started = Date.now();
    const out = await sh('node say.mjs');
    expect(out.stdout).toContain('6865 6c6c');
    expect(out.stdout).toContain('1, 2, 3, 112, 108, 117');
    expect(out.stdout).not.toContain('[redacted]');
    expect(Date.now() - started).toBeLessThan(8000);
  });

  it('is hidden from then on in everything the app writes, whichever agent read it', () => {
    forgetSecretsForRedaction();
    expect(redact(`the password is ${PASSWORD}`)).toContain(PASSWORD);
    rememberProjectSecrets(cwd);
    expect(redact(`the password is ${PASSWORD}, on port 4100, for postgres`)).toBe('the password is [redacted], on port 4100, for postgres');
    expect(redactKnown(`Use ${PASSWORD} with card 4242 4242 4242 4242`)).toBe('Use [redacted] with card 4242 4242 4242 4242');
    forgetSecretsForRedaction();
  });

  it('hides nothing but the file’s own values from the person’s project: the file is not changed', async () => {
    await sh('git status');
    expect(readFileSync(join(cwd, '.env'), 'utf8')).toBe(ENV);
  });
});

describe('a repo’s network policy reaches the shell', () => {
  async function built(allowNetwork?: readonly string[]) {
    const repo = await repos.clone(addRepo().id);
    const wt = await repos.ensureWorktree(repo.id, 'th_net');
    return buildShellTool({
      repo,
      cwd: wt.path,
      branch: wt.branch,
      ...(allowNetwork ? { allowNetwork } : {}),
    });
  }

  it('reports `open` when the repo has no allowlist', async () => {
    /* `undefined`, not `[]`. Null on the repo means no jail, and the
       orchestrator spreads nothing in that case. */
    const tool = await built();
    const out = (await tool.handler({ command: 'echo hi' })) as { network?: string };
    expect(out.network).toBe('open');
  });

  it('does not report `open` once an allowlist is configured', async () => {
    /*
     * The distinction that matters on most installs. With an allowlist set, the
     * answer is `allowlist` where bubblewrap exists and `unavailable` where it
     * does not -- and `unavailable` is an honest "you asked for a boundary and
     * this machine cannot build one", which is Windows, macOS, and a Linux
     * without bwrap. What it must never be is `open`, which would say no
     * boundary was asked for.
     */
    const tool = await built(['registry.npmjs.org:443']);
    const out = (await tool.handler({ command: 'echo hi' })) as { network?: string };
    expect(out.network).not.toBe('open');
    expect(['allowlist', 'unavailable']).toContain(out.network);
  });

  it('a new repo starts jailed, with the registries a build needs', () => {
    /*
     * A jail that starts empty is a repo whose first `npm install` fails, so the
     * first thing anybody does is switch it off -- and a control everybody
     * switches off is worse than none, because the setting then reads as
     * optional.
     */
    const store = openStore({ file: ':memory:', workspaceName: 'Test' });
    const made = store.repos.create({
      name: 'fresh',
      remoteUrl: 'https://github.com/acme/api.git',
    });
    expect(made.networkAllow).toEqual([...DEFAULT_SHELL_NETWORK_ALLOW]);
    expect(made.networkAllow).toContain('registry.npmjs.org:443');
  });

  it('respects an explicit null, rather than defaulting over it', () => {
    /* A caller saying "no jail" is making a choice, and `??` would overrule it
       silently. */
    const store = openStore({ file: ':memory:', workspaceName: 'Test' });
    const made = store.repos.create({
      name: 'unjailed',
      remoteUrl: 'https://github.com/acme/api.git',
      networkAllow: null,
    });
    expect(made.networkAllow).toBeNull();
  });

  it('keeps an empty allowlist distinct from no allowlist across a round trip', () => {
    /*
     * `[]` is a jail that permits nothing; `null` is no jail. Collapsing them in
     * the row mapping would turn a repo somebody deliberately unjailed into one
     * whose every command fails -- which reads as a network outage rather than a
     * policy, and is how `allowNetwork` came to have no producer in the first
     * place.
     */
    const store = openStore({ file: ':memory:', workspaceName: 'Test' });
    const made = store.repos.create({
      name: 'locked',
      remoteUrl: 'https://github.com/acme/api.git',
      networkAllow: [],
    });
    expect(store.repos.get(made.id)?.networkAllow).toEqual([]);

    const open = store.repos.update(made.id, { networkAllow: null });
    expect(open.networkAllow).toBeNull();
    expect(store.repos.get(made.id)?.networkAllow).toBeNull();
  });
});

/*
 * WHAT THE SHELL'S CARD SAYS.
 *
 * The description tells the model its `why` is "Shown to the person" and that
 * "they see the exact command". Until these hooks existed neither was true on
 * the Gateway: the heading read "Run shell" and the body was the JSON
 * arguments. These pin both promises, and that the target -- the key "always
 * allow" is minted on -- did not move.
 */
describe('the shell’s approval card', () => {
  const spec = () =>
    buildShellTool({
      repo: store.repos.create({ name: 'app', remoteUrl: originDir, defaultBranch: 'main' }),
      cwd: dir,
      branch: 'lob/th_a',
    });

  it('leads with the why and shows the command exactly as it will run', async () => {
    const s = spec();
    const args = {
      command: '  git push -u origin lob/th_a ',
      why: 'Push the branch so you can open the pull request',
    };
    expect(s.intentionFor!(args)).toBe('Push the branch so you can open the pull request');
    expect(await s.detailFor!(args)).toBe('git push -u origin lob/th_a');
    // Unchanged: the rule key is still the trimmed command.
    expect(s.targetFor!(args)).toBe('git push -u origin lob/th_a');
  });

  it('says "Run a command" without a why, and keeps a long one to a line', () => {
    const s = spec();
    expect(s.intentionFor!({ command: 'ls' })).toBe('Run a command');
    expect(s.intentionFor!({ command: 'ls', why: '   ' })).toBe('Run a command');
    const long = s.intentionFor!({ command: 'ls', why: `see\n${'x'.repeat(300)}` });
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long).not.toContain('\n');
  });

  it('points the model at edit_file and write_file for changing files', () => {
    expect(spec().description).toMatch(/edit_file or write_file/);
  });
});
