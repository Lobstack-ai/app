import { describe, expect, it } from 'vitest';
import type { Approval } from '@harness/core';
import { loginIdOf, readableFolder, savedRule, sortLeft, staysOnCard } from './remembered.js';

const card = (over: Partial<Approval>): Approval =>
  ({ id: 'apr_1', botId: 'bot_l', threadId: 'th', runId: 'run', kind: 'files', target: 'file:/Users/sam/Desktop/Q3/plan.docx', state: 'granted', rememberRule: 'folder', intention: '', ...over }) as Approval;

describe('a remembered yes, said on its card (UX 20)', () => {
  it('a folder in the words a person uses', () => {
    expect(readableFolder('/Users/sam/Desktop/Q3')).toBe('Desktop/Q3');
    expect(readableFolder('/home/sam/notes/')).toBe('notes');
    expect(readableFolder('C:\\Users\\sam\\Desktop')).toBe('Desktop');
    expect(readableFolder('/Users/sam')).toBe('your home folder');
    expect(readableFolder('/srv/shared')).toBe('/srv/shared');
  });

  it('“Saved: Ledger can read Desktop/Q3 for you”, kept in Permissions', () => {
    expect(savedRule(card({}), 'Ledger')).toEqual({ kind: 'folder', text: 'Saved: Ledger can read Desktop/Q3 for you', where: 'permissions', folder: '/Users/sam/Desktop/Q3' });
  });

  it('a login is kept in the Vault; a yes for this conversation keeps nothing', () => {
    expect(savedRule(card({ kind: 'login', target: 'login:lgn_1' }), 'Ledger')).toMatchObject({ kind: 'login', where: 'vault' });
    expect(savedRule(card({ kind: 'mcp', target: 'github/create_branch' }), 'Ledger')).toMatchObject({ kind: 'conversation', where: null });
    expect(loginIdOf('login:lgn_1')).toBe('lgn_1');
    expect(loginIdOf('other')).toBeNull();
  });

  it('nothing for a plain yes, a no, or one still waiting', () => {
    expect(savedRule(card({ rememberRule: null }), 'L')).toBeNull();
    expect(savedRule(card({ state: 'denied' }), 'L')).toBeNull();
    expect(savedRule(card({ state: 'pending' }), 'L')).toBeNull();
  });
});

describe('what stays in the inbox once it stops waiting (UX 20)', () => {
  it('an expired card and a remembered yes stay; a plain answer folds away', () => {
    expect(staysOnCard(card({ state: 'expired', rememberRule: null }))).toBe(true);
    expect(staysOnCard(card({}))).toBe(true);
    expect(staysOnCard(card({ rememberRule: null }))).toBe(false);
    expect(staysOnCard(card({ state: 'denied', rememberRule: null }))).toBe(false);
  });

  it('sorts the cards that left: the stayers as they are now, the rest as they were', () => {
    const a = card({ id: 'a', state: 'pending', rememberRule: null });
    const b = card({ id: 'b', state: 'pending', rememberRule: null });
    const c = card({ id: 'c', state: 'pending', rememberRule: null });
    const now: Record<string, Approval> = {
      a: { ...a, state: 'expired', decidedAt: 'x' },
      b: { ...b, state: 'granted' },
      // c: no newer copy yet -- it folds.
    };
    const { fold, stay } = sortLeft([a, b, c], (id) => now[id]);
    expect(stay.map((x) => [x.id, x.state])).toEqual([['a', 'expired']]);
    expect(fold.map((x) => [x.id, x.state])).toEqual([['b', 'pending'], ['c', 'pending']]);
  });
});
