import { describe, expect, it } from 'vitest';
import type { Approval, ProgramAsk } from '@harness/core';
import { asCards, doingOf, listTitle, listYes, rowOf } from './programAsk.js';
import { readAsk } from '../desktop/lob/asks.js';

const MAIL = 'an email from ana@oak.example';
const pay = (id: string, who: string, usd: string, list?: ProgramAsk['list'], firstTime = false, extra: object = {}): Approval =>
  ({
    id,
    kind: 'payment',
    state: 'pending',
    intention: 'Pay the usual rent?',
    target: `pay_${id}`,
    detail: `Plan pay_${id}: pay ${usd.slice(1)} USDC to 0x${'b2'.repeat(20)} on Monad testnet, from this agent's wallet 0xabc.\nWhy: ${who}: January rent`,
    detailJson: JSON.stringify({
      cameAfter: `Taken from ${MAIL}: who gets it, how much`,
      cameFrom: [{ what: 'Who gets it', words: MAIL, decides: true }, { what: 'How much', words: MAIL, decides: true }],
      program: { does: `Pay ${who} ${usd}`, says: 'Pay the usual rent?', act: { do: 'pay.send', args: [who, usd, 'January rent'] }, ...(list ? { list } : {}), ...(firstTime ? { firstTime } : {}) },
      ...extra,
    }),
  }) as unknown as Approval;

describe('a program’s request', () => {
  it('leads with what a yes does; each part says where it came from; its own words come last and apart', () => {
    const it = readAsk(pay('1', 'Ben Oak', '$40.00', undefined, true), 'Bills');
    expect(it).toMatchObject({ head: 'Bills wants to pay', title: 'Pay Ben Oak $40.00', amount: null, warn: 'Can’t be undone', pays: true, program: { says: 'Pay the usual rent?' } });
    expect(it.program!.parts).toEqual([
      { label: 'To', value: 'Ben Oak', from: `From ${MAIL}. You haven’t paid them before` },
      { label: 'Amount', value: '$40.00', from: 'From the same email' },
      { label: 'Note', value: 'January rent', from: null },
    ]);
    expect(it.why.join()).not.toContain('Taken from');
    // The address itself is under Details, never lost.
    expect(it.rows[0]![1]).toMatch(/^0xb2/);
  });

  it('keeps the reason a rule asked, without saying twice where it came from', () => {
    const it = readAsk(pay('1', 'Ben', '$1.00', undefined, false, { cameAfter: `Asked because of your rule “Ask me”. Taken from ${MAIL}: who gets it, how much` }), 'Bills');
    expect(it.why).toContain('Asked because of your rule “Ask me”');
  });

  it('an app’s own action keeps every row, and says about each where it came from, or says the rest in a line', () => {
    const args = { name: 'Bug', body: 'x' };
    const a = {
      id: 'x', kind: 'mcp', state: 'pending', intention: 'Run create_issue on github', target: 'create_issue', detail: JSON.stringify(args),
      detailJson: JSON.stringify({ server: 'github', args, cameFrom: [{ what: 'Name', words: 'the file a.txt', decides: true }, { what: 'Labels', words: 'a web page', decides: true }], program: { does: 'Github: create issue', says: null, act: { do: 'github.create_issue', args: [] } } }),
    } as unknown as Approval;
    const it = readAsk(a, 'Triage');
    expect(it.title).toBe('Github: create issue');
    expect(it.program!.parts).toContainEqual({ label: 'Title', value: 'Bug', from: null });
    expect(it.why.join(' ')).toContain('Taken from');
  });

  it('opening an address made from a file says that opening it tells the website', () => {
    const a = { id: 'w', kind: 'url', state: 'pending', intention: 'x', target: 'https://wttr.in/Palos', detail: '', detailJson: JSON.stringify({ cameFrom: [{ what: 'The address', words: 'the file cities.txt', decides: true }], program: { does: 'Open https://wttr.in/Palos', says: null, act: { do: 'web.read', args: ['https://wttr.in/Palos'] } } }) } as unknown as Approval;
    const it = readAsk(a, 'Digest');
    expect([it.head, it.title, it.program!.parts[0]!.from]).toEqual(['Digest wants to open a website', 'Open wttr.in with something from your files', 'It has something from the file cities.txt in it. Opening it tells the website']);
  });
});

describe('several on one card', () => {
  const l = (at: number): ProgramAsk['list'] => ({ id: 'list_1', at, of: 4 });
  const four = [pay('4', 'Slack', '$87.50', l(4)), pay('9', 'Someone', '$5.00'), pay('1', 'Fly.io', '$40.00', l(1)), pay('3', 'Ben Oak', '$900.00', l(3), true), pay('2', 'Figma', '$45.00', l(2))];
  it('is one card where the first of them was, in the order they were asked', () => {
    expect(asCards(four).map((c) => c.map((a) => a.id))).toEqual([['1', '2', '3', '4'], ['9']]);
  });
  it('always says how many and how much, to the cent', () => {
    const all = asCards(four)[0]!.map((a) => doingOf(a)!);
    expect(listTitle(all)).toBe('Pay 4 people, $1,072.50 in all');
    expect(listYes(all, all.filter((x) => !x.firstTime))).toBe('Pay 3, $172.50');
    expect(listYes(all, [])).toBe('Choose at Least One');
    expect(rowOf(all[2]!)).toEqual({ who: 'Ben Oak', end: '$900.00', from: `From ${MAIL}. You haven’t paid them before` });
    expect(listTitle([all[0]!, { ...all[0]! }])).toBe('Make 2 payments, $80.00 in all');
  });
  it('a request no program made is never taken for one', () => {
    expect(doingOf({ detailJson: null })).toBeNull();
    expect(doingOf({ detailJson: JSON.stringify({ args: { program: { act: { do: 'pay.send' } } } }) })).toBeNull();
  });
});
