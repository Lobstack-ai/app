import { describe, expect, it } from 'vitest';
import { parseCloud, type CloudComputer } from '@harness/core';
import { FixtureTransport } from '../../client/fixtures.js';
import { cloudSays } from './cloud.js';

const c: CloudComputer = { id: 'c1', name: 'Office', address: 'quiet-otter-48213.lobstack.cloud', state: 'asleep', paused: null };

describe('Lobstack Cloud', () => {
  it('says how the computer is, and a pause comes before the rest', () => {
    expect([c, { ...c, state: 'new' as const }, { ...c, state: 'broken' as const }, { ...c, state: 'awake' as const, paused: 'cap' as const }].map(cloudSays)).toEqual(['Asleep', 'Being set up', 'Didn’t start', 'Paused at its spending cap']);
  });
  it('is never offered without its price, and takes nothing it does not know', () => {
    expect(parseCloud({ available: true, computer: null, firstCapUsd: 10 })).toBeNull();
    expect(parseCloud({ available: true, computer: { ...c, state: 'melted' } })).toBeNull();
    expect(parseCloud({ available: true, computer: { ...c, key: 'x' } })?.computer).toEqual(c);
    expect(parseCloud({ available: true, computer: null, firstCapUsd: 10, pricePerHour: 0.1, includedHours: 100 })?.offer?.includedHours).toBe(100);
    expect(['hours', 'plan', 'something new', null].map((paused) => parseCloud({ available: true, computer: { ...c, paused } })?.computer?.paused)).toEqual(['hours', 'plan', 'off', null]);
    expect(parseCloud('<html>')).toBeNull();
    expect(parseCloud({ available: false, needsPlan: true, computer: null })?.status).toBe('plan');
  });
  it('one that is made is there to be seen', async () => {
    const t = new FixtureTransport();
    expect((await t.request('cloud.get', {})).offer).toEqual({ pricePerHour: 0.1, capUsd: 10, includedHours: null });
    expect((await t.request('cloud.create', { name: ' Office ' })).computer).toMatchObject({ name: 'Office', state: 'new' });
    expect((await t.request('cloud.get', {})).offer).toBeNull();
  });
});
