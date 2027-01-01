/**
 * How an agent written in Astac gets made here, by the person asking any
 * agent for one, or by an Astac agent that writes others (its engine calls
 * the same `install_astac_program`).
 *
 *   astac_guide            the language in one page
 *   describe_app           a connected app's actions, written as Astac
 *   check_astac_program    the checker and the program's own tests; changes nothing
 *   install_astac_program  one card with what it could do, then it is an agent
 *                          in the workspace, on its schedule if it has one
 *
 * INSTALLING IS A `setup` APPROVAL. It decides what will run later, perhaps
 * with nobody watching, so a person is asked every time, "always allow" is
 * never offered, and a scheduled run can't do it. The card is written by the
 * language itself, from the program: what it can do, what it asks about, and
 * what is new since the version before. Nothing on it is the author's word
 * except the reason, which is marked as theirs.
 */

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ASTAC_INSTALL, astacCardText, sameOrTighter, astacProgram, astacRuntime, ErrorCodes, ProtocolError, type Bot, type Connector, type Id, type LocalToolSpec, type Trigger } from '@harness/core';
import { astac } from '@harness/runtime';
import type { Store } from '@harness/store';
import { canHelp } from './astacHelper.js';
import type { EventBus } from './bus.js';
import { catalogEntry } from './connectors/catalog.js';
import type { ConnectorManager } from './connectors/manager.js';
import { readProjectText } from './fileTools.js';
import { nextRunAt, personTimeZone } from './routines.js';
import { SHELF } from './storeAstac.js';

export interface AstacToolContext {
  store: Store;
  bus: EventBus;
  bot: Bot;
  /** This workspace's Astac folder (`astacDir`). */
  dir: string;
  /** For matching a program's apps with the real ones. */
  connectors: Pick<ConnectorManager, 'appTools'>;
  now?: () => Date;
  /** Packages from the person's own project, when they install from there. */
  packages?: readonly astac.StateFile[];
  /** The project this session works in, when it has one: a program can be checked where it is. */
  project?: string | null;
}

/** Where a workspace keeps its Astac agents: in the workspace's own folder, so they go when it is deleted. */
export function astacDir(workspaceFolder: string): string {
  return join(workspaceFolder, 'astac');
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

interface Asked {
  program: string;
  why: string;
  settings: astac.AstacSettings;
  /** Which connection to use, by app, when there is more than one. */
  accounts: Record<string, string>;
  /** How many things the person said no to its author read first (runtime declined.ts). Said by the engine, not the program. */
  read: number;
}

function read(args: unknown): Asked {
  const a = obj(args);
  const program = str(a.program);
  if (!program.trim()) throw new Error('Give the whole program.');
  const settings: astac.AstacSettings = {};
  const from = str(a.mail_from).trim();
  if (from) {
    if (!/^[^\r\n]{0,120}[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$/.test(from)) throw new Error(`"${from}" isn’t an email address.`);
    settings.mailFrom = from;
  }
  const payees = Object.entries(obj(a.payees));
  for (const [name, address] of payees) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(str(address))) throw new Error(`The address for ${name} isn’t a wallet address (0x…).`);
  }
  if (payees.length) settings.payees = Object.fromEntries(payees.map(([n, v]) => [n, str(v)]));
  const accounts = Object.fromEntries(Object.entries(obj(a.accounts)).map(([n, v]) => [n.toLowerCase(), str(v)]));
  return { program, accounts, why: str(a.why).replace(/\s+/g, ' ').trim().slice(0, 300), read: Number.isInteger(a.read_declined) ? Math.max(0, a.read_declined as number) : 0, settings };
}

/** The agent a program is, before it has been checked. */
const named = (args: unknown): string | null => /^agent\s+([A-Z]\w*)/m.exec(str(obj(args).program))?.[1] ?? null;

/** "stripe-hosted" is Stripe as a program names it. */
const appName = (kind: string): string => kind.replace(/-hosted$/, '').replace(/[^a-z0-9]/gi, '_').toLowerCase();

/** The connection a program's app means. */
function connectionFor(ctx: AstacToolContext, app: string, account = ''): Connector {
  const { store, bot } = ctx;
  const all = store.connectors.list().filter((c) => appName(c.kind) === app.toLowerCase());
  const label = all[0] ? (catalogEntry(all[0].kind)?.label ?? app) : app;
  if (!all.length) throw new Error(`${label} isn’t connected in this workspace. Ask the person to connect it in Apps first, so its actions can be looked up.`);
  if (account) {
    const named = all.filter((c) => c.label.toLowerCase() === account.toLowerCase());
    if (named.length !== 1) throw new Error(`There’s no ${label} connection called "${account}". There is: ${all.map((c) => c.label).join(', ')}.`);
    return named[0]!;
  }
  if (all.length === 1) return all[0]!;
  const given = all.filter((c) => bot.connectorIds.includes(c.id));
  if (given.length === 1) return given[0]!;
  throw new Error(`There is more than one ${label} connection: ${all.map((c) => c.label).join(', ')}. Ask the person which, and say so in "accounts".`);
}

interface Matched {
  used: Array<{ name: string; connector: Connector }>;
  pins: NonNullable<astac.AstacSettings['apps']>;
}

/** The agents a program may give a job to: the ones by those names here, now. A later agent that takes the name isn't one of them. */
function matchHelpers(ctx: AstacToolContext, agent: astac.AgentPowers): Record<string, string> {
  return Object.fromEntries(
    agent.helpers.map((name) => {
      const bot = ctx.store.bots.findByName(name);
      if (!bot || !canHelp(bot)) {
        const here = ctx.store.bots.list().filter(canHelp).map((b) => b.name);
        throw new Error(`${bot ? `${name} is a program or was put away, so it can’t take a job` : `There’s no agent called ${name} here`}. ${here.length ? `It can ask: ${here.slice(0, 12).join(', ')}.` : 'There’s no agent here it can ask yet.'}`);
      }
      return [name.toLowerCase(), bot.id];
    }),
  );
}

/** Every app the program declares, matched with the real one. */
async function matchApps(ctx: AstacToolContext, agent: astac.AgentPowers, accounts: Record<string, string>): Promise<Matched> {
  const out: Matched = { used: [], pins: {} };
  const problems: string[] = [];
  for (const app of agent.apps) {
    const connector = connectionFor(ctx, app.name, accounts[app.name.toLowerCase()]);
    const m = astac.match(app, connector.label, await ctx.connectors.appTools(connector.id));
    problems.push(...m.problems);
    out.pins[app.name] = m.pins;
    out.used.push({ name: app.name, connector });
  }
  if (problems.length) throw new Error(problems.join('\n'));
  return out;
}

type Considered = Extract<astac.Install, { ok: true }> & { bot: Bot | null; helpers: Record<string, string> } & Matched;

export function buildAstacTools(ctx: AstacToolContext): LocalToolSpec[] {
  const day = (): string => astac.dayAndTime(ctx.now?.() ?? new Date(), personTimeZone())[0];

  /** What agents here can import: what comes with LobstackOS, then the person's own. */
  const state = (): astac.StateFile[] => {
    astac.stock(ctx.dir, SHELF);
    const kept = astac.loadState(ctx.dir);
    const have = new Set(kept.map(([p]) => p));
    return [...kept, ...(ctx.packages ?? []).filter(([p]) => !have.has(p))];
  };

  const consider = async (asked: Asked, install = false): Promise<Considered> => {
    const files = state();
    const r = astac.install({ source: asked.program, files, by: ctx.bot.name, why: asked.why, day: day(), install, read: asked.read });
    if (!r.ok) throw new Error(astac.problemText(r.problems));
    /* By its program first: the person may have renamed the agent. */
    const there = ctx.store.bots.list().find((b) => !b.archived && astacProgram(b.runtime) === r.agent.name) ?? ctx.store.bots.findByName(r.agent.name);
    if (there && astacProgram(there.runtime) !== r.agent.name) throw new Error(`There’s already an agent called ${r.agent.name} here. Give the program another name.`);
    const { on } = r.agent;
    if (on?.kind === 'row' && !ctx.store.tables.find(on.of)) throw new Error(`It starts when a row is added to ${on.of}, and there’s no table with that name here. Make the table first, or use the name of one that exists.`);
    return { ...r, bot: there ?? null, helpers: matchHelpers(ctx, r.agent), ...(await matchApps(ctx, r.agent, asked.accounts)) };
  };

  /*
   * How a version would have done on work already done. Worked out once per
   * program: the card is built again when the yes comes back and has to say the
   * same, and a run that ended in between would change the count.
   */
  const tried = new Map<string, Promise<string | null>>();
  const onPastRuns = (asked: Asked, r: Considered): Promise<string | null> => {
    if (!r.bot) return Promise.resolve(null);
    const key = `${r.agent.name}\n${asked.program}`;
    let p = tried.get(key);
    if (!p) {
      p = (async () => {
        const runs = astac.pastRuns(ctx.dir, r.agent.name);
        if (!runs.length) return null;
        const all = await astac.rehearse(r.source, runs);
        const held = astacProgram(ctx.bot.runtime) ? astac.split(runs).held.length : 0;
        const h = all.each.slice(0, held);
        const n = (v: string): number => h.filter((e) => e.verdict === v).length;
        /* An agent wrote it, and could try it on the rest. These are the ones it never saw. */
        const unseen = held ? `${ctx.bot.name} never saw the newest ${held}: ${n('better')} better, ${n('worse')} worse, ${n('same')} the same, ${n('different')} different, ${n('unknown')} can’t be told.` : '';
        const [count = '', ...what] = astac.forPerson(all).split('\n');
        return [count, ...(unseen ? [unseen] : []), ...what].join('\n');
      })().catch((err: unknown) => `It couldn’t be tried on past runs: ${err instanceof Error ? err.message : String(err)}`);
      tried.set(key, p);
    }
    return p;
  };

  /** What the card says. Built again from the program when the yes comes back, and compared. */
  const card = async (asked: Asked): Promise<string> => {
    const r = await consider(asked);
    const s = { ...astac.settingsOf(ctx.dir, r.agent.name), ...asked.settings };
    const lines = [r.question];
    if (r.agent.cron) lines.push(`It runs by itself: ${r.agent.runs} (${personTimeZone()}).`);
    for (const a of r.used) lines.push(`${a.name} is your connection “${a.connector.label}”.`);
    if (r.agent.uses.includes('mail') && s.mailFrom) lines.push(`Its email goes out from ${s.mailFrom}.`);
    const rules = astac.rulesOver(ctx.dir, r.agent);
    if (rules.length) lines.push(`Your rules over what it does: ${rules.map((n) => `“${n}”`).join(', ')}.`);
    for (const [name, address] of Object.entries(s.payees ?? {})) lines.push(`"${name}" is the wallet ${address}.`);
    const past = await onPastRuns(asked, r);
    return astacCardText(lines, past, r.source);
  };

  return [
    {
      name: 'astac_guide',
      readOnly: true,
      description:
        'Astac is Lobstack’s own language for small agents that do one job the same way every time: checked before they run, and asking a person before anything permanent. ' +
        'Read this page before writing one. Use it when the person wants a job done on a schedule or to exact rules, not when a conversation will do.',
      parameters: { type: 'object', properties: {} },
      handler: async () => ({ guide: astac.guide('language', state()) }),
    },
    {
      name: 'describe_app',
      readOnly: true,
      description: 'What a connected app can do, written as Astac declarations to copy into a program: each action, what it takes, and whether it needs `!`. Use it before writing a program that uses an app.',
      parameters: {
        type: 'object',
        properties: {
          app: { type: 'string', description: 'The app, as a program names it: slack, github, stripe, notion, linear.' },
          looking_for: { type: 'string', description: 'A word or two, for an app with many actions: "issue comment".' },
          account: { type: 'string', description: 'Only when it is connected more than once: which connection.' },
        },
        required: ['app'],
      },
      handler: async (args) => {
        const a = obj(args);
        const app = appName(str(a.app).trim());
        const c = connectionFor(ctx, app, str(a.account));
        return { astac: astac.describe(app, c.label, await ctx.connectors.appTools(c.id), str(a.looking_for)) };
      },
    },
    {
      name: 'check_astac_program',
      readOnly: true,
      description:
        'Check an Astac program and run its tests. Changes nothing. Says what it could do, or what to fix.' +
        (ctx.project ? ' For a file in the project give its `path`: that checks what is really in it, and is much quicker than writing the program out again.' : ''),
      parameters: ctx.project
        ? { type: 'object', properties: { path: { type: 'string', description: 'The file in the project, e.g. "agents/triage.astc".' }, program: { type: 'string', description: 'Only for a program that isn’t in a file: all of it, tests included.' } } }
        : { type: 'object', properties: { program: { type: 'string', description: 'The whole program, tests included.' } }, required: ['program'] },
      handler: async (args) => {
        try {
          const at = str(obj(args).path).trim();
          const asked = read(ctx.project && at ? { ...obj(args), program: readProjectText(ctx.project, at).text } : args);
          const { agent, more, new: isNew, source } = await consider(asked);
          /* The agent asking hears how many and in what way, never what was in a run, and never about the newest. */
          const { practice } = isNew ? { practice: [] } : astac.split(astac.pastRuns(ctx.dir, agent.name));
          const past = practice.length ? astac.forAgent(await astac.rehearse(source, practice)).text : null;
          return { ok: true, name: agent.name, can: agent.can, asks_first: agent.asksFirst, runs: agent.runs, needs: agent.needs, tests: agent.tests, ...(isNew ? {} : { new_powers: more }), ...(past ? { on_past_runs: past } : {}) };
        } catch (err) {
          return { ok: false, problems: err instanceof Error ? err.message : String(err) };
        }
      },
    },
    {
      name: ASTAC_INSTALL,
      kind: 'setup',
      readOnly: false,
      description:
        'Install an Astac program as an agent in this workspace, or a new version of one. It is checked and tested first, and the person approves a card with everything it could do. ' +
        'If the program says when it runs, or what starts it, it does so from then on. A question it asks with nobody there waits in Approvals.',
      parameters: {
        type: 'object',
        properties: {
          program: { type: 'string', description: 'The whole program, tests included.' },
          why: { type: 'string', description: 'What it is for, in a sentence the person will read.' },
          mail_from: { type: 'string', description: 'Only if it sends email: the address to send from, as the person gave it.' },
          payees: {
            type: 'object',
            additionalProperties: { type: 'string' },
            description: 'Only if it pays: each name the program pays, and its wallet address (0x…), as the person gave it. Never guess one.',
          },
          accounts: {
            type: 'object',
            additionalProperties: { type: 'string' },
            description: 'Only when an app is connected more than once: the app’s name in the program, and which connection to use.',
          },
        },
        required: ['program', 'why'],
      },
      targetFor: (args) => `${ASTAC_INSTALL}:${named(args) ?? 'an Astac agent'}`,
      intentionFor: (args) => {
        const name = named(args);
        const there = name && ctx.store.bots.list().some((b) => !b.archived && astacProgram(b.runtime) === name);
        return `${there ? 'Change' : 'Install'} ${name ?? 'an agent'}`;
      },
      detailFor: (args) => card(read(args)),
      handler: async (args, shown) => {
        const asked = read(args);
        /* The version it replaces, or its powers against it, may have changed while the card was up. */
        if (!shown || !sameOrTighter(shown.detail, await card(asked))) throw new Error('Something changed while this was waiting, so it wasn’t installed. Ask again.');
        return installAgent(ctx, asked, await consider(asked, true));
      },
    },
  ];
}

/**
 * Installing from the editor, by the person themselves: the same checks and
 * the same steps as when an agent asks, with nobody in between.
 */
export function installerFor(ctx: Omit<AstacToolContext, 'bot'>): {
  look: (text: string) => { agent: astac.AgentPowers & { builds: string[] }; more: string[]; fresh: boolean };
  card: (text: string) => Promise<string>;
  install: (text: string, card: string) => Promise<Bot | null>;
} {
  astac.stock(ctx.dir, SHELF);
  const tool = buildAstacTools({ ...ctx, bot: { name: 'You', connectorIds: [] as Id[] } as Bot }).find((t) => t.name === astac.INSTALL_TOOL)!;
  const args = (program: string): unknown => ({ program, why: '' });
  return {
    look: (text) => {
      const r = astac.install({ source: text, files: [...(ctx.packages ?? []), ...astac.loadState(ctx.dir)], by: 'You', why: '', day: astac.dayAndTime(ctx.now?.() ?? new Date(), personTimeZone())[0] });
      if (!r.ok) throw new ProtocolError(ErrorCodes.CONFLICT, astac.problemText(r.problems));
      return { agent: { ...r.agent, builds: (r.agent as { builds?: string[] }).builds ?? [] }, more: r.more, fresh: r.new };
    },
    card: async (text) => String(await tool.detailFor!(args(text))),
    install: async (text, card) => {
      const done = (await tool.handler(args(text), { detail: card })) as { installed: string };
      return ctx.store.bots.list().find((b) => !b.archived && astacProgram(b.runtime) === done.installed) ?? null;
    },
  };
}

function installAgent(ctx: AstacToolContext, asked: Asked, r: Considered): Record<string, unknown> {
  const { store, bus, dir } = ctx;
  const { agent } = r;
  const notes: string[] = [];

  astac.keepProgram(dir, r.files);
  const before = astac.settingsOf(dir, agent.name);
  const settings: astac.AstacSettings = { ...before, ...asked.settings, apps: r.pins, helpers: r.helpers };
  if (Object.keys(asked.settings).length || r.used.length || before.apps || agent.helpers.length || before.helpers) astac.keepSettings(dir, agent.name, settings);

  /* What it needs from the apps in the workspace, and nothing it doesn't use. */
  const used = new Set(r.used.map((a) => a.connector.id));
  const apps = store.connectors.list().filter((c) => used.has(c.id) || (agent.uses.includes('mail') && c.kind === 'resend') || (agent.uses.includes('web') && c.kind === 'browser'));
  if (agent.uses.includes('mail') && agent.on?.kind !== 'mail' && !apps.some((c) => c.kind === 'resend')) notes.push('It uses email, and no email app is connected yet. Connect Resend in Apps, then give it to this agent.');
  if (agent.uses.includes('mail') && agent.asksFirst.some((a) => /email/i.test(a)) && !settings.mailFrom) notes.push('It sends email, and has no address to send from yet.');
  if (agent.uses.includes('calendar')) notes.push('It uses a calendar, which Lobstack can’t reach yet, so that part will fail.');
  if (agent.uses.includes('code')) notes.push('It runs code, so it needs a repository: choose one in its settings.');
  if (agent.uses.includes('pay')) notes.push('It pays, so it needs a wallet: make one in its settings, with the rules it has to stay inside.');

  /* There from the start, so the person can open it and put something in. */
  const files = agent.uses.includes('files') ? astac.filesDir(dir, agent.name) : null;
  if (files) mkdirSync(files, { recursive: true, mode: 0o700 });

  const role = agent.can.length ? `Can ${agent.can.join(', ')}.` : '';
  let bot: Bot;
  if (r.bot) {
    bot = store.bots.update(r.bot.id, { role, connectorIds: [...new Set([...r.bot.connectorIds, ...apps.map((c) => c.id)])] });
  } else {
    bot = store.bots.create({ name: agent.name, role, systemPrompt: '', runtime: astacRuntime(agent.name), connectorIds: apps.map((c) => c.id) });
    store.channels.dmFor(bot.id, bot.name);
  }
  bus.emit('bot.updated', { bot });
  bus.emit('presence.updated', { presence: store.presence() });

  /*
   * One schedule per program, and it is the program's: a new version changes
   * its time or takes it away. One the person paused stays paused.
   */
  const mine = store.routines.list().find((x) => x.botId === bot.id && x.name === agent.name) ?? null;
  const cron = agent.cron;
  const starts = startOn(ctx, bot, agent, settings, apps, notes);
  const set = (id: Id, patch: Parameters<Store['routines']['update']>[1]): void => bus.emit('routine.updated', { routine: store.routines.update(id, patch) });
  if (cron && agent.needs.length) {
    notes.push(`It has a schedule, but needs ${agent.needs.join(' and ')} to start, so it can’t run by itself.`);
    if (mine) set(mine.id, { scheduleCron: null, nextRunAt: null });
  } else if (cron) {
    const timezone = mine?.timezone ?? personTimeZone();
    const routine =
      mine ??
      store.routines.create({ botId: bot.id, name: agent.name, instructionMd: `Run ${agent.name}.`, toolAllowlist: [], sourceThreadId: null, scheduleCron: cron, timezone });
    set(routine.id, { scheduleCron: cron, nextRunAt: nextRunAt(cron, ctx.now?.() ?? new Date(), timezone) });
  } else if (mine) {
    set(mine.id, { scheduleCron: null, nextRunAt: null });
  }

  return {
    installed: agent.name,
    ...((cron && !agent.needs.length) || starts ? { runs: agent.runs } : {}),
    ...(agent.needs.length ? { start_it_with: agent.needs.map((n) => `${n}: …`).join('\n') } : { start_it_with: `any message to ${agent.name}` }),
    ...(files ? { files } : {}),
    ...(notes.length ? { tell_the_person: notes } : {}),
  };
}

/** How often new mail and a page are looked at, in minutes. */
const MAIL_EVERY = 1;
const PAGE_EVERY = 15;

/**
 * What starts it, when that isn't a time: one event per program, kept in step
 * with it like its schedule is. One the person turned off stays off. It is an
 * event like any other, so the person sees it, its log and its limits where
 * they see the rest.
 */
function startOn(ctx: AstacToolContext, bot: Bot, agent: astac.AgentPowers, settings: astac.AstacSettings, apps: readonly Connector[], notes: string[]): boolean {
  const { store, bus, dir } = ctx;
  const on = agent.on;
  const mine = store.triggers.list().filter((t) => t.botId === bot.id && t.secretRef.startsWith('astac:'));
  let want: Pick<Trigger, 'source' | 'config'> | null = null;
  if (on?.kind === 'file') {
    const path = join(astac.filesDir(dir, agent.name), ...on.of.split('/'));
    mkdirSync(path, { recursive: true });
    want = { source: 'folder', config: { path, glob: '**/*', change: 'added', debounceMs: 2_000, as: on.of } };
    notes.push(`It starts when a file is put in ${path}`);
  } else if (on?.kind === 'row') {
    want = { source: 'table', config: { tableId: store.tables.find(on.of)!.id, change: 'added' } };
  } else if (on?.kind === 'page') {
    want = { source: 'web', config: { url: on.of, everyMinutes: PAGE_EVERY } };
  } else if (on?.kind === 'mail') {
    const app = apps.find((c) => c.kind === 'resend');
    const own = /[^\s<>]+@[^\s<>]+/.exec(settings.mailFrom ?? '')?.[0];
    if (app) want = { source: 'connector', config: { connectorId: app.id, tool: 'list-received-emails', args: {}, each: 'mail', ...(own ? { own } : {}), everyMinutes: MAIL_EVERY } };
    else notes.push('It starts when mail arrives. Connect Resend, then install it again to start it.');
  }
  const same = mine.find((t) => want && t.source === want.source);
  for (const t of mine) {
    if (t === same) continue;
    store.triggers.remove(t.id);
    bus.emit('trigger.removed', { triggerId: t.id });
  }
  if (!want) return false;
  /* Somewhere else to look: what it remembered is about the old place. */
  const place = (c: Record<string, unknown>): string => JSON.stringify([c.path, c.tableId, c.url, c.connectorId]);
  if (same && place(same.config) !== place(want.config)) store.triggers.setState(same.id, {});
  const trigger = same
    ? store.triggers.update(same.id, { name: agent.name, config: want.config, nextCheckAt: null })
    : store.triggers.create({ botId: bot.id, name: agent.name, kind: 'custom', source: want.source, config: want.config, instructionMd: `Run ${agent.name}.`, secretRef: `astac:${bot.id}` });
  bus.emit('trigger.updated', { trigger });
  return true;
}
