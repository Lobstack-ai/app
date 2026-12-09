import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ruleSubject, type ApprovalRule, type ApprovalRuleDecision, type Bot } from '@harness/core';
import { ConnectorTile } from '../components/ConnectorIcon.js';
import { Confirm } from '../components/Menu.js';
import { ChevronDown, ChevronRight, Search } from '../components/Icon.js';
import { askFirstOnServer } from '../lib/toolSettings.js';
import './settings/permgroups.css';

/**
 * Settings › Permissions, grouped (Brandon, 2026-12-08: "too much scrolling
 * in permissions when there is tons of permissions").
 *
 * The old page was one flat list per decision -- a row per tool per agent, so
 * a big connector with Allow clicked on every tool was hundreds of rows of
 * "Get preferences on Higgsfield / Pitch Deck Builder". Now every rule sits
 * under its app (or its agent), folded, with a count and one sentence; a
 * search and a filter narrow it; and a folded group opens to the agents (or
 * apps) inside it, each with its rules and the one bulk change that is always
 * safe: ask first for everything on that app.
 *
 * Still a map, not a second editor: a rule's row opens its agent's Approvals,
 * where it is changed one at a time.
 */

export type GroupBy = 'app' | 'agent';
export type DecisionFilter = 'all' | ApprovalRuleDecision;

export interface PermRule {
  botId: string;
  botName: string;
  rule: ApprovalRule;
  /** The rule in words, without " on <app>" (the group already says it). */
  subject: string;
  /** Lower-cased words to search: tool, app and agent. */
  hay: string;
}

export interface PermSub {
  key: string;
  label: string;
  botId: string;
  /** The rules' server; null for rules not tied to an app. */
  server: string | null;
  rules: PermRule[];
  counts: Record<ApprovalRuleDecision, number>;
}

export interface PermGroup {
  key: string;
  label: string;
  server: string | null;
  botId: string | null;
  total: number;
  counts: Record<ApprovalRuleDecision, number>;
  subs: PermSub[];
}

/** Rules about no app in particular: files, commands, links. */
export const NO_APP = 'Files, commands and links';

const DECISION_WORDS: Record<ApprovalRuleDecision, string> = { allow: 'Allowed', ask: 'Asks first', deny: 'Never' };

const zero = (): Record<ApprovalRuleDecision, number> => ({ allow: 0, ask: 0, deny: 0 });
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** Every agent's rules, grouped by app or by agent, filtered. Pure, for the test. */
export function groupPermissions(
  bots: readonly Pick<Bot, 'id' | 'name' | 'approvalRules'>[],
  serverLabel: (server: string) => string,
  { by = 'app', query = '', decision = 'all' }: { by?: GroupBy; query?: string; decision?: DecisionFilter } = {},
): PermGroup[] {
  const q = query.trim().toLowerCase();
  const groups = new Map<string, PermGroup>();
  for (const bot of bots) {
    for (const rule of bot.approvalRules ?? []) {
      if (decision !== 'all' && rule.decision !== decision) continue;
      const app = rule.server ? (rule.server === 'browser' ? 'Web browser' : serverLabel(rule.server)) : NO_APP;
      const full = ruleSubject(rule, serverLabel);
      const suffix = rule.server ? ` on ${rule.server === 'browser' ? 'the web browser' : serverLabel(rule.server)}` : '';
      const subject = suffix && full.endsWith(suffix) ? full.slice(0, -suffix.length) : full;
      const hay = `${full} ${rule.tool ?? ''} ${app} ${bot.name}`.toLowerCase();
      if (q && !q.split(/\s+/).every((w) => hay.includes(w))) continue;
      const pr: PermRule = { botId: bot.id, botName: bot.name, rule, subject, hay };
      const appKey = rule.server ?? '';
      const [gKey, gLabel, sKey, sLabel] = by === 'app' ? [appKey, app, bot.id, bot.name] : [bot.id, bot.name, appKey, app];
      let g = groups.get(gKey);
      if (!g) {
        g = { key: gKey, label: gLabel, server: by === 'app' ? rule.server : null, botId: by === 'agent' ? bot.id : null, total: 0, counts: zero(), subs: [] };
        groups.set(gKey, g);
      }
      let s = g.subs.find((x) => x.key === sKey);
      if (!s) {
        s = { key: sKey, label: sLabel, botId: bot.id, server: rule.server, rules: [], counts: zero() };
        g.subs.push(s);
      }
      s.rules.push(pr);
      s.counts[rule.decision] += 1;
      g.counts[rule.decision] += 1;
      g.total += 1;
    }
  }
  // Biggest first; rules not about an app last, since they are few and read differently.
  return [...groups.values()]
    .map((g) => ({ ...g, subs: g.subs.sort((a, b) => b.rules.length - a.rules.length) }))
    .sort((a, b) => (a.key === '' ? 1 : b.key === '' ? -1 : b.total - a.total || a.label.localeCompare(b.label)));
}

/** "Allowed 40 · asks first on 12 · never 2", as the group's line. */
export function countsLine(c: Record<ApprovalRuleDecision, number>): string {
  return [c.allow ? `${c.allow} allowed` : null, c.ask ? `${c.ask} ask first` : null, c.deny ? `${c.deny} never` : null]
    .filter(Boolean)
    .join(' · ');
}

/** One agent on one app in a sentence: "Pitch Deck Builder goes ahead on 40 tools, asks first on 12 and never does 2." */
export function subSentence(who: string, c: Record<ApprovalRuleDecision, number>): string {
  const parts = [
    c.allow ? `goes ahead on ${plural(c.allow, 'tool')}` : null,
    c.ask ? `asks first on ${c.ask}` : null,
    c.deny ? `never does ${c.deny}` : null,
  ].filter((p): p is string => p !== null);
  if (parts.length === 0) return `${who} has no rules here.`;
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `${who} ${list}.`;
}

/** Rows shown before "Show all": a long group renders in steps, not all at once. */
export const ROW_STEP = 40;

export function PermissionGroups({
  bots,
  serverLabel,
  onOpen,
  onBulk,
  action,
}: {
  bots: readonly Bot[];
  serverLabel: (server: string) => string;
  /** At the end of the bar: "Add rule". */
  action?: ReactNode;
  onOpen: (botId: string) => void;
  /** Save a bulk change on one agent; resolves true when it was saved. */
  onBulk: (botId: string, approvalRules: ApprovalRule[]) => Promise<boolean>;
}): JSX.Element {
  const [by, setBy] = useState<GroupBy>('app');
  const [query, setQuery] = useState('');
  const [decision, setDecision] = useState<DecisionFilter>('all');
  const [open, setOpen] = useState<Set<string>>(new Set());
  // While searching or filtering every group with a match starts open; these are the ones folded back.
  const [shut, setShut] = useState<Set<string>>(new Set());
  // An open group's head sticks under the bar, however many lines the bar wraps to.
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const set = (): void => root.current?.style.setProperty('--pg-bar-h', `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const all = useMemo(() => groupPermissions(bots, serverLabel, { by }), [bots, serverLabel, by]);
  const groups = useMemo(() => groupPermissions(bots, serverLabel, { by, query, decision }), [bots, serverLabel, by, query, decision]);
  const totals = all.reduce((t, g) => ({ allow: t.allow + g.counts.allow, ask: t.ask + g.counts.ask, deny: t.deny + g.counts.deny }), zero());
  const total = totals.allow + totals.ask + totals.deny;
  const narrowed = query.trim() !== '' || decision !== 'all';
  const shown = groups.reduce((n, g) => n + g.total, 0);

  const flip = (s: Set<string>, key: string): Set<string> => {
    const next = new Set(s);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  };
  const toggle = (key: string): void => (narrowed ? setShut((s) => flip(s, key)) : setOpen((s) => flip(s, key)));

  const FILTERS: Array<{ value: DecisionFilter; label: string; n: number }> = [
    { value: 'all', label: 'All', n: total },
    { value: 'ask', label: 'Asks first', n: totals.ask },
    { value: 'allow', label: 'Allowed', n: totals.allow },
    { value: 'deny', label: 'Never', n: totals.deny },
  ];

  if (total === 0) {
    return <p className="sx-empty">No rules yet. Each agent’s preset decides; payments, posting and your computer always ask.</p>;
  }

  return (
    <div className="pgroups" ref={root}>
      <div className="pgroups__bar" ref={bar}>
        <label className="sx-search pgroups__search">
          <Search size={14} />
          <input
            type="search"
            placeholder="Find a tool, app or agent"
            aria-label="Find a permission"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShut(new Set());
            }}
          />
        </label>
        <div className="pgroups__seg" role="radiogroup" aria-label="Show">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              role="radio"
              aria-checked={decision === f.value}
              className={`pgroups__segbtn${decision === f.value ? ' is-on' : ''}`}
              onClick={() => {
                setDecision(f.value);
                setShut(new Set());
              }}
            >
              {f.label} <span className="pgroups__n">{f.n}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="pgroups__meta">
        <p className="pgroups__status" aria-live="polite">
          {narrowed
            ? `${plural(shown, 'rule')} of ${total} match.`
            : `${plural(total, 'rule')} in ${plural(all.length, 'group')}, folded. Open one to see each tool.`}
        </p>
        <div className="pgroups__seg" role="radiogroup" aria-label="Group by">
          {(['app', 'agent'] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={by === v}
              className={`pgroups__segbtn${by === v ? ' is-on' : ''}`}
              onClick={() => {
                setBy(v);
                setOpen(new Set());
              }}
            >
              By {v}
            </button>
          ))}
        </div>
        {action ? <div className="pgroups__action">{action}</div> : null}
      </div>

      {groups.length === 0 ? (
        <p className="sx-empty">Nothing matches. Try another word, or show all.</p>
      ) : (
        <ul className="pgroups__list" aria-label={by === 'app' ? 'Rules by app' : 'Rules by agent'}>
          {groups.map((g) => {
            const isOpen = narrowed ? !shut.has(g.key) : open.has(g.key);
            const who = g.subs.map((s) => s.label);
            const whoLine = who.length <= 2 ? who.join(' and ') : `${who.slice(0, 2).join(', ')} and ${who.length - 2} more`;
            return (
              <li key={g.key || '_'} className={`pgroup${isOpen ? ' is-open' : ''}`}>
                <button type="button" className="pgroup__head" aria-expanded={isOpen} onClick={() => toggle(g.key)}>
                  <span className="pgroup__chev" aria-hidden="true">
                    {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </span>
                  {g.server && g.server !== 'browser' ? <ConnectorTile kind={g.server} size={20} /> : null}
                  <span className="pgroup__text">
                    <span className="pgroup__title">
                      {g.label}
                      <span className="pgroup__count">{plural(g.total, 'rule')}</span>
                    </span>
                    <span className="pgroup__sub">
                      {whoLine} · {countsLine(g.counts)}
                    </span>
                  </span>
                </button>
                {isOpen ? (
                  <div className="pgroup__body">
                    {g.subs.map((s) => (
                      <SubGroup
                        key={s.key || '_'}
                        sub={s}
                        by={by}
                        bot={bots.find((b) => b.id === s.botId)}
                        appLabel={by === 'app' ? g.label : s.label}
                        onOpen={onOpen}
                        onBulk={onBulk}
                      />
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function SubGroup({
  sub,
  by,
  bot,
  appLabel,
  onOpen,
  onBulk,
}: {
  sub: PermSub;
  by: GroupBy;
  bot: Bot | undefined;
  appLabel: string;
  onOpen: (botId: string) => void;
  onBulk: (botId: string, approvalRules: ApprovalRule[]) => Promise<boolean>;
}): JSX.Element {
  const [limit, setLimit] = useState(ROW_STEP);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const agent = bot?.name ?? sub.rules[0]?.botName ?? 'This agent';
  // Worked out from the agent's whole list, not the filtered rows.
  const bulk = bot && sub.server && sub.server !== 'browser' ? askFirstOnServer(bot, sub.server) : null;
  const rows = sub.rules.slice(0, limit);
  return (
    <section className="psub" aria-label={by === 'app' ? `${agent} on ${appLabel}` : `${appLabel} for ${agent}`}>
      <div className="psub__head">
        <span className="psub__text">
          <span className="psub__title">{by === 'app' ? agent : appLabel}</span>
          <span className="psub__sub">{subSentence(agent, sub.counts)}</span>
        </span>
        <span className="psub__actions">
          {bulk && !confirming ? (
            <button type="button" className="sx-pill" onClick={() => setConfirming(true)}>
              Ask first for all
            </button>
          ) : null}
          <button type="button" className="sx-pill" onClick={() => onOpen(sub.botId)}>
            Edit one by one
          </button>
        </span>
      </div>
      {confirming && bulk && bot ? (
        <div className="psub__confirm">
          <Confirm
            tone="plain"
            text={
              <>
                Everything {agent} does on <strong>{appLabel}</strong> asks you first.{' '}
                {bulk.replaced > 0 ? `This replaces ${plural(bulk.replaced, 'switch', 'switches')} with one rule. ` : ''}
                Never rules and tools turned off stay as they are.
              </>
            }
            confirmLabel="Ask first for all"
            working={busy}
            onCancel={() => setConfirming(false)}
            onConfirm={() => {
              setBusy(true);
              void onBulk(bot.id, bulk.approvalRules).then((ok) => {
                setBusy(false);
                if (ok) setConfirming(false);
              });
            }}
          />
        </div>
      ) : null}
      <ul className="psub__list" aria-label={`${agent}: ${appLabel}`}>
        {rows.map((r) => (
          <li key={r.rule.id}>
            <button type="button" className="prow" onClick={() => onOpen(r.botId)} title={`Open ${agent}’s approvals`}>
              <span className="prow__name">{r.subject}</span>
              <span className={`prow__decision prow__decision--${r.rule.decision}`}>{DECISION_WORDS[r.rule.decision]}</span>
              <ChevronRight size={12} className="prow__chev" />
            </button>
          </li>
        ))}
      </ul>
      {sub.rules.length > limit ? (
        <button type="button" className="psub__more" onClick={() => setLimit(sub.rules.length)}>
          Show all {sub.rules.length}
        </button>
      ) : null}
    </section>
  );
}
