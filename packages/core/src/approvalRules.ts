/**
 * Approval rules: "Post to Slack — Allow", "Refund on Stripe — Ask",
 * "Change files outside reports/ — Don't allow".
 *
 * An agent's three approval settings (Ask every time, Ask before changes, Never
 * ask) are presets: one answer for every call. Rules are the exceptions a
 * person writes on top, kept on the agent as an ordered list. The first rule
 * that matches a call decides it; when none does, the preset does.
 *
 * WHAT A RULE CAN NEVER DO. `applyApprovalPolicy` (prompt.ts) reads the rules
 * in two places, and the split is the whole safety argument:
 *
 *   - Ask and Don't allow are read FIRST, above everything. Being stricter is
 *     always safe, so a rule may make any call ask or refuse it, even one the
 *     preset, an earned permission or an "allow for this session" would have
 *     let through.
 *   - Allow is read where "Never ask" is read, BELOW every hard stop: money,
 *     publishing, the computer, setup, memory and triggers keep asking, and a
 *     run with nobody watching still never runs a command or clicks on a site.
 *     An allow rule is a narrower "Never ask", and buys nothing "Never ask"
 *     cannot.
 *
 * WHEN A CONDITION CANNOT BE READ. A rule's condition (a path, a channel) is
 * read from what the engine reports about the call. When the engine does not
 * report it -- no arguments, an absolute path from another engine -- the rule
 * matches if it is stricter (Ask, Don't allow) and does not if it is Allow. A
 * person who wrote "don't write outside reports/" did not mean "unless the
 * engine is vague about where".
 *
 * Everything here is pure; the daemon stores the list on the bot (migration
 * 48) and the window edits it.
 */

import type { ApprovalKind, ApprovalPolicy } from './domain.js';
import type { PermissionAsk } from './runtime.js';

export type ApprovalRuleDecision = 'allow' | 'ask' | 'deny';

export const APPROVAL_RULE_DECISIONS: readonly ApprovalRuleDecision[] = ['allow', 'ask', 'deny'];

/** The words for a decision, as the editor and the sentences say them. */
export const APPROVAL_RULE_DECISION_LABELS: Record<ApprovalRuleDecision, string> = {
  allow: 'Allow',
  ask: 'Ask',
  deny: 'Don’t allow',
};

export interface ApprovalRuleCondition {
  /**
   * A file change, inside (or, with `outside`, anywhere but) this folder.
   * Repo-relative, forward slashes: `reports` covers `reports/q3.md`, not
   * `reports-old/x`. Read only for a `write` call.
   */
  path?: { prefix: string; outside?: boolean } | null;
  /**
   * A message to this channel: the call's own top-level `channel`,
   * `channel_id`, `channelId` or `channel_name` argument, compared without a
   * leading `#` and ignoring case. Nothing is parsed out of text.
   */
  channel?: string | null;
}

export interface ApprovalRule {
  /** Stable within the bot, so the editor can reorder and remove one. */
  id: string;
  /** What kind of call. Null: any kind. */
  kind: ApprovalKind | null;
  /**
   * The MCP server the call is on: a connector's kind (`slack`, `stripe`),
   * `browser` for the built-in web tools. Null: anywhere.
   */
  server: string | null;
  /** The tool on that server; `*` and `?` match any run of characters, any one. Null: any tool. */
  tool: string | null;
  when?: ApprovalRuleCondition | null;
  /** Only a call that changes something: "read Gmail, but nothing more" is a Don't allow with this. */
  changes?: boolean;
  decision: ApprovalRuleDecision;
  /** `tools`: made by a connector's tool switch in the agent's settings, not typed in the list. `app`: by its app's Read / Read, asks to change. */
  source?: 'rule' | 'tools' | 'app';
}

/** The kinds a rule can be about, in the order the editor offers them, with their words. */
export const APPROVAL_RULE_KINDS: ReadonlyArray<{ kind: ApprovalKind; label: string; verb: string }> = [
  { kind: 'read', label: 'Reading', verb: 'Read anything' },
  { kind: 'write', label: 'Changing files', verb: 'Change files' },
  { kind: 'shell', label: 'Running commands', verb: 'Run commands' },
  { kind: 'mcp', label: 'Connector tools', verb: 'Use connector tools' },
  { kind: 'url', label: 'Opening links', verb: 'Open links' },
  { kind: 'artifact', label: 'Posting files', verb: 'Post files into the thread' },
  { kind: 'computer', label: 'Using the computer', verb: 'Use the computer' },
  { kind: 'setup', label: 'Changing setup', verb: 'Change tables, routines or skills' },
  { kind: 'trigger', label: 'Triggers', verb: 'Set up or change triggers' },
  { kind: 'memory', label: 'Your memory', verb: 'Write to your memory' },
  { kind: 'login', label: 'Signing in', verb: 'Sign in with a saved login' },
  { kind: 'files', label: 'Files on this computer', verb: 'Read files outside its folders' },
];

/** At most this many rules on one agent: a list longer than this is not one anybody reads. */
export const MAX_APPROVAL_RULES = 100;
/** At most this many tools turned off on one agent. */
export const MAX_TOOLS_OFF = 500;
const MAX_FIELD = 200;

/* ------------------------------------------------------------------ */
/* Matching                                                            */
/* ------------------------------------------------------------------ */

/** The tool's own name, without the server the engine may have put in front (`slack.post_message`). */
export function toolOfAsk(ask: Pick<PermissionAsk, 'server' | 'target'>): string {
  const t = ask.target;
  const s = ask.server;
  if (s) {
    for (const sep of ['.', '/', '__']) {
      if (t.startsWith(`${s}${sep}`)) return t.slice(s.length + sep.length);
    }
  }
  return t;
}

/** A glob over a tool name: `*` any run, `?` any one character, everything else literal, ignoring case. */
export function globMatches(pattern: string, name: string): boolean {
  const re = new RegExp(
    `^${pattern
      .split('')
      .map((c) => (c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
      .join('')}$`,
    'i',
  );
  return re.test(name);
}

/** A repo-relative path, or null when it cannot be read as one (absolute, `..`, empty). */
export function relativePath(p: string): string | null {
  const parts: string[] = [];
  const raw = p.trim().replace(/\\/g, '/');
  if (!raw || raw.startsWith('/') || /^[a-z]:\//i.test(raw) || raw.startsWith('~')) return null;
  for (const seg of raw.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') return null;
    parts.push(seg);
  }
  return parts.length ? parts.join('/') : null;
}

/** The folder a person typed, as `relativePath` would read it: `/reports/` is `reports`. */
export function normalizePrefix(prefix: string): string | null {
  return relativePath(prefix.trim().replace(/^\/+/, ''));
}

/** Inside: the path is the folder or under it, by whole segments. */
function inside(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

const CHANNEL_ARGS = ['channel', 'channel_id', 'channelId', 'channel_name'];

/** The call's channel, from a top-level string argument only, or null. */
export function channelOfAsk(ask: Pick<PermissionAsk, 'args'>): string | null {
  const a = ask.args;
  if (!a || typeof a !== 'object' || Array.isArray(a)) return null;
  for (const key of CHANNEL_ARGS) {
    const v = (a as Record<string, unknown>)[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

const bareChannel = (c: string): string => c.trim().replace(/^#/, '').toLowerCase();

/**
 * Whether a condition holds: true, false, or null when the call does not say
 * enough to tell (see "when a condition cannot be read", above).
 */
function conditionHolds(when: ApprovalRuleCondition, ask: PermissionAsk): boolean | null {
  let unknown = false;
  if (when.path) {
    if (ask.kind !== 'write') return false;
    const prefix = normalizePrefix(when.path.prefix);
    const path = relativePath(ask.target);
    if (!prefix || !path) unknown = true;
    else if (inside(path, prefix) === Boolean(when.path.outside)) return false;
  }
  if (when.channel) {
    const ch = channelOfAsk(ask);
    if (!ch) unknown = true;
    else if (bareChannel(ch) !== bareChannel(when.channel)) return false;
  }
  return unknown ? null : true;
}

/** Whether one rule matches one call. */
export function ruleMatches(rule: ApprovalRule, ask: PermissionAsk): boolean {
  if (rule.kind && rule.kind !== ask.kind) return false;
  if (rule.changes && ask.readOnly) return false;
  if (rule.server) {
    if (!ask.server || ask.server.toLowerCase() !== rule.server.toLowerCase()) return false;
  }
  if (rule.tool) {
    // A tool name means something only on a server; a built-in call's target is a path or a command.
    if (!ask.server || ask.server === 'builtin') return false;
    if (!globMatches(rule.tool, toolOfAsk(ask))) return false;
  }
  if (rule.when && (rule.when.path || rule.when.channel)) {
    const holds = conditionHolds(rule.when, ask);
    if (holds === false) return false;
    // Cannot tell: a stricter rule still matches, an allow does not.
    if (holds === null && rule.decision === 'allow') return false;
  }
  return true;
}

/** The first rule that matches, or null. Order is the person's. */
export function matchApprovalRule(rules: readonly ApprovalRule[] | null | undefined, ask: PermissionAsk): ApprovalRule | null {
  for (const r of rules ?? []) if (ruleMatches(r, ask)) return r;
  return null;
}

/** `server/tool`, the same spelling a routine's allow-list uses. */
export const toolKey = (server: string, tool: string): string => `${server}/${tool}`;

/** Whether this call is on a tool the person turned off for this agent. */
export function isToolOff(toolsOff: readonly string[] | null | undefined, ask: Pick<PermissionAsk, 'server' | 'target'>): boolean {
  if (!toolsOff?.length || !ask.server || ask.server === 'builtin') return false;
  const key = toolKey(ask.server, toolOfAsk(ask)).toLowerCase();
  return toolsOff.some((t) => t.toLowerCase() === key);
}

/* ------------------------------------------------------------------ */
/* Words                                                               */
/* ------------------------------------------------------------------ */

const tidyTool = (name: string): string => {
  const words = name
    .replace(/^browser_/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[_\-\s.]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
  if (!words.length) return name;
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/**
 * What the rule covers, as a sentence's first half: "Post message on Slack",
 * "Change files outside reports/", "Anything on Stripe". `serverLabel` names a
 * server the way the window does (a connector's label).
 */
export function ruleSubject(rule: ApprovalRule, serverLabel: (server: string) => string = (s) => s): string {
  const where = rule.server ? (rule.server === 'browser' ? 'the web browser' : serverLabel(rule.server)) : null;
  let head: string;
  if (rule.tool && rule.tool !== '*') {
    head = /[*?]/.test(rule.tool) ? `Tools matching “${rule.tool}”` : tidyTool(rule.tool);
    if (where) head += ` on ${where}`;
  } else if (where) {
    head = rule.kind && rule.kind !== 'mcp' ? `${kindVerb(rule.kind)} on ${where}` : `Anything on ${where}`;
  } else if (rule.kind) {
    head = kindVerb(rule.kind);
  } else {
    head = 'Anything';
  }
  if (rule.changes) head = where && !rule.tool ? `Changing anything on ${where}` : `${head}, when it changes something`;
  const parts: string[] = [];
  if (rule.when?.path?.prefix) {
    const p = normalizePrefix(rule.when.path.prefix) ?? rule.when.path.prefix;
    parts.push(`${rule.when.path.outside ? 'outside' : 'in'} ${p}/`);
  }
  if (rule.when?.channel) parts.push(`to #${rule.when.channel.replace(/^#/, '')}`);
  return parts.length ? `${head} ${parts.join(', ')}` : head;
}

function kindVerb(kind: ApprovalKind): string {
  return APPROVAL_RULE_KINDS.find((k) => k.kind === kind)?.verb ?? `Use ${kind}`;
}

/** The whole rule as one line: "Post message on Slack — Allow". */
export function ruleSentence(rule: ApprovalRule, serverLabel?: (server: string) => string): string {
  return `${ruleSubject(rule, serverLabel)} — ${APPROVAL_RULE_DECISION_LABELS[rule.decision]}`;
}

const ALWAYS_ASKS = new Set<ApprovalKind>(['trigger', 'computer', 'setup', 'memory', 'payment', 'login', 'files']);

/**
 * What an Allow rule cannot change, said under it in the editor, or null. The
 * gate enforces all of it (`applyApprovalPolicy`); this is only the words, so
 * nobody writes "Refund on Stripe — Allow" believing it took effect.
 */
export function allowLimit(rule: Pick<ApprovalRule, 'decision' | 'kind' | 'server'>, server?: { money?: boolean; publishes?: boolean }): string | null {
  if (rule.decision !== 'allow') return null;
  if (rule.kind && ALWAYS_ASKS.has(rule.kind)) return 'This always asks first, whatever a rule says.';
  if (server?.money) return 'Changes on a connector that moves money always ask first, whatever a rule says.';
  if (server?.publishes) return 'Posting in public always asks first, whatever a rule says.';
  if (rule.kind === 'shell') return 'Commands still never run on a schedule with nobody watching.';
  if (rule.server === 'browser') return 'Clicking and typing on a site still never happens with nobody watching.';
  if (!rule.kind && !rule.server) return 'Payments, posting in public, your computer, setup, events, your memory, signing in with a saved login and files outside the agent’s folders still ask first.';
  return null;
}

/** What the agent reads when a rule refuses a call. Says what to do instead. */
export function ruleDenyReason(rule: ApprovalRule, serverLabel?: (server: string) => string): string {
  return (
    `This agent's approval rules do not allow this (“${ruleSubject(rule, serverLabel)}”). ` +
    'Do not try to do the same thing another way. If it is needed, say so and ask the person to change the rule.'
  );
}

export const TOOL_OFF_REASON =
  'This tool is turned off for this agent in its settings. Do not try to do the same thing another way; if it is needed, ask the person to turn it on.';

export const RULE_ASK_UNATTENDED_REASON =
  "This agent's approval rules say to ask a person first, and nobody is watching this run. Ask again when a person is there.";

/** What the three presets mean, as the line under the rule list says it. */
export const PRESET_FALLBACK: Record<ApprovalPolicy, string> = {
  ask_always: 'Every call asks first, reads included.',
  ask_on_write: 'Reads run; anything that changes something asks first.',
  auto: 'Runs without asking, except what always asks.',
};

/* ------------------------------------------------------------------ */
/* Checking what arrives                                               */
/* ------------------------------------------------------------------ */

const KINDS = new Set<string>(APPROVAL_RULE_KINDS.map((k) => k.kind).concat(['custom_tool', 'other', 'payment']));

const shortText = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, MAX_FIELD) : null;
};

/**
 * A rule list from the wire or the database, cleaned: anything that is not a
 * rule is dropped, never guessed at, and an id is kept or made. Throws only
 * on a list that is not a list or is too long, so a client gets a sentence.
 */
export function sanitizeApprovalRules(input: unknown): ApprovalRule[] {
  if (input === null || input === undefined) return [];
  if (!Array.isArray(input)) throw new Error('Approval rules must be a list.');
  if (input.length > MAX_APPROVAL_RULES) throw new Error(`An agent can have at most ${MAX_APPROVAL_RULES} approval rules.`);
  const out: ApprovalRule[] = [];
  const ids = new Set<string>();
  input.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') return;
    const r = raw as Record<string, unknown>;
    const decision = r['decision'];
    if (decision !== 'allow' && decision !== 'ask' && decision !== 'deny') return;
    const kind = typeof r['kind'] === 'string' && KINDS.has(r['kind']) ? (r['kind'] as ApprovalKind) : null;
    const server = shortText(r['server']);
    const tool = shortText(r['tool']);
    let when: ApprovalRuleCondition | null = null;
    const w = r['when'];
    if (w && typeof w === 'object') {
      const wr = w as Record<string, unknown>;
      const p = wr['path'];
      const prefix = p && typeof p === 'object' ? shortText((p as Record<string, unknown>)['prefix']) : null;
      const channel = shortText(wr['channel']);
      if (prefix || channel) {
        when = {
          ...(prefix ? { path: { prefix, outside: (p as Record<string, unknown>)['outside'] === true } } : {}),
          ...(channel ? { channel } : {}),
        };
      }
    }
    // A path is about a file change: a rule with one is a write rule.
    const k = when?.path ? 'write' : kind;
    let id = shortText(r['id']) ?? `rule_${i}`;
    while (ids.has(id)) id = `${id}_`;
    ids.add(id);
    out.push({
      id,
      kind: k,
      server,
      tool,
      ...(when ? { when } : {}),
      ...(r['changes'] === true ? { changes: true } : {}),
      decision,
      ...(r['source'] === 'tools' || r['source'] === 'app' ? { source: r['source'] } : {}),
    });
  });
  return out;
}

/** A list of `server/tool` names from the wire or the database, cleaned and de-duplicated. */
export function sanitizeToolsOff(input: unknown): string[] {
  if (input === null || input === undefined) return [];
  if (!Array.isArray(input)) throw new Error('Tools turned off must be a list.');
  const out = new Set<string>();
  for (const v of input) {
    const t = shortText(v);
    if (t && /^[^/\s]+\/[^\s]+$/.test(t)) out.add(t);
  }
  if (out.size > MAX_TOOLS_OFF) throw new Error(`An agent can have at most ${MAX_TOOLS_OFF} tools turned off.`);
  return [...out];
}
