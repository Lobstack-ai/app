/**
 * Lobstack's voice and its hearing, tried in a real window: fetch the voices
 * the way a person does, have it read something, then play that back into the
 * microphone and see it write down the same words.
 *
 * `page` runs an expression in the window. try-installed.mjs hands over the
 * installed app's own on Windows. A Mac's cannot be looked inside, so there
 * this runs by itself, in the same kind of browser, on the service that came
 * out of the installed app:
 *
 *   node scripts/speak-and-hear.mjs --app=/Applications/Lobstack.app --out=pictures
 *   node scripts/speak-and-hear.mjs --daemon=<a packed daemon> [--browser=chromium] [--browser-at=<its program>]
 *
 * In Chromium the page comes from the installed app's own address, under the
 * app's own rules. From the service's address the microphone always worked;
 * from the app's it never had.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
export async function until(what, ms, look) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const got = await look();
    if (got) return got;
    await wait(500);
  }
  throw new Error(`Waited ${ms / 1000} seconds for ${what}`);
}

/** Press what a person would, by the words on it or its name. */
const press = (page, words, inside = 'body') =>
  page(`(() => {
    const words = ${JSON.stringify(words)};
    const says = (e) => [e.innerText?.trim(), e.getAttribute('aria-label'), e.title];
    const it = [...document.querySelectorAll(${JSON.stringify(inside)} + ' button')].filter((e) => e.getClientRects().length && !e.disabled && says(e).some((t) => t && (words.endsWith('…') ? t.startsWith(words.slice(0, -1)) : t === words))).at(-1);
    it?.click();
    return Boolean(it);
  })()`);
const pressed = (page, words, inside) => until(`a button that says ${words}`, 20_000, () => press(page, words, inside));

/* Keeps a copy of all it plays. `stand`: and gives that to whatever asks for the microphone. */
const listenIn = (stand) => `(() => {
  if (window.__heard) return true;
  const heard = (window.__heard = { parts: [], rate: 0, late: 0, ends: 0 });
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (at = 0, ...rest) {
    if (!this.__mine) {
      if (heard.parts.length && at - heard.ends > 0.01) heard.late += 1;
      heard.parts.push(this.buffer.getChannelData(0).slice());
      heard.rate = this.buffer.sampleRate;
      heard.ends = at + this.buffer.duration;
    }
    return start.call(this, at, ...rest);
  };
  if (!${stand}) return true;
  /* On what every one of them is made from: Safari's kind may hand out a fresh one, without this. */
  MediaDevices.prototype.getUserMedia = async () => {
    const ctx = new AudioContext();
    await ctx.resume();
    const all = heard.parts.reduce((n, p) => n + p.length, 0);
    const buffer = ctx.createBuffer(1, all, heard.rate);
    let i = 0;
    for (const p of heard.parts) (buffer.getChannelData(0).set(p, i), (i += p.length));
    const source = ctx.createBufferSource();
    source.__mine = true;
    source.buffer = buffer;
    const mic = ctx.createMediaStreamDestination();
    source.connect(mic);
    source.onended = () => (window.__said = true);
    window.__speak = () => source.start(ctx.currentTime + 0.3);
    return mic.stream;
  };
  return true;
})()`;
/* It wrote "free jobs" with the smallest model. */
const SAID = /three jobs finished overnight/i;

/** Has it read something. Gives back the sound, as a WAV file somebody can be made to say again. */
export async function speak({ page, say, shot = async () => undefined, stand = false }) {
  await page(listenIn(stand));
  await press(page, 'Set It Up Later');
  await pressed(page, 'Settings');
  await pressed(page, 'Personalization', '#win-settings');
  await pressed(page, 'Lobstack’s Voice…', '#win-settings');
  const words = () => page(`document.querySelector('#win-settings')?.innerText ?? ''`);
  let began = Date.now();
  await pressed(page, 'Download…', '#win-settings');
  await until('the voices to be on this computer', 300_000, async () => {
    const now = await words();
    if (/didn’t finish downloading/.test(now)) throw new Error(`The voices didn’t download: ${now.replace(/\s+/g, ' ').slice(0, 400)}`);
    return /Remove from This Computer/.test(now);
  });
  say(`the voices were here after ${Math.round((Date.now() - began) / 1000)} seconds`);

  began = Date.now();
  await pressed(page, 'Read Something', '#win-settings');
  await until('it to say something', 60_000, () => page('window.__heard.parts.length > 0'));
  const first = Date.now() - began;
  await until('it to finish', 90_000, async () => /Read Something/.test(await words()));
  await shot('voice');
  const heard = await page(`(() => { const h = window.__heard; let n = 0, q = 0; for (const p of h.parts) for (const x of p) (n += 1, q += x * x); return { seconds: n / h.rate, loud: Math.sqrt(q / n), late: h.late }; })()`);
  if (!(heard.seconds > 3 && heard.loud > 0.01)) throw new Error(`What it said is not speech: ${JSON.stringify(heard)}`);
  say(`it began to speak within ${(first / 1000).toFixed(1)} seconds, and spoke for ${heard.seconds.toFixed(1)}, with ${heard.late} gap(s)`);
  await press(page, 'Close Settings');
  const { rate, pcm } = await page(`(() => { const h = window.__heard; const all = h.parts.flatMap((p) => [...p]); const b = new Uint8Array(new Int16Array(all.map((x) => Math.round(Math.max(-1, Math.min(1, x)) * 32767))).buffer); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return { rate: h.rate, pcm: btoa(s) }; })()`);
  return { seconds: heard.seconds, wav: wavOf(Buffer.from(pcm, 'base64'), rate) };
}
function wavOf(pcm, rate) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVEfmt ', 8, 'latin1');
  for (const [v, at] of [[16, 16], [rate, 24], [rate * 2, 28]]) head.writeUInt32LE(v, at);
  for (const [v, at] of [[1, 20], [1, 22], [2, 32], [16, 34]]) head.writeUInt16LE(v, at);
  head.write('data', 36, 'latin1');
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

/**
 * Listens with Lobstack Code's microphone. `seconds`: a real one is on, saying
 * the sentence over and over. Without it, the stand-in speaks once.
 */
export async function hear({ page, say, shot = async () => undefined, keep = () => undefined, seconds = 0 }) {
  /* A copy of the recording it sends to be written down, to listen to when the words are wrong. */
  await page(`(() => {
    if (window.__sent) return true;
    window.__sent = { audio: '' };
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (typeof data === 'string' && data.includes('"speech.hear"')) window.__sent.audio = /"audio":"([^"]*)"/.exec(data)?.[1] ?? '';
      return send.call(this, data);
    };
    return true;
  })()`);
  await press(page, 'Set It Up Later');
  /* Lobstack Code's microphone: what it heard goes in the box, and needs no model. */
  await page(`(() => { const it = [...document.querySelectorAll('button')].filter((e) => e.getClientRects().length && e.innerText?.trim() === 'Lobstack Code').at(-1); it?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return Boolean(it); })()`);
  await until('Lobstack Code to open', 30_000, () => page(`Boolean(document.querySelector('[class*=vchat] button'))`));
  let began = Date.now();
  await pressed(page, 'Voice', '[class*=vchat]');
  const box = () => page(`[...document.querySelectorAll('[class*=vchat] textarea')].map((t) => t.value).join(' ')`);
  await until('it to listen', 420_000, async () => {
    const why = await page(`/[^.\\n]*(cannot reach a microphone|No microphone was found|Microphone access|recording stopped|Listening couldn’t|didn’t finish)[^\\n]*/.exec(document.body.innerText)?.[0] ?? ''`);
    if (why) throw new Error(`It can’t listen: ${why.trim()}`);
    return page(`Boolean(document.querySelector('[class*=vchat] [aria-label="Stop listening"]'))`);
  });
  say(`it was listening after ${Math.round((Date.now() - began) / 1000)} seconds, the first time`);
  if (seconds) await wait(seconds * 1.6 * 1000);
  else {
    await until('the microphone to be opened', 20_000, () => page('Boolean(window.__speak)'));
    await page('(window.__speak(), true)');
    await until('the words to be played to it', 60_000, () => page('Boolean(window.__said)'));
  }
  await wait(500);
  began = Date.now();
  await pressed(page, 'Stop listening', '[class*=vchat]');
  const written = async () => {
    const wrote = await until('it to write down what it heard', 180_000, async () => {
      const why = await page(`/[^.\\n]*(couldn’t be written down|isn’t set up|isn’t ready to listen|Nothing was said|could not be turned)[^\\n]*/.exec(document.body.innerText)?.[0] ?? ''`);
      if (why) throw new Error(`It heard nothing: ${why.trim()}`);
      return (await box()).trim();
    });
    await shot('listening');
    if (!SAID.test(wrote)) throw new Error(`It wrote down something else: ${wrote.slice(0, 300)}`);
    return wrote;
  };
  const wrote = await written().catch(async (err) => {
    const pcm = Buffer.from(await page(`window.__sent.audio`), 'base64');
    keep('what-it-recorded.wav', wavOf(pcm, 16_000));
    let q = 0;
    for (let i = 0; i + 1 < pcm.length; i += 2) q += pcm.readInt16LE(i) ** 2;
    say(`what it recorded: ${(pcm.length / 32_000).toFixed(1)} seconds, ${Math.round(Math.sqrt((2 * q) / Math.max(2, pcm.length)))} loud out of 32767`);
    throw err;
  });
  say(`it wrote down, after ${Math.round((Date.now() - began) / 1000)} seconds: ${wrote}`);
  await press(page, 'Close Lobstack Code');
}

/* ---------------- by itself ---------------- */

async function alone() {
  const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const find = (dir, depth = 5) => {
    if (existsSync(join(dir, 'speakWorker.js'))) return dir;
    if (depth === 0) return null;
    for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory() && e.name !== 'node_modules') { const got = find(join(dir, e.name), depth - 1); if (got) return got; }
    return null;
  };
  const daemon = arg('daemon') ? resolve(arg('daemon')) : find(resolve(arg('app') ?? ''));
  if (!daemon) throw new Error('There is no service to try. Pass --app or --daemon');
  const playwright = createRequire(join(ROOT, 'packages/browser/package.json'))('playwright-core');
  const home = mkdtempSync(join(tmpdir(), 'speak-'));
  const node = [join(daemon, 'runtime/bin/node'), join(daemon, 'runtime/node.exe')].find((f) => existsSync(f)) ?? process.execPath;
  const child = spawn(node, [join(daemon, 'daemon.mjs'), '--port=8787', `--data-dir=${home}`, `--ui-dir=${join(ROOT, 'packages/ui/dist')}`], { env: { ...process.env, HOME: home, HARNESS_DATA_DIR: home }, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  child.stdout.on('data', (d) => (said += d));
  child.stderr.on('data', (d) => (said += d));
  let browser = null;
  /* Its address has a key in it. */
  const hide = (t) => String(t).replace(/token=[^\s&"']+/g, 'token=…');
  try {
    const url = await until('the service to start', 90_000, () => /http:\/\/\S*token=\S+/.exec(said)?.[0]);
    browser = await playwright[arg('browser') ?? 'webkit'].launch({
      ...(arg('browser-at') ? { executablePath: arg('browser-at') } : {}),
      /* The page is handed over by this script, which Chromium takes for the open web asking after this computer. */
      ...(arg('browser') === 'chromium' ? { args: ['--disable-features=LocalNetworkAccessChecks'] } : {}),
    });
    const tab = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    tab.on('pageerror', (e) => console.log(`  the page said: ${hide(e.message).slice(0, 300)}`));
    if (arg('browser') === 'chromium') {
      const ui = join(ROOT, 'packages/ui/dist');
      const { csp } = JSON.parse(readFileSync(join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8')).app.security;
      const kinds = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
      await tab.route('http://tauri.localhost/**', (route) => {
        const { pathname } = new URL(route.request().url());
        const file = join(ui, pathname === '/' ? 'index.html' : pathname);
        if (!existsSync(file)) return route.fulfill({ status: 404 });
        return route.fulfill({ path: file, contentType: kinds[extname(file)], headers: { 'content-security-policy': csp } });
      });
      await tab.goto(`http://tauri.localhost/${new URL(url).search}`);
    } else await tab.goto(url);
    await until('the desktop to draw', 60_000, () => tab.evaluate(`Boolean(document.querySelector('.lobos')) && document.body.innerText.trim().length > 40`));
    await wait(3_000);
    const out = arg('out');
    const how = { page: (x) => tab.evaluate(x), say: (t) => console.log(`  ${t}`), shot: async (name) => void (out && (await tab.screenshot({ path: join(out, `${name}.png`) }))), keep: (name, data) => out && writeFileSync(join(out, name), data), stand: true };
    await speak(how).then(() => hear(how)).catch(async (err) => {
      if (out) await tab.screenshot({ path: join(out, 'voice-at-the-end.png') }).catch(() => undefined);
      throw err;
    });
    console.log('\nIt speaks, and it hears.');
  } catch (err) {
    console.error(`\n::error title=The voice does not work::${hide(err.message).split('\n')[0]}`);
    console.error(hide(said).slice(-3_000));
    process.exitCode = 1;
  } finally {
    await browser?.close().catch(() => undefined);
    child.kill();
    await wait(1_500);
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await alone();
