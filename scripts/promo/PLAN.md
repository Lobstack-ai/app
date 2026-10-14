# The promo film — running order

60 seconds. 1920×1080, 60fps. Every product frame is the real client.

## What a viewer should know by the end

1. It is a desktop app, and the things in it are **teammates with names** — not
   a chat box with a robot in it.
2. You give one a **job**, in a thread, the way you would a person.
3. It does real work — **its own checkout**, real commands, real diffs.
4. **Nothing lands without you.** You see the exact command and the exact
   change before either happens.
5. It gets **better**: teach it once, connect what it needs.
6. You can **see and cap what it costs**.
7. It is **public beta, on all three platforms**, and where to get it.

Anything that does not serve one of those seven does not get a beat.

## Why this order

The first cut was six beats about approvals and two about everything else,
which sells a safety feature to someone who has not been told what the product
is. So: what it IS (beats 2-3), what you DO with it (4-5), what makes that
safe (6-8), what it grows into (9-10), what it costs (11), how to get it (12).

Approvals still take three beats, because that is the argument — but they
arrive after there is something to approve.

## The running order

| # | in | secs | Line | On screen |
|---|----|------|------|-----------|
| 1 | 0.0 | 5.0 | — | The mark, animated as the site animates it |
| 2 | 5.0 | 4.2 | A desktop workspace for AI teammates. | type only |
| 3 | 9.2 | 5.0 | Agents with names. Channels you can read. | workspace, whole window |
| 4 | 14.2 | 5.2 | Give one a job. | a prompt, typed |
| 5 | 19.4 | 5.0 | It works in a checkout of its own. | thread + repository chip |
| 6 | 24.4 | 5.0 | Nothing runs unattended. | approvals inbox |
| 7 | 29.4 | 5.0 | You see the exact command. | the shell approval |
| 8 | 34.4 | 5.0 | And the exact change. | the diff approval |
| 9 | 39.4 | 4.6 | Teach it once. Give it to any agent. | skills |
| 10 | 44.0 | 4.6 | Connect the tools it already uses. | connectors |
| 11 | 48.6 | 4.6 | Every run costed. Every agent capped. | spend |
| 12 | 53.2 | 6.8 | Lob Bot · Public beta · Win / macOS / Linux | mark + lobstack.ai/lob-bot |

Five seconds a beat, not four. At four the eye has to choose between the line
and the screenshot; at five it reads the line, then looks.

## Three rules the first cut broke

**The mark is big and close.** On the page the head is 72% of a disc 1.6× the
card's height, so it overflows and the card clips it — "a window onto something
bigger", as `Banner.tsx` puts it. The first cut drew a small complete circle
floating in the middle of a 1920 frame, which is a picture OF a logo. Same
geometry as the page now, at the page's proportions.

**Screens are never cropped.** They were cut to 760 of 900 rows to make room
for a headline, so every window lost its bottom edge — the composer, the
footer, the last row of the ledger. A screenshot with its bottom sliced off
reads as a mistake, not as a crop. The headline gets less room instead.

**Every line is still a claim.** "Nothing runs unattended" is the invariant
`verify` enforces. Spend says "estimated, not a bill" in its own subhead, so
that beat is about the cap. Skills are authored and bound, not learned.

## Sound

A lofi hip-hop arrangement, synthesised in `score.mjs` — no library track,
nothing licensed. 72 BPM, eighteen bars of 4/4, a ii–V–I–vi in C that loops
four and a half times:

    Dm9  │  G13  │  Cmaj9  │  Am9

Rootless voicings in the fourth and fifth octaves, at most two notes moving per
change, with the root carried by a bass that walks to the next chord. Rhodes is
two-operator FM at a 1:1 ratio with a fast-decaying index; the kit is boom-bap
with hats on a **swung** sixteenth grid; vinyl surface noise and pops sit under
it, and the finished mix is resampled on a drifting read rate for tape wobble.

It is cut against the picture. Bars 0–1 are the mark opener, so they are keys
and surface noise only. The kit arrives with the first product screen. Bar 16
starts at 53.33s and the end card lands at 53.2s, so the drums drop out under
the CTA and the keys carry it out.

Two things this replaced, both worth not repeating. The first bed was in the
right register and still not music — three drones, a swell and a bell, no
progression and no rhythm. The one before that was written at 73/110/147 Hz and
lowpassed, which put 97.7% of its energy below 200 Hz: it was in the file, at a
fine level, and inaudible on any laptop or phone. `score.mjs` now fails the
build on what survives a 300 Hz rolloff.

`pnpm promo --silent` cuts the picture with no bed, so a licensed track is a
drop-in whenever there is one.

## The first frame is the thumbnail

Every beat rises from `opacity: 0` over 0.62s, which made frame one a blank
white page — mean luminance 247 of 255. X, LinkedIn and a bare `<video>` with no
`poster` all grab the first frame, so that blank was the thumbnail everywhere
the film appeared, while a poster cut from the end card sat unused beside it.

The opener beat is therefore `cold: true`: present at full opacity on its own
first frame, no rise. It is the only beat that gets this, because it is the only
one arriving after nothing. `lob-bot-promo.jpg` is a copy of that same frame, so
the sidecar and the auto-grabbed thumbnail are identical by construction; the
end card is still cut, as `lob-bot-promo-endcard.jpg`, for a player that wants a
paused state. `record-promo.mjs` fails the build if the poster's luminance
spread is under 90.
