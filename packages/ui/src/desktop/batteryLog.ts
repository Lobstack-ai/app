import { kept } from './kept.js';

/** The battery's level at each hour of the last day, noted while LobstackOS is open. `h`: hours since 1970. `c`: charging. */
export const batteryLog = kept('harness.battery', { hours: [] as { h: number; p: number; c: boolean }[] });

export function noteBattery(level: number, charging: boolean, at = Date.now()): void {
  const h = Math.floor(at / 3_600_000);
  const { hours } = batteryLog.get();
  if (hours.at(-1)?.h === h) return;
  batteryLog.set({ hours: [...hours.filter((x) => x.h > h - 24 && x.h < h), { h, p: Math.round(level * 100), c: charging }] });
}
