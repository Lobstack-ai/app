import { useEffect, useMemo, useRef, useState } from 'react';
import { CALENDAR_COLORS, CALENDAR_SERVICES, type Bot, type CalendarBusy, type CalendarEvent, type CalendarEventInput, type CalendarGuest, type CalendarInfo, type CalendarList, type CalendarRepeat, type CalendarService, type MailAddress } from '@harness/core';
import { useActions } from '../../state/app.js';
import { openUrl } from '../../lib/openUrl.js';
import { Face } from '../faces.js';
import { G, p } from '../p.js';
import { Btn, Link, Pick } from '../parts.js';
import { REPEATS, addDays, clockOf, dayShort, dayStart, dayText, during, freeTimes, lengthOf, remindOptions, sameDay, wallText, whoIn, zoneHere, type Span } from './calendarTime.js';

/** Calendar's forms: the whole event, and adding a calendar. */

export const dayOptions = (at: Date, now: Date, n = 60): Array<[string, string]> => {
  const from = at < dayStart(now) ? at : dayStart(now);
  const days = Array.from({ length: n }, (_, i) => addDays(from, i));
  if (!days.some((d) => sameDay(d, at))) days.push(at);
  return days.map((d) => [dayText(d), dayShort(d, now)]);
};
export const startOptions = (h: number): Array<[string, string]> => {
  const list = Array.from({ length: 96 }, (_, i) => i / 4);
  if (!list.some((x) => Math.abs(x - h) < 1e-6)) list.push(h);
  return list.sort((a, b) => a - b).map((x) => [String(x), clockOf(x)]);
};
export const endOptions = (h: number, l: number): Array<[string, string]> => {
  const list = Array.from({ length: 48 }, (_, i) => (i + 1) / 4);
  if (!list.some((x) => Math.abs(x - l) < 1e-6)) list.push(l);
  return list.sort((a, b) => a - b).map((x) => [String(x), `${clockOf(h + x)} · ${lengthOf(x)}`]);
};
const dayFrom = (s: string): Date => new Date(`${s}T00:00`);

export interface Draft {
  event: CalendarEvent | null;
  title: string;
  day: Date;
  h: number;
  l: number;
  allDay: boolean;
  /** An all-day event's last day. */
  until: Date;
  calendarId: string;
  place: string;
  notes: string;
  remind: number | null;
  guests: CalendarGuest[];
  prep: { botId: string; name: string } | null;
}

export const VIDEO = 'M3.500 7h11v10h-11zM14.500 10.500l6-3v9l-6-3';
/** A room of its own on Jitsi Meet, which anyone can open in a browser. The end of its name can't be guessed. */
export const videoLink = (title: string): string => {
  const name = title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'meeting';
  const secret = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => (b % 32).toString(32)).join('');
  return `meet.jit.si/${name}-${secret}`;
};
const ADDRESS = /^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[^\s@<>"(),;:]+$/;
const spansOf = (b: CalendarBusy, address: string): Span[] | null => b[address]?.map((x) => ({ from: new Date(x.start), to: new Date(x.end) })) ?? null;

export function EventSheet({ draft, calendars, bots, now, taken, clash, onSave, onDelete, onClose }: { draft: Draft; calendars: readonly CalendarInfo[]; bots: readonly Bot[]; now: Date; /** The person's own events for the two weeks from a day, not counting this one. */ taken: (from: Date, not: string | null) => Promise<{ spans: Span[]; whole: Span[] }>; clash: (day: Date, h: number, l: number, not: string | null) => string | null; onSave: (input: CalendarEventInput) => Promise<boolean>; onDelete: () => void; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const ask = actions.transport;
  const e = draft.event;
  const [x, setX] = useState(draft);
  const [repeat, setRepeat] = useState<CalendarRepeat | 'keep'>(e ? (e.repeat ?? 'keep') : '');
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [finding, setFinding] = useState(false);
  const [people, setPeople] = useState<MailAddress[]>([]);
  const [shared, setShared] = useState<CalendarBusy>({});
  const [own, setOwn] = useState<{ spans: Span[]; whole: Span[] }>({ spans: [], whole: [] });
  const [times, setTimes] = useState(false);
  const guestBox = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<Draft>): void => setX((had) => ({ ...had, ...patch }));
  const mine = !e || e.yours;
  const busyWith = x.allDay ? null : clash(x.day, x.h, x.l, e?.id ?? null);
  const only = Boolean(e?.repeats) && !all;

  useEffect(() => {
    ask.request('mail.people', {}).then((r) => setPeople(r.people), () => undefined);
  }, [ask]);
  const sug = people.filter((a) => !x.guests.some((g) => g.address.toLowerCase() === a.address.toLowerCase()) && (!q.trim() || `${a.name} ${a.address}`.toLowerCase().includes(q.trim().toLowerCase()))).slice(0, 4);
  /* When they are busy, from what they share. Asked for whoever is on it, and whoever is offered. */
  const about = [...x.guests, ...(finding ? sug : [])];
  const from = dayStart(x.day);
  useEffect(() => {
    if (about.length === 0) return;
    ask.request('calendar.busy', { people: about.map(({ name, address }) => ({ name: name || address, address })), from: from.toISOString(), to: addDays(from, 15).toISOString() }).then((r) => setShared((had) => ({ ...had, ...r.busy })), () => undefined);
  }, [ask, about.map((g) => g.address).join(), from.getTime()]);
  useEffect(() => {
    let live = true;
    void taken(from, e?.id ?? null).then((r) => live && setOwn(r));
    return () => {
      live = false;
    };
  }, [from.getTime()]);
  const at = { from: new Date(wallText(x.day, x.h)), to: new Date(wallText(x.day, x.h + x.l)) };
  const taking = (address: string): boolean | null => {
    const s = spansOf(shared, address);
    return s ? during(s, at.from, at.to) : null;
  };
  const sees = x.guests.filter((g) => taking(g.address) !== null);
  const taken_ = x.allDay ? [] : x.guests.filter((g) => taking(g.address));
  const free = useMemo(
    () => (x.guests.length && !x.allDay && (taken_.length || times) ? freeTimes(x.day < dayStart(now) ? now : x.day, x.l, [...own.spans, ...x.guests.flatMap((g) => spansOf(shared, g.address) ?? [])], own.whole, now) : []),
    [x.guests, x.allDay, x.day, x.l, shared, own, times, taken_.length, now],
  );

  const add = (g: { name: string; address: string }): void => {
    const had = draft.guests.find((o) => o.address.toLowerCase() === g.address.toLowerCase());
    set({ guests: [...x.guests, had ?? { name: g.name || g.address, address: g.address, answer: 'out' }] });
    setQ('');
    setFinding(false);
    guestBox.current?.focus({ preventScroll: true });
  };
  const onGuestKeys = (ev: React.KeyboardEvent<HTMLInputElement>): void => {
    if (ev.key === 'Escape' && finding) {
      ev.stopPropagation();
      setFinding(false);
    } else if (ev.key === 'Enter' || ev.key === ',') {
      const v = q.trim();
      ev.preventDefault();
      if (!v) return;
      const hit = sug[0];
      if (hit) add(hit);
      else if (ADDRESS.test(v)) add({ name: v, address: v });
      else actions.store.toast('info', 'Type a full email address for someone new');
    } else if (ev.key === 'Backspace' && !q && x.guests.length) {
      set({ guests: x.guests.slice(0, -1) });
      setFinding(false);
    }
  };

  const fresh = x.guests.filter((g) => g.answer === 'out').length;
  const moved = e !== null && (!sameDay(x.day, draft.day) || x.h !== draft.h || x.l !== draft.l || x.allDay !== draft.allDay || x.place.trim() !== draft.place.trim());
  const told = moved && x.guests.some((g) => g.answer !== 'out');
  const tells = mine && (fresh > 0 || told);
  const save = async (send: boolean): Promise<void> => {
    if (busy) return;
    setBusy(true);
    const until = x.until < x.day ? x.day : x.until;
    const ok = await onSave({
      ...(e ? { id: e.id, scope: all || !e.repeats ? 'all' : 'this' } : {}),
      calendarId: x.calendarId,
      title: x.title,
      allDay: x.allDay,
      start: x.allDay ? dayText(x.day) : wallText(x.day, x.h),
      end: x.allDay ? dayText(addDays(until, 1)) : wallText(x.day, x.h + x.l),
      zone: zoneHere(),
      ...(repeat === 'keep' || only ? {} : { repeat }),
      place: x.place,
      notes: x.notes,
      remind: x.remind,
      ...(mine ? { guests: x.guests.map(({ name, address }) => ({ name, address })), prep: x.prep } : {}),
      ...(send && tells ? { send: true } : {}),
    });
    if (!ok) setBusy(false);
  };
  const repeats: Array<readonly [CalendarRepeat | 'keep', string]> = [...(e && e.repeat === null ? [['keep', e.repeatText || 'As It Is'] as const] : []), ...REPEATS];
  const helpers = [...bots.map((b) => [b.id, b.name] as const), ...(x.prep && !bots.some((b) => b.id === x.prep!.botId) ? [[x.prep.botId, x.prep.name] as const] : [])];
  return (
    <div className={p('mr-w')}>
      <div className={p('st-scrim')} onClick={onClose} />
      <form
        className={p('st-sheet cxe')}
        role="dialog"
        aria-label={e ? 'Edit event' : 'New event'}
        onSubmit={(ev) => {
          ev.preventDefault();
          void save(true);
        }}
        onClick={(ev) => {
          if (finding && !(ev.target as Element).closest('[data-guests]')) setFinding(false);
        }}
        onKeyDown={(ev) => {
          if (ev.key !== 'Escape') return;
          ev.stopPropagation();
          onClose();
        }}
      >
        <div className={p('cxe-h')}>
          <input className={p('cx-t')} value={x.title} placeholder="Event name" aria-label="Event name" autoComplete="off" autoFocus onChange={(ev) => set({ title: ev.target.value })} />
          <button type="button" className={p('cx-ib')} aria-label="Close" onClick={onClose}>
            <G i="x" s={16} />
          </button>
        </div>
        <div className={p('cxe-b')}>
          <div className={p('cxe-r3')}>
            <div className={p('fld')}>
              <span>{x.allDay ? 'First day' : 'Day'}</span>
              <Pick
                label={x.allDay ? 'First day' : 'Day'}
                value={dayText(x.day)}
                options={dayOptions(x.day, now)}
                onPick={(v) => {
                  const day = dayFrom(v);
                  set({ day, until: addDays(day, Math.max(0, Math.round((x.until.getTime() - x.day.getTime()) / 86_400_000))) });
                }}
              />
            </div>
            {x.allDay ? (
              <div className={p('fld')}>
                <span>Last day</span>
                <Pick label="Last day" value={dayText(x.until < x.day ? x.day : x.until)} options={dayOptions(x.day, x.day).filter(([v]) => v >= dayText(x.day)).map(([v]) => [v, dayShort(dayFrom(v), now)])} onPick={(v) => set({ until: dayFrom(v) })} />
              </div>
            ) : (
              <>
                <div className={p('fld')}>
                  <span>Starts</span>
                  <Pick label="Starts" value={String(x.h)} options={startOptions(x.h)} onPick={(v) => set({ h: Number(v) })} />
                </div>
                <div className={p('fld')}>
                  <span>Ends</span>
                  <Pick label="Ends" value={String(x.l)} options={endOptions(x.h, x.l)} onPick={(v) => set({ l: Number(v) })} />
                </div>
              </>
            )}
          </div>
          {busyWith ? <small className={p('amb cxe-n')}>You have “{busyWith}” then</small> : null}
          <div className={p('cxe-r3')}>
            <div className={p('fld')}>
              <span>Repeats</span>
              {/* How it repeats, and where it is kept, are true of every one of them. */}
              <Pick
                label="Repeats"
                value={repeat}
                options={repeats}
                onPick={(v) => {
                  setRepeat(v);
                  if (e?.repeats) setAll(true);
                }}
              />
            </div>
            <div className={p('fld')}>
              <span>Calendar</span>
              <Pick
                label="Calendar"
                value={x.calendarId}
                options={calendars.filter((c) => !c.readOnly).map((c) => [c.id, c.name] as const)}
                onPick={(calendarId) => {
                  set({ calendarId });
                  if (e?.repeats) setAll(true);
                }}
              />
            </div>
            <div className={p('fld')}>
              <span>Reminder</span>
              <Pick label="Reminder" value={x.remind === null ? '' : String(x.remind)} options={remindOptions(draft.remind)} onPick={(v) => set({ remind: v === '' ? null : Number(v) })} />
            </div>
          </div>
          <button type="button" className={p('cxe-tg')} role="switch" aria-checked={x.allDay} onClick={() => set({ allDay: !x.allDay })}>
            <span className={p('grow')}>All Day</span>
            <i className={p('toggle', x.allDay && 'on')}>
              <i />
            </i>
          </button>
          {mine ? (
            <div className={p('fld cxe-g')} data-guests>
              <span>Guests</span>
              <div className={p('cxe-gi')}>
                {x.guests.map((g) => (
                  <span key={g.address} className={p('cxe-c')} title={g.address}>
                    <Face name={g.name} size={20} />
                    <span>{g.name}</span>
                    {!x.allDay && taking(g.address) ? <small className={p('amb')}>Busy</small> : null}
                    <button type="button" aria-label={`Remove ${g.name}`} onClick={() => set({ guests: x.guests.filter((o) => o !== g) })}>
                      <G i="x" s={12} />
                    </button>
                  </span>
                ))}
                <input
                  ref={guestBox}
                  value={q}
                  placeholder={x.guests.length ? 'Add another' : 'Name or email'}
                  autoComplete="off"
                  aria-label="Add a guest"
                  onClick={() => setFinding(true)}
                  onChange={(ev) => {
                    setQ(ev.target.value);
                    setFinding(true);
                  }}
                  onKeyDown={onGuestKeys}
                />
              </div>
              {finding && sug.length ? (
                <div className={p('cxe-sg')}>
                  {sug.map((a, i) => {
                    const then = x.allDay ? null : taking(a.address);
                    return (
                      <button key={a.address} type="button" className={p(i === 0 && 'on')} onClick={() => add(a)}>
                        <Face name={a.name || a.address} size={24} />
                        <span className={p('two')}>
                          <span>{a.name || a.address}</span>
                          <small className={p('muted')}>{a.address}</small>
                        </span>
                        {then === null ? null : <small className={p(then ? 'amb' : 'muted')}>{then ? 'Busy then' : 'Free then'}</small>}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : e && e.guests.length > 0 ? (
            <small className={p('muted cxe-n')}>This is someone else’s meeting. What you change here is only on your calendar</small>
          ) : null}
          {taken_.length ? (
            <div className={p('cxe-n')}>
              <small className={p('amb')}>
                {whoIn(taken_)} {taken_.length > 1 ? 'are' : 'is'} busy then.
              </small>{' '}
              <small className={p('muted')}>{sees.length === x.guests.length ? 'Free for everyone:' : 'Free for everyone who shares a calendar:'}</small>
            </div>
          ) : x.guests.length && !x.allDay && mine ? (
            <div className={p('cxe-n')}>
              <small className={p('muted')}>
                {sees.length === x.guests.length
                  ? 'Everyone is free then.'
                  : sees.length
                    ? `${whoIn(sees)} ${sees.length > 1 ? 'are' : 'is'} free then. ${whoIn(x.guests.filter((g) => !sees.includes(g)))} doesn’t share a calendar.`
                    : 'You can’t see when they’re busy.'}
              </small>{' '}
              {times || !sees.length ? null : (
                <button type="button" className={p('link sm')} onClick={() => setTimes(true)}>
                  Other Times
                </button>
              )}
            </div>
          ) : null}
          {free.length ? (
            <div className={p('cxe-ts')}>
              {free.map((f) => (
                <Btn
                  key={`${dayText(f.day)}${f.h}`}
                  onClick={() => {
                    set({ day: f.day, until: f.day, h: f.h });
                    setTimes(false);
                  }}
                >
                  {sameDay(f.day, now) ? 'Today' : `${f.day.toLocaleDateString(undefined, { weekday: 'short' })} ${f.day.getDate()}`}, {clockOf(f.h)}
                </Btn>
              ))}
            </div>
          ) : null}
          <label className={p('fld')}>
            <span>Place</span>
            <span className={p('cxe-pl')}>
              <input value={x.place} placeholder="Address or room" autoComplete="off" onChange={(ev) => set({ place: ev.target.value })} />
              {/^(https?:\/\/)?meet\./i.test(x.place.trim()) ? null : (
                <Btn title="Makes a room on Jitsi Meet that anyone with the link can open" onClick={() => set({ place: videoLink(x.title) })}>
                  <G d={VIDEO} s={15} />
                  Add Video Link
                </Btn>
              )}
            </span>
          </label>
          <label className={p('fld')}>
            <span>Notes</span>
            <textarea rows={3} value={x.notes} placeholder="Anything to remember" onChange={(ev) => set({ notes: ev.target.value })} />
          </label>
          {mine && helpers.length ? (
            <div className={p('fld')}>
              <span>Get ready with</span>
              <Pick label="Get ready with" value={x.prep?.botId ?? ''} options={[['', 'No One'], ...helpers]} onPick={(v) => set({ prep: v ? { botId: v, name: helpers.find(([k]) => k === v)![1] } : null })} />
            </div>
          ) : null}
          {mine && x.prep ? <small className={p('muted cxe-n')}>{x.prep.name} reads your emails with the guests and puts notes here an hour before. It can’t email anyone</small> : null}
        </div>
        {e?.repeats ? (
          <div className={p('cxe-rep')}>
            <span className={p('grow')}>This event repeats</span>
            <span className={p('cx-seg')}>
              {([false, true] as const).map((v) => (
                <button key={String(v)} type="button" className={p(all === v && 'on')} aria-pressed={all === v} onClick={() => {
                    setAll(v);
                    if (v) return;
                    setRepeat(e.repeat ?? 'keep');
                    set({ calendarId: draft.calendarId });
                  }}>
                  {v ? 'Every One' : 'Just This One'}
                </button>
              ))}
            </span>
          </div>
        ) : null}
        <div className={p('cxe-f')}>
          {e ? (
            <Btn kind="ghost" onClick={onDelete}>
              Delete
            </Btn>
          ) : null}
          <span className={p('grow')} />
          {tells ? <Btn disabled={busy} onClick={() => void save(false)}>Save Without Sending</Btn> : <Btn onClick={onClose}>Cancel</Btn>}
          <button type="submit" className={p('btn white')} disabled={busy}>
            {tells ? (fresh ? `Send Invite${fresh > 1 ? 's' : ''}` : 'Save and Send Update') : e ? 'Save' : 'Add'}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ---------------- adding calendars ---------------- */

export type AddKind = 'new' | 'account' | 'link';
const TITLE: Record<AddKind, string> = { new: 'New Calendar', account: 'Add a Calendar Account', link: 'Add a Calendar by Link' };
const SERVICES: ReadonlyArray<readonly [CalendarService, string]> = [['icloud', 'iCloud'], ['fastmail', 'Fastmail'], ['other', 'Other (CalDAV)']];

export function CalendarSheet({ kind, had, onDone, onClose }: { kind: AddKind; /** Change this one's name and colour instead. */ had?: CalendarInfo; onDone: (l: CalendarList) => void; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const ask = actions.transport;
  const [name, setName] = useState(had?.name ?? '');
  const [color, setColor] = useState<string>(had?.color ?? CALENDAR_COLORS[0]);
  const [service, setService] = useState<CalendarService>('icloud');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const known = service === 'other' ? null : CALENDAR_SERVICES[service];
  const ready = had || kind === 'new' ? Boolean(name.trim()) : kind === 'link' ? Boolean(url.trim()) : Boolean(username.trim() && password.trim() && (known || url.trim()));
  const save = async (): Promise<void> => {
    if (busy || !ready) return;
    setBusy(true);
    setProblem(null);
    try {
      onDone(
        await (had
          ? ask.request('calendar.change', { id: had.id, name, color })
          : kind === 'new'
            ? ask.request('calendar.add', { name, color })
            : kind === 'link'
              ? ask.request('calendar.addLink', { url, ...(name.trim() ? { name } : {}) })
              : ask.request('calendar.addAccount', { account: { service, username, password, ...(known ? {} : { url }) } })),
      );
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  const title = had ? 'Calendar' : TITLE[kind];
  return (
    <div className={p('mr-w')}>
      <div className={p('st-scrim')} onClick={onClose} />
      <form
        className={p('st-sheet cxe')}
        role="dialog"
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          onClose();
        }}
      >
        <div className={p('cxe-h')}>
          <b className={p('cx-t')}>{title}</b>
          <button type="button" className={p('cx-ib')} aria-label="Close" onClick={onClose}>
            <G i="x" s={16} />
          </button>
        </div>
        <div className={p('cxe-b')}>
          {kind === 'account' && !had ? (
            <>
              <div className={p('fld')}>
                <span>Where it is</span>
                <Pick label="Where it is" value={service} options={SERVICES} onPick={setService} />
              </div>
              {known ? null : (
                <label className={p('fld')}>
                  <span>Server address</span>
                  <input value={url} placeholder="https://calendar.example.com" spellCheck={false} autoComplete="off" onChange={(e) => setUrl(e.target.value)} />
                </label>
              )}
              <label className={p('fld')}>
                <span>{known ? 'Email address' : 'User name'}</span>
                <input value={username} autoFocus spellCheck={false} autoComplete="off" onChange={(e) => setUsername(e.target.value)} />
              </label>
              <label className={p('fld')}>
                <span>{known ? 'App password' : 'Password'}</span>
                <input type="password" value={password} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />
              </label>
              {known ? (
                <div className={p('cxe-n')}>
                  <small className={p('muted')}>{known.password}.</small>
                  <Link onClick={() => void openUrl(known.help).catch(() => undefined)}>Make One at {known.name}</Link>
                </div>
              ) : null}
              <small className={p('muted cxe-n')}>What you change here changes there. Google and Outlook calendars don’t take passwords: add those by link instead, to see them here</small>
            </>
          ) : null}
          {kind === 'link' && !had ? (
            <>
              <label className={p('fld')}>
                <span>The calendar’s address</span>
                <input value={url} autoFocus placeholder="https://…/basic.ics" spellCheck={false} autoComplete="off" onChange={(e) => setUrl(e.target.value)} />
              </label>
              <small className={p('muted cxe-n')}>In Google Calendar: Settings, your calendar, “Secret address in iCal format”. It shows here and is read again every 15 minutes. You change it where it comes from</small>
            </>
          ) : null}
          {had || kind !== 'account' ? (
            <label className={p('fld')}>
              <span>{kind === 'link' && !had ? 'Name, if you want your own' : 'Name'}</span>
              <input value={name} autoFocus={Boolean(had) || kind === 'new'} autoComplete="off" onChange={(e) => setName(e.target.value)} />
            </label>
          ) : null}
          {had || kind === 'new' ? (
            <div className={p('fld')}>
              <span>Color</span>
              <div className="os-swatches" role="radiogroup" aria-label="Color">
                {[...new Set<string>([color, ...(had ? [had.color] : []), ...CALENDAR_COLORS])].sort().map((c, i) => (
                  <button key={c} type="button" role="radio" aria-checked={c === color} aria-label={`Color ${i + 1}`} style={{ background: c }} onClick={() => setColor(c)}>
                    {c === color ? <G i="check" s={14} w={3} c="#111215" /> : null}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {problem ? (
            <small className={p('cxe-n')} role="alert" style={{ color: 'var(--danger)' }}>
              {problem}
            </small>
          ) : null}
        </div>
        <div className={p('cxe-f')}>
          <span className={p('grow')} />
          <Btn onClick={onClose}>Cancel</Btn>
          <button type="submit" className={p('btn white')} disabled={busy || !ready}>
            {busy ? 'One Moment…' : had ? 'Save' : 'Add'}
          </button>
        </div>
      </form>
    </div>
  );
}
