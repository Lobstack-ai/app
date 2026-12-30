import { useSyncExternalStore } from 'react';
import type { CalendarEvent, MeetingAct, MeetingNotes } from '@harness/core';
import type { Actions } from '../state/app.js';
import { RecordingFailed, startRecording } from '../lib/record.js';
import { TranscriptionFailed, transcribe } from '../lib/transcribe.js';
import { prepareEars } from '../lib/speech.js';
import { untilPause } from './lob/voiceNow.js';

/**
 * Meeting Notes, for every window that shows them: on the event, in the small
 * bar while a call is on, and written up afterwards. What was said and who
 * said yes is the service's (server calendar/notes.ts).
 */
export type NotesSheet = { kind: 'ask'; event: CalendarEvent } | { kind: 'done'; id: string } | null;
interface Now {
  notes: MeetingNotes[];
  sheet: NotesSheet;
  /** Turning this computer's microphone into words. */
  hears: boolean;
}
let now: Now = { notes: [], sheet: null, hears: false };
const heard = new Set<() => void>();
const set = (change: Partial<Now>): void => {
  now = { ...now, ...change };
  heard.forEach((h) => h());
};
const hear = (h: () => void): (() => void) => {
  heard.add(h);
  return () => heard.delete(h);
};
export const useMeetings = (): Now => useSyncExternalStore(hear, () => now, () => now);

let actions: Actions | null = null;
/** Read them now and whenever a calendar changes. One of these is up with the desktop. */
export function keepMeetings(a: Actions): () => void {
  actions = a;
  const read = (): void => void a.transport.request('notes.list', {}).then((r) => set({ notes: r.notes }), () => undefined);
  read();
  const off = a.transport.on('calendar.changed', read);
  return () => {
    off();
    deafen();
  };
}
const put = (n: MeetingNotes | null, id: string): void => set({ notes: n ? (now.notes.some((x) => x.id === id) ? now.notes.map((x) => (x.id === id ? n : x)) : [...now.notes, n]) : now.notes.filter((x) => x.id !== id) });
/** Do it, and say what the service said when it won't. */
async function ask(id: string, work: () => Promise<{ notes: MeetingNotes | null }> | undefined): Promise<MeetingNotes | null | undefined> {
  try {
    const got = await work();
    if (!got) return undefined;
    put(got.notes, id);
    return got.notes;
  } catch (err) {
    actions?.store.toast('warn', (err instanceof Error ? err.message : String(err)).replace(/\.$/, ''));
    return undefined;
  }
}

export const meetings = {
  open: (sheet: NotesSheet): void => set({ sheet }),
  tell: (event: CalendarEvent, botId: string, message: string) => ask(event.id, () => actions?.transport.request('notes.tell', { eventId: event.id, botId, message })),
  answer: (id: string, address: string, ok: boolean) => ask(id, () => actions?.transport.request('notes.answer', { id, address, ok })),
  async act(id: string, act: MeetingAct): Promise<void> {
    if (act !== 'start' && act !== 'go') deafen();
    const had = now.notes.find((n) => n.id === id);
    const got = await ask(id, () => actions?.transport.request('notes.act', { id, act }));
    if (act !== 'stop') return;
    if (got) set({ sheet: { kind: 'done', id } });
    else if (got === null && had) actions?.store.toast('info', 'Nothing was said, so there are no notes');
  },
  line: (id: string, who: string, text: string) => ask(id, () => actions?.transport.request('notes.line', { id, who, text })),
  change: (id: string, change: Partial<Pick<MeetingNotes, 'lines' | 'decided' | 'todo' | 'gone'>>) => ask(id, () => actions?.transport.request('notes.change', { id, ...change })),
  save: (id: string) => ask(id, () => actions?.transport.request('notes.save', { id })),
  send: (id: string) => ask(id, () => actions?.transport.request('notes.send', { id })),
  /** The microphone, on or off. Each time somebody pauses, what they said becomes a line; the sound is dropped. */
  mic(id: string, who: string): void {
    if (now.hears) deafen();
    else void listen(id, who);
  },
};

/* ---------------- listening, on this computer only ---------------- */

const LONGEST_MS = 20_000;
let ear = 0;
let stopEar: (() => void) | null = null;
function deafen(): void {
  ear += 1;
  stopEar?.();
  stopEar = null;
  if (now.hears) set({ hears: false });
}
async function listen(id: string, who: string): Promise<void> {
  const mine = ++ear;
  set({ hears: true });
  try {
    let told = false;
    await prepareEars(() => {
      if (!told) actions?.store.toast('info', 'Getting ready to listen. The first time takes a minute');
      told = true;
    });
  } catch (err) {
    if (mine !== ear) return;
    deafen();
    actions?.store.toast('warn', err instanceof Error ? err.message : 'Listening couldn’t be set up');
    return;
  }
  while (mine === ear) {
    let rec: Awaited<ReturnType<typeof startRecording>>;
    try {
      rec = await startRecording();
    } catch (err) {
      if (mine === ear) deafen();
      actions?.store.toast('warn', err instanceof RecordingFailed ? err.message : 'The microphone couldn’t be used');
      return;
    }
    if (mine !== ear) return rec.cancel();
    let over: () => void = () => undefined;
    const paused = new Promise<void>((done) => (over = done));
    const meter = await untilPause(over, () => undefined);
    const t = setTimeout(over, LONGEST_MS);
    stopEar = over;
    await paused;
    clearTimeout(t);
    meter?.close();
    // What was being said when it was turned off or paused is not kept.
    if (mine !== ear) return rec.cancel();
    void rec
      .stop()
      .then((audio) => transcribe(audio.samples))
      .then((text) => (mine === ear && text.trim() ? meetings.line(id, who, text.trim()) : undefined))
      .catch((err: unknown) => {
        const quiet = (err instanceof RecordingFailed && /too short/i.test(err.message)) || (err instanceof TranscriptionFailed && err.reason === 'no-speech');
        if (quiet || mine !== ear) return;
        deafen();
        actions?.store.toast('warn', err instanceof Error ? err.message : 'What was said couldn’t be written down');
      });
  }
}
