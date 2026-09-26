/*
 * scripts/promo/score.mjs — the film's score.
 *
 * ── WHY THIS IS SYNTHESISED ───────────────────────────────────────────────
 *
 * Not for want of trying a real one. A licensed track is the better answer and
 * the door is open for it: `pnpm promo --silent` cuts the picture with no bed,
 * and dropping a licensed .wav in place of this file's output is a one-line
 * change in scripts/record-promo.mjs. What is NOT acceptable is a track pulled
 * off YouTube or a "free beats" site and posted on a launch tweet, because the
 * claim lands on the tweet and not on the person who ripped it.
 *
 * ── WHY THIS IS THE SECOND ATTEMPT ────────────────────────────────────────
 *
 * The first attempt was three detuned drones, a swell, and a bell. It was
 * rejected, correctly, as "frequency sounds" rather than music, and that was a
 * fair description: it had no chord progression, no bassline, no rhythm, and
 * nothing a person could hum. Texture is not a tune.
 *
 * So this is an arrangement. 72 BPM, eighteen bars of 4/4, a ii–V–I–vi in C
 * that loops four and a half times:
 *
 *     Dm9  │  G13  │  Cmaj9  │  Am9
 *
 * voiced rootless in the fourth and fifth octaves so the changes sit in the
 * band a laptop can actually reproduce, with the root carried by a bass that
 * walks to the next chord. Four parts, all built from oscillators here, none
 * of them sampled:
 *
 *   · Rhodes      two-operator FM at a 1:1 ratio with a fast-decaying index,
 *                 plus a 4:1 tine transient. This is how a DX7 makes an
 *                 electric piano, and it is why this reads as an instrument
 *                 rather than a synth patch.
 *   · Bass        fundamental plus second and third harmonics, plucked. The
 *                 harmonics are not decoration: they are what is left of the
 *                 bass after a phone speaker has thrown the fundamental away.
 *   · Kit         boom-bap. Kick with a pitch sweep, a soft filtered snare on
 *                 2 and 4, hats on a SWUNG sixteenth grid — the swing is the
 *                 single thing that separates this genre from a drum machine.
 *   · Vinyl       surface noise and sparse pops, and a tape wobble applied by
 *                 resampling the finished mix on a slowly drifting read rate.
 *
 * Every random number is drawn from a seeded generator, so two cuts of this
 * film have bit-identical audio. `Math.random()` here would make the score
 * different on every render, which is the one property this whole pipeline
 * exists to avoid.
 */
import { writeFileSync } from 'node:fs';
import { DURATION } from './stage.mjs';

const RATE = 48_000;
const N = Math.round(DURATION * RATE);

/* 72 BPM in 4/4 puts a bar at 3⅓ seconds, so eighteen bars is sixty seconds
   exactly and the loop never has to be cut off mid-phrase. */
const BPM = 72;
const SPB = 60 / BPM;
const BAR = SPB * 4;
const BARS = Math.round(DURATION / BAR);
/* Swing on the sixteenths: the offbeat sixteenth lands late by this fraction
   of a sixteenth. 0 is a drum machine, 0.33 is a shuffle, ~0.2 is the pocket. */
const SWING = 0.2;
const SIX = SPB / 4;

const hz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);
const TAU = Math.PI * 2;

/* ── the changes ──────────────────────────────────────────────────────────
 * Rootless voicings, and deliberately close ones: between any two chords at
 * most two notes move. That is what makes a four-bar loop bearable at the
 * fifteenth pass instead of sounding like four separate chords in a row. */
const PROG = [
  { name: 'Dm9',   notes: [65, 69, 72, 76], bass: [50, 45] }, // F4 A4 C5 E5  / D3 → A2
  { name: 'G13',   notes: [65, 69, 71, 76], bass: [43, 50] }, // F4 A4 B4 E5  / G2 → D3
  { name: 'Cmaj9', notes: [64, 67, 71, 74], bass: [48, 43] }, // E4 G4 B4 D5  / C3 → G2
  { name: 'Am9',   notes: [64, 67, 71, 72], bass: [45, 52] }, // E4 G4 B4 C5  / A2 → E3
];

/* ── the arrangement ──────────────────────────────────────────────────────
 * Cut against the picture, not against a metronome. Bars 0–1 are the mark
 * opener, so they are keys and surface noise only. The kit arrives with the
 * first product screen. Bar 16 starts at 53.33s and the end card lands at
 * 53.2s, so the drums drop out under the CTA and the keys carry it out. */
const part = (bar) => ({
  keys: true,
  bass: bar >= 2,
  hats: bar >= 2 && bar <= 15,
  kick: bar >= 3 && bar <= 15,
  snare: bar >= 3 && bar <= 15,
  fill: bar === 15,
});

const left = new Float64Array(N);
const right = new Float64Array(N);

/** mulberry32 — small, fast, and the same every time. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Add a mono source into the buffers at `at` seconds, panned -1..1. */
function place(at, dur, pan, fn) {
  const i0 = Math.max(0, Math.round(at * RATE));
  const i1 = Math.min(N, Math.round((at + dur) * RATE));
  const gl = Math.cos(((pan + 1) / 2) * (Math.PI / 2));
  const gr = Math.sin(((pan + 1) / 2) * (Math.PI / 2));
  for (let i = i0; i < i1; i++) {
    const s = fn((i - i0) / RATE);
    left[i] += s * gl;
    right[i] += s * gr;
  }
}

/* ── Rhodes ───────────────────────────────────────────────────────────────
 * Two-op FM, 1:1. The modulation index decays in two stages: a fast one that
 * is the hammer hitting the tine, and a slow one that is the tine still
 * ringing. A pure sine with an amplitude envelope sounds like a flute; this
 * sounds like an electric piano, and the difference is entirely in the index. */
function rhodesVoice(f, gain, t, life) {
  const idx = 2.9 * Math.exp(-t * 17) + 0.62 * Math.exp(-t * 2.1);
  const tine = 0.85 * Math.exp(-t * 34) * Math.sin(TAU * f * 4.02 * t);
  const mod = idx * Math.sin(TAU * f * t);
  const car = Math.sin(TAU * f * t + mod + tine);
  /* 5ms attack so it is struck rather than faded in, then a long ring. */
  const atk = Math.min(1, t / 0.005);
  const env = atk * Math.exp(-t * (1.15 + 0.5 / life));
  return car * env * gain;
}

function rhodes(at, midi, dur, gain, pan) {
  const f = hz(midi);
  /* A detuned second voice, 7 cents down and 11ms late, is the chorus. */
  place(at, dur + 1.2, pan, (t) => rhodesVoice(f, gain, t, dur));
  place(at + 0.011, dur + 1.2, -pan, (t) => rhodesVoice(f * 0.9960, gain * 0.62, t, dur));
}

/* ── bass ─────────────────────────────────────────────────────────────────
 * The harmonics are the point. A sine at 98 Hz is inaudible on a phone; the
 * same note with its 2nd and 3rd at 196 and 294 Hz is still recognisably that
 * note, played back through a speaker that cannot reproduce 98 Hz at all. */
function bass(at, midi, dur, gain) {
  const f = hz(midi);
  place(at, dur + 0.3, 0, (t) => {
    const atk = Math.min(1, t / 0.008);
    const env = atk * Math.exp(-t * 2.4);
    const s =
      Math.sin(TAU * f * t) * 1.0 +
      Math.sin(TAU * f * 2 * t) * 0.42 * Math.exp(-t * 4) +
      Math.sin(TAU * f * 3 * t) * 0.20 * Math.exp(-t * 6);
    /* A touch of asymmetric drive, which is what makes an amp sound like one. */
    return Math.tanh(s * 0.9) * env * gain;
  });
}

const nz = rng(0x10b807);

function kick(at, gain) {
  place(at, 0.55, 0, (t) => {
    /* Sweep 148 → 52 Hz in about 25ms. Integrated, or the pitch is a lie. */
    const k = 38;
    const phase = 52 * t + (96 / k) * (1 - Math.exp(-k * t));
    const body = Math.sin(TAU * phase) * Math.exp(-t * 6.5);
    const click = (nz() * 2 - 1) * Math.exp(-t * 420) * 0.22;
    return (body + click) * gain;
  });
}

function snare(at, gain) {
  /* Lofi snares are soft and dark -- a bright crack would fight the keys. */
  let bp = 0, bp2 = 0;
  place(at, 0.34, 0.05, (t) => {
    const tone = Math.sin(TAU * 188 * t) * Math.exp(-t * 24) * 0.55;
    const n = nz() * 2 - 1;
    bp += (n - bp) * 0.30;          // lowpass ~2.3k
    bp2 += (bp - bp2) * 0.030;      // and highpass the result ~230
    const band = bp - bp2;
    return (tone + band * 1.5 * Math.exp(-t * 17)) * gain;
  });
}

function hat(at, gain, open) {
  let lp = 0;
  place(at, open ? 0.32 : 0.075, -0.22, (t) => {
    const n = nz() * 2 - 1;
    lp += (n - lp) * 0.65;
    const hp = n - lp;              // highpass ~7k
    return hp * Math.exp(-t * (open ? 13 : 58)) * gain;
  });
}

/* ── play it ──────────────────────────────────────────────────────────────── */
for (let bar = 0; bar < BARS; bar++) {
  const at = bar * BAR;
  const ch = PROG[bar % PROG.length];
  const p = part(bar);
  /* The intro and the outro are quieter, so the middle has somewhere to go. */
  const lift = bar <= 1 ? 0.72 : bar >= 16 ? 0.78 : 1;

  if (p.keys) {
    /* Beat 1: the full voicing, rolled a few ms per note the way a hand does
       it. Beat 3½: the top three restruck, softer -- the comp, not a repeat. */
    ch.notes.forEach((m, i) => {
      rhodes(at + i * 0.014, m, SPB * 2.2, 0.155 * lift, -0.34 + i * 0.23);
    });
    ch.notes.slice(1).forEach((m, i) => {
      rhodes(at + SPB * 2.5 + i * 0.011, m, SPB * 1.4, 0.082 * lift, 0.30 - i * 0.2);
    });
  }
  if (p.bass) {
    bass(at, ch.bass[0], SPB * 1.9, 0.30);
    bass(at + SPB * 2.5, ch.bass[1], SPB * 1.4, 0.245);
  }
  if (p.hats) {
    /* Eight hats a bar on a swung grid: the even sixteenths are on the beat,
       the odd ones arrive SWING late. This is the whole feel of the genre. */
    for (let s = 0; s < 16; s += 2) {
      const swung = at + s * SIX + (s % 4 === 2 ? SWING * SIX : 0);
      const accent = s % 4 === 0 ? 1 : 0.55;
      hat(swung, 0.070 * accent, s === 14 && bar % 4 === 3);
    }
  }
  if (p.kick) {
    kick(at, 0.62);
    kick(at + SPB * 1.5 + SWING * SIX, 0.44);
    if (bar % 4 === 2) kick(at + SPB * 3.25, 0.38);
  }
  if (p.snare) {
    snare(at + SPB, 0.30);
    snare(at + SPB * 3, 0.31);
    if (bar % 8 === 7) snare(at + SPB * 3.5 + SWING * SIX, 0.17); // ghost
  }
  if (p.fill) {
    snare(at + SPB * 3.5, 0.19);
    snare(at + SPB * 3.75, 0.24);
    hat(at + SPB * 3.875, 0.075, true);
  }
}

/* ── vinyl ────────────────────────────────────────────────────────────────
 * Surface noise, and pops. The pops are what a listener actually identifies as
 * a record; steady hiss on its own just sounds like a bad encode. */
{
  const r = rng(0xc0ffee);
  let lp = 0;
  for (let i = 0; i < N; i++) {
    const n = r() * 2 - 1;
    lp += (n - lp) * 0.42;
    const surface = (n - lp) * 0.0075;
    left[i] += surface;
    right[i] += surface * 0.85;
  }
  /* ~11 pops a second, each a short resonant tick. */
  const pops = Math.round(DURATION * 11);
  for (let k = 0; k < pops; k++) {
    const at = r() * DURATION;
    const amp = 0.006 + r() * 0.030;
    const ring = 1200 + r() * 2600;
    const pan = r() * 1.6 - 0.8;
    place(at, 0.02, pan, (t) => Math.sin(TAU * ring * t) * Math.exp(-t * 340) * amp);
  }
}

/* ── master ───────────────────────────────────────────────────────────────
 * Tape, in three parts: a gentle top rolloff, soft saturation, and a wobble
 * applied by resampling on a drifting read rate. The wobble is the one that
 * matters -- it is why this sounds like a recording of an instrument rather
 * than a rendering of one. */
{
  /* 1. rolloff + drive */
  let lpL = 0, lpR = 0, hpL = 0, hpR = 0;
  const a = 1 - Math.exp((-TAU * 8200) / RATE);
  const b = 1 - Math.exp((-TAU * 38) / RATE);
  for (let i = 0; i < N; i++) {
    lpL += (left[i] - lpL) * a;  lpR += (right[i] - lpR) * a;
    hpL += (lpL - hpL) * b;      hpR += (lpR - hpR) * b;
    left[i] = Math.tanh((lpL - hpL) * 1.18) * 0.86;
    right[i] = Math.tanh((lpR - hpR) * 1.18) * 0.86;
  }
  /* 2. wobble: ±0.22% and ±0.11%, two incommensurate rates so it never
        settles into an audible cycle. Linear interpolation on the read. */
  const wl = Float64Array.from(left), wr = Float64Array.from(right);
  let read = 0;
  for (let i = 0; i < N; i++) {
    const t = i / RATE;
    const rate = 1 + 0.0022 * Math.sin(TAU * 0.31 * t) + 0.0011 * Math.sin(TAU * 0.77 * t + 1.1);
    const j = Math.min(N - 2, Math.floor(read));
    const f = read - j;
    left[i] = wl[j] * (1 - f) + wl[j + 1] * f;
    right[i] = wr[j] * (1 - f) + wr[j + 1] * f;
    read += rate;
    if (read > N - 2) read = N - 2;
  }
  /* 3. fades. 1.4s in, and out across the whole end card. */
  for (let i = 0; i < N; i++) {
    const t = i / RATE;
    const fi = Math.min(1, t / 1.4);
    const fo = t > DURATION - 5.2 ? Math.max(0, (DURATION - t) / 5.2) : 1;
    const g = fi * fo * fo; // squared out, so the tail disappears rather than cuts
    left[i] *= g;
    right[i] *= g;
  }
  /* 4. normalise to -1.3 dBFS. */
  let pk = 0;
  for (let i = 0; i < N; i++) pk = Math.max(pk, Math.abs(left[i]), Math.abs(right[i]));
  const norm = pk > 0 ? 0.862 / pk : 1;
  for (let i = 0; i < N; i++) { left[i] *= norm; right[i] *= norm; }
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
  for (const p of problems) console.error(`    · ${p}`);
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
  `  ${BARS} bars at ${BPM}bpm — ${PROG.map((c) => c.name).join(' / ')}, swing ${SWING}`,
);
console.log(
  `  through a small speaker: ${thinDb.toFixed(1)} dBFS  (${survivingDb.toFixed(1)} dB of the mix survives)`,
);
console.log(`  ${out}  ${DURATION}s  peak ${(20 * Math.log10(peak)).toFixed(1)} dBFS`);
