import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CalendarEvent, MeetingNotes } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { handTo } from '../ask.js';
import { keepMeetings, meetings, useMeetings } from '../meetings.js';
import { openFile } from '../openFile.js';
import { G, p } from '../p.js';
import { Btn, Link, Pick, stage } from '../parts.js';
import { rightMenu } from '../shell/Right.js';
import { dayStart, whoIn } from './calendarTime.js';

/** Meeting Notes: on the event, the small bar while a call is on, and what came of it. */

const first = (n: string): string => n.split(/[\s@]/)[0] || n;
const lasted = (ms: number): string => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const ranOf = (n: MeetingNotes): number => n.ranMs + (n.since ? Date.now() - new Date(n.since).getTime() : 0);

/** Who the person is on the event, from their mail account; null when there is none to tell people from. */
function useMyName(): { name: string } | null | undefined {
  const actions = useActions();
  const [me, setMe] = useState<{ name: string } | null | undefined>(undefined);
  useEffect(() => {
    actions.transport.request('mail.accounts', {}).then((r) => setMe(r.accounts[0] ? { name: r.accounts[0].name || r.accounts[0].address } : null), () => setMe(null));
  }, [actions]);
  return me;
}

/* ---------------- on the event ---------------- */

/** What is known about notes for this event, at the foot of what it says. */
export function NotesOnEvent({ event, now }: { event: CalendarEvent; now: Date }): JSX.Element | null {
  const { notes } = useMeetings();
  const people = event.guests.filter((g) => g.answer !== 'out' && g.answer !== 'no');
  const n = notes.find((x) => x.id === event.id);
  if (event.allDay || !event.yours || (!people.length && !n)) return null;
  if (!n)
    return new Date(event.end) < dayStart(now) ? null : (
      <Btn className="mn-go" onClick={() => meetings.open({ kind: 'ask', event })}>
        <G i="doc" s={15} />
        Take Notes…
      </Btn>
    );
  if (n.state === 'done')
    return (
      <Btn className="mn-go" onClick={() => meetings.open({ kind: 'done', id: n.id })}>
        <G i="doc" s={15} />
        Open Notes
      </Btn>
    );
  if (n.state !== 'told')
    return (
      <div className={p('mn-s')}>
        <BotSigil id={n.botId} name={n.botName} size={20} />
        <span className={p('grow')}>{n.botName} is taking notes</span>
        <Link onClick={() => void meetings.act(n.id, 'stop')}>Stop</Link>
      </div>
    );
  const no = n.people.find((x) => x.ok === false);
  const wait = n.people.filter((x) => x.ok === null);
  return (
    <>
      <div className={p('mn-s')}>
        <BotSigil id={n.botId} name={n.botName} size={20} />
        <span className={p('grow')}>{no ? `${first(no.name)} said no, so notes stay off` : wait.length ? `Everyone was told. Waiting for ${whoIn(wait)}` : 'Everyone said it’s okay'}</span>
      </div>
      <div className={p('row g8')}>
        {no ? null : (
          <Btn kind="white" disabled={wait.length > 0} onClick={() => void meetings.act(n.id, 'start')}>
            Start Notes
          </Btn>
        )}
        <Btn kind="ghost" onClick={() => void meetings.act(n.id, 'drop')}>
          {no ? 'Okay' : 'Don’t Take Notes'}
        </Btn>
      </div>
    </>
  );
}

/** What a guest said about notes, in place of whether they are coming. Pressed, it takes what they said out loud. */
export function GuestOnNotes({ id, address }: { id: string; address: string }): JSX.Element | null {
  const { notes } = useMeetings();
  const n = notes.find((x) => x.id === id && x.state === 'told');
  const g = n?.people.find((x) => x.address === address);
  if (!n || !g) return null;
  const said = g.ok === false ? 'Said no' : g.ok ? 'Okay with notes' : 'Told, hasn’t answered';
  return (
    <button
      type="button"
      className="os-mn-said"
      aria-haspopup="menu"
      title="Tell it what they said"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        rightMenu({ x: r.left, y: r.bottom + 4 }, [
          { label: 'They Said Yes', on: g.ok === true, run: () => void meetings.answer(id, address, true) },
          { label: 'They Said No', on: g.ok === false, run: () => void meetings.answer(id, address, false) },
        ]);
      }}
    >
      <small className={p(g.ok === false ? 'amb' : 'muted')}>{said}</small>
    </button>
  );
}

/* ---------------- over the desktop ---------------- */

export function MeetingNotesHost(): JSX.Element | null {
  const actions = useActions();
  const { notes, sheet } = useMeetings();
  useEffect(() => keepMeetings(actions), [actions]);
  const live = notes.find((n) => n.state === 'live' || n.state === 'paused');
  const done = sheet?.kind === 'done' ? notes.find((n) => n.id === sheet.id) : undefined;
  return (
    <>
      {live ? <NotesBar key={live.id} n={live} /> : null}
      {sheet?.kind === 'ask' ? <AskSheet event={sheet.event} /> : done ? <DoneSheet n={done} /> : null}
    </>
  );
}

function NotesBar({ n }: { n: MeetingNotes }): JSX.Element {
  const actions = useActions();
  const { hears } = useMeetings();
  const me = useMyName();
  const on = n.state === 'live';
  const [text, setText] = useState('');
  const [, tick] = useState(0);
  const lines = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!on) return undefined;
    const t = setInterval(() => tick((k) => k + 1), 1000);
    return () => clearInterval(t);
  }, [on]);
  useEffect(() => {
    if (lines.current) lines.current.scrollTop = lines.current.scrollHeight;
  }, [n.lines.length]);
  const who = me?.name ?? 'You';
  const shown = n.lines.slice(-6);
  return createPortal(
    <div id="mn-bar" role="region" aria-label="Taking notes">
      <div className={p('lc-h')}>
        <BotSigil id={n.botId} name={n.botName} size={28} />
        <span className={p('two grow')}>
          <b>{on ? `${n.botName} is taking notes` : 'Notes are paused'}</b>
          <small className={p('muted')}>
            <span className={p('num')}>{lasted(ranOf(n))}</span> · {n.title}
          </small>
        </span>
      </div>
      <div ref={lines} className={p('mn-l')}>
        {shown.length ? (
          shown.map((l, i) => (
            <p key={n.lines.length - shown.length + i} className={p(i === shown.length - 1 && 'nw')}>
              <b>{first(l.who)}</b>
              {l.text}
            </p>
          ))
        ) : (
          <p className={p('muted')}>{on ? 'Nothing said yet' : ''}</p>
        )}
      </div>
      <form
        className={p('mn-f')}
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          void meetings.line(n.id, who, text);
          setText('');
        }}
      >
        <input value={text} placeholder={hears ? 'Listening to you…' : 'Type something that was said'} autoComplete="off" aria-label="Add a line" disabled={!on} onChange={(e) => setText(e.target.value)} />
        <Btn kind={hears ? 'ghost icon on' : 'ghost icon'} aria-pressed={hears} aria-label="Use my microphone" title="Use My Microphone" disabled={!on} onClick={() => meetings.mic(n.id, who)}>
          <G i="mic" s={17} />
        </Btn>
      </form>
      <div className={p('lc-f')}>
        <Btn kind="ghost" onClick={() => void meetings.act(n.id, on ? 'pause' : 'go')}>
          {on ? 'Pause' : 'Go On'}
        </Btn>
        <Btn
          kind="ghost"
          disabled={n.lines.length === 0}
          onClick={() => {
            const was = n.lines;
            void meetings.change(n.id, { lines: was.slice(0, -1) }).then((ok) => ok && actions.store.toast('info', 'Left out. It isn’t kept anywhere', { label: 'Undo', run: () => void meetings.change(n.id, { lines: was }) }));
          }}
        >
          Leave That Out
        </Btn>
        <span className={p('grow')} />
        <Btn kind="white" onClick={() => void meetings.act(n.id, 'stop')}>
          Stop
        </Btn>
      </div>
    </div>,
    stage(),
  );
}

/** The design's sheet over the whole desktop. */
function Over({ onClose, children }: { onClose: () => void; children: React.ReactNode }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.querySelector('#ctxmenu, #tbmenu')) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    globalThis.addEventListener('keydown', esc, true);
    return () => {
      globalThis.removeEventListener('keydown', esc, true);
      before?.focus?.({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div id="mn-sheet">
      <div className={p('st-scrim')} />
      <div ref={box} className={p('pbk-box mn-box')} role="dialog" aria-modal="true" aria-label="Meeting notes" tabIndex={-1}>
        {children}
      </div>
    </div>,
    stage(),
  );
}
const Head = ({ bot, title, sub, onClose }: { bot: { id: string; name: string }; title: string; sub: string; onClose: () => void }): JSX.Element => (
  <div className={p('pbk-h')}>
    <BotSigil id={bot.id} name={bot.name} size={36} />
    <span className={p('two grow')}>
      <b>{title}</b>
      <small className={p('muted')}>{sub}</small>
    </span>
    <Btn kind="ghost icon" aria-label="Close" onClick={onClose}>
      <G i="x" s={16} />
    </Btn>
  </div>
);
const close = (): void => meetings.open(null);
const askWords = (title: string, bot: string): string => `Hi, my agent ${bot} will take written notes in “${title}”. It writes down what’s said and never keeps the sound. If you’d rather it didn’t, just say no and it stays off`;

function AskSheet({ event }: { event: CalendarEvent }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const me = useMyName();
  const bots = state.bots.filter((b) => !b.archived);
  const people = event.guests.filter((g) => g.answer !== 'out' && g.answer !== 'no');
  const [botId, setBotId] = useState(() => (bots.find((b) => /inbox|mail|assist|note/i.test(`${b.name} ${b.role}`)) ?? bots[0])?.id ?? '');
  const bot = bots.find((b) => b.id === botId);
  const [words, setWords] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const said = words ?? askWords(event.title, bot?.name ?? 'an agent');
  return (
    <Over onClose={close}>
      <Head bot={{ id: botId, name: bot?.name ?? '' }} title="Take Notes" sub={event.title} onClose={close} />
      <div className={p('pbk-m sw-in')}>
        <div className={p('sho-row')}>
          <span className={p('grow')}>Who takes them</span>
          <Pick
            label="Agent"
            value={botId}
            options={bots.map((b) => [b.id, b.name] as const)}
            onPick={(v) => {
              setBotId(v);
              setWords(null);
            }}
          />
        </div>
        <label className={p('mn-ms')}>
          <span>Everyone gets this first</span>
          <textarea rows={3} value={said} onChange={(e) => setWords(e.target.value)} />
        </label>
        <div className={p('sho-row')}>
          <span className={p('two grow')}>
            <span>It can’t start until everyone says okay</span>
            <small className={p('muted')}>One no keeps it off. {whoIn(people)} will be asked{me === null ? ', once you add your email' : ', by email from you'}</small>
          </span>
        </div>
        <div className={p('sho-row')}>
          <span className={p('two grow')}>
            <span>Only words are kept</span>
            <small className={p('muted')}>The sound is never saved, and you can leave anything out</small>
          </span>
        </div>
      </div>
      <div className={p('pbk-f')}>
        <span className={p('grow')} />
        <Btn onClick={close}>Cancel</Btn>
        <Btn
          kind="white"
          disabled={busy || !bot || !said.trim()}
          onClick={() => {
            setBusy(true);
            void meetings.tell(event, botId, said).then((ok) => {
              setBusy(false);
              if (!ok) return;
              close();
              actions.store.toast('info', `Told ${whoIn(people)}`);
            });
          }}
        >
          Tell Everyone
        </Btn>
      </div>
    </Over>
  );
}

function DoneSheet({ n }: { n: MeetingNotes }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const me = useMyName();
  const [every, setEvery] = useState(false);
  const mine = (who: string): boolean => me != null && first(who).toLowerCase() === first(me.name).toLowerCase();
  const today = new Date(n.at).toDateString() === new Date().toDateString();
  const day = today ? '' : `${new Date(n.at).toLocaleDateString(undefined, { weekday: 'long' })} · `;
  const give = (i: number, r: DOMRect): void =>
    rightMenu(
      { x: r.left, y: r.bottom + 4 },
      state.bots
        .filter((b) => !b.archived)
        .map((b) => ({
          label: b.name,
          run: () =>
            void handTo(actions, b.id, n.todo[i]!.text).then((ok) => {
              if (ok) void meetings.change(n.id, { todo: n.todo.map((x, k) => (k === i ? { ...x, givenTo: b.name } : x)) });
            }),
        })),
    );
  return (
    <Over onClose={close}>
      <Head bot={{ id: n.botId, name: n.botName }} title={n.title} sub={`${day}${whoIn(n.people)} · ${lasted(n.ranMs)}`} onClose={close} />
      <div className={p('pbk-m')}>
        {n.busy ? (
          <div className={p('mn-w')}>
            <div className={p('lv-sk')}>
              <i />
              <i />
              <i />
            </div>
          </div>
        ) : (
          <>
            <p className={p('mn-sum')}>{n.sum}</p>
            <h4>Decided</h4>
            <div className={p('pbk-g')}>
              {n.decided.map((x, i) => (
                <div key={i} className={p('pbk-r')}>
                  <span className={p('grow')}>{x}</span>
                  <Btn kind="ghost icon" aria-label={`Remove “${x}”`} onClick={() => void meetings.change(n.id, { decided: n.decided.filter((_, k) => k !== i) })}>
                    <G i="x" s={14} />
                  </Btn>
                </div>
              ))}
              {n.decided.length ? null : <div className={p('pbk-r muted')}>Nothing was decided</div>}
            </div>
            <h4>To Do</h4>
            <div className={p('pbk-g')}>
              {n.todo.map((x, i) => (
                <div key={i} className={p('pbk-r')}>
                  <label>
                    <input type="checkbox" checked={x.done} onChange={(e) => void meetings.change(n.id, { todo: n.todo.map((o, k) => (k === i ? { ...o, done: e.target.checked } : o)) })} />
                    <span className={p('two grow')}>
                      <span className={x.done ? p('mn-x') : undefined}>{x.text}</span>
                      <small className={p('muted')}>{x.givenTo ? `Given to ${x.givenTo}` : mine(x.who) ? 'You' : x.who}</small>
                    </span>
                  </label>
                  {x.givenTo || x.done || !mine(x.who) ? null : (
                    <Btn aria-haspopup="menu" onClick={(e) => give(i, e.currentTarget.getBoundingClientRect())}>
                      Give to…
                    </Btn>
                  )}
                </div>
              ))}
              {n.todo.length ? null : <div className={p('pbk-r muted')}>Nobody has anything to do</div>}
            </div>
          </>
        )}
        <details className={p('mn-wd')} open={every} onToggle={(e) => setEvery(e.currentTarget.open)}>
          <summary>{n.gone ? 'The words were deleted' : `Every word, ${n.lines.length} line${n.lines.length === 1 ? '' : 's'}`}</summary>
          {n.gone ? null : (
            <div>
              {n.lines.map((l, i) => (
                <p key={i}>
                  <b>{first(l.who)}</b>
                  <span>{l.text}</span>
                  <Btn kind="ghost icon" aria-label="Delete this line" onClick={() => void meetings.change(n.id, { lines: n.lines.filter((_, k) => k !== i) })}>
                    <G i="x" s={13} />
                  </Btn>
                </p>
              ))}
              <Btn
                onClick={() => {
                  const was = n.lines;
                  void meetings.change(n.id, { lines: [], gone: true }).then((ok) => ok && actions.store.toast('info', 'The words are deleted. The notes stay', { label: 'Undo', run: () => void meetings.change(n.id, { lines: was, gone: false }) }));
                }}
              >
                Delete the Words, Keep the Notes
              </Btn>
            </div>
          )}
        </details>
      </div>
      <div className={p('pbk-f')}>
        <small className={p('muted grow')}>No sound was kept</small>
        <Btn
          disabled={n.busy || n.sent}
          onClick={() =>
            void meetings.send(n.id).then(
              (ok) =>
                ok &&
                actions.store.toast('info', 'Ready to send. It needs your yes', {
                  label: 'Look at It',
                  run: () => {
                    close();
                    actions.setView({ kind: 'approvals' });
                  },
                }),
            )
          }
        >
          {n.sent ? 'Ready in Approvals' : 'Send to Everyone'}
        </Btn>
        <Btn
          kind="white"
          disabled={n.busy}
          onClick={() => {
            if (n.doc) {
              close();
              openFile(n.doc.path);
            } else void meetings.save(n.id).then((x) => x?.doc && actions.store.toast('info', `Saved ${x.doc.name} in Documents`));
          }}
        >
          {n.doc ? 'Open the Doc' : 'Save as a Doc'}
        </Btn>
      </div>
    </Over>
  );
}
