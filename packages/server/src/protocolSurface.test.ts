import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION } from '@harness/core';
import { handlers } from './rpc.js';

/**
 * The methods a daemon answers, pinned to the protocol number.
 *
 * A window refuses a daemon whose PROTOCOL_VERSION differs and tells the
 * person to restart. That only works if the number moves when the surface
 * does: 0.11.12–0.11.14 added the learning methods without moving it, and a
 * newer window met an older daemon with "Unknown method" instead.
 *
 * If this fails because you added or removed a method: if the number in
 * core/src/protocol.ts has not moved since the last release, bump it; then
 * update protocolSurface.json with the number and the list. Once per release
 * is enough: methods added before the release goes out join the same number.
 * Changing the list after a release without the number is the bug this
 * catches.
 */
const pinned = JSON.parse(readFileSync(new URL('./protocolSurface.json', import.meta.url), 'utf8')) as {
  version: number;
  methods: string[];
};

describe('protocol surface', () => {
  const methods = Object.keys(handlers).sort();
  it('the pinned list belongs to the current protocol number', () => {
    expect(pinned.version, 'protocolSurface.json names a different PROTOCOL_VERSION; update it together with the list').toBe(PROTOCOL_VERSION);
  });
  it('a method added or removed moves the protocol number', () => {
    const added = methods.filter((m) => !pinned.methods.includes(m));
    const removed = pinned.methods.filter((m) => !methods.includes(m));
    expect({ added, removed }, 'the RPC surface changed: bump PROTOCOL_VERSION and update protocolSurface.json').toEqual({ added: [], removed: [] });
  });
});
