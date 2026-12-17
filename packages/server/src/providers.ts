/**
 * Which engine this install talks to, and the credential that lets it.
 *
 * WHY THIS FILE EXISTS
 *
 * The engine was a startup flag and nothing else: `--engine=lobstack`, or
 * `HARNESS_ENGINE`, or the hardcoded default. The desktop shell spawns the
 * daemon with no engine argument, so a packaged user got Copilot and had no way
 * to say otherwise — the Gateway adapter was 1153 tested lines that no
 * installed copy of this product could reach. The sign-in screen said so out
 * loud: "There is no field in this window for it yet."
 *
 * The key was worse than unreachable. `config.ts` read it once into a closure
 * and nothing wrote it anywhere, so a user who did find the flag had to supply
 * it again on every launch, from their shell environment, in plaintext.
 *
 * WHAT IS STORED, AND WHERE
 *
 * Two places, deliberately:
 *
 *   the choice      a small JSON file in the data directory. Not secret, and
 *                   not in the database — see below.
 *   the credential  the vault, encrypted at rest under a key the desktop shell
 *                   keeps in the OS credential store. The same vault connector
 *                   secrets already use, for the same reason: a copied or
 *                   synced home directory must not hand over an API key.
 *
 * WHY NOT THE DATABASE
 *
 * Because a workspace is about to become a database file. Multi-workspace here
 * is "several SQLite files", not "a workspace_id column" — `repos/workspace.ts`
 * has said so since it was written. An engine choice living in one of those
 * files would mean either a different provider per workspace (nobody asked for
 * that, and it multiplies the credentials to manage) or the same row copied
 * into every file and kept in sync by hand. The install is the right scope, and
 * the data directory is where install-scoped state already lives, next to
 * `vault.json` and the session directory.
 *
 * PRECEDENCE
 *
 * A flag or an environment variable still wins, and must: every automated path
 * in this repo asks for `--engine=mock` explicitly, and `scripts/verify.mjs`
 * enforces that they do. Stored settings sit between that override and the
 * shipped default. So:
 *
 *     --engine=X  >  HARNESS_ENGINE  >  provider.json  >  'lobstack'
 *
 * THE DEFAULT, AND THE INSTALLS THAT PREDATE IT
 *
 * A new install runs on the Lobstack Gateway, reached by "Sign in with
 * Lobstack" (see engineSignIn.ts). Until 0.7 the default was Copilot, and an
 * install that never opened the picker has no `provider.json` at all -- it has
 * been running on the implicit default the whole time. Changing the default
 * must not move those people: one morning their bots would stop answering and
 * the app would ask them to sign in to something they never chose.
 *
 * So the default is written down the first time a daemon starts without a
 * settings file (`settleDefaultEngine`): Copilot when this data directory
 * already held an install, the Gateway when it did not. Written in BOTH cases,
 * because the second start of a fresh install also finds a workspace on disk
 * and must not mistake itself for an upgrade.
 *
 * `mock` is reachable only from the override. A stored setting cannot select
 * it, because a settings file that quietly makes a product fake its answers is
 * a failure mode with no upside — see `sanitise` below.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { trimEdges, trimTrailing, type ByokVendorId, type RuntimeEngine } from '@harness/core';

import { BYOK_VENDOR_BASE_URL, DEFAULT_LOCAL_BASE_URL, loopbackOrigin } from '@harness/runtime';

import { log } from './logger.js';
import { rememberSecretForRedaction, type SecretVault } from './vault.js';

/* ------------------------------------------------------------------ */
/* Shape                                                               */
/* ------------------------------------------------------------------ */

/**
 * The engines a user may choose. `mock` is not one of them; see the header.
 * `local` is an open model on this computer (runtime local.ts): no key, no bill.
 */
export const SELECTABLE_ENGINES = ['copilot', 'lobstack', 'byok', 'local'] as const;
export type SelectableEngine = (typeof SELECTABLE_ENGINES)[number];

export function isSelectableEngine(v: unknown): v is SelectableEngine {
  return typeof v === 'string' && (SELECTABLE_ENGINES as readonly string[]).includes(v);
}

/** Which vendor a BYOK key belongs to. Decides the wire format, not just the host. */
export const BYOK_VENDORS = ['openai', 'anthropic', 'xai', 'gemini'] as const satisfies readonly ByokVendorId[];
export type ByokVendor = (typeof BYOK_VENDORS)[number];

export function isByokVendor(v: unknown): v is ByokVendor {
  return typeof v === 'string' && (BYOK_VENDORS as readonly string[]).includes(v);
}

export interface ProviderSettings {
  /**
   * WORKSPACE-GLOBAL, ON PURPOSE.
   *
   * There is one engine for the whole install, not one per bot. A per-bot
   * engine override was considered (issue #62) and left out: the engine is
   * also the billing and metering path, and keeping it single means every
   * bot's spend lands on one ledger -- one Gateway org, one Copilot seat, or
   * one vendor account -- instead of a workspace whose cost is split across
   * whichever bots happened to be pointed where. What #62 did change is that
   * BYOK keeps a key per vendor (`byokCredentialRef`), so moving the whole
   * workspace between vendors costs a click, not a re-paste.
   */
  engine: SelectableEngine;
  lobstack: {
    /**
     * Where the Gateway lives. Overridable because a self-hosted Gateway is a
     * supported deployment, and because pointing a build at staging should not
     * require a rebuild.
     */
    baseUrl: string;
    /**
     * Who the stored key belongs to, as the last "Sign in with Lobstack"
     * reported it. Not a secret, and not proof of anything: it is the line the
     * app shows beside the key's last four characters so a person can tell
     * which account this computer is on. Cleared whenever the key changes by
     * any other route, because then it would name the wrong account.
     */
    orgName: string;
    /**
     * The origin the stored key was saved to be sent to. Not a secret: it is
     * what lets `provider.set` refuse to send that key anywhere else. Empty for
     * a key saved before 2026-10-17, which is bound to wherever the settings
     * send it today.
     */
    keyOrigin: string;
  };
  byok: {
    /**
     * The vendor in use. Each vendor keeps its own key in the vault (see
     * `byokCredentialRef`), so changing this switches keys rather than
     * overwriting one.
     */
    vendor: ByokVendor;
    /** Empty means "the vendor's own default host". Set it for a proxy. */
    baseUrl: string;
    /**
     * Per vendor, the origin its stored key was saved for. Per vendor because
     * the base URL is one field shared by both: an OpenAI key saved for
     * api.openai.com must not follow the field to a proxy typed for Anthropic.
     */
    keyOrigins: Partial<Record<ByokVendor, string>>;
  };
  local: {
    /**
     * The model server's origin, on this computer only. Empty means the
     * server Lobstack runs itself (the llama-server sidecar); set it to use
     * another, such as an Ollama at http://127.0.0.1:11434. No key is stored
     * or sent for it, so there is no binding to keep.
     */
    baseUrl: string;
    /** The installed model's id, as the server lists it. Empty: whatever it lists first. */
    model: string;
  };
}

export const DEFAULT_LOBSTACK_BASE_URL = 'https://www.lobstack.ai';

/**
 * `www`, not the apex, and it is load-bearing.
 *
 * `lobstack.ai` answers a 307 to `www.lobstack.ai`, and RFC 9110 requires a
 * client to drop `Authorization` when a redirect changes host — so an apex base
 * URL hands a customer with a perfectly good key a 401 reading "missing
 * credentials". The Gateway adapter carries its own workaround for this
 * (`fetchKeepingAuth`), but defaulting to the host that does not redirect means
 * the workaround is a safety net rather than the load path.
 */

/**
 * The Gateway's HOST, from whatever a person actually pasted.
 *
 * THE 404 THIS EXISTS TO PREVENT
 *
 * The adapter builds its calls as `${baseUrl}/api/v1/usage` and
 * `${baseUrl}/api/gateway/v1/models`, so this field has to hold an origin. But
 * "the Lobstack Gateway base URL" already means something else everywhere
 * else: it is `https://www.lobstack.ai/api/gateway/v1`, because that is the
 * string our own docs tell you to put in an OpenAI SDK's `baseURL`. Somebody
 * who has just wired up the SDK pastes exactly that, and gets
 *
 *     https://www.lobstack.ai/api/gateway/v1/api/v1/usage  ->  404
 *
 * which surfaces as "Could not reach the Lobstack Gateway to check the key:
 * HTTP 404" — a message that points at the network or at us being down, and
 * not at the one field that is wrong. It happened to the person who wrote the
 * docs, which is about as clear a signal as a design gets.
 *
 * So the field accepts either. A trailing API path that this product publishes
 * is stripped; anything else in the path is kept, because a self-hosted
 * Gateway behind a prefix (`https://gw.example.com/lobstack`) is a real
 * deployment and not a mistake. Only the suffixes we ourselves hand out are
 * treated as noise — this does not go guessing at arbitrary paths.
 */
const GATEWAY_PATH_SUFFIXES = ['/api/gateway/v1', '/api/gateway', '/api/v1', '/v1'];

export function normaliseGatewayBaseUrl(raw: string): string {
  const trimmed = trimTrailing(raw.trim(), '/');
  if (!trimmed) return '';

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    // Not a URL at all. Returning '' hands the caller the shipped default,
    // which is a working Gateway — better than a stored string that cannot
    // produce a request.
    return '';
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return '';
  if (url.username || url.password || url.search || url.hash) return '';

  let path = trimTrailing(url.pathname, '/');
  for (const suffix of GATEWAY_PATH_SUFFIXES) {
    if (path.toLowerCase().endsWith(suffix)) {
      path = path.slice(0, -suffix.length);
      break;
    }
  }

  return trimTrailing(`${url.origin}${path}`, '/');
}

/**
 * Whether a base URL may be given a key: https anywhere, plain http only on
 * this computer (Ollama, LM Studio, a llama-server on localhost).
 *
 * The engine sends its key as `Authorization: Bearer` to whatever this says.
 * Over plain http to anywhere else, that key crosses the network readable by
 * anyone on the path -- a café's Wi-Fi, a captive portal, a proxy. Returns the
 * reason in words, or null when the URL is fine. Empty means the default host,
 * which is https.
 */
export function baseUrlRefusal(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return `"${trimmed}" is not a web address.`;
  }
  if (url.protocol === 'https:') return null;
  if (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)) return null;
  return url.protocol === 'http:'
    ? 'A key can only be sent over HTTPS, or over plain HTTP to this computer (localhost, 127.0.0.1 or [::1]).'
    : `"${url.protocol}" is not a web address the engine can call.`;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** An http(s) origin, or '' for anything else. For values read from a file. */
function originOrEmpty(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const url = new URL(raw.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : '';
  } catch {
    return '';
  }
}

/**
 * Record which origin a stored key belongs to, on the settings that will be
 * written with it. Cleared with the key.
 */
export function bindKey(
  settings: ProviderSettings,
  engine: 'lobstack' | 'byok',
  vendor: ByokVendor,
  origin: string,
): void {
  if (engine === 'lobstack') settings.lobstack.keyOrigin = origin;
  else if (origin) settings.byok.keyOrigins[vendor] = origin;
  else delete settings.byok.keyOrigins[vendor];
}

/** The origin a stored key was saved for, or '' when it predates binding. */
export function boundOrigin(settings: ProviderSettings, engine: 'lobstack' | 'byok', vendor: ByokVendor): string {
  return engine === 'lobstack' ? settings.lobstack.keyOrigin : (settings.byok.keyOrigins[vendor] ?? '');
}

/** The origin a key for `engine` (and `vendor`) is sent to under these settings. */
export function keyDestination(
  settings: ProviderSettings,
  engine: 'lobstack' | 'byok',
  vendor: ByokVendor,
  byokDefaults: Record<ByokVendor, string>,
): string {
  const base =
    engine === 'lobstack'
      ? settings.lobstack.baseUrl || DEFAULT_LOBSTACK_BASE_URL
      : settings.byok.baseUrl || byokDefaults[vendor];
  try {
    return new URL(base).origin;
  } catch {
    return base;
  }
}

/** What a new install runs on. See "THE DEFAULT" in the header. */
export const DEFAULT_ENGINE: SelectableEngine = 'lobstack';

/** What an install from before 0.7 was running on without saying so. */
export const LEGACY_DEFAULT_ENGINE: SelectableEngine = 'copilot';

export function defaultProviderSettings(): ProviderSettings {
  return {
    engine: DEFAULT_ENGINE,
    lobstack: { baseUrl: DEFAULT_LOBSTACK_BASE_URL, orgName: '', keyOrigin: '' },
    byok: { vendor: 'anthropic', baseUrl: '', keyOrigins: {} },
    local: { baseUrl: '', model: '' },
  };
}

/* ------------------------------------------------------------------ */
/* Credentials                                                         */
/* ------------------------------------------------------------------ */

/**
 * The vault reference a provider's credential lives under.
 *
 * Namespaced with a prefix a connector cannot produce: connector refs are
 * `connector:<id>` (see ConnectorManager), so `provider:<engine>` cannot
 * collide with one however a connector is named.
 *
 * Only the Gateway's key still lives at `provider:<engine>`. BYOK keys are
 * per vendor, at `byokCredentialRef`; `provider:byok` is the single slot every
 * vendor used to share, read now only by `upgradeByokCredential`.
 */
export function credentialRef(engine: SelectableEngine): string {
  return `provider:${engine}`;
}

/** Where every BYOK key lived before #62: one slot, whatever the vendor. */
export const LEGACY_BYOK_REF = credentialRef('byok');

/**
 * The vault reference a BYOK vendor's key lives under: `provider:byok:openai`.
 *
 * Still under `provider:`, so still impossible to confuse with a connector's
 * `connector:<id>`. And it cannot collide with `provider:<engine>` either:
 * engine names carry no colon, so `provider:byok:<vendor>` is never the ref of
 * an engine. A vendor added later -- a native Gemini or Bedrock adapter --
 * gets its own ref by joining `BYOK_VENDORS`, with nothing here to change.
 */
export function byokCredentialRef(vendor: ByokVendor): string {
  return `${LEGACY_BYOK_REF}:${vendor}`;
}

async function readRef(vault: SecretVault, ref: string): Promise<string> {
  const key = ((await vault.get(ref)).apiKey ?? '').trim();
  // Anything we are about to hand to an HTTP client is also something that can
  // end up in a log line or an error body. The redactor is the only reason a
  // stack trace from the engine is safe to show a user verbatim.
  if (key) rememberSecretForRedaction(key);
  return key;
}

async function writeRef(vault: SecretVault, ref: string, key: string): Promise<boolean> {
  const trimmed = key.trim();
  if (!trimmed) {
    await vault.remove(ref);
    return false;
  }
  await vault.put(ref, { apiKey: trimmed });
  rememberSecretForRedaction(trimmed);
  return true;
}

/**
 * The stored Gateway key, or `''` when there is none.
 *
 * Typed to `'lobstack'` alone so nothing can reach the retired shared BYOK
 * slot by accident; BYOK keys go through `readByokCredential`.
 */
export async function readCredential(vault: SecretVault, engine: 'lobstack', baseUrl?: string): Promise<string> {
  if (baseUrl !== undefined) {
    const entry = await vault.get(credentialRef(engine));
    const bound = entry.origin ?? DEFAULT_LOBSTACK_BASE_URL;
    if (!credentialOrigin(baseUrl) || credentialOrigin(baseUrl) !== bound) return '';
  }
  return readRef(vault, credentialRef(engine));
}

/** Store the Gateway key, or clear it when `key` is empty. Returns whether one is now set. */
export async function writeCredential(
  vault: SecretVault, engine: 'lobstack', key: string, baseUrl = DEFAULT_LOBSTACK_BASE_URL,
): Promise<boolean> {
  const trimmed = key.trim();
  if (!trimmed) return writeRef(vault, credentialRef(engine), '');
  const origin = credentialOrigin(baseUrl);
  if (!origin) throw new Error('Gateway credentials require HTTPS (HTTP is allowed only on loopback).');
  await vault.put(credentialRef(engine), { apiKey: trimmed, origin });
  rememberSecretForRedaction(trimmed);
  return true;
}

function credentialOrigin(raw: string): string {
  const base = normaliseGatewayBaseUrl(raw);
  if (!base) return '';
  const url = new URL(base);
  if (url.origin === 'https://lobstack.ai') return DEFAULT_LOBSTACK_BASE_URL;
  return url.origin;
}

export async function hasCredential(vault: SecretVault, engine: 'lobstack'): Promise<boolean> {
  return (await readCredential(vault, engine)).length > 0;
}

/** One vendor's stored BYOK key, or `''`. The other vendors' keys are not touched. */
export function readByokCredential(vault: SecretVault, vendor: ByokVendor): Promise<string> {
  return readRef(vault, byokCredentialRef(vendor));
}

/** Store one vendor's key, or clear it when `key` is empty. Other vendors keep theirs. */
export function writeByokCredential(vault: SecretVault, vendor: ByokVendor, key: string): Promise<boolean> {
  return writeRef(vault, byokCredentialRef(vendor), key);
}

/** Which vendors have a key stored. Booleans only -- this is what the UI gets. */
export async function storedByokVendors(vault: SecretVault): Promise<Record<ByokVendor, boolean>> {
  const out = {} as Record<ByokVendor, boolean>;
  for (const vendor of BYOK_VENDORS) out[vendor] = (await readByokCredential(vault, vendor)).length > 0;
  return out;
}

export type ByokUpgrade =
  /** Nothing in the old slot: a new install, or one already upgraded. */
  | { status: 'none' }
  /** The old slot's key now lives under `vendor`, and the old slot is gone. */
  | { status: 'moved'; vendor: ByokVendor }
  /** The old slot was left exactly as it was. `reason` is safe to log: it never holds the key. */
  | { status: 'kept'; vendor: ByokVendor; reason: string };

/**
 * Move a key from the shared `provider:byok` slot to its vendor's own slot.
 *
 * Runs at daemon start (main.ts), before the engine is resolved, so someone
 * upgrading keeps running on their key without opening Settings. It is a
 * vault-to-vault move because the key never lived in the database: no SQLite
 * migration is involved, and none could do this -- the database cannot read
 * the vault.
 *
 * The vendor it lands under is the one `provider.json` names now. The old slot
 * held whatever key was last saved, and the vendor was saved beside it, so the
 * current vendor is the one that key was being sent to.
 *
 * One-way safe. The old entry is removed only after the new one reads back
 * equal. Anything else -- an entry that will not decrypt, a different key
 * already under the vendor -- leaves the old slot untouched and says why, so a
 * failed upgrade costs a re-paste at worst and never a key. Idempotent: once
 * the old slot is gone it returns `none`.
 */
export async function upgradeByokCredential(vault: SecretVault, vendor: ByokVendor): Promise<ByokUpgrade> {
  if (!(await vault.has(LEGACY_BYOK_REF))) return { status: 'none' };

  const legacy = await readRef(vault, LEGACY_BYOK_REF);
  if (!legacy) {
    return {
      status: 'kept',
      vendor,
      reason: 'the stored key could not be read (it may have been written under a different vault key)',
    };
  }

  const current = await readByokCredential(vault, vendor);
  if (current && current !== legacy) {
    return { status: 'kept', vendor, reason: `a different key is already stored for ${vendor}` };
  }
  if (!current) {
    await writeByokCredential(vault, vendor, legacy);
    if ((await readByokCredential(vault, vendor)) !== legacy) {
      return { status: 'kept', vendor, reason: `the key did not read back from its new place under ${vendor}` };
    }
  }
  await vault.remove(LEGACY_BYOK_REF);
  return { status: 'moved', vendor };
}

/**
 * Enough to render a credential without disclosing it.
 *
 * Last four characters only, and only when there are enough characters that
 * four of them are not most of the key. A user needs to recognise *which* key
 * is stored; nobody needs to read it back out of the window they typed it into.
 */
export function describeCredential(key: string): string {
  if (!key) return '';
  if (key.length <= 8) return '••••';
  return `••••${key.slice(-4)}`;
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

interface ProviderFile {
  version: 1;
  settings: ProviderSettings;
}

/**
 * Coerce whatever is on disk into something the daemon can act on.
 *
 * A settings file is user-writable and survives upgrades, so every field is
 * treated as untrusted: an unknown engine, a `mock` engine, a missing section
 * or an outright corrupt file all resolve to the shipped default rather than
 * throwing. A daemon that will not boot because a JSON file has a typo in it is
 * a worse outcome than one that boots on defaults and says so in the UI.
 */
export function sanitise(raw: unknown): ProviderSettings {
  const base = defaultProviderSettings();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;

  // `mock` deliberately cannot be selected here — see the header.
  if (isSelectableEngine(r.engine)) base.engine = r.engine;

  const lob = r.lobstack as Record<string, unknown> | undefined;
  if (lob && typeof lob.baseUrl === 'string' && lob.baseUrl.trim()) {
    // Normalised on the way IN as well as on the way out, so a settings file
    // written by an older build — or by hand — is repaired the first time it
    // is read rather than continuing to 404 until somebody edits the field.
    const cleaned = normaliseGatewayBaseUrl(lob.baseUrl);
    if (cleaned) base.lobstack.baseUrl = cleaned;
  }
  if (lob && typeof lob.orgName === 'string') {
    // Shown as text, never parsed: one line, no control characters, bounded.
    base.lobstack.orgName = lob.orgName.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
  }
  if (lob) base.lobstack.keyOrigin = originOrEmpty(lob.keyOrigin);

  const byok = r.byok as Record<string, unknown> | undefined;
  if (byok) {
    if (isByokVendor(byok.vendor)) base.byok.vendor = byok.vendor;
    if (typeof byok.baseUrl === 'string') base.byok.baseUrl = trimTrailing(byok.baseUrl.trim(), '/');
    const origins = (byok.keyOrigins ?? {}) as Record<string, unknown>;
    for (const vendor of BYOK_VENDORS) {
      const origin = originOrEmpty(origins[vendor]);
      if (origin) base.byok.keyOrigins[vendor] = origin;
    }
  }

  const local = r.local as Record<string, unknown> | undefined;
  if (local) {
    // Loopback or nothing: a hand-edited address elsewhere would send every
    // conversation off this computer, which is the one thing this engine promises not to do.
    if (typeof local.baseUrl === 'string') base.local.baseUrl = loopbackOrigin(local.baseUrl) ?? '';
    if (typeof local.model === 'string') {
      base.local.model = local.model.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
    }
  }

  return base;
}

/** Why a local model address is refused, or null when it is fine (this computer only; empty is the built-in server). */
export function localBaseUrlRefusal(raw: string): string | null {
  if (!raw.trim()) return null;
  return loopbackOrigin(raw) ? null : 'A local model has to run on this computer: use an address on localhost, 127.0.0.1 or [::1].';
}

export function readProviderSettings(file: string): ProviderSettings {
  if (!existsSync(file)) return defaultProviderSettings();
  /* A settings file that EXISTS belongs to an install that has run before.
     If it is corrupt or names no engine, the engine it was running on is
     unknown — and before 2026-09-28 the unnamed default was Copilot. Falling
     back to the new default here would quietly move an existing user onto a
     sign-in screen, which is the one thing the upgrade guard exists to
     prevent. So an unreadable file means Copilot, not the new default. */
  const legacy = (): ProviderSettings => ({ ...defaultProviderSettings(), engine: LEGACY_DEFAULT_ENGINE });
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as ProviderFile;
    const raw = parsed?.settings as unknown as Record<string, unknown> | undefined;
    const clean = sanitise(raw);
    if (!raw || !isSelectableEngine(raw.engine)) clean.engine = LEGACY_DEFAULT_ENGINE;
    return clean;
  } catch {
    // A corrupt file is not worth a crash and not worth silently rewriting:
    // the user gets the legacy default, and the file stays put to look at.
    return legacy();
  }
}

export function writeProviderSettings(file: string, settings: ProviderSettings): ProviderSettings {
  const clean = sanitise(settings);
  mkdirSync(dirname(file), { recursive: true });
  const body: ProviderFile = { version: 1, settings: clean };
  writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
  return clean;
}

/* ------------------------------------------------------------------ */
/* The default, written down once                                      */
/* ------------------------------------------------------------------ */

/**
 * Whether this data directory already held an install before this start.
 *
 * Must be asked BEFORE anything this start creates is on disk: `loadConfig`
 * makes the data directory, `sessions/`, `work/` and the socket token, and
 * opening the vault writes `vault.key`, so none of those can tell a first
 * start from the hundredth. What only a previous run leaves behind:
 *
 *   workspaces/   the registry, created on every start since 0.5 -- the
 *                 signal nearly every real install has
 *   the database  `harness.db`, the single database from before
 *                 workspaces not yet adopted into the registry -- or the
 *                 file `--db=` pins, when it already exists
 *   vault.json    written on the first stored secret, by any version
 *
 * Any one is enough. A false "existing" costs a fresh install the new default
 * (it gets Copilot, and the gate offers Lobstack sign-in anyway); a false
 * "fresh" would silently move a working install onto an engine it never
 * chose, which is the failure this exists to prevent. So it leans "existing".
 */
export function isExistingInstall(paths: {
  dataDir: string;
  vaultFile: string;
  dbFile: string;
}): boolean {
  return (
    existsSync(join(paths.dataDir, 'workspaces')) ||
    existsSync(paths.dbFile) ||
    existsSync(paths.vaultFile)
  );
}

/**
 * Write `provider.json` if there is none, and say which engine it chose.
 *
 * Returns null when a settings file was already there (it is never touched --
 * not even a corrupt one, which the user may want to look at).
 */
export function settleDefaultEngine(file: string, existingInstall: boolean): SelectableEngine | null {
  if (existsSync(file)) return null;
  const settings = defaultProviderSettings();
  settings.engine = existingInstall ? LEGACY_DEFAULT_ENGINE : DEFAULT_ENGINE;
  writeProviderSettings(file, settings);
  return settings.engine;
}

/**
 * The `x-lobstack-client` value: `lobstack-app/0.8.0`.
 *
 * `gatewayClient` from product.config.json when it is set, which Lobstack's is:
 * the app shares its name with the company, and a plain `lobstack/…` would be
 * taken for the website's own traffic. Otherwise the display name as a slug --
 * never the id, which is `agent-harness` for the data directory's sake -- so a
 * white-label build reports the name its people know without configuring
 * anything. 0.7.0 and earlier sent `lob-bot/…`; the site counts both as the app.
 */
export function gatewayClientId(
  product: { displayName: string; gatewayClient?: string },
  version: string,
): string {
  // trimEdges, not /^-+|-+$/g, which is polynomial on a run of '-' (CodeQL).
  const slug = trimEdges((product.gatewayClient?.trim() || product.displayName).toLowerCase().replace(/[^a-z0-9]+/g, '-'), '-').slice(0, 40);
  const v = version.trim().replace(/[^0-9A-Za-z.+-]/g, '') || '0.0.0';
  return `${slug || 'lobstack-app'}/${v}`;
}

/* ------------------------------------------------------------------ */
/* Resolution                                                          */
/* ------------------------------------------------------------------ */

export interface ResolvedProvider {
  engine: RuntimeEngine;
  apiKey: string;
  baseUrl: string;
  vendor: ByokVendor;
  /** The local engine's model, '' for whatever the server lists first. */
  localModel: string;
  /** True when a flag or env var overrode the stored choice. */
  overridden: boolean;
}

/**
 * The engine this process will actually run, and what to build it with.
 *
 * `override` is the value `config.ts` resolved from `--engine` / `HARNESS_ENGINE`
 * — already validated there — or null when neither was given. It wins, because
 * every automated path in this repo passes `--engine=mock` and CI asserts that
 * they do; a stored setting that could override a test harness would make those
 * runs non-deterministic and, worse, occasionally expensive.
 */
export async function resolveProvider(
  settings: ProviderSettings,
  vault: SecretVault,
  override: RuntimeEngine | null,
  /** Legacy `--lobstack-key` / `LOBSTACK_API_KEY`, which still wins if present. */
  keyOverride = '',
  /** Legacy `--lobstack-url` / `LOBSTACK_BASE_URL`. */
  urlOverride = '',
  /**
   * The address of the model server Lobstack runs itself, when it is running
   * (llama sidecar). Used by the local engine only when no other address is stored.
   */
  localServer = '',
): Promise<ResolvedProvider> {
  const engine: RuntimeEngine = override ?? settings.engine;
  const overridden = override != null && override !== settings.engine;
  const gatewayBase = normaliseGatewayBaseUrl(urlOverride.trim() || settings.lobstack.baseUrl || DEFAULT_LOBSTACK_BASE_URL);
  if (engine === 'lobstack' && !gatewayBase) {
    throw new Error('Gateway credentials require a valid HTTPS address (HTTP is allowed only on loopback).');
  }

  // `mock` and `copilot` take no credential of ours: Copilot authenticates
  // through its own CLI, and mock authenticates against nothing.
  // BYOK reads the key of the vendor in use; the other vendors' keys wait.
  let stored =
    engine === 'lobstack'
      ? await readCredential(vault, 'lobstack', gatewayBase)
      : engine === 'byok'
        ? await readByokCredential(vault, settings.byok.vendor)
        : '';
  // A BYOK key goes only where it was saved to go, checked here too and not
  // only when settings change: a bot with file tools can edit provider.json,
  // and the next start would otherwise hand the key to the host it names.
  if (engine === 'byok' && stored) {
    const bound = boundOrigin(settings, 'byok', settings.byok.vendor);
    const to = keyDestination(settings, 'byok', settings.byok.vendor, BYOK_VENDOR_BASE_URL);
    if (bound && bound !== to) {
      log().warn('security', 'withheld a provider key: the saved address no longer matches where it was saved for', {
        vendor: settings.byok.vendor,
        savedFor: bound,
        now: to,
      });
      stored = '';
    }
  }
  // The legacy key flag is a LOBSTACK key; it must never become a BYOK one.
  const overrideMatches = credentialOrigin(gatewayBase) === credentialOrigin(urlOverride.trim() || DEFAULT_LOBSTACK_BASE_URL);
  const apiKey = ((engine === 'lobstack' && overrideMatches ? keyOverride.trim() : '') || stored) ?? '';
  if (apiKey) rememberSecretForRedaction(apiKey);

  const baseUrl =
    engine === 'byok'
      ? settings.byok.baseUrl
      : engine === 'local'
        ? settings.local.baseUrl || localServer.trim() || DEFAULT_LOCAL_BASE_URL
        : gatewayBase;

  return { engine, apiKey, baseUrl, vendor: settings.byok.vendor, localModel: settings.local.model, overridden };
}

/**
 * The Gateway's web search, for the built-in `web_search` tool, when the bot
 * runs on the Lobstack engine with a key. On Copilot or your own key, main.ts
 * passes the app's Lobstack sign-in here as a Lobstack engine (`signedInSearch`)
 * so a signed-in person's bots still search through Lobstack; with no sign-in
 * at all they search in their own browser (browser/src/web.ts).
 */
export function webSearchAccess(resolved: Pick<ResolvedProvider, 'engine' | 'apiKey' | 'baseUrl'>): {
  url: string;
  apiKey: string;
} | null {
  if (resolved.engine !== 'lobstack' || !resolved.apiKey) return null;
  const base = trimTrailing(resolved.baseUrl || DEFAULT_LOBSTACK_BASE_URL, '/');
  return { url: `${base}/api/gateway/v1/search`, apiKey: resolved.apiKey };
}

/**
 * What the UI needs to render the provider screen. Never carries a secret.
 */
export interface ProviderStatus {
  engine: RuntimeEngine;
  /** The stored choice, which differs from `engine` when a flag overrode it. */
  configured: SelectableEngine;
  /** True when a flag or env var is in force, so the UI can say the picker is inert. */
  overridden: boolean;
  lobstack: {
    baseUrl: string;
    hasKey: boolean;
    keyHint: string;
    orgName: string;
    signIn: { claimId: string; url: string; code: string; expiresAt: string } | null;
  };
  /**
   * `hasKey` and `keyHint` describe the vendor in use. `stored` says, per
   * vendor, whether a key is there -- a boolean and nothing more, so a key
   * that is not in use is never even partly shown.
   */
  byok: {
    vendor: ByokVendor;
    baseUrl: string;
    hasKey: boolean;
    keyHint: string;
    stored: Record<ByokVendor, boolean>;
  };
  local: { baseUrl: string; model: string };
}

export async function describeProviders(
  settings: ProviderSettings,
  vault: SecretVault,
  active: RuntimeEngine,
  overridden: boolean,
): Promise<ProviderStatus> {
  const lobKey = await readCredential(vault, 'lobstack', settings.lobstack.baseUrl);
  const byokKey = await readByokCredential(vault, settings.byok.vendor);
  return {
    engine: active,
    configured: settings.engine,
    overridden,
    lobstack: {
      baseUrl: settings.lobstack.baseUrl,
      hasKey: lobKey.length > 0,
      keyHint: describeCredential(lobKey),
      // An organisation with no key is a leftover, not an account.
      orgName: lobKey ? settings.lobstack.orgName : '',
      // Filled in by the RPC layer, which owns the sign-in in flight.
      signIn: null,
    },
    byok: {
      vendor: settings.byok.vendor,
      baseUrl: settings.byok.baseUrl,
      hasKey: byokKey.length > 0,
      keyHint: describeCredential(byokKey),
      stored: await storedByokVendors(vault),
    },
    local: { baseUrl: settings.local.baseUrl, model: settings.local.model },
  };
}

/* ------------------------------------------------------------------ */
/* Web search keys                                                     */
/* ------------------------------------------------------------------ */

/**
 * The person's own keys for a search API (Brave Search, Tavily), in the
 * vault beside the provider keys and read the same way. `web_search` tries
 * them before the Lobstack API and before the browser (browser/src/search.ts).
 * They reach the browser server through its environment, never its command
 * line, and nothing logs them: `readRef` registers each for redaction.
 */
export const SEARCH_KEY_PROVIDERS = ['brave', 'tavily'] as const;
export type SearchKeyProviderId = (typeof SEARCH_KEY_PROVIDERS)[number];

export function isSearchKeyProvider(value: unknown): value is SearchKeyProviderId {
  return typeof value === 'string' && (SEARCH_KEY_PROVIDERS as readonly string[]).includes(value);
}

export function searchKeyRef(provider: SearchKeyProviderId): string {
  return `search:${provider}`;
}

export function readSearchKey(vault: SecretVault, provider: SearchKeyProviderId): Promise<string> {
  return readRef(vault, searchKeyRef(provider));
}

/** Save a search key, or forget it with ''. Returns whether one is now saved. */
export function writeSearchKey(vault: SecretVault, provider: SearchKeyProviderId, key: string): Promise<boolean> {
  return writeRef(vault, searchKeyRef(provider), key);
}

/** The browser server's environment for the saved keys. Empty when none is saved. */
export async function searchKeyEnv(vault: SecretVault): Promise<Record<string, string>> {
  const brave = await readSearchKey(vault, 'brave');
  const tavily = await readSearchKey(vault, 'tavily');
  return {
    ...(brave ? { HARNESS_BRAVE_API_KEY: brave } : {}),
    ...(tavily ? { HARNESS_TAVILY_API_KEY: tavily } : {}),
  };
}

/** A key as Settings may show it: the last four characters, or nothing. */
export function searchKeyHint(key: string): string {
  return key.length >= 12 ? `…${key.slice(-4)}` : key ? 'saved' : '';
}
