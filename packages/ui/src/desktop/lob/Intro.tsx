import { useEffect, useRef, useState } from 'react';
import type { Bot } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { applyAnswer, answerText, introTurns } from '../../components/ChatIntro.js';
import { BotSigil } from '../../components/Sigil.js';
import { bindIntro, type IntroAnswer, type IntroRecord } from '../../lib/chatIntro.js';
import { fillComposer } from '../../lib/composerFill.js';
import { offeredEntry, sameService } from '../../lib/connector.js';
import { jobTemplate, starterJob } from '../../lib/starterJobs.js';
import { starterPrompts } from '../../lib/starters.js';
import { G, p } from '../p.js';
import { Link } from '../parts.js';
import { Choices } from './Cards.js';
import { AppTile } from './ConnectApp.js';

/** A conversation with nothing in it yet: who this is, and things to ask. */
export function Hello({ bot }: { bot: Bot }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const repo = state.repos.find((r) => r.id === bot.repoId);
  const say = starterPrompts({ bot, repo, connectors: state.connectors, skills: state.skills }).slice(0, 3);
  return (
    <div className={p('sx-hi')}>
      <BotSigil id={bot.id} name={bot.name} size={48} />
      <h2>{bot.name}</h2>
      <p>{bot.role?.trim().replace(/\.$/, '') || 'Give it a job, and it asks before anything that can’t be undone'}</p>
      <div className={p('gl')}>
        {(say.length > 0 ? say : ['What can you do?']).map((q) => (
          <button
            key={q}
            type="button"
            className={p('gl-r')}
            /* One with a blank to fill in goes to the box; the rest are said at once. */
            onClick={() => (/\[|…$|: ?$/.test(q) ? fillComposer(q) : void actions.send(q))}
          >
            <span className={p('grow')}>{q}</span>
            <G i="chev_r" s={14} />
          </button>
        ))}
      </div>
      <Link onClick={() => actions.setView({ kind: 'agent', botId: bot.id })}>See What {bot.name} Can Use</Link>
    </div>
  );
}

/** A team's first conversation. */
export function HelloTeam({ name, members, purpose }: { name: string; members: readonly Bot[]; purpose: string | null }): JSX.Element {
  return (
    <div className={p('sx-hi')}>
      <span className={p('row')}>
        {members.slice(0, 4).map((b) => (
          <BotSigil key={b.id} id={b.id} name={b.name} size={48} />
        ))}
      </span>
      <h2>{name}</h2>
      <p>{purpose || 'Give the team a job, and the right agent takes it'}</p>
      <div className={p('gl')}>
        {members.slice(0, 3).map((b) => (
          <button key={b.id} type="button" className={p('gl-r')} onClick={() => fillComposer(`@${b.name} `)}>
            <BotSigil id={b.id} name={b.name} size={20} />
            <span className={p('grow')}>Ask {b.name}</span>
            <G i="chev_r" s={14} />
          </button>
        ))}
      </div>
    </div>
  );
}

/** Your first agent, introducing itself. Lobstack wrote this: it is not sent to the agent, and costs nothing. */
export function Intro({ record, bot }: { record: IntroRecord; bot: Bot }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const job = starterJob(record.jobId);
  const threadId = state.thread?.id;
  useEffect(() => {
    if (threadId && record.threadId === null) bindIntro(bot.id, threadId);
  }, [threadId, record.threadId, bot.id]);
  useEffect(() => {
    void actions.refreshCatalog();
  }, [actions]);
  /* An app connected from here is given to this agent. Only new ones: one taken away in Manage stays away. */
  const seen = useRef(new Set(state.connectors.map((c) => c.id)));
  useEffect(() => {
    if (!job?.connector) return;
    const fresh = state.connectors.filter((c) => !seen.current.has(c.id));
    for (const c of state.connectors) seen.current.add(c.id);
    const wanted = fresh.filter((c) => sameService(c.kind, job.connector!) && !bot.connectorIds.includes(c.id));
    if (wanted.length > 0) void actions.updateBot(bot.id, { connectorIds: [...bot.connectorIds, ...wanted.map((c) => c.id)] });
  }, [state.connectors, job?.connector, bot.id, bot.connectorIds, actions]);
  if (!job) return null;
  const template = jobTemplate(job);
  const entry = job.connector ? (offeredEntry(state.catalog, job.connector) ?? state.catalog.find((e) => e.kind === `${job.connector}-hosted`)) : undefined;
  const connected = job.connector ? state.connectors.some((c) => sameService(c.kind, job.connector!)) : false;
  const turns = introTurns({ record, job, template, skills: state.skills, entry, connected, catalogLoaded: state.catalog.length > 0, who: state.access?.shared ? state.access.you.name : null });
  const choose = (a: IntroAnswer): void => {
    if (busy) return;
    setBusy(true);
    void applyAnswer(actions, { bot, job, template, entry }, a).finally(() => setBusy(false));
  };
  return (
    <>
      {turns.map((t) => {
        const said = record.answers.find((a) => a.step === t.step);
        const picked = said && t.choices ? t.choices.findIndex((c) => c.answer.choice === said.choice) : null;
        return [
          <div key={t.step} className={p('them lvm')}>
            <BotSigil id={bot.id} name={bot.name} size={28} />
            <div className={p('lvb')}>
              <div className={p('muted sm')} title="Written by Lobstack to get you started. It isn’t sent to the agent, and costs nothing">
                {bot.name} · Getting started
              </div>
              <div className={p('lvt')}>
                {t.lines.map((l, i) => (
                  <div key={i}>
                    {l.text ? <p>{l.text}</p> : null}
                    {l.bullets && l.bullets.length > 0 ? (
                      <ul>
                        {l.bullets.map((b) => (
                          <li key={b}>{b}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ))}
              </div>
              {t.choices ? <Choices choices={t.choices.map((c) => c.label)} open={!said} picked={picked} busy={busy} icons={t.choices.map((c) => (c.answer.choice === 'connect' && entry ? <AppTile key="i" kind={entry.kind} size={20} /> : null))} onPick={(i) => choose(t.choices![i]!.answer)} /> : null}
            </div>
          </div>,
          said && t.choices ? (
            <div key={`${t.step}-said`} className={p('me')}>
              {answerText(said, entry ? { entryLabel: entry.label } : {})}
            </div>
          ) : null,
        ];
      })}
    </>
  );
}
