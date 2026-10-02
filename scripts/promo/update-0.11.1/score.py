"""
The 0.11.1 builder update's score. Original, synthesised here: nothing sampled, nothing
licensed. 120 BPM (a bar is 2.0 s, so every cut in film.html lands on a beat),
A minor, i-VI-III-VII. Sections follow the picture:

  0-2    hook        pad, the bot's click
  2-4    title card  impact; arp creeps in
  4-10   tabs, design kick, bass, hats; clap from 8
  10-12  build       riser and roll
  12-40  the drop    everything, side-chained, on Point
  40-42  tools       kick out, filtered
  42-44  build       riser and roll
  44-    end card    impact, then the chord rings out

Writes score.wav (48 kHz stereo, float). Loudness is set in the mux.
"""
import numpy as np
from scipy.signal import butter, lfilter, sosfilt, fftconvolve
import wave, struct

SR = 48000
BPM = 120
BEAT = 60 / BPM
BAR = 4 * BEAT
DUR = 50.0
N = int(SR * DUR)
rng = np.random.default_rng(7)

L = np.zeros(N); Rr = np.zeros(N)

def add(sig, t, gain=1.0, pan=0.0):
    i = int(t * SR)
    if i >= N: return
    sig = sig[: N - i]
    l = np.cos((pan + 1) * np.pi / 4); r = np.sin((pan + 1) * np.pi / 4)
    L[i:i + len(sig)] += sig * gain * l * 1.414
    Rr[i:i + len(sig)] += sig * gain * r * 1.414

def env(n, a, d, s=0.0, r=0.0, hold=None):
    a_n, d_n = max(1, int(a * SR)), max(1, int(d * SR))
    e = np.zeros(n)
    e[:a_n] = np.linspace(0, 1, a_n)[: n]
    end = min(n, a_n + d_n)
    if end > a_n: e[a_n:end] = np.linspace(1, s, d_n)[: end - a_n]
    if end < n: e[end:] = s
    if r > 0:
        r_n = min(n, int(r * SR)); e[-r_n:] *= np.linspace(1, 0, r_n)
    return e

def midi(m): return 440.0 * 2 ** ((m - 69) / 12)

def lp(x, fc, order=2):
    sos = butter(order, min(fc, SR / 2 * 0.95), 'low', fs=SR, output='sos'); return sosfilt(sos, x)
def hp(x, fc, order=2):
    sos = butter(order, fc, 'high', fs=SR, output='sos'); return sosfilt(sos, x)
def bp(x, lo, hi):
    sos = butter(2, [lo, hi], 'band', fs=SR, output='sos'); return sosfilt(sos, x)

def saw(f, n, detune=0.0):
    t = np.arange(n) / SR
    out = np.zeros(n)
    for d in (-detune, 0, detune):
        ph = (t * f * (1 + d)) % 1.0
        out += 2 * ph - 1
    return out / 3

# chords, F minor: Fm, Db, Ab, Eb (i VI III VII); one per bar
CHORDS = [[57, 60, 64], [53, 57, 60], [55, 60, 64], [55, 59, 62]]
ROOTS = [45, 41, 48, 43]

def chord_at(bar): return CHORDS[bar % 4], ROOTS[bar % 4]

def section(t):
    if t < 2: return 'hook'
    if t < 4: return 'titles'
    if t < 10: return 'job'
    if t < 12: return 'build'
    if t < 40: return 'drop'
    if t < 42: return 'ledger'
    if t < 44: return 'build2'
    return 'end'

# ── side-chain envelope (ducks on every kick in drop) ───────────────────
duck = np.ones(N)
def kick_times():
    ts = []
    t = 4.0
    while t < 44.0 + 0.01:
        s = section(t)
        if s in ('job', 'drop') or (s == 'build' and t < 11.0):
            ts.append(t)
        t += BEAT
    ts.append(44.0)
    return ts
KICKS = kick_times()
for kt in KICKS:
    if section(kt) == 'drop':
        i = int(kt * SR); n = int(0.36 * SR)
        seg = 1 - 0.6 * np.exp(-np.arange(n) / (0.09 * SR))
        duck[i:i + n] = np.minimum(duck[i:i + n], seg[: N - i])

# ── pad ─────────────────────────────────────────────────────────────────
pad = np.zeros(N)
for bar in range(int(DUR / BAR) + 1):
    t0 = bar * BAR
    if t0 >= DUR: break
    notes, root = chord_at(bar)
    n = int(BAR * SR) + int(0.6 * SR)
    sig = sum(saw(midi(m + 12), n, 0.004) for m in notes)
    sec = section(t0)
    fc = {'hook': 700, 'titles': 1100, 'job': 1500, 'build': 2200, 'drop': 3200, 'ledger': 900, 'build2': 1800, 'end': 2600}[sec]
    sig = lp(sig, fc) * env(n, 0.25 if sec != 'drop' else 0.05, 0.4, 0.75, r=0.6)
    lvl = {'hook': 0.13, 'titles': 0.15, 'job': 0.14, 'build': 0.15, 'drop': 0.13, 'ledger': 0.17, 'build2': 0.15, 'end': 0.18}[sec]
    if sec == 'end':
        # the last chord holds and rings out: Fm, long
        n2 = int((DUR - t0) * SR)
        sig = sum(saw(midi(m + 12), n2, 0.004) for m in CHORDS[0]) + 0.6 * saw(midi(CHORDS[0][0] + 24), n2, 0.003)
        sig = lp(sig, 2400) * env(n2, 0.02, 1.2, 0.55, r=3.2)
        i = int(t0 * SR); pad[i:i + len(sig)] += sig[: N - i] * lvl
        break
    i = int(t0 * SR); seg = sig[: N - i] * lvl
    pad[i:i + len(seg)] += seg
pad *= duck
add(pad, 0, 1.0, -0.15); add(np.roll(pad, int(0.012 * SR)), 0, 0.7, 0.35)

# ── arp: 16ths over chord tones, two octaves up, with a dotted-eighth echo ─
arp = np.zeros(N)
PATTERN = [0, 1, 2, 1, 0, 2, 1, 2, 0, 1, 2, 3, 2, 1, 0, 2]  # 3 = root an octave up
t = 2.0
step = BEAT / 4
k = 0
while t < 48.0:
    sec = section(t)
    bar = int(t // BAR)
    notes, root = chord_at(bar)
    tones = [m + 24 for m in notes] + [notes[0] + 36]
    m = tones[PATTERN[k % 16]]
    n = int(0.22 * SR)
    sq = np.sign(np.sin(2 * np.pi * midi(m) * np.arange(n) / SR)) * 0.6 + 0.4 * saw(midi(m), n)
    fc = {'titles': 900 + 1600 * min(1, (t - 2) / 2), 'job': 2600, 'build': 3400, 'drop': 4800, 'ledger': 1400,
          'build2': 3000, 'end': 2800, 'hook': 800}[sec]
    sig = lp(sq, fc) * env(n, 0.003, 0.18, 0.0)
    lvl = {'titles': 0.07, 'job': 0.08, 'build': 0.09, 'drop': 0.085, 'ledger': 0.075, 'build2': 0.085, 'end': 0.06, 'hook': 0}[sec]
    if sec == 'end': lvl *= max(0, 1 - (t - 44.0) / 3.0)
    i = int(t * SR); seg = sig[: N - i] * lvl
    arp[i:i + len(seg)] += seg
    t += step; k += 1
echo = np.zeros(N); d = int(BEAT * 0.75 * SR)
echo[d:] += arp[:-d] * 0.35; echo[2 * d:] += arp[:-2 * d] * 0.15
add(arp, 0, 1.0, 0.25); add(echo, 0, 1.0, -0.45)

# ── bass ────────────────────────────────────────────────────────────────
bass = np.zeros(N)
t = 4.0
while t < 44.0:
    sec = section(t)
    bar = int(t // BAR)
    _, root = chord_at(bar)
    f = midi(root - 12)
    if sec == 'drop':
        # offbeat eighths
        for b in range(4):
            tt = bar * BAR + b * BEAT + BEAT / 2
            if tt < t or tt >= min(40.0, (bar + 1) * BAR): continue
            n = int(0.24 * SR); x = np.arange(n) / SR
            sig = (np.sin(2 * np.pi * f * x) + 0.35 * lp(saw(f, n), 900)) * env(n, 0.004, 0.2, 0.0)
            i = int(tt * SR); bass[i:i + n] += sig[: N - i] * 0.42
        t = (bar + 1) * BAR; continue
    n = int(BAR * SR); x = np.arange(n) / SR
    sig = (np.sin(2 * np.pi * f * x) + 0.25 * lp(saw(f, n), 600)) * env(n, 0.02, 0.6, 0.7, r=0.2)
    lvl = 0.22 if sec in ('job', 'build') else 0.26
    i = int(bar * BAR * SR); bass[i:i + n] += sig[: N - i] * lvl
    t = (bar + 1) * BAR
bass *= np.where(duck < 1, 0.55 + 0.45 * duck, 1)
add(bass, 0, 1.0, 0)

# ── drums ───────────────────────────────────────────────────────────────
def kick():
    n = int(0.42 * SR); x = np.arange(n) / SR
    f = 45 + 110 * np.exp(-x / 0.035)
    ph = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(ph) * np.exp(-x / 0.16)
    click = hp(rng.standard_normal(n), 2000) * np.exp(-x / 0.004) * 0.25
    return np.tanh((body + click) * 1.6)
def clap():
    n = int(0.25 * SR); x = np.arange(n) / SR
    noise = bp(rng.standard_normal(n), 900, 5000)
    e = np.zeros(n)
    for o in (0, 0.011, 0.022):
        i = int(o * SR); e[i:] += np.exp(-np.arange(n - i) / SR / (0.012 if o < 0.02 else 0.07))
    return noise * e * 0.6
def hat(open_=False):
    n = int((0.22 if open_ else 0.05) * SR); x = np.arange(n) / SR
    return hp(rng.standard_normal(n), 7000) * np.exp(-x / (0.08 if open_ else 0.012))

K = kick()
for kt in KICKS:
    add(K, kt, (0.62 if section(kt) in ('job', 'build') else 0.9) if kt != 44.0 else 1.0, 0)
t = 4.0
while t < 44.0:
    sec = section(t)
    beat_i = int(round(t / BEAT))
    if sec in ('job', 'drop', 'ledger'):
        # closed hats on eighths, open hats on the offbeat in the drop
        add(hat(), t, 0.10 if sec == 'drop' else 0.065, 0.3)
        if sec == 'drop': add(hat(True), t + BEAT / 2, 0.09, -0.3)
        else: add(hat(), t + BEAT / 2, 0.07, -0.3)
    if (sec == 'drop' or (sec == 'job' and t >= 8)) and beat_i % 2 == 1:
        add(clap(), t, 0.55 if sec == 'drop' else 0.28, 0.05)
    t += BEAT
# rolls into the drop and into the end card
for start, end_ in ((10.0, 12.0), (42.0, 44.0)):
    t = start; i = 0
    while t < end_:
        frac = (t - start) / (end_ - start)
        add(clap(), t, 0.18 + 0.4 * frac, 0)
        t += BEAT / (2 if frac < 0.5 else 4 if frac < 0.85 else 8)
        i += 1

# ── risers, impacts, whooshes, clicks, typing ───────────────────────────
def riser(dur):
    n = int(dur * SR); x = np.arange(n) / SR
    noise = rng.standard_normal(n)
    out = np.zeros(n); blk = 2048
    for b in range(0, n, blk):
        k = b / n
        out[b:b + blk] = bp(noise[b:b + blk], 300 + 6000 * k ** 2, 900 + 12000 * k ** 2)
    tone = np.sin(2 * np.pi * np.cumsum(200 + 1400 * (x / dur) ** 2) / SR) * 0.25
    return (out + tone) * (x / dur) ** 2
def impact():
    n = int(2.6 * SR); x = np.arange(n) / SR
    boom = np.sin(2 * np.pi * np.cumsum(38 + 80 * np.exp(-x / 0.05)) / SR) * np.exp(-x / 0.7)
    crash = hp(rng.standard_normal(n), 3500) * np.exp(-x / 0.9) * 0.35
    return np.tanh(boom * 1.4) + crash
def whoosh():
    n = int(0.35 * SR); x = np.arange(n) / SR
    out = np.zeros(n); noise = rng.standard_normal(n); blk = 1024
    for b in range(0, n, blk):
        k = b / n; out[b:b + blk] = bp(noise[b:b + blk], 800 + 3000 * k, 2500 + 6000 * k)
    return out * np.sin(np.pi * x / x[-1]) ** 2
def uiclick():
    n = int(0.05 * SR); x = np.arange(n) / SR
    return (bp(rng.standard_normal(n), 2000, 9000) * np.exp(-x / 0.004) + np.sin(2 * np.pi * 1800 * x) * np.exp(-x / 0.006) * 0.5)
def key():
    n = int(0.03 * SR); x = np.arange(n) / SR
    return bp(rng.standard_normal(n), 2500, 8000) * np.exp(-x / 0.005)

add(riser(2.0), 10.0, 0.32, 0); add(riser(2.0), 42.0, 0.32, 0)
add(riser(0.9), 1.1, 0.12, 0)
add(impact(), 2.0, 0.5, 0)
add(impact(), 12.0, 0.6, 0); add(impact(), 44.0, 0.7, 0)
for t in (4.0, 8.0, 10.0, 16.0, 18.0, 22.0, 24.0, 26.0, 28.0, 30.0, 34.0, 36.0, 38.0, 40.0):
    add(whoosh(), t - 0.12, 0.16, rng.uniform(-0.4, 0.4))
for t in (1.0, 13.5, 20.3):
    add(uiclick(), t, 0.5, 0.1)
t = 18.6
while t < 19.4:
    add(key(), t + rng.uniform(-0.01, 0.01), rng.uniform(0.18, 0.3), rng.uniform(-0.3, 0.3))
    t += 0.095

# ── space and master ────────────────────────────────────────────────────
ir_n = int(1.8 * SR); xi = np.arange(ir_n) / SR
irL = rng.standard_normal(ir_n) * np.exp(-xi / 0.45); irR = rng.standard_normal(ir_n) * np.exp(-xi / 0.45)
irL = lp(irL, 6000); irR = lp(irR, 6000)
wetL = fftconvolve(L, irL)[:N] * 0.012; wetR = fftconvolve(Rr, irR)[:N] * 0.012
outL = L + wetL; outR = Rr + wetR
# fade the tail
fade = int(2.0 * SR); outL[-fade:] *= np.linspace(1, 0, fade); outR[-fade:] *= np.linspace(1, 0, fade)
peak = max(np.abs(outL).max(), np.abs(outR).max())
outL = np.tanh(outL / peak * 1.3) * 0.89; outR = np.tanh(outR / peak * 1.3) * 0.89
stereo = np.stack([outL, outR], axis=1)
pcm = (np.clip(stereo, -1, 1) * 32767).astype('<i2')
with wave.open('score.wav', 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
print('score.wav', DUR, 's')
