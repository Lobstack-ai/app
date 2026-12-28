/** Night Light: when it is night here, without asking where here is. */

/** About how far north each zone's cities are, for the length of its days. Others: 40. */
const NORTH: ReadonlyArray<readonly [RegExp, number]> = [
  [/^(Europe\/(Stockholm|Helsinki|Oslo|Tallinn)|Atlantic\/Reykjavik|America\/Anchorage)/, 60],
  [/^Europe\/(Madrid|Rome|Athens|Lisbon|Istanbul)/, 40],
  [/^(Europe|America\/(Edmonton|Winnipeg|Vancouver|Calgary))/, 51],
  [/^(Australia|Pacific\/Auckland|Africa\/(Johannesburg|Maputo)|America\/(Santiago|Argentina|Montevideo))/, -34],
  [/^(America\/(Sao_Paulo|Lima|La_Paz)|Asia\/Jakarta|Africa\/(Luanda|Lusaka))/, -15],
  [/^(Africa|Asia\/(Singapore|Bangkok|Manila|Kuala|Colombo|Ho_Chi|Kolkata|Dubai|Karachi)|America\/(Bogota|Mexico|Caracas|Panama)|Pacific\/Honolulu)/, 17],
];

/** The hours the sun comes up and goes down, on the clock. */
export function sunHours(day: Date, zone = Intl.DateTimeFormat().resolvedOptions().timeZone): { up: number; down: number } {
  const north = NORTH.find(([r]) => r.test(zone))?.[1] ?? 40;
  const n = Math.floor((day.getTime() - new Date(day.getFullYear(), 0, 0).getTime()) / 86_400_000);
  const tilt = -23.44 * Math.cos(((2 * Math.PI) / 365) * (n + 10));
  const rad = Math.PI / 180;
  const half = Math.acos(Math.max(-1, Math.min(1, -Math.tan(north * rad) * Math.tan(tilt * rad)))) / rad / 15;
  /* Summer time puts noon at one. */
  const winter = Math.max(new Date(day.getFullYear(), 0, 1).getTimezoneOffset(), new Date(day.getFullYear(), 6, 1).getTimezoneOffset());
  const noon = day.getTimezoneOffset() < winter ? 13 : 12;
  return { up: noon - half, down: noon + half };
}

export function isNight(when: 'sunset' | 'always' | 'custom', now: Date, zone?: string): boolean {
  if (when === 'always') return true;
  const h = now.getHours() + now.getMinutes() / 60;
  if (when === 'custom') return h >= 21 || h < 7;
  const { up, down } = sunHours(now, zone);
  return h >= down || h < up;
}
