import { describe, expect, it } from 'vitest';
import {
  closeApp, DOCK_ROOM, emptyDesk, fitRect, frameOf, frontOf, goToSpace, MIN_H, MIN_W, minimizeApp,
  nudgeApp, openApp, placeApp, pressDock, putBack, readDesk, resizeRect, sendToSpace, showDesktop, snapApp, snapAt, stepSpace, toggleFill, winOf, withSpaces,
  type AppId, type Desk,
} from './windows.js';

const area = { w: 1440, h: 868 };
const open = (...apps: AppId[]): Desk => apps.reduce((d, a) => openApp(d, a, area), emptyDesk());

describe('opening and stacking', () => {
  it('stays whole on a smaller screen, and goes back to its place on the first one', () => {
    const big = { w: 1440, h: 868 };
    const little = { w: 900, h: 568 };
    const d = openApp(emptyDesk(), 'lobstack', big);
    const at = frameOf(d.wins[0]!, little);
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.w).toBeLessThanOrEqual(little.w);
    expect(at.y + at.h).toBeLessThanOrEqual(little.h - DOCK_ROOM);
    expect(frameOf(d.wins[0]!, big)).toEqual(d.wins[0]!.rect);
    const hung = placeApp(d, 'lobstack', { x: 1000, y: 60, w: 800, h: 500 }, big);
    expect(frameOf(hung.wins[0]!, little).x).toBe(little.w - 96);
  });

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

describe('workspaces', () => {
  const three = [{ id: 'main', name: 'Everyday' }, { id: 'spc_a', name: 'Acme' }, { id: 'spc_b', name: 'Taxes' }];
  const inA = (d: Desk): Desk => goToSpace(withSpaces(d, three), 'spc_a');
  it('each has its own window for an app, and opening one never moves the person', () => {
    const d = inA(open('lobstack'));
    expect(frontOf(d)).toBeUndefined();
    const both = openApp(d, 'lobstack', area);
    expect(both.active).toBe('spc_a');
    expect(both.wins).toHaveLength(2);
    // What is done to one leaves the other where it was.
    const snapped = snapApp(both, 'lobstack', 'left');
    expect([winOf(snapped, 'lobstack')!.snap, winOf(snapped, 'lobstack', 'main')!.snap]).toEqual(['left', null]);
    expect(closeApp(snapped, 'lobstack').wins.map((w) => w.space)).toEqual(['main']);
  });
  it('moves a window across, over one that is there, and puts both back', () => {
    const a = placeApp(openApp(inA(open('files')), 'files', area), 'files', { x: 9, y: 9, w: 700, h: 500 }, area);
    const sent = sendToSpace(a, 'files', 'main');
    expect(sent.wins).toHaveLength(1);
    expect(winOf(sent, 'files', 'main')!.rect.x).toBe(9);
    expect(putBack(sent, 'files', a, ['main', 'spc_a']).wins).toEqual(a.wins);
    expect(sendToSpace(a, 'files', 'nope')).toBe(a);
    expect(sendToSpace(a, 'files', 'spc_a')).toBe(a);
  });
  it('steps between them and stops at the ends', () => {
    const d = withSpaces(emptyDesk(), three);
    expect(stepSpace(d, -1)).toBe(d);
    expect(stepSpace(d, 1).active).toBe('spc_a');
    expect(goToSpace(d, 'nope')).toBe(d);
  });
  it('keeps a closed one’s windows for when it opens again', () => {
    const d = openApp(inA(emptyDesk()), 'mail', area);
    const closed = withSpaces(d, [three[0]!]);
    expect(closed.active).toBe('main');
    expect(frontOf(closed)).toBeUndefined();
    expect(frontOf(goToSpace(withSpaces(closed, three), 'spc_a'))?.app).toBe('mail');
    expect(withSpaces(d, three)).toBe(d);
  });
});

describe('remembering it', () => {
  it('comes back as it was', () => {
    const d = snapApp(openApp(goToSpace(withSpaces(open('lobstack', 'store'), [{ id: 'main', name: 'Everyday' }, { id: 'spc_a', name: 'Acme' }]), 'spc_a'), 'store', area), 'store', 'left');
    expect(readDesk(JSON.stringify(d))).toEqual(d);
  });
  it('starts fresh on anything it cannot read, and drops only the broken window', () => {
    for (const bad of [null, '', '{', '[]', 'null', '{"spaces":[]}', '{"spaces":[{"id":"x","name":"y"}]}']) expect(readDesk(bad)).toEqual(emptyDesk());
    const d = open('lobstack', 'agents');
    const broken = { ...d, active: 'gone', wins: [d.wins[0], { ...d.wins[1], rect: { x: 'a' } }, { app: 'mail' }, d.wins[0]] };
    const r = readDesk(JSON.stringify(broken));
    expect(r.active).toBe('main');
    expect(r.wins.map((w) => w.app)).toEqual(['lobstack']);
  });
  it('knows the first workspace by its old name', () => {
    const old = { spaces: [{ id: 's1', name: 'Everyday' }, { id: 's2', name: 'Taxes' }], active: 's1', wins: open('mail').wins.map((w) => ({ ...w, space: 's1' })) };
    expect(readDesk(JSON.stringify(old))).toMatchObject({ active: 'main', spaces: [{ id: 'main' }, { id: 's2' }], wins: [{ app: 'mail', space: 'main' }] });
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
