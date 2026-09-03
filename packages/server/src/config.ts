import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

/**
 * Product identity is read from product.config.json at the repo root and
 * carried to the client in the bootstrap payload. It is the only place a name
 * lives, so rebranding is one file.
 */
export interface ProductConfig {
  id: string;
  displayName: string;
  shortName: string;
  tagline: string;
  accentColor: string;
  dataDirName: string;
  bundleIdentifier: string;
}

const HERE = fileURLToPath(new URL('.', import.meta.url));

function loadProduct(): ProductConfig {
  const candidates = [
    process.env.HARNESS_PRODUCT_CONFIG,
    resolve(HERE, '../../../product.config.json'),
    resolve(process.cwd(), 'product.config.json'),
  ].filter((p): p is string => Boolean(p));

  for (const path of candidates) {
    try {
      const raw = JSON.parse(readFileSync(path, 'utf8')) as Partial<ProductConfig>;
      return {
        id: raw.id ?? 'agent-harness',
        displayName: raw.displayName ?? 'Workspace',
        shortName: raw.shortName ?? raw.displayName ?? 'Workspace',
        tagline: raw.tagline ?? '',
        accentColor: raw.accentColor ?? '#1D6B52',
        dataDirName: raw.dataDirName ?? 'agent-harness',
        bundleIdentifier: raw.bundleIdentifier ?? 'com.example.agent-harness',
      };
    } catch {
      // try the next candidate
    }
  }
  throw new Error(
    `Could not read product.config.json. Looked in:\n  ${candidates.join('\n  ')}`,
  );
}

/** Per-OS application data directory, so the database is not left in cwd. */
function defaultDataDir(dirName: string): string {
  const home = homedir();
  if (process.platform === 'win32') {
    return join(process.env.APPDATA ?? join(home, 'AppData', 'Roaming'), dirName);
  }
  if (process.platform === 'darwin') {
    return join(home, 'Library', 'Application Support', dirName);
  }
  return join(process.env.XDG_DATA_HOME ?? join(home, '.local', 'share'), dirName);
}

export interface ServerConfig {
  product: ProductConfig;
  dataDir: string;
  dbFile: string;
  vaultFile: string;
  sessionDir: string;
  host: string;
  port: number;
  engine: 'copilot' | 'mock';
  /** Where the agent is allowed to treat files as its working directory. */
  workDir: string;
  /**
   * Shared secret for the socket. Generated on first run and written to
   * `token` in the data directory with owner-only permissions, so the desktop
   * shell (running as the same user) can read it and nothing else can.
   */
  token: string;
  /** Extra browser origins allowed to connect. */
  allowedOrigins: string[];
}

/** Read the daemon token, creating one on first run. */
function loadToken(dataDir: string): string {
  const file = join(dataDir, 'token');
  try {
    const existing = readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch {
    // fall through and mint one
  }
  const token = randomBytes(32).toString('base64url');
  writeFileSync(file, token, { mode: 0o600 });
  return token;
}

export function loadConfig(argv = process.argv.slice(2)): ServerConfig {
  const product = loadProduct();
  const flags = new Map<string, string>();
  for (const arg of argv) {
    const m = /^--([^=]+)=(.*)$/.exec(arg);
    if (m && m[1] && m[2] !== undefined) flags.set(m[1], m[2]);
    else if (arg.startsWith('--')) flags.set(arg.slice(2), 'true');
  }

  const pick = (flag: string, env: string, fallback: string): string =>
    flags.get(flag) ?? process.env[env] ?? fallback;

  const dataDir = pick('data-dir', 'HARNESS_DATA_DIR', defaultDataDir(product.dataDirName));
  const engineRaw = pick('engine', 'HARNESS_ENGINE', 'mock');
  if (engineRaw !== 'copilot' && engineRaw !== 'mock') {
    throw new Error(`Unknown engine "${engineRaw}". Use --engine=copilot or --engine=mock.`);
  }

  mkdirSync(dataDir, { recursive: true });
  const sessionDir = join(dataDir, 'sessions');
  mkdirSync(sessionDir, { recursive: true });
  const workDir = pick('work-dir', 'HARNESS_WORK_DIR', join(dataDir, 'work'));
  mkdirSync(workDir, { recursive: true });

  return {
    product,
    dataDir,
    dbFile: pick('db', 'HARNESS_DB', join(dataDir, 'harness.db')),
    vaultFile: join(dataDir, 'vault.json'),
    sessionDir,
    host: pick('host', 'HARNESS_HOST', '127.0.0.1'),
    port: Number(pick('port', 'HARNESS_PORT', '8787')),
    engine: engineRaw,
    workDir,
    token: process.env.HARNESS_TOKEN ?? loadToken(dataDir),
    allowedOrigins: (process.env.HARNESS_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  };
}
