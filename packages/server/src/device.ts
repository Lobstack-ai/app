import { execFile } from 'node:child_process';
import { hostname, platform, userInfo } from 'node:os';
import { DEVICE_NAME_MAX, desktopPlatform, deviceHeaderValue, type DeviceInfo } from '@harness/core';
import { friendlyDeviceName } from './engineSignIn.js';

/*
 * THIS COMPUTER, AS LOBSTACK SEES IT.
 *
 * Phase 0 (accounts and devices) gives every device a row on lobstack.ai. The
 * app says what it is twice: as `device` on `/api/device/start`, so the row
 * exists the moment the sign-in is approved, and as `X-Lobstack-Device` on
 * every call it makes with the key, so a key minted before Phase 0 gets its
 * row on the first `/api/v1/me` and every call keeps `last_seen_at` honest.
 *
 * The name is the one a person recognises: on a Mac the Computer Name from
 * Sharing settings ("Dan’s MacBook Pro"), asked once, in the background,
 * with a short timeout. Until it answers -- and wherever it cannot -- the
 * tidied hostname stands in (engineSignIn.ts `friendlyDeviceName`). Nothing
 * waits for it: a sign-in that starts in the first second sends the hostname.
 */

export const DEVICE_HEADER = 'x-lobstack-device';

/** How long `scutil` may take before the hostname is kept. */
const NAME_TIMEOUT_MS = 1500;

export interface ThisDeviceOptions {
  os?: NodeJS.Platform;
  /** The OS's own name for the machine, or null. Default: `scutil --get ComputerName` on macOS. */
  computerName?: () => Promise<string | null>;
  /** The stand-in until (or instead of) that. Default: the tidied hostname. */
  fallbackName?: string;
}

export class ThisDevice {
  private name: string;
  private readonly os: NodeJS.Platform;
  private readonly ask: () => Promise<string | null>;
  private warming: Promise<void> | null = null;
  private cloud = false;

  constructor(
    readonly appVersion: string,
    opts: ThisDeviceOptions = {},
  ) {
    this.os = opts.os ?? platform();
    this.name = opts.fallbackName ?? friendlyDeviceName(undefined, undefined, this.os);
    this.ask = opts.computerName ?? (() => (this.os === 'darwin' ? macComputerName() : Promise.resolve(null)));
  }

  info(): DeviceInfo {
    const what = this.cloud ? ({ kind: 'cloud', platform: 'cloud' } as const) : ({ kind: 'desktop', platform: desktopPlatform(this.os) } as const);
    return { ...what, name: this.name, appVersion: this.appVersion };
  }

  /** A computer in Lobstack Cloud, by the name its person gave it. Its hostname is the host's own. */
  inCloud(name: string): void {
    this.cloud = true;
    this.name = computerNameOrNull(name, '') ?? this.name;
  }

  /** The `X-Lobstack-Device` value, as of now. */
  header(): string {
    return deviceHeaderValue(this.info());
  }

  /** To spread into a request's headers. */
  headers(): Record<string, string> {
    return { [DEVICE_HEADER]: this.header() };
  }

  /** Ask the OS for a better name, once. Never throws, never slower than the timeout. */
  warm(): Promise<void> {
    this.warming ??= this.ask()
      .then((asked) => {
        const name = computerNameOrNull(asked);
        if (name) this.name = name;
      })
      .catch(() => undefined);
    return this.warming;
  }
}

/**
 * A Computer Name fit to show: control characters out, at most the contract's
 * 80 characters. Refused when it carries an `@` or is just the login name --
 * the same two rules the hostname follows -- so an address never goes out as a
 * device name.
 */
export function computerNameOrNull(raw: string | null | undefined, user: string = safeUser()): string | null {
  const name = (raw ?? '').replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim().slice(0, DEVICE_NAME_MAX).trim();
  if (!name || name.includes('@')) return null;
  if (user && name.toLowerCase() === user.trim().toLowerCase()) return null;
  return name;
}

function safeUser(): string {
  try {
    return userInfo().username;
  } catch {
    return '';
  }
}

/** `scutil --get ComputerName`, or null. A fixed binary and fixed arguments: no shell. */
function macComputerName(): Promise<string | null> {
  return new Promise((done) => {
    try {
      execFile('/usr/sbin/scutil', ['--get', 'ComputerName'], { timeout: NAME_TIMEOUT_MS, windowsHide: true }, (err, stdout) => {
        done(err ? null : String(stdout));
      });
    } catch {
      done(null);
    }
  });
}

/*
 * One per daemon, like the logger: `main.ts` sets it with the daemon's
 * version, and every Lobstack client reads it when it builds a request. A
 * test that never sets it gets a dev stand-in, which is a valid header too.
 */
let current: ThisDevice | null = null;

export function thisDevice(): ThisDevice {
  current ??= new ThisDevice('0.0.0-dev', { fallbackName: safeHostName() });
  return current;
}

export function setThisDevice(device: ThisDevice | null): void {
  current = device;
}

function safeHostName(): string {
  try {
    return friendlyDeviceName(hostname());
  } catch {
    return 'This computer';
  }
}

/** The header for a request to Lobstack. */
export function lobstackDeviceHeaders(): Record<string, string> {
  return thisDevice().headers();
}
