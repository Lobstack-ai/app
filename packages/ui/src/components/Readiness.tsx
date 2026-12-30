import { useMemo } from 'react';
import {
  botReadiness,
  readinessLevel,
  type Bot,
  type ReadinessFix,
  type ReadinessItem,
} from '@harness/core';
import { useActions, useAppState, useSimple } from '../state/app.js';
import { knownRepos, presenceFor } from '../state/store.js';
import { fillComposer } from '../lib/composerFill.js';
import { starterPrompts } from '../lib/starters.js';
import { BotSigil } from './Sigil.js';
import { LobstackMark } from './LobstackMark.js';
import './readiness.css';
import { paidBy, useModels } from '../desktop/models.js';
import { roleLine } from '../lib/format.js';

/** The readiness of one bot, recomputed from the store on every change. */
export function useBotReadiness(bot: Bot | undefined): ReadinessItem[] {
  const state = useAppState();
  const thinksWith = useModels();
  return useMemo(
    () =>
      bot
        ? botReadiness({
            bot,
            auth: state.auth,
            models: state.models,
            repos: knownRepos(state),
            connectors: state.connectors,
            presence: presenceFor(state, bot.id),
            paidBy: paidBy(thinksWith, bot.id),
          })
        : [],
    // `presence` is read through the helper; the record is what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bot, state.auth, state.models, state.repos, state.reposLoaded, state.connectors, state.presence, thinksWith],
  );
}

/** What the one button on a failing line does. */
export function useReadinessFix(botId: string): (fix: ReadinessFix) => void {
  const actions = useActions();
  return (fix) => {
    switch (fix.kind) {
      case 'engine':
        actions.setDrawer(null);
        actions.setView({ kind: 'settings', tab: 'runtime' });
        return;
      case 'bot':
        actions.setDrawer({ kind: 'bot', botId, focus: fix.field });
        return;
      case 'repo':
        actions.setDrawer({ kind: 'bot', botId, focus: 'repo' });
        return;
      case 'connector':
        actions.setDrawer({ kind: 'connector', connectorId: fix.connectorId });
        return;
    }
  };
}

const LEVEL_WORD = { ok: 'Ready', warn: 'Check', block: 'Blocked' } as const;

/**
 * Every line, in the order a person would fix them: the engine, the model,
 * then what the bot was given.
 *
 * `compact` shows only what is not fine, for places where a list of green
 * ticks would be noise -- a thread's empty state, say.
 */
export function ReadinessList({
  bot,
  compact = false,
}: {
  bot: Bot;
  compact?: boolean;
}): JSX.Element | null {
  const items = useBotReadiness(bot);
  const fix = useReadinessFix(bot.id);
  const shown = compact ? items.filter((i) => i.level !== 'ok') : items;
  if (shown.length === 0) return null;
  const level = readinessLevel(items);

  return (
    <div className={`ready ready--${level}`} role="status">
      <div className="ready__head">
        <span className={`ready__dot ready__dot--${level}`} aria-hidden="true" />
        <span className="ready__title">
          {level === 'ok'
            ? `${bot.name} is ready to work`
            : level === 'warn'
              ? `${bot.name} works, with gaps`
              : `${bot.name} can't do everything it's set up for`}
        </span>
      </div>
      <ul className="ready__list">
        {shown.map((i) => (
          <li key={i.key} className={`ready__item ready__item--${i.level}`}>
            <span className={`ready__dot ready__dot--${i.level}`} aria-label={LEVEL_WORD[i.level]} />
            <span className="ready__text">
              <span className="ready__label">{i.label}</span>
              <span className="ready__detail">{i.detail}</span>
            </span>
            {i.fix && i.fixLabel ? (
              <button type="button" className="btn btn--sm" onClick={() => fix(i.fix!)}>
                {i.fixLabel}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * A new conversation (the conversation design, approved 2026-12-15): the
 * agent's Lob, one question -- "What should Ledger do?", or in a team's
 * conversation "What should your team do today?" -- and,
 * when something stands in the way, what it is. The box to answer in comes
 * next (Thread.tsx puts the composer under this), and things to ask under
 * that (BotStarters). In a team's conversation, before anyone has been asked,
 * the face is Lob's own: the team picks who answers.
 */
export function BotIntro({ bot }: { bot?: Bot }): JSX.Element {
  return (
    <section className="intro intro--new" aria-label="New conversation">
      {bot ? (
        <BotSigil id={bot.id} name={bot.name} size={64} />
      ) : (
        <LobstackMark size={64} />
      )}
      {/* One agent is asked by name; a team, as a team. */}
      <h1 className="intro__greeting">{bot ? `What should ${bot.name} do?` : 'What should your team do today?'}</h1>
      {bot ? <ReadinessList bot={bot} compact /> : null}
    </section>
  );
}

/**
 * Under the box in a new conversation: three things to ask, the promise every
 * agent keeps, and -- in Advanced -- what this agent can do and where to
 * change it. A starter fills the box rather than sending: the person should
 * see what the agent will be asked.
 */
export function BotStarters({ bot }: { bot: Bot }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();
  const repo = bot.repoId ? state.repos.find((r) => r.id === bot.repoId) : undefined;
  const connectors = state.connectors.filter((c) => bot.connectorIds.includes(c.id));
  const skills = state.skills.filter((s) => bot.skillIds.includes(s.id));
  const starters = starterPrompts({ bot, repo, connectors: state.connectors, skills: state.skills }).slice(0, 3);

  const can: string[] = [];
  if (repo) can.push(`Read, build, test and commit in ${repo.name} — every command asks you first`);
  for (const c of connectors) can.push(`Use ${c.label}`);
  if (skills.length) can.push(`Follow ${skills.length === 1 ? 'the' : 'its'} ${skills.map((s) => s.title).join(', ')} skill${skills.length === 1 ? '' : 's'}`);
  can.push('Search the web and read pages, citing where it looked');
  can.push('Write documents you can export to PDF or Word');
  can.push('Remember how you like things done');

  return (
    <div className="intro-below">
      {starters.length > 0 ? (
        <div className="intro__starters" role="group" aria-label="Things to ask">
          {starters.map((s) => (
            <button key={s} type="button" className="starter" onClick={() => fillComposer(s)}>
              {s}
            </button>
          ))}
        </div>
      ) : null}
      <p className="intro__promise">Your agents ask before they change anything, and every reply ends with a receipt.</p>
      {simple ? null : (
        <div className="intro__advanced">
          <div className="intro__advanced-head">
            <h2 className="sect__title">What {bot.name} can do</h2>
            {bot.role ? <span className="intro__role">{roleLine(bot.role)}</span> : null}
            <button type="button" className="btn btn--sm btn--quiet intro__edit" onClick={() => actions.setDrawer({ kind: 'bot', botId: bot.id })}>
              Edit
            </button>
          </div>
          <ul className="intro__can">
            {can.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          {!repo && connectors.length === 0 ? (
            <p className="hint">
              It can search and read the web, but can't touch your tools yet.{' '}
              <button type="button" className="linkish" onClick={() => actions.setDrawer({ kind: 'bot', botId: bot.id, focus: 'repo' })}>
                Give it a repository or a connector
              </button>
              .
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
