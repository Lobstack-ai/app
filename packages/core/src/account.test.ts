import { describe, expect, it } from 'vitest';
import { cleanDeviceName, desktopPlatform, deviceHeaderValue, headerSafe, parseDeviceHeader, parseDevices, parseMe } from './account.js';

describe('X-Lobstack-Device', () => {
  const info = { kind: 'desktop' as const, platform: 'macos' as const, name: 'Brandon’s MacBook Pro', appVersion: '0.11.28' };

  it('is the contract’s shape, with a curly apostrophe made straight rather than dropped', () => {
    expect(deviceHeaderValue(info)).toBe("kind=desktop; platform=macos; name=Brandon's MacBook Pro; version=0.11.28");
  });

  it('can never carry a line break, a separator or anything outside printable ASCII', () => {
    const v = deviceHeaderValue({ ...info, name: 'Evil\r\nSet-Cookie: x=1; name=spoof\u0000 Mac 東京', appVersion: '1.0\n.0' });
    expect(v).not.toMatch(/[\r\n\u0000]/);
    expect(v).toMatch(/^[\x20-\x7E]*$/);
    expect(parseDeviceHeader(v)).toEqual({ kind: 'desktop', platform: 'macos', name: 'EvilSet-Cookie: x=1, name=spoof Mac', version: '1.0.0' });
  });

  it('caps the name at 80 characters and leaves out a name with nothing printable in it', () => {
    expect(parseDeviceHeader(deviceHeaderValue({ ...info, name: 'M'.repeat(300) })).name).toHaveLength(80);
    expect(deviceHeaderValue({ ...info, name: '東京のMac'.replace('Mac', '') })).toBe('kind=desktop; platform=macos; version=0.11.28');
    expect(headerSafe('  a   b  ', 10)).toBe('a b');
  });

  it('maps the OS to the contract’s desktop platforms', () => {
    expect([desktopPlatform('darwin'), desktopPlatform('win32'), desktopPlatform('linux'), desktopPlatform('freebsd')]).toEqual(['macos', 'windows', 'linux', 'linux']);
  });
});

describe('the site’s answers', () => {
  it('reads /me, and refuses a body that is not one', () => {
    expect(
      parseMe({
        user: { id: 'u1', email: 'b@example.com', name: 'B', avatarUrl: null },
        org: { id: 'o1', name: 'Northwind', plan: 'team' },
        device: { id: 'd1', kind: 'desktop', platform: 'macos', name: 'Mac' },
      }),
    ).toEqual({ userId: 'u1', email: 'b@example.com', name: 'B', avatarUrl: null, org: { id: 'o1', name: 'Northwind' }, plan: 'team', deviceId: 'd1' });
    expect(parseMe({ user: { id: 'u1' }, org: { plan: 'enterprise' } })?.plan).toBe('free');
    expect(parseMe('<html>')).toBeNull();
    expect(parseMe({ error: 'nope' })).toBeNull();
  });

  it('reads /devices as the contract’s bare array or wrapped, dropping rows that are not devices', () => {
    const row = { id: 'd1', kind: 'phone', platform: 'ios', name: 'iPhone', appVersion: '1.0', lastSeenAt: '2026-12-02T10:00:00Z', current: false };
    expect(parseDevices([row, { nope: 1 }])).toEqual([row]);
    expect(parseDevices({ devices: [row] })).toEqual([row]);
    expect(parseDevices([{ id: 'x', kind: 'toaster', platform: 'tv' }])).toEqual([
      { id: 'x', kind: 'desktop', platform: 'web', name: 'Unnamed device', appVersion: null, lastSeenAt: null, current: false },
    ]);
    expect(parseDevices({ error: 'x' })).toBeNull();
  });

  it('tidies a typed name, and refuses an empty or overlong one', () => {
    expect(cleanDeviceName('  Work \t phone ')).toEqual({ ok: true, name: 'Work phone' });
    expect(cleanDeviceName('   ').ok).toBe(false);
    expect(cleanDeviceName('x'.repeat(81)).ok).toBe(false);
  });
});
