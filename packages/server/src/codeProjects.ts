/**
 * Lobstack Code: getting projects in and out. A folder of the person's, a new
 * one, or a copy from GitHub, and back to GitHub as a repository or a pull
 * request.
 *
 * WHERE. New projects and copies go in the Code folder in the person's home,
 * as ordinary folders with ordinary git in them, so everything else on the
 * computer can open them too.
 *
 * GITHUB is the connection the person already made in Apps. Its login goes
 * along with one command or one request and is never written into a project.
 */

import { randomBytes } from 'node:crypto';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import {
  ErrorCodes,
  parseRemote,
  ProtocolError,
  type CodeGitHub,
  type CodeGitHubRepo,
  type CodeLang,
  type CodePackage,
  type CodePlace,
  type CodeProject,
  type CodePull,
  type CodeStatus,
  type Repo,
} from '@harness/core';
import type { ChangesDeps } from './changes.js';
import { placeOf, pushIn, remoteOf, statusOf, tracked, trackIn } from './codeService.js';
import { authedRemote, configHoldsToken, git, hasGit, gitMissingMessage, trimGitError } from './git.js';

export interface HubDeps extends ChangesDeps {
  /** The GitHub connection's login, or null when there is none. */
  github: () => Promise<{ token: string; login: string | null } | null>;
}

const bad = (m: string): ProtocolError => new ProtocolError(ErrorCodes.BAD_REQUEST, m);
const clash = (m: string): ProtocolError => new ProtocolError(ErrorCodes.CONFLICT, m);
const CLONE_MS = 10 * 60_000;

export const codeFolder = (): string => process.env.HARNESS_CODE_DIR || join(homedir(), 'Code');
export function short(path: string): string {
  const home = homedir();
  return path === home || path.startsWith(home + sep) ? `~${path.slice(home.length)}`.split(sep).join('/') : path;
}

/** A name for a folder: what was typed, without what a disk or git won't take. */
export const folderName = (raw: string): string =>
  raw
    .trim()
    .replace(/[^\p{L}\p{N}._ -]+/gu, '-')
    .replace(/\s+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60);

const freeName = (deps: ChangesDeps, name: string): string => {
  for (let i = 1; ; i += 1) {
    const n = i === 1 ? name : `${name} ${i}`;
    if (!deps.store.repos.findByName(n)) return n;
  }
};
async function freeFolder(name: string): Promise<string> {
  const at = codeFolder();
  await mkdir(at, { recursive: true });
  for (let i = 1; ; i += 1) {
    const dir = join(at, i === 1 ? name : `${name}-${i}`);
    if (!existsSync(dir)) return dir;
  }
}
const real = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

const slugOf = (url: string): string | null => {
  const info = parseRemote(url);
  return info.host === 'github' ? info.slug : null;
};

/** Add a folder to the projects, or give back the one that is it already. */
async function add(deps: ChangesDeps, path: string, name = basename(path)): Promise<Repo> {
  const at = real(path);
  const have = deps.store.repos.list().find((r) => r.kind === 'local' && real(r.remoteUrl) === at);
  const repo = have ?? deps.store.repos.create({ name: freeName(deps, name), kind: 'local', remoteUrl: at, defaultBranch: 'main', credentialKey: null });
  return deps.repos.clone(repo.id);
}

export async function projectsIn(deps: ChangesDeps): Promise<{ folder: string; at: string; projects: CodeProject[] }> {
  const projects = await Promise.all(
    deps.store.repos.list().map(async (r): Promise<CodeProject> => {
      const root = r.kind === 'local' ? r.remoteUrl : deps.repos.gitDirFor(r.id);
      const there = existsSync(root);
      const has = there && tracked(root);
      const [branch, origin] = has ? await Promise.all([git(['symbolic-ref', '--short', 'HEAD'], { cwd: root }), git(['config', '--get', 'remote.origin.url'], { cwd: root })]) : [null, null];
      return {
        repoId: r.id,
        name: r.name,
        path: r.kind === 'local' ? short(root) : r.remoteUrl.replace(/^https:\/\//, ''),
        root,
        tracked: has,
        branch: branch?.stdout.trim() || null,
        github: slugOf(r.kind === 'local' ? (origin?.stdout.trim() ?? '') : r.remoteUrl),
        problem: there ? null : r.kind === 'local' ? 'This folder isn’t where it was' : (r.error ?? 'Getting ready'),
      };
    }),
  );
  return { folder: short(codeFolder()), at: existsSync(codeFolder()) ? codeFolder() : homedir(), projects };
}

export async function openFolder(deps: ChangesDeps, p: { path: string }): Promise<Repo> {
  const path = String(p.path ?? '').trim();
  const at = path.startsWith('~') ? join(homedir(), path.slice(1)) : path;
  if (!at || !existsSync(at) || !statSync(at).isDirectory()) throw bad('There is no folder there.');
  if (real(at) === real(homedir())) throw bad('That is your whole home folder. Pick a folder inside it.');
  return add(deps, at);
}

const starter = (name: string): string => `agent ${name} {
  uses files

  fn main() {
    for f in files.list("invoices") {
      print("Found {f}")
    }
  }
}
`;

export async function newProject(deps: ChangesDeps, p: { name: string; kind: 'agent' | 'empty' }): Promise<{ repo: Repo; open: string }> {
  const name = String(p.name ?? '').trim().slice(0, 80);
  const folder = folderName(name).toLowerCase();
  if (!folder) throw bad('Give it a name with at least one letter or number.');
  if (!(await hasGit())) throw clash(gitMissingMessage());
  const dir = await freeFolder(folder);
  await mkdir(dir);
  await writeFile(join(dir, 'README.md'), `# ${name}\n`);
  let open = 'README.md';
  if (p.kind !== 'empty') {
    const id = name.replace(/[^A-Za-z0-9]+(.)?/g, (_m, c: string | undefined) => (c ?? '').toUpperCase()).replace(/^\d+/, '') || 'Helper';
    open = `${folder}.astc`;
    await writeFile(join(dir, open), starter(id[0]!.toUpperCase() + id.slice(1)));
  }
  const repo = await add(deps, dir, name);
  await trackIn(deps, { repoId: repo.id });
  return { repo: await deps.repos.clone(repo.id), open };
}

/** What somebody pasted, as an address git can copy from: `acme/app`, `github.com/acme/app`, git@ or https. */
export function cloneUrl(raw: string): string {
  const t = raw.trim().replace(/\/+$/, '');
  if (/^(?!https?:)[a-z+]+:\/\//i.test(t)) throw bad('Type the address of a repository, like github.com/acme/app.');
  const ssh = /^git@([\w.-]+):(.+)$/.exec(t);
  const u = ssh ? `https://${ssh[1]}/${ssh[2]}` : /^[\w.-]+\/[\w.-]+$/.test(t) && !/^[\w-]+\.\w+\//.test(t) ? `https://github.com/${t}` : /^https?:\/\//i.test(t) ? t : `https://${t}`;
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    throw bad('Type the address of a repository, like github.com/acme/app.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname.split('/').filter(Boolean).length < 2) throw bad('Type the address of a repository, like github.com/acme/app.');
  return url.toString();
}

export async function cloneIn(deps: HubDeps, p: { url: string }): Promise<Repo> {
  const url = cloneUrl(String(p.url ?? ''));
  const slug = slugOf(url)?.toLowerCase();
  const have = slug ? (await projectsIn(deps)).projects.find((x) => x.github?.toLowerCase() === slug && !x.problem) : undefined;
  if (have) return deps.store.repos.get(have.repoId)!;
  if (!(await hasGit())) throw clash(gitMissingMessage());
  const name = folderName(url.replace(/\.git$/, '').split('/').pop() ?? '') || 'project';
  const dir = await freeFolder(name);
  // Copied beside its place and moved in when it is whole, so a stop half-way leaves nothing that looks like a project.
  const half = join(codeFolder(), `.${name}.${randomBytes(4).toString('hex')}.copying`);
  const login = slug ? await deps.github() : null;
  const ways = login ? [login.token, null] : [null];
  let said = '';
  for (const token of ways) {
    const res = await git(['clone', '-q', authedRemote(url, token), half], { timeoutMs: CLONE_MS });
    if (res.ok) {
      await git(['remote', 'set-url', 'origin', url], { cwd: half });
      if (token && configHoldsToken(half, token)) {
        await rm(half, { recursive: true, force: true });
        throw clash('The copy kept a login in its settings, so it was removed. Try again.');
      }
      await rename(half, dir);
      return add(deps, dir);
    }
    said = trimGitError(res.stderr || res.stdout, token);
    await rm(half, { recursive: true, force: true });
    if (res.timedOut) said = 'It took too long.';
  }
  if (/could not resolve host|unable to access.*resolve|network is unreachable/i.test(said)) throw clash('This computer can’t reach it. Check your connection and try again.');
  if (/not found|could not read Username|Authentication failed|403|401|terminal prompts disabled/i.test(said)) throw clash(login || !slug ? 'There is no repository there that you can see.' : 'There is no public repository there. If it’s private, connect GitHub first.');
  throw clash(`It couldn’t be copied. Git said: ${said.trim().split('\n').pop()?.replace(/^(fatal|error):\s*/i, '') ?? ''}`);
}

/* ================================================================ */
/* GitHub                                                            */
/* ================================================================ */

const API = 'https://api.github.com';

async function ask<T>(deps: HubDeps, token: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; body: T; text: string }> {
  let res: Response;
  try {
    res = await (deps.fetch ?? fetch)(`${API}${path}`, {
      method: init.method ?? 'GET',
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json', 'user-agent': 'lobstack-app' },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw clash('This computer can’t reach GitHub. Check your connection and try again.');
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON: a proxy's page, or nothing. The status says enough.
  }
  if (res.status === 401) throw clash('GitHub didn’t take the login. Connect GitHub again.');
  return { status: res.status, body: body as T, text };
}
function refused(r: { status: number; body: unknown; text: string }, doing: string, token: string): ProtocolError {
  const b = r.body as { message?: string; errors?: Array<{ message?: string }> } | null;
  const why = b?.errors?.find((e) => e.message)?.message ?? b?.message ?? `HTTP ${r.status}`;
  if (r.status === 403 || r.status === 404) return clash(`${doing} didn’t work: this GitHub login isn’t allowed to. GitHub said: ${trimGitError(why, token)}`);
  return clash(`${doing} didn’t work. GitHub said: ${trimGitError(why, token)}`);
}
async function login(deps: HubDeps): Promise<{ token: string; login: string | null }> {
  const g = await deps.github();
  if (!g) throw clash('GitHub isn’t connected.');
  return g;
}

interface ApiRepo {
  full_name: string;
  description: string | null;
  private: boolean;
  pushed_at: string | null;
  updated_at: string;
  html_url: string;
}
export async function githubIn(deps: HubDeps, p: { q?: string }): Promise<CodeGitHub> {
  const g = await deps.github();
  if (!g) return { login: null, repos: [] };
  const q = String(p.q ?? '').trim().toLowerCase();
  const got: ApiRepo[] = [];
  // Newest first, so the first pages are nearly always enough; a name is looked for further.
  for (let page = 1; page <= (q ? 10 : 1); page += 1) {
    const r = await ask<ApiRepo[]>(deps, g.token, `/user/repos?sort=pushed&per_page=100&page=${page}`);
    if (r.status !== 200 || !Array.isArray(r.body)) throw refused(r, 'Reading your repositories', g.token);
    got.push(...r.body);
    if (r.body.length < 100) break;
  }
  const here = new Map((await projectsIn(deps)).projects.filter((x) => x.github && !x.problem).map((x) => [x.github!.toLowerCase(), x.repoId]));
  const repos = got
    .filter((r) => !q || `${r.full_name} ${r.description ?? ''}`.toLowerCase().includes(q))
    .slice(0, 100)
    .map((r): CodeGitHubRepo => ({ name: r.full_name, about: r.description ?? '', private: r.private, updatedAt: r.pushed_at ?? r.updated_at, url: r.html_url, repoId: here.get(r.full_name.toLowerCase()) ?? null }));
  return { login: g.login ?? (await ask<{ login?: string }>(deps, g.token, '/user')).body?.login ?? 'you', repos };
}

export async function publishIn(deps: HubDeps, p: CodePlace & { name: string; private: boolean }): Promise<CodeStatus> {
  const place = placeOf(deps, p);
  const name = folderName(String(p.name ?? ''));
  if (!name) throw bad('Give the repository a name.');
  const now = await statusOf(place);
  if (now.untracked || !now.head || !now.branch) throw clash('Commit something first, so there is something to send.');
  if (now.remote) throw clash(`This project already goes to ${now.remotePath ?? now.remote}.`);
  const g = await login(deps);
  const r = await ask<ApiRepo & { clone_url: string }>(deps, g.token, '/user/repos', { method: 'POST', body: { name, private: p.private !== false } });
  if (r.status !== 201) throw r.status === 422 ? clash(`You already have a repository called ${name}. Pick another name.`) : refused(r, 'Making the repository', g.token);
  const res = await git(['remote', 'add', 'origin', r.body.clone_url], { cwd: place.root });
  if (!res.ok) throw clash(`The repository was made at ${r.body.html_url}, but this folder couldn’t be joined to it. Git said: ${trimGitError(res.stderr, null)}`);
  return pushIn(deps, p);
}

interface ApiPull {
  number: number;
  title: string;
  html_url: string;
  state: 'open' | 'closed';
  merged_at: string | null;
  base: { ref: string };
  head: { sha: string };
}
async function pullPlace(deps: HubDeps, p: CodePlace): Promise<{ slug: string; branch: string; token: string; root: string }> {
  const place = placeOf(deps, p);
  const now = await statusOf(place);
  const remote = await remoteOf(place);
  const slug = remote ? slugOf(remote.url) : null;
  if (!slug || !now.branch) throw clash('This branch isn’t on GitHub.');
  const token = (await deps.tokenFor(place.repo)) ?? (await login(deps)).token;
  return { slug, branch: now.branch, token, root: place.root };
}
async function shown(deps: HubDeps, token: string, slug: string, x: ApiPull): Promise<CodePull> {
  let checks: CodePull['checks'] = 'none';
  if (x.state === 'open') {
    const [runs, old] = await Promise.all([
      ask<{ check_runs?: Array<{ status: string; conclusion: string | null }> }>(deps, token, `/repos/${slug}/commits/${x.head.sha}/check-runs?per_page=100`),
      ask<{ state?: string; total_count?: number }>(deps, token, `/repos/${slug}/commits/${x.head.sha}/status`),
    ]);
    const all = [
      ...(runs.body?.check_runs ?? []).map((c) => (c.status !== 'completed' ? 'running' : ['success', 'neutral', 'skipped'].includes(c.conclusion ?? '') ? 'passed' : 'failed')),
      ...(old.body?.total_count ? [old.body.state === 'pending' ? 'running' : old.body.state === 'success' ? 'passed' : 'failed'] : []),
    ];
    checks = all.includes('failed') ? 'failed' : all.includes('running') ? 'running' : all.length ? 'passed' : 'none';
  }
  return { number: x.number, title: x.title, url: x.html_url, into: x.base.ref, state: x.merged_at ? 'merged' : x.state, checks };
}
/** The newest one for a branch. Open before closed. */
async function latest(deps: HubDeps, token: string, slug: string, branch: string): Promise<ApiPull | null> {
  const r = await ask<ApiPull[]>(deps, token, `/repos/${slug}/pulls?state=all&per_page=20&head=${encodeURIComponent(`${slug.split('/')[0]}:${branch}`)}`);
  if (r.status !== 200 || !Array.isArray(r.body)) return null;
  return r.body.find((x) => x.state === 'open') ?? r.body[0] ?? null;
}
const intoOf = async (deps: HubDeps, token: string, slug: string): Promise<string> => (await ask<{ default_branch?: string }>(deps, token, `/repos/${slug}`)).body?.default_branch ?? 'main';

export async function prIn(deps: HubDeps, p: CodePlace): Promise<CodePull | null> {
  const at = await pullPlace(deps, p).catch(() => null);
  if (!at) return null;
  const x = await latest(deps, at.token, at.slug, at.branch);
  if (!x) return null;
  // One that was closed or merged before the newest commits here is history, not this work's.
  if (x.state !== 'open') {
    const known = await git(['merge-base', '--is-ancestor', 'HEAD', x.head.sha], { cwd: at.root });
    if (!known.ok) return null;
  }
  return shown(deps, at.token, at.slug, x);
}

export async function openPrIn(deps: HubDeps, p: CodePlace & { title: string; body: string }): Promise<CodePull> {
  const title = String(p.title ?? '').trim().slice(0, 250);
  if (!title) throw bad('A pull request needs a title.');
  const now = await statusOf(placeOf(deps, p));
  if (!now.upstream || now.ahead) throw clash('Send your commits first, then open the pull request.');
  const { slug, branch, token } = await pullPlace(deps, p);
  const into = await intoOf(deps, token, slug);
  if (into === branch) throw clash(`${branch} is what a pull request would go into. Make a branch for your work first.`);
  const r = await ask<ApiPull>(deps, token, `/repos/${slug}/pulls`, { method: 'POST', body: { title, body: String(p.body ?? '').slice(0, 60_000), head: branch, base: into } });
  if (r.status === 201) return shown(deps, token, slug, r.body);
  const there = r.status === 422 && /already exists/i.test(r.text) ? await latest(deps, token, slug, branch) : null;
  if (there) return shown(deps, token, slug, there);
  throw refused(r, 'Opening the pull request', token);
}

export async function mergePrIn(deps: HubDeps, p: CodePlace & { number: number }): Promise<CodePull> {
  const { slug, branch, token } = await pullPlace(deps, p);
  const x = await latest(deps, token, slug, branch);
  if (!x || x.number !== p.number) throw clash('That pull request isn’t this branch’s any more.');
  if (x.state !== 'open') return shown(deps, token, slug, x);
  // Exactly the commits the person was looking at: something pushed meanwhile is refused by GitHub.
  const r = await ask<{ merged?: boolean }>(deps, token, `/repos/${slug}/pulls/${x.number}/merge`, { method: 'PUT', body: { sha: x.head.sha } });
  if (r.status !== 200 || !r.body?.merged) throw refused(r, 'Merging', token);
  return { ...(await shown(deps, token, slug, { ...x, state: 'closed', merged_at: new Date().toISOString() })), state: 'merged' };
}

/* ================================================================ */
/* Packages                                                          */
/* ================================================================ */

const cut = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);

/** npm and crates.io can be searched. PyPI and Go only answer to an exact name, and `exact` says so. */
export async function packagesIn(deps: Pick<ChangesDeps, 'fetch'>, p: { lang: CodeLang; q: string }): Promise<{ packages: CodePackage[]; exact: boolean }> {
  const q = String(p.q ?? '').trim().slice(0, 120);
  const { lang } = p;
  const exact = lang === 'Python' || lang === 'Go';
  if (!q) return { packages: [], exact };
  const get = async (url: string): Promise<unknown> => {
    let res: Response;
    try {
      res = await (deps.fetch ?? fetch)(url, { headers: { accept: 'application/json', 'user-agent': 'lobstack-app' }, signal: AbortSignal.timeout(12_000) });
    } catch {
      throw clash('This computer can’t reach the package list. Check your connection and try again.');
    }
    if (res.status === 404 || res.status === 410) return null;
    if (!res.ok) throw clash('The package list isn’t answering right now. Try again in a moment.');
    return res.json();
  };
  if (lang === 'TypeScript') {
    const r = (await get(`https://registry.npmjs.org/-/v1/search?size=20&text=${encodeURIComponent(q)}`)) as { objects?: Array<{ package: { name: string; description?: string; version: string } }> } | null;
    return { exact, packages: (r?.objects ?? []).map(({ package: x }) => ({ name: x.name, about: cut(x.description), version: x.version, lang })) };
  }
  if (lang === 'Rust') {
    const r = (await get(`https://crates.io/api/v1/crates?per_page=20&q=${encodeURIComponent(q)}`)) as { crates?: Array<{ name: string; description?: string; max_stable_version?: string | null; max_version: string }> } | null;
    return { exact, packages: (r?.crates ?? []).map((x) => ({ name: x.name, about: cut(x.description), version: x.max_stable_version ?? x.max_version, lang })) };
  }
  if (lang === 'Python') {
    if (!/^[A-Za-z0-9][\w.-]*$/.test(q)) return { packages: [], exact };
    const r = (await get(`https://pypi.org/pypi/${encodeURIComponent(q)}/json`)) as { info?: { name: string; summary?: string; version: string } } | null;
    return { exact, packages: r?.info ? [{ name: r.info.name, about: cut(r.info.summary), version: r.info.version, lang }] : [] };
  }
  if (!/^[\w.-]+\.[a-z]+\/[\w./~-]+$/i.test(q)) return { packages: [], exact };
  // The proxy spells a capital as ! and the small letter.
  const r = (await get(`https://proxy.golang.org/${q.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`)}/@latest`)) as { Version?: string } | null;
  return { exact, packages: r?.Version ? [{ name: q, about: '', version: r.Version, lang }] : [] };
}
