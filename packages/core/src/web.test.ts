import { describe, expect, it } from 'vitest';
import { readAddress } from './web.js';

const url = (raw: string): string => {
  const got = readAddress(raw, 'duckduckgo');
  return got.kind === 'no' ? `no: ${got.why}` : `${got.kind} ${got.url}`;
};

describe('what somebody typed in the address bar', () => {
  it('opens what reads as an address', () => {
    expect(url('lobstack.ai')).toBe('open https://lobstack.ai/');
    expect(url('  https://example.com/a?b=c#d ')).toBe('open https://example.com/a?b=c#d');
    expect(url('http://example.com')).toBe('open http://example.com/');
    expect(url('example.co.uk/plants?x=1')).toBe('open https://example.co.uk/plants?x=1');
    expect(url('localhost:5173/app')).toBe('open http://localhost:5173/app');
    expect(url('192.168.1.10')).toBe('open http://192.168.1.10/');
    expect(url('nas:8080')).toBe('open http://nas:8080/');
  });
  it('says when it added https itself, so a plain http site can be tried next', () => {
    expect(readAddress('example.com', 'google')).toMatchObject({ kind: 'open', guessed: true });
    expect(readAddress('https://example.com', 'google')).toMatchObject({ kind: 'open', guessed: false });
  });
  it('searches for everything else, where the person chose', () => {
    expect(url('lily bulbs')).toBe('search https://duckduckgo.com/?q=lily%20bulbs');
    expect(url('what is example.com')).toContain('search ');
    expect(url('plants')).toContain('search ');
    expect(url('me@example.com')).toContain('search ');
    expect(readAddress('c++ & c#', 'google')).toMatchObject({ kind: 'search', url: expect.stringContaining('c%2B%2B%20%26%20c%23') });
  });
  it('opens nothing that is not a web page', () => {
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'chrome://settings', 'data:text/html,hi', 'view-source:https://a.com']) expect(readAddress(bad, 'google').kind, bad).toBe('no');
    expect(readAddress('   ', 'google').kind).toBe('no');
  });
});
