import { useMemo, useState } from 'react';
import { joinNames, type Id, type Message, type Run } from '@harness/core';
import { useActions, useAppState, useFileResolver, useMessage } from '../state/app.js';
import { botById } from '../state/store.js';
import { orbForRun } from '../lib/liveRuns.js';
import { renderMarkdown } from '../lib/markdown.js';
import { stepLabel } from '../lib/toolNames.js';
import { BotSigil } from './Sigil.js';
import { LiveOrb } from './LiveOrb.js';
import { ChevronDown, ChevronRight } from './Icon.js';
import { AskCard } from './AskCard.js';
import './teamparts.css';

/*
 * "Worked on by Ledger and Pipeline", under a lead's answer in a channel
 * (agent channels, step 2).
 *
 * A team run starts only the lead; it splits the work with split_work, and
 * each teammate's part runs in this same thread, marked `partOf` the lead's
 * message. Those parts are left out of the flow (Thread.tsx): the person asked
 * one question and gets one answer, not three replies to stitch together. They
 * are here instead, one row each, saying where each one is -- working (with
 * what it is doing, in plain words), done, needs you, couldn't finish -- and
 * open to read in full. Live while they run, because the lead's own answer is
 * still "Working" until the last part is back, and this is what it is waiting
 * on.
 *
 * Simple and Advanced alike: it is the answer's own provenance, not machinery.
 */

/** Each part's message, in the order they were started. */
function useParts(messageId: Id): Message[] {
  const state = useAppState();
  const actions = useActions();
  return useMemo(() => {
    const out: Message[] = [];
    for (const id of state.messageIds) {
      const m = actions.store.getMessage(id);
      if (m?.partOf === messageId) out.push(m);
    }
    return out;
    // Parts only ever arrive (message.created), which changes `messageIds`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.messageIds, messageId]);
}

export function TeamParts({ messageId }: { messageId: Id }): JSX.Element | null {
  const state = useAppState();
  const parts = useParts(messageId);
  if (parts.length === 0) return null;
  const names = [...new Set(parts.map((p) => botById(state, p.authorId)?.name ?? 'A teammate'))];
  return (
    <section className="team-parts" aria-label={`Worked on by ${joinNames(names)}`}>
      <p className="team-parts__head">Worked on by {joinNames(names)}</p>
      <ul className="team-parts__list">
        {parts.map((p) => (
          <PartRow key={p.id} id={p.id} />
        ))}
      </ul>
    </section>
  );
}

type Tone = 'working' | 'done' | 'wait' | 'bad';

/** Where one part is, in a few plain words. */
export function partStatus(
  message: Pick<Message, 'bodyMd' | 'ask'>,
  run: Pick<Run, 'status'> | undefined,
  doing: string | null,
): { label: string; tone: Tone } {
  if (message.ask || run?.status === 'awaiting_approval' || run?.status === 'blocked') return { label: 'Needs you', tone: 'wait' };
  if (run?.status === 'failed' || run?.status === 'cancelled') return { label: 'Couldn’t finish', tone: 'bad' };
  if (run?.status === 'running' || run?.status === 'queued') return { label: doing ?? 'Working on it…', tone: 'working' };
  if (run?.status === 'done' || message.bodyMd.trim()) return { label: 'Done', tone: 'done' };
  return { label: 'Working on it…', tone: 'working' };
}

function PartRow({ id }: { id: Id }): JSX.Element | null {
  const state = useAppState();
  const message = useMessage(id);
  const resolveImage = useFileResolver();
  const [open, setOpen] = useState(false);
  const body = message?.bodyMd ?? '';
  const html = useMemo(() => (open ? renderMarkdown(body, { resolveImage }) : ''), [open, body, resolveImage]);
  if (!message) return null;

  const bot = botById(state, message.authorId);
  const run = state.runs.find((r) => r.messageId === message.id);
  /* What it is doing now: its latest tool step, as the run card says it in Simple mode. */
  const detail = run ? state.runDetails[run.id] : undefined;
  const latest = detail ? [...detail.steps].reverse().find((s) => s.kind === 'tool') : undefined;
  const plain = latest ? stepLabel(latest.summary, detail?.toolCalls.find((t) => t.stepId === latest.id)) : null;
  const doing = plain && !plain.startsWith('Used ') ? `${plain}…` : null;
  const status = partStatus(message, run, doing);
  const orb = orbForRun(run);
  const readable = body.trim().length > 0;

  return (
    <li className={`team-part is-${status.tone}${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="team-part__row"
        onClick={() => setOpen((o) => !o)}
        disabled={!readable}
        aria-expanded={readable ? open : undefined}
        title={readable ? (open ? 'Fold it away' : `Read ${bot ? `${bot.name}’s` : 'their'} part`) : undefined}
      >
        <span className="team-part__chev" aria-hidden="true">
          {readable ? open ? <ChevronDown /> : <ChevronRight /> : null}
        </span>
        <BotSigil id={bot?.id} name={bot?.name} size={18} />
        <span className="team-part__who">{bot?.name ?? 'A teammate'}</span>
        <span className="team-part__status">
          {orb ? <LiveOrb state={orb} size={10} seedId={run?.id} /> : null}
          {status.label}
        </span>
      </button>
      {open && readable ? <div className="team-part__body prose" dangerouslySetInnerHTML={{ __html: html }} /> : null}
      {/* A part that asked the person on a card: answerable here, since the part is not in the flow (review fix). */}
      {message.ask ? (
        <div className="team-part__ask">
          <AskCard message={message} />
        </div>
      ) : null}
    </li>
  );
}
