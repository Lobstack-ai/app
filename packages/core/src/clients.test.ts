import { describe, expect, it } from 'vitest';
import { billToFor, cleanClientName, clientTagFor } from './clients.js';

/** The Gateway's own pattern (lobstack.ai src/lib/clients.ts). */
const GATEWAY_TAG = /^[a-z0-9][a-z0-9._-]{0,63}$/;

describe('client tags', () => {
  it('folds a name into a tag the Gateway accepts', () => {
    expect(clientTagFor('Acme')).toBe('acme');
    expect(clientTagFor('Acme Corp')).toBe('acme-corp');
    expect(clientTagFor("  O'Brien & Sons  ")).toBe('o-brien-sons');
    expect(clientTagFor('Café Rouge')).toBe('cafe-rouge');
    expect(clientTagFor('client-042')).toBe('client-042');
    expect(clientTagFor('a.b_c')).toBe('a.b_c');
  });

  it('never produces a tag the Gateway would refuse with a 400', () => {
    for (const name of ['-acme-', '...x', 'x'.repeat(200), '__init__', 'Ünïcödé Ltd.', '日本 Co', '9 lives']) {
      const tag = clientTagFor(name);
      if (tag !== null) expect(tag, name).toMatch(GATEWAY_TAG);
    }
  });

  it('is null for no client, and for a name with nothing to tag', () => {
    expect(clientTagFor(null)).toBeNull();
    expect(clientTagFor('')).toBeNull();
    expect(clientTagFor('!!!')).toBeNull();
    expect(clientTagFor('日本')).toBeNull();
  });

  it('refuses a name at the box, not at the first model call', () => {
    expect(cleanClientName('  Acme   Corp ')).toEqual({ ok: true, name: 'Acme Corp' });
    expect(cleanClientName('')).toEqual({ ok: true, name: null });
    expect(cleanClientName(null)).toEqual({ ok: true, name: null });
    expect(cleanClientName('!!!').ok).toBe(false);
    expect(cleanClientName('x'.repeat(61)).ok).toBe(false);
    expect(cleanClientName(42).ok).toBe(false);
  });

  it("uses the bot's own client before the workspace's", () => {
    expect(billToFor({ billTo: 'Globex' }, { billTo: 'Acme' })).toBe('Globex');
    expect(billToFor({ billTo: null }, { billTo: 'Acme' })).toBe('Acme');
    expect(billToFor({ billTo: null }, { billTo: null })).toBeNull();
    expect(billToFor({}, null)).toBeNull();
  });
});
