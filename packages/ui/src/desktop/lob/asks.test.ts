import { describe, expect, it } from 'vitest';
import type { Approval } from '@harness/core';
import { factsIn, plain, readAsk } from './asks.js';

const ask = (o: Partial<Approval>, detail: Record<string, unknown> = {}): Approval =>
  ({ id: 'a', kind: 'mcp', intention: 'Do it', target: 'x/y', detail: '', state: 'pending', detailJson: JSON.stringify(detail), irreversible: null, ...o }) as Approval;

describe('a request for your yes, on the design’s card', () => {
  it('leads an email with who it goes to, and offers its words for changing only when the service does', () => {
    const args = { to: 'priya@acme.example', subject: 'Thursday', body: 'Hi Priya', from: 'me@northwind.example' };
    const a = readAsk(ask({ target: 'resend/send-email', detail: JSON.stringify(args), intention: 'Send the agenda', irreversible: true }, { args, edit: { subject: 'subject', body: 'body' } }), 'Pipeline');
    expect(a).toMatchObject({ icon: 'mail', head: 'Email to priya@acme.example · sends as you', title: 'Thursday', words: 'Hi Priya', warn: 'Can’t be undone', edit: { body: 'body' }, rows: [['From', 'me@northwind.example']] });
    expect(readAsk(ask({ target: 'resend/send-email', detail: JSON.stringify(args) }, { args }), 'Pipeline').edit).toBeNull();
  });
  it('says a payment as an amount, and that it moves money', () => {
    const a = readAsk(ask({ kind: 'payment', target: 'wallet', intention: 'Pay for hosting', detail: 'To: Fly.io\nThis will pay 412.00 USDC to 0x1' }), 'Ledger');
    expect(a).toMatchObject({ head: 'Ledger wants to pay', amount: '$412.00', warn: 'Moves money', next: null });
    expect(a.rows).toEqual([['To', 'Fly.io'], ['Why', 'Pay for hosting']]);
  });
  it('says who a wallet pays, from where and why', () => {
    const to = '0x00000000000000000000000000000000000000b2';
    const detail = `Plan pay_1: pay 0.75 USDC to ${to} on Monad testnet, from this agent's wallet 0xabc.\nSimulated on Monad testnet: succeeds.\nWhy: Invoice 12\nRules: ${to} is new, or asks for more than before, so it needs a yes.`;
    const a = readAsk(ask({ kind: 'payment', target: 'pay_1', intention: 'Send a payment', detail }), 'Biller');
    expect(a.rows).toEqual([['To', to], ['From', 'Biller’s wallet, on Monad testnet'], ['Why', 'Invoice 12']]);
    expect(a.why[0]).toBe('This address is new, or asks for more than before');
  });
  it('keeps a command and a change as they are', () => {
    expect(readAsk(ask({ kind: 'shell', detail: '$ npm test' }), 'Codex')).toMatchObject({ words: 'npm test', code: 'command' });
    expect(readAsk(ask({ kind: 'write', target: 'a.ts', detail: '-1\n+2' }), 'Codex')).toMatchObject({ head: 'Codex wants to change a.ts', code: 'change' });
  });
  it('never offers a standing yes where the service would not keep one', () => {
    expect(readAsk(ask({ kind: 'shell' }, { canRememberForSession: false }), 'Codex').next).toBeNull();
    expect(readAsk(ask({ kind: 'shell' }, {}), 'Codex').next).not.toBeNull();
  });
  it('leads a picture or a video with what was asked for, then who makes it and the cost', () => {
    const detail = 'Made by: Google Gemini\nCost: about $0.42\nShape: Wide\nLength: 6 seconds\nAsked for: Waves at dawn';
    const video = readAsk(ask({ kind: 'custom_tool', target: 'make_video:googlegemini', intention: 'A video', detail }, { canRememberForSession: false }), 'Iris');
    expect(video).toMatchObject({ icon: 'image', head: 'Iris wants to make a video', words: 'Waves at dawn', next: null, rows: [['Made by', 'Google Gemini'], ['Cost', 'about $0.42'], ['Shape', 'Wide'], ['Length', '6 seconds']] });
    expect(readAsk(ask({ kind: 'custom_tool', target: 'make_image:x', detail }, {}), 'Iris').next).not.toBeNull();
  });
  it('says a setting made of settings in words', () => {
    expect(plain('{"Status":"Draft","Tags":["a","b"]}')).toBe('Status: Draft, Tags: a, b');
    expect(plain('[not json')).toBe('[not json');
    expect(plain('Draft')).toBe('Draft');
  });
  it('splits facts from text', () => {
    expect(factsIn('When: at 9\nIt runs alone.\nPosts to: #ops')).toEqual({ rows: [['When', 'at 9'], ['Posts to', '#ops']], rest: 'It runs alone.' });
  });
});
