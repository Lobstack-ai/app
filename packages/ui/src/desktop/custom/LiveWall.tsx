import { useEffect, useRef } from 'react';
import { prefersReducedMotion } from '../../lib/presence.js';
import { deskPrefs, easePrefs } from '../prefs.js';
import { useAppearance } from '../../state/app.js';
import type { LiveId } from '../wallpaper.js';

/**
 * Wallpapers that are drawn, not filmed: a few hundred short strokes, thirty
 * times a second at the most. One that nobody can see stops by itself (the
 * browser asks for no frames), and with motion turned off it is one still
 * picture of itself.
 */

interface Scene {
  /** One step. `dt` is in seconds. */
  step: (dt: number) => void;
  /** Steps to take before the first look, so it doesn't start empty. */
  warm: number;
}
type Paint = CanvasRenderingContext2D;
type Rgb = readonly [number, number, number];
const ink = (c: Rgb, a: number): string => `rgb(${c[0]} ${c[1]} ${c[2]} / ${a})`;
const DARK: Rgb = [8, 10, 14];

/** The same picture each time it is opened, and in each small one. */
function dice(seed: number): () => number {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

const GLYPHS = 'LOBSTACK0123456789{}[]<>/=+*:;?ASTAC';
function rain(g: Paint, w: number, h: number): Scene {
  const size = Math.max(6, Math.min(18, Math.round(w / 86)));
  const roll = dice(41);
  const GREEN: Rgb = [92, 214, 132];
  const drops = Array.from({ length: Math.ceil(w / size) }, () => ({ y: (roll() * 1.6 - 0.6) * h, v: (5 + roll() * 11) * size, near: 0.35 + roll() * 0.65 }));
  g.fillStyle = 'rgb(3 7 5)';
  g.fillRect(0, 0, w, h);
  g.textBaseline = 'top';
  let owed = 0;
  return {
    warm: 220,
    step: (dt) => {
      owed += dt;
      /* Letters land one at a time, however quick the screen is. */
      if (owed < 0.045) return;
      const t = owed;
      owed = 0;
      g.fillStyle = 'rgb(3 7 5 / 0.075)';
      g.fillRect(0, 0, w, h);
      g.font = `500 ${size - 2}px "JetBrains Mono", ui-monospace, monospace`;
      drops.forEach((d, i) => {
        const from = Math.floor(d.y / size);
        d.y += d.v * t;
        for (let row = from; row < Math.floor(d.y / size); row++) {
          const c = GLYPHS[Math.floor(roll() * GLYPHS.length)]!;
          g.fillStyle = ink(GREEN, 0.62 * d.near);
          g.fillText(c, i * size, row * size);
          g.fillStyle = `rgb(214 255 226 / ${0.55 * d.near})`;
          g.fillText(GLYPHS[Math.floor(roll() * GLYPHS.length)]!, i * size, (row + 1) * size);
        }
        if (d.y > h + size * 4) {
          d.y = -roll() * h * 0.5;
          d.v = (5 + roll() * 11) * size;
        }
      });
    },
  };
}

function stars(g: Paint, w: number, h: number): Scene {
  const roll = dice(7);
  /* A small one shows the same sky, so its stars are as many for its size and a little larger. */
  const small = w < 420;
  const n = small ? 170 : Math.min(520, Math.round((w * h) / 2600) + 60);
  const all = Array.from({ length: n }, () => ({ x: roll() * 2 - 1, y: roll() * 2 - 1, z: roll(), warm: roll() }));
  const sky = g.createRadialGradient(w * 0.62, h * 0.42, 0, w * 0.62, h * 0.42, Math.max(w, h) * 0.8);
  sky.addColorStop(0, 'rgb(22 27 46)');
  sky.addColorStop(0.45, 'rgb(11 13 24)');
  sky.addColorStop(1, 'rgb(5 6 11)');
  const far = Math.max(w, h) * 0.55;
  return {
    warm: 1,
    step: (dt) => {
      g.fillStyle = sky;
      g.fillRect(0, 0, w, h);
      for (const s of all) {
        s.z -= dt * 0.016;
        if (s.z <= 0.02) Object.assign(s, { x: roll() * 2 - 1, y: roll() * 2 - 1, z: 1 });
        const x = w * 0.62 + (s.x / s.z) * far * 0.42;
        const y = h * 0.42 + (s.y / s.z) * far * 0.42;
        if (x < 0 || y < 0 || x > w || y > h) continue;
        const near = 1 - s.z;
        const r = Math.max(0.35, near * near * 1.9) * (small ? 0.62 : Math.min(1, 0.4 + w / 1600));
        g.fillStyle = s.warm > 0.86 ? `rgb(255 226 196 / ${0.25 + near * 0.7})` : `rgb(214 224 255 / ${0.18 + near * 0.75})`;
        g.beginPath();
        g.arc(x, y, r, 0, 7);
        g.fill();
      }
    },
  };
}

function currents(g: Paint, w: number, h: number, c: Rgb): Scene {
  const roll = dice(23);
  const small = w < 420;
  const n = small ? 260 : Math.min(700, Math.round((w * h) / 1900) + 90);
  const born = (): { x: number; y: number; life: number; pale: boolean } => ({ x: roll() * w, y: roll() * h, life: 2 + roll() * 6, pale: roll() > 0.8 });
  const all = Array.from({ length: n }, born);
  const pale: Rgb = [Math.round((c[0] + 255) / 2), Math.round((c[1] + 255) / 2), Math.round((c[2] + 255) / 2)];
  const k = 1 / Math.max(320, Math.min(w, h));
  let t = 0;
  g.fillStyle = ink(DARK, 1);
  g.fillRect(0, 0, w, h);
  g.lineCap = 'round';
  return {
    warm: 150,
    step: (dt) => {
      t += dt * 0.05;
      g.fillStyle = ink(DARK, 0.035);
      g.fillRect(0, 0, w, h);
      g.lineWidth = Math.max(0.5, w / 1500);
      for (const q of all) {
        const a = Math.sin(q.x * k * 2.3 + t) * 1.7 + Math.cos(q.y * k * 3.1 - t * 1.3) * 1.5 + Math.sin((q.x + q.y) * k * 1.2) * 0.9;
        const v = (18 + 30 * Math.abs(Math.sin(a))) * dt * Math.min(1, w / 900 + 0.25);
        const [x, y] = [q.x, q.y];
        q.x += Math.cos(a) * v;
        q.y += Math.sin(a) * v;
        q.life -= dt;
        g.strokeStyle = ink(q.pale ? pale : c, (q.pale ? 0.3 : 0.24) * (small ? 2 : 1));
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(q.x, q.y);
        g.stroke();
        if (q.life < 0 || q.x < 0 || q.y < 0 || q.x > w || q.y > h) Object.assign(q, born());
      }
    },
  };
}

function tide(g: Paint, w: number, h: number, c: Rgb): Scene {
  const rows = Math.max(16, Math.min(46, Math.round(h / 20)));
  let t = 0;
  return {
    warm: 1,
    step: (dt) => {
      t += dt * 0.22;
      g.fillStyle = ink(DARK, 1);
      g.fillRect(0, 0, w, h);
      g.lineWidth = Math.max(0.6, w / 1300);
      const step = Math.max(3, w / 220);
      for (let i = 0; i < rows; i++) {
        const depth = i / (rows - 1);
        const base = h * (0.24 + depth * 0.8);
        g.beginPath();
        for (let x = -step; x <= w + step; x += step) {
          const u = x / w;
          const swell = Math.exp(-((u - 0.62) ** 2) / 0.07);
          const lift = Math.sin(u * 9 + i * 0.42 + t * 2) * 0.35 + Math.sin(u * 21 - i * 0.7 + t * 3.1) * 0.22 + Math.sin(u * 4.2 + t) * 0.6;
          g.lineTo(x, base - (Math.abs(lift) * swell * 0.17 + lift * 0.012) * h);
        }
        g.lineTo(w + step, h + 4);
        g.lineTo(-step, h + 4);
        g.closePath();
        g.fillStyle = ink(DARK, 1);
        g.fill();
        g.strokeStyle = ink(c, 0.24 + depth * 0.6);
        g.stroke();
      }
    },
  };
}
const SCENES: Record<LiveId, (g: Paint, w: number, h: number, accent: Rgb) => Scene> = { 'live-rain': rain, 'live-stars': stars, 'live-currents': currents, 'live-tide': tide };

const FRAME = 1000 / 30;

export function LiveWall({ id, still = false }: { id: LiveId; still?: boolean }): JSX.Element {
  const at = useRef<HTMLCanvasElement>(null);
  const { still: calm } = easePrefs.use();
  const { accent, hue } = deskPrefs.use();
  const { effective } = useAppearance();
  useEffect(() => {
    const el = at.current!;
    const g = el.getContext?.('2d');
    if (!g) return undefined;
    let raf = 0;
    let scene: Scene | null = null;
    let last = 0;
    const quiet = still || calm || prefersReducedMotion();
    const frame = (now: number): void => {
      raf = requestAnimationFrame(frame);
      if (now - last < FRAME) return;
      /* Back after a while away: carry on, don't catch up. */
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      scene?.step(dt);
    };
    const begin = (): void => {
      const box = el.getBoundingClientRect();
      const k = still ? 2 : Math.min(1.5, globalThis.devicePixelRatio || 1);
      const [w, h] = [Math.round(box.width), Math.round(box.height)];
      if (w < 2 || h < 2) return;
      el.width = Math.round(w * k);
      el.height = Math.round(h * k);
      g.setTransform(k, 0, 0, k, 0, 0);
      const said = getComputedStyle(el).getPropertyValue('--blue3').trim().split(/\s+/).map(Number);
      const c: Rgb = said.length === 3 && said.every(Number.isFinite) ? [said[0]!, said[1]!, said[2]!] : [148, 169, 242];
      scene = SCENES[id](g, w, h, c);
      for (let i = 0; i < scene.warm; i++) scene.step(1 / 30);
    };
    const size = new ResizeObserver(begin);
    size.observe(el);
    if (!quiet) raf = requestAnimationFrame(frame);
    return () => {
      size.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [id, still, calm, accent, hue, effective]);
  return <canvas ref={at} className="os-live" aria-hidden="true" />;
}
