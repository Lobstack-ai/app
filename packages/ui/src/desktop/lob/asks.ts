import { cameFromLine, isAstacInstall, isCheckoutTarget, makeWord, parseLocalFileTarget, parseMakeTarget, parsePrintTarget, paymentOnCard, parseCheckoutDetail, parseCheckoutTarget, readMakeDetail, readsDeclinedOf, type Approval, type CameFrom, type CheckoutDetail } from '@harness/core';
import { isMessageCall, moneyValue, outputLabel, plainFields, structuredDetail } from '../../components/ApprovalCard.js';
import { alwaysAsksLine, cantUndo, whyLine } from '../../lib/approvalLines.js';
import { formatCents, parseJsonObject } from '../../lib/format.js';
import { doingOf, wantsTo, whyOnly, type Part } from '../../lib/programAsk.js';
import { appName, humanTool, splitToolId } from '../../lib/toolNames.js';
import type { Glyph } from '../glyphs.js';

/**
 * A request for your yes, as the design's card shows it: one line for what
 * kind of thing it is, its title, the words that would go out, then the rest
 * as rows. Everything comes from the request itself.
 */
export interface Asked {
  icon: Glyph;
  /** "Email to Priya Nair · sends as you" */
  head: string;
  title: string;
  /** The words that go out. `edit`: they can be changed here. */
  words: string | null;
  /** Reads like code: a command, a change to a file. */
  code: 'command' | 'change' | null;
  /** A document as it will read. */
  document: boolean;
  /** Why, in quieter words. */
  why: string[];
  rows: Array<[label: string, value: string]>;
  amount: string | null;
  warn: 'Can’t be undone' | 'Moves money' | null;
  edit: { subject?: string; body: string } | null;
  checkout: { detail: CheckoutDetail; kind: 'card' | 'bank' } | null;
  /** A program asks: each part of what a yes does with where it came from, and the program's own words kept apart. */
  program?: { act: string; parts: Part[]; says: string | null };
  /** It moves money, whatever `warn` says. */
  pays?: true;
  /** It wants something on paper: the card shows the page. */
  print?: true;
  /** The whole call, for "Details". */
  raw: string | null;
  /** A yes that can last. Null: this one asks every time. */
  next: { ask: string; dont: string; note: string } | null;
  yes: string;
}

const lower = (s: string): string => (/^[A-Z][a-z]/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s);
const money = (usd: number): string => formatCents(usd);
/** Two words for a tool that writes to someone. */
function sends(tool: string, to: string | undefined): { icon: Glyph; head: string } {
  const t = tool.toLowerCase();
  const who = to ? ` to ${to.length > 48 ? `${to.slice(0, 46)}…` : to}` : '';
  if (/reply/.test(t)) return { icon: 'mail', head: `Reply${who} · sends as you` };
  if (/draft/.test(t)) return { icon: 'mail', head: `Draft${who}` };
  if (/mail|gmail/.test(t)) return { icon: 'mail', head: `Email${who} · sends as you` };
  if (/invite|event|calendar/.test(t)) return { icon: 'mail', head: `Calendar invite${who} · sends as you` };
  return { icon: 'chat', head: `Message${who} · sends as you` };
}
/** Nothing in the call but what these name, so a page that shows them all has shown it all. */
export const holdsOnly = (a: Approval, names: RegExp): boolean => Object.keys((parseJsonObject(a.detailJson ?? '')?.['args'] as object | undefined) ?? { '?': 0 }).every((k) => names.test(k));

/** The first line of a wallet payment's plan (server payments/transfer.ts describePlan). */
const PLAN = /^Plan pay_\S+: pay \S+ USDC to (0x[0-9a-fA-F]+)(?: \(([^)]+)\))? on (.+?), from /;

const FACT = /^([A-Z][A-Za-z ]{1,24}): (.+)$/;

/** Headings, a table or bold words: a page for an app, not a message. It is shown as it will read, and Details has it letter for letter. */
const MARKED = /^#{1,4} \S|^\|.*\|\s*$|\*\*\S[^*\n]*\*\*/m;

/** Lines like "When: every weekday" are rows; the rest is text. */
export function factsIn(text: string): { rows: Array<[string, string]>; rest: string } {
  const rows: Array<[string, string]> = [];
  const rest: string[] = [];
  for (const line of text.split('\n')) {
    const m = FACT.exec(line.trim());
    if (m) rows.push([m[1]!, m[2]!]);
    else rest.push(line);
  }
  return { rows, rest: rest.join('\n').replace(/\n{3,}/g, '\n\n').trim() };
}

/** A setting made of settings, said as words: {"Status":"Draft"} is "Status: Draft". The whole of it stays under Details. */
export function plain(value: string): string {
  if (!/^\s*[[{]/.test(value)) return value;
  const say = (v: unknown): string => (Array.isArray(v) ? v.map(say).join(', ') : v && typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k}: ${say(x)}`).join(', ') : String(v));
  try {
    return say(JSON.parse(value)) || value;
  } catch {
    return value;
  }
}

/** The start of a long command is its title when an agent gives none. */
function sameWords(title: string, command: string): boolean {
  const flat = (x: string): string => x.replace(/^(?:run|\$)\s+/i, '').replace(/[\s`]+/g, ' ').replace(/(?:…|\.\.\.)$/, '').trim();
  const [t, c] = [flat(title), flat(command)];
  return t === '' || c.startsWith(t);
}

/** A program's request leads with exactly what a yes does. What the program says about it comes last, as its own words. */
export function readAsk(a: Approval, bot: string, prompt?: string | null): Asked {
  const it = readPlain(a, bot, prompt);
  const d = doingOf(a);
  if (!d) return it;
  const ours = wantsTo(bot, d.act);
  let parts = d.parts;
  let why = it.why;
  if (!ours) {
    /* An app's own action: its rows are the app's, so each finds where it came from by its name. */
    const came = ((parseJsonObject(a.detailJson ?? '')?.['cameFrom'] as CameFrom[] | undefined) ?? []).slice();
    const rows: Array<[string, string]> = [...(it.title && it.title !== a.intention && it.title !== d.title ? [['Title', it.title] as [string, string]] : []), ...it.rows];
    parts = rows.map(([label, value]) => {
      const i = came.findIndex((c) => c.what.toLowerCase() === label.toLowerCase());
      return { label, value, from: i < 0 ? null : `From ${came.splice(i, 1)[0]!.words}` };
    });
    const rest = cameFromLine(came);
    if (rest) why = [rest, ...why];
  } else if (d.act === 'mail.send') parts = [...parts, ...it.rows.filter(([k]) => !parts.some((x) => x.label === k)).map(([label, value]) => ({ label, value, from: null }))];
  const pays = d.act === 'pay.send';
  return {
    ...it,
    head: ours ?? it.head,
    title: d.title,
    words: ours && it.code === null ? d.words : it.words,
    /* Its question is under In Its Own Words, once. */
    why: d.firstTime ? why.filter((w) => !w.startsWith('This address is new')) : why.filter((w) => w !== d.says),
    /* The rest is under Details: the wallet a name stands for is a different thing from the name. */
    rows: ours ? it.rows.filter(([k, v]) => !parts.some((x) => x.value === v) && !(k === 'Why' && (v === a.intention || parts.some((x) => x.label === 'Note' && v.endsWith(x.value))))).map(([k, v]) => [pays && k === 'To' ? 'Wallet' : k, v]) : [],
    amount: null,
    ...(pays ? { warn: 'Can’t be undone' as const, pays: true as const } : {}),
    raw: it.raw ?? (pays ? a.detail : null),
    program: { act: d.act, parts, says: d.says },
  };
}

/** "Change Bills from version 2?", as the language puts it (astac workshop.rs). */
export const CHANGE = /^(Change \w+ from version \d+\?) /;

function readPlain(a: Approval, bot: string, prompt?: string | null): Asked {
  const d = structuredDetail(a) as (ReturnType<typeof structuredDetail> & { edit?: { subject?: string; body: string }; args?: Record<string, unknown> }) | null;
  const readOnly = d?.readOnly === true;
  const why = [whyOnly(a, d?.cameAfter), whyLine(prompt), a.state === 'pending' ? alwaysAsksLine(a.detailJson) : null].filter((x): x is string => typeof x === 'string' && x !== '');
  const base: Asked = {
    icon: 'bolt',
    head: `${bot} needs your yes`,
    title: a.intention,
    words: null,
    code: null,
    document: false,
    why,
    rows: [],
    amount: null,
    warn: cantUndo(a, readOnly) ? 'Can’t be undone' : null,
    edit: null,
    checkout: null,
    raw: null,
    next: d?.canRememberForSession === false ? null : { ask: 'Ask me', dont: 'Don’t ask in this conversation', note: `${bot} asks again in the next conversation` },
    yes: 'Approve',
  };

  const paper = parsePrintTarget(a.target);
  if (paper) {
    const { rows } = factsIn(a.detail);
    const fact = (name: string): string => rows.find(([k]) => k === name)?.[1] ?? '';
    const n = Number(fact('Copies')) || 1;
    return { ...base, icon: 'print', head: `Print on ${fact('Printer') || paper.printer || 'your printer'}`, title: paper.path.split(/[\\/]/).pop() ?? a.intention, words: `${n === 1 ? '1 copy' : `${n} copies`}, ${(fact('Color') || 'Black and white').toLowerCase()}`, warn: null, next: null, print: true };
  }
  /* A picture or a video on the person's own account: who makes it and what it costs, under what was asked for. */
  const making = a.kind === 'custom_tool' ? parseMakeTarget(a.target) : null;
  if (making) {
    const { prompt: asked, rows } = readMakeDetail(a.detail);
    return { ...base, icon: 'image', head: `${bot} wants to make a ${makeWord(making.kind)}`, title: '', words: asked || a.intention, rows, next: making.kind === 'video' ? null : base.next };
  }
  if (a.target === 'shown_job') return { ...base, icon: d?.args?.mail === false ? 'folder' : 'mail', head: `The job you showed ${bot}`, words: a.detail, warn: null, next: null };
  if (a.kind === 'payment') {
    const at = parseCheckoutTarget(a.target);
    const detail = isCheckoutTarget(a.target) ? parseCheckoutDetail(a.detail) : null;
    const pays = paymentOnCard(a);
    if (at && detail) {
      const stated = detail.statedAmount !== 'not stated' ? detail.statedAmount : null;
      return {
        ...base,
        icon: 'card',
        head: `${bot} wants to pay`,
        amount: stated ?? detail.pageAmount,
        rows: [
          ['To', detail.merchant],
          ['From', detail.method],
          ...(detail.pageAmount && stated && detail.pageAmount !== stated ? ([['On the page', detail.pageAmount]] as Array<[string, string]>) : []),
          ['Why', a.intention],
        ],
        warn: 'Moves money',
        checkout: { detail, kind: at.kind },
        next: null,
      };
    }
    const facts = factsIn(a.detail ?? '');
    const plan = PLAN.exec(a.detail ?? '');
    if (plan) {
      const [, to, host, net] = plan;
      const fact = (name: string): string | undefined => facts.rows.find(([k]) => k === name)?.[1];
      const rule = fact('Rules')?.replace(host ?? to!, host ? 'It' : 'This address').replace(/, so it needs a yes\.$|\.$/, '');
      return {
        ...base,
        icon: 'receipt',
        head: `${bot} wants to pay`,
        amount: pays ? money(pays.amountUsd) : null,
        rows: [['To', host ? `${host} · ${to}` : to!], ['From', `${bot}’s wallet, on ${net}`], ...(fact('For') ? ([['For', fact('For')!]] as Array<[string, string]>) : []), ['Why', fact('Why') ?? a.intention]],
        why: rule ? [rule, ...why] : why,
        warn: 'Moves money',
        next: null,
      };
    }
    return { ...base, icon: 'receipt', head: `${bot} wants to pay`, amount: pays ? money(pays.amountUsd) : null, rows: [...facts.rows, ['Why', a.intention]], words: facts.rest || null, warn: 'Moves money', next: null };
  }

  if (a.kind === 'mcp' || a.kind === 'custom_tool') {
    const id = splitToolId(a.target);
    const tool = id?.tool ?? a.target;
    const server = id?.server ?? d?.server ?? undefined;
    const args = parseJsonObject(a.detail) ?? d?.args ?? {};
    const fields = plainFields(tool, args, server ?? undefined);
    const raw = a.detail || null;
    if (isMessageCall(tool, fields)) {
      const get = (label: string): string | undefined => fields.find((f) => f.label === label)?.value;
      const s = sends(`${server ?? ''} ${tool}`, get('To'));
      const subject = get('Subject');
      return {
        ...base,
        ...s,
        title: subject ?? a.intention,
        words: get('Message') ?? null,
        why: subject ? [a.intention, ...why] : why,
        rows: fields.filter((f) => !['To', 'Subject', 'Message'].includes(f.label)).map((f) => [f.label, plain(f.value)]),
        edit: d?.edit ?? null,
        raw,
      };
    }
    const amountKey = Object.entries(args).find(([k, v]) => moneyValue(k, v, args, server ?? undefined) !== null);
    const amount = amountKey ? moneyValue(amountKey[0], amountKey[1], args, server ?? undefined) : null;
    const words = fields.find((f) => f.long)?.value ?? null;
    const said = humanTool(server ?? '', tool, 'ask');
    const named = fields.find((f) => !f.long && /^(title|name)$/i.test(f.label)) ?? null;
    return {
      ...base,
      icon: amount ? 'receipt' : 'share',
      head: server ? `${bot} · ${said}` : `${bot} wants to ${lower(said)}`,
      /* "Run notion-create-pages on notion-hosted" is only the tool's name: what it is about says more. */
      title: /^Run \S+ on \S+$/.test(a.intention) ? (named?.value ?? said) : a.intention,
      amount: amount ? amount.replace(/ USD$/, '') : null,
      rows: fields.filter((f) => !f.long && f.value !== amount && f !== named).map((f) => [f.label, plain(f.value)]),
      words,
      document: words !== null && MARKED.test(words),
      raw,
    };
  }

  switch (a.kind) {
    case 'shell':
      /* Said twice, once as a title, a command was half the card. Its title is what it is for, when the agent said. */
      return { ...base, icon: 'term', head: `${bot} wants to run a command`, title: sameWords(a.intention, a.detail) ? '' : a.intention, words: a.detail.replace(/^\$\s*/, ''), code: 'command' };
    case 'write':
      return { ...base, icon: 'code', head: `${bot} wants to change ${a.target.length < 60 ? a.target : 'a file'}`, words: a.detail || null, code: 'change' };
    case 'artifact':
      return { ...base, icon: 'doc', head: `${bot} made ${(outputLabel(a.target) ?? 'Make a file').replace(/^Make /, '')}`, words: a.detail || null, document: true };
    case 'trigger': {
      const [facts, told] = a.detail.split(/\nWhat the (?:bot|agent) will be told:\n/);
      const f = factsIn(facts ?? '');
      return { ...base, icon: 'bolt', head: `${bot} wants to set up something that runs on its own`, rows: f.rows.filter(([k, v]) => !(k === 'Name' && a.intention.endsWith(v))), words: told?.trim() || null, why: [...why, ...(f.rest ? [f.rest] : [])], yes: a.target.startsWith('trigger:new:') ? 'Approve, Leave It Off' : 'Approve', next: null };
    }
    case 'login':
      return { ...base, icon: 'key', head: `${bot} wants to log in for you`, words: a.detail || null, next: { ask: 'Ask me', dont: 'Always, for this login', note: `${bot} logs in with it without asking while you are here. Settings › Passwords takes it back` } };
    case 'files': {
      const [path, ...notes] = a.detail.split('\n').filter((l) => l.trim());
      const kind = parseLocalFileTarget(a.target)?.kind;
      if (kind === 'save') {
        const [says, ...text] = notes;
        return { ...base, icon: 'folder', head: `${bot} wants to save a file`, rows: path ? [['Where', path]] : [], words: text.join('\n') || null, why: [...why, ...(says ? [says] : [])], next: base.next ? { ask: 'Ask me', dont: 'Always, for this file', note: `${bot} saves this one file without asking, schedules too. Each earlier version is kept. Settings › Permissions takes it back` } : null };
      }
      return { ...base, icon: 'folder', head: kind === 'folder' ? `${bot} wants to look in a folder` : `${bot} wants to read a file`, rows: path ? [['Where', path]] : [], why: [...why, ...notes], next: base.next ? { ask: 'Ask me', dont: 'Always, for this folder', note: `${bot} reads this folder without asking. Settings › Permissions takes it back` } : null };
    }
    case 'url':
      return { ...base, icon: 'globe', head: `${bot} wants to open a web page`, rows: [['Page', a.target]] };
    case 'computer':
      return { ...base, icon: 'desk', head: `${bot} wants to use your computer`, words: a.detail || null, next: base.next ? { ask: 'Ask me', dont: 'Don’t ask for ten minutes', note: 'For this app only' } : null };
    case 'memory':
      return { ...base, icon: 'book', head: `${bot} wants to change what it remembers`, words: a.detail || null };
    case 'setup':
      /* What it can do is on the card itself, never cut short (AstacAsk.tsx). */
      if (readsDeclinedOf(a) !== null) {
        const n = /\bthe (\d+) requests\b/.exec(a.intention)?.[1];
        return { ...base, icon: 'eye', head: `${bot} wants to read what you said no to`, words: a.detail.replace(/\.$/, ''), warn: null, next: null, yes: `Let It Read ${n ? `${readsDeclinedOf(a)}’s ${n}` : 'This One'}` };
      }
      if (isAstacInstall(a) && /^Install \w+, a team of \d+, built by /.test(a.detail)) return { ...base, icon: 'code', head: `${bot} wants to install a team`, yes: 'Install', next: null };
      /* The question itself is the title; who wrote it and how much is different go under it. */
      if (isAstacInstall(a) && CHANGE.test(a.detail)) return { ...base, icon: 'code', head: `${bot} wants to change an agent`, title: CHANGE.exec(a.detail)![1]!, next: null };
      if (isAstacInstall(a)) return { ...base, icon: 'code', head: `${bot} wants to install an agent`, next: null };
      return { ...base, icon: 'gear', head: `${bot} wants to change how it’s set up`, words: a.detail || null };
    case 'read':
      return { ...base, icon: 'eye', head: `${bot} wants to read something`, words: a.detail || null };
    default:
      return { ...base, words: a.detail || null };
  }
}

/** "GitHub", for a tag beside the head. */
export const appOf = (a: Approval): string | null => {
  const id = a.kind === 'mcp' ? splitToolId(a.target) : null;
  return id ? appName(id.server) : null;
};
