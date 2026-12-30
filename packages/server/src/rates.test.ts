import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Rates, readEcb } from './rates.js';

const XML = `<gesmes:Envelope><Cube><Cube time='2026-12-24'>${['USD 1.0695', 'JPY 173.21', 'GBP 0.83718', 'CHF 0.9249', 'CAD 1.5362', 'INR 99.3505'].map((x) => `<Cube currency='${x.split(' ')[0]}' rate='${x.split(' ')[1]}'/>`).join('')}</Cube></Cube></gesmes:Envelope>`;
const ok = (): Response => new Response(XML);

describe('what money is worth', () => {
  it('reads the bank’s list and its date, and nothing from a page that is not one', () => {
    expect(readEcb(XML)).toMatchObject({ date: '2026-12-24', rates: { EUR: 1, USD: 1.0695 } });
    expect(readEcb('<html>Sorry</html>')).toBeNull();
  });

  it('asks once for many, keeps it across a restart, and uses the last list when offline', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rates-'));
    let now = 1_000_000;
    const asked = vi.fn(async () => ok());
    const r = new Rates(join(dir, 'r.json'), asked as unknown as typeof fetch, () => now);
    await Promise.all([r.today(), r.today()]);
    await r.today();
    expect(asked).toHaveBeenCalledTimes(1);
    now += 7 * 3_600_000;
    const off = vi.fn(async () => Promise.reject(new Error('offline')));
    const again = new Rates(join(dir, 'r.json'), off as unknown as typeof fetch, () => now);
    expect((await again.today())?.date).toBe('2026-12-24');
    await again.today();
    expect(off).toHaveBeenCalledTimes(1);
    rmSync(dir, { recursive: true, force: true });
  });

  it('has no answer when none was ever read', async () => {
    expect(await new Rates(null, (async () => new Response('', { status: 503 })) as unknown as typeof fetch).today()).toBeNull();
  });
});
