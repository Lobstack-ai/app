import type { ChangedFileStatus, MethodParams, RepoBranches, RepoFile, RepoGrep, RepoTree } from '@harness/core';

/*
 * The Code tab, pretending: api-gateway as a small repository with a few
 * branches, and the Fastify conversation's working copy -- the same three
 * changes the Changes panel shows (package.json, src/server.ts, a new
 * src/routes/health.ts), so the two agree when filmed side by side.
 */

const ago = (min: number): string => new Date(Date.now() - min * 60_000).toISOString();

const PACKAGE_JSON = (fastify: string): string => `{
  "name": "api-gateway",
  "version": "2.14.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "build": "tsc -p tsconfig.json",
    "test": "vitest run",
    "lint": "eslint ."
  },
  "engines": {
    "node": ">=20"
  },
  "dependencies": {
    "fastify": "${fastify}",
    "@fastify/cors": "^9.0.1",
    "@fastify/rate-limit": "^9.1.0",
    "pino": "^9.4.0",
    "zod": "^3.23.8"
  },
  "devDependencies": {
    "@types/node": "^22.7.4",
    "tsx": "^4.19.1",
    "typescript": "^5.6.2",
    "vitest": "^2.1.2"
  }
}
`;

const SERVER = (next: boolean): string => `import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { logger } from './logger.js';
import { routes } from './routes/index.js';
${next ? "import { health } from './routes/health.js';\n" : ''}
/**
 * The gateway: one Fastify instance, CORS for the dashboard, a rate limit
 * per API key, and every route under /v1.
 */
export interface BuildOptions {
  /** Requests per minute, per key. */
  rateLimit?: number;
}

export async function build(opts: BuildOptions = {}) {
  const app = Fastify({ logger });
${next ? '  await app.register(cors, { origin: true });' : '  app.register(cors, { origin: true });'}
  await app.register(rateLimit, {
    max: opts.rateLimit ?? 600,
    timeWindow: '1 minute',
    keyGenerator: (req) => String(req.headers['x-api-key'] ?? req.ip),
  });

${
  next
    ? `  app.setErrorHandler((err, _req, reply) => {
    reply.code(err.statusCode ?? 500).send({ error: err.message });`
    : `  app.setErrorHandler((err, req, reply) => {
    reply.code(err.statusCode || 500).send({ error: err.message });`
}
  });

  await app.register(routes, { prefix: '/v1' });
${next ? '  await app.register(health);\n' : ''}  return app;
}
`;

const HEALTH = `import type { FastifyInstance } from 'fastify';

export async function health(app: FastifyInstance): Promise<void> {
  app.get('/health', async () => ({ ok: true }));
}
`;

const COMMON: Record<string, string> = {
  'README.md': `# api-gateway

The public API in front of Northwind's services. Fastify, one process, every
route under \`/v1\`.

## Running it

\`\`\`bash
pnpm install
pnpm dev
\`\`\`

The rate limit is per API key (\`x-api-key\`), 600 a minute unless
\`RATE_LIMIT\` says otherwise.
`,
  '.gitignore': 'node_modules\ndist\n.env\n',
  'tsconfig.json': `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "outDir": "dist"
  },
  "include": ["src"]
}
`,
  'src/index.ts': `import { build } from './server.js';

const app = await build({ rateLimit: Number(process.env.RATE_LIMIT ?? 600) });
await app.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' });
`,
  'src/logger.ts': `import pino from 'pino';

export const logger = pino({ level: process.env.LOG_LEVEL ?? 'info' });
`,
  'src/routes/index.ts': `import type { FastifyInstance } from 'fastify';
import { orders } from './orders.js';
import { customers } from './customers.js';

export async function routes(app: FastifyInstance): Promise<void> {
  await app.register(orders, { prefix: '/orders' });
  await app.register(customers, { prefix: '/customers' });
}
`,
  'src/routes/orders.ts': `import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const Order = z.object({ id: z.string(), total: z.number(), status: z.enum(['open', 'paid', 'refunded']) });

export async function orders(app: FastifyInstance): Promise<void> {
  app.get('/', async () => ({ orders: [] as Array<z.infer<typeof Order>> }));
  app.get<{ Params: { id: string } }>('/:id', async (req, reply) => {
    return reply.code(404).send({ error: \`No order \${req.params.id}\` });
  });
}
`,
  'src/routes/customers.ts': `import type { FastifyInstance } from 'fastify';

export async function customers(app: FastifyInstance): Promise<void> {
  app.get('/', async () => ({ customers: [] }));
}
`,
  'test/server.test.ts': `import { describe, expect, it } from 'vitest';
import { build } from '../src/server.js';

describe('the gateway', () => {
  it('answers 404 for an order that is not there', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/v1/orders/nope' });
    expect(res.statusCode).toBe(404);
  });
});
`,
  'docs/logo.png': '\u0000PNG',
};

const MAIN: Record<string, string> = { ...COMMON, 'package.json': PACKAGE_JSON('^4.28.1'), 'src/server.ts': SERVER(false) };
const WORKING: Record<string, string> = {
  ...COMMON,
  'package.json': PACKAGE_JSON('^5.2.0'),
  'src/server.ts': SERVER(true),
  'src/routes/health.ts': HEALTH,
};
const RATE: Record<string, string> = {
  ...MAIN,
  'src/plugins/rate.ts': `export const RATE_DEFAULT = 600;\n`,
};

const CHANGED: Array<{ path: string; status: ChangedFileStatus }> = [
  { path: 'package.json', status: 'modified' },
  { path: 'src/routes/health.ts', status: 'added' },
  { path: 'src/server.ts', status: 'modified' },
];

function sourceOf(p: { ref?: string; threadId?: string }): { ref: string; working: boolean; files: Record<string, string>; changed: typeof CHANGED } {
  if (p.threadId) {
    if (p.threadId !== 'th_fastify') throw new Error('This conversation has not worked in api-gateway yet.');
    return { ref: 'lob/th_fastify', working: true, files: WORKING, changed: CHANGED };
  }
  const ref = p.ref || 'origin/main';
  if (ref === 'origin/main' || ref === 'main') return { ref, working: false, files: MAIN, changed: [] };
  if (ref === 'lob/th_fastify') return { ref, working: false, files: { ...MAIN, 'package.json': PACKAGE_JSON('^5.2.0') }, changed: [{ path: 'package.json', status: 'modified' }] };
  if (ref === 'origin/feat/rate-limit') return { ref, working: false, files: RATE, changed: [{ path: 'src/plugins/rate.ts', status: 'added' }] };
  if (ref === 'lob/th_docs') return { ref, working: false, files: MAIN, changed: [] };
  throw new Error(`There is no branch called ${ref} in api-gateway.`);
}

/** A tiny unified diff, enough for the Changes toggle to show something true. */
function diffFor(path: string, before: string | undefined, after: string | undefined): string {
  const a = before === undefined ? [] : before.replace(/\n$/, '').split('\n');
  const b = after === undefined ? [] : after.replace(/\n$/, '').split('\n');
  const lines: string[] = [`diff --git a/${path} b/${path}`];
  if (before === undefined) lines.push('new file mode 100644', '--- /dev/null', `+++ b/${path}`);
  else if (after === undefined) lines.push('deleted file mode 100644', `--- a/${path}`, '+++ /dev/null');
  else lines.push(`--- a/${path}`, `+++ b/${path}`);
  lines.push(`@@ -1,${a.length} +1,${b.length} @@`);
  // Line by line against the longest common run: fine for files this size.
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push(` ${a[i]}`);
      i++;
      j++;
    } else if (i < a.length && (j >= b.length || !b.slice(j).includes(a[i]!))) {
      // Removals first, as git prints a changed run: - then +.
      lines.push(`-${a[i]}`);
      i++;
    } else {
      lines.push(`+${b[j]}`);
      j++;
    }
  }
  return `${lines.join('\n')}\n`;
}

export function fixtureBranches(p: MethodParams['repo.branches']): RepoBranches {
  return {
    repoId: p.repoId,
    repoName: 'api-gateway',
    kind: 'clone',
    defaultRef: 'origin/main',
    defaultBranch: 'main',
    checkedOut: 'main',
    threadBranch: p.threadId === 'th_fastify' ? 'lob/th_fastify' : null,
    branches: [
      { name: 'lob/th_fastify', thread: true, remote: false, sha: 'a41f09e'.padEnd(40, '0'), date: ago(46), subject: 'Bump fastify to 5' },
      { name: 'origin/feat/rate-limit', thread: false, remote: true, sha: 'c0ffee1'.padEnd(40, '0'), date: ago(60 * 26), subject: 'Rate limit per key' },
      { name: 'lob/th_docs', thread: true, remote: false, sha: 'd0c5d0c'.padEnd(40, '0'), date: ago(60 * 50), subject: 'README: running it' },
      { name: 'origin/main', thread: false, remote: true, sha: '9b8d7e1'.padEnd(40, '0'), date: ago(60 * 72), subject: 'Release 2.14.0' },
      { name: 'main', thread: false, remote: false, sha: '9b8d7e1'.padEnd(40, '0'), date: ago(60 * 72), subject: 'Release 2.14.0' },
    ],
  };
}

export function fixtureTree(p: MethodParams['repo.tree']): RepoTree {
  const s = sourceOf(p);
  return { ref: s.ref, working: s.working, files: Object.keys(s.files).sort(), changed: s.changed, truncated: false };
}

export function fixtureFile(p: MethodParams['repo.file']): RepoFile {
  const s = sourceOf(p);
  const text = s.files[p.path];
  const status = s.changed.find((c) => c.path === p.path)?.status ?? null;
  if (text === undefined) throw new Error('There is no such file on this branch.');
  const binary = text.includes('\u0000');
  return {
    path: p.path,
    ref: s.ref,
    size: binary ? 18_204 : new TextEncoder().encode(text).byteLength,
    text: binary ? null : text,
    binary,
    tooLarge: false,
    deleted: false,
    status,
    diff: status && !binary ? diffFor(p.path, MAIN[p.path], text) : null,
  };
}

export function fixtureGrep(p: MethodParams['repo.grep']): RepoGrep {
  const s = sourceOf(p);
  const q = p.query.toLowerCase();
  const hits: RepoGrep['hits'] = [];
  for (const path of Object.keys(s.files).sort()) {
    const text = s.files[path]!;
    if (text.includes('\u0000')) continue;
    text.split('\n').forEach((line, i) => {
      if (line.toLowerCase().includes(q)) hits.push({ path, line: i + 1, text: line });
    });
  }
  return { query: p.query, ref: s.ref, hits, truncated: false };
}
