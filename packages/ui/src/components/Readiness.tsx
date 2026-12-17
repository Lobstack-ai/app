import { useMemo } from 'react';
import {
  botReadiness,
  readinessLevel,
  type Bot,
  type ReadinessFix,
  type ReadinessItem,
} from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { knownRepos, presenceFor } from '../state/store.js';
import { fillComposer } from '../lib/composerFill.js';
import { starterPrompts } from '../lib/starters.js';
import { BotSigil } from './Sigil.js';
import './readiness.css';
import { roleLine } from '../lib/format.js';

/** The readiness of one bot, recomputed from the store on every change. */
export function useBotReadiness(bot: Bot | undefined): ReadinessItem[] {
  const state = useAppState();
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
          })
        : [],
    // `presence` is read through the helper; the record is what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bot, state.auth, state.models, state.repos, state.reposLoaded, state.connectors, state.presence],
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
 * What a new conversation with a bot opens on, instead of a blank page.
 *
 * "Unclear what to do" was the report. The answer is on screen here, from
 * the bot's real configuration: who it is, what it can reach, what is
 * stopping it, and a few things worth asking it first.
 */
export function BotIntro({ bot }: { bot: Bot }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const repo = bot.repoId ? state.repos.find((r) => r.id === bot.repoId) : undefined;
  const connectors = state.connectors.filter((c) => bot.connectorIds.includes(c.id));
  const skills = state.skills.filter((s) => bot.skillIds.includes(s.id));
  const starters = starterPrompts({ bot, repo, connectors: state.connectors, skills: state.skills });

  const can: string[] = [];
  if (repo) can.push(`Read, build, test and commit in ${repo.name} — every command asks you first`);
  for (const c of connectors) can.push(`Use ${c.label}`);
  if (skills.length) can.push(`Follow ${skills.length === 1 ? 'the' : 'its'} ${skills.map((s) => s.title).join(', ')} skill${skills.length === 1 ? '' : 's'}`);
  can.push('Search the web and read pages, citing where it looked');
  can.push('Write documents you can export to PDF or Word');
  can.push('Remember how you like things done');

  return (
    <section className="intro" aria-label={`About ${bot.name}`}>
      <div className="intro__who">
        <BotSigil id={bot.id} name={bot.name} size={48} />
        <div className="intro__name">
          <h2 className="intro__title">{bot.name}</h2>
          {bot.role ? <p className="intro__role">{roleLine(bot.role)}</p> : null}
        </div>
        <button
          type="button"
          className="btn btn--sm intro__edit"
          onClick={() => actions.setDrawer({ kind: 'bot', botId: bot.id })}
        >
          Edit
        </button>
      </div>

      <ReadinessList bot={bot} compact />

      <div className="intro__cols">
        <div>
          <h3 className="sect__title">What it can do</h3>
          <ul className="intro__can">
            {can.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          {!repo && connectors.length === 0 ? (
            <p className="hint">
              It can search and read the web, but can't touch your tools yet.{' '}
              <button
                type="button"
                className="linkish"
                onClick={() => actions.setDrawer({ kind: 'bot', botId: bot.id, focus: 'repo' })}
              >
                Give it a repository or a connector
              </button>
              .
            </p>
          ) : null}
        </div>
        <div>
          <h3 className="sect__title">Try asking</h3>
          <div className="intro__starters">
            {starters.map((s) => (
              <button key={s} type="button" className="starter" onClick={() => fillComposer(s)}>
                {s}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
