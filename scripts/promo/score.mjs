/*
 * The film's score.
 *
 * WHY IT IS SYNTHESISED AND NOT A TRACK
 *
 * There is no library track here to license, and a promo that ships with music
 * somebody else owns is a takedown waiting to happen on the one asset you most
 * want people to repost. So this generates one: every sample below comes from
 * arithmetic in this file, which makes it original by construction and free to
 * use, edit or replace.
 *
 * WHAT IT IS
 *
 * A drone and two soft voices in D minor pentatonic, no percussion, no
 * melody you could hum back. It is written to be BELOW notice -- the
 * loudness target is roughly -26 LUFS, which is quiet enough that nobody
 * reaches for the volume and present enough that a silent player feels broken.
 * Silence is a legitimate choice for this film; this stays close to it.
 *
 * Each beat change gets a swell: a soft bell an octave up, faded in over a
 * second and out over four, so the cuts feel intended rather than timed by a
 * stopwatch. The last one lands under the end card and decays past the end.
 */
import { writeFileSync } from 'node:fs';
import { BEATS, DURATION } from './stage.mjs';

const RATE = 48_000;
const N = Math.round(DURATION * RATE);

/* D minor pentatonic, two octaves. Chosen because every pair in it is
   consonant -- there is no interval here that can land badly against another,
   which matters when the voices are phased against each other rather than
   sequenced. */
const HZ = { D2: 73.42, A2: 110.0, D3: 146.83, F3: 174.61, A3: 220.0, C4: 261.63, D4: 293.66, F4: 349.23 };

const tri = (ph) => 2 * Math.abs(2 * (ph - Math.floor(ph + 0.5))) - 1;
/* Two detuned saws through a one-pole lowpass is the whole synth. A sine alone
   is too pure to sit under speech; a saw alone is too bright to ignore. */
function voice(hz, t, detune = 0.4) {
  const a = tri(hz * t);
  const b = tri((hz + detune) * t);
  return (a + b) * 0.5;
}

const left = new Float64Array(N);
const right = new Float64Array(N);

/* One-pole state, per channel, so the filter is continuous across the file. */
let lpL = 0, lpR = 0;

for (let i = 0; i < N; i++) {
  const t = i / RATE;
  /* A drone that breathes: the root, a fifth above it, and a very slow beat
     between them from the 0.07Hz detune -- about fourteen seconds a cycle, so
     it never repeats inside one viewing. */
  let s =
    voice(HZ.D2, t, 0.07) * 0.5 +
    voice(HZ.A2, t, 0.11) * 0.3 +
    voice(HZ.D3, t, 0.05) * 0.22;

  /* Two pads, phased against each other on prime-ish periods so the pair never
     lines up twice in sixty seconds. */
  const swell1 = 0.5 - 0.5 * Math.cos((t / 17) * Math.PI * 2);
  const swell2 = 0.5 - 0.5 * Math.cos((t / 23 + 0.37) * Math.PI * 2);
  s += voice(HZ.F3, t, 0.09) * 0.16 * swell1;
  s += voice(HZ.C4, t, 0.13) * 0.11 * swell2;

  /* The beat marks. A bell an octave up, in one second and out over four. */
  for (let b = 1; b < BEATS.length; b++) {
    const dt = t - BEATS[b].at;
    if (dt < -0.9 || dt > 5) continue;
    const env = dt < 0 ? (dt + 0.9) / 0.9 : Math.exp(-dt / 1.6);
    const note = b % 2 ? HZ.D4 : HZ.F4;
    s += Math.sin(2 * Math.PI * note * t) * 0.05 * Math.max(0, env);
  }

  /* One-pole lowpass at roughly 900Hz, slightly different per channel so the
     bed has width without anything being panned. */
  lpL += (s - lpL) * 0.10;
  lpR += (s - lpR) * 0.085;

  /* In over four seconds, out over the last six, which is the end card. */
  const fadeIn = Math.min(1, t / 4);
  const fadeOut = Math.min(1, (DURATION - t) / 6);
  /* 0.18 puts the bed near -27 dBFS RMS. The first pass used 0.085 and measured
     -34, which is below a laptop speaker in a room -- present on headphones,
     absent everywhere else, which is the worst of both. */
  const g = 0.18 * fadeIn * fadeOut;
  left[i] = lpL * g;
  right[i] = lpR * g;
}

/* 16-bit PCM WAV, written by hand -- the alternative is a dependency for a
   44-byte header. */
const bytes = Buffer.alloc(44 + N * 4);
bytes.write('RIFF', 0);
bytes.writeUInt32LE(36 + N * 4, 4);
bytes.write('WAVEfmt ', 8);
bytes.writeUInt32LE(16, 16);
bytes.writeUInt16LE(1, 20);
bytes.writeUInt16LE(2, 22);
bytes.writeUInt32LE(RATE, 24);
bytes.writeUInt32LE(RATE * 4, 28);
bytes.writeUInt16LE(4, 32);
bytes.writeUInt16LE(16, 34);
bytes.write('data', 36);
bytes.writeUInt32LE(N * 4, 40);
let peak = 0;
for (let i = 0; i < N; i++) {
  const l = Math.max(-1, Math.min(1, left[i]));
  const r = Math.max(-1, Math.min(1, right[i]));
  peak = Math.max(peak, Math.abs(l), Math.abs(r));
  bytes.writeInt16LE(Math.round(l * 32767), 44 + i * 4);
  bytes.writeInt16LE(Math.round(r * 32767), 46 + i * 4);
}
const out = process.argv[2] ?? '/tmp/lobbot-score.wav';
writeFileSync(out, bytes);
console.log(`  ${out}  ${DURATION}s  peak ${(20 * Math.log10(peak)).toFixed(1)} dBFS`);
