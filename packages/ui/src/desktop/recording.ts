import { paint, wordsIn, type Box } from '../lib/screenPicture.js';
import type { Actions } from '../state/app.js';
import { placeFor, saveAndSay } from './saveFile.js';
import { stage } from './parts.js';
import { tell } from './tell.js';

/**
 * Recording what is on LobstackOS's screen. Each frame is the picture Ask
 * About This makes: painted from this window, with passwords, PINs and
 * recovery words covered before it exists. The rest of the computer is never
 * in it.
 */
const KINDS = [
  ['video/webm;codecs=vp9', 'webm'],
  ['video/webm;codecs=vp8', 'webm'],
  ['video/webm', 'webm'],
  ['video/mp4', 'mp4'],
] as const;
/** What this window can write a video as. Null: it can't. */
export const videoKind = (can: (type: string) => boolean): (typeof KINDS)[number] | null => KINDS.find(([t]) => can(t)) ?? null;

interface Going {
  since: number;
  stop: () => void;
}
let going: Going | null = null;
const heard = new Set<() => void>();
const set = (next: Going | null): void => {
  going = next;
  heard.forEach((h) => h());
};
export const recording = {
  now: (): Going | null => going,
  hear: (h: () => void): (() => void) => {
    heard.add(h);
    return () => heard.delete(h);
  },
  stop: (): void => going?.stop(),
};

function pointer(g: CanvasRenderingContext2D, x: number, y: number): void {
  const s = getComputedStyle(stage());
  g.save();
  g.translate(x, y);
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(0, 17);
  g.lineTo(4.4, 13);
  g.lineTo(11.6, 12.4);
  g.closePath();
  g.fillStyle = s.getPropertyValue('--t1') || 'white';
  g.strokeStyle = s.getPropertyValue('--bg') || 'black';
  g.fill();
  g.stroke();
  g.restore();
}

/** Start. `of`: what it is called after. */
export async function record(actions: Actions, box: Box, of: string): Promise<void> {
  if (going) return;
  const kind = typeof MediaRecorder === 'undefined' ? null : videoKind((t) => MediaRecorder.isTypeSupported(t));
  const canvas = document.createElement('canvas');
  const r = { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w) & ~1, h: Math.round(box.h) & ~1 };
  if (!kind || !canvas.captureStream || r.w < 40 || r.h < 40) {
    tell(kind ? 'That box is too small to record' : 'Recording doesn’t work in this window', { warn: true });
    return;
  }
  canvas.width = r.w;
  canvas.height = r.h;
  const g = canvas.getContext('2d')!;
  let at: { x: number; y: number } | null = null;
  const moved = (e: PointerEvent): void => {
    at = { x: e.clientX, y: e.clientY };
  };
  /* Painting takes a moment, so it happens only when something on the screen changed. The pointer moves over the last one. */
  let changed = true;
  let last: HTMLCanvasElement | null = null;
  let moving = 0;
  const change = (): void => void (changed = true);
  const moves = (): void => void (moving = Date.now() + 600);
  const eyes = new MutationObserver(change);
  const signs = ['scroll', 'input', 'transitionrun', 'animationstart'] as const;
  const frame = async (): Promise<void> => {
    if (changed || Date.now() < moving) {
      changed = false;
      last = (await paint(stage(), r, wordsIn(stage(), r, null).words, null, 1)) ?? last;
    }
    if (last) g.drawImage(last, 0, 0, r.w, r.h);
    if (at) pointer(g, at.x - r.x, at.y - r.y);
  };
  /* What was used to pick the box has to be off the screen first. */
  await new Promise((ok) => setTimeout(ok, 250));
  await frame();
  eyes.observe(stage(), { subtree: true, childList: true, attributes: true, characterData: true });
  for (const e of signs) globalThis.addEventListener(e, e === 'scroll' || e === 'input' ? change : moves, true);
  const video = new MediaRecorder(canvas.captureStream(8), { mimeType: kind[0], videoBitsPerSecond: 5_000_000 });
  const parts: Blob[] = [];
  let on = true;
  video.ondataavailable = (e) => e.data.size > 0 && parts.push(e.data);
  video.onstop = async () => {
    globalThis.removeEventListener('pointermove', moved);
    eyes.disconnect();
    for (const e of signs) globalThis.removeEventListener(e, e === 'scroll' || e === 'input' ? change : moves, true);
    set(null);
    const all = new Blob(parts, { type: kind[0] });
    if (all.size === 0) return tell('That recording was too short to save', { warn: true });
    await saveAndSay(actions, await placeFor(actions, 'videos').catch(() => null), `Recording of ${of}.${kind[1]}`, new Uint8Array(await all.arrayBuffer()), 'Watch');
  };
  globalThis.addEventListener('pointermove', moved, { passive: true });
  video.start(500);
  const stop = (): void => {
    if (!on) return;
    on = false;
    if (video.state !== 'inactive') video.stop();
  };
  set({ since: Date.now(), stop });
  tell('Recording. Passwords and PINs stay covered', { act: 'Stop', run: stop });
  while (on) {
    await frame().catch(() => undefined);
    await new Promise((ok) => setTimeout(ok, 60));
  }
}
