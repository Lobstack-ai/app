import { describe, expect, it } from 'vitest';
import { counts, making, readsLikeAJob, says, shownOf, withAsk, type Found } from './rank.js';

const row = (group: Found['group'], id: string): Found => ({ id, group, name: id, note: '' });
const files = [1, 2, 3, 4, 5, 6].map((n) => row('Files', `f${n}`));

describe('the search box', () => {
  it('finds the words that matter, in any order', () => {
    expect(says('Invoice 4021 from Oakline', 'the oakline invoice')).toBe(true);
    expect(says('Invoice 4021', 'oakline invoice')).toBe(false);
    expect(says('Anything', '  ')).toBe(false);
    expect(says('Anything', 'the of')).toBe(false);
  });
  it('shows four of each kind, answers first, and all of one kind when asked', () => {
    const all = [...files, row('Settings', 's'), row('Apps', 'a'), row('Answer', 'x')];
    expect(shownOf(all, 'All').map((r) => r.id)).toEqual(['x', 'a', 'f1', 'f2', 'f3', 'f4', 's']);
    expect(shownOf([row('Settings', 's'), { ...row('Apps', 'a'), weak: true }], 'All').map((r) => r.id)).toEqual(['s', 'a']);
    expect(shownOf(all, 'Files')).toHaveLength(6);
    expect(counts(all)).toMatchObject({ All: 9, Files: 6, Mail: 0, Settings: 1 });
  });
  it('puts asking first for a job or a question, last for a name, and nowhere beside an answer', () => {
    const ask = row('Agents', 'ask');
    expect(readsLikeAJob('Pay the Figma invoice')).toBe(true);
    expect(readsLikeAJob('What’s due this week?')).toBe(true);
    expect(readsLikeAJob('Oakline quote')).toBe(false);
    expect(withAsk(files, ask, true)[0]).toBe(ask);
    expect(withAsk(files, ask, false).at(-1)).toBe(ask);
    expect(withAsk([], ask, false)).toEqual([ask]);
    expect(withAsk([row('Answer', 'x')], ask, true).map((r) => r.id)).toEqual(['x']);
  });
  it('knows when something is to be made', () => {
    expect(making('make me an agent that chases invoices')).toEqual({ what: 'agent', about: 'Chases invoices' });
    expect(making('new workspace for Acme')).toEqual({ what: 'workspace', about: 'Acme' });
    expect(making('agent list')).toBeNull();
  });
});
