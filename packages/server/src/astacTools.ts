/**
 * How an agent written in Astac gets made here, by the person asking any
 * agent for one, or by an Astac agent that writes others (its engine calls
 * the same `install_astac_program`).
 *
 *   astac_guide            the language in one page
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

import { join } from 'node:path';
import { astacProgram, astacRuntime, type Bot, type Id, type LocalToolSpec } from '@harness/core';
import { astac } from '@harness/runtime';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { nextRunAt, personTimeZone } from './routines.js';

export interface AstacToolContext {
  store: Store;
  bus: EventBus;
  bot: Bot;
  /** This workspace's Astac folder (`astacDir`). */
  dir: string;
  now?: () => Date;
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
  return { program, why: str(a.why).replace(/\s+/g, ' ').trim().slice(0, 300), settings };
}

export function buildAstacTools(ctx: AstacToolContext): LocalToolSpec[] {
  const day = (): string => astac.dayAndTime(ctx.now?.() ?? new Date(), personTimeZone())[0];

  const consider = (asked: Asked, install = false) => {
    const files = astac.loadState(ctx.dir);
    const r = astac.install({ source: asked.program, files, by: ctx.bot.name, why: asked.why, day: day(), install });
    if (!r.ok) throw new Error(astac.problemText(r.problems));
    /* By its program first: the person may have renamed the agent. */
    const there = ctx.store.bots.list().find((b) => !b.archived && astacProgram(b.runtime) === r.agent.name) ?? ctx.store.bots.findByName(r.agent.name);
    if (there && astacProgram(there.runtime) !== r.agent.name) throw new Error(`There’s already an agent called ${r.agent.name} here. Give the program another name.`);
    return { ...r, bot: there ?? null };
  };

  /** What the card says. Built again from the program when the yes comes back, and compared. */
  const card = (asked: Asked): string => {
    const r = consider(asked);
    const s = { ...astac.settingsOf(ctx.dir, r.agent.name), ...asked.settings };
    const lines = [r.question];
    if (r.agent.cron && r.agent.cron !== 'mail') lines.push(`It runs by itself: ${r.agent.runs} (${personTimeZone()}).`);
    if (r.agent.uses.includes('mail') && s.mailFrom) lines.push(`Its email goes out from ${s.mailFrom}.`);
    for (const [name, address] of Object.entries(s.payees ?? {})) lines.push(`"${name}" is the wallet ${address}.`);
    lines.push(`The program:\n\n${asked.program}`);
    return lines.join('\n\n');
  };

  return [
    {
      name: 'astac_guide',
      readOnly: true,
      description:
        'Astac is Lobstack’s own language for small agents that do one job the same way every time: checked before they run, and asking a person before anything permanent. ' +
        'Read this page before writing one. Use it when the person wants a job done on a schedule or to exact rules, not when a conversation will do.',
      parameters: { type: 'object', properties: {} },
      handler: async () => ({ guide: astac.guide() }),
    },
    {
      name: 'check_astac_program',
      readOnly: true,
      description: 'Check an Astac program and run its tests. Changes nothing. Says what it could do, or what to fix.',
      parameters: { type: 'object', properties: { program: { type: 'string', description: 'The whole program, tests included.' } }, required: ['program'] },
      handler: async (args) => {
        try {
          const { agent, more, new: isNew } = consider(read(args));
          return { ok: true, name: agent.name, can: agent.can, asks_first: agent.asksFirst, runs: agent.runs, needs: agent.needs, tests: agent.tests, ...(isNew ? {} : { new_powers: more }) };
        } catch (err) {
          return { ok: false, problems: err instanceof Error ? err.message : String(err) };
        }
      },
    },
    {
      name: 'install_astac_program',
      kind: 'setup',
      readOnly: false,
      description:
        'Install an Astac program as an agent in this workspace, or a new version of one. It is checked and tested first, and the person approves a card with everything it could do. ' +
        'If the program says when it runs, it starts running then.',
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
        },
        required: ['program', 'why'],
      },
      targetFor: (args) => /^agent\s+([A-Z]\w*)/m.exec(str(obj(args).program))?.[1] ?? 'an Astac agent',
      intentionFor: (args) => `Install ${/^agent\s+([A-Z]\w*)/m.exec(str(obj(args).program))?.[1] ?? 'an agent'}`,
      detailFor: (args) => card(read(args)),
      handler: async (args, shown) => {
        const asked = read(args);
        /* The version it replaces, or its powers against it, may have changed while the card was up. */
        if (!shown || shown.detail !== card(asked)) throw new Error('Something changed while this was waiting, so it wasn’t installed. Ask again.');
        return installAgent(ctx, asked, consider(asked, true));
      },
    },
  ];
}

function installAgent(ctx: AstacToolContext, asked: Asked, r: Extract<astac.Install, { ok: true }> & { bot: Bot | null }): Record<string, unknown> {
  const { store, bus, dir } = ctx;
  const { agent } = r;
  const notes: string[] = [];

  astac.keepProgram(dir, r.files);
  const settings = { ...astac.settingsOf(dir, agent.name), ...asked.settings };
  if (Object.keys(asked.settings).length) astac.keepSettings(dir, agent.name, settings);

  /* What it needs from the apps in the workspace, and nothing it doesn't use. */
  const apps = store.connectors.list().filter((c) => (agent.uses.includes('mail') && c.kind === 'resend') || (agent.uses.includes('web') && c.kind === 'browser'));
  if (agent.uses.includes('mail') && !apps.some((c) => c.kind === 'resend')) notes.push('It uses email, and no email app is connected yet. Connect Resend in Apps, then give it to this agent.');
  if (agent.uses.includes('mail') && agent.asksFirst.some((a) => /email/i.test(a)) && !settings.mailFrom) notes.push('It sends email, and has no address to send from yet.');
  if (agent.uses.includes('calendar')) notes.push('It uses a calendar, which Lobstack can’t reach yet, so that part will fail.');
  if (agent.uses.includes('code')) notes.push('It runs code, so it needs a repository: choose one in its settings.');
  if (agent.uses.includes('pay')) notes.push('It pays, so it needs a wallet: make one in its settings, with the rules it has to stay inside.');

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
  const cron = agent.cron === 'mail' ? null : agent.cron;
  if (agent.cron === 'mail') notes.push('It is written to start when mail arrives. Nothing starts it for that yet: message it to run it.');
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
    ...(cron && !agent.needs.length ? { runs: agent.runs } : {}),
    ...(agent.needs.length ? { start_it_with: agent.needs.map((n) => `${n}: …`).join('\n') } : { start_it_with: `any message to ${agent.name}` }),
    ...(agent.uses.includes('files') ? { files: astac.filesDir(dir, agent.name) } : {}),
    ...(notes.length ? { tell_the_person: notes } : {}),
  };
}
