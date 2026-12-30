#!/usr/bin/env node
/**
 * Start each plan's log-in for real, as Settings › Models and Plans does, and
 * say which page it asks for.
 *
 *   node scripts/plan-logins.mjs                 # every one
 *   node scripts/plan-logins.mjs --only=grok
 *
 * WHY. "None of these plan logins work, doesn't open browser" (Brandon, 0.12.1
 * on Windows, 2026-12-28). LobstackOS shows each company's page inside itself,
 * so it has to get the page's address from the company's own program, and that
 * program must not open the computer's browser as well. On Windows the program
 * runs an .exe for the browser, and Copilot is run by one that lets it start
 * nothing: here that part of Lobstack's own (stand_in.rs) is built alone.
 *
 * Nobody logs in. Each log-in is stopped as soon as its page is known. Only
 * the page's host and path are printed: the rest is a one-time secret.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { register } from 'tsx/esm/api';

register();
const { ClaudeProgram, CodexProgram, CopilotProgram, GrokProgram, KimiProgram } = await import('../packages/runtime/src/planPrograms.ts');
const { OutsideAgentCatalog } = await import('../packages/runtime/src/acpAgents.ts');

const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');
const top = mkdtempSync(join(tmpdir(), 'lob-plans-'));
const home = join(top, 'home');
mkdirSync(home);
const windows = process.platform === 'win32';
let standIn = true;
const env = { ...process.env, HOME: home, USERPROFILE: home };
if (windows) {
  /* The app's own stand-in (stand_in.rs), built alone: what it does here is what it does on somebody's computer. */
  const crate = join(top, 'stand-in');
  mkdirSync(join(crate, 'src'), { recursive: true });
  const real = readFileSync(new URL('../apps/desktop/src-tauri/src/stand_in.rs', import.meta.url), 'utf8');
  writeFileSync(join(crate, 'src', 'stand_in.rs'), real);
  writeFileSync(join(crate, 'src', 'main.rs'), '#![windows_subsystem = "windows"]\nmod stand_in;\nfn main() {\n    let _ = stand_in::alone() || stand_in::caught();\n}\n');
  writeFileSync(join(crate, 'Cargo.toml'), '[package]\nname = "stand-in"\nversion = "0.0.0"\nedition = "2021"\n[workspace]\n[dependencies]\nwindows-sys = { version = "0.61", features = ["Win32_Foundation", "Win32_Security", "Win32_System_Threading", "Win32_System_Console"] }\n');
  execFileSync('cargo', ['build', '--quiet'], { cwd: crate, stdio: 'inherit' });
  const exe = join(crate, 'target', 'debug', 'stand-in.exe');
  env.HARNESS_PAGE_CATCHER = exe;
  const tries = join(top, 'tries.cjs');
  writeFileSync(tries, "const r = require('node:child_process').spawnSync('cmd.exe', ['/c', 'echo', 'started']); console.log(r.error ? 'could not start another' : 'STARTED ANOTHER');");
  const r = spawnSync(exe, [tries], { env: { ...process.env, LOBSTACK_RUN_ALONE: process.execPath }, encoding: 'utf8' });
  const alone = r.stdout.trim() === 'could not start another';
  console.log(`${alone ? 'ok  ' : 'FAIL'} the stand-in runs a program that may not start others (${alone ? 'it could not' : `exit ${r.status}: ${(r.stdout + r.stderr).trim().slice(0, 300)}`})`);
  if (!alone) standIn = false;
}
/** The computer's own browser, when a program opened it anyway. */
const browsers = () => {
  if (!windows) return [];
  const out = execFileSync('powershell', ['-NoProfile', '-Command', '(Get-Process msedge,chrome,firefox,iexplore -ErrorAction SilentlyContinue).Id -join " "'], { encoding: 'utf8' });
  return out.trim().split(/\s+/).filter(Boolean);
};
let installing = 0;
const catalog = new OutsideAgentCatalog({ env, adapterDir: join(top, 'programs') });
const of = (id) => ({
  env,
  workDir: join(top, 'work'),
  launch: async () => {
    const find = async () => (await catalog.launches()).find((a) => a.id === id);
    const it = await find();
    if (it.installed !== false) return it;
    const at = Date.now();
    await it.install.run();
    installing = Date.now() - at;
    catalog.refresh();
    return find();
  },
});
const PLANS = {
  claude: [() => new ClaudeProgram(of('claude-code')), /(^|\.)(claude\.(ai|com)|anthropic\.com)$/],
  codex: [() => new CodexProgram(of('codex')), /(^|\.)openai\.com$/],
  /* The person is on another computer than Lobstack: a page that ends with a code to bring back, and one to type a code on. */
  'claude-away': [() => new ClaudeProgram(of('claude-code')), /(^|\.)(claude\.(ai|com)|anthropic\.com)$/, 'paste'],
  'codex-away': [() => new CodexProgram(of('codex')), /(^|\.)openai\.com$/, 'code'],
  copilot: [() => new CopilotProgram(of('copilot')), /(^|\.)github\.com$/],
  grok: [() => new GrokProgram(of('grok-build')), /(^|\.)x\.ai$/],
  kimi: [() => new KimiProgram(of('kimi')), /(^|\.)kimi\.(ai|com)$/],
};
let bad = 0;
for (const [name, [make, host, away]] of Object.entries(PLANS)) {
  if (only && !only.includes(name)) continue;
  const before = new Set(browsers());
  const stop = new AbortController();
  const late = setTimeout(() => stop.abort(), 240_000);
  let page = null;
  let code = false;
  let paste = false;
  installing = 0;
  let began = Date.now();
  let wrong = '';
  try {
    await make().login((s) => {
      if (!s.url) return;
      page = new URL(s.url);
      code = Boolean(s.code);
      paste = s.paste === true;
      setTimeout(() => stop.abort(), 3_000);
    }, stop.signal, away ? { away: true, code: () => new Promise(() => undefined) } : undefined);
  } catch (err) {
    wrong = String(err?.message ?? err).split('\n')[0].replace(/https?:\/\/\S+/g, '(a page)').slice(0, 200);
  }
  clearTimeout(late);
  /* A browser takes a moment to appear, and one that does must not count against the next program too. */
  if (windows) await new Promise((r) => setTimeout(r, 8_000));
  const opened = browsers().filter((id) => !before.has(id));
  const ok = page !== null && host.test(page.hostname) && opened.length === 0 && (!away || (away === 'paste' ? paste : code));
  if (!ok) bad += 1;
  for (const id of opened) {
    try {
      process.kill(Number(id));
    } catch {
      /* It went with another. */
    }
  }
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${page ? `${page.host}${page.pathname}${code ? ', with a code' : ''}${paste ? ', which ends with a code to bring back' : ''}` : `no page. ${wrong}`}${opened.length ? `. It also opened the computer's browser` : ''} (${Math.round((Date.now() - began) / 1000)} s, ${Math.round(installing / 1000)} s of them installing)`);
}
process.exit(bad || !standIn ? 1 : 0);
