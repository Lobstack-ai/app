import type { CodeWay, CodeBranch, CodeChanged, CodeCommit, CodeEntry, CodeHit, CodeProject, CodeProposal, CodePull, CodeQuery, CodeStatus, Repo } from '@harness/core';
import { AGENT_FILES } from './astacFiles.js';
import { demoCheck, demoInstall, demoTest, demoTry } from './astacDemo.js';
import { fixtureFile, fixtureTree } from './code.js';

/**
 * Lobstack Code for the demo (`?fixtures=1`): two small repositories, held
 * here and really edited: save, commit, branch, sync, a pull request, and a
 * coding agent whose change waits for a yes. Nothing touches a disk (server
 * codeService.ts, codeProjects.ts and codeAgent.ts do).
 */
interface Held {
  now: string | null;
  head: string | null;
}
interface Branch extends CodeBranch {
  commits: CodeCommit[];
  ahead: number;
  up: boolean;
  /** Changes left here. */
  left: Map<string, Held> | null;
}
interface Project {
  files: Map<string, Held>;
  folders: Set<string>;
  branch: string;
  branches: Branch[];
  coming: CodeCommit[];
  remote: string | null;
  tracked: boolean;
  checkedAt: string | null;
  pr: CodePull | null;
  /** 0: nothing asked. 1: just handed over. 2: it has answered. */
  asked: number;
  proposals: CodeProposal[];
  open: string | null;
  sessions: Array<{ threadId: string; added: number; removed: number }>;
}
const ago = (min: number): string => new Date(Date.now() - min * 60_000).toISOString();
const projects = new Map<string, Project>();
const made: Repo[] = [];
const hash = (text: string): string => String([...text].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7));
let shas = 0;
const sha = (): string => (0x7c1e0b9a + (shas += 1) * 0x01f3d5b7).toString(16).padStart(8, '0').slice(-8).padEnd(40, '3f9a');

const branchOf = (name: string, commits: CodeCommit[], more: Partial<Branch> = {}): Branch => ({ name, current: false, remote: false, threadId: null, date: commits[0]?.date ?? ago(0), subject: commits[0]?.subject ?? '', waiting: false, commits, ahead: 0, up: true, left: null, ...more });
const blank = (files: Map<string, Held>, commits: CodeCommit[], more: Partial<Project> = {}): Project => ({
  files, folders: new Set(), branch: 'main', branches: [branchOf('main', commits, { up: more.remote !== null })], coming: [], remote: 'github.com/acme/project', tracked: true, checkedAt: ago(4), pr: null, asked: 0, proposals: [], open: null, sessions: [], ...more,
});
const commitOf = (subject: string, author: string, min: number, files: string[]): CodeCommit => ({ sha: sha(), subject, author, date: ago(min), local: false, files });

function projectOf(repoId: string): Project {
  let at = projects.get(repoId);
  if (at) return at;
  const files = new Map<string, Held>();
  if (repoId === 'repo_agents') {
    for (const [path, text] of Object.entries(AGENT_FILES)) files.set(path, { now: text, head: text });
    const commits = [commitOf('Ledger: never pay twice', 'Dan', 1_500, ['agents/ledger.astc']), commitOf('Add Morning Digest', 'Dan', 7_000, ['agents/digest.astc'])];
    at = blank(files, commits, { remote: 'github.com/northwind/agents', coming: [commitOf('Update the Fly.io sample invoice', 'Sam', 20, ['README.md'])], sessions: [{ threadId: 'th_fastify', added: 18, removed: 4 }] });
    at.branches.push(branchOf('chaser-wording', [commitOf('Friendlier second reminder', 'Codex', 11_000, ['agents/chaser.astc']), ...commits]));
  } else {
    for (const path of fixtureTree({ repoId, ref: 'origin/main' }).files) {
      const { text } = fixtureFile({ repoId, path, ref: 'origin/main' });
      if (text !== null) files.set(path, { now: text, head: text });
    }
    const server = files.get('src/server.ts');
    if (server?.now) server.now = server.now.replace('app.register(cors, { origin: true });', "app.register(cors, { origin: ['https://dashboard.example.com'] });");
    files.set('src/routes/health.ts', { now: "import type { FastifyInstance } from 'fastify';\n\nexport async function health(app: FastifyInstance): Promise<void> {\n  app.get('/health', async () => ({ ok: true }));\n}\n", head: null });
    const commits = [commitOf('Rate limit by key, not by address', 'Dan', 200, ['src/server.ts']), commitOf('Customers route', 'Priya', 1_600, ['src/routes/customers.ts', 'src/routes/index.ts']), commitOf('First version', 'Dan', 12_000, ['package.json', 'README.md'])];
    at = blank(files, commits, { remote: 'github.com/northwind/api-gateway', sessions: [{ threadId: 'th_fastify', added: 10, removed: 4 }] });
    at.branches[0]!.ahead = 1;
    at.branches.push(branchOf('orders-v2', commits.slice(1), { date: ago(3_000), subject: 'Orders come back in pages' }), branchOf('node-22', commits.slice(1), { remote: true, date: ago(9_000), subject: 'Try Node 22' }));
  }
  projects.set(repoId, at);
  return at;
}
const here = (j: Project): Branch => j.branches.find((b) => b.name === j.branch)!;

const markFor = (f: Held): CodeChanged['unstaged'] => (f.now === f.head ? null : f.head === null ? 'U' : f.now === null ? 'D' : 'M');
function statusOf(j: Project): CodeStatus {
  if (!j.tracked) return { branch: null, head: null, upstream: null, ahead: 0, behind: 0, remote: null, remotePath: null, merging: false, files: [], truncated: false, checkedAt: null, untracked: true };
  const files: CodeChanged[] = [];
  for (const [path, f] of [...j.files].sort(([a], [b]) => a.localeCompare(b))) {
    const unstaged = markFor(f);
    if (unstaged) files.push({ path, from: null, staged: null, unstaged });
  }
  const b = here(j);
  return { branch: j.branch, head: b.commits[0]?.sha ?? null, upstream: j.remote && b.up ? `origin/${j.branch}` : null, ahead: b.ahead, behind: j.branch === 'main' ? j.coming.length : 0, remote: j.remote ? 'GitHub' : null, remotePath: j.remote, merging: false, files, truncated: false, checkedAt: j.checkedAt };
}

const GITHUB = [
  { name: 'northwind/agents', about: 'The agents Northwind runs', private: true, min: 40, repoId: 'repo_agents' },
  { name: 'northwind/api-gateway', about: 'The public API in front of our services', private: true, min: 200, repoId: 'repo_gateway' },
  { name: 'northwind/dashboard', about: 'Numbers for the Monday meeting', private: true, min: 1_500, repoId: null },
  { name: 'northwind/invoice-tools', about: 'Small Astac helpers for invoices', private: false, min: 9_000, repoId: null },
  { name: 'northwind/handbook', about: 'How Northwind works', private: true, min: 33_000, repoId: null },
];
const PACKAGES = { TypeScript: [['zod', 'Schemas with types', '4.1.12'], ['fastify', 'Fast and low overhead web framework', '5.6.1'], ['date-fns', 'Dates, one function at a time', '4.1.0']], Python: [['requests', 'HTTP for people', '2.32.5'], ['pandas', 'Tables and numbers', '2.3.3']], Rust: [['serde', 'Turn data into Rust and back', '1.0.228'], ['tokio', 'Do many things at once', '1.48.0']], Go: [['github.com/spf13/cobra', '', 'v1.10.1']] } as const;

export const demoRepos = (): Repo[] => made;
function add(base: Repo, name: string, files: Record<string, string>, more: Partial<Project>): Repo {
  const id = `repo_demo_${made.length + 1}`;
  const repo: Repo = { ...base, id, name, kind: 'local', remoteUrl: `C:\\Users\\dan\\Code\\${name.toLowerCase().replace(/\s+/g, '-')}` };
  made.push(repo);
  projects.set(id, blank(new Map(Object.entries(files).map(([k, v]) => [k, { now: v, head: more.tracked === false ? null : v }])), more.tracked === false ? [] : [commitOf('First version', 'Dan', 0, Object.keys(files))], more));
  return repo;
}

/** What the coding agent does in the demo: the change the design shows, on whatever file is in front. */
function changeFor(j: Project): CodeProposal[] {
  const path = j.open && j.files.get(j.open)?.now ? j.open : 'README.md';
  const before = j.files.get(path)?.now ?? null;
  const left = '        print("Left {inv.vendor} for later")';
  const after = before?.includes(left) ? before.replace(left, `${left}\n        files.save("notes/later-{inv.file}", "Left {inv.vendor} {inv.amount} for later")`) : `${before ?? ''}${before && !before.endsWith('\n') ? '\n' : ''}${/\.md$/.test(path) ? '\nChanged by a coding agent, in the demo.\n' : /\.(py|toml|ya?ml)$/.test(path) ? '# Changed by a coding agent, in the demo.\n' : '// Changed by a coding agent, in the demo.\n'}`;
  return [{ path, before, after, binary: false, id: `${hash(before ?? '')}:${hash(after)}` }];
}

export async function demoCode(method: string, p: Record<string, unknown>, repos: readonly Repo[], threads: (id: string) => { botId: string; title: string; lastActiveAt: string } | undefined = () => undefined): Promise<unknown> {
  const refuse = (why: string): never => {
    throw new Error(why);
  };
  switch (method) {
    case 'code.projects':
      return {
        folder: '~/Code',
        at: 'C:\\Users\\dan\\Code',
        projects: repos.map((r): CodeProject => {
          const j = projectOf(r.id);
          return { repoId: r.id, name: r.name, path: `~/Code/${r.name.toLowerCase().replace(/\s+/g, '-')}`, root: `C:\\Users\\dan\\Code\\${r.name}`, tracked: j.tracked, branch: j.tracked ? j.branch : null, github: j.remote?.replace('github.com/', '') ?? null, problem: null };
        }),
      };
    case 'code.openFolder':
      return add(repos[0]!, String(p.path).split(/[\\/]/).filter(Boolean).pop() ?? 'folder', { 'notes.md': '# Notes\n' }, { tracked: false, remote: null });
    case 'code.newProject': {
      const name = String(p.name);
      const file = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.astc`;
      const id = name.replace(/[^A-Za-z0-9]+(.)?/g, (_m, c?: string) => (c ?? '').toUpperCase());
      const agent = p.kind === 'agent';
      return { repo: add(repos[0]!, name, { 'README.md': `# ${name}\n`, ...(agent ? { [file]: `agent ${id[0]!.toUpperCase()}${id.slice(1)} {\n  uses files\n\n  fn main() {\n    for f in files.list("invoices") {\n      print("Found {f}")\n    }\n  }\n}\n` } : {}) }, { remote: null }), open: agent ? file : 'README.md' };
    }
    case 'code.clone': {
      const name = String(p.url).replace(/\.git$/, '').split('/').pop() ?? 'project';
      return add(repos[0]!, name, { 'README.md': `# ${name}\n` }, { remote: `github.com/northwind/${name}` });
    }
    case 'code.github': {
      const q = String(p.q ?? '').toLowerCase();
      return { login: 'northwind', repos: GITHUB.filter((r) => `${r.name} ${r.about}`.toLowerCase().includes(q)).map(({ min, ...r }) => ({ ...r, updatedAt: ago(min), url: `https://github.com/${r.name}`, repoId: r.repoId ?? repos.find((x) => x.name === r.name.split('/')[1])?.id ?? null })) };
    }
    case 'code.packages': {
      const q = String(p.q).toLowerCase();
      const lang = p.lang as keyof typeof PACKAGES;
      return { exact: lang === 'Python' || lang === 'Go', packages: PACKAGES[lang].filter(([n, a]) => `${n} ${a}`.toLowerCase().includes(q)).map(([name, about, version]) => ({ name, about, version, lang })) };
    }
    case 'code.astacCheck':
      return demoCheck(String(p.text));
    case 'code.astacTest':
      return demoTest(String(p.text));
    case 'code.astacInstall':
      return { install: await demoInstall(String(p.text)), bot: null };
    default:
  }

  const repo = repos.find((r) => r.id === p.repoId);
  const j = projectOf(String(p.repoId));
  const b = here(j);
  const path = String(p.path ?? '');
  switch (method) {
    case 'code.astacTry':
      return demoTry(String(p.text), String(p.answers), [...j.files].flatMap(([k, f]): Array<[string, string]> => (f.now === null ? [] : [[k, f.now]])).concat(Object.entries((p.give as Record<string, string>) ?? {}).map(([k, v]) => [`give:${k}`, v])), p.trace === true);
    /* Only what Astac's own files do runs here. The rest is a list to look at: there is no computer behind this. */
    case 'code.ways': {
      const NAME: Record<string, string> = { js: 'Node 22.23', ts: 'Node 22.23', py: 'Python 3.13', go: 'Go' };
      const ext = /\.(js|ts|py|go)$/.exec(path)?.[1];
      let scripts: Record<string, string> = {};
      try {
        scripts = (JSON.parse(j.files.get('package.json')?.now ?? '{}') as { scripts?: Record<string, string> }).scripts ?? {};
      } catch {
        /* being written */
      }
      const ways: CodeWay[] = Object.entries(scripts).map(([n, c]) => ({ id: `npm::${n}`, label: `npm run ${n}`, note: c, kind: /^test/.test(n) ? 'test' : 'script', debug: false, missing: null }));
      return { ways: [...(ext ? [{ id: 'file', label: `Run ${path.split('/').pop()}`, note: NAME[ext]!, kind: 'file' as const, debug: ext !== 'go', missing: null }] : []), ...ways] };
    }
    case 'code.run':
      return refuse('Programs run in Lobstack on your own computer. This is a sample.');
    case 'code.open':
      return { root: `C:\\Users\\dan\\Code\\${repo?.name ?? 'project'}`, sep: '\\', name: repo?.name ?? 'project', copy: false, agent: p.threadId !== undefined, tracked: j.tracked };
    case 'code.list': {
      const start = path ? `${path}/` : '';
      const seen = new Map<string, CodeEntry>();
      for (const f of [...j.folders].map((x) => `${x}/`).concat([...j.files].filter(([, h]) => h.now !== null).map(([k]) => k))) {
        if (!f.startsWith(start) || f === start) continue;
        const [name = '', ...rest] = f.slice(start.length).split('/');
        seen.set(name, { name, path: start + name, kind: rest.length ? 'folder' : 'file', ignored: false });
      }
      return { entries: [...seen.values()].sort((x, y) => (x.kind === y.kind ? x.name.localeCompare(y.name) : x.kind === 'folder' ? -1 : 1)), truncated: false };
    }
    case 'code.files':
      return { files: [...j.files].filter(([, h]) => h.now !== null).map(([k]) => k).sort(), truncated: false };
    case 'code.read': {
      const f = j.files.get(path);
      if (!f || f.now === null) return refuse('That isn’t there any more.');
      if (/\.astc$|\.\w+$/.test(path)) j.open = path;
      if (f.now.includes('\u0000')) return { path, text: null, why: 'binary', size: 18_204, hash: hash(f.now), bom: false };
      return { path, text: f.now, why: null, size: f.now.length, hash: hash(f.now), bom: false };
    }
    case 'code.save': {
      const text = String(p.text);
      j.files.set(path, { now: text, head: j.files.get(path)?.head ?? null });
      return { ok: true, hash: hash(text) };
    }
    case 'code.stale':
      return { stale: (p.files as Array<{ path: string; hash: string }>).flatMap((f) => { const now = j.files.get(f.path)?.now ?? null; return now === null ? [{ path: f.path, gone: true }] : hash(now) === f.hash ? [] : [{ path: f.path, gone: false }]; }) };
    case 'code.make':
      if (j.files.get(path)?.now != null) return refuse(`There is already something called ${path} there.`);
      if (p.kind === 'folder') j.folders.add(path);
      else j.files.set(path, { now: '', head: null });
      return { path };
    case 'code.move': {
      for (const [k, f] of [...j.files]) {
        if (k !== path && !k.startsWith(`${path}/`)) continue;
        j.files.set(String(p.to) + k.slice(path.length), { now: f.now, head: null });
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
    case 'code.replace': {
      const q = p.query as CodeQuery;
      let [files, places] = [0, 0];
      for (const x of p.paths as string[]) {
        const f = j.files.get(x);
        if (!f?.now) continue;
        const re = new RegExp(q.regex ? q.text : q.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), q.matchCase ? 'g' : 'gi');
        const n = f.now.match(re)?.length ?? 0;
        if (!n) continue;
        const to = String(p.with);
        f.now = q.regex ? f.now.replace(re, to) : f.now.replace(re, () => to);
        files += 1;
        places += n;
      }
      return { files, places, skipped: [] };
    }
    case 'code.before':
      return { text: j.files.get(path)?.head ?? null };
    case 'code.discard':
      for (const x of p.paths as string[]) {
        const f = j.files.get(x);
        if (f && f.head !== null) f.now = f.head;
      }
      return { status: statusOf(j), left: [] };
    case 'code.commit': {
      const only = p.paths as string[] | undefined;
      const done: string[] = [];
      for (const [k, f] of [...j.files]) {
        if (f.now === f.head || (only && !only.includes(k))) continue;
        done.push(k);
        if (f.now === null) j.files.delete(k);
        else f.head = f.now;
      }
      b.commits.unshift({ ...commitOf(String(p.message), 'Dan', 0, done), local: true });
      b.ahead += 1;
      return statusOf(j);
    }
    case 'code.uncommit': {
      const c = b.commits[0]!;
      if (!b.ahead) return refuse('That commit is already on GitHub, so it stays.');
      b.commits.shift();
      b.ahead -= 1;
      for (const f of c.files) if (j.files.get(f)?.head === j.files.get(f)?.now) j.files.get(f)!.head = null;
      return { status: statusOf(j), message: c.subject };
    }
    case 'code.log':
      return { commits: j.tracked ? b.commits.map((c, i) => ({ ...c, local: j.remote !== null && i < b.ahead })).slice(0, Number(p.limit ?? 40)) : [], coming: j.branch === 'main' ? j.coming : [] };
    case 'code.branches':
      return { branches: j.branches.map(({ name, remote, threadId, date, subject, left }) => ({ name, remote, threadId, date, subject, current: name === j.branch, waiting: left !== null })) };
    case 'code.clashes':
      return { files: [] };
    case 'code.switch': {
      const name = String(p.name);
      const dirty = [...j.files].filter(([, f]) => f.now !== f.head);
      if (p.leave && dirty.length) {
        b.left = new Map(dirty.map(([k, f]) => [k, { ...f }]));
        for (const [k, f] of dirty) if (f.head === null) j.files.delete(k); else f.now = f.head;
      }
      if (p.make) j.branches.unshift(branchOf(name, [...b.commits], { ahead: b.ahead, up: false }));
      j.branch = name;
      const to = here(j);
      to.remote = false;
      for (const [k, f] of to.left ?? []) j.files.set(k, f);
      to.left = null;
      return statusOf(j);
    }
    case 'code.branch': {
      const name = String(p.name);
      if (p.do === 'restore') j.branches.push(branchOf(name, [...b.commits]));
      else j.branches = j.branches.filter((x) => x.name !== name);
      return { done: true, sha: sha(), only: 0 };
    }
    case 'code.track':
      j.tracked = true;
      for (const f of j.files.values()) f.head = f.now;
      b.commits = [commitOf('First version', 'Dan', 0, [...j.files.keys()].slice(0, 6))];
      return statusOf(j);
    case 'code.push':
      Object.assign(b, { ahead: 0, up: true });
      j.checkedAt = ago(0);
      if (j.pr?.state === 'open') j.pr.checks = 'passed';
      return statusOf(j);
    case 'code.publish':
      j.remote = `github.com/northwind/${String(p.name)}`;
      Object.assign(b, { ahead: 0, up: true });
      return statusOf(j);
    case 'code.fetch':
      j.checkedAt = ago(0);
      return statusOf(j);
    case 'code.pull': {
      const got = j.branch === 'main' ? j.coming.splice(0) : [];
      const mine = got.length && j.files.get('README.md')?.now !== j.files.get('README.md')?.head;
      if (mine && !p.clash) {
        j.coming.push(...got);
        return { status: statusOf(j), result: { did: 'clash', files: ['README.md'], from: 'GitHub', who: 'Sam', yours: (j.files.get('README.md')!.now ?? '').trim().split('\n').slice(-3).join('\n'), theirs: 'Sample invoices are in the invoices folder.' } };
      }
      for (const c of got) {
        b.commits.splice(b.ahead, 0, c);
        const f = j.files.get('README.md')!;
        const line = '\nSample invoices are in the invoices folder.\n';
        const same = f.now === f.head;
        f.head = `${f.head}${line}`;
        if (same || p.clash === 'theirs') f.now = f.head;
        else if (p.clash === 'both') f.now = `${f.now}${line}`;
      }
      j.checkedAt = ago(0);
      return { status: statusOf(j), result: got.length ? { did: 'pulled', commits: got.length } : { did: 'nothing' } };
    }
    case 'code.pr':
      return j.pr && j.branch !== 'main' ? j.pr : null;
    case 'code.openPr':
      return (j.pr = { number: 48, title: String(p.title), url: `https://${j.remote}/pull/48`, into: 'main', state: 'open', checks: 'passed' });
    case 'code.mergePr':
      return (j.pr = { ...j.pr!, state: 'merged' });
    case 'code.sessions':
      return { sessions: j.sessions.flatMap((x) => { const t = threads(x.threadId); return t ? [{ ...x, botId: t.botId, title: t.title, at: t.lastActiveAt }] : []; }) };
    case 'code.handOver':
      j.asked = 1;
      j.proposals = [];
      if (!j.sessions.some((x) => x.threadId === p.threadId)) j.sessions.unshift({ threadId: String(p.threadId), added: 0, removed: 0 });
      return { ok: true };
    case 'code.proposals':
      if (j.asked === 1) j.asked = 2;
      else if (j.asked === 2) {
        j.asked = 0;
        j.proposals = changeFor(j);
      }
      return { proposals: j.proposals };
    case 'code.settle': {
      const x = j.proposals.find((y) => y.id === p.id);
      if (!x) return { ok: false, why: 'changed' };
      if (p.yes && (j.files.get(x.path)?.now ?? null) !== x.before) return { ok: false, why: 'moved' };
      if (p.yes) {
        j.files.set(x.path, { now: x.after, head: j.files.get(x.path)?.head ?? null });
        const row = j.sessions.find((y) => y.threadId === p.threadId);
        if (row) row.added += 1;
      }
      j.proposals = j.proposals.filter((y) => y !== x);
      return { ok: true };
    }
    default:
      return statusOf(j);
  }
}
