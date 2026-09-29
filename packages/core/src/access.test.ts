import { describe, expect, it } from 'vitest';
import { approveRefusal, personNameProblem, samePerson } from './access.js';

describe('who may approve on a shared server', () => {
  it('lets the person who started the run approve it', () => {
    expect(approveRefusal('Maaz', { name: 'Maaz', role: 'member' })).toBeNull();
    // Names are compared the way a person reads them.
    expect(approveRefusal('Maaz', { name: 'maaz', role: 'member' })).toBeNull();
  });

  it('refuses anyone else, and says who can', () => {
    expect(approveRefusal('Maaz', { name: 'Ana', role: 'member' })).toBe(
      'Only Maaz can approve this. You can deny it or stop the run.',
    );
  });

  it('refuses an admin too: admins can deny or stop, never approve for someone else', () => {
    expect(approveRefusal('Maaz', { name: 'Owner', role: 'admin' })).toMatch(/^Only Maaz can approve this/);
  });

  it('leaves a run nobody is recorded as starting to an admin', () => {
    expect(approveRefusal(null, { name: 'Owner', role: 'admin' })).toBeNull();
    expect(approveRefusal(undefined, { name: 'Maaz', role: 'member' })).toMatch(/only an admin can approve it/);
  });
});

describe('person names', () => {
  it('accepts ordinary names and refuses empty, long or odd ones', () => {
    expect(personNameProblem('Maaz')).toBeNull();
    expect(personNameProblem('Ana López')).toBeNull();
    expect(personNameProblem('  ')).toMatch(/name/);
    expect(personNameProblem('x'.repeat(33))).toMatch(/32/);
    expect(personNameProblem('<script>')).toMatch(/letters/);
    expect(personNameProblem('-dash')).toMatch(/starting with/);
  });

  it('compares names without case or surrounding space', () => {
    expect(samePerson(' Maaz ', 'maaz')).toBe(true);
    expect(samePerson('Maaz', null)).toBe(false);
  });
});
