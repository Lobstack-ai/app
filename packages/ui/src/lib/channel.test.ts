import { describe, expect, it } from 'vitest';
import {
  CHANNEL_NAME_MAX,
  bareChannelName,
  checkChannelName,
  displayChannelName,
  membersError,
  normalizeChannelName,
} from './channel.js';

/**
 * The daemon's rule, copied here so a change to it fails loudly.
 *
 * `rpc.ts` does `p.name.trim().replace(/^#/, '')` and rejects only the empty
 * string. Every test below that says "the server would take this" is asserting
 * against this function, not against a memory of the file.
 */
function serverWouldAccept(name: string): boolean {
  return name.trim().replace(/^#/, '').length > 0;
}

describe('normalizeChannelName', () => {
  it('lower-cases and hyphenates, Slack-style', () => {
    expect(normalizeChannelName('Incident Response')).toBe('incident-response');
  });

  it('drops the hash a user types out of habit', () => {
    expect(normalizeChannelName('#eng')).toBe('eng');
    expect(normalizeChannelName('##eng')).toBe('eng');
  });

  it('collapses punctuation and runs of separators into one hyphen', () => {
    expect(normalizeChannelName('  q3 / planning -- 2026  ')).toBe('q3-planning-2026');
  });

  it('never ends or starts with a hyphen', () => {
    expect(normalizeChannelName('-- design --')).toBe('design');
  });

  it('truncates without leaving a trailing hyphen', () => {
    // 47 characters, so the 48th is the hyphen the slice would otherwise keep.
    const long = `${'a'.repeat(47)} tail`;
    const out = normalizeChannelName(long);
    expect(out).toBe('a'.repeat(47));
    expect(out.length).toBeLessThanOrEqual(CHANNEL_NAME_MAX);
  });

  it('is idempotent, so normalizing on every keystroke is safe', () => {
    for (const input of ['Incident Response', '#Eng', 'q3 / planning', '   ']) {
      const once = normalizeChannelName(input);
      expect(normalizeChannelName(once)).toBe(once);
    }
  });

  it('gives back nothing when there is nothing to make a name from', () => {
    expect(normalizeChannelName('   ')).toBe('');
    expect(normalizeChannelName('###')).toBe('');
    expect(normalizeChannelName('!!!')).toBe('');
  });
});

/**
 * The rule that matters: the client is narrower than the daemon, never wider.
 * A name this client offers must be one the daemon takes, or the form accepts
 * something and then shows a server error.
 */
describe('the client rule against the server rule', () => {
  const inputs = [
    'Incident Response',
    '#eng',
    'q3 / planning',
    'design',
    'a'.repeat(80),
    '   spaced   out   ',
  ];

  it('only ever produces names the daemon would accept', () => {
    for (const input of inputs) {
      const check = checkChannelName(input, []);
      if (!check.ok) continue;
      expect(serverWouldAccept(check.name), input).toBe(true);
      // And the daemon's own normalisation is a no-op on it, so what is sent
      // is exactly what gets stored.
      expect(check.name.trim().replace(/^#/, '')).toBe(check.name);
    }
  });

  it('refuses the one thing the daemon also refuses', () => {
    for (const input of ['', '   ', '#', '!!!']) {
      expect(checkChannelName(input, []).ok).toBe(false);
      expect(serverWouldAccept(normalizeChannelName(input))).toBe(false);
    }
  });
});

describe('checkChannelName', () => {
  it('returns the name that will be stored', () => {
    expect(checkChannelName('  Incident Response ', [])).toEqual({
      ok: true,
      name: 'incident-response',
    });
  });

  it('explains an empty name rather than disabling a button silently', () => {
    const check = checkChannelName('  ', []);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.message).toContain('needs a name');
  });

  /*
   * The daemon has no uniqueness rule at all, so two channels called "eng" is
   * a state it will happily create. The rail cannot tell them apart.
   */
  it('refuses a name already taken, however that one is stored', () => {
    const existing = ['#eng', 'ops'];
    for (const attempt of ['eng', '#eng', 'ENG', ' Eng ']) {
      const check = checkChannelName(attempt, existing);
      expect(check.ok, attempt).toBe(false);
      if (!check.ok) expect(check.message).toContain('Eng');
    }
    expect(checkChannelName('design', existing).ok).toBe(true);
  });
});

describe('display', () => {
  it('shows a plain name: no hash, hyphens as spaces, a capital first letter', () => {
    expect(displayChannelName('eng')).toBe('Eng');
    expect(displayChannelName('#eng')).toBe('Eng');
    expect(displayChannelName('sales-leads')).toBe('Sales leads');
    expect(displayChannelName('#')).toBe('Team');
    expect(bareChannelName('#eng')).toBe('eng');
  });
});

describe('membersError', () => {
  /*
   * Fail-closed mention resolution means an empty channel is not "everyone";
   * it is nobody, permanently, since no method deletes a channel.
   */
  it('refuses a channel with nobody in it', () => {
    expect(membersError([])).not.toBeNull();
    expect(membersError([])).toContain('at least one agent');
  });

  it('is happy with one', () => {
    expect(membersError(['bot_a'])).toBeNull();
  });
});
