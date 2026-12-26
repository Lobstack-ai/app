import { describe, expect, it } from 'vitest';
import {
  addSpace, closeApp, closeSpace, DOCK_ROOM, emptyDesk, fitRect, frameOf, frontOf, goToSpace, MAX_SPACES, MIN_H, MIN_W, minimizeApp,
  nudgeApp, openApp, placeApp, pressDock, readDesk, renameSpace, resizeRect, sendToSpace, showDesktop, snapApp, snapAt, stepSpace, toggleFill, winOf,
  type AppId, type Desk,
} from './windows.js';

const area = { w: 1440, h: 868 };
const open = (...apps: AppId[]): Desk => apps.reduce((d, a) => openApp(d, a, area), emptyDesk());

describe('opening and stacking', () => {
  it('opens a window on the screen, and a second one beside it rather than on top', () => {
    const d = open('lobstack', 'agents');
    const [a, b] = d.wins;
    expect(a!.rect.x).toBeGreaterThanOrEqual(0);
    expect(a!.rect.y + a!.rect.h).toBeLessThanOrEqual(area.h - DOCK_ROOM);
    expect([b!.rect.x, b!.rect.y]).not.toEqual([a!.rect.x, a!.rect.y]);
    expect(frontOf(d)?.app).toBe('agents');
  });
  it('gives an app one window, and brings it forward the second time', () => {
    const d = openApp(open('lobstack', 'agents'), 'lobstack', area);
    expect(d.wins).toHaveLength(2);
    expect(frontOf(d)?.app).toBe('lobstack');
  });
  it('changes nothing when the app is already in front', () => {
    const d = open('lobstack');
    expect(openApp(d, 'lobstack', area)).toBe(d);
  });
  it('fits a small screen', () => {
    const small = { w: 900, h: 600 };
    const f = frameOf(openApp(emptyDesk(), 'lobstack', small).wins[0]!, small);
    expect(f.w).toBeLessThanOrEqual(small.w);
    expect(f.h).toBeLessThanOrEqual(small.h - DOCK_ROOM);
  });
  it('the next window comes forward when the front one closes or minimizes', () => {
    expect(frontOf(closeApp(open('lobstack', 'agents'), 'agents'))?.app).toBe('lobstack');
    expect(frontOf(minimizeApp(open('lobstack', 'agents'), 'agents'))?.app).toBe('lobstack');
    expect(frontOf(minimizeApp(open('lobstack'), 'lobstack'))).toBeUndefined();
  });
  it("the dock's button opens, then tucks away, then brings back", () => {
    let d = pressDock(emptyDesk(), 'store', area);
    expect(winOf(d, 'store')?.min).toBe(false);
    d = pressDock(d, 'store', area);
    expect(winOf(d, 'store')?.min).toBe(true);
    d = pressDock(d, 'store', area);
    expect(winOf(d, 'store')?.min).toBe(false);
  });
});

describe('moving, sizing and snapping', () => {
  it('never lets a window go where it cannot be dragged back from', () => {
    for (const [x, y] of [[-5000, -5000], [5000, 5000]] as const) {
      const r = fitRect({ x, y, w: 700, h: 500 }, area);
      expect(r.x + r.w).toBeGreaterThanOrEqual(90);
      expect(r.x).toBeLessThanOrEqual(area.w - 90);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeLessThan(area.h - DOCK_ROOM);
    }
  });
  it('snaps by where the pointer is let go', () => {
    expect(snapAt(2, 400, area)).toBe('left');
    expect(snapAt(1439, 400, area)).toBe('right');
    expect(snapAt(2, 10, area)).toBe('tl');
    expect(snapAt(1439, 860, area)).toBe('br');
    expect(snapAt(700, -4, area)).toBe('max');
    expect(snapAt(700, 300, area)).toBeNull();
  });
  it('two halves sit side by side without touching, and clear the dock', () => {
    const l = frameOf({ rect: { x: 0, y: 0, w: 1, h: 1 }, snap: 'left' }, area);
    const r = frameOf({ rect: { x: 0, y: 0, w: 1, h: 1 }, snap: 'right' }, area);
    expect(l.x + l.w).toBeLessThan(r.x);
    expect(r.x + r.w).toBeLessThanOrEqual(area.w);
    expect(l.y + l.h).toBeLessThanOrEqual(area.h - DOCK_ROOM);
  });
  it('a filled or snapped window goes back to the size it had', () => {
    const d = placeApp(open('lobstack'), 'lobstack', { x: 100, y: 60, w: 800, h: 500 }, area);
    const back = toggleFill(toggleFill(d, 'lobstack'), 'lobstack');
    expect(frameOf(back.wins[0]!, area)).toEqual({ x: 100, y: 60, w: 800, h: 500 });
    expect(frameOf(snapApp(snapApp(d, 'lobstack', 'left'), 'lobstack', null).wins[0]!, area).w).toBe(800);
  });
  it('the arrow keys walk through halves and corners', () => {
    let d = open('lobstack');
    const at = (): string | null => d.wins[0]!.snap;
    d = nudgeApp(d, 'lobstack', 'left');
    expect(at()).toBe('left');
    d = nudgeApp(d, 'lobstack', 'up');
    expect(at()).toBe('tl');
    d = nudgeApp(d, 'lobstack', 'right');
    expect(at()).toBe('tr');
    d = nudgeApp(d, 'lobstack', 'down');
    expect(at()).toBe('right');
    d = nudgeApp(d, 'lobstack', 'left');
    expect(at()).toBeNull();
    d = nudgeApp(d, 'lobstack', 'up');
    expect(at()).toBe('max');
    d = nudgeApp(d, 'lobstack', 'down');
    expect(at()).toBeNull();
    d = nudgeApp(d, 'lobstack', 'down');
    expect(d.wins[0]!.min).toBe(true);
  });
  it('resizing holds the opposite edge still, even at the smallest size', () => {
    const from = { x: 200, y: 100, w: 800, h: 600 };
    const r = resizeRect(from, 'nw', 5000, 5000, area);
    expect([r.w, r.h]).toEqual([MIN_W, MIN_H]);
    expect([r.x + r.w, r.y + r.h]).toEqual([1000, 700]);
    const wide = resizeRect(from, 'nw', -5000, -5000, area);
    expect([wide.x, wide.y]).toEqual([0, 0]);
    expect(resizeRect(from, 'se', 5000, 5000, area).w).toBe(area.w - from.x);
  });
});

describe('desktops', () => {
  it('a new one is empty and in front; opening an app from another goes to it', () => {
    let d = addSpace(open('lobstack'));
    expect(d.active).toBe('s2');
    expect(frontOf(d)).toBeUndefined();
    d = openApp(d, 'lobstack', area);
    expect(d.active).toBe('s1');
    expect(d.wins).toHaveLength(1);
  });
  it('closing one moves its windows, never closes them, and the last one stays', () => {
    const d = openApp(addSpace(open('lobstack')), 'agents', area);
    const c = closeSpace(d, 's2');
    expect(c.spaces).toHaveLength(1);
    expect(c.active).toBe('s1');
    expect(winOf(c, 'agents')?.space).toBe('s1');
    expect(closeSpace(c, 's1')).toBe(c);
  });
  it('steps between them, stops at the ends, and has a limit', () => {
    let d = addSpace(emptyDesk());
    expect(stepSpace(d, 1)).toBe(d);
    d = stepSpace(d, -1);
    expect(d.active).toBe('s1');
    for (let i = 0; i < 20; i += 1) d = addSpace(d);
    expect(d.spaces).toHaveLength(MAX_SPACES);
    expect(new Set(d.spaces.map((s) => s.name)).size).toBe(MAX_SPACES);
    expect(goToSpace(d, 'nope')).toBe(d);
  });
  it('keeps the old name when the new one is blank, and sends a window across', () => {
    const d = addSpace(open('agents'));
    expect(renameSpace(d, 's2', '   ').spaces[1]!.name).toBe('Workspace 2');
    expect(renameSpace(d, 's2', ' Taxes ').spaces[1]!.name).toBe('Taxes');
    expect(winOf(sendToSpace(d, 'agents', 's2'), 'agents')?.space).toBe('s2');
  });
});

describe('remembering it', () => {
  it('comes back as it was', () => {
    const d = snapApp(openApp(addSpace(open('lobstack')), 'store', area), 'store', 'left');
    expect(readDesk(JSON.stringify(d))).toEqual(d);
  });
  it('starts fresh on anything it cannot read, and drops only the broken window', () => {
    for (const bad of [null, '', '{', '[]', 'null', '{"spaces":[]}', '{"spaces":[{"id":"x","name":"y"}]}']) expect(readDesk(bad)).toEqual(emptyDesk());
    const d = open('lobstack', 'agents');
    const broken = { ...d, active: 'gone', wins: [d.wins[0], { ...d.wins[1], rect: { x: 'a' } }, { app: 'mail' }, d.wins[0]] };
    const r = readDesk(JSON.stringify(broken));
    expect(r.active).toBe('s1');
    expect(r.wins.map((w) => w.app)).toEqual(['lobstack']);
  });
});

describe('Show Desktop', () => {
  it('tucks every window away, and brings back only what it tucked', () => {
    let d = openApp(openApp(openApp(emptyDesk(), 'files', { w: 1440, h: 868 }), 'mail', { w: 1440, h: 868 }), 'work', { w: 1440, h: 868 });
    d = minimizeApp(d, 'mail');
    const [away, tucked] = showDesktop(d, []);
    expect(frontOf(away)).toBeUndefined();
    const [back, none] = showDesktop(away, tucked);
    expect(back.wins.filter((w) => !w.min).map((w) => w.app)).toEqual(['files', 'work']);
    expect(frontOf(back)?.app).toBe('work');
    expect(none).toEqual([]);
  });
});
