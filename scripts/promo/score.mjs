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

/*
 * ── THE REGISTER, WHICH IS THE WHOLE LESSON ──────────────────────────────
 *
 * The first version of this was written at D2/A2/D3 -- 73, 110 and 147 Hz --
 * and then run through a one-pole lowpass at about 900 Hz, which removed the
 * harmonics that would have carried those pitches upward. Measured against the
 * finished file: 97.7% of the energy sat below 200 Hz and 0.7% above 300 Hz,
 * at -45 dBFS.
 *
 * So the music was in the file, at a reasonable-looking -27 dB, and INAUDIBLE.
 * A laptop speaker rolls off hard below ~300 Hz and a phone below ~500; there
 * was nothing up there for either to reproduce. `ffprobe` said there was an
 * AAC stream, `volumedetect` said -27.4 dB mean, and both were true and both
 * were measuring the wrong thing.
 *
 * Everything below now lives where small speakers live: fundamentals from 147
 * to 523 Hz, harmonics through 3 kHz, and a shimmer above that. The low root
 * survives as support for anyone on headphones and is not asked to carry
 * anything.
 */
const HZ = {
  D3: 146.83, A3: 220.0, D4: 293.66, F4: 349.23, A4: 440.0, C5: 523.25, D5: 587.33,
  /* Support only. Nothing depends on it being heard. */
  D2: 73.42,
};

const tri = (ph) => 2 * Math.abs(2 * (ph - Math.floor(ph + 0.5))) - 1;
const saw = (ph) => 2 * (ph - Math.floor(ph + 0.5));

/*
 * Two detuned oscillators per voice. A triangle alone is nearly a sine at these
 * pitches and disappears on a small speaker; blending a quiet saw puts odd
 * harmonics at 3x and 5x the fundamental, which is what a phone actually
 * reproduces and what makes the note perceptible at all down there.
 */
function voice(hz, t, detune = 0.4) {
  const a = tri(hz * t) * 0.35 + saw(hz * t) * 0.65;
  const b = tri((hz + detune) * t) * 0.35 + saw((hz + detune) * t) * 0.65;
  return (a + b) * 0.5;
}

const left = new Float64Array(N);
const right = new Float64Array(N);

/* One-pole state, carried across the file so the filters are continuous. */
let lpL = 0, lpR = 0;
let hpL = 0, hpR = 0;

for (let i = 0; i < N; i++) {
  const t = i / RATE;

  /* The bed sits between 220 and 523 Hz, which is the middle of what a phone
     and a laptop can both reproduce. Anything lower is support, not content. */
  let s =
    voice(HZ.A3, t, 0.07) * 0.30 +
    voice(HZ.D4, t, 0.09) * 0.26 +
    voice(HZ.A4, t, 0.05) * 0.14;

  const swell1 = 0.5 - 0.5 * Math.cos((t / 17) * Math.PI * 2);
  const swell2 = 0.5 - 0.5 * Math.cos((t / 23 + 0.37) * Math.PI * 2);
  s += voice(HZ.F4, t, 0.11) * 0.16 * swell1;
  s += voice(HZ.C5, t, 0.13) * 0.13 * swell2;

  /* Shimmer: two quiet sines an octave and a twelfth above the pad, drifting
     against each other. Not a melody -- it exists so there is something in
     1-3 kHz, which is the band a small speaker is loudest in and the first
     version of this had literally nothing in. */
  const air = 0.5 - 0.5 * Math.cos((t / 31 + 0.2) * Math.PI * 2);
  s += Math.sin(2 * Math.PI * HZ.D5 * 2 * t) * 0.030 * air;
  s += Math.sin(2 * Math.PI * HZ.A4 * 3 * t) * 0.022 * (1 - air);

  /* A quiet root, two octaves down. Support for headphones; nothing depends on
     it and the highpass below keeps it from eating the level. */
  s += tri(HZ.D2 * t) * 0.05;

  for (let b = 1; b < BEATS.length; b++) {
    const dt = t - BEATS[b].at;
    if (dt < -0.9 || dt > 5) continue;
    const env = Math.max(0, dt < 0 ? (dt + 0.9) / 0.9 : Math.exp(-dt / 1.6));
    const note = b % 2 ? HZ.D5 : HZ.A4;
    s += Math.sin(2 * Math.PI * note * t) * 0.085 * env;
    s += Math.sin(2 * Math.PI * note * 2.02 * t) * 0.040 * env * env;
    s += Math.sin(2 * Math.PI * note * 3.01 * t) * 0.016 * env * env;
  }

  /* Top rolloff, gentle: takes the edge off the saws and leaves the band this
     has to be heard in. The first version filtered at ~900Hz, which is what
     made it inaudible. */
  lpL += (s - lpL) * 0.55;
  lpR += (s - lpR) * 0.50;

  /*
   * HIGHPASS, and this is the fix.
   *
   * Sub-200Hz content is 60% of a naive mix of these voices and 0% of what a
   * laptop speaker emits, so it is pure budget: it eats the level meter and
   * gives nothing back. Subtracting a slow-following average removes it and
   * lets the audible band come up to a real level.
   */
  hpL += (lpL - hpL) * 0.020;
  hpR += (lpR - hpR) * 0.020;
  const outL = lpL - hpL;
  const outR = lpR - hpR;

  const fadeIn = Math.min(1, t / 4);
  const fadeOut = Math.min(1, (DURATION - t) / 6);
  const g = 0.62 * fadeIn * fadeOut;
  left[i] = outL * g;
  right[i] = outR * g;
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
/*
 * ── THE CHECK THAT SHOULD HAVE EXISTED THE FIRST TIME ────────────────────
 *
 * The first version of this score shipped in the film, and it was inaudible.
 * `ffprobe` confirmed an AAC stream. `volumedetect` reported -27.4 dB mean.
 * Both were true, and both were measuring the wrong thing: 97.7% of the energy
 * sat below 200 Hz, where no laptop or phone speaker reproduces anything.
 *
 * So the level is not the property worth asserting. WHERE the level is, is.
 * This fails the build rather than writing a file that looks fine to every
 * tool anybody would think to point at it.
 */
/*
 * ── THE CHECK THAT SHOULD HAVE EXISTED THE FIRST TIME ────────────────────
 *
 * The first version of this score shipped in the film, and it was inaudible.
 * `ffprobe` confirmed an AAC stream. `volumedetect` reported -27.4 dB mean.
 * Both were true, and both were measuring the wrong thing: 97.7% of the energy
 * sat below 200 Hz, where no laptop or phone speaker reproduces anything.
 *
 * So the level is not the property worth asserting. What a SMALL SPEAKER emits
 * is. This runs the mix through a two-pole highpass at roughly 300 Hz -- a
 * crude model of a laptop's low-end rolloff -- and asserts on what survives.
 * That is the number a viewer hears, and it is the one that was catastrophic
 * and invisible.
 *
 * (An earlier version of this check sampled discrete tones on a log sweep and
 * disagreed with a proper band integration by a factor of twenty. A measurement
 * you have not checked against a second method is a number, not evidence.)
 */
const thin = throughSmallSpeaker(left, right);
const full = rms(left, right);
const survivingDb = 20 * Math.log10(thin / (full || 1e-12));
const thinDb = 20 * Math.log10(thin || 1e-12);

const problems = [];
/* Lose no more than 9 dB to the rolloff. At -20 the bed is a subwoofer part. */
if (survivingDb < -9) {
  problems.push(
    `${survivingDb.toFixed(1)} dB of the mix survives a 300Hz rolloff (floor -9 dB) — ` +
      `most of this is in a band a laptop or phone cannot reproduce`,
  );
}
/* And what survives has to be loud enough to notice. */
if (thinDb < -34) {
  problems.push(
    `what survives sits at ${thinDb.toFixed(1)} dBFS (floor -34) — audible only on headphones`,
  );
}
if (problems.length) {
  console.error('\n  the score is not audible where it has to be:');
  for (const p of problems) console.error(`    \u00b7 ${p}`);
  process.exit(1);
}

function rms(l, r) {
  let acc = 0;
  for (let i = 0; i < l.length; i++) {
    const m = (l[i] + r[i]) / 2;
    acc += m * m;
  }
  return Math.sqrt(acc / l.length);
}

/** Two one-pole highpasses at ~300Hz: a rough laptop speaker. */
function throughSmallSpeaker(l, r) {
  const a = 1 - Math.exp((-2 * Math.PI * 300) / RATE);
  let s1 = 0, s2 = 0, acc = 0;
  for (let i = 0; i < l.length; i++) {
    const m = (l[i] + r[i]) / 2;
    s1 += (m - s1) * a;
    const h1 = m - s1;
    s2 += (h1 - s2) * a;
    const h2 = h1 - s2;
    acc += h2 * h2;
  }
  return Math.sqrt(acc / l.length);
}

const out = process.argv[2] ?? '/tmp/lobbot-score.wav';
writeFileSync(out, bytes);
console.log(
  `  through a small speaker: ${thinDb.toFixed(1)} dBFS  (${survivingDb.toFixed(1)} dB of the mix survives)`,
);
console.log(`  ${out}  ${DURATION}s  peak ${(20 * Math.log10(peak)).toFixed(1)} dBFS`);
