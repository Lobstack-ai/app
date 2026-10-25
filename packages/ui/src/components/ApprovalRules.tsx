import { useMemo, useState } from 'react';
import {
  APPROVAL_POLICY_LABELS,
  APPROVAL_RULE_DECISION_LABELS,
  APPROVAL_RULE_KINDS,
  PRESET_FALLBACK,
  allowLimit,
  isLiveGrant,
  ruleSubject,
  type ApprovalKind,
  type ApprovalPolicy,
  type ApprovalRule,
  type ApprovalRuleDecision,
  type AutonomyGrant,
} from '@harness/core';
import { Confirm } from './Menu.js';
import { CodeText } from './CodeText.js';
import { Select } from './Select.js';
import { ArrowUp, Pencil, Plus, Trash } from './Icon.js';
import { formatRelative } from '../lib/format.js';
import './approvalRules.css';

/**
 * An agent's approval rules (core/src/approvalRules.ts), as a list that reads
 * top to bottom the way the gate reads it: the rules in the person's order,
 * then what the agent earned, then the preset for everything else.
 *
 * Each rule is one sentence -- "Post message on Slack — Allow" -- because the
 * question a person brings to this list is "what happens when it tries to do
 * X", and a sentence answers it without decoding a table.
 *
 * The rules are part of the profile's draft, so they save and revert with
 * Save changes like the preset above them. An earned permission is not a
 * draft: Revoke takes it back at once, as it does in Learning.
 */

/** A place a rule can be about: a connector the agent has, or the built-in browser. */
export interface RuleServer {
  /** The MCP server name: a connector's kind, or `browser`. */
  server: string;
  label: string;
  /** The tools it is known to have: the live list when there is one, the catalogue's examples otherwise. */
  tools: string[];
  money?: boolean;
  publishes?: boolean;
}

export const BROWSER_SERVER: RuleServer = {
  server: 'browser',
  label: 'The web browser',
  tools: ['web_search', 'web_fetch', 'browser_navigate', 'browser_read', 'browser_click', 'browser_type'],
};

const DECISIONS: ApprovalRuleDecision[] = ['allow', 'ask', 'deny'];

export function newRuleId(): string {
  return `rule_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function labelFor(servers: readonly RuleServer[]): (server: string) => string {
  return (server) => servers.find((s) => s.server === server)?.label ?? server;
}

/** The list with rule `i` moved one place; the same list when it cannot move. Order is what decides. */
export function moveRule(rules: readonly ApprovalRule[], i: number, by: -1 | 1): ApprovalRule[] {
  const j = i + by;
  if (i < 0 || i >= rules.length || j < 0 || j >= rules.length) return rules as ApprovalRule[];
  const next = [...rules];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

/** A rule saved from the form: replaced where it was, or added at the end. */
export function putRule(rules: readonly ApprovalRule[], rule: ApprovalRule): ApprovalRule[] {
  return rules.some((r) => r.id === rule.id) ? rules.map((r) => (r.id === rule.id ? rule : r)) : [...rules, rule];
}

export function DecisionPill({ decision }: { decision: ApprovalRuleDecision }): JSX.Element {
  return <span className={`rule__pill rule__pill--${decision}`}>{APPROVAL_RULE_DECISION_LABELS[decision]}</span>;
}

export function ApprovalRulesEditor({
  rules,
  onChange,
  policy,
  who,
  servers,
  grants = null,
  onRevokeGrant,
  now = Date.now(),
}: {
  rules: readonly ApprovalRule[];
  onChange: (rules: ApprovalRule[]) => void;
  policy: ApprovalPolicy;
  who: string;
  servers: readonly RuleServer[];
  /** Live earned permissions, or null while they load (or on a daemon without them). */
  grants?: readonly AutonomyGrant[] | null;
  onRevokeGrant?: (grantId: string) => Promise<void> | void;
  now?: number;
}): JSX.Element {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);
  const label = labelFor(servers);
  const live = (grants ?? []).filter((g) => isLiveGrant(g, now));

  const move = (i: number, by: -1 | 1): void => {
    const next = moveRule(rules, i, by);
    if (next !== rules) onChange(next);
  };
  const remove = (id: string): void => onChange(rules.filter((r) => r.id !== id));
  const put = (rule: ApprovalRule): void => {
    onChange(putRule(rules, rule));
    setEditing(null);
  };

  return (
    <div className="rules">
      <ol className="rules__list" aria-label="Approval rules">
        {rules.map((rule, i) =>
          editing === rule.id ? (
            <li key={rule.id} className="rule rule--editing">
              <RuleForm initial={rule} servers={servers} onSave={put} onCancel={() => setEditing(null)} />
            </li>
          ) : (
            <li key={rule.id} className="rule">
              <span className="rule__n" aria-hidden="true">
                {i + 1}
              </span>
              <div className="rule__body">
                <p className="rule__sentence">
                  <span className="rule__subject">{ruleSubject(rule, label)}</span>
                  <span className="rule__verdict">
                    <span className="rule__dash" aria-hidden="true">
                      —
                    </span>
                    <DecisionPill decision={rule.decision} />
                  </span>
                </p>
                {rule.source === 'tools' && rule.server ? (
                  <span className="rule__meta">Set from {label(rule.server)}’s tools below</span>
                ) : null}
                <RuleLimit rule={rule} servers={servers} />
              </div>
              <div className="rule__tools">
                <button
                  type="button"
                  className="btn btn--sm btn--quiet rule__btn"
                  aria-label={`Move rule ${i + 1} up`}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp size={12} />
                </button>
                <button
                  type="button"
                  className="btn btn--sm btn--quiet rule__btn rule__btn--down"
                  aria-label={`Move rule ${i + 1} down`}
                  disabled={i === rules.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowUp size={12} />
                </button>
                <button type="button" className="btn btn--sm btn--quiet rule__btn" aria-label={`Edit rule ${i + 1}`} onClick={() => setEditing(rule.id)}>
                  <Pencil size={12} />
                </button>
                <button type="button" className="btn btn--sm btn--quiet rule__btn" aria-label={`Remove rule ${i + 1}`} onClick={() => remove(rule.id)}>
                  <Trash size={12} />
                </button>
              </div>
            </li>
          ),
        )}

        {live.map((g) => (
          <li key={g.id} className="rule rule--earned">
            <span className="rule__n rule__n--earned" aria-hidden="true">
              ✓
            </span>
            <div className="rule__body">
              <p className="rule__sentence">
                <span className="rule__subject">
                  <CodeText text={g.label} />
                </span>
                <span className="rule__verdict">
                  <span className="rule__dash" aria-hidden="true">
                    —
                  </span>
                  <DecisionPill decision="allow" />
                </span>
              </p>
              <span className="rule__meta">
                Earned {formatRelative(g.grantedAt)} · used {g.uses} {g.uses === 1 ? 'time' : 'times'}
                {g.attendedOnly ? ' · only while you’re here' : ''}
                {g.expiresAt ? ` · trial, ends ${formatRelative(g.expiresAt)}` : ''}
              </span>
            </div>
            <div className="rule__tools">
              {confirming === g.id ? (
                <Confirm
                  tone="plain"
                  text={`${who} will ask again before it does this.`}
                  confirmLabel="Revoke"
                  working={revoking}
                  onConfirm={() => {
                    setRevoking(true);
                    void Promise.resolve(onRevokeGrant?.(g.id)).finally(() => {
                      setRevoking(false);
                      setConfirming(null);
                    });
                  }}
                  onCancel={() => setConfirming(null)}
                />
              ) : (
                <button type="button" className="btn btn--sm btn--quiet" onClick={() => setConfirming(g.id)}>
                  Revoke
                </button>
              )}
            </div>
          </li>
        ))}

        <li className="rule rule--fallback">
          <span className="rule__n" aria-hidden="true">
            ·
          </span>
          <div className="rule__body">
            <p className="rule__sentence">
              <span className="rule__subject">Everything else</span>
              <span className="rule__verdict">
                <span className="rule__dash" aria-hidden="true">
                  —
                </span>
                <span className="rule__preset">{APPROVAL_POLICY_LABELS[policy]}</span>
              </span>
            </p>
            <span className="rule__meta">{PRESET_FALLBACK[policy]}</span>
          </div>
        </li>
      </ol>

      {editing === 'new' ? (
        <div className="rule rule--editing">
          <RuleForm servers={servers} onSave={put} onCancel={() => setEditing(null)} />
        </div>
      ) : (
        <div className="row-gap">
          <button type="button" className="btn btn--sm" onClick={() => setEditing('new')}>
            <Plus size={12} /> Add a rule
          </button>
        </div>
      )}
    </div>
  );
}

function RuleLimit({ rule, servers }: { rule: ApprovalRule; servers: readonly RuleServer[] }): JSX.Element | null {
  const s = rule.server ? servers.find((x) => x.server === rule.server) : undefined;
  const note = allowLimit(rule, s);
  return note ? <span className="rule__limit">{note}</span> : null;
}

/** One rule, being written. Everything optional but the decision; the sentence under it is what will be saved. */
export function RuleForm({
  initial,
  servers,
  onSave,
  onCancel,
}: {
  initial?: ApprovalRule;
  servers: readonly RuleServer[];
  onSave: (rule: ApprovalRule) => void;
  onCancel: () => void;
}): JSX.Element {
  const [kind, setKind] = useState<ApprovalKind | ''>(initial?.kind ?? '');
  const [server, setServer] = useState(initial?.server ?? '');
  const [tool, setTool] = useState(initial?.tool ?? '');
  const [folder, setFolder] = useState(initial?.when?.path?.prefix ?? '');
  const [outside, setOutside] = useState(initial?.when?.path?.outside === true);
  const [channel, setChannel] = useState(initial?.when?.channel ?? '');
  const [decision, setDecision] = useState<ApprovalRuleDecision>(initial?.decision ?? 'ask');
  const [id] = useState(() => initial?.id ?? newRuleId());

  const where = servers.find((s) => s.server === server);
  const draft: ApprovalRule = useMemo(() => {
    const path = kind === 'write' && folder.trim() ? { prefix: folder.trim(), ...(outside ? { outside: true } : {}) } : null;
    /* Not for files or commands: the channel field is hidden there, and a channel no write has can never hold. */
    const ch = server && kind !== 'write' && kind !== 'shell' && channel.trim() ? channel.trim().replace(/^#/, '') : null;
    return {
      id,
      kind: kind || null,
      server: kind === 'write' || kind === 'shell' ? null : server || null,
      tool: server && kind !== 'write' && kind !== 'shell' && tool.trim() ? tool.trim() : null,
      ...(path || ch ? { when: { ...(path ? { path } : {}), ...(ch ? { channel: ch } : {}) } } : {}),
      decision,
      ...(initial?.source ? { source: initial.source } : {}),
    };
  }, [id, kind, server, tool, folder, outside, channel, decision, initial]);

  const serverless = kind === 'write' || kind === 'shell';
  const label = labelFor(servers);
  const listId = `rule-tools-${draft.id}`;

  return (
    <form
      className="ruleform"
      aria-label={initial ? 'Edit rule' : 'New rule'}
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft);
      }}
    >
      <div className="ruleform__grid">
        <label className="stack">
          <span className="label">When it wants to</span>
          <Select<string>
            value={kind}
            ariaLabel="What kind of action"
            onChange={(v) => setKind(v as ApprovalKind | '')}
            options={[{ value: '', label: 'Do anything' }, ...APPROVAL_RULE_KINDS.map((k) => ({ value: k.kind, label: k.verb }))]}
          />
        </label>
        {serverless ? null : (
          <label className="stack">
            <span className="label">On</span>
            <Select<string>
              value={server}
              ariaLabel="Which connector"
              onChange={(v) => {
                setServer(v);
                setTool('');
              }}
              options={[{ value: '', label: 'Anywhere' }, ...servers.map((s) => ({ value: s.server, label: s.label }))]}
            />
          </label>
        )}
        {server && !serverless ? (
          <label className="stack">
            <span className="label">Tool</span>
            <input
              className="field"
              list={listId}
              value={tool}
              placeholder="Every tool, or a name like post_message or list_*"
              aria-label="Tool name"
              onChange={(e) => setTool(e.target.value)}
            />
            <datalist id={listId}>
              {(where?.tools ?? []).map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </label>
        ) : null}
        {kind === 'write' ? (
          <div className="stack">
            <span className="label">Only for files</span>
            <div className="ruleform__row">
              <div className="segmented segmented--sm" role="radiogroup" aria-label="Inside or outside the folder">
                {[false, true].map((o) => (
                  <button
                    key={String(o)}
                    type="button"
                    role="radio"
                    aria-checked={outside === o}
                    className={`segmented__btn${outside === o ? ' is-on' : ''}`}
                    onClick={() => setOutside(o)}
                  >
                    {o ? 'Outside' : 'In'}
                  </button>
                ))}
              </div>
              <input
                className="field"
                value={folder}
                placeholder="reports/  (empty: any file)"
                aria-label="Folder"
                onChange={(e) => setFolder(e.target.value)}
              />
            </div>
          </div>
        ) : null}
        {server && !serverless ? (
          <label className="stack">
            <span className="label">Only to channel</span>
            <input
              className="field"
              value={channel}
              placeholder="Optional, like ops or C0123ABC"
              aria-label="Channel"
              onChange={(e) => setChannel(e.target.value)}
            />
          </label>
        ) : null}
      </div>
      {server && channel.trim() ? (
        <p className="hint">
          Read from the call’s own channel argument. Slack’s tools name a channel by its id. When a call does not say
          which channel, Allow does not apply to it, and Ask or Don’t allow does.
        </p>
      ) : null}
      {kind === 'write' && folder.trim() ? (
        <p className="hint">A folder in the agent’s repository, like reports/. A path it cannot read counts as outside.</p>
      ) : null}

      <div className="stack">
        <span className="label">Then</span>
        <div className="segmented" role="radiogroup" aria-label="Decision">
          {DECISIONS.map((d) => (
            <button
              key={d}
              type="button"
              role="radio"
              aria-checked={decision === d}
              className={`segmented__btn${decision === d ? ' is-on' : ''}${d === 'allow' && decision === d ? ' is-yes' : ''}`}
              onClick={() => setDecision(d)}
            >
              {APPROVAL_RULE_DECISION_LABELS[d]}
            </button>
          ))}
        </div>
      </div>

      <p className="ruleform__preview" aria-live="polite">
        <span className="rule__subject">{ruleSubject(draft, label)}</span>
        <span className="rule__verdict">
          <span className="rule__dash" aria-hidden="true">
            —
          </span>
          <DecisionPill decision={draft.decision} />
        </span>
      </p>
      <RuleLimit rule={draft} servers={servers} />

      <div className="row-gap">
        <button type="submit" className="btn btn--sm btn--primary">
          {initial ? 'Save rule' : 'Add rule'}
        </button>
        <button type="button" className="btn btn--sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
