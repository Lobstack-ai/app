import { NO_ACCESS, type AgentAccess, type BotTemplate } from '@harness/core';

/**
 * What an agent would be, worked out from what somebody typed. Each line is
 * something its access really says, so turning a line off takes that away.
 */
export type Group = 'read' | 'own' | 'ask' | 'never';
export interface Item {
  g: Group;
  t: string;
  k: string;
  /** Always asks, or never happens. Nobody can turn it off. */
  lock?: boolean;
  on: boolean;
}
export interface Draft {
  name: string;
  avatar: string;
  items: Item[];
  /** It pays, so it needs a limit. */
  money: boolean;
  /** It asked to trade, which needs an account in Markets first. */
  trade: boolean;
}

export const EXAMPLES = ['Pay invoices under $200 that arrive in Mail', 'Reply to customer emails about orders', 'Trade Monad in Markets', 'Find three caterers for 24 people and compare prices', 'Keep my Fridays free of meetings', 'Review pull requests on lobstack/app'] as const;

const KIND: Record<string, string> = { gmail: 'mail', 'google-calendar': 'calendar', calcom: 'calendar', calendly: 'calendar', github: 'code', gitlab: 'code', stripe: 'files', quickbooks: 'files' };

/** `apps`: names of connected apps, whose own words ("Stripe") shouldn't read as a place on this computer. */
export function draftFrom(words: string, apps: readonly string[] = [], template?: BotTemplate): Draft {
  let t = words.toLowerCase();
  for (const a of apps) t = t.replaceAll(a.toLowerCase(), 'an app');
  const kinds = new Set((template ? [...template.connectorKinds, ...template.moreConnectorKinds] : []).map((k) => KIND[k.replace(/-hosted$/, '')]));
  // A written-up job says which apps it needs, so its blurb isn't read for more.
  const has = (re: RegExp): boolean => !template && re.test(t);
  const trade = has(/\b(trade|trades|trading|crypto|stocks?|portfolio)\b/);
  const mail = !trade && (kinds.has('mail') || has(/mail|email|inbox|repl(y|ies)|customer|message/));
  const cal = !trade && (kinds.has('calendar') || has(/calendar|meeting|schedule|friday|\bbook\b|invite/));
  const money = !trade && has(/\bpay(s|ing|ment)?\b|invoice|\bbills?\b|expense|refund|\$\d/);
  const web = trade || template?.group === 'research' || has(/find|research|compare|search|caterer|venue|price|quote/);
  const code = !trade && (kinds.has('code') || template?.group === 'code' || has(/\bcode\b|pull request|\bpr\b|\brepo|github|\bbugs?\b|\btests?\b/));
  const files = money || web || template !== undefined || has(/files?\b|\bdocs?\b|document|report|sheet|save|folder/);

  let name = 'Helper';
  let look = 'star';
  const items: Item[] = [];
  const add = (g: Group, text: string, k: string, lock = false): void => {
    if (!items.some((i) => i.k === k)) items.push({ g, t: text, k, on: true, ...(lock ? { lock } : {}) });
  };
  if (mail) {
    add('read', 'Your Mail', 'mail');
    add('own', 'Draft replies', 'draft');
    add('ask', 'Sending email as you', 'send', true);
    [name, look] = ['Courier', 'sphere'];
  }
  if (cal) {
    add('read', 'Your Calendar', 'cal');
    add('own', 'Hold times on your calendar', 'hold');
    add('ask', 'Sending invites or declining for you', 'inv', true);
    if (name === 'Helper') [name, look] = ['Planner', 'star'];
  }
  if (web) {
    add('read', trade ? 'Prices and news on public websites' : 'Public websites', 'web');
    add('own', 'Save what it finds to Files', 'save');
    if (name === 'Helper') [name, look] = trade ? ['Trader', 'cone'] : ['Scout', 'bolt'];
  }
  if (files) add('read', 'Files you share with it', 'files');
  if (money) {
    add('own', 'Match invoices to receipts', 'match');
    add('ask', 'Paying someone', 'pay', true);
    [name, look] = ['Biller', 'leaf'];
  }
  if (code) {
    add('read', 'Repos you pick', 'repo');
    add('own', 'Write code on a branch, and run tests', 'branch');
    add('ask', 'Pushing or merging', 'push', true);
    [name, look] = ['Reviewer', 'cube'];
  }
  if (items.length === 0) {
    add('read', 'Files you share with it', 'files');
    add('own', 'Write notes and drafts', 'notes');
  }
  /* No agent loses the file tools (Brandon, 2026-12-30): one that may read files may save them too, and asks every time. */
  if (items.some((i) => i.k === 'files')) add('ask', 'Saving or changing a file', 'savefile', true);
  if (trade) add('never', 'Place a trade before you connect an account', 'trade', true);
  add('never', 'Delete anything without asking', 'del', true);
  add('never', 'Go outside what you gave it', 'outside', true);
  if (!money && !trade) add('never', 'Touch money', 'nomoney', true);
  return { name, avatar: `stock:${look}`, items, money, trade };
}

/** The access those lines come to. A line that is off gives nothing. */
export function accessFrom(items: readonly Item[]): AgentAccess {
  const on = (k: string): boolean => items.some((i) => i.k === k && i.on);
  const saves = on('save') || on('match') || on('notes');
  const mail = on('mail') ? (on('draft') ? 'save' : 'read') : 'none';
  const calendar = on('cal') ? (on('hold') ? 'save' : 'read') : 'none';
  return {
    ...NO_ACCESS,
    mail,
    calendar,
    files: saves || on('files') ? 'save' : 'none',
    web: on('web') ? 'read' : 'none',
    money: on('pay') ? 'ask' : 'none',
    // It asks every time, so it is there only for a job that sends.
    send: (on('send') && mail !== 'none') || (on('inv') && calendar !== 'none') ? 'ask' : 'none',
    code: on('repo') ? (on('branch') ? 'ask' : 'read') : 'none',
  };
}

const lower = (s: string): string => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
/** The job without its throat-clearing: "Make an agent that pays invoices." is "pays invoices". */
export const jobOf = (words: string): string => lower(words.trim().replace(/\s+/g, ' ').replace(/^(please )?(make|create|build)( me)? (an? )?(new )?agent (that|to|which)\s*/i, '').replace(/\.$/, ''));

/** What it is told about itself. A written-up job brings its own words. */
export function briefFrom(words: string, items: readonly Item[]): string {
  const list = (g: Group): string => items.filter((i) => i.g === g && i.on).map((i) => lower(i.t)).join(', ');
  const own = list('own');
  const ask = list('ask');
  return [`Your job: ${words.trim().replace(/\.?$/, '.')}`, own ? `On your own you may: ${own}.` : '', ask ? `Always ask first before: ${ask}.` : '', `Never: ${list('never')}.`, 'Say plainly what you did, what you could not do, and what you need.'].filter(Boolean).join('\n\n');
}
