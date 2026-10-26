import { useEffect, useRef, useState } from 'react';
import type { Bot, BotTemplate, ConnectorCatalogEntry, Skill } from '@harness/core';
import { skillLibrary } from '@harness/core';
import { useActions, useAppState, type Actions } from '../state/app.js';
import { answerIntro, answerOf, bindIntro, type IntroAnswer, type IntroRecord } from '../lib/chatIntro.js';
import { jobTemplate, starterJob, type StarterJob } from '../lib/starterJobs.js';
import { offeredEntry, sameService } from '../lib/connector.js';
import { fillComposer } from '../lib/composerFill.js';
import { createTemplateRoutine } from '../views/FirstBot.js';
import { BotSigil } from './Sigil.js';
import { ConnectorTile } from './ConnectorIcon.js';
import './chatintro.css';

/**
 * The first agent introduces itself (simple mode, first run).
 *
 * In place of the "Meet {name}" form: a few messages in the agent's own
 * conversation, each step answered with a lettered quick reply, the way
 * Brandon liked it in Grok Bot. Every word here is the app's, rendered from
 * the job the person picked -- not a model call, no cost -- and none of it is
 * stored in the thread, so none of it reaches the model (lib/chatIntro.ts says
 * why). What a person chooses goes through the ordinary calls: a new name is
 * `bot.update`, a connected app is given to the agent, a schedule is a
 * routine, and "Try" only fills the message box: nothing is sent until Send.
 */

export type IntroStepId = 'name' | 'connect' | 'schedule' | 'try';

export interface IntroLine {
  /** A paragraph, or a short list under the paragraph before it. */
  text?: string;
  bullets?: string[];
}

export interface IntroChoice {
  letter: string;
  label: string;
  answer: IntroAnswer | 'rename';
}

export interface IntroTurn {
  step: IntroStepId | 'hello';
  /** What the agent says before asking. */
  lines: IntroLine[];
  /** Null when the step needs no answer and the next one follows straight on. */
  choices: IntroChoice[] | null;
}

const letters = 'ABCD';

/** The first line of a first task, short enough for a button. */
export function taskTeaser(task: string): string {
  const first = (task.split('\n').find((l) => l.trim())?.trim() ?? task.trim()).replace(/[:;,]$/, '…');
  return first.length > 72 ? `${first.slice(0, 70).trimEnd()}…` : first;
}

/** The two things it can do, in the job's words: its blurb, and its methods by name. */
export function aboutBullets(job: StarterJob, t: BotTemplate, skills: readonly Skill[]): string[] {
  const library = new Map(skillLibrary([]).map((e) => [e.slug, e.title]));
  const titles = t.skillSlugs
    .map((slug) => skills.find((s) => s.slug === slug)?.title ?? library.get(slug))
    .filter((x): x is string => Boolean(x));
  const second =
    titles.length > 0
      ? `I follow written methods for this: ${titles.slice(0, 3).join(', ')}.`
      : 'I can search and read the web on my own, and I say where I looked.';
  return [job.blurb, second];
}

/**
 * The whole conversation, as turns, for a record. Pure: what the intro says
 * is a function of the job, the agent and the answers so far, which is what
 * lets the test read every step without a browser.
 */
export function introTurns({
  record,
  bot,
  job,
  template,
  skills,
  entry,
  connected,
  catalogLoaded = true,
  who,
}: {
  record: IntroRecord;
  bot: Pick<Bot, 'name'>;
  job: StarterJob;
  template: BotTemplate;
  skills: readonly Skill[];
  /** The app it works best with, once the catalogue has it. */
  entry: ConnectorCatalogEntry | undefined;
  connected: boolean;
  /** False while the connector catalogue is still on its way. */
  catalogLoaded?: boolean;
  /** The person's name, when the app knows it. */
  who: string | null;
}): IntroTurn[] {
  const turns: IntroTurn[] = [];
  const named = answerOf(record, 'name');
  const first = record.firstName ?? bot.name;
  const name = named?.name ?? bot.name;
  turns.push({
    step: 'name',
    lines: [
      // Not "I'm {name}": the header above already names it, and after a rename the two would disagree.
      { text: `Hi${who ? ` ${who}` : ''}! I’m your new agent, here for one job: to ${job.ask.charAt(0).toLowerCase()}${job.ask.slice(1)}.` },
      { text: 'What would you like to call me?' },
    ],
    choices: [
      { letter: 'A', label: `${first} is fine`, answer: { step: 'name', name: first } },
      { letter: 'B', label: 'Call it something else', answer: 'rename' },
    ],
  });
  if (!named) return turns;

  const about: IntroLine[] = [
    { text: named.name === first ? `${name} it is.` : `${name} it is. Nice to meet you.` },
    { text: 'A little about me:', bullets: aboutBullets(job, template, skills) },
  ];
  const askedConnect = answerOf(record, 'connect');
  // The catalogue has not loaded: say who it is, and wait to name the app.
  if (job.connector && !entry && !catalogLoaded) {
    turns.push({ step: 'connect', lines: about, choices: null });
    return turns;
  }
  // The one app worth suggesting; never required. Once asked, the question stays as it was asked.
  if (job.connector && entry && entry.status !== 'requested' && (!connected || askedConnect)) {
    turns.push({
      step: 'connect',
      lines: [
        ...about,
        {
          text: `I work best with ${entry.label}. Connect it and I can read what I need from there myself. Nothing gets sent without your approval. Or skip it and paste things in instead; the first task works either way.`,
        },
      ],
      choices: [
        { letter: 'A', label: `Connect ${entry.label}`, answer: { step: 'connect', choice: 'connect' } },
        { letter: 'B', label: 'Skip for now', answer: { step: 'connect', choice: 'skip' } },
      ],
    });
    if (!askedConnect) return turns;
  } else {
    turns.push({
      step: 'connect',
      lines: [
        ...about,
        {
          text: !job.connector
            ? 'I don’t need anything connected: I search and read the web on my own.'
            : entry && connected
              ? `${entry.label} is connected, so I’ll use it.`
              : entry
                ? `Connecting ${entry.label} isn’t available yet, so paste in what you want me to work on.`
                : 'Paste in what you want me to work on, and I’ll take it from there.',
        },
      ],
      choices: null,
    });
  }

  const asks: IntroLine = {
    text: `${askedConnect?.choice === 'connect' && connected && entry ? `${entry.label} is connected, so I’ll use it. ` : ''}Before I send, change or spend anything, I stop and ask you. For this job that means:`,
    bullets: template.alwaysAsks.slice(0, 3),
  };
  if (template.schedule) {
    turns.push({
      step: 'schedule',
      lines: [
        asks,
        {
          text: `I can also do this on my own, on a schedule: ${template.schedule.label}. When nobody is watching I only read, and post what I found here. Want me to?`,
        },
      ],
      choices: [
        { letter: 'A', label: 'Yes, set that up', answer: { step: 'schedule', choice: 'yes' } },
        { letter: 'B', label: 'Not now', answer: { step: 'schedule', choice: 'no' } },
      ],
    });
    if (!answerOf(record, 'schedule')) return turns;
  } else {
    turns.push({ step: 'schedule', lines: [asks], choices: null });
  }

  turns.push({
    step: 'try',
    lines: [
      {
        text: 'Let’s try it on something real. I wrote a first task for you: it goes in the message box, you fill in the parts in [square brackets], and nothing happens until you press Send. Or tell me what you need help with.',
      },
    ],
    choices: [
      { letter: 'A', label: `Try: ${taskTeaser(job.firstTask)}`, answer: { step: 'try', choice: 'task' } },
      { letter: 'B', label: 'I’ll write my own', answer: { step: 'try', choice: 'own' } },
    ],
  });
  return turns;
}

/** What the person "said" for an answer, as their reply in the conversation. */
export function answerText(a: IntroAnswer, ctx: { entryLabel?: string }): string {
  switch (a.step) {
    case 'name':
      return a.name;
    case 'connect':
      return a.choice === 'connect' ? `Connect ${ctx.entryLabel ?? 'it'}` : 'Skip for now';
    case 'schedule':
      return a.choice === 'yes' ? 'Yes, set that up' : 'Not now';
    case 'try':
      return a.choice === 'task' ? 'Let’s try the first task' : 'I’ll write my own';
  }
}

/**
 * What an answer does, besides being remembered. Exported for the test that
 * holds the intro to its promise: none of this sends a message.
 */
export async function applyAnswer(
  actions: Actions,
  ctx: { bot: Bot; job: StarterJob; template: BotTemplate; entry: ConnectorCatalogEntry | undefined },
  answer: IntroAnswer,
): Promise<void> {
  answerIntro(ctx.bot.id, answer);
  switch (answer.step) {
    case 'name':
      if (answer.name.trim() && answer.name.trim() !== ctx.bot.name) {
        await actions.updateBot(ctx.bot.id, { name: answer.name.trim() });
      }
      return;
    case 'connect':
      if (answer.choice === 'connect' && ctx.entry) actions.setDrawer({ kind: 'connector_add', connectorKind: ctx.entry.kind });
      return;
    case 'schedule':
      if (answer.choice === 'yes' && ctx.template.schedule) {
        await createTemplateRoutine(actions, ctx.bot, ctx.template.schedule);
      }
      return;
    case 'try':
      // Into the box, not sent: the person reads it, fills it in and presses Send.
      fillComposer(answer.choice === 'task' ? ctx.job.firstTask : '');
      globalThis.document?.querySelector<HTMLTextAreaElement>('.composer__input')?.focus();
      return;
  }
}

function AgentTurn({ bot, lines }: { bot: Bot; lines: IntroLine[] }): JSX.Element {
  return (
    <article className="msg msg--bot cintro__turn">
      <header className="msg__head">
        <BotSigil id={bot.id} name={bot.name} size={24} />
        <span className="msg__author">{bot.name}</span>
        <span className="chip cintro__chip" title="Written by Lobstack to get you started. Not sent to the agent, and costs nothing.">
          Getting started
        </span>
      </header>
      <div className="msg__body">
        <div className="prose">
          {lines.map((l, i) => (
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
      </div>
    </article>
  );
}

function YouSaid({ text }: { text: string }): JSX.Element {
  return (
    <article className="msg msg--human cintro__turn">
      <header className="msg__head">
        <span className="msg__author">You</span>
      </header>
      <div className="msg__body">
        <div className="prose">
          <p>{text}</p>
        </div>
      </div>
    </article>
  );
}

export function ChatIntro({ record, bot }: { record: IntroRecord; bot: Bot }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(bot.name);
  const [busy, setBusy] = useState(false);
  const job = starterJob(record.jobId);
  const thread = state.thread;

  // Pin the intro to the conversation it first opened in.
  useEffect(() => {
    if (thread && record.threadId === null) bindIntro(bot.id, thread.id);
  }, [thread?.id, record.threadId, bot.id]);

  // The catalogue names the app it works best with.
  useEffect(() => {
    void actions.refreshCatalog();
  }, [actions]);

  /*
   * An app connected from here is given to this agent, as on the form: only
   * connectors that are new since the intro was looking, so one taken away in
   * the profile is not put back behind the person's back.
   */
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
  const entry = job.connector
    ? (offeredEntry(state.catalog, job.connector) ?? state.catalog.find((e) => e.kind === `${job.connector}-hosted`))
    : undefined;
  const connected = job.connector ? state.connectors.some((c) => sameService(c.kind, job.connector!)) : false;
  const who = state.access?.shared ? state.access.you.name : null;
  const turns = introTurns({
    record,
    bot,
    job,
    template,
    skills: state.skills,
    entry,
    connected,
    catalogLoaded: state.catalog.length > 0,
    who,
  });
  const ctx = { bot, job, template, entry };
  const taken = (name: string): boolean =>
    state.bots.some((b) => b.id !== bot.id && b.name.trim().toLowerCase() === name.trim().toLowerCase());

  const choose = (answer: IntroAnswer): void => {
    if (busy) return;
    setBusy(true);
    void applyAnswer(actions, ctx, answer).finally(() => setBusy(false));
  };

  return (
    <section className="cintro" aria-label={`${bot.name} introduces itself`}>
      {turns.map((turn) => {
        const answered = record.answers.find((a) => a.step === turn.step);
        const open = turn.choices !== null && !answered;
        return (
          <div className="cintro__step" key={turn.step}>
            <AgentTurn bot={bot} lines={turn.lines} />
            {answered && turn.choices ? <YouSaid text={answerText(answered, { entryLabel: entry?.label })} /> : null}
            {open && turn.step === 'name' && renaming ? (
              <form
                className="cintro__rename"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!draftName.trim() || taken(draftName)) return;
                  choose({ step: 'name', name: draftName.trim() });
                }}
              >
                <input
                  className={`field${taken(draftName) ? ' is-bad' : ''}`}
                  value={draftName}
                  autoFocus
                  maxLength={60}
                  aria-label="What to call it"
                  onChange={(e) => setDraftName(e.target.value)}
                />
                <button type="submit" className="btn btn--primary" disabled={busy || !draftName.trim() || taken(draftName)}>
                  Call it that
                </button>
                <button type="button" className="btn btn--quiet" onClick={() => setRenaming(false)}>
                  Back
                </button>
                {taken(draftName) ? (
                  <span className="err">There is already an agent called {draftName.trim()}.</span>
                ) : null}
              </form>
            ) : open ? (
              <div className="cintro__choices" role="group" aria-label="Your answer">
                {turn.choices!.map((c, i) => (
                  <button
                    key={c.letter}
                    type="button"
                    className="qr"
                    disabled={busy}
                    onClick={() => (c.answer === 'rename' ? setRenaming(true) : choose(c.answer))}
                  >
                    <span className="qr__letter" aria-hidden="true">
                      {letters[i] ?? c.letter}
                    </span>
                    {turn.step === 'connect' && c.answer !== 'rename' && c.answer.step === 'connect' && c.answer.choice === 'connect' && entry ? (
                      <ConnectorTile kind={entry.kind} size={18} />
                    ) : null}
                    <span className="qr__label">{c.label}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}
