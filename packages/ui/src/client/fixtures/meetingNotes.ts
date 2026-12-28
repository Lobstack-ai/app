import type { MeetingAct, MeetingNotes } from '@harness/core';
import { demoEvent } from './ownCalendar.js';
import { demoLetter } from './ownMail.js';

/** Sample mode's Meeting Notes: everyone says yes after a moment, and a call says its own lines. */

const LINES: Array<[who: string, text: string]> = [
  ['Dan Reyes', 'Thanks for joining. First the Leeds depot, then pricing, then the start date.'],
  ['Priya Nair', 'Leeds opened last week. It’s 40 people, and they need the same setup as Chicago.'],
  ['Dan Reyes', 'Then let’s go with one price for both depots.'],
  ['Priya Nair', 'That works for us. Our finance team needs it in writing by Tuesday.'],
  ['Dan Reyes', 'I’ll send the new pricing on Monday.'],
  ['Tom Okafor', 'I can visit Leeds in January to check the network.'],
  ['Priya Nair', 'Good. We agreed on a six-week pilot, starting January 11.'],
  ['Priya Nair', 'I’ll introduce you to our Leeds manager this week.'],
  ['Dan Reyes', 'Perfect. Talk soon.'],
];
let notes: MeetingNotes[] = [];
let n = 0;

export function demoNotes(method: string, p: Record<string, unknown>, nameOf: (botId: string) => string, changed: () => void): unknown {
  const id = String(p['id'] ?? '');
  const put = (change: Partial<MeetingNotes>, which = id): MeetingNotes => {
    notes = notes.map((x) => (x.id === which ? { ...x, ...change } : x));
    setTimeout(changed, 0);
    return notes.find((x) => x.id === which)!;
  };
  const had = notes.find((x) => x.id === id);
  switch (method) {
    case 'notes.list':
      return { notes };
    case 'notes.tell': {
      const eventId = String(p['eventId']);
      const e = demoEvent(eventId)!;
      const made: MeetingNotes = {
        id: eventId, title: e.title, at: e.from.toISOString(), botId: String(p['botId']), botName: nameOf(String(p['botId'])), state: 'told',
        people: e.guests.map((g) => ({ name: g.name, address: g.address, ok: null })), lines: [], since: null, ranMs: 0, busy: false, sum: '', decided: [], todo: [], gone: false, doc: null, sent: false,
      };
      notes = [...notes, made];
      made.people.forEach((g, i) => setTimeout(() => notes.some((x) => x.id === eventId) && put({ people: notes.find((x) => x.id === eventId)!.people.map((x) => (x.address === g.address && x.ok === null ? { ...x, ok: true } : x)) }, eventId), 1_500 + i * 1_100));
      setTimeout(changed, 0);
      return { notes: made };
    }
    case 'notes.answer':
      return { notes: put({ people: had!.people.map((x) => (x.address === p['address'] ? { ...x, ok: p['ok'] === true } : x)) }) };
    case 'notes.act': {
      const act = p['act'] as MeetingAct;
      const ran = had!.ranMs + (had!.since ? Date.now() - new Date(had!.since).getTime() : 0);
      if (act === 'drop' || (act === 'stop' && had!.lines.length === 0)) {
        notes = notes.filter((x) => x.id !== id);
        setTimeout(changed, 0);
        return { notes: null };
      }
      if (act === 'pause') return { notes: put({ state: 'paused', since: null, ranMs: ran }) };
      if (act === 'stop')
        return {
          notes: put({
            state: 'done', since: null, ranMs: ran, sum: 'Two decisions and three things to do, from Dan, Priya and Tom',
            decided: ['Go with one price for both depots', 'A six-week pilot, starting January 11'],
            todo: [['Send the new pricing on Monday', 'Dan Reyes'], ['Visit Leeds in January to check the network', 'Tom Okafor'], ['Introduce you to our Leeds manager this week', 'Priya Nair']].map(([text, who]) => ({ text: text!, who: who!, done: false, givenTo: null })),
          }),
        };
      const live = put({ state: 'live', since: new Date().toISOString() });
      const next = (): void => {
        const now = notes.find((x) => x.id === id);
        const line = now?.state === 'live' ? LINES[now.lines.filter((l) => LINES.some(([, t]) => t === l.text)).length] : undefined;
        if (!line) return;
        put({ lines: [...now!.lines, { who: line[0], text: line[1] }] });
        setTimeout(next, 2_600);
      };
      setTimeout(next, 2_600);
      return { notes: live };
    }
    case 'notes.line':
      return { notes: put({ lines: [...had!.lines, { who: String(p['who']) || 'Dan Reyes', text: String(p['text']) }] }) };
    case 'notes.change': {
      const { id: _id, ...change } = p as { id: string } & Partial<MeetingNotes>;
      return { notes: put(change) };
    }
    case 'notes.save':
      return { notes: put({ doc: { path: `C:\\Users\\dan\\Documents\\${had!.title} notes.md`, name: `${had!.title} notes.md` } }) };
    case 'notes.send': {
      n += 1;
      const first = (x: string): string => x.split(' ')[0]!;
      demoLetter({
        id: `apr_notes_${n}`, botId: had!.botId, intention: `Send the notes to ${had!.people.map((x) => first(x.name)).join(' and ')}`, to: had!.people.map((x) => x.address).join(', '), subject: `Notes from ${had!.title}`,
        body: `Hi ${had!.people.map((x) => first(x.name)).join(' and ')},\n\nHere are the notes from ${had!.title}.\n\n${had!.sum}.\n\nDecided\n${had!.decided.map((x) => `• ${x}`).join('\n')}\n\nTo do\n${had!.todo.map((x) => `• ${first(x.who)}: ${x.text}`).join('\n')}\n\nDan`,
      });
      return { notes: put({ sent: true }) };
    }
    default:
      throw new Error(`No sample answer for ${method}`);
  }
}
