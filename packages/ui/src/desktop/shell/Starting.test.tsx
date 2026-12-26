import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BOOT_GIVE_UP_MS } from '../../App.js';
import { Starting, startSays } from './Starting.js';

describe('starting up', () => {
  it('says each part of the start, and never goes back', () => {
    const [a, b, c] = [startSays(false, false), startSays(true, false), startSays(true, true)];
    expect([a[0], b[0], c[0]]).toEqual(['Starting LobstackOS', 'Opening your windows', 'Almost there']);
    expect(a[1]).toBeLessThan(b[1]);
    expect(b[1]).toBeLessThan(c[1]);
  });
  it('stops waiting at fifteen seconds, and says when it takes long', () => {
    expect(BOOT_GIVE_UP_MS).toBe(15_000);
    expect(renderToStaticMarkup(<Starting open={false} ready={false} slow="ws://127.0.0.1:8787" />)).toContain('taking longer than usual');
    expect(renderToStaticMarkup(<Starting open ready={false} slow={null} />)).not.toContain('longer');
  });
});
