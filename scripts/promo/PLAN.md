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
| 3 | 9.2 | 5.0 | Bots with names. Channels you can read. | workspace, whole window |
| 4 | 14.2 | 5.2 | Give one a job. | a prompt, typed |
| 5 | 19.4 | 5.0 | It works in a checkout of its own. | thread + repository chip |
| 6 | 24.4 | 5.0 | Nothing runs unattended. | approvals inbox |
| 7 | 29.4 | 5.0 | You see the exact command. | the shell approval |
| 8 | 34.4 | 5.0 | And the exact change. | the diff approval |
| 9 | 39.4 | 4.6 | Teach it once. Give it to any bot. | skills |
| 10 | 44.0 | 4.6 | Connect the tools it already uses. | connectors |
| 11 | 48.6 | 4.6 | Every run costed. Every bot capped. | spend |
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

An original bed, synthesised from this file's own timeline — no library track,
nothing licensed. It is a drone and two soft voices, mixed low enough to read
as room tone, with a swell on each beat change and a long fade under the end
card. Silence is a legitimate choice for this film and the mix should stay
close enough to it that nobody has to turn it down.
