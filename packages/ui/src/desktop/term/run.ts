import type { AstacProblem, Bot, CodePlace, FilePlace, LedgerRun } from '@harness/core';
import type { Actions } from '../../state/app.js';
import { dmChannelFor, type View } from '../../state/store.js';
import { appItems, isAdded, searchItems, skillItems } from '../../lib/appsCatalog.js';
import { formatCents } from '../../lib/format.js';
import { applyTheme } from '../../skins/appearance.js';
import { doing, jobsNow, stopEveryone } from '../agentsNow.js';
import { agentFor } from '../ask.js';
import { goApp } from '../goApp.js';
import { changeMachine, lockNow, readMachine } from '../machine.js';
import { changeModels, modelFor, modelOf, paysWith } from '../models.js';
import { costOf, saidOf } from '../os/ReceiptsPage.js';
import type { AppId } from '../windows.js';
import type { ComputerState, ModelsView } from '@harness/core';
import { err, homely, PLACES, plain, resolve, sizeOf, type Cell, type Reply, type Row } from './words.js';

/** What each command in Lobstack Shell does. Every one is the real thing: the same calls the windows make. */

export interface Shell {
  actions: Actions;
  models: ModelsView | null;
  machine: ComputerState | null;
  /** Null until it has been asked where home is. */
  home: string | null;
  cwd: string;
  cd: (path: string) => void;
  history: readonly string[];
  /** The project Astac's files are in. */
  place: CodePlace | null;
  /** Shows every command agents run, in a tab of its own. */
  watch: () => void;
}

const HELP: ReadonlyArray<readonly [string, string]> = [
  ['ask "job"', 'Give Lobstack a job. It picks the agent'],
  ['ask Ledger "job"', 'Give one agent a job'],
  ['agents', 'List agents'],
  ['receipts today --by Ledger', 'What happened, and who said yes'],
  ['waiting', 'What needs your yes'],
  ['approve 1', 'Say yes to item 1'],
  ['decline 1', 'Say no'],
  ['pay Figma $45.00', 'Ask an agent to pay (it needs your yes)'],
  ['pause Ledger · pause all', 'Stop what agents are doing'],
  ['rules · models · use Claude', 'Limits and models'],
  ['open files · theme light · lock', 'The computer'],
  ['wifi · bluetooth off', 'Its connections'],
  ['ls · cd Documents · pwd', 'Your files, and which agents can open them'],
  ['astac check no-ask.astc', 'Check Astac code'],
  ['store search telegram', 'Look in the Store'],
  ['watch', 'Every command your agents run, as they run it'],
  ['env', 'List your computers'],
  ['phone', 'The phones that can say yes'],
  ['… | where status == working', 'Filter'],
  ['… | select time, did', 'Pick columns'],
  ['… | sort cost · | count · | first 3', 'More filters'],
];

const say = (e: unknown): Reply => err(e instanceof Error ? e.message : String(e));
const clock = (iso: string): string => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const many = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
const DOTS = { working: 'var(--green)', waiting: 'var(--amber)', stuck: 'var(--err)', idle: 'var(--t3)' } as const;
/** An agent whose name is what was typed, whatever the case. */
export const named = <T extends { name: string }>(all: readonly T[], typed: string | undefined): T | undefined => all.find((x) => x.name.toLowerCase() === (typed ?? '').trim().toLowerCase());

async function giveJob(actions: Actions, bot: Bot, words: string): Promise<void> {
  const channel = dmChannelFor(actions.store.getSnapshot(), bot.id);
  if (!channel) throw new Error(`${bot.name} isn’t ready yet. Try again in a moment`);
  const thread = await actions.transport.request('thread.create', { channelId: channel.id, botId: bot.id, title: words.slice(0, 80) });
  await actions.transport.request('message.send', { threadId: thread.id, body: words });
}

export async function run(name: string, a: readonly string[], sh: Shell): Promise<Reply> {
  const { actions } = sh;
  const state = actions.store.getSnapshot();
  const ask = actions.transport.request.bind(actions.transport);
  const bots = state.bots.filter((b) => !b.archived);
  const who = (typed?: string): Reply => err(bots.length ? `${typed ? `There’s no agent called ${typed}. ` : ''}Which agent? ${bots.map((b) => b.name).join(', ')}, or all` : 'You have no agents yet. Make one in Agents');
  /* Oldest first, and the same order every time, so a number means one thing. */
  const waiting = [...state.pendingApprovals].sort((x, y) => Date.parse(x.createdAt) - Date.parse(y.createdAt));

  try {
    switch (name) {
      case 'help':
        return { lines: [{ parts: ['Plain-word commands. Results are tables you can filter with ', { b: '|' }] }, ...HELP.map(([kw, about]) => ({ parts: [{ kw }, { dim: `  ${about}` }] }))] };

      case 'agents': {
        const job = jobsNow((await actions.homeOverview())?.working ?? []);
        const rows = bots.map((b): Row => {
          const now = doing(state, b, job.get(b.id));
          const own = b.connectorIds.flatMap((id) => state.connectors.find((c) => c.id === id)?.name ?? []);
          const repo = state.repos.find((r) => r.id === b.repoId)?.name;
          return {
            name: b.name,
            status: { text: now.dot === 'waiting' ? 'waiting' : now.dot === 'working' ? 'working' : now.dot === 'stuck' ? 'stopped' : 'idle', dot: DOTS[now.dot] },
            doing: now.words,
            model: sh.models ? modelOf(sh.models, modelFor(sh.models, b.id)).name : '',
            'can use': [...own, ...(repo ? [repo] : [])].join(', ') || 'files',
          };
        });
        if (!a[0]) return { rows, cols: ['name', 'status', 'doing', 'model', 'can use'] };
        const one = named(bots, a.join(' '));
        return one ? { rows: rows.filter((r) => r['name'] === one.name) } : who(a.join(' '));
      }

      case 'receipts': {
        const at = a.indexOf('--by');
        const by = at >= 0 ? a.slice(at + 1).filter((x) => x !== 'today').join(' ') : null;
        const bot = by !== null ? named(state.bots, by) : undefined;
        if (by !== null && !bot) return who(by);
        const today = a.includes('today');
        const { runs } = await ask('runs.ledger', { status: 'done', limit: 40, ...(bot ? { botId: bot.id } : {}), ...(today ? { from: new Date(new Date().setHours(0, 0, 0, 0)).toISOString() } : {}) });
        const rows: Row[] = [];
        for (let i = 0; i < runs.length; i += 8) {
          const part = runs.slice(i, i + 8);
          const read = await Promise.all(part.map((r) => ask('run.timeline', { runId: r.runId }).catch(() => null)));
          part.forEach((r, k) => rows.push(receipt(r, saidOf(read[k]))));
        }
        return { rows, cols: ['time', 'agent', 'did', 'cost', 'decided'] };
      }

      case 'waiting':
        return {
          cols: ['#', 'agent', 'what', 'kind'],
          rows: waiting.map((x, i) => ({ '#': String(i + 1), agent: bots.find((b) => b.id === x.botId)?.name ?? 'An agent', what: x.intention, kind: x.kind === 'payment' ? 'money · read it first' : x.kind === 'read' || x.kind === 'url' ? 'a look' : 'a change' })),
        };
      case 'approve':
      case 'decline': {
        const x = waiting[(a[0] === undefined ? 1 : Number(a[0])) - 1];
        if (!x) return err('Nothing waiting with that number. Type waiting to see the list.');
        const by = bots.find((b) => b.id === x.botId)?.name ?? 'The agent';
        if (name === 'decline') return (await actions.decide(x.id, 'deny')) ? { text: `Told ${by} not now. Receipt saved.` } : err('That didn’t go through. Type waiting to see what is left.');
        if (x.kind === 'payment' || x.kind === 'trigger') {
          goTo(actions, { kind: 'approvals', focus: x.id });
          return { text: `${x.kind === 'payment' ? 'Money is approved where you can see all of it, even from the shell.' : 'This one has more to look at.'} It’s open in Lobstack.`, tone: 'dim' };
        }
        return (await actions.decide(x.id, 'approve_once')) ? { text: `Approved: ${x.intention}. Receipt saved.`, tone: 'ok' } : err('That didn’t go through. Type waiting to see what is left.');
      }

      case 'ask': {
        const to = a.length > 1 ? named(bots, a[0]) : undefined;
        const job = (to ? a.slice(1) : a).join(' ').trim();
        if (!job) return err('Say what you need: ask "Find three caterers for the offsite"');
        const bot = to ?? agentFor(job, bots);
        if (!bot) return who();
        await giveJob(actions, bot, job);
        return {
          lines: [
            { parts: [to ? '' : 'Lobstack picked ', { b: bot.name }, to ? ' has it. It asks for your yes before anything permanent.' : '. It asks for your yes before anything permanent.'] },
            { dim: true, parts: ['Watch it with ', { kw: `agents ${bot.name}` }, ' or ', { kw: 'work' }] },
          ],
        };
      }
      case 'pay': {
        const at = a.findIndex((x) => /^\$?[\d,]+(\.\d\d?)?$/.test(x));
        const to = a.slice(0, Math.max(0, at)).join(' ');
        if (!to || at < 1) return err('Try: pay Figma $45.00 --for "invoice 118"');
        const sum = a[at]!.startsWith('$') ? a[at]! : `$${a[at]}`;
        const f = a.indexOf('--for');
        const why = f >= 0 ? a.slice(f + 1).join(' ') : '';
        const job = `Pay ${to} ${sum}${why ? ` for ${why}` : ''}`;
        const bot = agentFor(`${job}. Pay money, invoices and bills`, bots);
        if (!bot) return who();
        await giveJob(actions, bot, job);
        return { lines: [{ parts: [{ b: bot.name }, ` will ask for your yes to pay ${to} ${sum}. Nothing is paid before that.`] }, { dim: true, parts: ["The shell can't skip this. Anything that can't be undone asks, like everywhere else."] }] };
      }

      case 'pause': {
        if ((a[0] ?? '').toLowerCase() === 'all') {
          await stopEveryone(actions);
          return { text: 'Every agent stopped what it was doing. What it did so far is kept.' };
        }
        const bot = named(bots, a.join(' '));
        if (!bot) return who(a.join(' '));
        const mine = ((await actions.homeOverview())?.working ?? []).filter((r) => r.run.botId === bot.id);
        await Promise.all(mine.map((r) => actions.interrupt(r.run.id)));
        return { text: mine.length ? `${bot.name} stopped. What it did so far is kept.` : `${bot.name} isn’t doing anything right now.` };
      }
      case 'resume': {
        const bot = named(bots, a.join(' '));
        if (!bot && (a[0] ?? '').toLowerCase() !== 'all') return who(a.join(' '));
        return { lines: [{ parts: ['Nothing is held back. Open the conversation to go on from where it stopped, or give a new job: ', { kw: `ask ${bot?.name ?? bots[0]?.name ?? 'Ledger'} "…"` }] }] };
      }

      case 'rules': {
        const money = await ask('money.spending', {}).catch(() => null);
        const lock: Cell = { text: 'locked', tone: 'dim' };
        return {
          cols: ['rule', 'limit', 'change'],
          rows: [
            ...(money ? [{ rule: 'Agents can spend', limit: money.frozen ? 'nothing, payments are frozen' : `up to $${money.limitUsd.toFixed(2)} a day`, change: 'yes, in Wallet' }] : []),
            { rule: 'Sending as you', limit: 'always asks', change: lock },
            { rule: 'Paying someone new', limit: 'always asks', change: lock },
            { rule: 'Deleting files', limit: 'always asks', change: lock },
            ...bots.filter((b) => b.budgetUsd > 0).map((b) => ({ rule: `${b.name}’s models`, limit: `up to $${b.budgetUsd.toFixed(2)} a month`, change: 'yes, in Agents' })),
          ],
        };
      }
      case 'models': {
        const v = sh.models;
        if (!v) return err('The list of models hasn’t answered yet. Try again in a moment.');
        const yes: Cell = { text: '● yes', tone: 'ok' };
        const used = new Set(Object.values(v.agents));
        return { cols: ['model', 'cost', 'default'], rows: v.models.filter((m) => m.pays || m.id === v.default || used.has(m.id)).map((m) => ({ model: m.name, cost: m.maker === 'local' ? 'free' : paysWith(m), default: m.id === v.default ? yes : '' })) };
      }
      case 'use': {
        const v = sh.models;
        const typed = a.join(' ').toLowerCase();
        if (!typed) return err('Try: use Claude');
        if (!v) return err('The list of models hasn’t answered yet. Try again in a moment.');
        const hit = v.models.filter((m) => m.name.toLowerCase().includes(typed) || m.maker.includes(typed));
        const m = hit.find((x) => x.pays) ?? hit[0];
        if (!m) return err(`There’s no model called ${a.join(' ')}. Type models to see yours`);
        if (!m.pays && m.maker !== 'lobstack') return err(`${m.name} isn’t connected yet. Connect it in Settings, Models and Plans`);
        return (await changeModels(actions, 'models.set', { model: m.id })) ? { text: `New jobs will use ${m.name}.`, tone: 'ok' } : err('That didn’t go through.');
      }

      case 'open': {
        const typed = (a[0] ?? '').toLowerCase();
        if (!(PLACES as readonly string[]).includes(typed)) return err(`Open what? ${PLACES.join(', ')}`);
        openPlace(actions, typed as (typeof PLACES)[number]);
        return { text: `Opened ${a[0]}.` };
      }
      case 'work':
        openPlace(actions, 'work');
        return { text: 'Opened Work.' };
      case 'theme': {
        const to = a[0];
        if (to !== 'light' && to !== 'dark' && to !== 'system') return err('theme light, theme dark or theme system');
        applyTheme(to);
        return { text: to === 'system' ? 'It follows this computer now.' : `Switched to ${to}.` };
      }
      case 'lock':
        setTimeout(() => void lockNow(actions), 150);
        return { text: 'Locking…' };
      case 'wifi':
      case 'bluetooth': {
        const to = (a[0] ?? '').toLowerCase();
        const word = name === 'wifi' ? 'Wi-Fi' : 'Bluetooth';
        await readMachine(actions);
        const now = sh.machine?.[name];
        if (!now) return err(`This computer has no ${word} that LobstackOS can reach.`);
        if (to === 'on' || to === 'off') {
          if ('canSet' in now && !now.canSet) return err('Bluetooth is changed in this computer’s own settings.');
          await changeMachine(actions, { [name]: to === 'on' });
          return { text: to === 'on' ? `${word} is on.` : name === 'wifi' ? 'Wi-Fi is off. Agents on local models keep working.' : 'Bluetooth is off.', ...(to === 'on' ? { tone: 'ok' as const } : {}) };
        }
        if ('connected' in now) return now.connected.length ? { cols: ['device', 'status'], rows: now.connected.map((device) => ({ device, status: 'connected' })) } : { text: now.on ? 'Bluetooth is on. Nothing is connected.' : 'Bluetooth is off.', tone: 'dim' };
        const { networks } = await ask('machine.networks', {});
        return { cols: ['network', 'signal', 'security', 'here'], rows: networks.map((n) => ({ network: n.ssid, signal: '▂▄▆█'.slice(0, Math.max(1, n.bars)), security: n.secure ? 'secured' : 'open', here: n.joined ? { text: '● yes', tone: 'ok' as const } : '' })) };
      }

      case 'store': {
        const [sub = '', ...r] = a;
        const q = r.join(' ');
        const all = [...appItems(state.catalog, state.connectors), ...skillItems((await actions.skillLibrary())?.skills ?? [], state.skills)];
        const row = (x: (typeof all)[number]): Row => ({ name: x.name, kind: x.type, installed: isAdded(x) ? 'yes' : '' });
        if (sub === 'search' && q) return { cols: ['name', 'kind', 'installed'], rows: searchItems(all, q).slice(0, 12).map(row) };
        if (sub === 'installed' || sub === 'ls') return { cols: ['name', 'kind'], rows: all.filter(isAdded).map(row) };
        if ((sub === 'open' || sub === 'install') && q) {
          const x = named(all, q);
          if (!x) return err(`Nothing called “${q}” in the Store. Try: store search telegram`);
          actions.store.set({ view: { kind: 'apps' }, apps: { filter: 'all', query: x.name } });
          return { text: sub === 'install' ? `Opened ${x.name} in the Store. Installing shows what it can touch, so it happens there.` : `Opened ${x.name}.` };
        }
        return err('Try: store search telegram · store open Slack · store installed');
      }

      case 'env': {
        const { devices, status } = await ask('devices.list', {});
        if (a[0]) return err('You are on this computer. To use another, open Lobstack on it: your agents and jobs are there when you log in');
        if (!devices.length) return { text: status === 'signed-out' ? 'This computer. Log in to Lobstack to see your others.' : 'Only this computer.', tone: 'dim' };
        return { cols: ['computer', 'kind', 'here'], rows: devices.map((d) => ({ computer: d.name, kind: d.kind, here: d.current ? { text: '● yes', tone: 'ok' as const } : '' })) };
      }
      case 'phone': {
        const { phones, available, reason } = await ask('phone.status', {});
        if (phones.length) return { cols: ['phone', 'can'], rows: phones.map((x) => ({ phone: x.label, can: 'say yes or no from anywhere' })) };
        return { text: available ? 'No phone yet. Add one in Settings, Phone and Devices.' : (reason ?? 'Log in to Lobstack first, then add a phone in Settings.'), tone: 'dim' };
      }
      case 'whoami': {
        const me = state.account?.account;
        const space = state.workspaces.find((w) => w.id === state.activeWorkspaceId)?.name;
        return { text: [me?.name ?? me?.email ?? 'You', space].filter(Boolean).join(' · ') };
      }
      case 'date':
        return { text: new Date().toString().slice(0, 24) };
      case 'history':
        return { cols: ['#', 'command'], rows: sh.history.slice(-10).map((h, i, all) => ({ '#': String(sh.history.length - all.length + i + 1), command: h })) };
      case 'watch':
        sh.watch();
        return { text: 'Every command your agents run shows in its own tab, live.' };
      case 'simulate':
        return { text: 'There is nothing to pretend here. Problems show up when they are real.', tone: 'dim' };

      case 'pwd':
      case 'cd':
      case 'ls':
      case 'share':
        return await files(name, a, sh);
      case 'astac':
      case 'lob':
        return await astac(a, sh);
      default:
        return err(`"${name}" isn't a command. Type help, or ask "${[name, ...a].join(' ')}" to give it to Lobstack.`);
    }
  } catch (e) {
    return say(e);
  }
}

function receipt(r: LedgerRun, said: ReturnType<typeof saidOf>): Row {
  return {
    time: clock(r.endedAt ?? r.startedAt),
    agent: r.botName,
    did: r.threadTitle?.trim() || r.prompt || 'A job',
    cost: r.costLabel === 'local' ? 'free' : r.costLabel === 'none' ? '' : costOf(r) || formatCents(r.costUsd),
    decided: said === 'yes' ? { text: 'You approved', tone: 'gold' } : said === 'no' ? 'Declined' : 'Allowed',
  };
}

const VIEWS: Partial<Record<(typeof PLACES)[number], View>> = { files: { kind: 'library' }, settings: { kind: 'settings' }, lobstack: { kind: 'home' }, work: { kind: 'work' }, receipts: { kind: 'receipts' }, agents: { kind: 'agents' }, store: { kind: 'apps' } };
function goTo(actions: Actions, view: View): void {
  actions.setView(view);
}
function openPlace(actions: Actions, at: (typeof PLACES)[number]): void {
  const view = VIEWS[at];
  if (view) goTo(actions, view);
  goApp(({ receipts: 'lobstack' } as Record<string, AppId>)[at] ?? (at as AppId));
}

/* ---------------------------- files ---------------------------- */

async function files(name: string, a: readonly string[], sh: Shell): Promise<Reply> {
  const { actions } = sh;
  const ask = actions.transport.request.bind(actions.transport);
  if (!sh.home) return err('Your files can only be read on the computer they are on.');
  const { home } = sh;
  const bots = actions.store.getSnapshot().bots.filter((b) => !b.archived);
  /* No quotes needed around a name with a space in it. */
  const typed = a.join(' ');
  if (name === 'pwd') {
    const { trail } = await ask('files.list', { path: sh.cwd });
    return { text: `${homely(sh.cwd, home)}   (${trail.map((t) => t.name).join(' › ')})` };
  }
  if (name === 'cd') {
    const to = resolve(typed || '~', sh.cwd, home);
    const list = await ask('files.list', { path: to }).catch(() => null);
    if (!list) return err(`There's no folder at ${homely(to, home)}`);
    sh.cd(list.path);
    return { text: '' };
  }
  const grants = await actions.listFolders();
  const reach = (path: string): string => bots.filter((b) => grants.some((g) => g.botId === b.id && (path === g.path || /^[\\/]/.test(path.startsWith(g.path) ? path.slice(g.path.length) : '')))).map((b) => b.name).join(', ');
  if (name === 'share') {
    const at = a.lastIndexOf('with');
    const bot = at > 0 ? named(bots, a.slice(at + 1).filter((x) => !x.startsWith('--')).join(' ')) : undefined;
    if (at < 1) return err('Try: share ~/Documents/Contracts with Research --read');
    if (!bot) return err(`There's no agent called ${a.slice(at + 1).join(' ')}`);
    const path = resolve(a.slice(0, at).join(' '), sh.cwd, home);
    if (!(await ask('files.list', { path }).catch(() => null))) return err(`There's no folder at ${homely(path, home)}`);
    if (reach(path).split(', ').includes(bot.name)) return { text: `${bot.name} can already open ${homely(path, home)}.` };
    return { lines: [{ parts: [{ b: bot.name }, ` asks you the first time it needs ${homely(path, home)}, and one yes covers the folder. Give it the job: `, { kw: `ask ${bot.name} "Read ${homely(path, home)} and …"` }] }] };
  }
  const at = resolve(typed.replace(/^-\w+\s*/, ''), sh.cwd, home);
  const list = await ask('files.list', { path: at }).catch(() => null);
  if (!list) return err(`There's no folder at ${homely(at, home)}`);
  const seen = list.entries.filter((e) => !e.name.startsWith('.') || /^-\w*a/.test(typed));
  if (!seen.length) return { text: 'Nothing here', tone: 'dim' };
  return {
    cols: ['name', 'changed', 'size', 'agents'],
    rows: seen.map((e) => ({ name: e.kind === 'folder' ? `${e.name}/` : e.name, changed: e.modifiedAt ? new Date(e.modifiedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '', size: e.kind === 'folder' ? '' : sizeOf(e.size), agents: reach(e.path) })),
  };
}
export const homeOf = (places: readonly FilePlace[]): string | null => places.find((x) => x.id === 'home')?.path ?? null;

/* ---------------------------- Astac ---------------------------- */

/** A problem as the language's own tools show it, with the line under it. */
export function shown(p: AstacProblem, file: string, text: string): string {
  if (!p.line) return `error: ${p.msg}`;
  const n = String(p.line).padStart(2);
  const bar = ' '.repeat(n.length);
  return `error: ${p.msg}\n${bar} --> ${file}:${p.line}:${p.col}\n${bar} |\n${n} | ${text.split('\n')[p.line - 1] ?? ''}\n${bar} | ${' '.repeat(Math.max(0, p.col - 1))}${'^'.repeat(Math.max(1, p.end - p.col))}${p.help ? `\n${bar} = help: ${p.help}` : ''}`;
}
const TRY = 'Try: astac check ledger.astc · astac run ledger.astc --yes · astac test ledger.astc · astac ls · astac open ledger.astc';

export const programs = (all: readonly string[]): string[] => all.filter((f) => /\.(astc|astac)$/.test(f));

async function astac(a: readonly string[], sh: Shell): Promise<Reply> {
  const { actions, place } = sh;
  const ask = actions.transport.request.bind(actions.transport);
  const [sub = '', typed = '', ...flags] = a;
  if (!place) return err('Open a project in Lobstack Code first. Its Astac files are what this reads');
  const all = programs((await ask('code.files', place)).files);
  const read = async (path: string): Promise<string> => (await ask('code.read', { ...place, path })).text ?? '';
  if (sub === 'ls' || sub === 'files') return { cols: ['file', 'lines'], rows: await Promise.all(all.slice(0, 40).map(async (f) => ({ file: f, lines: String((await read(f)).split('\n').length) }))) };
  if (sub === 'new' || sub === 'edit' || sub === 'open') {
    goApp('code');
    return { text: 'Opened Lobstack Code.' };
  }
  const file = all.find((f) => f === typed) ?? all.find((f) => f.endsWith(`/${typed}`));
  if (!['check', 'run', 'test'].includes(sub)) return err(TRY);
  if (!file) return err(typed ? `There’s no ${typed} in this project. ${all.length ? 'Type astac ls to see what is' : 'It has no Astac files'}` : TRY);
  const text = await read(file);
  const wrong = (list: readonly AstacProblem[]): Reply => ({ pre: `${list.map((x) => shown(x, file, text)).join('\n\n')}\n\n${many(list.length, 'problem')} found. Nothing ran.` });
  if (sub === 'check') {
    const r = await ask('code.astacCheck', { text });
    return r.ok ? { text: `${file} looks good.`, tone: 'ok' } : wrong(r.problems);
  }
  if (sub === 'test') {
    const { tests, checked } = await ask('code.astacTest', { text });
    if (!checked.ok) return wrong(checked.problems);
    if (!tests.length) return { text: `${file} has no tests written in it. Testing in Lobstack Code tries its asks with yes and with no.`, tone: 'dim' };
    return { pre: `${tests.map((t) => `${t.ok ? 'pass' : 'FAIL'}  ${t.name}${t.problem ? `\n      ${t.problem}` : ''}`).join('\n')}\n\n${tests.filter((t) => t.ok).length} of ${tests.length} passed · ${file}` };
  }
  const yes = flags.includes('--yes');
  const r = await ask('code.astacTry', { ...place, text, answers: (yes ? 'y' : 'n').repeat(64) });
  if (!r.ok) return wrong(r.problems);
  let out = r.out.join('\n');
  if (!yes && !flags.includes('--no') && r.receipts.some((x) => x.status === 'Declined')) out += '\n\nAsks were answered no. Add --yes to say yes to all, or open it in Lobstack Code to answer one by one.';
  if (r.receipts.length) out += `\n\nReceipts\n${r.receipts.map((x) => `  ${x.time}  ${x.action.padEnd(11)} ${x.detail.slice(0, 56).padEnd(56)}  ${x.status}`).join('\n')}`;
  if (r.stopped) out += `\n\nstopped: ${r.stopped.msg}`;
  return { pre: `${out.trim() || 'It finished and printed nothing'}\n\nA try-out: nothing real was paid or sent.` };
}

/** What a result says, for Copy. */
export function words(r: Reply): string {
  if ('rows' in r) {
    const cols = r.cols ?? Object.keys(r.rows[0] ?? {});
    return r.rows.length ? [cols.join('\t'), ...r.rows.map((x) => cols.map((c) => plain(x[c])).join('\t'))].join('\n') : 'Nothing matches.';
  }
  if ('pre' in r) return r.pre;
  if ('lines' in r) return r.lines.map((l) => l.parts.map((x) => (typeof x === 'string' ? x : Object.values(x)[0])).join('')).join('\n');
  return r.text;
}
