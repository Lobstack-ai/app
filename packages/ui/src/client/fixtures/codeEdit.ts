import type { CodeBranch, CodeChanged, CodeCommit, CodeEntry, CodeHit, CodeQuery, CodeStatus, Repo } from '@harness/core';
import { fixtureFile, fixtureTree } from './code.js';

/**
 * Lobstack Code for the demo (`?fixtures=1`): the same small repository the
 * Code tab shows, held here and really edited: save it, commit it, make a
 * branch. Nothing touches a disk (server codeService.ts does).
 */
interface Held {
  now: string | null;
  head: string | null;
  staged: string | null | undefined;
}
interface Project {
  files: Map<string, Held>;
  folders: Set<string>;
  branch: string;
  branches: CodeBranch[];
  commits: CodeCommit[];
  ahead: number;
}
const ago = (min: number): string => new Date(Date.now() - min * 60_000).toISOString();
const projects = new Map<string, Project>();
const hash = (text: string): string => String([...text].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7));

function projectOf(repoId: string): Project {
  let at = projects.get(repoId);
  if (at) return at;
  const files = new Map<string, Held>();
  for (const path of fixtureTree({ repoId, ref: 'origin/main' }).files) {
    const { text } = fixtureFile({ repoId, path, ref: 'origin/main' });
    if (text !== null) files.set(path, { now: text, head: text, staged: undefined });
  }
  const server = files.get('src/server.ts');
  if (server?.now) server.now = server.now.replace('app.register(cors, { origin: true });', "app.register(cors, { origin: ['https://dashboard.example.com'] });");
  files.set('src/routes/health.ts', { now: "import type { FastifyInstance } from 'fastify';\n\nexport async function health(app: FastifyInstance): Promise<void> {\n  app.get('/health', async () => ({ ok: true }));\n}\n", head: null, staged: undefined });
  at = {
    files,
    folders: new Set(),
    branch: 'main',
    branches: [
      { name: 'main', current: true, remote: false, threadId: null, date: ago(200), subject: 'Rate limit by key, not by address' },
      { name: 'orders-v2', current: false, remote: false, threadId: null, date: ago(3_000), subject: 'Orders come back in pages' },
      { name: 'node-22', current: false, remote: true, threadId: null, date: ago(9_000), subject: 'Try Node 22' },
    ],
    commits: [
      { sha: '7c1e0b9a4d2f6c8e1a3b5d7f9c0e2a4b6d8f0a1c', subject: 'Rate limit by key, not by address', author: 'Dan', date: ago(200), local: true, files: ['src/server.ts'] },
      { sha: 'b21f7d0c3a5e9b1d4f6a8c0e2b4d6f8a0c1e3b5d', subject: 'Customers route', author: 'Priya', date: ago(1_600), local: false, files: ['src/routes/customers.ts', 'src/routes/index.ts'] },
      { sha: '0f3a9c7e5b1d2f4a6c8e0b2d4f6a8c0e1b3d5f7a', subject: 'First version', author: 'Dan', date: ago(12_000), local: false, files: ['package.json', 'README.md'] },
    ],
    ahead: 1,
  };
  projects.set(repoId, at);
  return at;
}

const markFor = (from: string | null, to: string | null): CodeChanged['unstaged'] => (from === to ? null : from === null ? 'A' : to === null ? 'D' : 'M');
function statusOf(j: Project): CodeStatus {
  const files: CodeChanged[] = [];
  for (const [path, f] of [...j.files].sort(([a], [b]) => a.localeCompare(b))) {
    const index = f.staged === undefined ? f.head : f.staged;
    const staged = markFor(f.head, index);
    const un = markFor(index, f.now);
    if (staged || un) files.push({ path, from: null, staged, unstaged: un === 'A' ? 'U' : un });
  }
  return { branch: j.branch, head: j.commits[0]?.sha ?? null, upstream: j.branch === 'main' ? 'origin/main' : null, ahead: j.ahead, behind: 0, remote: 'GitHub', remotePath: 'github.com/acme/api-gateway', merging: false, files, truncated: false, checkedAt: ago(4) };
}

export function demoCode(method: string, p: Record<string, unknown>, repos: readonly Repo[]): unknown {
  const repo = repos.find((r) => r.id === p.repoId);
  const j = projectOf(String(p.repoId));
  const path = String(p.path ?? '');
  const refuse = (why: string): never => {
    throw new Error(why);
  };
  switch (method) {
    case 'code.open':
      return { root: `C:\\Users\\dan\\Code\\${repo?.name ?? 'project'}`, sep: '\\', name: repo?.name ?? 'project', copy: false, agent: p.threadId !== undefined };
    case 'code.list': {
      const start = path ? `${path}/` : '';
      const seen = new Map<string, CodeEntry>();
      for (const f of [...j.folders].map((x) => `${x}/`).concat([...j.files].filter(([, h]) => h.now !== null).map(([k]) => k))) {
        if (!f.startsWith(start) || f === start) continue;
        const [name = '', ...rest] = f.slice(start.length).split('/');
        seen.set(name, { name, path: start + name, kind: rest.length ? 'folder' : 'file', ignored: false });
      }
      return { entries: [...seen.values()].sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'folder' ? -1 : 1)), truncated: false };
    }
    case 'code.files':
      return { files: [...j.files].filter(([, h]) => h.now !== null).map(([k]) => k).sort(), truncated: false };
    case 'code.read': {
      const f = j.files.get(path);
      if (!f || f.now === null) return refuse('That isn’t there any more.');
      return { path, text: f.now, why: null, size: f.now.length, hash: hash(f.now), bom: false };
    }
    case 'code.save': {
      const text = String(p.text);
      const f = j.files.get(path) ?? { now: null, head: null, staged: undefined };
      f.now = text;
      j.files.set(path, f);
      return { ok: true, hash: hash(text) };
    }
    case 'code.stale':
      return { stale: [] };
    case 'code.make':
      if (j.files.get(path)?.now != null) return refuse(`There is already something called ${path} there.`);
      if (p.kind === 'folder') j.folders.add(path);
      else j.files.set(path, { now: '', head: null, staged: undefined });
      return { path };
    case 'code.move': {
      for (const [k, f] of [...j.files]) {
        if (k !== path && !k.startsWith(`${path}/`)) continue;
        j.files.set(String(p.to) + k.slice(path.length), { now: f.now, head: null, staged: undefined });
        if (f.head === null) j.files.delete(k);
        else f.now = null;
      }
      return { path: String(p.to) };
    }
    case 'code.search': {
      const q = p.query as CodeQuery;
      const re = new RegExp(q.regex ? q.text : q.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), q.matchCase ? 'g' : 'gi');
      const hits: CodeHit[] = [];
      for (const [k, f] of j.files) {
        if (q.within && !k.includes(q.within)) continue;
        (f.now ?? '').split('\n').forEach((text, i) => {
          for (const m of text.matchAll(re)) if (m[0]) hits.push({ path: k, line: i + 1, at: m.index, length: m[0].length, text });
        });
      }
      return { hits, files: new Set(hits.map((h) => h.path)).size, truncated: false };
    }
    case 'code.replace':
      return { files: 0, places: 0, skipped: p.paths };
    case 'code.before':
      return { text: j.files.get(path)?.head ?? null };
    case 'code.stage':
      for (const x of p.paths as string[]) {
        const f = j.files.get(x);
        if (f) f.staged = p.on ? f.now : undefined;
      }
      return statusOf(j);
    case 'code.discard':
      for (const x of p.paths as string[]) {
        const f = j.files.get(x);
        if (f && f.head !== null) Object.assign(f, { now: f.head, staged: undefined });
      }
      return { status: statusOf(j), left: [] };
    case 'code.commit': {
      const done: string[] = [];
      for (const [k, f] of j.files) {
        const next = p.all ? f.now : f.staged;
        if (next === undefined || next === f.head) continue;
        Object.assign(f, { head: next, staged: undefined });
        done.push(k);
      }
      j.commits.unshift({ sha: hash(String(p.message) + j.commits.length).padEnd(40, '0'), subject: String(p.message), author: 'Dan', date: ago(0), local: true, files: done });
      j.ahead += 1;
      return statusOf(j);
    }
    case 'code.uncommit':
      return refuse('The demo keeps its commits.');
    case 'code.log':
      return { commits: j.commits.map((c, i) => ({ ...c, local: i < j.ahead })).slice(0, Number(p.limit ?? 40)) };
    case 'code.branches':
      return { branches: j.branches.map((b) => ({ ...b, current: b.name === j.branch })) };
    case 'code.switch':
      if (p.make) j.branches.unshift({ name: String(p.name), current: true, remote: false, threadId: null, date: ago(0), subject: j.commits[0]!.subject });
      j.branch = String(p.name);
      return statusOf(j);
    case 'code.push':
      j.ahead = 0;
      return statusOf(j);
    case 'code.pull':
      return { status: statusOf(j), result: { did: 'nothing' } };
    default:
      return statusOf(j);
  }
}
