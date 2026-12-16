import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { base64urlDecode, base64urlEncode } from '../relay/protocol';
import {
  RECEIPT_MAX_CIPHERTEXT_BYTES,
  ReceiptError,
  checkReceiptSnapshot,
  openReceipt,
  receiptKeyFromFragment,
  receiptLink,
  sealReceipt,
  type ReceiptSnapshot,
} from './receipt';

const WS = '0b6f3d2e-9a1c-4f5e-8d7b-112233445566';
const OTHER_WS = '0b6f3d2e-9a1c-4f5e-8d7b-665544332211';

function sampleSnapshot(over: Partial<ReceiptSnapshot> = {}): ReceiptSnapshot {
  return {
    v: 1,
    title: 'Monthly budget',
    intro: 'What Ledger did, what it changed, and who said yes.',
    steps: [
      { title: 'Read your request', detail: 'You asked for a monthly budget with a total.', failed: false, said: null },
      { title: 'Made a spreadsheet', detail: null, failed: false, said: null },
      {
        title: 'Asked to post it to Finance',
        detail: 'Everyone on the Finance team would see it.',
        failed: false,
        said: { text: 'Approved by Brandon · 2:41 PM', yes: true },
      },
    ],
    approvals: [{ state: 'granted', by: 'Brandon', at: '2026-12-15T20:41:00.000Z' }],
    agent: 'Ledger · Finance',
    runtime: 'Lobstack',
    changed: '1 new spreadsheet',
    approvalsLine: '1 asked · 1 approved by Brandon',
    cost: '$0.02',
    time: 'Dec 15, 2:41 PM · 14 seconds',
    ranAt: '2026-12-15T20:41:14.000Z',
    workspace: 'Northwind',
    ...over,
  };
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ReceiptError);
    return (e as ReceiptError).code;
  }
  throw new Error('expected a ReceiptError');
}

describe('sealing a receipt', () => {
  it('round trips', async () => {
    const snap = sampleSnapshot();
    const sealed = await sealReceipt(snap, WS);
    expect(await openReceipt(sealed, sealed.key, WS)).toEqual(snap);
  });

  it('uses a fresh 256-bit key and a 96-bit IV every time', async () => {
    const a = await sealReceipt(sampleSnapshot(), WS);
    const b = await sealReceipt(sampleSnapshot(), WS);
    expect(base64urlDecode(a.key).length).toBe(32);
    expect(base64urlDecode(a.iv).length).toBe(12);
    expect(a.key).not.toBe(b.key);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it('a wrong key does not open it', async () => {
    const sealed = await sealReceipt(sampleSnapshot(), WS);
    const other = await sealReceipt(sampleSnapshot(), WS);
    expect(await code(openReceipt(sealed, other.key, WS))).toBe('open_failed');
  });

  it('a missing or malformed key is refused before anything is tried', async () => {
    const sealed = await sealReceipt(sampleSnapshot(), WS);
    expect(await code(openReceipt(sealed, '', WS))).toBe('bad_key');
    expect(await code(openReceipt(sealed, sealed.key.slice(1), WS))).toBe('bad_key');
  });

  it('a copy moved to another workspace does not open', async () => {
    const sealed = await sealReceipt(sampleSnapshot(), WS);
    expect(await code(openReceipt(sealed, sealed.key, OTHER_WS))).toBe('open_failed');
  });

  it('an altered ciphertext or IV does not open', async () => {
    const sealed = await sealReceipt(sampleSnapshot(), WS);
    const ct = base64urlDecode(sealed.ciphertext);
    ct[0] = (ct[0] as number) ^ 1;
    expect(await code(openReceipt({ ...sealed, ciphertext: base64urlEncode(ct) }, sealed.key, WS))).toBe('open_failed');
    const iv = base64urlDecode(sealed.iv);
    iv[0] = (iv[0] as number) ^ 1;
    expect(await code(openReceipt({ ...sealed, iv: base64urlEncode(iv) }, sealed.key, WS))).toBe('open_failed');
  });

  it('pads, so a short receipt and a slightly longer one are the same size', async () => {
    const a = await sealReceipt(sampleSnapshot({ title: 'A' }), WS);
    const b = await sealReceipt(sampleSnapshot({ title: 'A much longer title for the same run' }), WS);
    expect(a.ciphertext.length).toBe(b.ciphertext.length);
  });

  it('refuses one too big to keep, before anything is sent', async () => {
    const steps = Array.from({ length: 200 }, () => ({ title: 'x'.repeat(2000), detail: 'y'.repeat(2000), failed: false, said: null }));
    expect(await code(sealReceipt(sampleSnapshot({ steps }), WS))).toBe('too_big');
    expect(RECEIPT_MAX_CIPHERTEXT_BYTES).toBe(256 * 1024);
  });
});

describe('the snapshot', () => {
  it('carries no field a receipt does not name', () => {
    expect(() => checkReceiptSnapshot({ ...sampleSnapshot(), argsJson: '{"path":"/etc"}' })).toThrow(ReceiptError);
    const s = sampleSnapshot();
    expect(() => checkReceiptSnapshot({ ...s, steps: [{ ...s.steps[0], resultJson: 'secret' }] })).toThrow(/does not carry: resultJson/);
    expect(() => checkReceiptSnapshot({ ...s, approvals: [{ ...s.approvals[0], intention: 'x' }] })).toThrow(ReceiptError);
  });

  it('returns a fresh object with only the named fields', () => {
    const s = sampleSnapshot();
    const out = checkReceiptSnapshot(s);
    expect(out).toEqual(s);
    expect(out).not.toBe(s);
  });
});

describe('the link', () => {
  it('puts the key in the fragment only', async () => {
    const sealed = await sealReceipt(sampleSnapshot(), WS);
    const link = receiptLink('https://lobstack.ai/', 'AbCdEfGhIjKlMnOpQrStUv', sealed.key);
    expect(link).toBe(`https://lobstack.ai/r/AbCdEfGhIjKlMnOpQrStUv#k=${sealed.key}`);
    const url = new URL(link);
    expect(url.pathname + url.search).not.toContain(sealed.key);
    expect(receiptKeyFromFragment(url.hash)).toBe(sealed.key);
  });

  it('trims any number of trailing slashes from the base, in linear time', async () => {
    const sealed = await sealReceipt(sampleSnapshot(), WS);
    const base = 'https://lobstack.ai' + '/'.repeat(50_000);
    const started = Date.now();
    const link = receiptLink(base, 'AbCdEfGhIjKlMnOpQrStUv', sealed.key);
    expect(Date.now() - started).toBeLessThan(200);
    expect(link).toBe(`https://lobstack.ai/r/AbCdEfGhIjKlMnOpQrStUv#k=${sealed.key}`);
  });

  it('reads no key from a fragment without one', () => {
    expect(receiptKeyFromFragment('')).toBeNull();
    expect(receiptKeyFromFragment('#k=')).toBeNull();
    expect(receiptKeyFromFragment('#k=short')).toBeNull();
  });
});

describe('the copy rule', () => {
  it('receipt.ts imports only the relay protocol and ./crypto, so the website can copy it verbatim', () => {
    const here = fileURLToPath(new URL('.', import.meta.url));
    const src = readFileSync(join(here, 'receipt.ts'), 'utf8');
    const found = [...src.matchAll(/^import[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    expect(found).toEqual(['../relay/protocol', './crypto']);
  });
});
