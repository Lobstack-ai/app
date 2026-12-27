import { describe, expect, it } from 'vitest';
import { jobOf, note, NOTHING, whensFor, type Deed, type MailSeen, type Seen } from './showOnce.js';

const mail: MailSeen = { accountId: 'a', from: { name: 'Figma Billing', address: 'b@figma.example' }, subject: 'Your December receipt 55018', at: '2026-12-20T10:00:00Z', files: 1 };
const other: MailSeen = { ...mail, subject: 'Hello', at: '2026-12-21T10:00:00Z' };
const all = (...d: Deed[]): Seen => d.reduce(note, NOTHING);
const steps = (w: Seen): unknown[] => w.did.map((x) => x.step);
const saved: Deed = { do: 'saved', path: '/d/Downloads/r.pdf', name: 'r.pdf', mail };

describe('what the person did becomes steps', () => {
  it('follows a saved file to where it ends up, and sees how it was named', () => {
    const w = all(saved, { do: 'moved', path: '/d/Downloads/r.pdf', to: '/d/Finance/r.pdf' }, { do: 'moved', path: '/d/Finance/r.pdf', to: '/d/Finance/Figma December.pdf' }, { do: 'filed', to: 'archive', mail });
    expect(steps(w)).toEqual([{ k: 'save', file: 'r.pdf', dir: '/d/Finance', nm: 'sm', lit: 'Figma December' }, { k: 'archive' }]);
    expect(jobOf(w, 'bot')).toMatchObject({ when: 'word', ask: 3, folder: null, mail: { subject: mail.subject } });
  });
  it('unlearns what was undone', () => {
    expect(steps(all(saved, { do: 'filed', to: 'archive', mail }, { do: 'filed', to: 'inbox', mail }, { do: 'trashed', path: '/d/Downloads/r.pdf' }))).toEqual([]);
    expect(steps(all({ do: 'flagged', on: true, mail }, { do: 'flagged', on: false, mail }))).toEqual([]);
    expect(all({ do: 'moved', path: '/d/a.pdf', to: '/e/a.pdf' }, { do: 'moved', path: '/e/a.pdf', to: '/d/a.pdf' })).toEqual(NOTHING);
  });
  it('is about one email or one file, the first', () => {
    expect(steps(all({ do: 'filed', to: 'archive', mail }, { do: 'filed', to: 'trash', mail: other }, { do: 'moved', path: '/d/x', to: '/e/x' }))).toEqual([{ k: 'archive' }]);
    const files = all({ do: 'moved', path: '/d/a.pdf', to: '/e/a.pdf' }, { do: 'moved', path: '/d/b.pdf', to: '/f/b.pdf' }, { do: 'filed', to: 'archive', mail });
    expect(steps(files)).toEqual([{ k: 'move', dir: '/e' }]);
    expect(jobOf(files, 'bot')).toMatchObject({ mail: null, folder: '/d', when: 'pdf' });
  });
  it('does not take a new name alone for a job', () => expect(all({ do: 'moved', path: '/d/a', to: '/d/b' })).toEqual(NOTHING));
  it('always asks when it writes to somebody', () => expect(jobOf(all({ do: 'answered', text: 'Yes', mail: other }), 'b')).toMatchObject({ ask: 99, when: 'att' }));
  it('offers only what the email it was shown on fits', () => {
    expect(whensFor(jobOf(all(saved), 'b'))).toEqual(['word', 'att', 'from', 'one']);
    expect(whensFor(jobOf(all({ do: 'flagged', on: true, mail: { ...other, files: 0 } }), 'b'))).toEqual(['from', 'one']);
  });
});
