/**
 * What an agent is about to do, said the way a workspace's rules say it.
 *
 * A rule is about `mail.send` or `slack.post_message`. An agent written in
 * Astac does exactly those things. Every other agent asks for a tool, a
 * command or a file, whatever its engine calls it, so this puts what it asks
 * for in the rules' own words (runtime astac/rules.ts judges them).
 *
 * It says what a request shows and nothing more. A command is `code.run` with
 * its text: an email sent from inside one is not something a rule about email
 * can see, and the rules screen says so.
 */

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';
import { isCheckoutTarget, isOwnServer, parseCheckoutDetail, parseLocalFileTarget, paymentOnCard, type PermissionAsk } from '@harness/core';
import { astac } from '@harness/runtime';

export type AskedFor = Pick<PermissionAsk, 'kind' | 'target' | 'detail' | 'server' | 'args'>;
export interface Place {
  /** The folders it works in, its own first. A file inside one is named from there. */
  roots: readonly string[];
  home?: string;
}

type Args = Record<string, unknown>;
const obj = (v: unknown): Args => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Args) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : JSON.stringify(v));

/** "stripe-hosted" is Stripe as a rule names it. The same as for a program's apps (astacTools.ts). */
export const appName = (kind: string): string => kind.replace(/-hosted$/, '').replace(/[^a-z0-9]/gi, '_').toLowerCase();

const inside = (root: string, path: string): string | null => {
  const r = relative(root, path);
  return r && !r.startsWith('..') && !isAbsolute(r) ? r : null;
};

/** A file as a person would name it in a rule: from the folder the agent works in, or from their home folder. */
function named(path: string, at: Place): { path: string; full: string } {
  const full = resolve(at.roots[0] ?? '/', path);
  for (const root of [...at.roots, at.home ?? homedir()]) {
    const r = inside(root, full);
    if (r) return { path: r, full };
  }
  return { path: at.roots.length || isAbsolute(path) ? full : path, full };
}

function changes(ask: AskedFor, at: Place): astac.Act[] {
  const a = obj(ask.args);
  const gone = a.delete === true || a.command === 'delete' || /^\+\+\+ \/dev\/null$/m.test(ask.detail);
  /* An outside agent's change to several files names them all in one line (acp.ts). */
  return ask.target.split(', ').map((p) => {
    const f = named(p, at);
    return gone ? { do: 'files.delete', args: [f.path] } : { do: existsSync(f.full) ? 'files.write' : 'files.save', args: [f.path, ask.detail] };
  });
}

/** Up to the next cent, because a rule counts in cents and must not see less than is paid. */
export const money = (usd: number): string => (Math.ceil(Math.round(usd * 1e6) / 1e4) / 100).toFixed(2);
/** More than any limit somebody would write: what a payment that doesn't say its amount counts as. */
const UNKNOWN = '9999999999.00';

function payment(ask: AskedFor): astac.Act[] {
  const a = obj(ask.args);
  const opens: astac.Act[] = typeof a.url === 'string' ? [str(a.method).toUpperCase() === 'POST' ? { do: 'web.send', args: [a.url, str(a.body)] } : { do: 'web.read', args: [a.url] }] : [];
  if (/^No payment needed\b/.test(ask.detail)) return opens;
  const usd = paymentOnCard({ kind: 'payment', target: ask.target, detail: ask.detail })?.amountUsd;
  const amount = usd === undefined || !Number.isFinite(usd) ? UNKNOWN : money(usd);
  if (isCheckoutTarget(ask.target)) return [{ do: 'pay.send', args: [parseCheckoutDetail(ask.detail)?.merchant ?? ask.target, amount, ''] }];
  const to = / to (\S+?)(?: \(([^)]+)\))? on /.exec(ask.detail);
  const why = /^Why: (.*)$/m.exec(ask.detail)?.[1] ?? '';
  const who = [to?.[2], to?.[1]].filter((x): x is string => !!x);
  return [...opens, ...(who.length ? who : [ask.target]).map((w): astac.Act => ({ do: 'pay.send', args: [w, amount, why] }))];
}

function command(text: string): astac.Act[] {
  const push = /\bgit\b[^;&|\n]*\bpush\b/.test(text);
  return [{ do: 'code.run', args: [text] }, ...(push ? [{ do: 'code.push', args: [text] }] : [])];
}

const job = (who: unknown, what: unknown): astac.Act => ({ do: 'helper.ask', args: [str(who), str(what)] });

/** The app's own tools that do something a rule can be about. */
const OWN: Record<string, (a: Args) => astac.Act[]> = {
  send_email: (a) => [{ do: 'mail.send', args: [[a.to, a.cc, a.bcc].flat().filter(Boolean).map(str).join(', '), str(a.subject), str(a.body)] }],
  read_my_mail: () => [{ do: 'mail.inbox', args: [] }],
  read_my_email: () => [{ do: 'mail.inbox', args: [] }],
  read_my_calendar: (a) => [{ do: 'calendar.events', args: [str(a.from ?? a.day).slice(0, 10)] }],
  save_calendar_event: (a) => [{ do: 'calendar.add', args: [str(a.title), str(a.start).slice(0, 10), str(a.start).slice(11, 16)] }],
  ask_teammate: (a) => [job(a.bot, a.message)],
  handoff_to_bot: (a) => [job(a.bot, [a.task, a.context].filter(Boolean).map(str).join('\n'))],
  give_job: (a) => [job(a.name, a.job)],
  split_work: (a) => (Array.isArray(a.tasks) ? a.tasks : []).map((t) => job(obj(t).bot, [obj(t).task, obj(t).context].filter(Boolean).map(str).join('\n'))),
};

const bare = (target: string): string => target.replace(/^(harness|local)[./]/, '').split(':')[0]!;

/** Everything one request does that a rule could be about. Empty when it is nothing of the kind. */
export function actsOf(ask: AskedFor, at: Place): astac.Act[] {
  const a = obj(ask.args);
  switch (ask.kind) {
    case 'payment':
      return payment(ask);
    case 'shell':
      return command(str(a.command) || ask.target);
    case 'write':
      return changes(ask, at);
    case 'read':
      return [{ do: 'files.read', args: [named(ask.target, at).path] }];
    case 'files': {
      const t = parseLocalFileTarget(ask.target);
      if (!t) return [];
      const f = named(t.path, at);
      if (t.kind === 'save') return [{ do: existsSync(f.full) ? 'files.write' : 'files.save', args: [f.path, str(a.text) || ask.detail] }];
      return [{ do: t.kind === 'folder' ? 'files.list' : 'files.read', args: [f.path] }];
    }
    case 'url':
      return [{ do: 'web.read', args: [ask.target] }];
    default:
  }
  if (ask.server === 'browser') return typeof a.url === 'string' ? [{ do: 'web.read', args: [a.url] }] : [];
  if (!ask.server || isOwnServer(ask.server) || ask.server === 'builtin') return OWN[bare(ask.target)]?.(a) ?? [];
  if (ask.kind !== 'mcp') return [];
  const tool = ask.target.startsWith(`${ask.server}.`) ? ask.target.slice(ask.server.length + 1) : ask.target;
  const app = appName(ask.server);
  return [{ do: `${app}.${astac.actionName(app, tool)}`, args: [], with: a }];
}

const OWN_KIND: Record<string, PermissionAsk['kind']> = { shell: 'shell', write_file: 'write', edit_file: 'write' };

/**
 * The same for a call an agent made before, from the record of it. Payments
 * are kept in a list of their own, and a call that can't be told is left out:
 * this only shows a person what a rule would have done.
 */
export function actsOfCall(c: { server: string; tool: string; argsJson: string }, at: Place): astac.Act[] {
  let args: Args = {};
  try {
    args = obj(JSON.parse(c.argsJson));
  } catch {
    return [];
  }
  const base = { server: c.server, args, detail: '' };
  const own = isOwnServer(c.server);
  const path = [args.path, args.file_path, args.file].find((x): x is string => typeof x === 'string');
  if (own && OWN_KIND[c.tool] === 'shell') return actsOf({ ...base, kind: 'shell', target: str(args.command) }, at);
  if (own && OWN_KIND[c.tool] === 'write' && path) return actsOf({ ...base, kind: 'write', target: path }, at);
  if (own) return actsOf({ ...base, kind: 'custom_tool', target: c.tool }, at);
  if (c.server === 'builtin') {
    if (typeof args.command === 'string' && !path) return actsOf({ ...base, kind: 'shell', target: args.command }, at);
    if (path && /edit|write|create|delete|replace/i.test(c.tool)) return actsOf({ ...base, kind: 'write', target: path }, at);
    if (path && /read|view/i.test(c.tool)) return actsOf({ ...base, kind: 'read', target: path }, at);
    return [];
  }
  return actsOf({ ...base, kind: 'mcp', target: c.tool }, at);
}
