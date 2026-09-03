import { useEffect, useState } from 'react';
import type { ApprovalPolicy, Bot, Connector, Routine } from '@harness/core';
import { formatUsd } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById, presenceFor } from '../state/store.js';
import { cronToEnglish } from '../lib/cron.js';
import { formatRelative, parseJsonObject } from '../lib/format.js';
import { Cross, Play, Refresh } from './Icon.js';
import './drawer.css';

const POLICIES: Array<{ value: ApprovalPolicy; label: string; blurb: string }> = [
  {
    value: 'ask_always',
    label: 'Ask about everything',
    blurb: 'Every tool call waits, including reads. Slow, and sometimes right.',
  },
  {
    value: 'ask_on_write',
    label: 'Ask before it changes anything',
    blurb: 'Reads run free; writes, shell commands and spending wait for you.',
  },
  {
    value: 'auto',
    label: 'Never ask',
    blurb: 'Nothing waits. Only for a narrow bot you already trust on a schedule.',
  },
];

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <section className="drawer__section">
      <h3 className="sect-title">{title}</h3>
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Bot profile                                                         */
/* ------------------------------------------------------------------ */

function BotEditor({ bot }: { bot: Bot }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [draft, setDraft] = useState<Bot>(bot);
  const presence = presenceFor(state, bot.id);

  useEffect(() => setDraft(bot), [bot]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(bot);
  const patch = (p: Partial<Bot>): void => setDraft((d) => ({ ...d, ...p }));

  const save = (): void => {
    void actions.updateBot(bot.id, {
      name: draft.name,
      avatar: draft.avatar,
      role: draft.role,
      systemPrompt: draft.systemPrompt,
      profileMd: draft.profileMd,
      modelPolicy: draft.modelPolicy,
      connectorIds: draft.connectorIds,
      approvalPolicy: draft.approvalPolicy,
      budgetUsd: draft.budgetUsd,
    });
  };

  return (
    <>
      <Section title="Identity">
        <div className="grid-2">
          <label className="stack">
            <span className="label">Name</span>
            <input
              className="field"
              value={draft.name}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </label>
          <label className="stack">
            <span className="label">Monogram</span>
            <input
              className="field field--mono"
              maxLength={2}
              value={draft.avatar}
              onChange={(e) => patch({ avatar: e.target.value })}
            />
          </label>
        </div>
        <label className="stack">
          <span className="label">Role</span>
          <input
            className="field"
            value={draft.role}
            placeholder="handles inbound support triage"
            onChange={(e) => patch({ role: e.target.value })}
          />
        </label>
      </Section>

      <Section title="Instructions">
        <textarea
          className="field"
          rows={8}
          value={draft.systemPrompt}
          onChange={(e) => patch({ systemPrompt: e.target.value })}
        />
        <p className="hint">
          Composed with the workspace knowledge and the memory below, in that order, every turn.
        </p>
      </Section>

      <Section title="Memory">
        <textarea
          className="field field--mono"
          rows={7}
          value={draft.profileMd}
          onChange={(e) => patch({ profileMd: e.target.value })}
        />
        <p className="hint">
          What this bot has learned here, as plain Markdown. Corrections land here, and you can
          edit or delete any of it.
        </p>
      </Section>

      <Section title="Approvals">
        <div className="radios" role="radiogroup" aria-label="Approval policy">
          {POLICIES.map((p) => (
            <label key={p.value} className={`radio${draft.approvalPolicy === p.value ? ' is-on' : ''}`}>
              <input
                type="radio"
                name={`policy-${bot.id}`}
                checked={draft.approvalPolicy === p.value}
                onChange={() => patch({ approvalPolicy: p.value })}
              />
              <span className="radio__main">
                <span className="radio__label">{p.label}</span>
                <span className="radio__blurb">{p.blurb}</span>
              </span>
            </label>
          ))}
        </div>
      </Section>

      <Section title="Models">
        <div className="grid-2">
          <label className="stack">
            <span className="label">Primary</span>
            <select
              className="field"
              value={draft.modelPolicy.primary}
              onChange={(e) =>
                patch({ modelPolicy: { ...draft.modelPolicy, primary: e.target.value } })
              }
            >
              {state.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label className="stack">
            <span className="label">Light</span>
            <select
              className="field"
              value={draft.modelPolicy.light}
              onChange={(e) =>
                patch({ modelPolicy: { ...draft.modelPolicy, light: e.target.value } })
              }
            >
              {state.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="stack">
          <span className="label">Heavy (optional)</span>
          <select
            className="field"
            value={draft.modelPolicy.heavy ?? ''}
            onChange={(e) =>
              patch({
                modelPolicy: {
                  ...draft.modelPolicy,
                  heavy: e.target.value === '' ? undefined : e.target.value,
                },
              })
            }
          >
            <option value="">Same as primary</option>
            {state.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <p className="hint">
          Triage and summaries go to the light model. The gap between tiers is roughly tenfold, so
          this is the setting that decides the bill.
        </p>
      </Section>

      <Section title="Connectors">
        {state.connectors.length === 0 ? (
          <p className="hint">No connectors installed yet.</p>
        ) : (
          <div className="checks">
            {state.connectors.map((c) => (
              <label key={c.id} className="check">
                <input
                  type="checkbox"
                  checked={draft.connectorIds.includes(c.id)}
                  onChange={(e) =>
                    patch({
                      connectorIds: e.target.checked
                        ? [...draft.connectorIds, c.id]
                        : draft.connectorIds.filter((id) => id !== c.id),
                    })
                  }
                />
                <span className="check__label">{c.label}</span>
                <span className={`dot dot--${c.status}`} title={c.status} />
              </label>
            ))}
          </div>
        )}
      </Section>

      <Section title="Budget">
        <label className="stack">
          <span className="label">Monthly cap (USD)</span>
          <input
            className="field field--mono"
            type="number"
            min={0}
            step={5}
            value={draft.budgetUsd}
            onChange={(e) => patch({ budgetUsd: Number(e.target.value) })}
          />
        </label>
        <p className="hint">
          Spent {formatUsd(presence.spendMtdUsd)} this month. 0 means no cap. When the cap is hit
          the bot pauses instead of spending more.
        </p>
      </Section>

      <footer className="drawer__foot">
        <button type="button" className="btn btn--primary btn--tall" disabled={!dirty} onClick={save}>
          Save changes
        </button>
        <button
          type="button"
          className="btn btn--tall"
          disabled={!dirty}
          onClick={() => setDraft(bot)}
        >
          Revert
        </button>
      </footer>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Connector                                                           */
/* ------------------------------------------------------------------ */

function ConnectorEditor({ connector }: { connector: Connector }): JSX.Element {
  const actions = useActions();
  const config = parseJsonObject(connector.configJson) ?? {};

  return (
    <>
      <Section title="Status">
        <p className={`status-line status-line--${connector.status}`}>
          <span className={`dot dot--${connector.status}`} />
          {connector.statusMessage ?? connector.status}
        </p>
        <div className="row-gap">
          <button
            type="button"
            className="btn"
            onClick={() => void actions.testConnector(connector.id)}
          >
            <Refresh />
            Test connection
          </button>
        </div>
      </Section>

      <Section title="Configuration">
        <table className="args">
          <tbody>
            <tr>
              <th scope="row" className="mono">
                kind
              </th>
              <td className="mono">{connector.kind}</td>
            </tr>
            <tr>
              <th scope="row" className="mono">
                transport
              </th>
              <td className="mono">{connector.transport}</td>
            </tr>
            {Object.entries(config).map(([k, v]) => (
              <tr key={k}>
                <th scope="row" className="mono">
                  {k}
                </th>
                <td className="mono">{typeof v === 'string' ? v : JSON.stringify(v)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Credentials">
        <p className="mono credential">{connector.credentialRef ?? 'None needed'}</p>
        <p className="hint">
          A pointer into the OS credential store. The secret itself is never written to the
          database, so a synced database is not a breach.
        </p>
      </Section>

      <footer className="drawer__foot">
        <button
          type="button"
          className="btn btn--danger btn--tall"
          onClick={() => void actions.removeConnector(connector.id)}
        >
          Remove connector
        </button>
      </footer>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Routine                                                             */
/* ------------------------------------------------------------------ */

function RoutineEditor({ routine }: { routine: Routine }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [draft, setDraft] = useState<Routine>(routine);
  useEffect(() => setDraft(routine), [routine]);

  const bot = botById(state, routine.botId);
  const dirty = JSON.stringify(draft) !== JSON.stringify(routine);

  return (
    <>
      <Section title="Routine">
        <label className="stack">
          <span className="label">Name</span>
          <input
            className="field"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
        </label>
        <p className="hint">Runs as {bot?.name ?? 'its bot'}.</p>
      </Section>

      <Section title="Instruction">
        <textarea
          className="field"
          rows={9}
          value={draft.instructionMd}
          onChange={(e) => setDraft({ ...draft, instructionMd: e.target.value })}
        />
        {routine.sourceThreadId ? (
          <p className="hint">
            Distilled from{' '}
            <button
              type="button"
              className="linkish"
              onClick={() => void actions.openThread(routine.sourceThreadId as string)}
            >
              the thread it was learned from
            </button>
            .
          </p>
        ) : null}
      </Section>

      <Section title="Schedule">
        <label className="stack">
          <span className="label">Cron (5 fields, local time)</span>
          <input
            className="field field--mono"
            placeholder="30 6 * * 1-5"
            value={draft.scheduleCron ?? ''}
            onChange={(e) => setDraft({ ...draft, scheduleCron: e.target.value || null })}
          />
        </label>
        <p className="hint">{cronToEnglish(draft.scheduleCron)}</p>
        <label className="check check--wide">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
          />
          <span className="check__label">Enabled</span>
        </label>
        <p className="hint">
          Last run {formatRelative(routine.lastRunAt)}
          {routine.nextRunAt ? `, next ${formatRelative(routine.nextRunAt)}` : ''}.
        </p>
      </Section>

      <Section title="Allowed tools">
        {routine.toolAllowlist.length === 0 ? (
          <p className="hint">Unrestricted — this routine may use any tool its bot has.</p>
        ) : (
          <ul className="tool-list">
            {routine.toolAllowlist.map((tool) => (
              <li key={tool} className="mono">
                {tool}
              </li>
            ))}
          </ul>
        )}
        <p className="hint">Restricted to the tools the source run actually used.</p>
      </Section>

      <footer className="drawer__foot">
        <button
          type="button"
          className="btn btn--primary btn--tall"
          disabled={!dirty}
          onClick={() =>
            void actions.updateRoutine(routine.id, {
              name: draft.name,
              instructionMd: draft.instructionMd,
              scheduleCron: draft.scheduleCron,
              enabled: draft.enabled,
            })
          }
        >
          Save changes
        </button>
        <button type="button" className="btn btn--tall" onClick={() => void actions.runRoutine(routine.id)}>
          <Play />
          Run now
        </button>
        <span className="drawer__foot-spacer" />
        <button
          type="button"
          className="btn btn--danger btn--tall"
          onClick={() => void actions.removeRoutine(routine.id)}
        >
          Delete
        </button>
      </footer>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Shell                                                               */
/* ------------------------------------------------------------------ */

export function Drawer(): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const drawer = state.drawer;

  useEffect(() => {
    if (!drawer) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') actions.setDrawer(null);
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  }, [drawer, actions]);

  if (!drawer) return null;

  let title = '';
  let subtitle = '';
  let body: JSX.Element | null = null;

  if (drawer.kind === 'bot') {
    const bot = botById(state, drawer.botId);
    if (!bot) return null;
    title = bot.name;
    subtitle = bot.role;
    body = <BotEditor bot={bot} />;
  } else if (drawer.kind === 'connector') {
    const connector = state.connectors.find((c) => c.id === drawer.connectorId);
    if (!connector) return null;
    title = connector.label;
    subtitle = `${connector.kind} · ${connector.transport}`;
    body = <ConnectorEditor connector={connector} />;
  } else {
    const routine = state.routines.find((r) => r.id === drawer.routineId);
    if (!routine) return null;
    title = routine.name;
    subtitle = cronToEnglish(routine.scheduleCron);
    body = <RoutineEditor routine={routine} />;
  }

  return (
    <>
      <div className="drawer__scrim" onClick={() => actions.setDrawer(null)} aria-hidden="true" />
      <aside className="drawer" role="dialog" aria-label={title} aria-modal="false">
        <header className="drawer__head">
          <div className="drawer__titles">
            <h2 className="drawer__title">{title}</h2>
            <p className="drawer__subtitle">{subtitle}</p>
          </div>
          <button
            type="button"
            className="btn btn--quiet drawer__close"
            onClick={() => actions.setDrawer(null)}
            aria-label="Close (Escape)"
          >
            <Cross />
          </button>
        </header>
        <div className="drawer__body">{body}</div>
      </aside>
    </>
  );
}
