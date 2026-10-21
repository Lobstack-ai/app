"""
The 0.11.17 builder update's score (the 0.11.1 score, re-cut to 46 s). Original, synthesised here:
nothing sampled, nothing licensed.

Round one was square-wave arps and raw saws ("Music was terrible"). This is
built like a produced track instead: an FM electric piano, a filtered pad,
plucked strings (Karplus-Strong), a sine sub bass, a soft kick and claps with
swung hats, all through one stereo reverb and a gentle bus.

120 BPM (a bar is 2.0 s, so every cut lands on a downbeat). D major,
IV-V-iii-vi: Gmaj7, A6, F#m7, Bm9, one chord per bar.

  0-4    intro      pad and piano
  4-16   groove     kick, sub, hats; plucks from 8
  16-36  full       clap, piano stabs, plucks; the hook from 20
  36-40  break      kick out, filtered piano and pad
  40-46  outro      one hit, the chord rings out, the hook once more

Writes score.wav (48 kHz stereo). Loudness is set in the mux.
"""
import numpy as np
from scipy.signal import butter, sosfilt, lfilter, fftconvolve
import wave

SR = 48000
BPM = 120
BEAT = 60 / BPM
BAR = 4 * BEAT
DUR = 46.0
N = int(SR * DUR)
rng = np.random.default_rng(11)

# Two buses: dry and a reverb send.
dry = np.zeros((N, 2))
send = np.zeros((N, 2))


def put(sig, t, gain=1.0, pan=0.0, rev=0.2):
    i = int(round(t * SR))
    if i >= N or len(sig) == 0:
        return
    sig = sig[: N - i]
    l = np.cos((pan + 1) * np.pi / 4) * 1.414
    r = np.sin((pan + 1) * np.pi / 4) * 1.414
    dry[i:i + len(sig), 0] += sig * gain * l
    dry[i:i + len(sig), 1] += sig * gain * r
    send[i:i + len(sig), 0] += sig * gain * l * rev
    send[i:i + len(sig), 1] += sig * gain * r * rev


def midi(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def lp(x, fc, order=2):
    return sosfilt(butter(order, min(fc, SR * 0.45), 'low', fs=SR, output='sos'), x)


def hp(x, fc, order=2):
    return sosfilt(butter(order, fc, 'high', fs=SR, output='sos'), x)


def bp(x, lo, hi):
    return sosfilt(butter(2, [lo, hi], 'band', fs=SR, output='sos'), x)


def adsr(n, a, d, s, r):
    e = np.ones(n) * s
    a_n, d_n, r_n = int(a * SR), int(d * SR), int(r * SR)
    a_n = min(a_n, n)
    e[:a_n] = np.linspace(0, 1, a_n) if a_n else e[:a_n]
    d_end = min(n, a_n + d_n)
    if d_end > a_n:
        e[a_n:d_end] = np.linspace(1, s, d_end - a_n)
    if r_n and r_n < n:
        e[-r_n:] *= np.linspace(1, 0, r_n)
    return e


def section(t):
    if t < 4:
        return 'intro'
    if t < 16:
        return 'groove'
    if t < 36:
        return 'full'
    if t < 40:
        return 'break'
    return 'outro'


# ── harmony ─────────────────────────────────────────────────────────────
CHORDS = [
    [55, 59, 62, 66],   # Gmaj7
    [57, 61, 64, 66],   # A6
    [54, 57, 61, 64],   # F#m7
    [62, 66, 69, 73],   # Bm9 (B in the bass)
]
ROOTS = [43, 45, 42, 47]  # G2 A2 F#2 B2


def chord(bar):
    return CHORDS[bar % 4], ROOTS[bar % 4]


# ── instruments ─────────────────────────────────────────────────────────
def epiano(m, dur, vel=1.0):
    """FM electric piano: a sine carrier, a 1:1 modulator whose index falls
    away like a tine, a little 14:1 bell on the attack, and slow tremolo."""
    n = int((dur + 1.2) * SR)
    t = np.arange(n) / SR
    f = midi(m)
    idx = 1.6 * vel * np.exp(-t / 0.35) + 0.25
    mod = np.sin(2 * np.pi * f * t)
    body = np.sin(2 * np.pi * f * t + idx * mod)
    bell = np.sin(2 * np.pi * f * 14 * t) * np.exp(-t / 0.03) * 0.08 * vel
    env = np.exp(-t / 1.6) * adsr(n, 0.004, 0.0, 1.0, 0.0)
    rel = np.ones(n)
    k = int(dur * SR)
    if k < n:
        rel[k:] = np.exp(-np.arange(n - k) / SR / 0.25)
    trem = 1 + 0.06 * np.sin(2 * np.pi * 4.5 * t)
    return lp((body + bell) * env * rel * trem, 5200) * vel


def pad(notes, dur, fc):
    n = int((dur + 1.5) * SR)
    t = np.arange(n) / SR
    out = np.zeros(n)
    for m in notes:
        for d in (-0.006, 0.0, 0.007):
            ph = (t * midi(m) * (1 + d) + rng.random()) % 1.0
            out += (2 * ph - 1)
    out /= len(notes) * 3
    out = lp(out, fc, 2)
    return out * adsr(n, 0.6, 0.4, 0.8, 1.2)


def pluck(m, dur=0.9, bright=0.5):
    """Karplus-Strong: a burst of filtered noise in a damped delay line."""
    n = int(dur * SR)
    f = midi(m)
    p = max(2, int(round(SR / f)))
    burst = np.zeros(n)
    exc = lp(rng.standard_normal(p), 1500 + 6000 * bright)
    burst[:p] = exc
    g = 0.996
    a = np.zeros(p + 2)
    a[0] = 1.0
    a[p] -= g * 0.5
    a[p + 1] -= g * 0.5
    y = lfilter([1.0], a, burst)
    y *= adsr(n, 0.001, 0.0, 1.0, 0.08)
    return hp(y / (np.abs(y).max() + 1e-9), 120)


def sub(m, dur):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = midi(m)
    s = np.sin(2 * np.pi * f * t) + 0.18 * np.sin(2 * np.pi * 2 * f * t)
    return np.tanh(1.3 * s) * adsr(n, 0.006, 0.08, 0.85, 0.06)


def kick():
    n = int(0.45 * SR)
    t = np.arange(n) / SR
    f = 48 + 90 * np.exp(-t / 0.03)
    body = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.22)
    click = lp(rng.standard_normal(n), 3000) * np.exp(-t / 0.003) * 0.12
    return np.tanh((body + click) * 1.4)


def clap():
    n = int(0.4 * SR)
    t = np.arange(n) / SR
    noise = bp(rng.standard_normal(n), 900, 6000)
    e = np.zeros(n)
    for o in (0.0, 0.009, 0.018):
        i = int(o * SR)
        e[i:] += np.exp(-np.arange(n - i) / SR / 0.008)
    e += np.exp(-t / 0.09) * 0.5
    snare_tone = np.sin(2 * np.pi * 190 * t) * np.exp(-t / 0.05) * 0.3
    return (noise * e + snare_tone) * 0.6


def hat(open_=False):
    n = int((0.25 if open_ else 0.06) * SR)
    t = np.arange(n) / SR
    return hp(rng.standard_normal(n), 8000) * np.exp(-t / (0.07 if open_ else 0.014))


def shaker():
    n = int(0.08 * SR)
    t = np.arange(n) / SR
    return bp(rng.standard_normal(n), 5000, 11000) * np.sin(np.pi * t / t[-1]) ** 2


def riser(dur):
    n = int(dur * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal(n)
    out = np.zeros(n)
    blk = 2048
    for b in range(0, n, blk):
        k = b / n
        out[b:b + blk] = bp(noise[b:b + blk], 400 + 5000 * k ** 2, 1200 + 9000 * k ** 2)
    return out * (t / dur) ** 2.2


def soft_impact():
    n = int(3.0 * SR)
    t = np.arange(n) / SR
    boom = np.sin(2 * np.pi * np.cumsum(40 + 50 * np.exp(-t / 0.08)) / SR) * np.exp(-t / 0.9)
    air = hp(rng.standard_normal(n), 6000) * np.exp(-t / 1.4) * 0.12
    return boom * 0.9 + air


# ── side-chain: the kick ducks the pad, piano, plucks and sub ──────────
duck = np.ones(N)
KICKS = []
t = 4.0
while t < 40.0 - 1e-6:
    if section(t) in ('groove', 'full'):
        KICKS.append(t)
    t += BEAT
for kt in KICKS:
    i = int(kt * SR)
    n = int(0.3 * SR)
    seg = 1 - 0.45 * np.exp(-np.arange(n) / (0.08 * SR))
    duck[i:i + n] = np.minimum(duck[i:i + n], seg[: N - i])

music = np.zeros((N, 2))
music_send = np.zeros((N, 2))


def mput(sig, t, gain=1.0, pan=0.0, rev=0.2):
    """Ducked by the kick: everything tonal goes through here."""
    i = int(round(t * SR))
    if i >= N:
        return
    sig = sig[: N - i]
    l = np.cos((pan + 1) * np.pi / 4) * 1.414
    r = np.sin((pan + 1) * np.pi / 4) * 1.414
    music[i:i + len(sig), 0] += sig * gain * l
    music[i:i + len(sig), 1] += sig * gain * r
    music_send[i:i + len(sig), 0] += sig * gain * l * rev
    music_send[i:i + len(sig), 1] += sig * gain * r * rev


# ── pad ─────────────────────────────────────────────────────────────────
for bar in range(int(40 / BAR)):
    t0 = bar * BAR
    notes, _ = chord(bar)
    sec = section(t0)
    fc = {'intro': 2400, 'groove': 2000, 'full': 2600, 'break': 2200}[sec]
    lvl = {'intro': 0.22, 'groove': 0.18, 'full': 0.15, 'break': 0.22}[sec]
    p = pad(notes, BAR, fc)
    mput(p, t0, lvl, -0.8, 0.5)
    mput(np.roll(p, int(0.017 * SR)), t0, lvl, 0.8, 0.5)

# ── electric piano ──────────────────────────────────────────────────────
for bar in range(int(40 / BAR)):
    t0 = bar * BAR
    notes, _ = chord(bar)
    sec = section(t0)
    if sec in ('intro', 'break', 'groove'):
        # one held chord per bar, rolled a little
        vel = 0.55 if sec != 'groove' else 0.45
        for k, m in enumerate(notes):
            mput(epiano(m, BAR * 0.95, vel), t0 + k * 0.012, 0.34, -0.45 + 0.3 * k, 0.35)
        # the top two notes again an octave up, softer: the chord opens out
        for k, m in enumerate(notes[2:]):
            mput(epiano(m + 12, BAR * 0.95, vel * 0.8), t0 + 0.05 + k * 0.015, 0.16, 0.35 - 0.7 * k, 0.5)
        if sec in ('intro', 'break'):
            # a slow pluck figure so the quiet sections still move
            for j, pi in enumerate((3, 2, 1, 2)):
                mput(pluck(notes[pi] + 24, 1.4, 0.45), t0 + j * BEAT, 0.07, 0.5 if j % 2 else -0.5, 0.6)
    else:
        # stabs: 1, the "and" of 2, 4 -- a light syncopation
        for b, vel in ((0.0, 0.6), (1.5, 0.45), (3.0, 0.5)):
            for k, m in enumerate(notes):
                mput(epiano(m, 0.32, vel), t0 + b * BEAT + k * 0.008, 0.30, -0.45 + 0.3 * k, 0.3)

# ── plucks: chord tones up an octave, eighths, from bar 4 (8 s) ─────────
PATTERN = [0, 2, 1, 3, 2, 1, 3, 2]
for bar in range(int(8 / BAR), int(40 / BAR)):
    t0 = bar * BAR
    notes, _ = chord(bar)
    sec = section(t0)
    if sec == 'break':
        continue
    lvl = 0.20 if sec == 'groove' else 0.22
    for k, pi in enumerate(PATTERN):
        tt = t0 + k * BEAT / 2 + (0.012 if k % 2 else 0)  # a touch of swing
        m = notes[pi] + 12
        mput(pluck(m, 0.8, 0.35 + 0.1 * (k % 3)), tt, lvl * (1.0 if k % 2 == 0 else 0.75), 0.65 if k % 2 else -0.65, 0.45)

# ── the hook, 20-36 and once in the outro ───────────────────────────────
HOOK = [  # (bar offset, beat, midi, beats)
    (0, 0, 78, 1.5), (0, 1.5, 76, 0.5), (0, 2, 74, 1), (0, 3, 71, 1),
    (1, 0, 73, 1.5), (1, 1.5, 76, 0.5), (1, 2, 78, 2),
    (2, 0, 81, 1.5), (2, 1.5, 78, 0.5), (2, 2, 76, 1), (2, 3, 73, 1),
    (3, 0, 74, 1.5), (3, 1.5, 73, 0.5), (3, 2, 71, 2),
]


def mix2(a, b):
    n = max(len(a), len(b))
    out = np.zeros(n)
    out[:len(a)] += a
    out[:len(b)] += b
    return out


def play_hook(start, gain):
    for bo, b, m, d in HOOK:
        tt = start + bo * BAR + b * BEAT
        s = mix2(epiano(m + 12, d * BEAT, 0.8) * 0.7, pluck(m + 12, d * BEAT + 0.6, 0.6) * 0.5)
        mput(s, tt, gain, 0.05, 0.55)


play_hook(20.0, 0.30)
play_hook(28.0, 0.33)

# ── sub bass ────────────────────────────────────────────────────────────
for bar in range(int(4 / BAR), int(40 / BAR)):
    t0 = bar * BAR
    _, root = chord(bar)
    sec = section(t0)
    if sec == 'break':
        continue
    if sec == 'groove':
        mput(sub(root - 12, BAR * 0.95), t0, 0.13, 0, 0.0)
    else:
        # root on the beat, octave on the offbeat eighths
        for k in range(8):
            m = root - 12 if k % 2 == 0 else root
            mput(sub(m, BEAT / 2 * 0.9), t0 + k * BEAT / 2, 0.13 if k % 2 == 0 else 0.08, 0, 0.0)

music[:, 0] *= duck
music[:, 1] *= duck
music_send[:, 0] *= duck
music_send[:, 1] *= duck

# ── drums ───────────────────────────────────────────────────────────────
K = kick()
for kt in KICKS:
    put(lp(K, 4000) * 1.0, kt, 0.30 if section(kt) == 'groove' else 0.38, 0, 0.02)
t = 4.0
while t < 40.0 - 1e-6:
    sec = section(t)
    beat = int(round(t / BEAT))
    if sec in ('groove', 'full'):
        # closed hats on the offbeat eighth, swung; 16th shaker in full
        put(hat(), t + BEAT / 2 + 0.018, 0.10, 0.45, 0.1)
        if sec == 'full':
            for s in range(4):
                put(shaker(), t + s * BEAT / 4 + (0.012 if s % 2 else 0), 0.035 if s % 2 else 0.05, -0.35, 0.1)
            if beat % 2 == 1:
                put(clap(), t, 0.40, 0.02, 0.4)
            if beat % 8 == 7:
                put(hat(True), t + BEAT / 2, 0.06, 0.4, 0.2)
    t += BEAT

# ── transitions ─────────────────────────────────────────────────────────
put(riser(4.0), 12.0, 0.10, 0, 0.4)       # into the full section at 16
put(riser(2.0), 38.0, 0.10, 0, 0.4)       # into the end card
for at in (4.0, 16.0, 40.0):
    put(lp(soft_impact(), 2500), at, 0.18 if at != 40.0 else 0.24, 0, 0.3)

# ── outro: one chord, held, and the hook's last phrase ─────────────────
outro_notes = CHORDS[0]
for k, m in enumerate(outro_notes):
    mput(epiano(m, 4.5, 0.6), 40.0 + k * 0.015, 0.22, -0.2 + 0.13 * k, 0.5)
op = pad(outro_notes, 5.0, 1600)
mput(op, 40.0, 0.12, -0.3, 0.6)
mput(np.roll(op, int(0.011 * SR)), 40.0, 0.12, 0.3, 0.6)
mput(sub(43 - 12, 3.0), 40.0, 0.12, 0, 0.0)
for bo, b, m, d in HOOK[:4]:
    tt = 41.0 + bo * BAR + b * BEAT
    mput(mix2(epiano(m + 12, d * BEAT, 0.6) * 0.7, pluck(m + 12, d * BEAT + 0.8, 0.5) * 0.4), tt, 0.16, 0.05, 0.6)

# ── reverb, bus, master ─────────────────────────────────────────────────
ir_n = int(2.4 * SR)
ti = np.arange(ir_n) / SR
pre = int(0.018 * SR)
irs = []
for _ in range(2):
    ir = rng.standard_normal(ir_n) * np.exp(-ti / 0.6)
    ir = lp(hp(ir, 250), 5500)
    ir = np.concatenate([np.zeros(pre), ir])
    irs.append(ir / np.sqrt((ir ** 2).sum()))
total_send = send + music_send
wet = np.stack([fftconvolve(total_send[:, c], irs[c])[:N] for c in range(2)], axis=1)
mix = dry + music + wet * 0.55

# gentle bus: low shelf tidy, a soft glue, then a soft clip
for c in range(2):
    mix[:, c] = hp(mix[:, c], 30)
    mix[:, c] += hp(mix[:, c], 5000) * 0.25  # a little air
fade = int(2.5 * SR)
mix[-fade:] *= np.linspace(1, 0, fade)[:, None]
peak = np.abs(mix).max()
mix = mix / peak
mix = np.tanh(mix * 1.15) / np.tanh(1.15) * 0.9

pcm = (np.clip(mix, -1, 1) * 32767).astype('<i2')
with wave.open('score.wav', 'wb') as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(pcm.tobytes())
print('score.wav', DUR, 's')
