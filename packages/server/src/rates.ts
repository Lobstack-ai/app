/**
 * What money is worth, from the European Central Bank's own daily list. Read
 * when somebody asks the search box to change one money into another, at most
 * every six hours, and kept with its date. With no connection the last list is
 * used and says its date; with none ever read there is no answer.
 */
import type { MoneyRates } from '@harness/core';
import { readJson, writeJson } from './smallFile.js';

export const ECB = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const FRESH_MS = 6 * 60 * 60_000;
const AGAIN_MS = 5 * 60_000;
const TIMEOUT_MS = 8_000;

export function readEcb(xml: string): MoneyRates | null {
  const date = /<Cube\s+time=['"](\d{4}-\d\d-\d\d)['"]/.exec(xml)?.[1];
  const rates: Record<string, number> = { EUR: 1 };
  for (const m of xml.matchAll(/<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/g)) {
    const rate = Number(m[2]);
    if (Number.isFinite(rate) && rate > 0) rates[m[1]!] = rate;
  }
  return date && Object.keys(rates).length > 5 ? { date, rates, source: 'European Central Bank' } : null;
}

export class Rates {
  private kept: { at: number; list: MoneyRates } | null;
  private tried = -Infinity;
  private asking: Promise<MoneyRates | null> | null = null;

  constructor(
    private readonly file: string | null,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {
    this.kept = readJson(file);
  }

  async today(): Promise<MoneyRates | null> {
    if (this.kept && this.now() - this.kept.at < FRESH_MS) return this.kept.list;
    if (this.now() - this.tried < AGAIN_MS) return this.kept?.list ?? null;
    this.asking ??= this.ask().finally(() => {
      this.asking = null;
    });
    return this.asking;
  }

  private async ask(): Promise<MoneyRates | null> {
    this.tried = this.now();
    try {
      const res = await this.fetchImpl(ECB, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      const list = res.ok ? readEcb(await res.text()) : null;
      if (list) {
        this.kept = { at: this.now(), list };
        writeJson(this.file, this.kept);
      }
    } catch {
      /* Offline: the last list, with its date, or nothing. */
    }
    return this.kept?.list ?? null;
  }
}
