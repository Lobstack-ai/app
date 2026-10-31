#!/usr/bin/env node
/**
 * Start every catalogue connector that runs on this computer, and say which
 * ones work.
 *
 *   node scripts/sweep-connectors.mjs                 # this machine as it is
 *   node scripts/sweep-connectors.mjs --packaged      # as the installed app: its own Node only
 *   node scripts/sweep-connectors.mjs --json          # raw rows
 *   node scripts/sweep-connectors.mjs --only=slack,gitlab
 *   node scripts/sweep-connectors.mjs --parallel=4 --timeout=300   # seconds
 *
 * WHY (#167). Every stdio connector is `npx -y <package>`. On a developer's
 * machine that always works, because Node is installed; on a customer's it is
 * the app's bundled Node or nothing. `--packaged` reproduces the customer:
 * the Node running this script is laid out where the packaged app keeps its
 * runtime (HARNESS_RESOURCES/runtime) and removed from PATH, so a connector
 * that only worked because the machine had Node fails here the way it failed
 * for the person who reported it. CI runs this on windows-latest.
 *
 * Each connector gets placeholder credentials. "Works" therefore means one of
 * two things, both of which prove what this sweep is for -- the package
 * downloads, Node runs it, and it gets as far as reading its configuration:
 *
 *   starts   it completed the MCP handshake and listed its tools
 *   runs     it started, then refused the placeholder credentials and exited
 *
 * "Broken" is anything that stops a connector before it can even look at a
 * credential: a blocked download, no Node, a package that is gone, a program
 * that is not there, security software, or no answer in time. Those exit 1.
 *
 * Nothing here signs in anywhere or sends a real credential.
 */

import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { register } from 'tsx/esm/api';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
register();

const args = process.argv.slice(2);
const PACKAGED = args.includes('--packaged');
const JSON_OUT = args.includes('--json');
const WITHOUT_PATH_FIX = args.includes('--without-path-fix');
const ONLY = (args.find((a) => a.startsWith('--only='))?.slice('--only='.length) ?? '').split(',').filter(Boolean);
const num = (name, fallback) => {
  const raw = args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  return raw && Number(raw) > 0 ? Number(raw) : fallback;
};
/** The app's own first-start limit (check.ts FIRST_START_TIMEOUT_MS) unless told otherwise. */
const TIMEOUT_MS = num('timeout', 300) * 1000;
/** One at a time by default: that is how a person tests connectors, and parallel npx installs share one cache lock. */
const PARALLEL = num('parallel', 1);

const scratch = mkdtempSync(join(tmpdir(), 'lobstack-sweep-'));

/* ------------------------------------------------------------------ */
/* The customer's machine: the app's own Node, and none on PATH         */
/* ------------------------------------------------------------------ */

if (PACKAGED) {
  /*
   * package-daemon.mjs copies the Node distribution running the build. Its
   * layout is the distribution's own: on Windows node.exe, npx.cmd and
   * node_modules/npm side by side; elsewhere bin/ and lib/ under a prefix.
   */
  const nodeDir = dirname(process.execPath);
  const distribution = process.platform === 'win32' ? nodeDir : dirname(nodeDir);
  const resources = join(scratch, 'resources');
  mkdirSync(resources, { recursive: true });
  const runtime = join(resources, 'runtime');
  try {
    symlinkSync(distribution, runtime, process.platform === 'win32' ? 'junction' : 'dir');
  } catch {
    cpSync(distribution, runtime, { recursive: true });
  }
  process.env.HARNESS_RESOURCES = resources;
  // Every directory holding a `node` comes off PATH, as on a machine that never installed it.
  const isNodeDir = (d) =>
    Boolean(d) && (resolve(d) === resolve(nodeDir) || existsSync(join(d, process.platform === 'win32' ? 'node.exe' : 'node')));
  for (const key of Object.keys(process.env)) {
    if (key.toUpperCase() !== 'PATH') continue;
    process.env[key] = (process.env[key] ?? '').split(delimiter).filter((d) => !isNodeDir(d)).join(delimiter);
  }
}

const load = (p) => import(pathToFileURL(join(ROOT, p)).href);
const { CONNECTOR_CATALOG } = await load('packages/server/src/connectors/catalog.ts');
const { connectorSpec, validateConnectorConfig } = await load('packages/server/src/connectors/manager.ts');
const { McpPool, describeStartFailure } = await load('packages/runtime/src/index.ts');

/* ------------------------------------------------------------------ */
/* Placeholder configuration: enough for `validate`, never a real key   */
/* ------------------------------------------------------------------ */

const P = 'lobstack-sweep-placeholder';
const PLACEHOLDERS = {
  filesystem: { config: { root: scratch } },
  postgres: { secrets: { connectionString: 'postgresql://sweep:sweep@127.0.0.1:1/sweep' } },
  slack: { config: { teamId: 'T00000000' }, secrets: { botToken: 'xoxb-0000-0000-sweep' } },
  linear: { secrets: { apiKey: `lin_api_${P}` } },
  notion: { secrets: { apiKey: `ntn_${P}` } },
  // A bridge to Stripe's hosted server: a placeholder key is refused there and the bridge never answers.
  stripe: { secrets: { apiKey: `rk_test_${P}` }, silentOnBadKey: true },
  supabase: { config: { projectRef: 'abcdefghijklmnopqrst' }, secrets: { accessToken: `sbp_${P}` } },
  sentry: { secrets: { accessToken: `sntryu_${P}` } },
  gitlab: { secrets: { token: `glpat-${P}` } },
  mongodb: { secrets: { connectionString: 'mongodb://127.0.0.1:1/sweep' } },
  airtable: { secrets: { apiKey: `pat${P}` } },
  'brave-search': { secrets: { apiKey: P } },
  azure: {},
  metamask: { config: { addresses: '0x0000000000000000000000000000000000000001' } },
  'coinbase-wallet': { config: { addresses: '0x0000000000000000000000000000000000000001' } },
  phantom: { config: { addresses: '11111111111111111111111111111111' } },
  telegram: { secrets: { botToken: '123456789:AAEsweepplaceholdersweepplaceholder00' } },
  discord: { secrets: { botToken: 'MTAwMDAwMDAwMDAwMDAwMDAw.Gsweep.sweepplaceholdersweepplaceholder0000' } },
  // The built-in 1Password server starts with any well-formed token and signs in on the first call.
  '1password-vault': { secrets: { token: `ops_${'sweepplaceholder'.repeat(4)}` } },
  adyen: { secrets: { apiKey: P } },
  'coinbase-cdp': { secrets: { keyId: P, keySecret: P } },
  alchemy: { secrets: { apiKey: P } },
  moralis: { secrets: { apiKey: P } },
  helius: { secrets: { apiKey: P } },
};
/**
 * Not a package to start: requested only, a person's own command, built into
 * every bot now, or a command a desktop app installs (1Password's
 * `1password-mcp` exists only with the 1Password app, and its "not on this
 * computer" message is the connector's own check, catalog.test.ts).
 */
const SKIP = new Set(['pen-dev', 'stdio-mcp', 'browser', '1password']);

const BROKEN = /couldn’t download|couldn’t find Node|couldn’t be found on npm|isn’t on this computer|security software|didn’t finish starting in time/;

async function sweep(entry) {
  const ph = PLACEHOLDERS[entry.kind] ?? {};
  const config = ph.config ?? {};
  const secrets = ph.secrets ?? {};
  const row = { kind: entry.kind, label: entry.label, legacy: Boolean(entry.legacy), package: entry.package ?? '', verdict: '', note: '', ms: 0 };
  const problem = validateConnectorConfig(entry.kind, config, secrets);
  if (problem) return { ...row, verdict: 'skipped', note: `placeholder refused: ${problem}` };
  let spec = connectorSpec(entry.kind, config, secrets, { botId: 'bt_sweep' });
  if (!spec) return { ...row, verdict: 'skipped', note: 'no spec' };
  if (WITHOUT_PATH_FIX && spec.env) {
    const { PATH: _drop, ...rest } = spec.env;
    spec = { ...spec, env: rest };
  }
  const started = Date.now();
  const limit = ph.silentOnBadKey ? 30_000 : TIMEOUT_MS;
  const pool = await McpPool.connect([{ ...spec, startTimeoutMs: limit }], undefined, { timeoutMs: limit });
  row.ms = Date.now() - started;
  try {
    const status = pool.status()[0];
    if (status?.connected) return { ...row, verdict: 'starts', note: `${status.toolCount} tools` };
    const summary = status?.error ?? 'no status';
    const last = (status?.startLog?.stderrTail ?? '').split('\n').filter((l) => l.trim()).slice(-1)[0] ?? '';
    if (ph.silentOnBadKey && /didn’t finish starting in time/.test(summary)) {
      return { ...row, verdict: 'runs', note: 'started; its hosted server never answers a placeholder key' };
    }
    if (BROKEN.test(summary)) return { ...row, verdict: 'BROKEN', note: summary, last, log: status?.startLog };
    return { ...row, verdict: 'runs', note: `refused the placeholder: ${summary.slice(0, 200)}` };
  } finally {
    await pool.close();
  }
}

const entries = CONNECTOR_CATALOG.filter(
  (e) => e.transport === 'stdio' && !SKIP.has(e.kind) && (ONLY.length === 0 || ONLY.includes(e.kind)),
);

const rows = [];
let next = 0;
await Promise.all(
  Array.from({ length: PARALLEL }, async () => {
    while (next < entries.length) {
      const entry = entries[next++];
      rows.push(await sweep(entry));
      if (!JSON_OUT) process.stderr.write(`  ${entry.kind}: ${rows[rows.length - 1].verdict}\n`);
    }
  }),
);
rows.sort((a, b) => a.kind.localeCompare(b.kind));

if (JSON_OUT) {
  console.log(JSON.stringify({ platform: process.platform, packaged: PACKAGED, rows }, null, 2));
} else {
  console.log(`\nConnector sweep — ${process.platform}${PACKAGED ? ', bundled Node only' : ''}\n`);
  for (const r of rows) {
    console.log(`${r.verdict.padEnd(8)} ${r.kind.padEnd(16)} ${String(Math.round(r.ms / 1000)).padStart(3)}s  ${r.legacy ? '(legacy) ' : ''}${r.note}`);
    if (r.verdict === 'BROKEN' && r.log?.stderrTail) {
      console.log(r.log.stderrTail.split('\n').slice(-8).map((l) => `           | ${l}`).join('\n'));
    }
  }
}

rmSync(scratch, { recursive: true, force: true });
process.exit(rows.some((r) => r.verdict === 'BROKEN') ? 1 : 0);
