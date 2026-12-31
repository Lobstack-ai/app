/**
 * Who you are on Lobstack, and which devices are yours (Phase 0 of "Lobstack
 * everywhere", spec `claude/2026-12-02-phase0-accounts-devices-spec.md`).
 *
 * The site owns both answers: `GET /api/v1/me` and `GET /api/v1/devices`,
 * read with the key this computer got from Log In with Lobstack. The daemon
 * keeps the last answer and the window shows it; nothing here is stored.
 *
 * Pure: the wire parsing and the `X-Lobstack-Device` header, shared by the
 * daemon that sends and reads them and the tests that pin them.
 */

export type DeviceKind = 'desktop' | 'phone' | 'cloud' | 'browser';
export type DevicePlatform = 'macos' | 'windows' | 'linux' | 'ios' | 'android' | 'web' | 'cloud';

/** What this app says about the computer it runs on, at sign-in and on every call. */
export interface DeviceInfo {
  kind: 'desktop' | 'cloud';
  platform: 'macos' | 'windows' | 'linux' | 'cloud';
  /** A name the person recognises: "Dan’s MacBook Pro". At most 80 characters. */
  name: string;
  appVersion: string;
}

/** `/api/v1/me`, as the daemon keeps it. */
export interface Account {
  userId: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  org: { id: string; name: string };
  plan: 'free' | 'team';
  /** This computer's row in the device list, once the site has made one. */
  deviceId: string | null;
}

/**
 * The account, and how the daemon came by it.
 *
 *   signed-out   no Lobstack key on this computer
 *   ready        the site answered `/me`
 *   unavailable  the site has no `/me` yet (an older lobstack.ai) or would not
 *                say; everything else works exactly as before
 *   again        there is a key here and the site refuses it: the login ran out
 *                (90 days unused), or it is a pasted key that names nobody
 *   offline      the site could not be reached; the last answer, if any, stays
 */
export interface AccountView {
  status: 'signed-out' | 'ready' | 'unavailable' | 'again' | 'offline';
  account: Account | null;
  /** When the site last answered, ISO. */
  checkedAt: string | null;
}

/** One row of `/api/v1/devices`. */
export interface DeviceView {
  id: string;
  kind: DeviceKind;
  platform: DevicePlatform;
  name: string;
  appVersion: string | null;
  lastSeenAt: string | null;
  /** The device asking: this computer. */
  current: boolean;
}

/** The list, or why there is none to show. */
export interface DevicesList {
  status: AccountView['status'];
  devices: DeviceView[];
}

/** The longest device name the contract stores. */
export const DEVICE_NAME_MAX = 80;
/** What a person may call this computer. A cloud computer's name is no longer than this on lobstack.ai. */
export const COMPUTER_NAME_MAX = 60;

const KINDS: readonly DeviceKind[] = ['desktop', 'phone', 'cloud', 'browser'];
const PLATFORMS: readonly DevicePlatform[] = ['macos', 'windows', 'linux', 'ios', 'android', 'web', 'cloud'];

/** The contract's desktop platform for a Node platform; anything unlisted is "linux", the nearest truth. */
export function desktopPlatform(os: string): DeviceInfo['platform'] {
  if (os === 'darwin') return 'macos';
  if (os === 'win32') return 'windows';
  return 'linux';
}

/**
 * One part of the header, safe to send: printable ASCII only (so no CR or LF
 * can start a header of its own), no `;` (the part separator), spaces folded,
 * at most `max` characters. Curly quotes become straight ones first, because
 * "Dan’s MacBook Pro" is the commonest name there is and dropping the
 * apostrophe would make it "Dans".
 */
export function headerSafe(raw: string, max: number): string {
  return raw
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/;/g, ',')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

/**
 * `X-Lobstack-Device: kind=desktop; platform=macos; name=Dan's MacBook Pro; version=0.11.28`
 *
 * The site creates this computer's device row from it when the key has none
 * yet (a key from before Phase 0). A name with nothing printable left is left
 * out rather than sent empty.
 */
export function deviceHeaderValue(info: DeviceInfo): string {
  const name = headerSafe(info.name, DEVICE_NAME_MAX);
  const version = headerSafe(info.appVersion, 32).replace(/\s/g, '');
  return [`kind=${info.kind}`, `platform=${info.platform}`, ...(name ? [`name=${name}`] : []), ...(version ? [`version=${version}`] : [])].join('; ');
}

/** The header, read back. For the fake site in tests, and the site's own mirror of it. */
export function parseDeviceHeader(raw: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (raw ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at <= 0) continue;
    out[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return out;
}

const str = (v: unknown, max = 200): string => (typeof v === 'string' ? v.slice(0, max) : '');
const strOrNull = (v: unknown, max = 500): string | null => (typeof v === 'string' && v ? v.slice(0, max) : null);

/** `/api/v1/me`'s body, or null when it is not one. */
export function parseMe(body: unknown): Account | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { user?: Record<string, unknown>; org?: Record<string, unknown>; device?: Record<string, unknown> | null };
  const user = b.user;
  if (!user || typeof user !== 'object' || !str(user.id)) return null;
  const org = b.org && typeof b.org === 'object' ? b.org : {};
  return {
    userId: str(user.id),
    email: str(user.email, 320),
    name: str(user.name),
    avatarUrl: strOrNull(user.avatarUrl, 2000),
    org: { id: str(org.id), name: str(org.name) },
    plan: org.plan === 'team' ? 'team' : 'free',
    deviceId: b.device && typeof b.device === 'object' ? strOrNull(b.device.id, 100) : null,
  };
}

/** One `/api/v1/devices` row, or null when it is not one. */
export function parseDevice(raw: unknown): DeviceView | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  if (!str(d.id)) return null;
  return {
    id: str(d.id, 100),
    kind: KINDS.includes(d.kind as DeviceKind) ? (d.kind as DeviceKind) : 'desktop',
    platform: PLATFORMS.includes(d.platform as DevicePlatform) ? (d.platform as DevicePlatform) : 'web',
    name: str(d.name, DEVICE_NAME_MAX) || 'Unnamed device',
    appVersion: strOrNull(d.appVersion, 32),
    lastSeenAt: strOrNull(d.lastSeenAt, 40),
    current: d.current === true,
  };
}

/** `/api/v1/devices`: a bare array per the contract, or `{ devices: [...] }`. */
export function parseDevices(body: unknown): DeviceView[] | null {
  const list = Array.isArray(body) ? body : body && typeof body === 'object' && Array.isArray((body as { devices?: unknown }).devices) ? (body as { devices: unknown[] }).devices : null;
  if (!list) return null;
  return list.map(parseDevice).filter((d): d is DeviceView => d !== null);
}

/** "Mac", "Windows", "iPhone"... for the line under a device's name. */
export function platformLabel(platform: DevicePlatform): string {
  switch (platform) {
    case 'macos':
      return 'macOS';
    case 'windows':
      return 'Windows';
    case 'linux':
      return 'Linux';
    case 'ios':
      return 'iOS';
    case 'android':
      return 'Android';
    case 'cloud':
      return 'Lobstack cloud';
    case 'web':
    default:
      return 'Web';
  }
}

/** A name as typed into Rename, tidied, or the reason it cannot be one. */
export function cleanDeviceName(raw: unknown): { ok: true; name: string } | { ok: false; error: string } {
  const name = typeof raw === 'string' ? raw.replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim() : '';
  if (!name) return { ok: false, error: 'Give the device a name.' };
  if (name.length > DEVICE_NAME_MAX) return { ok: false, error: `Keep it under ${DEVICE_NAME_MAX} characters.` };
  return { ok: true, name };
}
