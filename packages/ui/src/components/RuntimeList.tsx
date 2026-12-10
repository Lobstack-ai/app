import { useMemo, useState } from 'react';
import { botRuntime, type Bot } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { accountRows, agentRows, STATUS_WORDS, type RuntimeRow } from '../lib/runtimes.js';
import { RUNTIME_MARKS } from '../lib/runtimeMarks.js';
import { lockReason, type Engine } from '../lib/provider.js';
import { openUrl } from '../lib/openUrl.js';
import { ArrowOut, Check, ChevronDown, ChevronRight, KeyIcon } from './Icon.js';
import { LobstackMark } from './LobstackMark.js';
import { ProviderPanel } from './ProviderPanel.js';
import { Select } from './Select.js';
import './runtime.css';

/*
 * Settings › AI & Usage › Runtime: what runs your agents
 * (docs/design/run-any-agent.md). Laid out like Hermes's "Connect an
 * account" (Brandon, 2026-12-09): Lobstack first and set apart, then "Other
 * runtimes" folded, opening to a plain list. A row is a mark, a name and one
 * short line; opening it shows that runtime's own setup, reusing the flows
 * that already exist (ProviderPanel for an account; for another agent
 * program, the setup that happens in the conversation, behind its cards).
 */

export function RuntimeMark({ mark, size = 28 }: { mark: RuntimeRow['mark']; size?: number }): JSX.Element {
  const inner = Math.round(size * 0.58);
  return (
    <span className={`rt-mark rt-mark--${mark.kind}`} style={{ width: size, height: size }} aria-hidden="true">
      {mark.kind === 'lobstack' ? (
        <LobstackMark size={inner} />
      ) : mark.kind === 'key' ? (
        <KeyIcon size={inner} />
      ) : mark.kind === 'brand' ? (
        <svg viewBox="0 0 24 24" width={inner} height={inner} fill="currentColor" role="presentation">
          <path d={RUNTIME_MARKS[mark.slug].path} />
        </svg>
      ) : (
        <span className="rt-mark__text">{mark.text}</span>
      )}
    </span>
  );
}

export function StatusPill({ status }: { status: RuntimeRow['status'] }): JSX.Element | null {
  if (!status) return null;
  const tone = status === 'error' ? ' rt-pill--err' : status === 'needs_sign_in' ? ' rt-pill--warn' : '';
  return <span className={`rt-pill${tone}`}>{STATUS_WORDS[status]}</span>;
}

function RowButton({ row, open, featured, onToggle }: { row: RuntimeRow; open: boolean; featured?: boolean; onToggle: () => void }): JSX.Element {
  return (
    <button
      type="button"
      className={`rt-row${featured ? ' rt-row--featured' : ''}${open ? ' is-open' : ''}`}
      aria-expanded={open}
      onClick={onToggle}
    >
      <RuntimeMark mark={row.mark} />
      <span className="rt-row__text">
        <span className="rt-row__name">
          {row.name}
          {featured ? <span className="rt-tag">Recommended</span> : null}
        </span>
        <span className="rt-row__line">{row.line}</span>
      </span>
      <span className="rt-row__end">
        <StatusPill status={row.status} />
        {row.isDefault ? (
          <span className="rt-default">
            <Check size={12} />
            Default
          </span>
        ) : null}
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </span>
    </button>
  );
}

/** Another agent program, opened: what happens next, in plain words, and which agents run on it. */
function AgentDetail({ row }: { row: RuntimeRow }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const bots = state.bots.filter((b) => !b.archived);
  const using = bots.filter((b) => botRuntime(b) === row.id);
  const others = bots.filter((b) => botRuntime(b) !== row.id);
  const [pick, setPick] = useState('');

  const use = (bot: Bot): void => {
    void actions.updateBot(bot.id, { runtime: row.id });
    setPick('');
  };

  return (
    <div className="rt-detail">
      {row.status === 'error' && row.reason ? (
        <p className="rt-detail__line rt-detail__line--err" role="status">
          Last time it couldn’t start: {row.reason}
        </p>
      ) : null}
      {row.status === 'not_installed' && row.installSizeMb ? (
        <p className="rt-detail__line">
          Not on this computer yet. Lobstack installs it (about {row.installSizeMb} MB) the first time an agent uses it, after
          you say yes.
        </p>
      ) : null}
      {row.status === 'not_installed' && !row.installSizeMb ? (
        <p className="rt-detail__line">
          Not on this computer yet. Install it from its own site, then come back.{' '}
          {row.installUrl ? (
            <button type="button" className="btn btn--quiet btn--inline" onClick={() => void openUrl(row.installUrl!).catch(() => undefined)}>
              Get {row.name}
              <ArrowOut size={11} />
            </button>
          ) : null}
        </p>
      ) : null}
      {row.status === 'needs_sign_in' ? (
        <p className="rt-detail__line">
          It asks you to sign in the next time an agent uses it, right in the conversation.
        </p>
      ) : null}
      <p className="rt-detail__line rt-detail__line--quiet">
        It signs in with your own account; Lobstack never sees your password. It asks before it changes anything, like
        every agent, and you can undo what it changed.
      </p>
      <div className="rt-detail__use">
        <span className="rt-detail__label">
          {using.length > 0 ? `Runs ${using.map((b) => b.name).join(', ')}` : 'No agent runs on it yet'}
        </span>
        {others.length > 0 ? (
          <Select<string>
            value={pick}
            onChange={(id) => {
              const bot = others.find((b) => b.id === id);
              if (bot) use(bot);
            }}
            options={[
              { value: '', label: 'Use for an agent…', disabled: true },
              ...others.map((b) => ({ value: b.id, label: b.name })),
            ]}
            ariaLabel={`Use ${row.name} for an agent`}
          />
        ) : null}
      </div>
    </div>
  );
}

export function RuntimeList(): JSX.Element {
  const state = useAppState();
  const engine = state.engine;
  const accounts = useMemo(
    () => accountRows({ engine, auth: state.auth, provider: state.provider }),
    [engine, state.auth, state.provider],
  );
  const agents = useMemo(() => agentRows(state.models), [state.models]);
  const [lobstack, ...otherAccounts] = accounts;
  const others = [...otherAccounts, ...agents];
  /* A row that needs something, or the runtime in use, should not be hidden behind a fold. */
  const [expanded, setExpanded] = useState(lobstack ? !lobstack.isDefault : false);
  const [open, setOpen] = useState<string | null>(state.auth?.authenticated === false ? (engine || 'lobstack') : null);
  const locked = lockReason(state.provider);
  const toggle = (id: string): void => setOpen((o) => (o === id ? null : id));

  const detail = (row: RuntimeRow): JSX.Element | null => {
    if (open !== row.id) return null;
    if (row.kind === 'agent') return <AgentDetail row={row} />;
    return (
      <div className="rt-detail">
        <ProviderPanel title="" dense engine={row.id as Engine} />
      </div>
    );
  };

  return (
    <section className="sx-group rt" aria-labelledby="rt-title">
      <div className="sx-group__head">
        <h3 className="sx-group__label" id="rt-title">
          Runtime
        </h3>
        <button
          type="button"
          className="btn btn--quiet btn--inline rt-keylink"
          onClick={() => {
            setExpanded(true);
            setOpen('byok');
          }}
        >
          Have an API key instead?
        </button>
      </div>
      <p className="rt-sub">What runs your agents. Any agent can use a different one in its Brain tab.</p>
      {locked ? <p className="hint err">{locked}</p> : null}
      {lobstack ? (
        <div className="rt-item">
          <RowButton row={lobstack} open={open === lobstack.id} featured onToggle={() => toggle(lobstack.id)} />
          {detail(lobstack)}
        </div>
      ) : null}
      <button type="button" className="rt-more" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
        {expanded ? 'Collapse' : 'Other runtimes'}
        <ChevronDown size={12} className={expanded ? 'rt-more__up' : undefined} />
      </button>
      {expanded ? (
        <ul className="rt-list" aria-label="Other runtimes">
          {others.map((row) => (
            <li key={row.id} className="rt-item">
              <RowButton row={row} open={open === row.id} onToggle={() => toggle(row.id)} />
              {detail(row)}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
