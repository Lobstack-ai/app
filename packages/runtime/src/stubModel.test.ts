import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// @ts-expect-error -- a plain .mjs script, without types
import { dumpName, startStubModel } from '../../../scripts/stub-model.mjs';

/**
 * The stand-in model the receipt checks run agents against
 * (scripts/stub-model.mjs). Its request dump names files itself: nothing
 * a request says reaches a path (CodeQL: uncontrolled data in a path).
 */
describe('the stand-in model’s request dump', () => {
  it('names each file from a fixed list, whatever path was asked for', () => {
    expect(dumpName(3, '/v1/messages')).toBe('3-messages.json');
    expect(dumpName(4, '/v1/chat/completions')).toBe('4-chat.json');
    expect(dumpName(5, '/../../etc/passwd')).toBe('5-other.json');
    expect(dumpName(6, '/v1/..\\..\\x/responses')).toBe('6-responses.json');
  });

  it('writes only inside its folder, even for a request whose path climbs out', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stub-dump-'));
    const prev = process.env.STUB_MODEL_DUMP;
    process.env.STUB_MODEL_DUMP = join(dir, 'dump');
    const stub = await startStubModel();
    try {
      await fetch(`${stub.url}/..%2F..%2Fescaped`, { method: 'POST', body: '{}' });
      await fetch(`${stub.url}/v1/messages`, { method: 'POST', body: '{"messages":[]}' });
      expect(readdirSync(join(dir, 'dump')).sort()).toEqual(['1-other.json', '2-messages.json']);
      expect(readdirSync(dir)).toEqual(['dump']);
    } finally {
      await stub.close();
      if (prev === undefined) delete process.env.STUB_MODEL_DUMP;
      else process.env.STUB_MODEL_DUMP = prev;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
