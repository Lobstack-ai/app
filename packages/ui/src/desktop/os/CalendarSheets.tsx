import { useState } from 'react';
import { CALENDAR_COLORS, CALENDAR_SERVICES, type CalendarEvent, type CalendarEventInput, type CalendarInfo, type CalendarList, type CalendarRepeat, type CalendarService } from '@harness/core';
import { useActions } from '../../state/app.js';
import { openUrl } from '../../lib/openUrl.js';
import { G, p } from '../p.js';
import { Btn, Link, Pick, Toggle } from '../parts.js';
import { REPEATS, addDays, clockOf, dayShort, dayStart, dayText, lengthOf, remindOptions, sameDay, wallText, zoneHere } from './calendarTime.js';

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
}

export function EventSheet({ draft, calendars, now, clash, onSave, onDelete, onClose }: { draft: Draft; calendars: readonly CalendarInfo[]; now: Date; clash: (day: Date, h: number, l: number, not: string | null) => string | null; onSave: (input: CalendarEventInput) => Promise<boolean>; onDelete: () => void; onClose: () => void }): JSX.Element {
  const e = draft.event;
  const [x, setX] = useState(draft);
  const [repeat, setRepeat] = useState<CalendarRepeat | 'keep'>(e ? (e.repeat ?? 'keep') : '');
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Draft>): void => setX((had) => ({ ...had, ...patch }));
  const busyWith = x.allDay ? null : clash(x.day, x.h, x.l, e?.id ?? null);
  const only = Boolean(e?.repeats) && !all;
  const save = async (): Promise<void> => {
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
    });
    if (!ok) setBusy(false);
  };
  const repeats: Array<readonly [CalendarRepeat | 'keep', string]> = [...(e && e.repeat === null ? [['keep', e.repeatText || 'As It Is'] as const] : []), ...REPEATS];
  return (
    <div className={p('mr-w')}>
      <div className={p('st-scrim')} onClick={onClose} />
      <form
        className={p('st-sheet cxe')}
        role="dialog"
        aria-label={e ? 'Edit event' : 'New event'}
        onSubmit={(ev) => {
          ev.preventDefault();
          void save();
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
              {only ? <Pick label="Repeats" value="this" options={[['this', 'Just This One']]} onPick={() => undefined} disabled /> : <Pick label="Repeats" value={repeat} options={repeats} onPick={setRepeat} />}
            </div>
            <div className={p('fld')}>
              <span>Calendar</span>
              <Pick label="Calendar" value={x.calendarId} disabled={only} options={calendars.filter((c) => !c.readOnly).map((c) => [c.id, c.name] as const)} onPick={(calendarId) => set({ calendarId })} />
            </div>
            <div className={p('fld')}>
              <span>Reminder</span>
              <Pick label="Reminder" value={x.remind === null ? '' : String(x.remind)} options={remindOptions(draft.remind)} onPick={(v) => set({ remind: v === '' ? null : Number(v) })} />
            </div>
          </div>
          <div className={p('cxe-tg')}>
            <span className={p('grow')}>All Day</span>
            <Toggle label="All day" on={x.allDay} onChange={(allDay) => set({ allDay })} />
          </div>
          <label className={p('fld')}>
            <span>Place</span>
            <input value={x.place} placeholder="Address, room or video link" autoComplete="off" onChange={(ev) => set({ place: ev.target.value })} />
          </label>
          <label className={p('fld')}>
            <span>Notes</span>
            <textarea rows={3} value={x.notes} placeholder="Anything to remember" onChange={(ev) => set({ notes: ev.target.value })} />
          </label>
          {e && e.guests.length > 0 ? <small className={p('muted cxe-n')}>{e.guests.length === 1 ? 'One person was' : `${e.guests.length} people were`} invited from another calendar app. Lobstack doesn’t send them changes; your calendar provider may</small> : null}
        </div>
        {e?.repeats ? (
          <div className={p('cxe-rep')}>
            <span className={p('grow')}>This event repeats</span>
            <span className={p('cx-seg')}>
              {([false, true] as const).map((v) => (
                <button key={String(v)} type="button" className={p(all === v && 'on')} aria-pressed={all === v} onClick={() => setAll(v)}>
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
          <Btn onClick={onClose}>Cancel</Btn>
          <button type="submit" className={p('btn white')} disabled={busy}>
            {busy ? 'Saving…' : e ? 'Save' : 'Add'}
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
