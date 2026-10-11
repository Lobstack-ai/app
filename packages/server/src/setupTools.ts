/**
 * One-click fixes, asked for by the bot (Fix 2 and 3 of the 2026-10-11
 * handoff "bots that know what they can do").
 *
 * A bot that lacks an access used to guess why, offer a menu ("Option A:
 * terminal access… Option B: give me access to create issues…"), or reach for
 * the person's screen. Now each gap has exactly one tool, and the tool is a
 * card the person answers once:
 *
 *   request_repo_binding      -> a working copy of a repository (clone, bind)
 *   request_connector_writes  -> changes through a read-only connector
 *   request_computer_control  -> the person's screen, as a last resort
 *
 * All three are `setup` approvals: they always ask, "always allow" is never
 * offered, and a run with nobody watching cannot have them (prompt.ts). One
 * card per need per run. A yes changes what the run can do, so the orchestrator
 * reopens the session with the new tools and the run carries on by itself.
 */

import {
  nativeRouteFor,
  type CapabilityState,
  type Id,
  type LocalToolSpec,
  type Repo,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { allowsWrites } from './connectors/manager.js';
import { catalogEntry } from './connectors/catalog.js';
import { gitMissingMessage, hasGit, type RepoManager } from './git.js';
import type { SecretVault } from './vault.js';

/** Throwing from `detailFor` returns the reason to the model and asks nobody (runtime.ts). */
export class SetupRefusal extends Error {}

/* ------------------------------------------------------------------ */
/* Repositories                                                        */
/* ------------------------------------------------------------------ */

export interface RepoRef {
  /** https://github.com/owner/name, with no credential and no ".git". */
  url: string;
  owner: string;
  name: string;
}

/**
 * "Lobstack-ai/lob-bot", "github.com/Lobstack-ai/lob-bot",
 * "https://github.com/Lobstack-ai/lob-bot.git" -> one https URL. GitHub only for
 * the short form; any https host for a full URL. Throws a plain sentence.
 */
export function parseRepoRef(input: string): RepoRef {
  const raw = input.trim().replace(/\/+$/, '');
  if (!raw) throw new SetupRefusal('Say which repository: owner/name or its https address.');
  if (/^git@|^ssh:\/\//i.test(raw)) {
    throw new SetupRefusal('Use the https address (https://github.com/owner/name), not an ssh one.');
  }
  const short = /^([A-Za-z0-9][\w.-]*)\/([\w.-]+?)(?:\.git)?$/i.exec(raw);
  if (short && !/^[\w.-]+\.[a-z]{2,}\//i.test(raw)) {
    const [, owner = '', name = ''] = short;
    if (name === '.' || name === '..') throw new SetupRefusal(`"${input}" does not name a repository (owner/name).`);
    return { url: `https://github.com/${owner}/${name}`, owner, name };
  }
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new SetupRefusal(`"${input}" is not a repository. Use owner/name or an https address.`);
  }
  if (u.protocol !== 'https:') throw new SetupRefusal('Only https addresses can be cloned.');
  if (u.username || u.password) throw new SetupRefusal('Leave any credential out of the address.');
  const parts = u.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '').split('/');
  /* GitHub: owner/name and anything after it is a page (tree/main). Elsewhere (GitLab subgroups) the whole path. */
  const github = /(^|\.)github\.com$/i.test(u.host);
  const path = github ? parts.slice(0, 2) : parts;
  if (path.length < 2 || path.some((p) => !p || p === '.' || p === '..')) {
    throw new SetupRefusal(`"${input}" does not name a repository (owner/name).`);
  }
  const name = path[path.length - 1]!;
  const owner = path.slice(0, -1).join('/');
  return { url: `https://${u.host}/${path.join('/')}`, owner, name };
}

function sameRemote(a: string, b: string): boolean {
  const norm = (s: string): string => s.trim().toLowerCase().replace(/\.git$/, '').replace(/\/+$/, '');
  return norm(a) === norm(b);
}

export interface BindDeps {
  store: Store;
  vault: SecretVault;
  repos: Pick<RepoManager, 'clone'>;
  bus: Pick<EventBus, 'emit'>;
}

/**
 * The token a clone of this host uses: a GitHub connector's, the bot's own
 * first, so a person who connected GitHub never sets up git credentials too.
 */
export function cloneTokenFor(deps: Pick<BindDeps, 'store' | 'vault'>, botId: Id, host: string): string | null {
  const kind = /(^|\.)github\.com$/i.test(host) ? 'github' : /(^|\.)gitlab\.com$/i.test(host) ? 'gitlab' : null;
  if (!kind) return null;
  const bot = deps.store.bots.get(botId);
  const all = deps.store.connectors.list().filter((c) => c.kind === kind && c.credentialRef);
  const ordered = [...all.filter((c) => bot?.connectorIds.includes(c.id)), ...all.filter((c) => !bot?.connectorIds.includes(c.id))];
  for (const c of ordered) {
    const token = deps.vault.get(c.credentialRef!).token;
    if (token) return token;
  }
  return null;
}

/**
 * Add (or reuse) the repository, bind it to the bot, and copy it. Resolves when
 * the working copy is ready or has failed, with a sentence for the model.
 */
export async function bindRepoForBot(
  deps: BindDeps,
  botId: Id,
  ref: RepoRef,
): Promise<{ ok: boolean; repo: Repo | null; text: string; changed: boolean }> {
  if (!(await hasGit())) return { ok: false, repo: null, text: gitMissingMessage(), changed: false };

  const host = new URL(ref.url).host;
  const token = cloneTokenFor(deps, botId, host);
  let repo = deps.store.repos.list().find((r) => r.kind === 'clone' && sameRemote(r.remoteUrl, ref.url));
  const before = deps.store.bots.get(botId);
  const wasReady = Boolean(repo && repo.state === 'ready' && before?.repoId === repo.id);
  if (!repo) {
    const name = freeName(deps.store, ref);
    const credentialKey = token ? `repo:${name}` : null;
    if (token && credentialKey) deps.vault.put(credentialKey, { token });
    repo = deps.store.repos.create({ name, remoteUrl: ref.url, defaultBranch: 'main', credentialKey });
  } else if (!repo.credentialKey && token) {
    /* An earlier add without access: lend it the connector's token now. */
    const credentialKey = `repo:${repo.name}`;
    deps.vault.put(credentialKey, { token });
    repo = deps.store.repos.update(repo.id, { credentialKey });
  }

  const bot = deps.store.bots.update(botId, { repoId: repo.id });
  deps.bus.emit('bot.updated', { bot });

  if (repo.state !== 'ready') {
    repo = await deps.repos.clone(repo.id);
    deps.bus.emit('repo.updated', { repo });
  }
  if (repo.state !== 'ready') {
    const why = repo.error ?? 'no reason recorded';
    const access = token ? '' : ' No GitHub connector with a token is connected, so a private repository cannot be copied: connect GitHub first.';
    return { ok: false, repo, text: `${repo.name} is bound to you, but copying it failed: ${why}.${access}`, changed: false };
  }
  if (wasReady) {
    return { ok: true, repo, text: `${repo.name} was already bound to you and copied; nothing changed. Say plainly what is still in the way.`, changed: false };
  }
  return { ok: true, repo, text: `${repo.name} is bound to you and your working copy is ready.`, changed: true };
}

/** A repository name not taken yet: name, owner-name, then owner-name-2, -3… */
function freeName(store: Store, ref: RepoRef): string {
  const safe = (n: string): string => n.replace(/[^\w.-]/g, '-');
  for (const candidate of [ref.name, `${ref.owner}-${ref.name}`]) {
    if (!store.repos.findByName(safe(candidate))) return safe(candidate);
  }
  for (let i = 2; ; i += 1) {
    const c = safe(`${ref.owner}-${ref.name}-${i}`);
    if (!store.repos.findByName(c)) return c;
  }
}

/* ------------------------------------------------------------------ */
/* Connector writes                                                    */
/* ------------------------------------------------------------------ */

/** Connectors this bot has that have a read-only/write switch. */
export function writableConnectors(store: Store, botId: Id): Array<{ id: Id; label: string; kind: string; writes: boolean }> {
  const bot = store.bots.get(botId);
  if (!bot) return [];
  const out: Array<{ id: Id; label: string; kind: string; writes: boolean }> = [];
  for (const id of bot.connectorIds) {
    const c = store.connectors.get(id);
    if (!c) continue;
    if (!catalogEntry(c.kind)?.fields.some((f) => f.key === 'writes')) continue;
    out.push({ id: c.id, label: c.label, kind: c.kind, writes: allowsWrites(readConfig(c.configJson)) });
  }
  return out;
}

function readConfig(json: string): Record<string, unknown> {
  try {
    const v = JSON.parse(json || '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function findConnector(store: Store, botId: Id, name: string): { id: Id; label: string; kind: string; writes: boolean } {
  const list = writableConnectors(store, botId);
  const k = name.trim().toLowerCase();
  if (!k) throw new SetupRefusal(`Say which connector${list.length ? `: ${list.map((c) => c.label).join(', ')}` : ''}.`);
  const hit = list.find((c) => c.label.toLowerCase() === k || c.kind.toLowerCase() === k) ?? list.find((c) => c.label.toLowerCase().includes(k));
  if (!hit) {
    throw new SetupRefusal(
      list.length
        ? `You have no connector called "${name}". Yours with a read-only switch: ${list.map((c) => c.label).join(', ')}.`
        : 'None of your connectors has a read-only switch to turn off.',
    );
  }
  return hit;
}

/* ------------------------------------------------------------------ */
/* The tools                                                           */
/* ------------------------------------------------------------------ */

export interface SetupToolContext {
  store: Store;
  botId: Id;
  botName: string;
  /** Needs already asked for in this run ("repo:…", "writes:…", "computer"): one card each. */
  askedThisRun: () => Set<string>;
  /** Present when repositories can be bound here. */
  bind?: (ref: RepoRef) => Promise<{ ok: boolean; text: string; changed?: boolean }>;
  /** Present when desktop control is on this computer and not yet granted in this run. */
  desktop?: {
    capability: () => Pick<CapabilityState, 'repo' | 'connectors' | 'tools'>;
    /** The apps the person allows in Settings → Labs. */
    allowedApps: () => readonly string[];
    grant: (apps: readonly string[]) => void;
  };
  /** Told when a yes changes the run's tools, so the run reopens with them. */
  onChanged: () => void;
  /** For telling the window a connector changed. */
  bus?: Pick<EventBus, 'emit'>;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

function once(ctx: SetupToolContext, need: string): void {
  const asked = ctx.askedThisRun();
  if (asked.has(need)) {
    throw new SetupRefusal('You already asked the person for this in this run. Do not ask again: carry on without it, or say plainly what is missing.');
  }
}

export function buildSetupTools(ctx: SetupToolContext): LocalToolSpec[] {
  const tools: LocalToolSpec[] = [];

  if (ctx.bind) {
    const bind = ctx.bind;
    tools.push({
      name: 'request_repo_binding',
      description:
        'Ask the person, with one card, to give you a working copy of a repository so you can run commands (shell) and ' +
        'edit files in it. Use this whenever the work needs code, git, tests or a build and no repository is bound. ' +
        'Private GitHub repositories are copied with the connected GitHub account. After the person says yes, end your ' +
        'reply with one short line: your shell and file tools arrive in the next turn of this same run.',
      readOnly: false,
      kind: 'setup',
      parameters: {
        type: 'object',
        properties: { repo: { type: 'string', description: 'owner/name (GitHub) or the https address.' } },
        required: ['repo'],
      },
      targetFor: (args) => `request_repo_binding:${str(obj(args).repo).trim().toLowerCase()}`,
      intentionFor: (args) => `Get a working copy of ${str(obj(args).repo).trim() || 'a repository'}`,
      detailFor: async (args) => {
        const ref = parseRepoRef(str(obj(args).repo));
        once(ctx, `repo:${ref.url.toLowerCase()}`);
        ctx.askedThisRun().add(`repo:${ref.url.toLowerCase()}`);
        const git = await hasGit();
        return (
          `${ctx.botName} wants a working copy of ${ref.owner}/${ref.name}.\n\n` +
          (git
            ? `Approve to add the repository and copy it. A private repository is copied with the GitHub account connected to Lobstack. ${ctx.botName} works on its own branch and every command still asks you.`
            : `${gitMissingMessage()}\n\nApprove after installing Git to add the repository.`)
        );
      },
      handler: async (args) => {
        const ref = parseRepoRef(str(obj(args).repo));
        const out = await bind(ref);
        if (!out.ok) return { ok: false, text: out.text };
        if (out.changed === false) return { ok: true, text: out.text };
        ctx.onChanged();
        return { ok: true, text: `${out.text} Your shell and file tools arrive in the next turn of this run: end this reply with one short line.` };
      },
    });
  }

  tools.push({
    name: 'request_connector_writes',
    description:
      'Ask the person, with one card, to let you make changes (create issues, open pull requests, write records) through ' +
      'one of your connectors that is read-only now. Each change still asks the person. Only when the work needs a change ' +
      'through that connector.',
    readOnly: false,
    kind: 'setup',
    parameters: {
      type: 'object',
      properties: {
        connector: { type: 'string', description: 'The connector, by name: "GitHub".' },
        why: { type: 'string', description: 'One sentence: what you will change through it.' },
      },
      required: ['connector'],
    },
    targetFor: (args) => `request_connector_writes:${str(obj(args).connector).trim().toLowerCase()}`,
    intentionFor: (args) => `Allow changes through ${str(obj(args).connector).trim() || 'a connector'}`,
    detailFor: (args) => {
      const a = obj(args);
      const c = findConnector(ctx.store, ctx.botId, str(a.connector));
      if (c.writes) throw new SetupRefusal(`${c.label} already allows changes. Go ahead; each change asks the person.`);
      once(ctx, `writes:${c.id}`);
      ctx.askedThisRun().add(`writes:${c.id}`);
      const why = str(a.why).trim();
      return (
        `Let ${ctx.botName} create and change things in ${c.label}?${why ? `\n\nWhy: ${why}` : ''}\n\n` +
        `This turns on "Allow changes" for the ${c.label} connector, so every bot it is given can ask to make changes. ` +
        'Each change still asks you first. Turn it off again on the connector’s page.'
      );
    },
    handler: async (args) => {
      const c = findConnector(ctx.store, ctx.botId, str(obj(args).connector));
      const current = ctx.store.connectors.get(c.id);
      if (!current) return { ok: false, text: 'That connector has been removed.' };
      const updated = ctx.store.connectors.update(c.id, { config: { ...readConfig(current.configJson), writes: 'yes' } });
      ctx.bus?.emit('connector.updated', { connector: updated });
      ctx.onChanged();
      return {
        ok: true,
        text: `${c.label} now allows changes. Its write tools arrive in the next turn of this run: end this reply with one short line.`,
      };
    },
  });

  if (ctx.desktop) {
    const desktop = ctx.desktop;
    tools.push({
      name: 'request_computer_control',
      description:
        "LAST RESORT. Ask the person, with one yes/no card, to let you see and control their screen in this run, inside " +
        'the apps you name. Refused for anything another tool does: code, git, commands, files, the web (your own ' +
        'browser) or a connected service. Only for a desktop app nothing else reaches.',
      readOnly: false,
      kind: 'setup',
      parameters: {
        type: 'object',
        properties: {
          why: { type: 'string', description: 'One sentence: what you need to do on the screen, and why no other tool can.' },
          apps: { type: 'array', items: { type: 'string' }, description: 'The app or apps you need, by name.' },
        },
        required: ['why', 'apps'],
      },
      targetFor: () => 'request_computer_control',
      intentionFor: () => 'Switch to controlling your computer',
      detailFor: (args) => {
        const a = obj(args);
        const why = str(a.why).trim();
        if (!why) throw new SetupRefusal('Say what you need the screen for.');
        const route = nativeRouteFor(why, desktop.capability());
        if (route) throw new SetupRefusal(`Not asked: ${route}`);
        const apps = appsOf(a.apps);
        if (apps.length === 0) throw new SetupRefusal('Name the app or apps you need.');
        const allowed = desktop.allowedApps();
        const outside = apps.filter((x) => !allowed.some((y) => y.trim().toLowerCase() === x.trim().toLowerCase()));
        if (outside.length) {
          throw new SetupRefusal(
            `${outside.join(', ')} ${outside.length === 1 ? 'is' : 'are'} not on the person's list of apps a bot may use (Settings → Labs). Ask them in words to add it, or do this another way.`,
          );
        }
        once(ctx, 'computer');
        ctx.askedThisRun().add('computer');
        return (
          `Switch to controlling your computer?\n\nWhy: ${why}\nApps: ${apps.join(', ')}\n\n` +
          `${ctx.botName} may only click and type inside ${apps.join(', ')}, for this run only, and each action still asks you. ` +
          'Stop it any time with Ctrl+Alt+Esc.'
        );
      },
      handler: async (args) => {
        const apps = appsOf(obj(args).apps);
        desktop.grant(apps);
        ctx.onChanged();
        return {
          ok: true,
          text: `Yes, for ${apps.join(', ')} in this run. The computer tools arrive in the next turn: end this reply with one short line.`,
        };
      },
    });
  }

  return tools;
}

function appsOf(v: unknown): string[] {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  return [...new Set(list.map((x) => String(x).trim()).filter(Boolean))].slice(0, 5);
}
