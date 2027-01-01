#!/usr/bin/env node
/**
 * Install the finished app the way a person does, open it, and see that it works.
 *
 *   node scripts/try-installed.mjs --out=pictures [--signed] [--voice]
 *
 * Everything else tests the code. This tests the thing people download: 0.11.15
 * passed every test, was signed, and didn't start on anybody's computer (#205).
 *
 * Windows: a fresh install, opened twice; then the newest released version with
 * something in it, updated to this one while it is running, which is what the
 * updater does. The second half is where the data folder gets its new name.
 * In between, it presses Log In for every plan and looks at what comes up:
 * 0.13.0 opened no page at all for OpenRouter, and nothing here had looked.
 * Mac: the app out of its disk image, and what Gatekeeper says about it.
 * Linux: the same as Windows, from its .deb, on a screen, a pair of speakers
 * and a microphone that are only programs. Its window is WebKit's own, which
 * lets nobody use a microphone unless the app says so: 0.14.0 didn't, and a
 * person with a mouse was the first to find that.
 *
 * It clears Lobstack's own folders between the two, so it only runs where it is
 * told the computer is a throwaway one (CI, or --throwaway).
 */
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hear, speak } from './speak-and-hear.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLE = join(ROOT, 'apps/desktop/src-tauri/target/release/bundle');
const VERSION = JSON.parse(readFileSync(join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8')).version;
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const OUT = resolve(arg('out') ?? 'installed-app');
const HEALTH = 'http://127.0.0.1:8787';
const START_MS = 120_000;
const win = process.platform === 'win32';
const linux = process.platform === 'linux';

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
      if (err.stop) throw err;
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
/**
 * The release before this one, fetched. Not "the latest": GitHub gives that
 * name to a release the moment it is published, and 0.14.0's own build then
 * looked in 0.14.0 for the installer it was still making.
 */
function lastRelease(ending) {
  const all = JSON.parse(run('gh', ['api', 'repos/Lobstack-ai/app/releases?per_page=20']));
  const last = all.find((r) => !r.draft && !r.prerelease && r.tag_name !== `v${VERSION}` && r.assets.some((a) => a.name.endsWith(ending)));
  if (!last) throw new Error(`No earlier release has a file ending in ${ending}`);
  const dir = mkdtempSync(join(tmpdir(), 'last-'));
  run('gh', ['release', 'download', last.tag_name, '--repo', 'Lobstack-ai/app', '--pattern', `*${ending}`, '--dir', dir]);
  return join(dir, readdirSync(dir)[0]);
}
const down = () => until('Lobstack to stop', 30_000, async () => !(await health().catch(() => null)));

const DATA = win ? process.env.APPDATA : linux ? (process.env.XDG_DATA_HOME ?? join(homedir(), '.local/share')) : join(homedir(), 'Library', 'Application Support');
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
/** The app's own window, not a company's log-in page lying over it. */
const ours = (t) => /^https?:\/\/tauri\.localhost|^tauri:/.test(t.url);
const pages = async () => (await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`, { signal: AbortSignal.timeout(3_000) })).json()).filter((t) => t.type === 'page' && !/^about:|^devtools/.test(t.url));
async function page(expression, shot, pick = ours, keys = null) {
  if (linux) return linuxPage(expression, shot, keys);
  const target = (await pages()).find(pick);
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
    const { result, exceptionDetails } = await ask('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    if (keys) {
      await ask('Input.insertText', { text: keys });
      for (const type of ['keyDown', 'keyUp']) await ask('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
    }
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
  if (linux) return void run('import', ['-window', 'root', join(OUT, `${shot}-screen.png`)], { may: true });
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
  const inside = linux || (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`, { signal: AbortSignal.timeout(3_000) }).then((r) => r.ok, () => false));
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

/* ---------------- logging in, and the web ---------------- */

/** Press what a person would: by the words on it, or its name. Within `inside`, when it matters whose it is. */
const press = (words, inside = 'body') =>
  page(`(() => {
    const words = ${JSON.stringify(words)};
    const says = (e) => [e.innerText?.trim(), e.getAttribute('aria-label'), e.title];
    const it = [...document.querySelectorAll(${JSON.stringify(inside)} + ' button')].filter((e) => e.offsetParent && !e.disabled && says(e).some((t) => t && (words.endsWith('…') ? t.startsWith(words.slice(0, -1)) : t === words))).at(-1);
    it?.click();
    return Boolean(it);
  })()`);
const pressed = (words, inside, ms = 15_000) => until(`a button that says ${words}`, ms, () => press(words, inside));
const PLANS = [
  ['OpenRouter', /(^|\.)openrouter\.ai$/],
  ['Claude', /(^|\.)(claude\.ai|claude\.com|anthropic\.com)$/],
  ['ChatGPT', /(^|\.)(openai\.com|chatgpt\.com)$/],
  ['GitHub Copilot', /(^|\.)github\.com$/],
  ['Grok', /(^|\.)(x\.ai|grok\.com)$/],
  /* The one for the rest of the world: the other wants a Chinese phone number. */
  ['Kimi', /(^|\.)kimi\.ai$/],
  ['Hugging Face', /(^|\.)huggingface\.co$/],
];

/** Log In for every plan that has one: its company's own page has to come up, inside the app and with something on it. */
async function loggingIn() {
  await press('Set It Up Later');
  await pressed('Settings');
  await pressed('Models and Plans', '#win-settings');
  /* The providers fold out of one row. */
  await wait(1_000);
  if (!(await page(`/OpenRouter/.test(document.querySelector('#win-settings')?.innerText ?? '')`))) await pressed('Providers…', '#win-settings');
  await wait(600);
  screen('providers');
  const missing = [];
  for (const [name, host] of PLANS) {
    /* For a network that lets no program log in to one of them. */
    if (arg('without')?.split(',').includes(name)) continue;
    try {
      await until(`${name}'s Log In`, 20_000, () =>
        page(`(() => {
          const b = [...document.querySelectorAll('#win-settings button')].find((e) => e.innerText.trim() === 'Log In' && (() => { let r = e; for (let i = 0; i < 4 && r; i += 1, r = r.parentElement) if (r.innerText.trim().split('\\n')[0] === ${JSON.stringify(name)}) return true; return false; })());
          b?.scrollIntoView({ block: 'center' });
          b?.click();
          return Boolean(b);
        })()`),
      );
      await pressed('Continue to…', '[role=dialog]');
      const began = Date.now();
      /* The first time, its company's program is fetched. */
      const at = await until(`${name}'s own page`, 240_000, async () => {
        const said = await page(`document.querySelector('[role=dialog]')?.innerText ?? ''`);
        if (/Try Again/.test(said)) throw Object.assign(new Error(`it says: ${said.replace(/\s+/g, ' ').slice(0, 300)}`), { stop: true });
        /* A build machine has GitHub's own token on it, and Copilot takes that for a log in. */
        if (/Step 3 of 4/.test(said)) return 'already';
        const now = await page(`window.__TAURI_INTERNALS__.invoke('login_page_showing')`);
        return now?.open && now.secure && host.test(now.host ?? '') ? now.host : null;
      });
      if (at === 'already') {
        screen(`log-in-${name.toLowerCase().replace(/ /g, '-')}`);
        say(`${name}: already logged in on this computer, and Lobstack found that`);
        await press("Don’t Allow", '[role=dialog]');
        await wait(1_500);
        continue;
      }
      if (linux) {
        /* It is a window of its own here, and the driver only looks inside the app's. */
        await wait(5_000);
        screen(`log-in-${name.toLowerCase().replace(/ /g, '-')}`);
        say(`${name}: ${at} after ${Math.round((Date.now() - began) / 1000)} seconds`);
        await press('Cancel', '[role=dialog]');
        await wait(1_500);
        continue;
      }
      const its = (t) => URL.canParse(t.url) && host.test(new URL(t.url).hostname);
      const words = await until(`${name}'s page to have something on it`, 60_000, async () => {
        const text = (await page('document.body.innerText', null, its))?.trim() ?? '';
        return text.length > 15 ? text : null;
      });
      await wait(3_000);
      screen(`log-in-${name.toLowerCase().replace(/ /g, '-')}`);
      say(`${name}: ${at} after ${Math.round((Date.now() - began) / 1000)} seconds, and it says: ${words.replace(/\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/g, 'CODE').replace(/\s+/g, ' ').slice(0, 110)}`);
      if (name === 'OpenRouter') {
        /* The other way: the person's own browser, which is Edge here. */
        await pressed('Use My Own Browser', '[role=dialog]');
        await until('their own browser to open', 30_000, () => /openrouter\.ai\/auth/.test(run('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'msedge|chrome|firefox' } | ForEach-Object { $_.CommandLine }"], { may: true })));
        say('and it opens in their own browser when they ask for that');
        await pressed('Log In Here Instead', '[role=dialog]');
      }
    } catch (err) {
      screen(`log-in-${name.toLowerCase().replace(/ /g, '-')}-did-not-come`);
      missing.push(`${name} (${err.message})`);
      say(`${name}: ${err.message}`);
    }
    await press('Cancel', '[role=dialog]');
    await wait(1_500);
  }
  /* A plan with a key and no log in: it says so, and takes the key. */
  await until('the rest of the plans', 10_000, () => page(`['Hugging Face', 'DeepSeek', 'OpenCode Go', 'MiniMax', 'Ollama Cloud'].every((n) => (document.querySelector('#win-settings')?.innerText ?? '').includes(n))`));
  say('and every other plan is on the page');
  await press('Close Settings');
  if (missing.length) throw new Error(`Logging in does not work: ${missing.join('; ')}`);
}

/** The person's own browser inside LobstackOS goes to a real page. */
async function browsing() {
  await pressed('Browser');
  await until('its address bar', 40_000, () => page(`(() => { const i = [...document.querySelectorAll('#win-browser input')].find((e) => e.offsetParent); i?.focus(); return Boolean(i); })()`));
  await page(`document.activeElement?.tagName`, null, ours, 'https://example.com');
  await until('example.com to be drawn', 60_000, () => page(`/Example Domain/i.test(document.querySelector('#win-browser')?.innerText ?? '')`));
  await wait(3_000);
  screen('browser');
  say('Browser goes to a page');
  await press('Close Browser');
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
function letUsLook(exe, more) {
  for (const root of ['HKLM', 'HKCU']) run('reg', ['add', `${root}\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments`, '/v', basename(exe), '/t', 'REG_SZ', '/d', `--remote-debugging-port=${DEBUG_PORT}${more}`, '/f'], { may: true });
}
function open(exe, more = '') {
  letUsLook(exe, more);
  const child = spawn(exe, [], { detached: true, stdio: 'ignore', env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${DEBUG_PORT}${more}` } });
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
  console.log('\nLogging in to each plan');
  await loggingIn();
  await browsing();
  /* It downloads some 150 MB, so a release does not wait on it. */
  const shot = async (name) => screen(name);
  let said = null;
  if (process.argv.includes('--voice')) {
    console.log('\nSpeaking');
    said = await speak({ page, say, shot });
  }
  await quit();
  seen = usable();
  /*
   * The microphone is a real one to the app, which has to be let use it: only
   * what it hears is a file. Nobody is there to answer a question about it.
   */
  const sound = join(mkdtempSync(join(tmpdir(), 'mic-')), 'said.wav');
  if (said) writeFileSync(sound, said.wav);
  open(at.exe, said ? ` --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=${sound}` : '');
  await started(VERSION);
  await working('2-opened-again', seen);
  if (said) {
    console.log('\nHearing it, through the microphone');
    await hear({ page, say, shot, keep: (name, data) => writeFileSync(join(OUT, name), data), seconds: said.seconds });
  }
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
  const before = lastRelease('_x64-setup.exe');
  say(`that is ${basename(before)}`);
  install(before);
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

/* ---------------- Linux ---------------- */

const DRIVER = 'http://127.0.0.1:4460';
let session = null;
async function drive(method, path, body) {
  const res = await fetch(`${DRIVER}${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(130_000) });
  const { value } = await res.json();
  if (!res.ok) throw new Error(`${value?.error}: ${value?.message}`.slice(0, 400));
  return value;
}
async function linuxPage(expression, shot, keys) {
  if (!session) return null;
  const value = await drive('POST', `/session/${session}/execute/sync`, { script: `return (${expression})`, args: [] });
  if (keys) {
    const [on] = Object.values(await drive('GET', `/session/${session}/element/active`));
    await drive('POST', `/session/${session}/element/${on}/value`, { text: `${keys}\uE007` });
  }
  if (shot) writeFileSync(join(OUT, `${shot}.png`), Buffer.from(await drive('GET', `/session/${session}/screenshot`), 'base64'));
  return value;
}
const helpers = [];
const helper = (cmd, args) => {
  const child = spawn(cmd, args, { stdio: 'ignore' });
  child.on('error', (err) => say(`${cmd} didn't start: ${err.message}`));
  helpers.push(child);
  return child;
};
const asRoot = (cmd, args) => (process.getuid() === 0 ? run(cmd, args) : run('sudo', [cmd, ...args]));
const PROGRAM = '/usr/bin/harness-desktop';
async function openLinux() {
  if (!existsSync(PROGRAM)) throw new Error('The package put no program there');
  session = (await drive('POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: PROGRAM, args: [] } } } })).sessionId;
}
/** `before`: a release up to 0.14.1, whose service can stay running after its window has gone. It is stopped here; this version has to stop by itself. */
async function quitLinux({ before = false } = {}) {
  await drive('DELETE', `/session/${session}`).catch(() => undefined);
  session = null;
  run('pkill', ['-x', basename(PROGRAM)], { may: true });
  if (before) {
    await wait(3_000);
    run('pkill', ['-f', 'daemon\\.mjs'], { may: true });
  }
  await down();
}

async function linuxApp() {
  const file = readdirSync(join(BUNDLE, 'deb')).find((f) => f.endsWith('.deb'));
  if (!file) throw new Error('There is no package to try');
  const deb = join(BUNDLE, 'deb', file);
  /* Something to move windows about, a pair of speakers, and a microphone that hears what is played to "mouth". */
  helper('openbox', []);
  helper('pulseaudio', ['--exit-idle-time=-1', '--disallow-exit', '-n', '-L', 'module-native-protocol-unix', '-L', 'module-null-sink sink_name=room', '-L', 'module-null-sink sink_name=mouth', '-L', 'module-virtual-source source_name=mic master=mouth.monitor']);
  await until('the speakers and the microphone', 20_000, () => /mouth/.test(run('pactl', ['list', 'short', 'sinks'], { may: true })));
  run('pactl', ['set-default-sink', 'room']);
  run('pactl', ['set-default-source', 'mic']);
  Object.assign(process.env, { TAURI_AUTOMATION: 'true', TAURI_WEBVIEW_AUTOMATION: 'true' });
  helper('WebKitWebDriver', ['--port=4460']);
  await until('the driver', 20_000, () => fetch(`${DRIVER}/status`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok));

  console.log(`\nA computer that never had Lobstack: ${file}`);
  clear();
  asRoot('dpkg', ['-i', deb]);
  let seen = usable();
  await openLinux();
  await started(VERSION);
  await working('1-new', seen);
  if (!existsSync(NEW)) throw new Error('Its folder is not called LobstackOS');
  console.log('\nLogging in to each plan');
  await loggingIn();
  await browsing();
  const shot = async (name) => screen(name);
  let said = null;
  if (process.argv.includes('--voice')) {
    console.log('\nSpeaking');
    said = await speak({ page, say, shot });
  }
  await quitLinux();
  seen = usable();
  await openLinux();
  await started(VERSION);
  await working('2-opened-again', seen);
  if (said) {
    console.log('\nHearing it, through the microphone');
    const sound = join(mkdtempSync(join(tmpdir(), 'mic-')), 'said.wav');
    writeFileSync(sound, said.wav);
    const talking = helper('sh', ['-c', 'while :; do paplay -d mouth "$0"; sleep 0.3; done', sound]);
    await hear({ page, say, shot, keep: (name, data) => writeFileSync(join(OUT, name), data), seconds: said.seconds });
    talking.kill();
  }
  await quitLinux();

  console.log('\nTaking it off again');
  asRoot('dpkg', ['-r', 'lobstack']);
  if (existsSync(PROGRAM)) throw new Error('The program is still there');
  if (!existsSync(join(NEW, 'workspaces'))) throw new Error('What the person made was deleted with the program');
  say('the program is gone, and what the person made is kept');
  clear();

  console.log('\nA computer with the last version on it');
  const before = lastRelease('_amd64.deb');
  say(`that is ${basename(before)}`);
  asRoot('dpkg', ['-i', before]);
  seen = usable();
  await openLinux();
  await started(null);
  await working('3-last-version', seen, false);
  const spaces = readdirSync(join(NEW, 'workspaces'));
  writeFileSync(join(NEW, 'kept.txt'), 'something of theirs');

  console.log('\nUpdated');
  await quitLinux({ before: true });
  asRoot('dpkg', ['-i', deb]);
  seen = usable();
  await openLinux();
  await started(VERSION);
  await working('4-updated', seen);
  if (readFileSync(join(NEW, 'kept.txt'), 'utf8') !== 'something of theirs') throw new Error('What was there did not come along');
  const now = readdirSync(join(NEW, 'workspaces'));
  if (spaces.some((s) => !now.includes(s))) throw new Error(`Workspaces went missing: ${spaces} became ${now}`);
  say('everything came along');
  await quitLinux();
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
  else if (linux) await linuxApp();
  else say('There is nothing to try on this system');
  console.log('\nThe finished app installs, opens and updates.');
} catch (err) {
  console.error(`\n::error title=The finished app does not work::${err.message.split('\n')[0]}`);
  console.error(err.stack);
  logs();
  if (linux) {
    screen('at-the-end');
    await linuxPage('document.body.innerText', 'at-the-end').then((t) => console.log(`\nThe window at the end:\n${String(t).slice(0, 2_000)}`), () => undefined);
    run('pkill', ['-x', basename(PROGRAM)], { may: true });
  }
  if (win) {
    console.log(run('tasklist', ['/FI', 'IMAGENAME eq Lobstack.exe'], { may: true }));
    await page('document.body.innerText', 'at-the-end').then((t) => console.log(`\nThe window at the end:\n${t}`), () => console.log('\nThe window could not be read'));
  }
  process.exitCode = 1;
}
for (const child of helpers) child.kill();
/* A program it started must not keep the step open. */
setTimeout(() => process.exit(), 1_000);
