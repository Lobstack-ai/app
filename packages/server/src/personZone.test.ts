import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { daemonTimeZone, personTimeZone, rememberPersonZone, usePersonZoneFile } from './routines.js';

/*
 * #82: routines a bot makes ran on the daemon's clock until re-saved. The
 * window reports its zone on connect; bot-made routines use it.
 */
describe("the person's time zone", () => {
  it("falls back to this computer's zone until a window has reported one", () => {
    expect(personTimeZone()).toBe(daemonTimeZone());
  });

  it('is the zone the window reported, kept beside the data for the next run', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zone-'));
    usePersonZoneFile(dir);
    const other = daemonTimeZone() === 'Asia/Tokyo' ? 'America/Chicago' : 'Asia/Tokyo';
    rememberPersonZone(other);
    expect(personTimeZone()).toBe(other);
    expect(readFileSync(join(dir, 'person-zone'), 'utf8')).toBe(other);

    // A zone the runtime does not know is not adopted.
    rememberPersonZone('Mars/Olympus_Mons');
    rememberPersonZone(42);
    expect(personTimeZone()).toBe(other);
  });
});
