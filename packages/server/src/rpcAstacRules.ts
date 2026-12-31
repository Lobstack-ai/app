/**
 * Settings › What Agents Can Do › Rules for Every Agent.
 *
 * A PERSON'S SENTENCE BECOMES A RULE THEY CAN CHECK. A model writes the rule,
 * the language checks it, and what the person is shown is worked out from the
 * code: what it stops, when, and what it would have stopped on work already
 * done. Nothing the model says about its own rule is ever shown, and nothing
 * holds anybody until the person turns it on.
 *
 * No agent has a tool that reaches these: they are for the owner's window.
 */

import { botRuntime, cleanAccess, COUNTED_STATUSES, PAYMENT_NETWORKS, ErrorCodes, isAstacInstall, isOutsideAgentModel, ProtocolError, readAstacCard, astacProgram, type AstacRule, type AstacRuleDraft, type AstacRulesView, type Bot, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import { astac } from '@harness/runtime';
import { actsOfCall, appName, money } from './agentActs.js';
import { askLightModel } from './lightModel.js';
import { personTimeZone } from './routines.js';
import type { RpcDeps } from './rpc.js';

type Methods = 'astacRules.get' | 'astacRules.write' | 'astacRules.look' | 'astacRules.keepable' | 'astacRules.set' | 'astacRules.remove';
type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

const SAY_MAX = 500;
const NAME_MAX = 100;
const TRIES = 3;
const WRITE_MS = 60_000;
/** Everybody's, so one of these is never "the company's". */
const PUBLIC_MAIL = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|proton|protonmail|pm|gmx|fastmail|zoho)\./i;

const wrong = (message: string): never => {
  throw new ProtocolError(ErrorCodes.CONFLICT, message);
};
function dirOf(deps: RpcDeps): string {
  if (deps.caller !== undefined && deps.caller.kind !== 'owner') throw new ProtocolError(ErrorCodes.FORBIDDEN, 'Only the person who owns this computer can see and set its rules.');
  return deps.orchestrator.astacPrograms();
}
const said = (err: unknown): string => (err instanceof Error ? err.message : String(err));

type Reach = Pick<astac.AgentPowers, 'uses' | 'apps'>;
interface Here {
  name: string;
  /** Null for an agent that isn't a program. */
  powers: astac.AgentPowers | null;
  reach: Reach;
  /** It can run commands, and a rule about anything else can't see what one does. */
  commands: boolean;
}

/** What an agent that isn't a program can touch today, by what the person gave it. Its apps are named without their actions. */
function reachOf(deps: RpcDeps, bot: Bot): Pick<Here, 'reach' | 'commands'> {
  const access = cleanAccess(bot.access);
  const outside = isOutsideAgentModel(botRuntime(bot)) || isOutsideAgentModel(bot.modelPolicy.primary);
  const commands = access.code === 'ask' && (outside || bot.repoId !== null);
  const has: Array<[string, boolean]> = [
    ['files', access.files !== 'none' || (access.code !== 'none' && (outside || bot.repoId !== null))],
    ['code', commands],
    ['web', access.web !== 'none'],
    ['mail', access.mail !== 'none'],
    ['calendar', access.calendar !== 'none'],
    ['pay', access.money !== 'none' && PAYMENT_NETWORKS.some((n) => deps.store.payments.wallet(bot.id, n.id) !== null)],
    ['helper', deps.store.bots.list().some((b) => b.id !== bot.id && !b.archived)],
  ];
  const kinds = new Set(bot.connectorIds.flatMap((id) => deps.store.connectors.get(id)?.kind ?? []));
  return { commands, reach: { uses: has.filter(([, yes]) => yes).map(([cap]) => cap), apps: [...kinds].map((k) => ({ name: appName(k), actions: [{ name: 'send', permanent: true, with: [] }] })) } };
}

/** Every agent here, and what each can touch. */
function agentsHere(deps: RpcDeps, dir: string): Here[] {
  const files = astac.loadState(dir);
  return deps.store.bots.list().filter((b) => !b.archived).flatMap((b): Here[] => {
    const program = astacProgram(b.runtime);
    if (!program) return [{ name: b.name, powers: null, ...reachOf(deps, b) }];
    const source = astac.programOf(files, program);
    const r = source === null ? null : astac.install({ source, files: [], by: '', why: '', day: '2026-01-01', kept: true });
    return r?.ok ? [{ name: b.name, powers: r.agent, reach: r.agent, commands: r.agent.uses.includes('code') }] : [];
  });
}

function view(deps: RpcDeps, dir: string): AstacRulesView {
  const here = agentsHere(deps, dir);
  const holds = here.map((a) => a.name);
  try {
    const source = astac.rulesText(dir);
    return { rules: source === null ? [] : rowsOf(deps, astac.checkRules(source), here, dir), problem: null, holds };
  } catch (err) {
    return { rules: [], problem: said(err), holds };
  }
}

/** When a month like "2026-12" began where the person is, near enough to count by: the first hour of it that is in it there. */
function startOf(month: string): string {
  const first = Date.parse(`${month}-01T00:00:00Z`);
  for (let h = -14; h <= 14; h += 1) {
    const at = new Date(first + h * 3_600_000);
    if (astac.dayAndTime(at, personTimeZone())[0].startsWith(month)) return at.toISOString();
  }
  return new Date(first).toISOString();
}

function rowsOf(deps: RpcDeps, rules: readonly astac.RuleWords[], here: readonly Here[], dir: string): AstacRule[] {
  const month = astac.dayAndTime(new Date(), personTimeZone())[0].slice(0, 7);
  const programs = astac.stoppedIn(dir, month);
  const rest = deps.store.approvals.stoppedByRule(startOf(month));
  return rules.map((r) => ({ name: r.name, about: r.about, lines: r.lines, code: r.code, over: here.filter((a) => astac.touches(r, a.reach)).map((a) => a.name), unseen: r.cap === 'code' && !r.app ? [] : here.filter((a) => a.commands && !a.powers).map((a) => a.name), stopped: (programs[r.name] ?? 0) + (rest[r.name] ?? 0) }));
}

/** The rules there are, with this one in the place of `instead`, or at the end. */
function together(dir: string, code: string, instead: string | undefined): string {
  const now = astac.rulesText(dir) ?? '';
  const old = instead === undefined || !now ? null : (astac.checkRules(now).find((r) => r.name === instead)?.code ?? null);
  // A function, so nothing in the code is read as a pattern.
  return old === null ? `${now.trimEnd()}${now.trim() ? '\n\n' : ''}${code.trim()}\n` : now.replace(old, () => code.trim());
}

const PAST_DAYS = 30;
const PAST_CALLS = 3000;

/** What agents that aren't programs did lately, from the app's own record of it. */
function pastOf(deps: RpcDeps): { runs: number; acts: astac.JudgedAct[] } {
  const zone = personTimeZone();
  const since = new Date(Date.now() - PAST_DAYS * 86_400_000).toISOString();
  const names = new Map(deps.store.bots.list().filter((b) => !astacProgram(b.runtime)).map((b) => [b.id, b.name]));
  const runs = new Set<string>();
  const acts: astac.JudgedAct[] = [];
  const by = (id: string, at: string): Pick<astac.JudgedAct, 'who' | 'day' | 'time'> => {
    const [day, time] = astac.dayAndTime(new Date(at), zone);
    return { who: names.get(id)!, day, time };
  };
  for (const c of deps.store.toolCalls.madeSince(since, PAST_CALLS)) {
    if (!names.has(c.botId)) continue;
    runs.add(c.runId);
    acts.push(...actsOfCall(c, { roots: [] }).map((a) => ({ ...a, ...by(c.botId, c.at) })));
  }
  for (const id of names.keys()) {
    for (const p of deps.store.payments.listSince(id, since)) {
      if (!COUNTED_STATUSES.includes(p.status)) continue;
      if (p.runId) runs.add(p.runId);
      acts.push({ do: 'pay.send', args: [p.host ?? p.payTo, money(p.amountUsd), p.plan.why ?? ''], ...by(id, p.createdAt) });
    }
  }
  return { runs: runs.size, acts };
}

/** One rule, on its own and with the rest: what it says, and what it would have done. */
function look(deps: RpcDeps, dir: string, code: string, instead: string | undefined): AstacRuleDraft {
  try {
    const alone = astac.checkRules(code);
    if (alone.length !== 1) return { ok: false, ask: null, problem: 'Write one rule at a time.', code };
    const all = astac.checkRules(together(dir, code, instead));
    const mine = all.find((r) => r.name === alone[0]!.name)!;
    const { runs, tried } = astac.tryRules(dir, code, pastOf(deps));
    const { refused, asked, such } = tried[0]!;
    return { ok: true, rule: rowsOf(deps, [mine], agentsHere(deps, dir), dir)[0]!, runs, refused, asked, such };
  } catch (err) {
    return { ok: false, ask: null, problem: said(err), code };
  }
}

/** Whose model writes it: an agent with one of its own, and its best one. This is something a person will live under. */
function writer(deps: RpcDeps): Bot | null {
  const b = deps.store.bots.list().find((x) => !x.archived && !astacProgram(x.runtime) && !isOutsideAgentModel(x.modelPolicy.primary));
  return b ? { ...b, modelPolicy: { ...b.modelPolicy, light: b.modelPolicy.primary } } : null;
}

/** The sentence as a rule's name: one line, and nothing in it that means something in code. */
export function nameFrom(say: string): string {
  const one = say.replace(/["\u201c\u201d]/g, '\u2019').replace(/[\\{}\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/\.$/, '').trimEnd();
  return one.length > NAME_MAX ? `${one.slice(0, NAME_MAX - 1).trimEnd()}…` : one;
}
/** Its name is what the person said, whatever the model called it, so the two can be compared. */
const named = (code: string, name: string): string => code.replace(/^(\s*rule\s+)"(?:[^"\\\n]|\\.)*"/m, (_, a: string) => `${a}"${name}"`);

const LOOK_MS = 8_000;
const MOST_APPS = 8;
const MOST_ACTIONS = 40;

/**
 * What the apps other agents use can do, so a rule can name an action that is
 * really there. Asked of the apps themselves, all at once, and an app that
 * doesn't answer is left out: the rule can still be about all of it.
 */
async function appsOf(deps: RpcDeps): Promise<Array<[app: string, actions: string[]]>> {
  const ids = [...new Set(deps.store.bots.list().filter((b) => !b.archived && !astacProgram(b.runtime)).flatMap((b) => b.connectorIds))].slice(0, MOST_APPS);
  const all = await Promise.all(
    ids.map(async (id): Promise<Array<[string, string[]]>> => {
      const kind = deps.store.connectors.get(id)?.kind;
      if (!kind || !deps.connectors) return [];
      const app = appName(kind);
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<astac.AppTool[]>((done) => { timer = setTimeout(() => done([]), LOOK_MS); });
      const tools = await Promise.race([deps.connectors.appTools(id).catch(() => []), late]).finally(() => clearTimeout(timer));
      /* The ones that change something first: that is what rules are about. */
      const some = [...tools].sort((a, b) => Number(a.readOnly) - Number(b.readOnly)).slice(0, MOST_ACTIONS);
      return [[app, some.map((t) => `${astac.actionName(app, t.tool)}(${Object.keys((t.parameters as { properties?: object } | null)?.properties ?? {}).join(', ')})`)]];
    }),
  );
  return all.flat();
}

async function about(deps: RpcDeps, here: Here[], dir: string): Promise<string> {
  const addresses = [...here.flatMap((a) => (a.powers ? [astac.settingsOf(dir, a.powers.name).mailFrom ?? ''] : [])), ...(deps.mail?.accounts() ?? []).map((a) => a.address)];
  const domains = [...new Set(addresses.flatMap((a) => /@([\w.-]+\.[a-z]{2,})/i.exec(a)?.[1]?.toLowerCase() ?? []))].filter((d) => !PUBLIC_MAIL.test(d));
  const apps = new Map<string, Set<string>>();
  for (const a of here) for (const x of a.powers?.apps ?? []) for (const act of x.actions) apps.set(x.name, (apps.get(x.name) ?? new Set()).add(`${act.name}(${act.with.join(', ')})`));
  for (const [app, actions] of await appsOf(deps)) apps.set(app, new Set([...(apps.get(app) ?? []), ...actions]));
  return [
    `The agents here: ${here.map((a) => a.powers?.name ?? a.name).join(', ') || 'none yet'}.`,
    domains.length ? `The company's own email is at: ${domains.join(', ')}.` : 'Nobody has said what the company\u2019s email domain is.',
    ...(apps.size ? [`Connected apps these agents use, with what each action takes: ${[...apps].map(([n, v]) => `${n}: ${[...v].join('; ') || 'its actions couldn\u2019t be looked up, so make the rule about the whole app'}`).join('. ')}.`] : ['These agents use no connected apps yet.']),
  ].join('\n');
}

const SYSTEM =
  'You turn one sentence from a person into one rule in Astac. Reply with the rule alone, no explanation. ' +
  'Say no more and no less than the sentence does. If it says "agents" or "nobody", it means every agent. ' +
  'If you need one fact to write it that you weren’t given, such as a domain, an address or a channel id, reply with ASK: and one short, plain question instead. Never guess a fact. ' +
  'If a rule can’t do it, because it would allow something, count over time, or act by itself, reply with NO: and one short, plain sentence saying why.';

async function write(deps: RpcDeps, dir: string, say: string, instead: string | undefined): Promise<AstacRuleDraft> {
  const text = say.replace(/\p{Cc}/gu, ' ').trim();
  if (!text) return { ok: false, ask: null, problem: 'Say what the rule is first.', code: null };
  if (text.length > SAY_MAX) return { ok: false, ask: null, problem: `That’s long for one rule. Keep it under ${SAY_MAX} letters, or make two.`, code: null };
  const bot = writer(deps);
  if (!bot) return { ok: false, ask: null, problem: 'No agent here has a model that can write it. Give one a model in Models, or write the code yourself.', code: null };
  const name = nameFrom(text);
  const base = `${astac.guide('rules')}\n\n${await about(deps, agentsHere(deps, dir), dir)}\n\nOne rule, called "${name}", with no functions of its own. The sentence:\n"""\n${text}\n"""`;
  let last: AstacRuleDraft | null = null;
  for (let i = 0; i < TRIES; i += 1) {
    const again = last && !last.ok ? `\n\nYour last try:\n${last.code}\n\nWhat was wrong with it:\n${last.problem}` : '';
    const answer = (await askLightModel(deps.runtime, { threadId: deps.store.channels.dmFor(bot.id, bot.name).id, bot, system: SYSTEM, prompt: base + again }, WRITE_MS, { store: deps.store, source: 'writing' }))?.trim();
    if (!answer) return { ok: false, ask: null, problem: `${bot.name}’s model didn’t answer. Try again in a moment.`, code: null };
    const other = /^(ASK|NO):\s*(.+)/s.exec(answer);
    if (other) {
      const words = other[2]!.replace(/\s+/g, ' ').trim().slice(0, 300);
      return other[1] === 'ASK' ? { ok: false, ask: words, problem: null, code: null } : { ok: false, ask: null, problem: words, code: null };
    }
    const code = named(/```\w*\n([\s\S]*?)```/.exec(answer)?.[1]?.trim() ?? answer, name);
    last = look(deps, dir, code, instead);
    if (last.ok) return last;
  }
  return last ? { ...last, ...(last.ok ? {} : { problem: 'I couldn’t write that one so that it works. Try saying it another way.' }) } : { ok: false, ask: null, problem: null, code: null };
}

export const astacRulesHandlers: { [M in Methods]: Handler<M> } = {
  'astacRules.get': (_p, deps) => view(deps, dirOf(deps)),
  'astacRules.write': (p, deps) => write(deps, dirOf(deps), String(p.say ?? ''), p.instead),
  'astacRules.look': (p, deps) => look(deps, dirOf(deps), String(p.code ?? ''), p.instead),
  'astacRules.keepable': (p, deps) => {
    const dir = dirOf(deps);
    const a = deps.store.approvals.get(p.approvalId);
    if (!a || a.state !== 'pending' || !isAstacInstall(a)) return { keep: [] };
    const r = astac.install({ source: readAstacCard(a.detail).program, files: astac.loadState(dir), by: '', why: '', day: '2026-01-01', kept: true });
    if (!r.ok) return { keep: [] };
    /* One that is there already, under any name, is nothing to offer. */
    const have = astac.rulesText(dir) ?? '';
    return { keep: r.keep.filter((k) => !have.includes(`rule "${k.name}"`)) };
  },
  'astacRules.set': (p, deps) => {
    const dir = dirOf(deps);
    const r = look(deps, dir, String(p.code ?? ''), p.instead);
    if (!r.ok) return wrong(r.problem ?? 'That isn’t a rule yet.');
    astac.keepRules(dir, together(dir, String(p.code), p.instead));
    return view(deps, dir);
  },
  'astacRules.remove': (p, deps) => {
    const dir = dirOf(deps);
    if (p.name === null) {
      astac.keepRules(dir, '');
      return view(deps, dir);
    }
    const now = astac.rulesText(dir) ?? '';
    let rules: astac.RuleWords[] = [];
    try {
      rules = now ? astac.checkRules(now) : [];
    } catch (err) {
      wrong(said(err));
    }
    const gone = rules.find((r) => r.name === p.name) ?? wrong('That rule isn’t there any more.');
    // The last one takes the file with it: functions with no rule are no rules.
    astac.keepRules(dir, rules.length === 1 ? '' : now.replace(gone.code, () => '').replace(/\n{3,}/g, '\n\n').trimStart());
    return view(deps, dir);
  },
};
