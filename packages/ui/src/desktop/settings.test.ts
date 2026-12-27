import { afterEach, describe, expect, it } from 'vitest';
import { addClip, clips, setClips } from './clips.js';
import { batteryLog, noteBattery } from './batteryLog.js';
import { easePrefs, regionPrefs } from './prefs.js';
import { isNight, sunHours } from './night.js';
import { firstDay } from './os/calendarTime.js';
import { PLACE_OF, placeFor } from './os/SettingsApp.js';
import { landing } from './os/settings/Display.js';
import { PAGES, SIDE, topOf, type PageId } from './os/settings/pages.js';
import { changes } from './os/settings/Update.js';
import { placesFor } from './shell/DeskIcons.js';
import { freePlace, WIDGETS } from './shell/Widgets.js';
import { whereItWorks } from './whereItWorks.js';
import { localeNow, writeFor } from '../lib/region.js';
import { SETTINGS_SECTION_IDS } from '../lib/settingsSections.js';

describe('Settings', () => {
  it('has a page for every older link, and every page is under one in the sidebar', () => {
    for (const id of SETTINGS_SECTION_IDS) expect(PAGES[PLACE_OF[id]], id).toBeDefined();
    for (const [anchor, page] of [['notifications', 'notifications'], ['account', 'accounts'], ['company', 'team'], ['theme', 'look'], ['report', 'privacy'], ['nothing', 'system']] as const) expect(placeFor({ section: 'general', anchor })).toBe(page);
    for (const id of Object.keys(PAGES) as PageId[]) expect(SIDE, id).toContain(topOf(id));
  });

  it('puts a dragged screen against the other one, never over it', () => {
    const still = { x: 0, y: 0, w: 1000, h: 800 };
    expect(landing({ x: 900, y: 50, w: 1000, h: 800 }, still)).toEqual({ x: 1000, y: 50 });
    expect(landing({ x: -700, y: 0, w: 500, h: 800 }, still)).toEqual({ x: -500, y: 0 });
    expect(landing({ x: 100, y: 700, w: 1000, h: 800 }, still)).toEqual({ x: 100, y: 800 });
  });

  it('reads what changed from a release’s own bullets', () => {
    expect(changes('## New\n- **Windows** snap to thirds\n* See [the list](https://x.y)\nwords\n')).toEqual(['Windows snap to thirds', 'See the list']);
    expect(changes(undefined)).toEqual([]);
  });
});

describe('the desktop, as Settings sets it up', () => {
  it('keeps icons where they were put, and fills the rest in order', () => {
    expect(placesFor(['a', 'b', 'c'], { b: [0, 0] }, 2)).toEqual([[0, 1], [0, 0], [1, 0]]);
    /* A shorter screen: a place that is gone is given up. */
    expect(placesFor(['a'], { a: [0, 5] }, 3)).toEqual([[0, 0]]);
  });

  it('never puts a new widget on another', () => {
    const screen = { w: 1440, h: 900 };
    const a = { id: 'clock' as const, ...freePlace('clock', [], screen) };
    const b = freePlace('money', [a], screen);
    expect(b.y >= a.y + WIDGETS.clock.h || b.x + WIDGETS.money.w <= a.x).toBe(true);
  });

  it('knows when it is night', () => {
    expect(isNight('always', new Date(2026, 5, 1, 12))).toBe(true);
    expect(isNight('custom', new Date(2026, 5, 1, 21))).toBe(true);
    expect(isNight('custom', new Date(2026, 5, 1, 7))).toBe(false);
    const june = sunHours(new Date(2026, 5, 21), 'Europe/London');
    const december = sunHours(new Date(2026, 11, 21), 'Europe/London');
    expect(june.down - june.up).toBeGreaterThan(15);
    expect(december.down - december.up).toBeLessThan(9);
    const south = sunHours(new Date(2026, 11, 21), 'Australia/Sydney');
    expect(south.down - south.up).toBeGreaterThan(13);
  });

  it('notes the battery once an hour, for a day', () => {
    const t = Date.UTC(2026, 0, 1);
    for (let i = 0; i < 30; i += 1) noteBattery(0.5, false, t + i * 3_600_000);
    noteBattery(0.9, true, t + 29 * 3_600_000 + 60_000);
    const { hours } = batteryLog.get();
    expect(hours).toHaveLength(24);
    expect(hours.at(-1)).toEqual({ h: Math.floor(t / 3_600_000) + 29, p: 50, c: false });
  });

  it('keeps the last 30 copies and any that are pinned', () => {
    setClips([]);
    addClip('first', 'Mail');
    setClips(clips().map((c) => ({ ...c, pin: true })));
    for (let i = 0; i < 40; i += 1) addClip(`n${i}`, 'Mail');
    addClip('   ', 'Mail');
    expect(clips()).toHaveLength(31);
    expect(clips().at(-1)?.text).toBe('first');
    addClip('n39', 'Files');
    expect(clips()).toHaveLength(31);
  });

  it('shows an agent’s cursor on the window its work belongs to', () => {
    expect(whereItWorks('browser', 'click')).toBe('browser');
    expect(whereItWorks('builtin', 'write_file')).toBe('files');
    expect(whereItWorks('builtin', 'Bash')).toBe('terminal');
    expect(whereItWorks('github', 'list_issues')).toBeNull();
  });
});

describe('where you are', () => {
  afterEach(() => {
    regionPrefs.reset();
    writeFor('');
  });
  it('writes dates the way the region does, and leaves a chosen one alone', () => {
    const day = new Date(2026, 11, 26);
    writeFor('GB');
    expect(localeNow()).toBe('en-GB');
    expect(day.toLocaleDateString()).toBe('26/12/2026');
    expect(day.toLocaleDateString('en-US')).toBe('12/26/2026');
    writeFor('US');
    expect(day.toLocaleDateString()).toBe('12/26/2026');
  });
  it('starts the week on the day that was picked', () => {
    regionPrefs.set({ week: 'mon' });
    expect(firstDay()).toBe(1);
    regionPrefs.set({ week: 'sun' });
    expect(firstDay()).toBe(0);
  });
  it('keeps every other choice when one changes', () => {
    easePrefs.set({ bold: true });
    easePrefs.set({ text: 2 });
    expect(easePrefs.get()).toMatchObject({ bold: true, text: 2 });
    easePrefs.reset();
    expect(easePrefs.get().bold).toBe(false);
  });
});
