#!/usr/bin/env node
/**
 * Install the finished app the way a person does, open it, and see that it works.
 *
 *   node scripts/try-installed.mjs --out=pictures [--signed]
 *
 * Everything else tests the code. This tests the thing people download: 0.11.15
 * passed every test, was signed, and didn't start on anybody's computer (#205).
 *
 * Windows: a fresh install, opened twice; then the newest released version with
 * something in it, updated to this one while it is running, which is what the
 * updater does. The second half is where the data folder gets its new name.
 * Mac: the app out of its disk image, and what Gatekeeper says about it.
 *
 * It clears Lobstack's own folders between the two, so it only runs where it is
 * told the computer is a throwaway one (CI, or --throwaway).
 */
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLE = join(ROOT, 'apps/desktop/src-tauri/target/release/bundle');
const VERSION = JSON.parse(readFileSync(join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8')).version;
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const OUT = resolve(arg('out') ?? 'installed-app');
const HEALTH = 'http://127.0.0.1:8787';
const START_MS = 120_000;
const win = process.platform === 'win32';

if (!process.env.CI && !process.argv.includes('--throwaway')) {
  console.error('This installs and removes Lobstack, and clears its folders. Pass --throwaway on a computer where that is fine.');
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });

const say = (text) => console.log(`  ${text}`);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 300_000, ...opts });
  if (r.status !== 0 && !opts.may) throw new Error(`${cmd} ${args.join(' ')} ended with ${r.status ?? r.error?.message}\n${r.stdout ?? ''}${r.stderr ?? ''}`);
  return `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
}
async function until(what, ms, look) {
  const end = Date.now() + ms;
  let last = null;
  while (Date.now() < end) {
    try {
      const got = await look();
      if (got) return got;
    } catch (err) {
      last = err;
    }
    await wait(500);
  }
  throw new Error(`Waited ${ms / 1000} seconds for ${what}${last ? ` (${last.message})` : ''}`);
}
const health = async () => {
  const res = await fetch(`${HEALTH}/healthz`, { signal: AbortSignal.timeout(2_000) });
  return res.ok ? res.json() : null;
};
const down = () => until('Lobstack to stop', 30_000, async () => !(await health().catch(() => null)));

const DATA = win ? process.env.APPDATA : join(homedir(), 'Library', 'Application Support');
const NEW = join(DATA, 'LobstackOS');
const OLD = join(DATA, 'agent-harness');
function clear() {
  /* The old name may be a link: that goes without what it leads to. */
  for (const dir of [OLD, NEW]) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
/** What the app wrote down, when something went wrong. */
function logs() {
  for (const dir of [NEW, OLD]) {
    const at = join(dir, 'logs');
    if (!existsSync(at)) continue;
    for (const f of readdirSync(at)) {
      try {
        console.log(`\n--- ${join(at, f)}\n${readFileSync(join(at, f), 'utf8').slice(-4_000).replace(/([?#&](?:token|key)=)[^\s&"]+/gi, '$1…')}`);
      } catch {
        /* a folder, or held open */
      }
    }
  }
}

/* ---------------- the window (Windows: its own page, through WebView2) ---------------- */

const DEBUG_PORT = 9333;
async function page(expression, shot) {
  const list = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`, { signal: AbortSignal.timeout(3_000) })).json();
  const target = list.find((t) => t.type === 'page' && !/^about:|^devtools/.test(t.url));
  if (!target) return null;
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = () => no(new Error('the window did not answer')))));
  let n = 0;
  const ask = (method, params) =>
    new Promise((ok, no) => {
      const id = (n += 1);
      const timer = setTimeout(() => no(new Error(`${method} took too long`)), 15_000);
      const hear = (e) => {
        const m = JSON.parse(e.data);
        if (m.id !== id) return;
        clearTimeout(timer);
        ws.removeEventListener('message', hear);
        m.error ? no(new Error(m.error.message)) : ok(m.result);
      };
      ws.addEventListener('message', hear);
      ws.send(JSON.stringify({ id, method, params }));
    });
  try {
    const { result } = await ask('Runtime.evaluate', { expression, returnByValue: true });
    if (shot) writeFileSync(join(OUT, `${shot}.png`), Buffer.from((await ask('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    return result.value;
  } finally {
    ws.close();
  }
}
/** How many times a window has told the service that a person can use it. It says so only once the desktop is drawn and has its agents. */
function usable() {
  const at = join(existsSync(NEW) ? NEW : OLD, 'logs', 'daemon.log');
  return existsSync(at) ? readFileSync(at, 'utf8').split('launch, to a usable window').length - 1 : 0;
}
/** A picture of the whole screen, for a window nobody can look inside. */
function screen(shot) {
  const file = join(OUT, `${shot}-screen.png`).replace(/'/g, "''");
  const said = run('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $i.Save('${file}')`], { may: true });
  if (said) say(`no picture of the screen: ${said.slice(0, 200)}`);
}
/** The desktop is up: the window says a person can use it, and nothing it shows says it couldn't start. */
async function working(shot, before, mine = true) {
  await until('the window to say it can be used', 90_000, () => usable() > before);
  say('the window says it can be used');
  await wait(3_000);
  screen(shot);
  const inside = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`, { signal: AbortSignal.timeout(3_000) }).then((r) => r.ok, () => false);
  if (!inside) return void say('its page can’t be read from here, so the picture is what there is to look at');
  const text = await until('the desktop to draw', 60_000, async () => {
    const seen = await page(`(() => { const t = document.body.innerText.trim(); return document.querySelector('.lobos') && t.length > 40 && !/^(Starting|Opening|Connecting)/i.test(t) ? t : null; })()`);
    return seen;
  });
  await wait(3_000);
  const now = (await page('document.body.innerText', shot)) ?? text;
  if (mine) {
    /* It opens over the whole screen, taskbar and all, with nothing left bare. */
    const size = await page('[innerWidth, innerHeight, screen.width, screen.height].join(" ")');
    const [w, h, sw, sh] = size.split(' ').map(Number);
    if (w !== sw || h !== sh) throw new Error(`It should fill the screen, ${sw} by ${sh}, and its page is ${w} by ${h}`);
    say(`it fills the screen, ${sw} by ${sh}`);
  }
  if (/didn’t start|did not start|can’t be reached|stopped answering|would not open/i.test(now)) throw new Error(`The window says it isn’t working:\n${now.slice(0, 800)}`);
  say(`the window shows: ${now.replace(/\s+/g, ' ').slice(0, 160)}`);
}

/* ---------------- Windows ---------------- */

const UNINSTALL = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Lobstack';
function where() {
  const said = run('reg', ['query', UNINSTALL, '/v', 'InstallLocation'], { may: true });
  const dir = /InstallLocation\s+REG_SZ\s+(.+)/.exec(said)?.[1]?.trim().replace(/^"|"$/g, '');
  if (!dir) throw new Error(`Windows has no installed Lobstack: ${said}`);
  const exe = readdirSync(dir).find((f) => /^(lobstack|harness-desktop)\.exe$/i.test(f));
  if (!exe) throw new Error(`${dir} has no program in it: ${readdirSync(dir).join(', ')}`);
  return { dir, exe: join(dir, exe) };
}
/* WebView2 reads this from the registry too, and there it holds for a program run as an administrator, as everything on a build machine is. */
function letUsLook(exe) {
  for (const root of ['HKLM', 'HKCU']) run('reg', ['add', `${root}\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments`, '/v', basename(exe), '/t', 'REG_SZ', '/d', `--remote-debugging-port=${DEBUG_PORT}`, '/f'], { may: true });
}
function open(exe) {
  letUsLook(exe);
  const child = spawn(exe, [], { detached: true, stdio: 'ignore', env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${DEBUG_PORT}` } });
  child.unref();
}
async function started(version) {
  const began = Date.now();
  const h = await until('Lobstack to answer', START_MS, health);
  await until('its workspace to open', START_MS, async () => (await fetch(`${HEALTH}/readyz`, { signal: AbortSignal.timeout(2_000) })).ok);
  if (version && h.version !== version) throw new Error(`It says it is ${h.version}, not ${version}`);
  say(`answered as ${h.version} after ${Math.round((Date.now() - began) / 1000)} seconds`);
}
async function quit() {
  run('taskkill', ['/IM', 'Lobstack.exe', '/F'], { may: true });
  run('taskkill', ['/IM', 'harness-desktop.exe', '/F'], { may: true });
  await down();
}
/* cmd, because NSIS reads /S itself and Node would quote around it. */
const install = (file) => run(file, ['/S']);

async function windows() {
  const file = readdirSync(join(BUNDLE, 'nsis')).find((f) => f.endsWith('-setup.exe'));
  if (!file) throw new Error('There is no installer to try');
  const setup = join(BUNDLE, 'nsis', file);
  let seen = 0;

  console.log(`\nA computer that never had Lobstack: ${file}`);
  clear();
  install(setup);
  let at = where();
  say(`installed in ${at.dir}`);
  seen = usable();
  open(at.exe);
  await started(VERSION);
  await working('1-new', seen);
  if (!existsSync(NEW)) throw new Error('Its folder is not called LobstackOS');
  await quit();
  seen = usable();
  open(at.exe);
  await started(VERSION);
  await working('2-opened-again', seen);
  await quit();

  console.log('\nTaking it off again');
  /* `_?=` keeps the uninstaller in this process, so this waits for it. */
  run(join(at.dir, 'uninstall.exe'), ['/S', `_?=${at.dir}`], { may: true });
  if (existsSync(at.exe)) throw new Error('The program is still there');
  if (!existsSync(join(NEW, 'workspaces'))) throw new Error('What the person made was deleted with the program');
  say('the program is gone, and what the person made is kept');
  rmSync(at.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  clear();

  console.log('\nA computer with the last version on it');
  const dir = mkdtempSync(join(tmpdir(), 'last-'));
  run('gh', ['release', 'download', '--repo', 'Lobstack-ai/app', '--pattern', '*_x64-setup.exe', '--dir', dir]);
  const before = readdirSync(dir)[0];
  say(`that is ${before}`);
  install(join(dir, before));
  at = where();
  seen = usable();
  open(at.exe);
  await started(null);
  await working('3-last-version', seen, false);
  const from = existsSync(OLD) && !lstatSync(OLD).isSymbolicLink() ? OLD : NEW;
  const spaces = readdirSync(join(from, 'workspaces'));
  writeFileSync(join(from, 'kept.txt'), 'something of theirs');
  say(`its folder is ${from}, with ${spaces.length} workspace(s)`);

  console.log('\nUpdated while it is running');
  install(setup);
  await down();
  at = where();
  seen = usable();
  open(at.exe);
  await started(VERSION);
  await working('4-updated', seen);
  if (readFileSync(join(NEW, 'kept.txt'), 'utf8') !== 'something of theirs') throw new Error('What was there did not come along');
  const now = readdirSync(join(NEW, 'workspaces'));
  if (spaces.some((s) => !now.includes(s))) throw new Error(`Workspaces went missing: ${spaces} became ${now}`);
  if (from === OLD) {
    if (!lstatSync(OLD).isSymbolicLink()) throw new Error('The old folder is still a folder of its own');
    if (readFileSync(join(OLD, 'kept.txt'), 'utf8') !== 'something of theirs') throw new Error('The old name leads nowhere');
  }
  say('everything came along, and the old name still leads there');
  await quit();
}

/* ---------------- Mac ---------------- */

async function mac() {
  const file = readdirSync(join(BUNDLE, 'dmg')).find((f) => f.endsWith('.dmg'));
  if (!file) throw new Error('There is no disk image to try');
  console.log(`\nA Mac that never had Lobstack: ${file}`);
  clear();
  const mount = mkdtempSync(join(tmpdir(), 'dmg-'));
  const app = '/Applications/Lobstack.app';
  run('hdiutil', ['attach', join(BUNDLE, 'dmg', file), '-nobrowse', '-readonly', '-mountpoint', mount]);
  try {
    rmSync(app, { recursive: true, force: true });
    cpSync(join(mount, 'Lobstack.app'), app, { recursive: true, verbatimSymlinks: true });
  } finally {
    run('hdiutil', ['detach', mount, '-force'], { may: true });
  }
  if (process.argv.includes('--signed')) {
    /* As if a browser had downloaded it, which is when a Mac asks. */
    run('xattr', ['-w', 'com.apple.quarantine', '0081;00000000;Safari;', app], { may: true });
    const said = run('spctl', ['-a', '-vv', app], { may: true });
    say(said.replace(/\n/g, ' · '));
    if (!/accepted/.test(said) || !/Notarized Developer ID/.test(said)) throw new Error('A Mac would refuse to open it');
    run('xattr', ['-dr', 'com.apple.quarantine', app], { may: true });
  }
  for (const [i, name] of ['1-new', '2-opened-again'].entries()) {
    const seen = usable();
    run('open', ['-a', app]);
    await started(VERSION);
    await until('the window to say it can be used', 90_000, () => usable() > seen);
    say('the window says it can be used');
    await wait(5_000);
    run('screencapture', ['-x', join(OUT, `mac-${name}.png`)], { may: true });
    say(i === 0 ? 'it opened' : 'and it opened again');
    run('pkill', ['-f', `${app}/Contents/MacOS`], { may: true });
    await down();
  }
  if (!existsSync(join(NEW, 'workspaces'))) throw new Error('Its folder is not called LobstackOS');
}

try {
  if (win) await windows();
  else if (process.platform === 'darwin') await mac();
  else say('There is nothing to try on this system');
  console.log('\nThe finished app installs, opens and updates.');
} catch (err) {
  console.error(`\n::error title=The finished app does not work::${err.message.split('\n')[0]}`);
  console.error(err.stack);
  logs();
  if (win) {
    console.log(run('tasklist', ['/FI', 'IMAGENAME eq Lobstack.exe'], { may: true }));
    await page('document.body.innerText', 'at-the-end').then((t) => console.log(`\nThe window at the end:\n${t}`), () => console.log('\nThe window could not be read'));
  }
  process.exitCode = 1;
}
/* A program it started must not keep the step open. */
setTimeout(() => process.exit(), 1_000);
