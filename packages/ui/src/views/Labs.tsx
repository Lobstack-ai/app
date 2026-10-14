import { useEffect, useState } from 'react';
import type { ComputerAction, MethodResults } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { formatRelative } from '../lib/format.js';
import { Cross, Plus } from '../components/Icon.js';
import './labs.css';

/*
 * Settings → Labs (E8.2): desktop control, off until turned on.
 *
 * What it says is what the daemon enforces: only the apps listed here; every
 * action asks; "for this session" is one app for ten minutes; never with
 * nobody watching; never a password or a payment; Ctrl+Alt+Esc stops it all.
 * The audit below is the daemon's own record, not this window's memory.
 *
 * Agent payments (Labs) sits under it: one switch here, and each bot's wallet
 * and spending rules in its profile (BotWallet.tsx).
 *
 * Bots that learn (docs/specs/bots-that-learn.md): on by default. In phase 1
 * it only measures, and turning it off hides each bot's scorecard.
 */

export function LabsTab(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const ws = state.workspace;
  const on = ws?.labsDesktop === true;
  const apps = ws?.desktopApps ?? [];
  const payments = ws?.labsPayments === true;
  const learning = ws?.labsLearning !== false;
  const [status, setStatus] = useState<MethodResults['computer.status'] | null>(null);
  const [adding, setAdding] = useState('');
  const [audit, setAudit] = useState<ComputerAction[] | null>(null);

  useEffect(() => {
    void actions.ask('computer.status', {}).then((s) => s && setStatus(s));
    const off = actions.listen('computer.state', () => void actions.ask('computer.status', {}).then((s) => s && setStatus(s)));
    return off;
  }, [actions]);

  const setApps = (next: string[]): void => void actions.updateWorkspace({ desktopApps: next });
  const add = (): void => {
    const name = adding.trim();
    if (!name || apps.some((a) => a.toLowerCase() === name.toLowerCase())) return;
    setApps([...apps, name]);
    setAdding('');
  };

  const platform = status?.platform === 'darwin' ? 'macOS' : status?.platform === 'win32' ? 'Windows' : (status?.platform ?? '');

  return (
    <>
      <section className="sect">
        <h3 className="sect__title">Let agents use apps on this computer</h3>
        <p className="hint">
          An agent can look at the screen, click, type and open apps — only as a last resort, after you say yes for that
          run (or ask for it in your message), only inside the apps you list below, only while you are here to approve
          each action, and never a password or payment details, which it asks you to type. Every action is written down
          with a picture of the screen before and after.
        </p>
        {status && !status.supported ? (
          <p className="labs__note">
            Desktop control is built for macOS and Windows. This computer runs {platform || 'something else'}, so it is not
            available here.
          </p>
        ) : null}
        <label className="check check--wide">
          <input
            type="checkbox"
            checked={on}
            disabled={status ? !status.supported : true}
            onChange={(e) => void actions.updateWorkspace({ labsDesktop: e.target.checked })}
          />
          <span className="check__label">Desktop control (Labs)</span>
        </label>
        {status?.platform === 'darwin' ? (
          <p className="hint">
            macOS asks you, in its own dialogs, to allow Lobstack under Privacy &amp; Security → Accessibility (to click and
            type) and Screen Recording (to see the screen). Without Screen Recording an agent sees only the desktop picture.
          </p>
        ) : null}
        {status?.halted ? (
          <div className="labs__halted" role="status">
            <span>Stopped with the kill switch. Nothing on the computer will be touched until you resume.</span>
            <button type="button" className="btn btn--sm" onClick={() => void actions.ask('computer.resume', {})}>
              Resume
            </button>
          </div>
        ) : null}
      </section>

      <section className="sect">
        <h3 className="sect__title">Apps an agent may use</h3>
        {apps.length === 0 ? <p className="hint">None yet. With no apps listed, an agent can look at the screen and nothing else.</p> : null}
        <ul className="labs__apps">
          {apps.map((a) => (
            <li key={a} className="labs__app">
              <span>{a}</span>
              <button type="button" className="labs__remove" aria-label={`Remove ${a}`} onClick={() => setApps(apps.filter((x) => x !== a))}>
                <Cross size={11} />
              </button>
            </li>
          ))}
        </ul>
        <div className="labs__add">
          <input
            className="field"
            placeholder={status?.platform === 'win32' ? 'An app, e.g. notepad or EXCEL' : 'An app, e.g. Notes or Numbers'}
            aria-label="App name"
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') add();
            }}
          />
          <button type="button" className="btn btn--sm" disabled={!adding.trim()} onClick={add}>
            <Plus size={11} /> Add
          </button>
        </div>
        <p className="hint">The name the app shows in its menu bar or Task Manager. Matching ignores case.</p>
      </section>

      <section className="sect">
        <h3 className="sect__title">Stopping it</h3>
        <p className="hint">
          Press <kbd className="kbd">Ctrl</kbd> <kbd className="kbd">Alt</kbd> <kbd className="kbd">Esc</kbd> at any time, in any
          app, to stop every agent using the computer. A bar across the top of this window shows while one is.
        </p>
        <button type="button" className="btn btn--sm" onClick={() => void actions.ask('computer.stop', {})}>
          Stop Computer Use Now
        </button>
      </section>

      <section className="sect">
        <h3 className="sect__title">What agents did</h3>
        {audit === null ? (
          <button type="button" className="btn btn--sm" onClick={() => void actions.ask('computer.audit', { limit: 100 }).then((a) => setAudit(a ?? []))}>
            Show the Record
          </button>
        ) : audit.length === 0 ? (
          <p className="hint">Nothing yet.</p>
        ) : (
          <ul className="labs__audit">
            {audit.map((a) => (
              <li key={a.id} className={`labs__row is-${a.outcome}`}>
                <span className="labs__what">
                  {botById(state, a.botId)?.name ?? 'An agent'} · {a.tool.replace('_', ' ')}
                  {a.app ? ` in ${a.app}` : ''}
                </span>
                <span className="labs__outcome">{a.outcome === 'done' ? 'Done' : a.outcome === 'refused' ? 'Refused' : 'Failed'}</span>
                <span className="labs__when">{formatRelative(a.createdAt)}</span>
                {a.error ? <span className="labs__why">{a.error}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="sect">
        <h3 className="sect__title">Agents that learn</h3>
        {/* One switch. It sets the three stored flags together (measuring,
            suggestions, earned autonomy); each bot can still opt out of the
            last two in its profile. Three switches here read as three products. */}
        <label className="check check--wide">
          <input
            type="checkbox"
            checked={learning}
            onChange={(e) =>
              void actions.updateWorkspace({
                labsLearning: e.target.checked,
                labsLearningImprovements: e.target.checked,
                labsLearningAutonomy: e.target.checked,
              })
            }
          />
          <span className="check__label">Agents that learn</span>
        </label>
        <ul className="hint labs__list">
          <li>
            Each agent’s profile shows how it is doing: right first time, what you changed, what failed and what it cost.
            Everything stays on this computer.
          </li>
          <li>
            After work, an agent suggests what to remember, with the messages it learned from. Nothing changes until you
            press Keep, and a Keep can be undone for 7 days.
          </li>
          <li>
            When you have said yes to exactly the same thing many times, the agent offers to stop asking for it. One no,
            correction or failure and it asks again. Money, deleting, settings and new recipients always ask.
          </li>
          <li>Suggestions cost a little: each agent has a daily learning budget, $0.05 unless you change it.</li>
        </ul>
      </section>

      <section className="sect">
        <h3 className="sect__title">Agent Payments</h3>
        <p className="hint">
          Agents get their own wallet on Monad testnet and can pay for things — x402 paid APIs and USDC transfers — inside
          spending rules you set. Every payment is planned and simulated first, then verified on chain. Test money only.
        </p>
        <label className="check check--wide">
          <input
            type="checkbox"
            checked={payments}
            onChange={(e) => void actions.updateWorkspace({ labsPayments: e.target.checked })}
          />
          <span className="check__label">Agent payments (Labs)</span>
        </label>
        <p className="hint">
          Turning it on or off applies to new conversations: a conversation keeps the tools it started with. Each agent’s
          wallet and spending rules are in its profile, under Wallet.
        </p>
      </section>
    </>
  );
}
