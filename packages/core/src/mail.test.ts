import { describe, expect, it } from 'vitest';
import { isMicrosoftMail } from './mail.js';

describe('Microsoft’s own mail', () => {
  it('is known by its address or its server', () => {
    for (const x of ['a@outlook.com', 'a@Hotmail.co.uk', 'a@live.com', 'a@msn.com', 'a@outlook.fr', 'a@live.com.au', 'smtp.live.com', 'outlook.office365.com', 'imap-mail.outlook.com', 'office365.com'])
      expect([x, isMicrosoftMail(x)]).toEqual([x, true]);
  });
  it('is not anybody else’s', () => {
    for (const x of ['a@gmail.com', 'a@live.example.com', 'a@myoutlook.com', 'a@notoffice365.com', '', 'a@', 'live']) expect([x, isMicrosoftMail(x)]).toEqual([x, false]);
  });
  it('answers a long address at once', () => {
    const at = Date.now();
    expect(isMicrosoftMail(`msn.${'.msn.'.repeat(50_000)}x.y`)).toBe(false);
    expect(Date.now() - at).toBeLessThan(500);
  });
});
