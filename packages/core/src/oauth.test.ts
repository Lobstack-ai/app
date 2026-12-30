import { describe, expect, it } from 'vitest';
import { oauthConfirmCode } from './oauth.js';

describe('oauthConfirmCode', () => {
  /* The relay derives the same code from the same hash. This vector is pinned
     in both repositories; if one side changes, sign-in shows two codes. */
  it('matches the relay’s vector', () => {
    expect(oauthConfirmCode('00ff7a1b9c3de45f' + '0'.repeat(48))).toBe('26D-ZK8');
  });

  it('never uses a character that reads as another', () => {
    for (let i = 0; i < 200; i += 1) {
      const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join('');
      expect(oauthConfirmCode(hex)).toMatch(/^[2346789ABCDEFGHJKMNPQRTVWXYZ]{3}-[2346789ABCDEFGHJKMNPQRTVWXYZ]{3}$/);
    }
  });
});
