import { useState } from 'react';
import type { Id } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { realChannels } from '../state/store.js';
import {
  checkChannelName,
  displayChannelName,
  membersError,
  normalizeChannelName,
} from '../lib/channel.js';
import { BotSigil } from '../components/Sigil.js';
import './views.css';

/**
 * Make a channel.
 *
 * Two fields, and the second one is the whole point. Membership is what
 * decides who can be reached with an `@mention` here and who a bot in the
 * channel can hand work to -- the daemon resolves a mention only against the
 * member list, and it fails closed. So the bots are not a footnote under the
 * name; they are half the form, and the copy says what ticking one does rather
 * than leaving the user to find out by being ignored.
 *
 * The name is normalized as it is typed and shown back with its hash, so the
 * thing that will exist is on screen before the button is pressed. See
 * lib/channel.ts for why the rule is the client's and not the daemon's.
 */
export function NewChannel(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [typed, setTyped] = useState('');
  const [members, setMembers] = useState<Id[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const existing = realChannels(state).map((c) => c.name);
  const name = normalizeChannelName(typed);
  const nameProblem = typed.trim() ? checkChannelName(typed, existing) : null;
  const memberProblem = membersError(members);
  const ready = nameProblem?.ok === true && !memberProblem;

  const toggle = (botId: Id): void => {
    setMembers((ids) => (ids.includes(botId) ? ids.filter((id) => id !== botId) : [...ids, botId]));
  };

  const create = async (): Promise<void> => {
    const check = checkChannelName(typed, existing);
    if (!check.ok) {
      setError(check.message);
      return;
    }
    const missing = membersError(members);
    if (missing) {
      setError(missing);
      return;
    }
    setBusy(true);
    setError(null);
    const result = await actions.createChannel(check.name, members);
    setBusy(false);
    if (!result.ok) setError(result.message);
  };

  return (
    <div className="page page--calm">
      <header className="page__head first__head">
        <h1 className="page__title first__title">New channel</h1>
        <p className="first__lead">
          A channel is a room several agents share. The ones you put in it are the ones you can
          address there by name; the rest cannot be reached from it at all.
        </p>
      </header>

      <div className="page__body page__body--narrow first__body">
        <section className="block">
          <label className="stack">
            <span className="label">Name</span>
            <input
              className={`field${nameProblem && !nameProblem.ok ? ' is-bad' : ''}`}
              value={typed}
              autoFocus
              placeholder="incidents"
              onChange={(e) => {
                setTyped(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && ready) void create();
              }}
            />
          </label>
          {nameProblem && !nameProblem.ok ? (
            <span className="err">{nameProblem.message}</span>
          ) : (
            <p className="hint">
              {name
                ? `It will be called ${displayChannelName(name)}.`
                : 'Lower case, no spaces — hyphens between words.'}
            </p>
          )}
        </section>

        <section className="block">
          <h2 className="sect-title block__title">Who is in it</h2>
          {state.bots.length === 0 ? (
            <p className="hint hint--strong">
              No agents yet. Make one first — a channel with nobody in it cannot be addressed.
            </p>
          ) : (
            <>
              <div className="checks">
                {state.bots.map((bot) => (
                  <label key={bot.id} className="check">
                    <input
                      type="checkbox"
                      checked={members.includes(bot.id)}
                      onChange={() => {
                        toggle(bot.id);
                        setError(null);
                      }}
                    />
                    <BotSigil id={bot.id} name={bot.name} size={20} />
                    <span className="check__label">{bot.name}</span>
                  </label>
                ))}
              </div>
              {/* The composer offers only member bots after an `@`, and the
                  daemon refuses a mention of any other bot, so this list is
                  the whole answer to "who can I talk to here". */}
              <p className="hint">
                Typing <strong>@</strong> in this channel will offer these agents and no others. You
                can change the list afterwards.
              </p>
            </>
          )}
        </section>

        {error ? <p className="err">{error}</p> : null}

        <div className="row-gap">
          <button
            type="button"
            className="btn btn--primary btn--tall"
            disabled={busy || !ready}
            onClick={() => void create()}
          >
            {busy ? 'Creating…' : 'Create channel'}
          </button>
          {/* Back to a conversation rather than to a blank screen: there is
              no view history to return to, and the workspace's first bot is
              where the user was before they came here. */}
          <button
            type="button"
            className="btn btn--tall"
            disabled={busy}
            onClick={() => {
              const first = state.bots[0];
              if (first) void actions.openBot(first.id);
              else actions.setView({ kind: 'first_bot' });
            }}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
