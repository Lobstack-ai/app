import { useMemo, useState } from 'react';
import { botRuntime, outsideAgentId, type Bot, type RuntimeSetupAction, type RuntimeSetupOutcome } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { accountRows, agentRows, settleDefault, SIGN_IN_WORDS, STATUS_WORDS, withCopilotMerged, type RuntimeRow } from '../lib/runtimes.js';
import { RUNTIME_MARKS } from '../lib/runtimeMarks.js';
import { lockReason, type Engine } from '../lib/provider.js';
import { openUrl } from '../lib/openUrl.js';
import { copyText } from '../lib/clipboard.js';
import { ArrowOut, Check, ChevronDown, ChevronRight, KeyIcon } from './Icon.js';
import { LobstackMark } from './LobstackMark.js';
import { ProviderPanel } from './ProviderPanel.js';
import { Select } from './Select.js';
import './runtime.css';

/*
 * Settings › Runtime: what runs your agents and who bills
 * it (docs/design/run-any-agent.md). Lobstack first and set apart, then
 * "Other runtimes" folded, opening to a plain list. A row is a mark, a name,
 * who bills it, and what Lobstack still guarantees on it -- it asks before
 * acting, and every run leaves a receipt -- because that is the comparison
 * only Lobstack can make (app sweep, 2026-12-13). One sentence above the
 * list says which runtime is the default and how to change it; there is no
 * "Recommended" badge to contradict it. Opening a row shows its own setup,
 * reusing the flows that already exist (ProviderPanel for an account; for
 * another agent program, install and sign-in behind a yes).
 */

/**
 * What Lobstack guarantees on every runtime. The same on all of them, so it is
 * said once over the list rather than repeated on every row: agent programs ask on the same
 * approval cards (the settings gate in acp.ts is untouched), and every run,
 * on any runtime, is in Spend with its steps and approvals.
 */
export const RUNTIME_GUARANTEES: readonly string[] = ['Asks before acting', 'Receipts'];

function Guarantees(): JSX.Element {
  return (
    <span className="rt-row__promise" aria-label={RUNTIME_GUARANTEES.map((g) => `${g}: yes`).join(', ')}>
      {RUNTIME_GUARANTEES.map((g, i) => (
        <span key={g} className="rt-row__promise-item" aria-hidden="true">
          {i > 0 ? ' · ' : ''}
          {g} <Check size={10} />
        </span>
      ))}
    </span>
  );
}

/**
 * The one sentence over the list: which runtime the agents run on, and how to
 * change it. A runtime picked but not on this computer yet is said as that,
 * with its setup, never as the one they run on.
 */
export function defaultLine(name: string | null, picked?: RuntimeRow | null): string {
  if (!name && picked) {
    const missing = picked.status === 'not_set_up' ? 'isn’t set up yet' : 'isn’t installed on this computer yet';
    const fix = picked.status === 'not_set_up' ? 'Set it up below' : 'Install it below';
    return `${picked.name} is picked to run your agents, but it ${missing}. ${fix}, or open another one and press Use as default.`;
  }
  if (!name) return 'Pick what runs your agents: open one below and press Use as default.';
  return `Your agents run on ${name}. To change that, open another one below and press Use as default. One agent can run on something else from its own About tab.`;
}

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

/** A runtime's row. The highlight is the default's, wherever it is in the list, never a fixed card's. */
function RowButton({ row, open, onToggle, plans = false }: { row: RuntimeRow; open: boolean; onToggle: () => void; plans?: boolean }): JSX.Element {
  return (
    <button
      type="button"
      className={`rt-row${row.isDefault ? ' rt-row--featured' : ''}${open ? ' is-open' : ''}`}
      aria-expanded={open}
      onClick={onToggle}
    >
      <RuntimeMark mark={row.mark} size={plans ? 36 : 28} />
      <span className="rt-row__text">
        <span className="rt-row__name">
          {row.name}
          {row.preview ? <span className="rt-row__preview">Preview</span> : null}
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

/**
 * An agent program's setup, from its row: install it, sign in, look again.
 *
 * Root cause of "it doesn't let me set up any of the other runtimes" (Brandon,
 * 0.11.30 on Windows): this panel used to say what would happen "the first
 * time an agent uses it" and offer nothing to press, so the only way to
 * install or sign in was to give an agent the runtime and send it a message.
 * Now each step is here (`runtimes.setup`). Installing asks first, with the
 * same words as the card in a conversation; the gold button is the yes.
 */
export function AgentSetup({ row }: { row: RuntimeRow }): JSX.Element {
  const actions = useActions();
  const [busy, setBusy] = useState<RuntimeSetupAction | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [said, setSaid] = useState<RuntimeSetupOutcome | null>(null);

  const run = async (action: RuntimeSetupAction): Promise<void> => {
    setBusy(action);
    setSaid(null);
    const outcome = await actions.setupRuntime(row.id, action);
    setBusy(null);
    setConfirming(false);
    setSaid(outcome);
  };

  const words = row.setup ?? SIGN_IN_WORDS;
  const installable = row.status === 'not_installed' && Boolean(row.installSizeMb);
  const getItYourself = row.status === 'not_installed' && !row.installSizeMb;
  const here = row.status !== 'not_installed';

  return (
    <div className="rt-setup">
      {row.status === 'error' && row.reason && !said ? (
        <p className="rt-detail__line rt-detail__line--err" role="status">
          Last time it couldn’t start: {row.reason}
        </p>
      ) : null}
      {installable && !confirming ? (
        <p className="rt-detail__line">Not on this computer yet. Lobstack can install it for you (about {row.installSizeMb} MB).</p>
      ) : null}
      {getItYourself ? (
        <p className="rt-detail__line">Not on this computer yet. Install it from its own site, then press Check again.</p>
      ) : null}
      {row.status === 'needs_sign_in' && !said ? <p className="rt-detail__line">{words.needs}</p> : null}
      {confirming ? (
        <div className="rt-confirm" role="group" aria-label={`Install ${row.name}`}>
          <p className="rt-detail__line">
            Install {row.name} (about {row.installSizeMb} MB)? Lobstack downloads it from {words.from} into its own folder and runs it
            from there. {words.account}
          </p>
          <div className="rt-actions">
            <button type="button" className="btn btn--yes btn--sm" disabled={busy !== null} onClick={() => void run('install')}>
              {busy === 'install' ? 'Installing…' : 'Install'}
            </button>
            <button type="button" className="btn btn--quiet btn--sm" disabled={busy !== null} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="rt-actions">
          {installable ? (
            <button type="button" className="btn btn--sm" disabled={busy !== null} onClick={() => setConfirming(true)}>
              Install…
            </button>
          ) : null}
          {getItYourself && row.installUrl ? (
            <button type="button" className="btn btn--sm" onClick={() => void openUrl(row.installUrl!).catch(() => undefined)}>
              Get {row.name}
              <ArrowOut size={11} />
            </button>
          ) : null}
          {here ? (
            <button type="button" className="btn btn--sm" disabled={busy !== null} onClick={() => void run('sign_in')}>
              {busy === 'sign_in' ? 'Waiting for you…' : words.button}
            </button>
          ) : null}
          {getItYourself || here ? (
            <button type="button" className="btn btn--quiet btn--sm" disabled={busy !== null} onClick={() => void run('check')}>
              {busy === 'check' ? 'Checking…' : 'Check again'}
            </button>
          ) : null}
        </div>
      )}
      {busy === 'sign_in' ? (
        <p className="rt-detail__line" role="status">
          {row.setup
            ? `Starting ${row.name}’s setup. A terminal opens where you choose the model account it runs on.`
            : `Starting ${row.name}’s login. Your browser opens, or a terminal with the login; finish logging in there.`}
        </p>
      ) : null}
      {said ? <SetupSaid said={said} name={row.name} /> : null}
    </div>
  );
}

/**
 * How the last press went, always in words: a sign-in running somewhere the
 * person can see (the terminal panel, a window of its own), or what went
 * wrong with "Copy details" to send or to follow. Never nothing.
 */
export function SetupSaid({ said, name }: { said: RuntimeSetupOutcome; name: string }): JSX.Element {
  const [copied, setCopied] = useState(false);
  const failed = !said.ok && said.state === 'error';
  const details = said.detail ?? `${name}: ${said.message}`;
  return (
    <div className="rt-said">
      <p className={`rt-detail__line${failed ? ' rt-detail__line--err' : ''}`} role="status">
        {said.message}
      </p>
      {failed || said.detail ? (
        <button
          type="button"
          className="btn btn--quiet btn--sm"
          onClick={() => void copyText(details).then((ok) => setCopied(ok))}
        >
          {copied ? 'Copied' : 'Copy details'}
        </button>
      ) : null}
    </div>
  );
}

/** Which agents run on a program, and a way to give it another. */
function UseForAgent({ row }: { row: RuntimeRow }): JSX.Element {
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
  );
}

/** Another agent program, opened: set it up, then give it to an agent. */
export function AgentDetail({ row }: { row: RuntimeRow }): JSX.Element {
  return (
    <div className="rt-detail">
      <AgentSetup row={row} />
      <p className="rt-detail__line rt-detail__line--quiet">{(row.setup ?? SIGN_IN_WORDS).about}</p>
      <UseForAgent row={row} />
    </div>
  );
}

export function RuntimeList({ plans = false }: { /** In LobstackOS Settings: the default on top, then every plan in one list. */ plans?: boolean } = {}): JSX.Element {
  const state = useAppState();
  const engine = state.engine;
  const accountList = useMemo(
    () => accountRows({ engine, auth: state.auth, provider: state.provider }),
    [engine, state.auth, state.provider],
  );
  /* GitHub Copilot is one row: the account, with its own program behind it for agents (lib/runtimes.ts). */
  const merged = useMemo(() => {
    const m = withCopilotMerged(accountList, agentRows(state.models));
    return { ...m, accounts: settleDefault(m.accounts) };
  }, [accountList, state.models]);
  const agents = merged.agents;
  const [lobstack, ...otherAccounts] = merged.accounts;
  const defaultRow = merged.accounts.find((r) => r.isDefault) ?? null;
  /* Picked, but not on this computer yet: its row opens on its setup. */
  const picked = merged.accounts.find((r) => r.pickedNotReady) ?? null;
  const others = [...otherAccounts, ...agents];
  /* A row that needs something, or the runtime in use, should not be hidden behind a fold. */
  /* Opened at one runtime's setup (the composer's "Who does the work", store.openRuntimeSetup): that row, open. */
  const asked = state.settings?.anchor?.startsWith('runtime-') ? state.settings.anchor.slice('runtime-'.length) : null;
  const askedRow = asked ? [...merged.accounts, ...agents].find((r) => (outsideAgentId(r.id) ?? r.id) === asked) ?? null : null;
  const [expanded, setExpanded] = useState(askedRow ? askedRow.id !== lobstack?.id : lobstack ? !lobstack.isDefault : false);
  const [open, setOpen] = useState<string | null>(
    askedRow?.id ?? (state.auth?.authenticated === false ? (engine || 'lobstack') : (picked?.id ?? null)),
  );
  const locked = lockReason(state.provider);
  const toggle = (id: string): void => setOpen((o) => (o === id ? null : id));

  const detail = (row: RuntimeRow): JSX.Element | null => {
    if (open !== row.id) return null;
    if (row.kind === 'agent') return <AgentDetail row={row} />;
    return (
      <div className="rt-detail">
        <ProviderPanel title="" dense engine={row.id as Engine} />
        {row.agent ? (
          <>
            <p className="rt-detail__sub">GitHub Copilot on this computer</p>
            <AgentSetup row={row.agent} />
            <UseForAgent row={row.agent} />
          </>
        ) : null}
      </div>
    );
  };

  const rowOf = (row: RuntimeRow): JSX.Element => (
    <li key={row.id} className="rt-item" id={`sx-runtime-${outsideAgentId(row.id) ?? row.id}`}>
      <RowButton row={row} open={open === row.id} onToggle={() => toggle(row.id)} plans={plans} />
      {detail(row)}
    </li>
  );
  const keyLink = (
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
  );

  if (plans) {
    const top = defaultRow ?? picked;
    return (
      <section className="rt rt--plans" aria-labelledby="rt-title">
        <p className="rt-sub">Plans are what you pay for. Models are what think. Each agent uses one model, from a plan or from this computer</p>
        <ul className="rt-list">
          <li className="rt-item">
            <button type="button" className="rt-row" onClick={() => top && setOpen(top.id)}>
              {top ? <RuntimeMark mark={top.mark} size={36} /> : null}
              <span className="rt-row__text">
                <span className="rt-row__name">Default model</span>
                <span className="rt-row__line">For new agents and anything that doesn’t pick its own</span>
              </span>
              <span className="rt-row__end">{top ? `${top.name}${defaultRow ? '' : ', not ready yet'}` : 'None yet'}</span>
            </button>
          </li>
        </ul>
        <div className="sx-group__head">
          <h3 className="sx-group__label" id="rt-title">
            Plans You Pay For
          </h3>
          {keyLink}
        </div>
        {locked ? <p className="hint err">{locked}</p> : null}
        <ul className="rt-list">{[...(lobstack ? [lobstack] : []), ...others].map(rowOf)}</ul>
        <p className="rt-sub rt-sub--promise">
          With every one: <Guarantees />
          {agents.some((r) => r.preview) ? <span className="rt-row__promise-note"> · Preview agents ask before edits only</span> : null}
        </p>
      </section>
    );
  }

  return (
    <section className="sx-group rt" aria-labelledby="rt-title">
      <div className="sx-group__head">
        <h3 className="sx-group__label" id="rt-title">
          What runs your agents
        </h3>
        {keyLink}
      </div>
      <p className="rt-sub">{defaultLine(defaultRow?.name ?? null, picked)}</p>
      <p className="rt-sub rt-sub--promise">
        On every runtime: <Guarantees />
        {agents.some((r) => r.preview) ? <span className="rt-row__promise-note"> · Preview agents ask before edits only</span> : null}
      </p>
      {locked ? <p className="hint err">{locked}</p> : null}
      {lobstack ? (
        <div className="rt-item">
          <RowButton row={lobstack} open={open === lobstack.id} onToggle={() => toggle(lobstack.id)} />
          {detail(lobstack)}
        </div>
      ) : null}
      <button type="button" className="rt-more" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
        {expanded ? 'Collapse' : 'Other runtimes'}
        <ChevronDown size={12} className={expanded ? 'rt-more__up' : undefined} />
      </button>
      {expanded ? (
        <ul className="rt-list" aria-label="Other runtimes">
          {others.map(rowOf)}
        </ul>
      ) : null}
    </section>
  );
}
