import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { ADAPTERS } from './acpAdapters.js';
import type { AcpAgentLaunch } from './acp.js';
import { OutsideAgentCatalog } from './acpAgents.js';
import { resolveCopilotCli } from './copilot.js';
import { catchPage, isPageOf } from './loginPage.js';
import { ClaudeProgram, CodexProgram, copilotExe, CopilotProgram, GrokProgram, KimiProgram, kimiRegion, type LoginStep } from './planPrograms.js';

const posixOnly = it.skipIf(process.platform === 'win32');

/** A program that does what `body` says, run the way the real one is. */
function program(body: string): { launch: AcpAgentLaunch; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'plan-program-'));
  const path = join(dir, 'program');
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return { launch: { id: 'x', name: 'X', command: path, args: [] }, dir };
}

describe('the log-in page is found out, so LobstackOS can show it', () => {
  posixOnly('Claude Code hands its page over instead of opening another browser', async () => {
    const { launch, dir } = program('"$BROWSER" "https://claude.com/cai/oauth/authorize?a=1&redirect_uri=http%3A%2F%2Flocalhost%3A1%2Fcallback&b=2"; sleep 0.4; exit 0');
    const steps: LoginStep[] = [];
    await new ClaudeProgram({ launch: async () => launch, env: process.env, workDir: join(dir, 'work') }).login((s) => steps.push(s), new AbortController().signal);
    expect(steps).toEqual([
      { url: null, code: null },
      { url: 'https://claude.com/cai/oauth/authorize?a=1&redirect_uri=http%3A%2F%2Flocalhost%3A1%2Fcallback&b=2', code: null },
    ]);
    expect(readdirSync(join(dir, 'work')), 'the address is gone once it is read').toEqual([]);
  });

  posixOnly('from another computer, Claude Code gives a page that ends with a code, and gets the code back', async () => {
    const { launch, dir } = program(`[ "$2 $3 $4" = "auth login --claudeai" ] || exit 3
printf 'Opening browser to sign in…\\nIf the browser didn’t open, visit: https://claude.ai/oauth/authorize?code=true&a=1\\n'
printf 'Paste code here if prompted > '
read code; [ "$code" = short ] && { printf "That doesn't look like the full code. Copy all of it, including the # in the middle.\\\\n"; read code; }; echo "$code" > "$HOME/code"; [ "$code" = "abc#def" ] || { echo "That code wasn't accepted" >&2; exit 1; }`);
    const env = { ...process.env, HOME: dir };
    const go = async (...codes: string[]): Promise<LoginStep[]> => {
      const steps: LoginStep[] = [];
      await new ClaudeProgram({ launch: async () => launch, env, workDir: join(dir, 'work') }).login((s) => steps.push(s), new AbortController().signal, { away: true, code: async () => codes.shift()! });
      return steps;
    };
    expect(await go('abc# def')).toEqual([
      { url: null, code: null },
      { url: 'https://claude.ai/oauth/authorize?code=true&a=1', code: null, paste: true },
    ]);
    expect(readFileSync(join(dir, 'code'), 'utf8').trim()).toBe('abc#def');
    /* Half a code: it says so and waits for the rest, and isn't started again. */
    expect((await go('short', 'abc#def')).slice(1)).toEqual([
      { url: 'https://claude.ai/oauth/authorize?code=true&a=1', code: null, paste: true },
      { url: 'https://claude.ai/oauth/authorize?code=true&a=1', code: null, paste: true, note: expect.stringContaining('isn’t the whole code') },
    ]);
    await expect(go('nope')).rejects.toThrow('Claude didn’t accept that code');
  });

  posixOnly('from another computer, Codex gives a code to type on its page', async () => {
    const { launch } = program(`while read line; do
  id=$(echo "$line" | sed -n 's/.*"id":\\([0-9]*\\).*/\\1/p')
  case "$line" in
    *account/login/start*) echo "$line" | grep -q chatgptDeviceCode || exit 3
      echo "{\\"id\\":$id,\\"result\\":{\\"type\\":\\"chatgptDeviceCode\\",\\"loginId\\":\\"l1\\",\\"verificationUrl\\":\\"https://auth.openai.com/codex/device\\",\\"userCode\\":\\"ABCD-12345\\"}}"
      echo '{"method":"account/login/completed","params":{"loginId":"l1","success":true,"error":null}}' ;;
    *) [ -n "$id" ] && echo "{\\"id\\":$id,\\"result\\":{}}" ;;
  esac
done`);
    const steps: LoginStep[] = [];
    await new CodexProgram({ launch: async () => ({ ...launch, program: launch.command }), env: process.env }).login((s) => steps.push(s), new AbortController().signal, { away: true, code: () => new Promise(() => undefined) });
    expect(steps.at(-1)).toEqual({ url: 'https://auth.openai.com/codex/device', code: 'ABCD-12345' });
  });

  posixOnly('a page that isn’t the company’s own is never shown, and the login starts again in the person’s browser', async () => {
    const { launch, dir } = program(`echo "\${BROWSER:-none}" >> "$HOME/runs"; [ -n "$LOBSTACK_PAGE_FILE" ] && { "$BROWSER" "https://claude.ai.example.com/login"; exec sleep 30; }; exit 0`);
    const steps: LoginStep[] = [];
    const env = { ...process.env, HOME: dir, BROWSER: 'theirs' };
    await new ClaudeProgram({ launch: async () => launch, env, workDir: join(dir, 'work') }).login((s) => steps.push(s), new AbortController().signal);
    expect(steps).toEqual([{ url: null, code: null }]);
    const runs = readFileSync(join(dir, 'runs'), 'utf8').trim().split('\n');
    expect(runs).toHaveLength(2);
    expect(runs[1]).toBe('theirs');
  });

  posixOnly('a program that opens nothing is started again with the person’s browser', async () => {
    const { launch, dir } = program('[ -n "$LOBSTACK_PAGE_FILE" ] && exec sleep 30; echo ok; exit 0');
    await new ClaudeProgram({ launch: async () => launch, env: process.env, workDir: join(dir, 'work'), pageMs: 300 }).login(() => undefined, new AbortController().signal);
  });

  posixOnly('cancelling stops it, and it isn’t started again', async () => {
    const { launch, dir } = program('echo run >> "$HOME/runs"; sleep 30; true');
    const c = new AbortController();
    const done = new ClaudeProgram({ launch: async () => launch, env: { ...process.env, HOME: dir }, workDir: join(dir, 'work') }).login(() => undefined, c.signal);
    setTimeout(() => c.abort(), 300);
    const at = Date.now();
    await done;
    expect(Date.now() - at, 'what it started is ended with it').toBeLessThan(5_000);
    expect(readFileSync(join(dir, 'runs'), 'utf8').trim()).toBe('run');
  });

  posixOnly('a login that fails says why, once', async () => {
    const { launch, dir } = program('echo run >> "$HOME/runs"; echo "You are offline" >&2; exit 1');
    await expect(new ClaudeProgram({ launch: async () => launch, env: { ...process.env, HOME: dir }, workDir: join(dir, 'work') }).login(() => undefined, new AbortController().signal)).rejects.toThrow('You are offline');
    expect(readFileSync(join(dir, 'runs'), 'utf8').trim()).toBe('run');
  });

  posixOnly('Copilot is asked for its code, and only GitHub’s page is passed on', async () => {
    const { launch } = program('[ "$2" = "--device-code" ] || exit 3; echo "Go to https://github.com/login/device and enter ABCD-1234"; sleep 0.2; exit 0');
    const steps: LoginStep[] = [];
    await new CopilotProgram({ launch: async () => ({ ...launch, program: launch.command }), env: process.env }).login((s) => steps.push(s), new AbortController().signal);
    expect(steps.at(-1)).toEqual({ url: 'https://github.com/login/device', code: 'ABCD-1234' });
  });

  posixOnly('Grok’s page comes with its code, and a browser of the person’s is never opened too', async () => {
    const { launch, dir } = program(`[ "$1 $2" = "login --device-auth" ] || exit 3
printf 'To sign in, open this URL in your browser:\\n\\n  https://accounts.x.ai/oauth2/device?user_code=ABCD-1234\\n\\nConfirm this code in your browser:\\n\\n  \\033[1mABCD-1234\\033[0m\\n\\n'
"$BROWSER" "https://accounts.x.ai/oauth2/device?user_code=ABCD-1234"; sleep 0.3; exit 0`);
    const steps: LoginStep[] = [];
    await new GrokProgram({ launch: async () => ({ ...launch, program: launch.command }), env: process.env, workDir: join(dir, 'work') }).login((s) => steps.push(s), new AbortController().signal);
    expect(steps).toEqual([
      { url: null, code: null },
      { url: 'https://accounts.x.ai/oauth2/device?user_code=ABCD-1234', code: 'ABCD-1234' },
    ]);
  });

  posixOnly('Kimi Code’s page comes with its code, and nothing it could open a browser with is left to find', async () => {
    const { launch, dir } = program(`echo "[$*] [$PATH]" > "$HOME/ran"
echo 'Opening browser for Kimi device login: https://www.kimi.ai/code/authorize_device?user_code=ABCD-1234' >&2
echo 'If the browser did not open, paste the URL above and enter code: ABCD-1234' >&2
echo 'Code expires in 1800s.' >&2`);
    const steps: LoginStep[] = [];
    const ours = { ...launch, install: { sizeMb: 58, what: 'it', run: async () => undefined } };
    const env = { ...process.env, HOME: dir };
    await new KimiProgram({ launch: async () => ours, env, workDir: join(dir, 'work') }).login((s) => steps.push(s), new AbortController().signal);
    expect(steps).toEqual([
      { url: null, code: null },
      { url: 'https://www.kimi.ai/code/authorize_device?user_code=ABCD-1234', code: 'ABCD-1234' },
    ]);
    expect(readFileSync(join(dir, 'ran'), 'utf8').trim()).toMatch(/^\[login --region (?:global|mainland-cn)\] \[(?!.*bin:.*bin:.*bin)/);
    expect([kimiRegion('America/Chicago'), kimiRegion('Europe/Berlin'), kimiRegion('Asia/Shanghai')]).toEqual(['global', 'global', 'mainland-cn']);
    /* Their own copy may need PATH to start. */
    await new KimiProgram({ launch: async () => launch, env, workDir: join(dir, 'work') }).login(() => undefined, new AbortController().signal);
    expect(readFileSync(join(dir, 'ran'), 'utf8')).toMatch(/^\[login\] /);
    expect(readFileSync(join(dir, 'ran'), 'utf8')).toContain(process.env.PATH!.split(':')[0]!);
  });

  it('on Windows, only when Lobstack’s own program is there to stand in', () => {
    expect(catchPage({}, tmpdir(), 'win32')).toBeNull();
    const c = catchPage({ HARNESS_PAGE_CATCHER: 'C:\\Program Files\\Lobstack\\harness-desktop.exe' }, mkdtempSync(join(tmpdir(), 'c-')), 'win32')!;
    expect(c.env['BROWSER']).toBe('C:\\Program Files\\Lobstack\\harness-desktop.exe');
    expect(existsSync(c.env['LOBSTACK_PAGE_FILE']!)).toBe(true);
    c.end();
    expect(existsSync(c.env['LOBSTACK_PAGE_FILE']!)).toBe(false);
  });

  it('knows a company’s page from one that only looks like it', () => {
    const ok = (u: string): boolean => isPageOf(u, ['claude.ai', 'github.com']);
    expect(ok('https://claude.ai/x')).toBe(true);
    expect(ok('https://www.claude.ai/x')).toBe(true);
    for (const no of ['http://claude.ai/x', 'https://claude.ai.example.com/', 'https://notclaude.ai/', 'https://claude.ai@example.com/', 'javascript:1', '']) expect(ok(no), no).toBe(false);
  });
});

describe('the Copilot Lobstack can talk to', () => {
  const exe = process.platform === 'win32' ? 'copilot.exe' : 'copilot';
  const pkg = `@github/copilot-${process.platform}-${process.arch}`;
  const put = (dir: string, version: string): string => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, exe), '');
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version }));
    return join(dir, exe);
  };
  const theirs = (prefix: string, version: string): string => put(join(prefix, 'lib', 'node_modules', '@github', 'copilot', 'node_modules', ...pkg.split('/')), version);

  it('their own copy is used when the SDK can talk to it, and passed over when it is newer', () => {
    const prefix = mkdtempSync(join(tmpdir(), 'npm-'));
    const found = (version: string): boolean => {
      const at = theirs(prefix, version);
      return resolveCopilotCli({ npm_config_prefix: prefix, PATH: '' }) === at;
    };
    expect(found('1.0.129')).toBe(false);
    expect(found('2.0.0')).toBe(false);
    expect(found('1.0.99')).toBe(true);
    expect(found(ADAPTERS['copilot']!.version)).toBe(true);
  });

  it('Lobstack’s own goes first', () => {
    const prefix = mkdtempSync(join(tmpdir(), 'npm-'));
    theirs(prefix, '1.0.99');
    const persist = mkdtempSync(join(tmpdir(), 'persist-'));
    const ours = put(join(persist, 'acp-adapters', `copilot-${ADAPTERS['copilot']!.version}`, 'node_modules', ...pkg.split('/')), ADAPTERS['copilot']!.version);
    expect(resolveCopilotCli({ npm_config_prefix: prefix, PATH: '' }, persist)).toBe(ours);
  });

  posixOnly('is the one that is started, whatever is on PATH', async () => {
    const bin = mkdtempSync(join(tmpdir(), 'bin-'));
    for (const n of ['copilot', 'npm']) {
      writeFileSync(join(bin, n), '#!/bin/sh\necho 9.9.9\n');
      chmodSync(join(bin, n), 0o755);
    }
    const l = (await new OutsideAgentCatalog({ env: { PATH: bin }, adapterDir: join(bin, 'adapters') }).launches()).find((a) => a.id === 'copilot')!;
    expect(l).toMatchObject({ installed: false, install: { what: `@github/copilot@${ADAPTERS['copilot']!.version}` } });
  });
});

it('Copilot’s own .exe is found behind what npm installs, and nothing else is taken for it', () => {
  const root = mkdtempSync(join(tmpdir(), 'cp-'));
  const script = join(root, 'node_modules', '@github', 'copilot', 'npm-loader.js');
  const exe = join(root, 'node_modules', '@github', 'copilot-win32-x64', 'copilot.exe');
  mkdirSync(dirname(exe), { recursive: true });
  expect(copilotExe({ command: 'node', programArgs: [script] }, 'x64')).toBeNull();
  writeFileSync(exe, '');
  expect(copilotExe({ command: 'node', programArgs: [script] }, 'x64')).toBe(exe);
  expect(copilotExe({ command: 'node', program: exe, programArgs: [] }, 'x64')).toBe(exe);
  expect(copilotExe({ command: 'node', programArgs: ['other.js'] }, 'x64')).toBeNull();
});
