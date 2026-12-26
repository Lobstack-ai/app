import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { postText } from '@harness/browser/web';
import { applyApprovalPolicy, type PermissionAsk } from '@harness/core';
import { buildWebSendTool } from './astacWeb.js';

let server: Server | null = null;
afterEach(() => void server?.close());

async function site(answer: (body: string) => { status: number; headers?: Record<string, string>; body?: string }) {
  const got: Array<{ method?: string; type?: string; body: string }> = [];
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d: Buffer) => (body += d.toString()));
    req.on('end', () => {
      got.push({ method: req.method!, type: req.headers['content-type']!, body });
      const a = answer(body);
      res.writeHead(a.status, a.headers).end(a.body ?? '');
    });
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return { got, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/form` };
}
const tool = buildWebSendTool((u, t, c) => postText(u, t, c, { allowPrivate: true }));

describe('web.send!', () => {
  it('posts what was on the card, as JSON when it is', async () => {
    const s = await site(() => ({ status: 200 }));
    expect(await tool.detailFor!({ address: s.url, text: 'Héllo' })).toBe(`To: ${s.url}\n\nHéllo`);
    await tool.handler({ address: s.url, text: 'Héllo' });
    await tool.handler({ address: s.url, text: '{"a":1}' });
    expect(s.got).toEqual([
      { method: 'POST', type: 'text/plain; charset=utf-8', body: 'Héllo' },
      { method: 'POST', type: 'application/json', body: '{"a":1}' },
    ]);
  });

  it('says so when the website refuses it, and never follows it elsewhere', async () => {
    const s = await site((b) => (b === 'go' ? { status: 307, headers: { location: 'https://example.com/' } } : { status: 422, body: 'Name is missing' }));
    await expect(tool.handler({ address: s.url, text: 'x' })).rejects.toThrow('didn’t take it (422). Name is missing');
    await expect(tool.handler({ address: s.url, text: 'go' })).rejects.toThrow('sent somewhere else');
    expect(s.got).toHaveLength(2);
  });

  it('reaches only the public internet, over https', async () => {
    for (const url of ['https://127.0.0.1/', 'https://[::1]/', 'https://localhost/', 'https://169.254.169.254/latest', 'http://example.com/', 'https://a:b@example.com/']) {
      await expect(postText(url, 'x', 'text/plain'), url).rejects.toThrow(/private|https|sign-in/);
    }
  });

  it('asks even on Never ask', () => {
    const ask = { requestId: 'r', kind: tool.kind, intention: '', target: 'https://a.com', detail: '', readOnly: false, irreversible: true, canRememberForSession: true, server: null, args: null } as unknown as PermissionAsk;
    expect(applyApprovalPolicy('auto', ask, new Set(), { unattended: false }).action).toBe('ask');
  });
});
